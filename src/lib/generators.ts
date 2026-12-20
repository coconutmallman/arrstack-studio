import {
  BOOKS_ENGINE_OPTIONS,
  DASHBOARD_ENGINE_OPTIONS,
  PORTAINER_MODE_OPTIONS,
  PROWLARR_INDEXER_PRESETS,
  SERVICE_CATALOG,
  TRASH_PROFILE_OPTIONS,
  VPN_PROVIDER_PRESETS,
  getRecommendedUidGid,
} from '../data/catalog';
import {
  BundleFiles,
  HostOs,
  ServiceId,
  StackConfig,
  ValidationIssue,
} from '../types/stack';

export function sanitizeSlug(input: string, fallback = 'media-stack'): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  return cleaned || fallback;
}

export function isSafePath(p: string): boolean {
  if (!p || !p.trim()) return false;
  if (p.includes('..')) return false;
  if (/[;&|`$<>()\n\r"']/.test(p)) return false;
  return true;
}

export function escapeEnv(value: string): string {
  const cleaned = String(value ?? '').replace(/[\r\n]/g, '');
  if (/[\s#"'$`\\;&|()<>!*?~{}[\]]/.test(cleaned)) {
    if (!cleaned.includes("'")) {
      return `'${cleaned}'`;
    }
    return `"${cleaned.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return cleaned;
}

export function escapeYamlVolumePath(value: string): string {
  return String(value ?? '')
    .replace(/[\r\n]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

const BASH_SAFE_PATH_SETUP = `# Include common NAS/macOS Docker CLI locations (Synology DSM, Homebrew)
for _extra_bin in /usr/local/bin /opt/homebrew/bin /var/packages/ContainerManager/target/usr/bin /var/packages/Docker/target/usr/bin; do
  if [[ -d "$_extra_bin" && ":$PATH:" != *":$_extra_bin:"* ]]; then
    export PATH="$PATH:$_extra_bin"
  fi
done`;

const BASH_SAFE_ENV_LOADER = `load_env_file() {
  local env_file="$1"
  local line key val
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="\${line%$'\\r'}"
    [[ -z "$line" || "$line" =~ ^[[:space:]]*# ]] && continue
    if [[ "$line" =~ ^[[:space:]]*export[[:space:]]+ ]]; then
      line="\${line#*"export"}"
    fi
    [[ "$line" != *=* ]] && continue
    key="\${line%%=*}"
    val="\${line#*=}"
    key="\${key#"\${key%%[![:space:]]*}"}"
    key="\${key%"\${key##*[![:space:]]}"}"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    val="\${val#"\${val%%[![:space:]]*}"}"
    val="\${val%"\${val##*[![:space:]]}"}"
    if [[ \${#val} -ge 2 && "\${val:0:1}" == '"' && "\${val: -1}" == '"' ]]; then
      val="\${val:1:\${#val}-2}"
      val="\${val//\\\\\\"/\\"}"
      val="\${val//\\\\\\\\/\\\\}"
    elif [[ \${#val} -ge 2 && "\${val:0:1}" == "'" && "\${val: -1}" == "'" ]]; then
      val="\${val:1:\${#val}-2}"
    fi
    # Expand leading ~ or ~/ for macOS/Linux home-relative paths (e.g. ~/arrstack/config)
    if [[ "$val" == "~" ]]; then
      val="\${HOME:-~}"
    elif [[ "$val" == "~/"* && -n "\${HOME:-}" ]]; then
      val="\${HOME}/\${val#~/}"
    fi
    export "\${key}=\${val}"
  done < "$env_file"
}`;

export function getBookServiceImage(config: StackConfig): string {
  return BOOKS_ENGINE_OPTIONS[config.booksEngine]?.image ?? BOOKS_ENGINE_OPTIONS.chaptarr.image;
}

export function getDashboardServiceImage(config: StackConfig): string {
  return DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine]?.image ?? DASHBOARD_ENGINE_OPTIONS.homepage.image;
}

export function getServiceImage(config: StackConfig, id: ServiceId): string {
  const item = SERVICE_CATALOG.find((s) => s.id === id);
  if (!item) return '';
  if (id === 'books') {
    return getBookServiceImage(config);
  }
  if (id === 'homepage') {
    return getDashboardServiceImage(config);
  }
  if (id === 'portainer') {
    return PORTAINER_MODE_OPTIONS[config.portainerMode]?.image ?? PORTAINER_MODE_OPTIONS.agent.image;
  }
  if (id === 'updater') {
    if (config.updatePolicy === 'watchtower-fork') {
      return 'nickfedor/watchtower:latest';
    }
    return 'getwud/wud:latest';
  }
  const [baseRepo, defaultTag = 'latest'] = item.defaultImage.split(':');
  let tag = config.services[id]?.imageTag?.trim() || defaultTag;
  if (id === 'recyclarr' && tag === 'latest') {
    tag = '7';
  }
  return `${baseRepo}:${tag}`;
}

export function isZfsPreset(os: HostOs): boolean {
  return os === 'zfs-linux' || os === 'truenas-scale' || os === 'proxmox-lxc';
}

export function deriveZfsDataset(config: StackConfig): {
  pool: string;
  dataset: string;
  mediaDataset: string;
  mountPath: string;
} {
  const rawPool = (config.host.zfsPoolName || 'tank')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .split('/')[0]
    .replace(/[^a-zA-Z0-9_.-]+/g, '');
  const pool = rawPool || 'tank';

  const isProxmox = config.host.os === 'proxmox-lxc';
  const fallbackMount =
    config.host.os === 'truenas-scale' ? `/mnt/${pool}/data` : `/${pool}/data`;
  const targetPath =
    (
      isProxmox
        ? config.host.proxmoxZfsHostPath || `/${pool}/data`
        : config.host.storageMode === 'unified'
          ? config.host.dataDir || fallbackMount
          : config.host.splitPaths.torrentsDir || fallbackMount
    )
      .trim()
      .replace(/\/+$/, '') || fallbackMount;

  let sub = '';
  if (targetPath.startsWith(`/mnt/${pool}/`)) {
    sub = targetPath.slice(`/mnt/${pool}/`.length);
  } else if (targetPath.startsWith(`/${pool}/`)) {
    sub = targetPath.slice(`/${pool}/`.length);
  }

  const safeSub = sub
    .split('/')
    .map((seg) => seg.trim().replace(/[^a-zA-Z0-9_.:-]+/g, '-'))
    .filter(Boolean)
    .join('/');

  const dataset = safeSub ? `${pool}/${safeSub}` : `${pool}/data`;

  let mediaDataset = dataset.endsWith('/media') ? dataset : `${dataset}/media`;
  if (!isProxmox && config.host.storageMode !== 'unified') {
    const rawMediaPath = (
      config.host.splitPaths.moviesDir ||
      config.host.splitPaths.tvDir ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');
    let mediaSub = '';
    if (rawMediaPath.startsWith(`/mnt/${pool}/`)) {
      mediaSub = rawMediaPath.slice(`/mnt/${pool}/`.length);
    } else if (rawMediaPath.startsWith(`/${pool}/`)) {
      mediaSub = rawMediaPath.slice(`/${pool}/`.length);
    }
    if (mediaSub) {
      const segs = mediaSub
        .split('/')
        .map((seg) => seg.trim().replace(/[^a-zA-Z0-9_.:-]+/g, '-'))
        .filter(Boolean);
      const mediaIdx = segs.indexOf('media');
      const mediaSegs = mediaIdx >= 0 ? segs.slice(0, mediaIdx + 1) : segs;
      if (mediaSegs.length > 0) {
        mediaDataset = `${pool}/${mediaSegs.join('/')}`;
      }
    } else {
      mediaDataset = `${pool}/media`;
    }
  }

  return { pool, dataset, mediaDataset, mountPath: targetPath };
}

export function suggestNonNestedDataRoot(
  rawPath: string,
  pool = 'tank',
  isZfs = true,
): string {
  const cleanPool =
    pool
      .trim()
      .replace(/^\/+|\/+$/g, '')
      .split('/')[0]
      .replace(/[^a-zA-Z0-9_.-]+/g, '') || 'tank';
  const trimmed = rawPath.trim().replace(/\/+$/, '');
  if (!trimmed.endsWith('/media')) return trimmed || `/${cleanPool}/data`;
  const parent = trimmed.slice(0, -'/media'.length).replace(/\/+$/, '');
  if (!parent || parent === '/') {
    return isZfs ? `/${cleanPool}/data` : '/srv/arrstack/data';
  }
  if (isZfs && (parent === `/${cleanPool}` || parent === `/mnt/${cleanPool}`)) {
    return `${parent}/data`;
  }
  return parent;
}

export function buildProxmoxNet0Spec(config: StackConfig): string {
  const bridge = config.host.proxmoxBridge.trim() || 'vmbr0';
  const parts = [`name=eth0`, `bridge=${bridge}`];
  if (config.host.proxmoxIpMode === 'static' && config.host.proxmoxStaticIp.trim()) {
    parts.push(`ip=${config.host.proxmoxStaticIp.trim()}`);
    if (config.host.proxmoxGateway.trim()) {
      parts.push(`gw=${config.host.proxmoxGateway.trim()}`);
    }
  } else {
    parts.push(`ip=dhcp`);
  }
  if (config.host.proxmoxIpv6Mode === 'dhcp') {
    parts.push(`ip6=dhcp`);
  } else if (config.host.proxmoxIpv6Mode === 'slaac') {
    parts.push(`ip6=auto`);
  }
  const vlan = config.host.proxmoxVlanTag.trim();
  if (/^\d+$/.test(vlan)) {
    parts.push(`tag=${vlan}`);
  }
  if (config.host.proxmoxMacAddress.trim()) {
    parts.push(`hwaddr=${config.host.proxmoxMacAddress.trim()}`);
  }
  if (/^\d+$/.test(config.host.proxmoxMtu.trim())) {
    parts.push(`mtu=${config.host.proxmoxMtu.trim()}`);
  }
  if (config.host.proxmoxFirewall) {
    parts.push(`firewall=1`);
  }
  return parts.join(',');
}

export function buildProxmoxFeaturesSpec(config: StackConfig): string {
  const feats: string[] = [];
  if (config.host.proxmoxFeatureNesting) feats.push('nesting=1');
  if (config.host.proxmoxFeatureKeyctl) feats.push('keyctl=1');
  if (config.host.proxmoxFeatureFuse) feats.push('fuse=1');
  return feats.join(',');
}

export function buildProxmoxCreatePreview(config: StackConfig): string {
  const zfsTarget = deriveZfsDataset(config);
  const ctid = config.host.proxmoxLxcId.trim() || '105';
  const hostname = sanitizeSlug(config.host.proxmoxLxcHostname || config.stackName || 'arrstack', 'arrstack');
  const storage = config.host.proxmoxLxcStorage.trim() || 'local-lvm';
  const zfsHostPath = config.host.proxmoxZfsHostPath.trim() || `/${zfsTarget.pool}/data`;
  const net0 = buildProxmoxNet0Spec(config);
  const features = buildProxmoxFeaturesSpec(config);
  const unpriv = config.host.proxmoxUnprivileged ? 1 : 0;
  const hostUid = config.host.proxmoxUnprivileged ? 100000 + config.host.puid : config.host.puid;
  const hostGid = config.host.proxmoxUnprivileged ? 100000 + config.host.pgid : config.host.pgid;

  const extraFlags: string[] = [];
  if (features) extraFlags.push(`--features ${features}`);
  if (config.host.proxmoxDnsServer.trim()) extraFlags.push(`--nameserver ${config.host.proxmoxDnsServer.trim()}`);
  if (config.host.proxmoxSearchDomain.trim()) extraFlags.push(`--searchdomain ${config.host.proxmoxSearchDomain.trim()}`);
  if (config.host.proxmoxTags.trim()) extraFlags.push(`--tags ${config.host.proxmoxTags.trim()}`);
  extraFlags.push(`--onboot ${config.host.proxmoxLxcStartOnBoot ? 1 : 0}`);
  extraFlags.push(`--unprivileged ${unpriv}`);

  const cleanHostPath = zfsHostPath.replace(/\/+$/, '');
  const mediaHostPath = zfsTarget.mediaDataset !== zfsTarget.dataset ? `${cleanHostPath}/media` : '';

  return [
    `# Executed automatically by ./install.sh when run on your Proxmox VE host:`,
    `zfs create -p -o compression=lz4 -o atime=off -o recordsize=1M ${zfsTarget.dataset}`,
    ...(zfsTarget.mediaDataset !== zfsTarget.dataset
      ? [`zfs create -p -o compression=lz4 -o atime=off -o recordsize=1M ${zfsTarget.mediaDataset}`]
      : []),
    `pct create ${ctid} local:vztmpl/debian-12-standard.tar.zst --hostname ${hostname} --cores ${config.host.proxmoxLxcCores} --memory ${config.host.proxmoxLxcMemoryMb} --swap ${config.host.proxmoxLxcSwapMb} --rootfs ${storage}:${config.host.proxmoxLxcDiskGb} --net0 ${net0} ${extraFlags.join(' ')}`,
    `chown -R ${hostUid}:${hostGid} ${cleanHostPath} && chmod -R u+rwX,g+rwX,o+rX ${cleanHostPath}`,
    `pct set ${ctid} -mp0 ${cleanHostPath},mp=/mnt/data`,
    ...(mediaHostPath ? [`pct set ${ctid} -mp1 ${mediaHostPath},mp=/mnt/data/media`] : []),
  ].join('\n');
}

export function resolveEndpointHost(config: StackConfig): string {
  if (config.stackMode === 'dashboard-only') {
    return (config.existingStackHost || 'localhost').trim() || 'localhost';
  }
  return 'localhost';
}

export function getStackContainerImages(config: StackConfig): string[] {
  if (config.stackMode === 'dashboard-only') {
    if (config.dashboardMode === 'new-container' && config.services.homepage.enabled) {
      return [getServiceImage(config, 'homepage')];
    }
    return [];
  }
  const images = new Set<string>([
    getServiceImage(config, 'gluetun'),
    getServiceImage(config, 'qbittorrent'),
    getServiceImage(config, 'prowlarr'),
    getServiceImage(config, 'jellyfin'),
  ]);
  if (config.services.flaresolverr.enabled) images.add(getServiceImage(config, 'flaresolverr'));
  if (config.services.sonarr.enabled) images.add(getServiceImage(config, 'sonarr'));
  if (config.services.radarr.enabled) images.add(getServiceImage(config, 'radarr'));
  if (config.services.lidarr.enabled) images.add(getServiceImage(config, 'lidarr'));
  if (config.services.books.enabled) images.add(getServiceImage(config, 'books'));
  if (config.services.bazarr.enabled) images.add(getServiceImage(config, 'bazarr'));
  if (config.services.seerr.enabled) images.add(getServiceImage(config, 'seerr'));
  if (
    config.services.recyclarr.enabled &&
    (config.services.sonarr.enabled || config.services.radarr.enabled)
  ) {
    images.add(getServiceImage(config, 'recyclarr'));
  }
  if (config.services.homepage.enabled && config.dashboardMode !== 'existing-dashboard') {
    images.add(getServiceImage(config, 'homepage'));
  }
  if (config.services.portainer.enabled) {
    images.add(getServiceImage(config, 'portainer'));
  }
  if (config.services.updater.enabled && config.updatePolicy !== 'manual') {
    images.add(getServiceImage(config, 'updater'));
  }
  if (config.remoteAccess.mode === 'caddy-https') {
    images.add('caddy:2-alpine');
  } else if (config.remoteAccess.mode === 'tailscale') {
    images.add('tailscale/tailscale:latest');
  } else if (config.remoteAccess.mode === 'cloudflare-tunnel') {
    images.add('cloudflare/cloudflared:latest');
  }
  return Array.from(images).filter(Boolean);
}

export function validateStackConfig(config: StackConfig): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (config.stackMode === 'dashboard-only') {
    if (config.dashboardMode === 'new-container' && !isSafePath(config.host.configDir)) {
      issues.push({
        id: 'unsafe-paths',
        severity: 'error',
        area: 'paths',
        title: 'Invalid dashboard config directory',
        detail: 'Provide a clean Unix path for CONFIG_DIR (e.g. /srv/arrstack/config).',
        fixLabel: 'Reset to default /srv/arrstack paths',
        fixAction: 'fix-paths',
      });
    }
    if (config.dashboardMode === 'new-container' && (config.services.homepage.port < 1 || config.services.homepage.port > 65535)) {
      issues.push({
        id: 'invalid-dashboard-port',
        severity: 'error',
        area: 'ports',
        title: 'Invalid dashboard host port',
        detail: 'Choose a valid TCP port between 1 and 65535 for your dashboard container.',
      });
    }
    const existingHost = (config.existingStackHost || '').trim();
    if (!existingHost || /[;&|`$<>()\n\r"'\s]/.test(existingHost)) {
      issues.push({
        id: 'invalid-existing-host',
        severity: 'warning',
        area: 'paths',
        title: 'Existing ArrStack host IP/hostname looks empty or invalid',
        detail: 'Enter a LAN IP (e.g. 192.168.1.50) or hostname in Step 01 so dashboard links point to your real server.',
      });
    }
    return issues;
  }

  // 1. Path safety checks
  const pathsToCheck = [
    config.host.configDir,
    ...(config.host.storageMode === 'unified'
      ? [config.host.dataDir]
      : [
          config.host.splitPaths.torrentsDir,
          ...(config.services.sonarr.enabled ? [config.host.splitPaths.tvDir] : []),
          ...(config.services.sonarr.enabled && config.host.separateAnimeFolders
            ? [config.host.splitPaths.animeTvDir]
            : []),
          ...(config.services.radarr.enabled ? [config.host.splitPaths.moviesDir] : []),
          ...(config.services.lidarr.enabled ? [config.host.splitPaths.musicDir] : []),
          ...(config.services.books.enabled ? [config.host.splitPaths.booksDir] : []),
        ]),
    ...(config.host.os === 'proxmox-lxc' ? [config.host.proxmoxZfsHostPath] : []),
    ...config.host.customBindMounts.flatMap((m) => [m.hostPath, m.containerPath]),
  ];

  if (pathsToCheck.some((p) => !isSafePath(p))) {
    issues.push({
      id: 'unsafe-paths',
      severity: 'error',
      area: 'paths',
      title: 'Invalid or unsafe directory path',
      detail:
        'Paths must not be empty, contain "..", or include shell metacharacters. Use clean absolute Unix paths like /mnt/data or /tank/data.',
      fixLabel: 'Reset to default /srv/arrstack paths',
      fixAction: 'fix-paths',
    });
  } else if (
    config.host.storageMode === 'unified' &&
    config.host.configDir.replace(/\/+$/, '') === config.host.dataDir.replace(/\/+$/, '')
  ) {
    issues.push({
      id: 'same-config-data-dir',
      severity: 'error',
      area: 'paths',
      title: 'Config and Data directories must be separate',
      detail:
        'Using the same folder for /config databases and /data media breaks container organization and risks permission conflicts.',
      fixLabel: 'Separate /config and /data paths',
      fixAction: 'fix-paths',
    });
  }

  if (config.host.storageMode === 'unified') {
    const activeUnifiedRoot = (
      config.host.os === 'proxmox-lxc'
        ? config.host.proxmoxZfsHostPath
        : config.host.dataDir
    )
      .trim()
      .replace(/\/+$/, '');
    if (activeUnifiedRoot.endsWith('/media')) {
      const suggestedRoot = suggestNonNestedDataRoot(
        activeUnifiedRoot,
        config.host.zfsPoolName,
        isZfsPreset(config.host.os),
      );
      issues.push({
        id: 'nested-media-dir',
        severity: 'warning',
        area: 'paths',
        title: 'Root data path ends with "/media" (creates nested /media/media folders)',
        detail: `Unified /data mode automatically creates torrents/ and media/ subfolders inside "${activeUnifiedRoot}", producing "${activeUnifiedRoot}/media/tv" and "${activeUnifiedRoot}/media/movies". Use "${suggestedRoot}" so torrents/ and media/ sit cleanly side by side.`,
        fixLabel: `Use ${suggestedRoot}`,
        fixAction: 'fix-nested-media',
      });
    }
  }

  if (config.host.os === 'proxmox-lxc') {
    const ctid = config.host.proxmoxLxcId.trim();
    if (!/^\d{3,6}$/.test(ctid)) {
      issues.push({
        id: 'invalid-proxmox-ctid',
        severity: 'error',
        area: 'paths',
        title: 'Invalid Proxmox LXC Container ID',
        detail: 'Proxmox CTID must be a numeric container ID (e.g. 105).',
      });
    }
    if (
      config.host.proxmoxLxcCores < 1 ||
      config.host.proxmoxLxcMemoryMb < 512 ||
      config.host.proxmoxLxcDiskGb < 8
    ) {
      issues.push({
        id: 'invalid-proxmox-hardware',
        severity: 'error',
        area: 'dependencies',
        title: 'Proxmox LXC hardware below minimum requirements',
        detail: 'LXC requires at least 1 CPU core, 512 MB RAM, and an 8 GB RootFS disk.',
      });
    } else if (config.host.proxmoxLxcMemoryMb < 2048 || config.host.proxmoxLxcDiskGb < 16) {
      issues.push({
        id: 'low-proxmox-hardware',
        severity: 'warning',
        area: 'dependencies',
        title: 'Tight Proxmox LXC RAM or RootFS allocation',
        detail:
          'Docker images plus Jellyfin/Arr databases typically need at least 2048 MB RAM and 16 GB RootFS to avoid OOM kills or disk pressure.',
      });
    }
    if (config.host.proxmoxIpMode === 'static') {
      const staticIp = config.host.proxmoxStaticIp.trim();
      if (!/^\d{1,3}(?:\.\d{1,3}){3}\/(?:[1-9]|[12]\d|3[0-2])$/.test(staticIp)) {
        issues.push({
          id: 'invalid-proxmox-static-ip',
          severity: 'error',
          area: 'paths',
          title: 'Invalid Proxmox Static IPv4 CIDR',
          detail: 'Static IP must include a CIDR subnet mask (for example 192.168.1.50/24).',
        });
      }
      if (!config.host.proxmoxGateway.trim()) {
        issues.push({
          id: 'missing-proxmox-gateway',
          severity: 'warning',
          area: 'paths',
          title: 'Proxmox Static IP set without Gateway IP',
          detail: 'Without a Gateway IP (e.g. 192.168.1.1), the LXC cannot pull Docker images or reach your VPN.',
        });
      }
      if (!config.host.proxmoxDnsServer.trim()) {
        issues.push({
          id: 'missing-proxmox-dns',
          severity: 'warning',
          area: 'paths',
          title: 'Proxmox Static IPv4 has no DNS Server specified',
          detail: 'Static IPv4 LXCs do not receive DHCP DNS. Set a DNS server (such as 1.1.1.1 or your router IP) so apt-get and Docker can resolve domains inside the container.',
        });
      }
    }
    const vlan = config.host.proxmoxVlanTag.trim();
    if (vlan && (!/^\d+$/.test(vlan) || Number(vlan) < 1 || Number(vlan) > 4094)) {
      issues.push({
        id: 'invalid-proxmox-vlan',
        severity: 'error',
        area: 'paths',
        title: 'Invalid Proxmox VLAN Tag',
        detail: 'VLAN tag must be an integer between 1 and 4094.',
      });
    }
    if (!config.host.proxmoxFeatureNesting) {
      issues.push({
        id: 'proxmox-nesting-disabled',
        severity: 'warning',
        area: 'dependencies',
        title: 'Proxmox LXC nesting=1 is disabled',
        detail: 'Docker containers inside Proxmox LXC require nesting=1 (and keyctl=1 for unprivileged containers).',
      });
    }
    if (config.services.jellyfin.enabled) {
      if (config.jellyfin.hwAccel === 'intel-qsv' || config.jellyfin.hwAccel === 'amd-vaapi') {
        issues.push({
          id: 'proxmox-dri-passthrough',
          severity: 'info',
          area: 'dependencies',
          title: 'Proxmox LXC /dev/dri GPU passthrough',
          detail:
            'install.sh automatically binds /dev/dri from your Proxmox VE host into the LXC if present, or safely falls back to CPU transcoding if your host has no iGPU.',
        });
      } else if (config.jellyfin.hwAccel === 'nvidia-nvenc') {
        issues.push({
          id: 'proxmox-nvidia-driver',
          severity: 'warning',
          area: 'dependencies',
          title: 'NVIDIA NVENC inside Proxmox LXC requires matching drivers',
          detail:
            'Proxmox LXCs share the host kernel; install matching NVIDIA driver versions on both the Proxmox host and inside the LXC plus nvidia-container-toolkit, or switch to CPU / QuickSync.',
        });
      }
    }
  }

  if (config.host.storageMode === 'split-bind-mounts') {
    issues.push({
      id: 'split-bind-hardlink-note',
      severity: 'info',
      area: 'paths',
      title: 'Split bind mounts use cross-mount move/copy when spanning drives',
      detail:
        'Because /data/torrents and /data/media/* map to separate host bind mounts, imports across different pools or ZFS datasets will copy+delete instead of instant hardlinking.',
    });
  }

  // 2. Port collision detection
  const usedPorts = new Map<number, string[]>();
  const addPort = (port: number, owner: string) => {
    if (!port || port <= 0) return;
    const list = usedPorts.get(port) ?? [];
    list.push(owner);
    usedPorts.set(port, list);
  };

  (Object.keys(config.services) as ServiceId[]).forEach((id) => {
    const svc = config.services[id];
    if (!svc?.enabled) return;
    if (id === 'homepage' && config.dashboardMode === 'existing-dashboard') return;
    if (id === 'updater' && config.updatePolicy === 'manual') return;
    if (id === 'updater' && config.updatePolicy === 'watchtower-fork') return;
    if (svc.port > 0) {
      const label =
        id === 'homepage'
          ? DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].shortName
          : id === 'portainer'
            ? PORTAINER_MODE_OPTIONS[config.portainerMode].shortName
            : (SERVICE_CATALOG.find((s) => s.id === id)?.name ?? id);
      addPort(svc.port, label);
    }
  });
  addPort(config.qbittorrent.torrentPort, 'qBittorrent Torrent Port');
  if (config.remoteAccess.mode === 'caddy-https') {
    addPort(config.remoteAccess.caddyHttpPort, 'Caddy HTTP');
    addPort(config.remoteAccess.caddyHttpsPort, 'Caddy HTTPS');
  }

  const collisions = Array.from(usedPorts.entries()).filter(([, owners]) => owners.length > 1);
  if (collisions.length > 0) {
    const summary = collisions
      .map(([port, owners]) => `Port ${port} (${owners.join(' vs ')})`)
      .join('; ');
    issues.push({
      id: 'port-collisions',
      severity: 'error',
      area: 'ports',
      title: 'Host port conflict detected',
      detail: `Multiple enabled services claim the same host port: ${summary}.`,
      fixLabel: 'Auto-reassign conflicting ports',
      fixAction: 'reassign-ports',
    });
  }

  // 3. VPN credential checks
  const preset = VPN_PROVIDER_PRESETS.find((p) => p.id === config.vpn.provider);
  if (preset) {
    const missingFields = preset.fields.filter((f) => {
      if (!f.required) return false;
      if (f.protocols && !f.protocols.includes(config.vpn.protocol)) return false;
      const val = config.vpn.credentials[f.key];
      return typeof val === 'string' ? val.trim().length === 0 : !val;
    });

    if (missingFields.length > 0) {
      issues.push({
        id: 'missing-vpn-creds',
        severity: 'info',
        area: 'vpn',
        title: `Enter ${preset.name} (${config.vpn.protocol}) credentials in Step 03 or .env`,
        detail: `Required before starting Gluetun: ${missingFields
          .map((f) => f.label)
          .join(', ')}. Fill them in Step 03, paste into .env before running ./install.sh, or load the Test Sandbox.`,
        fixLabel: 'Load Test Sandbox VPN keys',
        fixAction: 'load-sandbox',
      });
    }
  }

  // 4. Cross-service dependency checks
  const cloudflareIndexers = config.prowlarr.selectedIndexers
    .map((id) => PROWLARR_INDEXER_PRESETS.find((idx) => idx.id === id))
    .filter((idx): idx is NonNullable<typeof idx> => Boolean(idx?.requiresFlareSolverr));

  if (cloudflareIndexers.length > 0 && !config.services.flaresolverr.enabled) {
    issues.push({
      id: 'missing-flaresolverr',
      severity: 'warning',
      area: 'dependencies',
      title: 'Cloudflare-protected indexers need FlareSolverr',
      detail: `You selected ${cloudflareIndexers
        .map((i) => i.name)
        .join(', ')}, which often hit Cloudflare challenges. Enable FlareSolverr so Prowlarr can bypass them automatically.`,
      fixLabel: 'Enable FlareSolverr',
      fixAction: 'enable-flaresolverr',
    });
  }

  if (
    config.services.bazarr.enabled &&
    !config.services.sonarr.enabled &&
    !config.services.radarr.enabled
  ) {
    issues.push({
      id: 'bazarr-no-arr',
      severity: 'warning',
      area: 'dependencies',
      title: 'Bazarr requires Sonarr or Radarr',
      detail:
        'Bazarr fetches subtitles strictly from Sonarr/Radarr libraries. Enable Sonarr/Radarr or disable Bazarr.',
      fixLabel: 'Disable orphaned Bazarr',
      fixAction: 'disable-orphans',
    });
  }

  if (
    config.services.recyclarr.enabled &&
    !config.services.sonarr.enabled &&
    !config.services.radarr.enabled
  ) {
    issues.push({
      id: 'recyclarr-no-arr',
      severity: 'warning',
      area: 'dependencies',
      title: 'Recyclarr has no Sonarr or Radarr target',
      detail:
        'Recyclarr syncs TRaSH Guides profiles into Sonarr and Radarr. Enable at least one or turn off Recyclarr.',
      fixLabel: 'Disable orphaned Recyclarr',
      fixAction: 'disable-orphans',
    });
  }

  if (config.services.books.enabled && config.booksEngine === 'readarr-legacy') {
    issues.push({
      id: 'readarr-legacy-note',
      severity: 'info',
      area: 'dependencies',
      title: 'Legacy Readarr requires community metadata proxy',
      detail:
        'Official Readarr metadata servers shut down in June 2025. After boot, set Metadata Provider Source to https://api.bookinfo.pro in Settings -> Development, or switch to Chaptarr.',
    });
  }

  if (config.host.puid === 0 || config.host.pgid === 0) {
    const safeIds = getRecommendedUidGid(config.host.os);
    const isProxmox = config.host.os === 'proxmox-lxc';
    issues.push({
      id: 'root-uid-warning',
      severity: 'warning',
      area: 'permissions',
      title: isProxmox
        ? 'Running containers as root (PUID/PGID 0) inside Proxmox LXC'
        : 'Running containers as root (PUID/PGID 0)',
      detail: isProxmox
        ? `Running "id" on a Proxmox VE host returns 0:0 because you are logged in as PVE root—do not copy 0:0 into PUID/PGID. Inside an unprivileged LXC, keep ${safeIds.puid}:${safeIds.pgid} so container processes map safely to unprivileged host sub-IDs.`
        : `Running "id" inside a root shell returns 0:0 and creates root-owned media files that are difficult to manage over SMB/NFS. Run "id" as your regular user and prefer ${safeIds.puid}:${safeIds.pgid}.`,
      fixLabel: `Use ${safeIds.puid}:${safeIds.pgid}`,
      fixAction: 'reset-safe-uid',
    });
  }

  if (config.remoteAccess.mode === 'caddy-https' && !config.remoteAccess.domain.trim()) {
    issues.push({
      id: 'missing-remote-domain',
      severity: 'warning',
      area: 'dependencies',
      title: 'Caddy HTTPS mode selected without a domain',
      detail:
        'Provide a hostname such as media.home.arpa or media.yourdomain.com so Caddyfile routes cleanly.',
    });
  }

  if (config.monitoring.webhookProvider !== 'none') {
    const rawWebhook = config.monitoring.webhookUrl.trim();
    if (!rawWebhook) {
      issues.push({
        id: 'missing-webhook-url',
        severity: 'info',
        area: 'dependencies',
        title: `${config.monitoring.webhookProvider === 'discord' ? 'Discord' : 'ntfy'} webhook URL not entered yet`,
        detail:
          'Add your webhook or topic URL inside the Health Monitor view or directly in .env (HEALTH_WEBHOOK_URL) before scheduling ./health.sh.',
      });
    } else if (!/^https?:\/\/\S+$/i.test(rawWebhook) || /[;&|`$<>()\n\r"']/.test(rawWebhook)) {
      issues.push({
        id: 'invalid-webhook-url',
        severity: 'warning',
        area: 'dependencies',
        title: 'Invalid Health Monitor webhook URL',
        detail:
          'Webhook URL must start with http:// or https:// without spaces or shell metacharacters.',
      });
    }
  }

  return issues;
}

export function generateEnvFile(config: StackConfig): string {
  const lines: string[] = [
    `# ==============================================================================`,
    `# ArrStack Studio — Environment Configuration`,
    `# Stack: ${sanitizeSlug(config.stackName)}`,
    `# ==============================================================================`,
    ``,
    `# --- Host Permissions & Locale ---`,
    `PUID=${config.host.puid}`,
    `PGID=${config.host.pgid}`,
    `UMASK=${escapeEnv(config.host.umask)}`,
    `TZ=${escapeEnv(config.host.timezone)}`,
    ``,
    `# --- Storage Paths (${config.host.storageMode === 'unified' ? 'Unified /data keeps atomic hardlinks working' : 'Split Bind Mounts across ZFS / external drives'}) ---`,
    `CONFIG_DIR=${escapeEnv(config.host.configDir)}`,
    ...(config.host.storageMode === 'unified'
      ? [`DATA_DIR=${escapeEnv(config.host.dataDir)}`]
      : [
          `TORRENTS_DIR=${escapeEnv(config.host.splitPaths.torrentsDir)}`,
          `TV_MEDIA_DIR=${escapeEnv(config.host.splitPaths.tvDir)}`,
          ...(config.host.separateAnimeFolders
            ? [`ANIME_TV_MEDIA_DIR=${escapeEnv(config.host.splitPaths.animeTvDir)}`]
            : []),
          `MOVIES_MEDIA_DIR=${escapeEnv(config.host.splitPaths.moviesDir)}`,
          `MUSIC_MEDIA_DIR=${escapeEnv(config.host.splitPaths.musicDir)}`,
          `BOOKS_MEDIA_DIR=${escapeEnv(config.host.splitPaths.booksDir)}`,
        ]),
    `STACK_NETWORK=${escapeEnv(sanitizeSlug(config.host.networkName, 'media-stack_net'))}`,
    ``,
    `# --- Gluetun VPN Configuration ---`,
    `VPN_SERVICE_PROVIDER=${escapeEnv(config.vpn.provider === 'custom-wireguard' || config.vpn.provider === 'custom-openvpn' ? 'custom' : config.vpn.provider)}`,
    `VPN_TYPE=${escapeEnv(config.vpn.protocol)}`,
  ];

  const creds = config.vpn.credentials;
  if (config.vpn.protocol === 'wireguard') {
    lines.push(`WIREGUARD_PRIVATE_KEY=${escapeEnv(creds.wireguardPrivateKey)}`);
    if (creds.wireguardAddresses) {
      lines.push(`WIREGUARD_ADDRESSES=${escapeEnv(creds.wireguardAddresses)}`);
    }
    if (config.vpn.provider === 'custom-wireguard') {
      lines.push(`WIREGUARD_PUBLIC_KEY=${escapeEnv(creds.wireguardPublicKey)}`);
      lines.push(`WIREGUARD_ENDPOINT_IP=${escapeEnv(creds.wireguardEndpointIp)}`);
      lines.push(`WIREGUARD_ENDPOINT_PORT=${escapeEnv(creds.wireguardEndpointPort || '51820')}`);
    }
    if (creds.wireguardPresharedKey) {
      lines.push(`WIREGUARD_PRESHARED_KEY=${escapeEnv(creds.wireguardPresharedKey)}`);
    }
  }

  if (
    config.vpn.protocol === 'openvpn' ||
    config.vpn.provider === 'pia'
  ) {
    if (creds.openvpnUser || config.vpn.protocol === 'openvpn' || config.vpn.provider === 'pia') {
      lines.push(`OPENVPN_USER=${escapeEnv(creds.openvpnUser)}`);
      lines.push(`OPENVPN_PASSWORD=${escapeEnv(creds.openvpnPassword)}`);
    }
    if (config.vpn.provider === 'custom-openvpn') {
      lines.push(`OPENVPN_CUSTOM_CONFIG=${escapeEnv(creds.customOvpnPath || '/gluetun/custom.ovpn')}`);
    }
  }

  if (creds.serverCountries) {
    lines.push(`SERVER_COUNTRIES=${escapeEnv(creds.serverCountries)}`);
  }
  if (creds.serverCities && config.vpn.provider === 'mullvad') {
    lines.push(`SERVER_CITIES=${escapeEnv(creds.serverCities)}`);
  }
  if (creds.serverRegions && config.vpn.provider === 'pia') {
    lines.push(`SERVER_REGIONS=${escapeEnv(creds.serverRegions)}`);
  }

  const providerPreset = VPN_PROVIDER_PRESETS.find((p) => p.id === config.vpn.provider);
  if (providerPreset?.supportsPortForwarding) {
    lines.push(`VPN_PORT_FORWARDING=${creds.portForwarding ? 'on' : 'off'}`);
  }

  lines.push(
    ``,
    `# --- WebUI & Service Ports ---`,
    `GLUETUN_PORT=${config.services.gluetun.port}`,
    `QBIT_PORT=${config.services.qbittorrent.port}`,
    `TORRENT_PORT=${config.qbittorrent.torrentPort}`,
    `PROWLARR_PORT=${config.services.prowlarr.port}`,
    `JELLYFIN_PORT=${config.services.jellyfin.port}`,
  );

  if (config.services.sonarr.enabled) lines.push(`SONARR_PORT=${config.services.sonarr.port}`);
  if (config.services.radarr.enabled) lines.push(`RADARR_PORT=${config.services.radarr.port}`);
  if (config.services.lidarr.enabled) lines.push(`LIDARR_PORT=${config.services.lidarr.port}`);
  if (config.services.books.enabled) lines.push(`BOOKS_PORT=${config.services.books.port}`);
  if (config.services.bazarr.enabled) lines.push(`BAZARR_PORT=${config.services.bazarr.port}`);
  if (config.services.seerr.enabled) lines.push(`SEERR_PORT=${config.services.seerr.port}`);
  if (config.services.flaresolverr.enabled) {
    lines.push(`FLARESOLVERR_PORT=${config.services.flaresolverr.port}`);
  }
  if (config.services.homepage.enabled && config.dashboardMode !== 'existing-dashboard') {
    lines.push(`DASHBOARD_PORT=${config.services.homepage.port}`);
    if (config.dashboardEngine === 'homarr') {
      lines.push(`HOMARR_ENCRYPTION_KEY=`);
    }
  }
  if (config.services.portainer.enabled) {
    lines.push(`PORTAINER_PORT=${config.services.portainer.port}`);
    if (config.portainerMode === 'agent' && config.portainerAgentSecret.trim()) {
      lines.push(`PORTAINER_AGENT_SECRET=${escapeEnv(config.portainerAgentSecret.trim())}`);
    }
  }
  if (config.services.updater.enabled && config.updatePolicy === 'wud') {
    lines.push(`WUD_PORT=${config.services.updater.port}`);
  }

  if (isZfsPreset(config.host.os)) {
    const zfsTarget = deriveZfsDataset(config);
    lines.push(
      ``,
      `# --- ZFS Dataset Provisioning (Managed by install.sh & uninstall.sh) ---`,
      `ZFS_POOL_NAME=${escapeEnv(zfsTarget.pool)}`,
      `ZFS_DATASET=${escapeEnv(zfsTarget.dataset)}`,
      `ZFS_MEDIA_DATASET=${escapeEnv(zfsTarget.mediaDataset)}`,
    );
  }

  if (config.host.os === 'proxmox-lxc') {
    const net0Spec = buildProxmoxNet0Spec(config);
    const featuresSpec = buildProxmoxFeaturesSpec(config);
    lines.push(
      ``,
      `# --- Proxmox VE LXC & ZFS Bind Mount Settings (Used by install.sh & uninstall.sh) ---`,
      `PROXMOX_CTID=${escapeEnv(config.host.proxmoxLxcId || '105')}`,
      `PROXMOX_HOSTNAME=${escapeEnv(sanitizeSlug(config.host.proxmoxLxcHostname || 'media-stack', 'media-stack'))}`,
      `PROXMOX_LXC_STORAGE=${escapeEnv(config.host.proxmoxLxcStorage || 'local-lvm')}`,
      `PROXMOX_BRIDGE=${escapeEnv(config.host.proxmoxBridge || 'vmbr0')}`,
      `PROXMOX_ZFS_HOST_PATH=${escapeEnv(config.host.proxmoxZfsHostPath || '/tank/data')}`,
      `PROXMOX_LXC_MOUNT_TARGET=/mnt/data`,
      `PROXMOX_CORES=${Math.max(1, Math.round(config.host.proxmoxLxcCores || 4))}`,
      `PROXMOX_MEMORY_MB=${Math.max(512, Math.round(config.host.proxmoxLxcMemoryMb || 4096))}`,
      `PROXMOX_SWAP_MB=${Math.max(0, Math.round(config.host.proxmoxLxcSwapMb ?? 512))}`,
      `PROXMOX_DISK_GB=${Math.max(8, Math.round(config.host.proxmoxLxcDiskGb || 24))}`,
      `PROXMOX_ONBOOT=${config.host.proxmoxLxcStartOnBoot ? 1 : 0}`,
      `PROXMOX_NET0=${escapeEnv(net0Spec)}`,
      `PROXMOX_DNS_SERVER=${escapeEnv(config.host.proxmoxDnsServer.trim())}`,
      `PROXMOX_SEARCH_DOMAIN=${escapeEnv(config.host.proxmoxSearchDomain.trim())}`,
      `PROXMOX_UNPRIVILEGED=${config.host.proxmoxUnprivileged ? 1 : 0}`,
      `PROXMOX_FEATURES=${escapeEnv(featuresSpec)}`,
      `PROXMOX_LOCALE=${escapeEnv(config.host.proxmoxLocale.trim() || 'en_US.UTF-8')}`,
      `PROXMOX_TAGS=${escapeEnv(config.host.proxmoxTags.trim())}`,
      `PROXMOX_ENABLE_SSH=${config.host.proxmoxEnableSsh ? 1 : 0}`,
      `PROXMOX_ROOT_PASSWORD=${escapeEnv(config.host.proxmoxRootPassword)}`,
      `PROXMOX_CREATE_SUDO_USER=${config.host.proxmoxCreateSudoUser ? 1 : 0}`,
      `PROXMOX_USERNAME=${escapeEnv(sanitizeSlug(config.host.proxmoxUsername || 'arrstack', 'arrstack'))}`,
      `PROXMOX_USER_PASSWORD=${escapeEnv(config.host.proxmoxUserPassword)}`,
      `PROXMOX_SSH_PUBLIC_KEY=${escapeEnv(config.host.proxmoxSshPublicKey.trim())}`,
    );
  }

  lines.push(
    ``,
    `# --- Remote Access (${config.remoteAccess.mode}) ---`,
    `REMOTE_ACCESS_MODE=${escapeEnv(config.remoteAccess.mode)}`,
  );
  if (config.remoteAccess.mode === 'caddy-https') {
    lines.push(
      `REMOTE_DOMAIN=${escapeEnv(config.remoteAccess.domain || 'media.home.arpa')}`,
      `CADDY_HTTP_PORT=${config.remoteAccess.caddyHttpPort}`,
      `CADDY_HTTPS_PORT=${config.remoteAccess.caddyHttpsPort}`,
    );
  } else if (config.remoteAccess.mode === 'tailscale') {
    lines.push(
      `TAILSCALE_HOSTNAME=${escapeEnv(sanitizeSlug(config.remoteAccess.tailscaleHostname || 'media-stack', 'media-stack'))}`,
      `TAILSCALE_AUTHKEY=`,
    );
  } else if (config.remoteAccess.mode === 'cloudflare-tunnel') {
    lines.push(`CLOUDFLARE_TUNNEL_TOKEN=`);
  }

  lines.push(
    ``,
    `# --- qBittorrent Credentials (Applied by auto-wire.py) ---`,
    `QBIT_USER=${escapeEnv(config.qbittorrent.username)}`,
    `QBIT_PASS=${escapeEnv(config.qbittorrent.password)}`,
    ``,
    `# --- API Keys (Auto-populated by auto-wire.py after first boot) ---`,
    `SONARR_API_KEY=`,
    `RADARR_API_KEY=`,
    `PROWLARR_API_KEY=`,
    `LIDARR_API_KEY=`,
    `BOOKS_API_KEY=`,
    `BAZARR_API_KEY=`,
    ``,
    `# --- Stack Health Monitor & Webhook Alerts (Used by health.sh) ---`,
    `HEALTH_WEBHOOK_PROVIDER=${escapeEnv(config.monitoring.webhookProvider)}`,
    `HEALTH_WEBHOOK_URL=${escapeEnv(config.monitoring.webhookUrl.trim())}`,
    `HEALTH_NOTIFY_UNHEALTHY=${config.monitoring.notifyOnUnhealthy ? 'true' : 'false'}`,
    `HEALTH_NOTIFY_VPN_LEAK=${config.monitoring.notifyOnVpnLeak ? 'true' : 'false'}`,
  );

  return lines.join('\n') + '\n';
}

export function generateDashboardComposeSnippet(config: StackConfig): string {
  const dashEngine = config.dashboardEngine || 'homepage';
  const dashImage = getServiceImage(config, 'homepage');
  const existingNetRaw = config.existingDashboardNetwork.trim();
  const existingNet = existingNetRaw ? sanitizeSlug(existingNetRaw, '') : '';
  const serviceNetworks = existingNet
    ? [`      - stack_net`, `      - existing_dashboard_net`]
    : [`      - stack_net`];

  const lines: string[] = [
    `# Dashboard Integration Docker Compose Snippet (${DASHBOARD_ENGINE_OPTIONS[dashEngine].shortName})`,
    `# Merge into your existing docker-compose.yml or run standalone.`,
    `services:`,
  ];

  if (dashEngine === 'homepage') {
    lines.push(
      `  homepage:`,
      `    image: ${dashImage}`,
      `    container_name: homepage`,
      `    ports:`,
      `      - "\${DASHBOARD_PORT:-${config.services.homepage.port}}:3000"`,
      `    environment:`,
      `      - PUID=\${PUID:-${config.host.puid}}`,
      `      - PGID=\${PGID:-${config.host.pgid}}`,
      `      - HOMEPAGE_ALLOWED_HOSTS=*`,
      `    volumes:`,
      `      - "./homepage:/app/config"`,
      `      - "/var/run/docker.sock:/var/run/docker.sock:ro"`,
      `    networks:`,
      ...serviceNetworks,
      `    healthcheck:`,
      `      test: ["CMD-SHELL", "wget -q --spider http://localhost:3000/api/healthcheck >/dev/null 2>&1 || wget -q --spider http://localhost:3000/ || exit 1"]`,
      `      interval: 30s`,
      `      timeout: 10s`,
      `      retries: 3`,
      `      start_period: 20s`,
      `    restart: unless-stopped`,
    );
  } else if (dashEngine === 'homarr') {
    lines.push(
      `  homarr:`,
      `    image: ${dashImage}`,
      `    container_name: homarr`,
      `    ports:`,
      `      - "\${DASHBOARD_PORT:-${config.services.homepage.port}}:7575"`,
      `    environment:`,
      `      - TZ=\${TZ:-${config.host.timezone}}`,
      `      - SECRET_ENCRYPTION_KEY=\${HOMARR_ENCRYPTION_KEY}`,
      `    volumes:`,
      `      - "\${CONFIG_DIR:-./config}/homarr:/appdata"`,
      `      - "/var/run/docker.sock:/var/run/docker.sock"`,
      `    networks:`,
      ...serviceNetworks,
      `    restart: unless-stopped`,
    );
  } else if (dashEngine === 'heimdall') {
    lines.push(
      `  heimdall:`,
      `    image: ${dashImage}`,
      `    container_name: heimdall`,
      `    ports:`,
      `      - "\${DASHBOARD_PORT:-${config.services.homepage.port}}:80"`,
      `    environment:`,
      `      - PUID=\${PUID:-${config.host.puid}}`,
      `      - PGID=\${PGID:-${config.host.pgid}}`,
      `      - TZ=\${TZ:-${config.host.timezone}}`,
      `    volumes:`,
      `      - "\${CONFIG_DIR:-./config}/heimdall:/config"`,
      `    networks:`,
      ...serviceNetworks,
      `    restart: unless-stopped`,
    );
  } else {
    lines.push(
      `  dashy:`,
      `    image: ${dashImage}`,
      `    container_name: dashy`,
      `    ports:`,
      `      - "\${DASHBOARD_PORT:-${config.services.homepage.port}}:8080"`,
      `    environment:`,
      `      - NODE_ENV=production`,
      `      - UID=\${PUID:-${config.host.puid}}`,
      `      - GID=\${PGID:-${config.host.pgid}}`,
      `    volumes:`,
      `      - "./dashy/conf.yml:/app/user-data/conf.yml:ro"`,
      `    networks:`,
      ...serviceNetworks,
      `    restart: unless-stopped`,
    );
  }

  lines.push(
    ``,
    `networks:`,
    `  stack_net:`,
    `    name: \${STACK_NETWORK:-${sanitizeSlug(config.host.networkName, 'arrstack_net')}}`,
    `    driver: bridge`,
    ...(existingNet
      ? [
          `  existing_dashboard_net:`,
          `    name: ${existingNet}`,
          `    external: true`,
        ]
      : []),
  );

  return lines.join('\n') + '\n';
}

export function generateDockerCompose(config: StackConfig): string {
  if (config.stackMode === 'dashboard-only') {
    return [
      `# Generated by ArrStack Studio — Standalone Dashboard Integration`,
      `name: ${sanitizeSlug(config.stackName)}`,
      ``,
      generateDashboardComposeSnippet(config).trimEnd(),
    ].join('\n') + '\n';
  }

  const existingNetRaw =
    config.services.homepage.enabled && config.dashboardMode === 'existing-dashboard'
      ? config.existingDashboardNetwork.trim()
      : '';
  const existingNet = existingNetRaw ? sanitizeSlug(existingNetRaw, '') : '';
  const serviceNetworks = existingNet
    ? [`      - stack_net`, `      - existing_dashboard_net`]
    : [`      - stack_net`];

  const lines: string[] = [
    `# Generated by ArrStack Studio — Unified Hardlink & Gluetun Kill-Switch Architecture`,
    `name: ${sanitizeSlug(config.stackName)}`,
    ``,
    `services:`,
  ];

  // 1. Gluetun VPN Gateway
  lines.push(
    `  gluetun:`,
    `    image: ${getServiceImage(config, 'gluetun')}`,
    `    container_name: gluetun`,
    `    cap_add:`,
    `      - NET_ADMIN`,
    `    devices:`,
    `      - /dev/net/tun:/dev/net/tun`,
    `    ports:`,
    `      - "\${GLUETUN_PORT}:8000"`,
    `      - "\${QBIT_PORT}:8080"`,
    `      - "\${TORRENT_PORT}:6881"`,
    `      - "\${TORRENT_PORT}:6881/udp"`,
    `    environment:`,
    `      - VPN_SERVICE_PROVIDER=\${VPN_SERVICE_PROVIDER}`,
    `      - VPN_TYPE=\${VPN_TYPE}`,
    `      - TZ=\${TZ}`,
    `      - PUID=\${PUID}`,
    `      - PGID=\${PGID}`,
    `      - FIREWALL_INPUT_PORTS=8000,8080`,
    `      - FIREWALL_OUTBOUND_SUBNETS=172.16.0.0/12,192.168.0.0/16,10.0.0.0/8`,
  );

  if (config.vpn.protocol === 'wireguard') {
    lines.push(`      - WIREGUARD_PRIVATE_KEY=\${WIREGUARD_PRIVATE_KEY}`);
    if (config.vpn.credentials.wireguardAddresses) {
      lines.push(`      - WIREGUARD_ADDRESSES=\${WIREGUARD_ADDRESSES}`);
    }
    if (config.vpn.provider === 'custom-wireguard') {
      lines.push(
        `      - WIREGUARD_PUBLIC_KEY=\${WIREGUARD_PUBLIC_KEY}`,
        `      - WIREGUARD_ENDPOINT_IP=\${WIREGUARD_ENDPOINT_IP}`,
        `      - WIREGUARD_ENDPOINT_PORT=\${WIREGUARD_ENDPOINT_PORT}`,
      );
    }
    if (config.vpn.credentials.wireguardPresharedKey) {
      lines.push(`      - WIREGUARD_PRESHARED_KEY=\${WIREGUARD_PRESHARED_KEY}`);
    }
  }

  if (
    config.vpn.protocol === 'openvpn' ||
    config.vpn.provider === 'pia'
  ) {
    if (
      config.vpn.credentials.openvpnUser ||
      config.vpn.protocol === 'openvpn' ||
      config.vpn.provider === 'pia'
    ) {
      lines.push(
        `      - OPENVPN_USER=\${OPENVPN_USER}`,
        `      - OPENVPN_PASSWORD=\${OPENVPN_PASSWORD}`,
      );
    }
    if (config.vpn.provider === 'custom-openvpn') {
      lines.push(`      - OPENVPN_CUSTOM_CONFIG=\${OPENVPN_CUSTOM_CONFIG}`);
    }
  }

  if (config.vpn.credentials.serverCountries) {
    lines.push(`      - SERVER_COUNTRIES=\${SERVER_COUNTRIES}`);
  }
  if (config.vpn.credentials.serverCities && config.vpn.provider === 'mullvad') {
    lines.push(`      - SERVER_CITIES=\${SERVER_CITIES}`);
  }
  if (config.vpn.credentials.serverRegions && config.vpn.provider === 'pia') {
    lines.push(`      - SERVER_REGIONS=\${SERVER_REGIONS}`);
  }
  const providerPreset = VPN_PROVIDER_PRESETS.find((p) => p.id === config.vpn.provider);
  if (providerPreset?.supportsPortForwarding) {
    lines.push(`      - VPN_PORT_FORWARDING=\${VPN_PORT_FORWARDING}`);
    if (config.vpn.credentials.portForwarding && config.vpn.credentials.autoSyncPortForwarding) {
      lines.push(
        `      - 'VPN_PORT_FORWARDING_UP_COMMAND=/bin/sh -c ''wget -O- -nv --retry-connrefused --post-data "json={\\"listen_port\\":{{PORT}},\\"current_network_interface\\":\\"{{VPN_INTERFACE}}\\",\\"random_port\\":false,\\"upnp\\":false}" http://127.0.0.1:8080/api/v2/app/setPreferences'''`,
        `      - 'VPN_PORT_FORWARDING_DOWN_COMMAND=/bin/sh -c ''wget -O- -nv --retry-connrefused --post-data "json={\\"listen_port\\":0,\\"current_network_interface\\":\\"lo\\"}" http://127.0.0.1:8080/api/v2/app/setPreferences'''`,
      );
    }
  }

  lines.push(
    `    volumes:`,
    `      - "\${CONFIG_DIR}/gluetun:/gluetun"`,
    `    networks:`,
    ...serviceNetworks,
    `    healthcheck:`,
    `      test: ["CMD", "/gluetun-entrypoint", "healthcheck"]`,
    `      interval: 15s`,
    `      timeout: 10s`,
    `      retries: 5`,
    `      start_period: 15s`,
    `    restart: unless-stopped`,
    ``,
  );

  // 2. qBittorrent (routed through Gluetun)
  lines.push(
    `  qbittorrent:`,
    `    image: ${getServiceImage(config, 'qbittorrent')}`,
    `    container_name: qbittorrent`,
    `    network_mode: "service:gluetun"`,
    `    depends_on:`,
    `      gluetun:`,
    `        condition: service_healthy`,
    `    environment:`,
    `      - PUID=\${PUID}`,
    `      - PGID=\${PGID}`,
    `      - UMASK=\${UMASK}`,
    `      - TZ=\${TZ}`,
    `      - WEBUI_PORT=8080`,
    `    volumes:`,
    `      - "\${CONFIG_DIR}/qbittorrent:/config"`,
    `      - "${config.host.storageMode === 'unified' ? '${DATA_DIR}/torrents' : '${TORRENTS_DIR}'}:/data/torrents"`,
    ...config.host.customBindMounts
      .filter((m) => m.target === 'downloads-only')
      .map(
        (m) =>
          `      - "${escapeYamlVolumePath(m.hostPath)}:${escapeYamlVolumePath(m.containerPath)}${m.readOnly ? ':ro' : ''}"`,
      ),
    `    healthcheck:`,
    `      test: ["CMD-SHELL", "curl -sf http://localhost:8080/ >/dev/null || exit 1"]`,
    `      interval: 30s`,
    `      timeout: 10s`,
    `      retries: 3`,
    `      start_period: 20s`,
    `    restart: unless-stopped`,
    ``,
  );

  // 3. Prowlarr
  lines.push(
    `  prowlarr:`,
    `    image: ${getServiceImage(config, 'prowlarr')}`,
    `    container_name: prowlarr`,
    `    ports:`,
    `      - "\${PROWLARR_PORT}:9696"`,
    `    environment:`,
    `      - PUID=\${PUID}`,
    `      - PGID=\${PGID}`,
    `      - UMASK=\${UMASK}`,
    `      - TZ=\${TZ}`,
    `    volumes:`,
    `      - "\${CONFIG_DIR}/prowlarr:/config"`,
    `    networks:`,
    ...serviceNetworks,
    `    healthcheck:`,
    `      test: ["CMD-SHELL", "curl -sf http://localhost:9696/ping >/dev/null || exit 1"]`,
    `      interval: 30s`,
    `      timeout: 10s`,
    `      retries: 3`,
    `      start_period: 25s`,
    `    restart: unless-stopped`,
    ``,
  );

  // 4. FlareSolverr
  if (config.services.flaresolverr.enabled) {
    lines.push(
      `  flaresolverr:`,
      `    image: ${getServiceImage(config, 'flaresolverr')}`,
      `    container_name: flaresolverr`,
      `    ports:`,
      `      - "\${FLARESOLVERR_PORT}:8191"`,
      `    environment:`,
      `      - LOG_LEVEL=info`,
      `      - TZ=\${TZ}`,
      `    networks:`,
      ...serviceNetworks,
      `    healthcheck:`,
      `      test: ["CMD-SHELL", "curl -sf http://localhost:8191/health >/dev/null || wget -q --spider http://localhost:8191/health || exit 1"]`,
      `      interval: 30s`,
      `      timeout: 10s`,
      `      retries: 3`,
      `      start_period: 20s`,
      `    restart: unless-stopped`,
      ``,
    );
  }

  // 5. Sonarr
  if (config.services.sonarr.enabled) {
    lines.push(
      `  sonarr:`,
      `    image: ${getServiceImage(config, 'sonarr')}`,
      `    container_name: sonarr`,
      `    ports:`,
      `      - "\${SONARR_PORT}:8989"`,
      `    environment:`,
      `      - PUID=\${PUID}`,
      `      - PGID=\${PGID}`,
      `      - UMASK=\${UMASK}`,
      `      - TZ=\${TZ}`,
      `    volumes:`,
      `      - "\${CONFIG_DIR}/sonarr:/config"`,
      ...(config.host.storageMode === 'unified'
        ? [`      - "\${DATA_DIR}:/data"`]
        : [
            `      - "\${TORRENTS_DIR}:/data/torrents"`,
            `      - "\${TV_MEDIA_DIR}:/data/media/tv"`,
            ...(config.host.separateAnimeFolders
              ? [`      - "\${ANIME_TV_MEDIA_DIR}:/data/media/anime"`]
              : []),
          ]),
      ...config.host.customBindMounts
        .filter((m) => m.target === 'all-media')
        .map(
          (m) =>
            `      - "${escapeYamlVolumePath(m.hostPath)}:${escapeYamlVolumePath(m.containerPath)}${m.readOnly ? ':ro' : ''}"`,
        ),
      `    networks:`,
      ...serviceNetworks,
      `    healthcheck:`,
      `      test: ["CMD-SHELL", "curl -sf http://localhost:8989/ping >/dev/null || exit 1"]`,
      `      interval: 30s`,
      `      timeout: 10s`,
      `      retries: 3`,
      `      start_period: 25s`,
      `    restart: unless-stopped`,
      ``,
    );
  }

  // 6. Radarr
  if (config.services.radarr.enabled) {
    lines.push(
      `  radarr:`,
      `    image: ${getServiceImage(config, 'radarr')}`,
      `    container_name: radarr`,
      `    ports:`,
      `      - "\${RADARR_PORT}:7878"`,
      `    environment:`,
      `      - PUID=\${PUID}`,
      `      - PGID=\${PGID}`,
      `      - UMASK=\${UMASK}`,
      `      - TZ=\${TZ}`,
      `    volumes:`,
      `      - "\${CONFIG_DIR}/radarr:/config"`,
      ...(config.host.storageMode === 'unified'
        ? [`      - "\${DATA_DIR}:/data"`]
        : [
            `      - "\${TORRENTS_DIR}:/data/torrents"`,
            `      - "\${MOVIES_MEDIA_DIR}:/data/media/movies"`,
          ]),
      ...config.host.customBindMounts
        .filter((m) => m.target === 'all-media')
        .map(
          (m) =>
            `      - "${escapeYamlVolumePath(m.hostPath)}:${escapeYamlVolumePath(m.containerPath)}${m.readOnly ? ':ro' : ''}"`,
        ),
      `    networks:`,
      ...serviceNetworks,
      `    healthcheck:`,
      `      test: ["CMD-SHELL", "curl -sf http://localhost:7878/ping >/dev/null || exit 1"]`,
      `      interval: 30s`,
      `      timeout: 10s`,
      `      retries: 3`,
      `      start_period: 25s`,
      `    restart: unless-stopped`,
      ``,
    );
  }

  // 7. Lidarr
  if (config.services.lidarr.enabled) {
    lines.push(
      `  lidarr:`,
      `    image: ${getServiceImage(config, 'lidarr')}`,
      `    container_name: lidarr`,
      `    ports:`,
      `      - "\${LIDARR_PORT}:8686"`,
      `    environment:`,
      `      - PUID=\${PUID}`,
      `      - PGID=\${PGID}`,
      `      - UMASK=\${UMASK}`,
      `      - TZ=\${TZ}`,
      `    volumes:`,
      `      - "\${CONFIG_DIR}/lidarr:/config"`,
      ...(config.host.storageMode === 'unified'
        ? [`      - "\${DATA_DIR}:/data"`]
        : [
            `      - "\${TORRENTS_DIR}:/data/torrents"`,
            `      - "\${MUSIC_MEDIA_DIR}:/data/media/music"`,
          ]),
      ...config.host.customBindMounts
        .filter((m) => m.target === 'all-media')
        .map(
          (m) =>
            `      - "${escapeYamlVolumePath(m.hostPath)}:${escapeYamlVolumePath(m.containerPath)}${m.readOnly ? ':ro' : ''}"`,
        ),
      `    networks:`,
      ...serviceNetworks,
      `    healthcheck:`,
      `      test: ["CMD-SHELL", "curl -sf http://localhost:8686/ping >/dev/null || exit 1"]`,
      `      interval: 30s`,
      `      timeout: 10s`,
      `      retries: 3`,
      `      start_period: 25s`,
      `    restart: unless-stopped`,
      ``,
    );
  }

  // 8. Books (Chaptarr / Bookshelf / Readarr)
  if (config.services.books.enabled) {
    const booksInternalPort = config.booksEngine === 'chaptarr' ? 8789 : 8787;
    lines.push(
      `  books:`,
      `    image: ${getServiceImage(config, 'books')}`,
      `    container_name: books`,
      `    ports:`,
      `      - "\${BOOKS_PORT}:${booksInternalPort}"`,
      `    environment:`,
      `      - PUID=\${PUID}`,
      `      - PGID=\${PGID}`,
      `      - UMASK=\${UMASK}`,
      `      - TZ=\${TZ}`,
      `    volumes:`,
      `      - "\${CONFIG_DIR}/books:/config"`,
      ...(config.host.storageMode === 'unified'
        ? [`      - "\${DATA_DIR}:/data"`]
        : [
            `      - "\${TORRENTS_DIR}:/data/torrents"`,
            `      - "\${BOOKS_MEDIA_DIR}:/data/media/books"`,
          ]),
      ...config.host.customBindMounts
        .filter((m) => m.target === 'all-media')
        .map(
          (m) =>
            `      - "${escapeYamlVolumePath(m.hostPath)}:${escapeYamlVolumePath(m.containerPath)}${m.readOnly ? ':ro' : ''}"`,
        ),
      `    networks:`,
      ...serviceNetworks,
      `    healthcheck:`,
      `      test: ["CMD-SHELL", "curl -sf http://localhost:8789/ping >/dev/null || curl -sf http://localhost:8787/ping >/dev/null || exit 1"]`,
      `      interval: 30s`,
      `      timeout: 10s`,
      `      retries: 3`,
      `      start_period: 25s`,
      `    restart: unless-stopped`,
      ``,
    );
  }

  // 9. Bazarr
  if (config.services.bazarr.enabled) {
    lines.push(
      `  bazarr:`,
      `    image: ${getServiceImage(config, 'bazarr')}`,
      `    container_name: bazarr`,
      `    ports:`,
      `      - "\${BAZARR_PORT}:6767"`,
      `    environment:`,
      `      - PUID=\${PUID}`,
      `      - PGID=\${PGID}`,
      `      - TZ=\${TZ}`,
      `    volumes:`,
      `      - "\${CONFIG_DIR}/bazarr:/config"`,
      ...(config.host.storageMode === 'unified'
        ? [`      - "\${DATA_DIR}/media:/data/media"`]
        : [
            ...(config.services.sonarr.enabled
              ? [
                  `      - "\${TV_MEDIA_DIR}:/data/media/tv"`,
                  ...(config.host.separateAnimeFolders
                    ? [`      - "\${ANIME_TV_MEDIA_DIR}:/data/media/anime"`]
                    : []),
                ]
              : []),
            ...(config.services.radarr.enabled
              ? [`      - "\${MOVIES_MEDIA_DIR}:/data/media/movies"`]
              : []),
          ]),
      `    networks:`,
      ...serviceNetworks,
      `    healthcheck:`,
      `      test: ["CMD-SHELL", "curl -sf http://localhost:6767/ >/dev/null || exit 1"]`,
      `      interval: 30s`,
      `      timeout: 10s`,
      `      retries: 3`,
      `      start_period: 25s`,
      `    restart: unless-stopped`,
      ``,
    );
  }

  // 10. Seerr (unified Overseerr + Jellyseerr)
  if (config.services.seerr.enabled) {
    lines.push(
      `  seerr:`,
      `    image: ${getServiceImage(config, 'seerr')}`,
      `    container_name: seerr`,
      `    init: true`,
      `    ports:`,
      `      - "\${SEERR_PORT}:5055"`,
      `    environment:`,
      `      - LOG_LEVEL=info`,
      `      - TZ=\${TZ}`,
      `      - PORT=5055`,
      `    volumes:`,
      `      - "\${CONFIG_DIR}/seerr:/app/config"`,
      `    networks:`,
      ...serviceNetworks,
      `    healthcheck:`,
      `      test: ["CMD-SHELL", "wget --no-verbose --tries=1 --spider http://localhost:5055/api/v1/status || exit 1"]`,
      `      start_period: 20s`,
      `      timeout: 5s`,
      `      interval: 15s`,
      `      retries: 3`,
      `    restart: unless-stopped`,
      ``,
    );
  }

  // 11. Recyclarr (TRaSH Guides sync)
  if (config.services.recyclarr.enabled && (config.services.sonarr.enabled || config.services.radarr.enabled)) {
    const cronMap = {
      daily: '@daily',
      weekly: '@weekly',
      manual: '',
    };
    const cronExpr = cronMap[config.recyclarr.syncSchedule];
    lines.push(
      `  recyclarr:`,
      `    image: ${getServiceImage(config, 'recyclarr')}`,
      `    container_name: recyclarr`,
      `    user: "\${PUID}:\${PGID}"`,
      `    environment:`,
      `      - TZ=\${TZ}`,
      `      - SONARR_API_KEY=\${SONARR_API_KEY}`,
      `      - RADARR_API_KEY=\${RADARR_API_KEY}`,
      ...(cronExpr ? [`      - CRON_SCHEDULE=${cronExpr}`] : []),
      `    volumes:`,
      `      - "\${CONFIG_DIR}/recyclarr:/config"`,
      `      - "./recyclarr.yml:/config/recyclarr.yml:ro"`,
      `    networks:`,
      ...serviceNetworks,
      `    restart: unless-stopped`,
      ``,
    );
  }

  // 12. Jellyfin
  lines.push(
    `  jellyfin:`,
    `    image: ${getServiceImage(config, 'jellyfin')}`,
    `    container_name: jellyfin`,
    `    ports:`,
    `      - "\${JELLYFIN_PORT}:8096"`,
    `    environment:`,
    `      - PUID=\${PUID}`,
    `      - PGID=\${PGID}`,
    `      - TZ=\${TZ}`,
  );
  if (config.jellyfin.publishedServerUrl.trim()) {
    lines.push(`      - JELLYFIN_PublishedServerUrl=${config.jellyfin.publishedServerUrl.trim()}`);
  }
  if (config.jellyfin.hwAccel === 'intel-qsv' || config.jellyfin.hwAccel === 'amd-vaapi') {
    lines.push(`    devices:`, `      - /dev/dri:/dev/dri`);
  }
  if (config.jellyfin.hwAccel === 'nvidia-nvenc') {
    lines.push(
      `    deploy:`,
      `      resources:`,
      `        reservations:`,
      `          devices:`,
      `            - driver: nvidia`,
      `              count: 1`,
      `              capabilities: [gpu]`,
    );
  }
  lines.push(
    `    volumes:`,
    `      - "\${CONFIG_DIR}/jellyfin:/config"`,
    ...(config.host.storageMode === 'unified'
      ? [`      - "\${DATA_DIR}/media:/data/media:ro"`]
      : [
          ...(config.services.sonarr.enabled
            ? [
                `      - "\${TV_MEDIA_DIR}:/data/media/tv:ro"`,
                ...(config.host.separateAnimeFolders
                  ? [`      - "\${ANIME_TV_MEDIA_DIR}:/data/media/anime:ro"`]
                  : []),
              ]
            : []),
          ...(config.services.radarr.enabled
            ? [`      - "\${MOVIES_MEDIA_DIR}:/data/media/movies:ro"`]
            : []),
          ...(config.services.lidarr.enabled
            ? [`      - "\${MUSIC_MEDIA_DIR}:/data/media/music:ro"`]
            : []),
          ...(config.services.books.enabled
            ? [`      - "\${BOOKS_MEDIA_DIR}:/data/media/books:ro"`]
            : []),
        ]),
    ...config.host.customBindMounts
      .filter((m) => m.target === 'all-media' || m.target === 'jellyfin-only')
      .map(
        (m) =>
          `      - "${escapeYamlVolumePath(m.hostPath)}:${escapeYamlVolumePath(m.containerPath)}${m.readOnly ? ':ro' : ''}"`,
      ),
    `    networks:`,
    ...serviceNetworks,
    `    healthcheck:`,
    `      test: ["CMD-SHELL", "curl -sf http://localhost:8096/health >/dev/null || exit 1"]`,
    `      interval: 30s`,
    `      timeout: 10s`,
    `      retries: 3`,
    `      start_period: 30s`,
    `    restart: unless-stopped`,
    ``,
  );

  // 13. Optional Dashboard Service (Homepage / Homarr / Heimdall / Dashy)
  if (config.services.homepage.enabled && config.dashboardMode !== 'existing-dashboard') {
    const dashEngine = config.dashboardEngine || 'homepage';
    const dashImage = getServiceImage(config, 'homepage');

    if (dashEngine === 'homepage') {
      lines.push(
        `  homepage:`,
        `    image: ${dashImage}`,
        `    container_name: homepage`,
        `    ports:`,
        `      - "\${DASHBOARD_PORT}:3000"`,
        `    environment:`,
        `      - PUID=\${PUID}`,
        `      - PGID=\${PGID}`,
        `      - HOMEPAGE_ALLOWED_HOSTS=*`,
        `    volumes:`,
        `      - "./homepage:/app/config"`,
        `      - "/var/run/docker.sock:/var/run/docker.sock:ro"`,
        `    networks:`,
        ...serviceNetworks,
        `    healthcheck:`,
        `      test: ["CMD-SHELL", "wget -q --spider http://localhost:3000/api/healthcheck >/dev/null 2>&1 || wget -q --spider http://localhost:3000/ || exit 1"]`,
        `      interval: 30s`,
        `      timeout: 10s`,
        `      retries: 3`,
        `      start_period: 20s`,
        `    restart: unless-stopped`,
        ``,
      );
    } else if (dashEngine === 'homarr') {
      lines.push(
        `  homarr:`,
        `    image: ${dashImage}`,
        `    container_name: homarr`,
        `    ports:`,
        `      - "\${DASHBOARD_PORT}:7575"`,
        `    environment:`,
        `      - TZ=\${TZ}`,
        `      - SECRET_ENCRYPTION_KEY=\${HOMARR_ENCRYPTION_KEY}`,
        `    volumes:`,
        `      - "\${CONFIG_DIR}/homarr:/appdata"`,
        `      - "/var/run/docker.sock:/var/run/docker.sock"`,
        `    networks:`,
        ...serviceNetworks,
        `    healthcheck:`,
        `      test: ["CMD-SHELL", "wget -q --spider http://localhost:7575/ >/dev/null 2>&1 || exit 1"]`,
        `      interval: 30s`,
        `      timeout: 10s`,
        `      retries: 3`,
        `      start_period: 25s`,
        `    restart: unless-stopped`,
        ``,
      );
    } else if (dashEngine === 'heimdall') {
      lines.push(
        `  heimdall:`,
        `    image: ${dashImage}`,
        `    container_name: heimdall`,
        `    ports:`,
        `      - "\${DASHBOARD_PORT}:80"`,
        `    environment:`,
        `      - PUID=\${PUID}`,
        `      - PGID=\${PGID}`,
        `      - TZ=\${TZ}`,
        `    volumes:`,
        `      - "\${CONFIG_DIR}/heimdall:/config"`,
        `    networks:`,
        ...serviceNetworks,
        `    healthcheck:`,
        `      test: ["CMD-SHELL", "curl -sf http://localhost:80/ >/dev/null || exit 1"]`,
        `      interval: 30s`,
        `      timeout: 10s`,
        `      retries: 3`,
        `      start_period: 20s`,
        `    restart: unless-stopped`,
        ``,
      );
    } else if (dashEngine === 'dashy') {
      lines.push(
        `  dashy:`,
        `    image: ${dashImage}`,
        `    container_name: dashy`,
        `    ports:`,
        `      - "\${DASHBOARD_PORT}:8080"`,
        `    environment:`,
        `      - NODE_ENV=production`,
        `      - UID=\${PUID}`,
        `      - GID=\${PGID}`,
        `    volumes:`,
        `      - "./dashy/conf.yml:/app/user-data/conf.yml:ro"`,
        `    networks:`,
        ...serviceNetworks,
        `    healthcheck:`,
        `      test: ["CMD-SHELL", "wget -q --spider http://localhost:8080/ >/dev/null || exit 1"]`,
        `      interval: 30s`,
        `      timeout: 10s`,
        `      retries: 3`,
        `      start_period: 30s`,
        `    restart: unless-stopped`,
        ``,
      );
    }
  }

  // 13b. Optional Portainer Management (Agent or Full Portainer CE)
  if (config.services.portainer.enabled) {
    if (config.portainerMode === 'agent') {
      lines.push(
        `  portainer_agent:`,
        `    image: ${getServiceImage(config, 'portainer')}`,
        `    container_name: portainer_agent`,
        `    ports:`,
        `      - "\${PORTAINER_PORT}:9001"`,
        ...(config.portainerAgentSecret.trim()
          ? [
              `    environment:`,
              `      - AGENT_SECRET=\${PORTAINER_AGENT_SECRET}`,
            ]
          : []),
        `    volumes:`,
        `      - "/var/run/docker.sock:/var/run/docker.sock"`,
        `      - "/var/lib/docker/volumes:/var/lib/docker/volumes"`,
        `    networks:`,
        ...serviceNetworks,
        `    restart: unless-stopped`,
        ``,
      );
    } else {
      lines.push(
        `  portainer:`,
        `    image: ${getServiceImage(config, 'portainer')}`,
        `    container_name: portainer`,
        `    ports:`,
        `      - "\${PORTAINER_PORT}:9443"`,
        `    volumes:`,
        `      - "/var/run/docker.sock:/var/run/docker.sock"`,
        `      - "\${CONFIG_DIR}/portainer:/data"`,
        `    networks:`,
        ...serviceNetworks,
        `    restart: unless-stopped`,
        ``,
      );
    }
  }

  // 14. Optional Modern Update Monitor / Fork
  if (config.services.updater.enabled && config.updatePolicy !== 'manual') {
    if (config.updatePolicy === 'wud') {
      lines.push(
        `  wud:`,
        `    image: ${getServiceImage(config, 'updater')}`,
        `    container_name: wud`,
        `    ports:`,
        `      - "\${WUD_PORT}:3000"`,
        `    environment:`,
        `      - TZ=\${TZ}`,
        `    volumes:`,
        `      - "/var/run/docker.sock:/var/run/docker.sock:ro"`,
        `      - "\${CONFIG_DIR}/wud:/store"`,
        `    networks:`,
        ...serviceNetworks,
        `    healthcheck:`,
        `      test: ["CMD-SHELL", "wget -q --spider http://localhost:3000/ >/dev/null 2>&1 || exit 1"]`,
        `      interval: 30s`,
        `      timeout: 10s`,
        `      retries: 3`,
        `      start_period: 20s`,
        `    restart: unless-stopped`,
        ``,
      );
    } else if (config.updatePolicy === 'watchtower-fork') {
      lines.push(
        `  watchtower:`,
        `    image: ${getServiceImage(config, 'updater')}`,
        `    container_name: watchtower`,
        `    environment:`,
        `      - TZ=\${TZ}`,
        `      - WATCHTOWER_CLEANUP=true`,
        `      - WATCHTOWER_SCHEDULE=0 0 4 * * *`,
        `    volumes:`,
        `      - "/var/run/docker.sock:/var/run/docker.sock"`,
        `    networks:`,
        ...serviceNetworks,
        `    restart: unless-stopped`,
        ``,
      );
    }
  }

  // 15. Optional Remote Access Gateway
  if (config.remoteAccess.mode === 'caddy-https') {
    lines.push(
      `  caddy:`,
      `    image: caddy:2-alpine`,
      `    container_name: caddy`,
      `    ports:`,
      `      - "\${CADDY_HTTP_PORT}:80"`,
      `      - "\${CADDY_HTTPS_PORT}:443"`,
      `    volumes:`,
      `      - "./Caddyfile:/etc/caddy/Caddyfile:ro"`,
      `      - "\${CONFIG_DIR}/caddy_data:/data"`,
      `      - "\${CONFIG_DIR}/caddy_config:/config"`,
      `    networks:`,
      ...serviceNetworks,
      `    restart: unless-stopped`,
      ``,
    );
  } else if (config.remoteAccess.mode === 'tailscale') {
    lines.push(
      `  tailscale:`,
      `    image: tailscale/tailscale:latest`,
      `    container_name: tailscale`,
      `    hostname: \${TAILSCALE_HOSTNAME}`,
      `    environment:`,
      `      - TS_AUTHKEY=\${TAILSCALE_AUTHKEY}`,
      `      - TS_STATE_DIR=/var/lib/tailscale`,
      `      - TS_USERSPACE=false`,
      `    volumes:`,
      `      - "\${CONFIG_DIR}/tailscale:/var/lib/tailscale"`,
      `      - "/dev/net/tun:/dev/net/tun"`,
      `    cap_add:`,
      `      - NET_ADMIN`,
      `      - SYS_MODULE`,
      `    networks:`,
      ...serviceNetworks,
      `    restart: unless-stopped`,
      ``,
    );
  } else if (config.remoteAccess.mode === 'cloudflare-tunnel') {
    lines.push(
      `  cloudflared:`,
      `    image: cloudflare/cloudflared:latest`,
      `    container_name: cloudflared`,
      `    command: tunnel --no-autoupdate run --token \${CLOUDFLARE_TUNNEL_TOKEN}`,
      `    networks:`,
      ...serviceNetworks,
      `    restart: unless-stopped`,
      ``,
    );
  }

  lines.push(
    `networks:`,
    `  stack_net:`,
    `    name: \${STACK_NETWORK}`,
    `    driver: bridge`,
    ...(existingNet
      ? [
          `  existing_dashboard_net:`,
          `    name: ${existingNet}`,
          `    external: true`,
        ]
      : []),
  );

  return lines.join('\n') + '\n';
}

export function generateCaddyfile(config: StackConfig): string {
  const domain = (config.remoteAccess.domain || 'media.home.arpa').trim();
  const isLocal =
    domain.endsWith('.home.arpa') ||
    domain.endsWith('.local') ||
    domain.endsWith('.lan') ||
    domain === 'localhost';
  const tlsLine = isLocal ? `\n\ttls internal` : '';

  const dashTarget =
    config.services.homepage.enabled && config.dashboardMode !== 'existing-dashboard'
      ? config.dashboardEngine === 'homarr'
        ? 'homarr:7575'
        : config.dashboardEngine === 'heimdall'
          ? 'heimdall:80'
          : config.dashboardEngine === 'dashy'
            ? 'dashy:8080'
            : 'homepage:3000'
      : 'jellyfin:8096';

  const blocks: string[] = [
    `# Generated by ArrStack Studio — Caddy Reverse Proxy`,
    `# ${isLocal ? 'Local/LAN domain uses Caddy internal CA (tls internal).' : 'Public domain uses automatic Let\'s Encrypt HTTPS certificates.'}`,
    ``,
    `${domain} {${tlsLine}`,
    `\treverse_proxy ${dashTarget}`,
    `}`,
    ``,
    `jellyfin.${domain} {${tlsLine}`,
    `\treverse_proxy jellyfin:8096`,
    `}`,
  ];

  if (config.services.seerr.enabled) {
    blocks.push(``, `seerr.${domain} {${tlsLine}`, `\treverse_proxy seerr:5055`, `}`);
  }
  if (config.services.sonarr.enabled) {
    blocks.push(``, `sonarr.${domain} {${tlsLine}`, `\treverse_proxy sonarr:8989`, `}`);
  }
  if (config.services.radarr.enabled) {
    blocks.push(``, `radarr.${domain} {${tlsLine}`, `\treverse_proxy radarr:7878`, `}`);
  }
  blocks.push(``, `prowlarr.${domain} {${tlsLine}`, `\treverse_proxy prowlarr:9696`, `}`);

  return blocks.join('\n') + '\n';
}

export function generateBackupScript(config: StackConfig): string {
  const slug = sanitizeSlug(config.stackName);
  return `#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# ArrStack Studio — Automated Config & Compose Backup / Restore Script
# Usage:
#   ./backup.sh                       Create timestamped .tar.gz in ./backups
#   ./backup.sh --dry-run             Preview backup archive contents
#   ./backup.sh --keep 14             Retain newest 14 archives (default: 7)
#   ./backup.sh --restore FILE.tar.gz Restore stack files and CONFIG_DIR
# ==============================================================================

DRY_RUN=false
KEEP_BACKUPS=7
RESTORE_ARCHIVE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --keep) KEEP_BACKUPS="\${2:-7}"; shift 2 ;;
    --restore) RESTORE_ARCHIVE="\${2:-}"; shift 2 ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [[ ! -f .env ]]; then
  echo "[ERROR] .env not found in $SCRIPT_DIR"
  exit 1
fi

${BASH_SAFE_PATH_SETUP}
${BASH_SAFE_ENV_LOADER}
load_env_file .env

BACKUP_DIR="$SCRIPT_DIR/backups"

if [[ -n "$RESTORE_ARCHIVE" ]]; then
  if [[ ! -f "$RESTORE_ARCHIVE" ]]; then
    echo "[ERROR] Restore archive not found: $RESTORE_ARCHIVE"
    exit 1
  fi
  echo "=== Restoring ${slug} from $RESTORE_ARCHIVE ==="
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] docker compose down"
    echo "[DRY-RUN] tar -xzf $RESTORE_ARCHIVE -C $SCRIPT_DIR"
    exit 0
  fi
  if docker info >/dev/null 2>&1; then
    docker compose down || true
  elif [[ "$(id -u)" -ne 0 ]] && command -v sudo >/dev/null 2>&1; then
    sudo docker compose down || true
  fi
  tar -xzf "$RESTORE_ARCHIVE" -C "$SCRIPT_DIR"
  echo "[OK] Restore complete. Review .env paths and start with: ./install.sh"
  exit 0
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
ARCHIVE="$BACKUP_DIR/${slug}-backup-\${STAMP}.tar.gz"

ITEMS=(".env" "docker-compose.yml" "install.sh" "backup.sh" "health.sh" "auto-wire.py")
[[ -f uninstall.sh ]] && ITEMS+=("uninstall.sh")
[[ -f recyclarr.yml ]] && ITEMS+=("recyclarr.yml")
[[ -f Caddyfile ]] && ITEMS+=("Caddyfile")
[[ -d homepage ]] && ITEMS+=("homepage")
[[ -d dashy ]] && ITEMS+=("dashy")

echo "=== Backing up ${slug} ==="
echo "Bundle Dir : $SCRIPT_DIR"
echo "Config Dir : $CONFIG_DIR"
echo "Target     : $ARCHIVE"

if [[ "$DRY_RUN" == "true" ]]; then
  echo "[DRY-RUN] Would create $ARCHIVE containing: \${ITEMS[*]} and $CONFIG_DIR (excluding caches/transcodes)"
  echo "[DRY-RUN] Would retain newest $KEEP_BACKUPS archives in $BACKUP_DIR"
  exit 0
fi

mkdir -p "$BACKUP_DIR"
tar -czf "$ARCHIVE" \\
  --exclude='*/Cache/*' \\
  --exclude='*/transcodes/*' \\
  --exclude='*/logs/*' \\
  --exclude='*/MediaCover/*' \\
  -C "$SCRIPT_DIR" "\${ITEMS[@]}" \\
  -C "$(dirname "$CONFIG_DIR")" "$(basename "$CONFIG_DIR")"

echo "[OK] Created backup: $ARCHIVE ($(du -h "$ARCHIVE" | awk '{print $1}'))"

OLD_BACKUPS=()
while IFS= read -r _old_bkp; do
  [[ -n "$_old_bkp" ]] && OLD_BACKUPS+=("$_old_bkp")
done < <(ls -1t "$BACKUP_DIR"/${slug}-backup-*.tar.gz 2>/dev/null | tail -n +"$((KEEP_BACKUPS + 1))" || true)
if [[ \${#OLD_BACKUPS[@]} -gt 0 ]]; then
  for old in "\${OLD_BACKUPS[@]}"; do
    rm -f "$old"
    echo "[PRUNE] Removed old backup: $old"
  done
fi
`;
}

export function generateRecyclarrYml(config: StackConfig): string {
  const lines: string[] = [
    `# Recyclarr TRaSH Guides Configuration (v8 Guide-Backed Schema)`,
    `# Syncs community quality profiles, quality definitions, and custom formats automatically.`,
    ``,
  ];

  if (config.services.sonarr.enabled) {
    const selectedSonarr = TRASH_PROFILE_OPTIONS.filter(
      (p) => p.app === 'sonarr' && config.recyclarr.sonarrProfiles.includes(p.id),
    );
    lines.push(
      `sonarr:`,
      `  series:`,
      `    base_url: http://sonarr:8989`,
      `    api_key: !env_var SONARR_API_KEY`,
      `    delete_old_custom_formats: true`,
      `    quality_definition:`,
      `      type: series`,
    );
    if (selectedSonarr.length > 0) {
      lines.push(`    quality_profiles:`);
      for (const profile of selectedSonarr) {
        lines.push(
          `      - trash_id: ${profile.templateId} # ${profile.name}`,
          `        reset_unmatched_scores:`,
          `          enabled: true`,
        );
      }
    }
    lines.push(``);
  }

  if (config.services.radarr.enabled) {
    const selectedRadarr = TRASH_PROFILE_OPTIONS.filter(
      (p) => p.app === 'radarr' && config.recyclarr.radarrProfiles.includes(p.id),
    );
    lines.push(
      `radarr:`,
      `  movies:`,
      `    base_url: http://radarr:7878`,
      `    api_key: !env_var RADARR_API_KEY`,
      `    delete_old_custom_formats: true`,
      `    quality_definition:`,
      `      type: movie`,
    );
    if (selectedRadarr.length > 0) {
      lines.push(`    quality_profiles:`);
      for (const profile of selectedRadarr) {
        lines.push(
          `      - trash_id: ${profile.templateId} # ${profile.name}`,
          `        reset_unmatched_scores:`,
          `          enabled: true`,
        );
      }
    }
    lines.push(``);
  }

  if (!config.services.sonarr.enabled && !config.services.radarr.enabled) {
    lines.push(`# Enable Sonarr or Radarr to generate TRaSH Guides sync rules.`);
  }

  return lines.join('\n') + '\n';
}

export function generateHomepageConfig(config: StackConfig): {
  services: string;
  settings: string;
  widgets: string;
} {
  const host = resolveEndpointHost(config);
  const settings = [
    `title: ${config.homepage.title || 'Home Media Stack'}`,
    `theme: dark`,
    `color: slate`,
    `headerStyle: clean`,
    `layout:`,
    `  Streaming & Requests:`,
    `    style: row`,
    `    columns: 3`,
    `  Media Automation:`,
    `    style: row`,
    `    columns: 4`,
    `  Downloads & VPN:`,
    `    style: row`,
    `    columns: 3`,
  ].join('\n') + '\n';

  const widgets = [
    `- resources:`,
    `    cpu: true`,
    `    memory: true`,
    `    disk: /`,
    `- search:`,
    `    provider: duckduckgo`,
    `    target: _blank`,
  ].join('\n') + '\n';

  const streamingItems: string[] = [];
  if (config.services.jellyfin.enabled) {
    streamingItems.push(
      `    - Jellyfin:`,
      `        icon: jellyfin.png`,
      `        href: http://${host}:${config.services.jellyfin.port}`,
      `        description: Media streaming server`,
      `        container: jellyfin`,
    );
  }
  if (config.services.seerr.enabled) {
    streamingItems.push(
      `    - Seerr:`,
      `        icon: overseerr.png`,
      `        href: http://${host}:${config.services.seerr.port}`,
      `        description: Media discovery & requests`,
      `        container: seerr`,
    );
  }

  const arrItems: string[] = [];
  if (config.services.prowlarr.enabled) {
    arrItems.push(
      `    - Prowlarr:`,
      `        icon: prowlarr.png`,
      `        href: http://${host}:${config.services.prowlarr.port}`,
      `        description: Indexer manager`,
      `        container: prowlarr`,
    );
  }
  if (config.services.sonarr.enabled) {
    arrItems.push(
      `    - Sonarr:`,
      `        icon: sonarr.png`,
      `        href: http://${host}:${config.services.sonarr.port}`,
      `        description: TV series automation`,
      `        container: sonarr`,
    );
  }
  if (config.services.radarr.enabled) {
    arrItems.push(
      `    - Radarr:`,
      `        icon: radarr.png`,
      `        href: http://${host}:${config.services.radarr.port}`,
      `        description: Movie automation`,
      `        container: radarr`,
    );
  }
  if (config.services.lidarr.enabled) {
    arrItems.push(
      `    - Lidarr:`,
      `        icon: lidarr.png`,
      `        href: http://${host}:${config.services.lidarr.port}`,
      `        description: Music automation`,
      `        container: lidarr`,
    );
  }
  if (config.services.books.enabled) {
    arrItems.push(
      `    - ${BOOKS_ENGINE_OPTIONS[config.booksEngine].label.split(' ')[0]}:`,
      `        icon: readarr.png`,
      `        href: http://${host}:${config.services.books.port}`,
      `        description: Books & audiobooks`,
      `        container: books`,
    );
  }
  if (config.services.bazarr.enabled) {
    arrItems.push(
      `    - Bazarr:`,
      `        icon: bazarr.png`,
      `        href: http://${host}:${config.services.bazarr.port}`,
      `        description: Subtitle automation`,
      `        container: bazarr`,
    );
  }

  const dlItems: string[] = [];
  if (config.services.qbittorrent.enabled) {
    dlItems.push(
      `    - qBittorrent:`,
      `        icon: qbittorrent.png`,
      `        href: http://${host}:${config.services.qbittorrent.port}`,
      `        description: VPN-isolated torrent client`,
      `        container: qbittorrent`,
    );
  }
  if (config.services.gluetun.enabled) {
    dlItems.push(
      `    - Gluetun VPN:`,
      `        icon: gluetun.png`,
      `        href: http://${host}:${config.services.gluetun.port}/v1/publicip/ip`,
      `        description: Tunnel kill-switch gateway`,
      `        container: gluetun`,
    );
  }
  if (config.services.flaresolverr.enabled) {
    dlItems.push(
      `    - FlareSolverr:`,
      `        icon: flaresolverr.png`,
      `        href: http://${host}:${config.services.flaresolverr.port}`,
      `        description: Cloudflare proxy solver`,
      `        container: flaresolverr`,
    );
  }
  if (config.services.portainer.enabled && config.portainerMode === 'server') {
    dlItems.push(
      `    - Portainer CE:`,
      `        icon: portainer.png`,
      `        href: https://${host}:${config.services.portainer.port}`,
      `        description: Container management UI`,
      `        container: portainer`,
    );
  }

  const sections: string[] = [];
  if (streamingItems.length > 0) {
    sections.push(`- Streaming & Requests:`, ...streamingItems, ``);
  }
  if (arrItems.length > 0) {
    sections.push(`- Media Automation:`, ...arrItems, ``);
  }
  if (dlItems.length > 0) {
    sections.push(`- Downloads & VPN:`, ...dlItems, ``);
  }
  const services = sections.join('\n');

  return { services, settings, widgets };
}

export function generateDashyConfYml(config: StackConfig): string {
  const host = resolveEndpointHost(config);
  const title = (config.homepage.title || 'Home Media Stack').replace(/["\r\n]/g, '');
  const streaming: Array<{ title: string; description: string; url: string; icon: string }> = [];
  if (config.services.jellyfin.enabled) {
    streaming.push({
      title: 'Jellyfin',
      description: 'Media streaming server',
      url: `http://${host}:${config.services.jellyfin.port}`,
      icon: 'hl-jellyfin',
    });
  }
  if (config.services.seerr.enabled) {
    streaming.push({
      title: 'Seerr',
      description: 'Media requests portal',
      url: `http://${host}:${config.services.seerr.port}`,
      icon: 'hl-overseerr',
    });
  }

  const arrItems: Array<{ title: string; description: string; url: string; icon: string }> = [];
  if (config.services.prowlarr.enabled) {
    arrItems.push({
      title: 'Prowlarr',
      description: 'Unified indexer manager',
      url: `http://${host}:${config.services.prowlarr.port}`,
      icon: 'hl-prowlarr',
    });
  }
  if (config.services.sonarr.enabled) {
    arrItems.push({
      title: 'Sonarr',
      description: 'TV series automation',
      url: `http://${host}:${config.services.sonarr.port}`,
      icon: 'hl-sonarr',
    });
  }
  if (config.services.radarr.enabled) {
    arrItems.push({
      title: 'Radarr',
      description: 'Movie automation',
      url: `http://${host}:${config.services.radarr.port}`,
      icon: 'hl-radarr',
    });
  }
  if (config.services.lidarr.enabled) {
    arrItems.push({
      title: 'Lidarr',
      description: 'Music automation',
      url: `http://${host}:${config.services.lidarr.port}`,
      icon: 'hl-lidarr',
    });
  }
  if (config.services.books.enabled) {
    arrItems.push({
      title: BOOKS_ENGINE_OPTIONS[config.booksEngine].label.split(' ')[0],
      description: 'eBooks & audiobooks',
      url: `http://${host}:${config.services.books.port}`,
      icon: 'hl-readarr',
    });
  }
  if (config.services.bazarr.enabled) {
    arrItems.push({
      title: 'Bazarr',
      description: 'Subtitle automation',
      url: `http://${host}:${config.services.bazarr.port}`,
      icon: 'hl-bazarr',
    });
  }

  const downloadItems: Array<{ title: string; description: string; url: string; icon: string }> = [];
  if (config.services.qbittorrent.enabled) {
    downloadItems.push({
      title: 'qBittorrent',
      description: 'VPN-isolated torrent client',
      url: `http://${host}:${config.services.qbittorrent.port}`,
      icon: 'hl-qbittorrent',
    });
  }
  if (config.services.gluetun.enabled) {
    downloadItems.push({
      title: 'Gluetun VPN',
      description: 'Tunnel status & public IP',
      url: `http://${host}:${config.services.gluetun.port}/v1/publicip/ip`,
      icon: 'hl-gluetun',
    });
  }
  if (config.services.flaresolverr.enabled) {
    downloadItems.push({
      title: 'FlareSolverr',
      description: 'Cloudflare bypass proxy',
      url: `http://${host}:${config.services.flaresolverr.port}`,
      icon: 'hl-flaresolverr',
    });
  }
  if (config.services.portainer.enabled && config.portainerMode === 'server') {
    downloadItems.push({
      title: 'Portainer CE',
      description: 'Docker container management',
      url: `https://${host}:${config.services.portainer.port}`,
      icon: 'hl-portainer',
    });
  }

  const formatItems = (items: typeof streaming) =>
    items
      .map(
        (i) =>
          `      - title: "${i.title}"\n        description: "${i.description}"\n        url: "${i.url}"\n        icon: "${i.icon}"\n        statusCheck: true`,
      )
      .join('\n');

  const sectionBlocks: string[] = [];
  if (streaming.length > 0) {
    sectionBlocks.push(`  - name: Streaming & Requests`, `    items:`, formatItems(streaming));
  }
  if (arrItems.length > 0) {
    sectionBlocks.push(`  - name: Media Automation`, `    items:`, formatItems(arrItems));
  }
  if (downloadItems.length > 0) {
    sectionBlocks.push(`  - name: Downloads & VPN`, `    items:`, formatItems(downloadItems));
  }

  return [
    `pageInfo:`,
    `  title: "${title}"`,
    `  description: "ArrStack Studio Media Portal"`,
    `  navLinks:`,
    `    - title: Jellyfin`,
    `      path: "http://${host}:${config.services.jellyfin.port}"`,
    `appConfig:`,
    `  theme: one-dark`,
    `  layout: auto`,
    `  iconSize: medium`,
    `sections:`,
    ...sectionBlocks,
  ].join('\n') + '\n';
}

export function generateInstallScript(config: StackConfig): string {
  const dashEngine = config.dashboardEngine || 'homepage';
  const enabledConfigs = [
    'gluetun',
    'qbittorrent',
    'prowlarr',
    'jellyfin',
    ...(config.services.sonarr.enabled ? ['sonarr'] : []),
    ...(config.services.radarr.enabled ? ['radarr'] : []),
    ...(config.services.lidarr.enabled ? ['lidarr'] : []),
    ...(config.services.books.enabled ? ['books'] : []),
    ...(config.services.bazarr.enabled ? ['bazarr'] : []),
    ...(config.services.seerr.enabled ? ['seerr'] : []),
    ...(config.services.recyclarr.enabled ? ['recyclarr'] : []),
    ...(config.services.homepage.enabled &&
    config.dashboardMode !== 'existing-dashboard' &&
    dashEngine === 'homarr'
      ? ['homarr']
      : []),
    ...(config.services.homepage.enabled &&
    config.dashboardMode !== 'existing-dashboard' &&
    dashEngine === 'heimdall'
      ? ['heimdall']
      : []),
    ...(config.services.portainer.enabled && config.portainerMode === 'server'
      ? ['portainer']
      : []),
    ...(config.services.updater.enabled && config.updatePolicy === 'wud' ? ['wud'] : []),
    ...(config.remoteAccess.mode === 'caddy-https' ? ['caddy_data', 'caddy_config'] : []),
    ...(config.remoteAccess.mode === 'tailscale' ? ['tailscale'] : []),
  ];

  const dataSubdirs = [
    ...(config.services.sonarr.enabled ? ['torrents/tv', 'media/tv'] : []),
    ...(config.host.separateAnimeFolders && config.services.sonarr.enabled
      ? ['torrents/anime', 'media/anime']
      : []),
    ...(config.services.radarr.enabled ? ['torrents/movies', 'media/movies'] : []),
    ...(config.services.lidarr.enabled ? ['torrents/music', 'media/music'] : []),
    ...(config.services.books.enabled ? ['torrents/books', 'media/books'] : []),
  ];

  const splitTargetVars = [
    `"$TORRENTS_DIR"`,
    ...(config.services.sonarr.enabled ? [`"$TV_MEDIA_DIR"`] : []),
    ...(config.services.sonarr.enabled && config.host.separateAnimeFolders ? [`"$ANIME_TV_MEDIA_DIR"`] : []),
    ...(config.services.radarr.enabled ? [`"$MOVIES_MEDIA_DIR"`] : []),
    ...(config.services.lidarr.enabled ? [`"$MUSIC_MEDIA_DIR"`] : []),
    ...(config.services.books.enabled ? [`"$BOOKS_MEDIA_DIR"`] : []),
  ];

  const shouldWire = config.automationDepth === 'full-api-wire';
  const isProxmoxLxc = config.host.os === 'proxmox-lxc';
  const isZfsHost = isZfsPreset(config.host.os);
  const zfsTarget = deriveZfsDataset(config);
  const needsHomarrKey =
    config.services.homepage.enabled &&
    config.dashboardMode !== 'existing-dashboard' &&
    dashEngine === 'homarr';

  return `#!/usr/bin/env bash
set -euo pipefail
export LANG="\${LANG:-C.UTF-8}"
export LC_ALL="\${LC_ALL:-C.UTF-8}"

# ==============================================================================
# ArrStack Studio — Automated Stack Installer & Bootstrapper
# Usage:
#   ./install.sh             Deploy folders, permissions, containers & auto-wire
#   ./install.sh --dry-run   Simulate all actions without writing files or containers
#   ./install.sh --verify    Run host pre-flight checks (Docker, TUN, ports, YAML)
#   ./install.sh --test-vpn  Boot Gluetun alone and verify VPN IP, DNS & forwarded port
#   ./install.sh --update    Pull latest images and recreate containers cleanly
#   ./install.sh --down      Stop all stack containers
# ==============================================================================

DRY_RUN=false
VERIFY_ONLY=false
INSIDE_LXC=false
ACTION="up"

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --verify) VERIFY_ONLY=true ;;
    --inside-lxc) INSIDE_LXC=true ;;
    --test-vpn) ACTION="test-vpn" ;;
    --down) ACTION="down" ;;
    --update) ACTION="update" ;;
    *) echo "Unknown flag: $arg"; exit 1 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [[ ! -f .env ]]; then
  echo "[ERROR] .env file not found in $SCRIPT_DIR"
  exit 1
fi

${BASH_SAFE_PATH_SETUP}
${BASH_SAFE_ENV_LOADER}
load_env_file .env

STATE_FILE="$SCRIPT_DIR/.arrstack-state"

run_cmd() {
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] $*"
  else
    "$@"
  fi
}

ensure_dir() {
  local dir="$1"
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] mkdir -p $dir"
    return 0
  fi
  if [[ -d "$dir" ]]; then
    return 0
  fi
  if mkdir -p "$dir" 2>/dev/null; then
    return 0
  fi
  if [[ "$(id -u)" -ne 0 ]] && command -v sudo >/dev/null 2>&1; then
    echo "[INFO] Elevated permissions needed to create $dir; trying sudo..."
    sudo mkdir -p "$dir"
    return $?
  fi
  echo "[ERROR] Cannot create directory $dir (permission denied). Re-run with sudo or verify host bind-mount UID ownership."
  local check_path="$dir"
  while [[ "$check_path" != "/" && ! -e "$check_path" ]]; do
    check_path="$(dirname "$check_path")"
  done
  if [[ -e "$check_path" ]]; then
    echo "        Closest existing parent: $(ls -ldn "$check_path" 2>/dev/null || true)"
    _parent_uid="$(stat -c '%u' "$check_path" 2>/dev/null || stat -f '%u' "$check_path" 2>/dev/null || echo 0)"
    if [[ "$_parent_uid" == "65534" ]]; then
      echo "        [HINT] UID 65534 (nobody) in an unprivileged LXC means host ownership isn't mapped to this LXC (e.g. root-owned folder or non-recursive ZFS child dataset mount stub)."
      echo "        [HINT] On Proxmox host: check 'zfs list' & 'pct config <CTID>', chown host path to mapped subUID (e.g. 101000:101000), and restart LXC."
    fi
  fi
  if command -v findmnt >/dev/null 2>&1; then
    echo "        Mount info: $(findmnt -no TARGET,SOURCE,FSTYPE,OPTIONS -T "$check_path" 2>/dev/null || true)"
  fi
  return 1
}

DOCKER_USE_SUDO=false
init_docker_access() {
  if [[ "$DRY_RUN" == "true" || "$VERIFY_ONLY" == "true" ]]; then
    return 0
  fi
  if docker info >/dev/null 2>&1; then
    DOCKER_USE_SUDO=false
    export ARRSTACK_DOCKER_SUDO=false
    return 0
  fi
  if [[ "$(id -u)" -ne 0 ]] && command -v sudo >/dev/null 2>&1; then
    echo "[INFO] Permission denied on /var/run/docker.sock for user $(id -un); using sudo for Docker commands."
    echo "[TIP] To run Docker without sudo later: sudo usermod -aG docker $(id -un) && newgrp docker"
    if sudo docker info >/dev/null 2>&1; then
      DOCKER_USE_SUDO=true
      export ARRSTACK_DOCKER_SUDO=true
      return 0
    fi
  fi
  echo "[ERROR] Cannot connect to the Docker daemon at /var/run/docker.sock. Ensure Docker is running or re-run with sudo."
  return 1
}

docker_cmd() {
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] docker $*"
    return 0
  fi
  if [[ "$DOCKER_USE_SUDO" == "true" ]]; then
    sudo docker "$@"
  else
    docker "$@"
  fi
}

ensure_compose_gpu_devices() {
  if grep -qE '^[[:space:]]*-[[:space:]]*/dev/dri:/dev/dri([[:space:]]|$)' docker-compose.yml; then
    if [[ ! -d /dev/dri ]]; then
      echo "[WARN] Jellyfin hardware transcoding (/dev/dri) was requested, but /dev/dri does not exist on this host/LXC."
      echo "       Automatically disabling /dev/dri passthrough in docker-compose.yml so Jellyfin starts with CPU transcoding."
      if [[ "$DRY_RUN" != "true" && "$VERIFY_ONLY" != "true" ]]; then
        awk '
          /^[[:space:]]*devices:[[:space:]]*(#.*)?$/ {
            buf = $0
            if ((getline nextline) > 0) {
              if (nextline ~ /^[[:space:]]*-[[:space:]]*\\/dev\\/dri:\\/dev\\/dri/) {
                sub(/^[[:space:]]*/, "&# [auto-disabled: /dev/dri missing] ", buf)
                sub(/^[[:space:]]*/, "&# [auto-disabled: /dev/dri missing] ", nextline)
              }
              print buf
              print nextline
              next
            } else {
              print buf
            }
          }
          { print }
        ' docker-compose.yml > docker-compose.yml.tmp && mv docker-compose.yml.tmp docker-compose.yml
      fi
    else
      echo "[OK] Hardware transcoding device /dev/dri detected."
    fi
  fi
}

zfs_cmd() {
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] zfs $*"
    return 0
  fi
  if [[ "$(id -u)" -eq 0 ]]; then
    zfs "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo zfs "$@"
  else
    zfs "$@"
  fi
}

zpool_cmd() {
  if [[ "$(id -u)" -eq 0 ]]; then
    zpool "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo zpool "$@"
  else
    zpool "$@"
  fi
}

ensure_one_zfs_dataset() {
  local ds="$1"
  local state_key="$2"
  [[ -n "$ds" ]] || return 0
  if zfs_cmd list -H -o name "$ds" >/dev/null 2>&1; then
    local existing_mp existing_mounted
    existing_mp="$(zfs_cmd get -H -o value mountpoint "$ds" 2>/dev/null || echo "unknown")"
    existing_mounted="$(zfs_cmd get -H -o value mounted "$ds" 2>/dev/null || echo "unknown")"
    if [[ "$existing_mounted" == "no" && "$existing_mp" != "none" && "$existing_mp" != "legacy" ]]; then
      echo "-> Mounting existing ZFS dataset $ds at $existing_mp..."
      zfs_cmd mount "$ds" >/dev/null 2>&1 || true
    fi
    echo "[OK] ZFS dataset $ds already exists (preserving existing dataset, mountpoint=$existing_mp)."
    return 0
  fi

  echo "-> Creating ZFS dataset $ds (compression=lz4, atime=off, recordsize=1M)..."
  zfs_cmd create -p -o compression=lz4 -o atime=off -o recordsize=1M "$ds"
  if zfs_cmd list -H -o name "$ds" >/dev/null 2>&1; then
    local mounted_at
    mounted_at="$(zfs_cmd get -H -o value mountpoint "$ds" 2>/dev/null || echo "unknown")"
    echo "[OK] Created ZFS dataset $ds (mountpoint=$mounted_at)."
    if [[ -n "$state_key" ]]; then
      printf '%s=%q\\n' "$state_key" "$ds" >> "$STATE_FILE"
    fi
  else
    echo "[ERROR] Failed to verify ZFS dataset $ds after creation."
    exit 1
  fi
}

ensure_zfs_dataset() {
  local pool="\${ZFS_POOL_NAME:-${zfsTarget.pool}}"
  local dataset="\${ZFS_DATASET:-${zfsTarget.dataset}}"
  local media_dataset="\${ZFS_MEDIA_DATASET:-${zfsTarget.mediaDataset}}"

  echo ""
  echo "=== Ensuring ZFS Datasets ($dataset\${media_dataset:+, $media_dataset}) ==="
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] zpool list -H -o name \\"$pool\\""
    echo "[DRY-RUN] zfs create -p -o compression=lz4 -o atime=off -o recordsize=1M \\"$dataset\\""
    if [[ -n "$media_dataset" && "$media_dataset" != "$dataset" ]]; then
      echo "[DRY-RUN] zfs create -p -o compression=lz4 -o atime=off -o recordsize=1M \\"$media_dataset\\""
    fi
    return 0
  fi

  if ! command -v zfs >/dev/null 2>&1 || ! command -v zpool >/dev/null 2>&1; then
    echo "[WARN] zfs/zpool tools not found on this host; falling back to directory creation."
    return 0
  fi

  if ! zpool_cmd list -H -o name "$pool" >/dev/null 2>&1; then
    local avail_pools
    avail_pools="$(zpool_cmd list -H -o name 2>/dev/null | tr '\\n' ' ' || true)"
    echo "[ERROR] ZFS pool '$pool' was not found. Available pools: \${avail_pools:-none}."
    echo "Create or import pool '$pool' (or update ZFS_POOL_NAME / ZFS_DATASET in .env) before running ./install.sh."
    exit 1
  fi

  ensure_one_zfs_dataset "$dataset" "CREATED_ZFS_DATASET"
  if [[ -n "$media_dataset" && "$media_dataset" != "$dataset" ]]; then
    ensure_one_zfs_dataset "$media_dataset" "CREATED_ZFS_MEDIA_DATASET"
  fi
}

echo "=== ArrStack Studio Preflight ==="
echo "Stack Name : ${sanitizeSlug(config.stackName)}"
echo "Platform   : ${config.host.os}"
echo "Config Dir : $CONFIG_DIR"
${
  config.host.storageMode === 'unified'
    ? `echo "Data Dir   : $DATA_DIR"`
    : `echo "Torrents   : $TORRENTS_DIR"
echo "Media Paths: ${splitTargetVars.join(' ')}"`
}
${
  isZfsHost
    ? `echo "ZFS Target : \${ZFS_DATASET:-${zfsTarget.dataset}} + \${ZFS_MEDIA_DATASET:-${zfsTarget.mediaDataset}} (pool=\${ZFS_POOL_NAME:-${zfsTarget.pool}})"`
    : ''
}
echo "UID / GID  : $PUID:$PGID (UMASK=$UMASK)"

${
  isProxmoxLxc
    ? `# --- Proxmox VE Host Mode: Provision ZFS Datasets + LXC + Bind Mounts at /mnt/data ---
if command -v pct >/dev/null 2>&1 && [[ "$INSIDE_LXC" != "true" && ( "$ACTION" == "up" || "$ACTION" == "test-vpn" ) ]]; then
  CTID="\${PROXMOX_CTID:-105}"
  LXC_HOSTNAME="\${PROXMOX_HOSTNAME:-media-stack}"
  LXC_STORAGE="\${PROXMOX_LXC_STORAGE:-local-lvm}"
  LXC_BRIDGE="\${PROXMOX_BRIDGE:-vmbr0}"
  ZFS_HOST_PATH="\${PROXMOX_ZFS_HOST_PATH:-/tank/data}"
  LXC_MOUNT_TARGET="\${PROXMOX_LXC_MOUNT_TARGET:-/mnt/data}"
  LXC_CORES="\${PROXMOX_CORES:-${Math.max(1, Math.round(config.host.proxmoxLxcCores || 4))}}"
  LXC_MEMORY_MB="\${PROXMOX_MEMORY_MB:-${Math.max(512, Math.round(config.host.proxmoxLxcMemoryMb || 4096))}}"
  LXC_SWAP_MB="\${PROXMOX_SWAP_MB:-${Math.max(0, Math.round(config.host.proxmoxLxcSwapMb ?? 512))}}"
  LXC_DISK_GB="\${PROXMOX_DISK_GB:-${Math.max(8, Math.round(config.host.proxmoxLxcDiskGb || 24))}}"
  LXC_ONBOOT="\${PROXMOX_ONBOOT:-${config.host.proxmoxLxcStartOnBoot ? 1 : 0}}"
  LXC_NET0="\${PROXMOX_NET0:-name=eth0,bridge=\${LXC_BRIDGE},ip=dhcp}"
  LXC_DNS="\${PROXMOX_DNS_SERVER:-}"
  LXC_SEARCH="\${PROXMOX_SEARCH_DOMAIN:-}"
  LXC_UNPRIVILEGED="\${PROXMOX_UNPRIVILEGED:-${config.host.proxmoxUnprivileged ? 1 : 0}}"
  LXC_FEATURES="\${PROXMOX_FEATURES:-${buildProxmoxFeaturesSpec(config)}}"
  LXC_LOCALE="\${PROXMOX_LOCALE:-en_US.UTF-8}"
  LXC_TAGS="\${PROXMOX_TAGS:-}"
  LXC_ENABLE_SSH="\${PROXMOX_ENABLE_SSH:-1}"
  LXC_ROOT_PASS="\${PROXMOX_ROOT_PASSWORD:-}"
  LXC_CREATE_USER="\${PROXMOX_CREATE_SUDO_USER:-1}"
  LXC_USERNAME="\${PROXMOX_USERNAME:-arrstack}"
  LXC_USER_PASS="\${PROXMOX_USER_PASSWORD:-}"
  LXC_SSH_PUBKEY="\${PROXMOX_SSH_PUBLIC_KEY:-}"
  LXC_BUNDLE_DIR="/opt/\${LXC_HOSTNAME}"

  echo ""
  echo "=== Proxmox VE Host Detected (CTID=$CTID) ==="
  echo "ZFS Datasets    : \${ZFS_DATASET:-${zfsTarget.dataset}} + \${ZFS_MEDIA_DATASET:-${zfsTarget.mediaDataset}}"
  echo "ZFS Host Path   : $ZFS_HOST_PATH"
  echo "LXC Mount Point : $LXC_MOUNT_TARGET (-mp0) + child dataset mounts (-mp1)"
  echo "LXC Hardware    : $LXC_CORES vCPU · $LXC_MEMORY_MB MB RAM · $LXC_SWAP_MB MB Swap · \${LXC_STORAGE}:\${LXC_DISK_GB}G (onboot=$LXC_ONBOOT, unprivileged=$LXC_UNPRIVILEGED)"
  echo "LXC Network     : $LXC_NET0\${LXC_DNS:+ · dns=$LXC_DNS}"
  echo "LXC Locale      : $LXC_LOCALE (TZ=\${TZ:-UTC})"

  provision_proxmox_lxc() {
    ensure_zfs_dataset

    if ! pct status "$CTID" >/dev/null 2>&1; then
      echo "-> Creating Debian 12 LXC $CTID ($LXC_HOSTNAME, unprivileged=$LXC_UNPRIVILEGED)..."
      TEMPLATE_VOL="$(pveam list local 2>/dev/null | awk '/debian-12-standard/{print $1; exit}')"
      if [[ -z "$TEMPLATE_VOL" ]]; then
        run_cmd pveam update
        LATEST_TMPL="$(pveam available --section system | awk '/debian-12-standard/{print $2; exit}')"
        if [[ -z "$LATEST_TMPL" ]]; then
          echo "[ERROR] Could not locate debian-12-standard template via pveam."
          exit 1
        fi
        run_cmd pveam download local "$LATEST_TMPL"
        TEMPLATE_VOL="local:vztmpl/$LATEST_TMPL"
      fi

      PCT_ARGS=(
        "$CTID" "$TEMPLATE_VOL"
        --hostname "$LXC_HOSTNAME"
        --cores "$LXC_CORES"
        --memory "$LXC_MEMORY_MB"
        --swap "$LXC_SWAP_MB"
        --rootfs "\${LXC_STORAGE}:\${LXC_DISK_GB}"
        --net0 "$LXC_NET0"
        --onboot "$LXC_ONBOOT"
        --unprivileged "$LXC_UNPRIVILEGED"
      )
      [[ -n "$LXC_FEATURES" ]] && PCT_ARGS+=(--features "$LXC_FEATURES")
      [[ -n "$LXC_DNS" ]] && PCT_ARGS+=(--nameserver "$LXC_DNS")
      [[ -n "$LXC_SEARCH" ]] && PCT_ARGS+=(--searchdomain "$LXC_SEARCH")
      [[ -n "$LXC_TAGS" ]] && PCT_ARGS+=(--tags "$LXC_TAGS")
      [[ -n "$LXC_ROOT_PASS" ]] && PCT_ARGS+=(--password "$LXC_ROOT_PASS")

      TMP_SSH_KEY=""
      if [[ -n "$LXC_SSH_PUBKEY" && "$DRY_RUN" != "true" ]]; then
        TMP_SSH_KEY="$(mktemp)"
        printf '%s\\n' "$LXC_SSH_PUBKEY" > "$TMP_SSH_KEY"
        PCT_ARGS+=(--ssh-public-keys "$TMP_SSH_KEY")
      elif [[ -n "$LXC_SSH_PUBKEY" && "$DRY_RUN" == "true" ]]; then
        echo "[DRY-RUN] Attach SSH public key to root via --ssh-public-keys"
      fi

      run_cmd pct create "\${PCT_ARGS[@]}"
      [[ -n "$TMP_SSH_KEY" ]] && rm -f "$TMP_SSH_KEY"
    else
      echo "[OK] LXC $CTID already exists; ensuring mount, permissions, locale, and TUN configuration."
    fi

    LXC_CONF="/etc/pve/lxc/\${CTID}.conf"
    if [[ -f "$LXC_CONF" ]]; then
      if ! grep -qE '^net0:' "$LXC_CONF" || [[ "$LXC_NET0" != *"ip=dhcp"* ]]; then
        run_cmd pct set "$CTID" -net0 "$LXC_NET0"
      fi
      if [[ -n "$LXC_DNS" ]]; then
        run_cmd pct set "$CTID" -nameserver "$LXC_DNS"
      fi
      if [[ -n "$LXC_SEARCH" ]]; then
        run_cmd pct set "$CTID" -searchdomain "$LXC_SEARCH"
      fi
    fi

    LXC_NEEDS_RESTART=false
    if [[ "$DRY_RUN" == "true" ]]; then
      echo "[DRY-RUN] Ensure /dev/net/tun passthrough in $LXC_CONF"
      if grep -qE '^[[:space:]]*-[[:space:]]*/dev/dri:/dev/dri' "$SCRIPT_DIR/docker-compose.yml"; then
        echo "[DRY-RUN] If /dev/dri exists on PVE host, configure /dev/dri passthrough in $LXC_CONF"
      fi
    elif [[ -f "$LXC_CONF" ]]; then
      if ! grep -q "dev/net/tun" "$LXC_CONF"; then
        printf "lxc.cgroup2.devices.allow: c 10:200 rwm\\nlxc.mount.entry: /dev/net/tun dev/net/tun none bind,create=file\\n" >> "$LXC_CONF"
        LXC_NEEDS_RESTART=true
      fi
      if grep -qE '^[[:space:]]*-[[:space:]]*/dev/dri:/dev/dri' "$SCRIPT_DIR/docker-compose.yml"; then
        if [[ -d /dev/dri ]]; then
          if ! grep -qE 'dev/dri|226:\*' "$LXC_CONF"; then
            printf "lxc.cgroup2.devices.allow: c 226:* rwm\\nlxc.mount.entry: /dev/dri dev/dri none bind,optional,create=dir\\n" >> "$LXC_CONF"
            LXC_NEEDS_RESTART=true
          fi
          echo "[OK] Configured /dev/dri GPU passthrough in $LXC_CONF."
        else
          echo "[WARN] Jellyfin GPU transcoding (/dev/dri) is enabled, but /dev/dri does not exist on this Proxmox host."
          echo "       Skipping /dev/dri LXC passthrough; Jellyfin will fall back to CPU transcoding inside LXC $CTID."
        fi
      fi
    fi

    # Detect actual container privilege state so existing LXCs also get mapped correctly
    IS_UNPRIV="$LXC_UNPRIVILEGED"
    if [[ -f "$LXC_CONF" ]]; then
      if grep -qE '^unprivileged:[[:space:]]*0' "$LXC_CONF"; then
        IS_UNPRIV=0
      elif grep -qE '^unprivileged:[[:space:]]*1' "$LXC_CONF"; then
        IS_UNPRIV=1
      fi
    fi

    if [[ "$DRY_RUN" != "true" && "$IS_UNPRIV" == "1" && -d /dev/dri ]] && grep -qE '^[[:space:]]*-[[:space:]]*/dev/dri:/dev/dri' "$SCRIPT_DIR/docker-compose.yml"; then
      chmod a+rw /dev/dri/renderD* /dev/dri/card* >/dev/null 2>&1 || true
    fi

    ZFS_HOST_PATH="\${ZFS_HOST_PATH%/}"
    [[ -n "$ZFS_HOST_PATH" ]] || ZFS_HOST_PATH="/tank/data"
    ensure_dir "$ZFS_HOST_PATH"

    resolve_host_subid() {
      local map_type="$1"
      local target_id="$2"
      local conf_file="$3"
      local fallback_file="$4"
      local mapped=""
      if [[ -f "$conf_file" ]]; then
        mapped="$(awk -v t="$map_type" -v id="$target_id" '
          /^[[:space:]]*lxc\\.idmap[[:space:]]*[:=]/ {
            line = $0
            sub(/^[[:space:]]*lxc\\.idmap[[:space:]]*[:=][[:space:]]*/, "", line)
            split(line, f, /[[:space:]]+/)
            if (f[1] == t) {
              c_start = f[2] + 0; h_start = f[3] + 0; count = f[4] + 0;
              if (id >= c_start && id < c_start + count) {
                print h_start + (id - c_start);
                exit;
              }
            }
          }
        ' "$conf_file" 2>/dev/null || true)"
      fi
      if [[ "$mapped" =~ ^[0-9]+$ ]]; then
        echo "$mapped"
        return 0
      fi
      local base
      base="$(awk -F: '/^root:/{print $2; exit}' "$fallback_file" 2>/dev/null || echo 100000)"
      [[ "$base" =~ ^[0-9]+$ ]] || base=100000
      echo $((base + target_id))
    }

    if [[ "$IS_UNPRIV" == "1" ]]; then
      HOST_PUID="$(resolve_host_subid u "$PUID" "$LXC_CONF" /etc/subuid)"
      HOST_PGID="$(resolve_host_subid g "$PGID" "$LXC_CONF" /etc/subgid)"
    else
      HOST_PUID="$PUID"
      HOST_PGID="$PGID"
    fi

    # Mount nested ZFS child datasets (e.g. tank/data/media) inside LXC because Proxmox -mp0 is non-recursive,
    # and fix underlying parent mountpoint stub ownership so container root/PUID never hits nobody:nogroup (65534).
    if [[ "$DRY_RUN" != "true" ]] && command -v zfs >/dev/null 2>&1; then
      while IFS=$'\\t' read -r _child_ds _child_mp _child_mounted; do
        [[ -z "$_child_ds" || -z "$_child_mp" || "$_child_mp" == "none" || "$_child_mp" == "legacy" ]] && continue
        _child_mp="\${_child_mp%/}"
        [[ "$_child_mp" == "\${ZFS_HOST_PATH}/"* ]] || continue
        _child_rel="\${_child_mp#"\${ZFS_HOST_PATH}/"}"
        [[ -n "$_child_rel" ]] || continue

        echo "-> Configuring nested ZFS dataset $_child_ds ($_child_mp -> \${LXC_MOUNT_TARGET}/\${_child_rel})..."
        if [[ "$_child_mounted" == "yes" ]]; then
          zfs_cmd unmount "$_child_mp" >/dev/null 2>&1 || zfs_cmd unmount "$_child_ds" >/dev/null 2>&1 || true
        fi
        mkdir -p "$_child_mp"
        chown "\${HOST_PUID}:\${HOST_PGID}" "$_child_mp" && chmod 775 "$_child_mp"
        zfs_cmd mount "$_child_ds" >/dev/null 2>&1 || true

        _target_lxc_mp="\${LXC_MOUNT_TARGET}/\${_child_rel}"
        _want_child_spec="\${_child_mp},mp=\${_target_lxc_mp}"
        _existing_child_line="$(grep -E "^mp[0-9]+:.*,mp=\${_target_lxc_mp}(,|$)" "$LXC_CONF" 2>/dev/null | head -n1 || true)"
        if [[ -z "$_existing_child_line" || "$_existing_child_line" != *": \${_want_child_spec}"* ]]; then
          _mp_key=""
          if [[ -n "$_existing_child_line" ]]; then
            _mp_key="\${_existing_child_line%%:*}"
          else
            for _n in $(seq 1 20); do
              if ! grep -qE "^mp\${_n}:" "$LXC_CONF" 2>/dev/null; then
                _mp_key="mp\${_n}"
                break
              fi
            done
          fi
          if [[ -n "$_mp_key" ]]; then
            echo "-> Attaching child ZFS dataset $_child_ds at $_target_lxc_mp via -$_mp_key..."
            run_cmd pct set "$CTID" "-\${_mp_key}" "$_want_child_spec"
            LXC_NEEDS_RESTART=true
          fi
        fi
      done < <(zfs_cmd list -H -o name,mountpoint,mounted -t filesystem 2>/dev/null || true)
    fi

    if [[ "$IS_UNPRIV" == "1" ]]; then
      echo "-> Mapping host ZFS path $ZFS_HOST_PATH to unprivileged sub-IDs (\${HOST_PUID}:\${HOST_PGID} -> container \${PUID}:\${PGID})..."
    else
      echo "-> Setting privileged ownership on $ZFS_HOST_PATH (\${HOST_PUID}:\${HOST_PGID})..."
    fi
    run_cmd chown -R "\${HOST_PUID}:\${HOST_PGID}" "$ZFS_HOST_PATH"
    run_cmd chmod -R u+rwX,g+rwX,o+rX "$ZFS_HOST_PATH"

    PREV_MP0="$(grep -E '^mp0:' "$LXC_CONF" 2>/dev/null | head -n1 || true)"
    run_cmd pct set "$CTID" -mp0 "\${ZFS_HOST_PATH},mp=\${LXC_MOUNT_TARGET}"
    if [[ "$DRY_RUN" != "true" && -f "$LXC_CONF" ]]; then
      NEW_MP0="$(grep -E '^mp0:' "$LXC_CONF" 2>/dev/null | head -n1 || true)"
      if [[ "$PREV_MP0" != "$NEW_MP0" ]] || grep -qE '^\\[PENDING\\]' "$LXC_CONF" 2>/dev/null; then
        LXC_NEEDS_RESTART=true
      fi
    fi

    if [[ "$DRY_RUN" == "true" ]]; then
      echo "[DRY-RUN] pct start $CTID"
      echo "[DRY-RUN] pct exec $CTID -- configure locale ($LXC_LOCALE), SSH ($LXC_ENABLE_SSH), user ($LXC_USERNAME), and install Docker Engine + Python 3"
      return 0
    fi

    if pct status "$CTID" | grep -q "stopped"; then
      pct start "$CTID"
    elif [[ "$LXC_NEEDS_RESTART" == "true" ]]; then
      echo "-> Restarting LXC $CTID so updated mount points or device passthrough entries take effect..."
      pct reboot "$CTID" >/dev/null 2>&1 || { pct stop "$CTID" && pct start "$CTID"; }
    fi

    for _wait_boot in $(seq 1 15); do
      if pct status "$CTID" | grep -q "running"; then
        break
      fi
      sleep 1
    done

    # Verify live kernel idmap inside LXC matches host ownership on ZFS_HOST_PATH
    if [[ "$IS_UNPRIV" == "1" ]]; then
      LIVE_HOST_PUID="$(pct exec "$CTID" -- awk -v id="$PUID" '$1 <= id && id < ($1 + $3) { print $2 + (id - $1); exit }' /proc/self/uid_map 2>/dev/null || true)"
      LIVE_HOST_PGID="$(pct exec "$CTID" -- awk -v id="$PGID" '$1 <= id && id < ($1 + $3) { print $2 + (id - $1); exit }' /proc/self/gid_map 2>/dev/null || true)"
      if [[ "$LIVE_HOST_PUID" =~ ^[0-9]+$ && "$LIVE_HOST_PGID" =~ ^[0-9]+$ ]] && [[ "$LIVE_HOST_PUID" != "$HOST_PUID" || "$LIVE_HOST_PGID" != "$HOST_PGID" ]]; then
        echo "-> Updating host ownership on $ZFS_HOST_PATH to match LXC $CTID kernel idmap (\${LIVE_HOST_PUID}:\${LIVE_HOST_PGID})..."
        HOST_PUID="$LIVE_HOST_PUID"
        HOST_PGID="$LIVE_HOST_PGID"
        chown -R "\${HOST_PUID}:\${HOST_PGID}" "$ZFS_HOST_PATH"
        chmod -R u+rwX,g+rwX,o+rX "$ZFS_HOST_PATH"
      fi
    fi

    if ! pct exec "$CTID" -- sh -c 'for d in "$1" "$1"/*; do [ -e "$d" ] || continue; uid=$(stat -c %u "$d" 2>/dev/null || stat -f %u "$d" 2>/dev/null || echo 0); [ "$uid" = "65534" ] && exit 1; done; exit 0' _ "$LXC_MOUNT_TARGET"; then
      echo "[WARN] Detected unmapped UID (65534/nobody) inside LXC $CTID under $LXC_MOUNT_TARGET; repairing host ownership..."
      chown -R "\${HOST_PUID}:\${HOST_PGID}" "$ZFS_HOST_PATH"
      chmod -R u+rwX,g+rwX,o+rX "$ZFS_HOST_PATH"
    fi

    echo "-> Waiting for LXC $CTID network interface & DNS readiness..."
    for _wait_net in $(seq 1 20); do
      if pct exec "$CTID" -- sh -c "ip -4 addr show dev eth0 2>/dev/null | grep -q 'inet '" >/dev/null 2>&1; then
        break
      fi
      sleep 1
    done

    # If DNS resolution inside the LXC fails (common on existing LXCs or DHCP bridges without DNS), apply working nameserver via Proxmox
    if ! pct exec "$CTID" -- getent ahostsv4 deb.debian.org >/dev/null 2>&1 && ! pct exec "$CTID" -- getent hosts deb.debian.org >/dev/null 2>&1; then
      FALLBACK_DNS="\${LXC_DNS:-1.1.1.1 9.9.9.9}"
      echo "[WARN] DNS resolution inside LXC $CTID failed; applying nameserver ($FALLBACK_DNS) via pct set..."
      pct set "$CTID" -nameserver "$FALLBACK_DNS" >/dev/null 2>&1 || true
      sleep 2
    fi

    echo "-> Configuring Debian locale ($LXC_LOCALE), timezone (\${TZ:-UTC}), and prerequisites inside LXC $CTID..."
    pct exec "$CTID" -- env DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 LC_ALL=C.UTF-8 \\
      ARR_LOCALE="$LXC_LOCALE" ARR_TZ="\${TZ:-UTC}" ARR_PUID="$PUID" ARR_PGID="$PGID" \\
      ARR_DNS="$LXC_DNS" ARR_BRIDGE="$LXC_BRIDGE" \\
      ARR_ENABLE_SSH="$LXC_ENABLE_SSH" ARR_CREATE_USER="$LXC_CREATE_USER" ARR_USER="$LXC_USERNAME" \\
      ARR_USER_PASS="$LXC_USER_PASS" ARR_SSH_PUBKEY="$LXC_SSH_PUBKEY" \\
      bash -s <<'LXC_INIT_EOF'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
export LANG=C.UTF-8
export LC_ALL=C.UTF-8

PKGS=(curl ca-certificates python3 sudo locales)
if [[ "$ARR_ENABLE_SSH" == "1" ]]; then
  PKGS+=(openssh-server)
fi

MISSING_PKGS=()
for _pkg in "\${PKGS[@]}"; do
  if ! dpkg -s "$_pkg" >/dev/null 2>&1; then
    MISSING_PKGS+=("$_pkg")
  fi
done

if [[ \${#MISSING_PKGS[@]} -gt 0 ]] || ! command -v docker >/dev/null 2>&1; then
  # Ensure eth0 has an IPv4 lease before running apt-get or curl
  if ! ip -4 addr show dev eth0 2>/dev/null | grep -q 'inet '; then
    systemctl restart systemd-networkd >/dev/null 2>&1 || true
    ifup eth0 >/dev/null 2>&1 || dhclient -1 eth0 >/dev/null 2>&1 || true
    for _i in 1 2 3 4 5 6; do
      ip -4 addr show dev eth0 2>/dev/null | grep -q 'inet ' && break
      sleep 1
    done
  fi

  if ! ip -4 addr show dev eth0 2>/dev/null | grep -q 'inet '; then
    echo "[ERROR] LXC container interface eth0 has no IPv4 address. Check bridge (\${ARR_BRIDGE:-vmbr0}), VLAN tag, DHCP server, or static IP/gateway in .env."
    ip -4 addr show 2>/dev/null || true
    exit 1
  fi

  # Verify DNS resolution fast before apt-get hangs on timeouts
  if ! getent ahostsv4 deb.debian.org >/dev/null 2>&1 && ! getent hosts deb.debian.org >/dev/null 2>&1; then
    _DNS_LIST="\${ARR_DNS:-1.1.1.1 9.9.9.9}"
    _DNS_LIST="\${_DNS_LIST//,/ }"
    echo "[WARN] LXC DNS lookup still failing; configuring DNS (\$_DNS_LIST)..."
    if systemctl is-active --quiet systemd-resolved 2>/dev/null && command -v resolvectl >/dev/null 2>&1; then
      # shellcheck disable=SC2086
      resolvectl dns eth0 $_DNS_LIST 9.9.9.9 >/dev/null 2>&1 || true
    fi
    if ! getent ahostsv4 deb.debian.org >/dev/null 2>&1; then
      rm -f /etc/resolv.conf 2>/dev/null || true
      {
        for _ns in $_DNS_LIST; do
          [[ -n "$_ns" ]] && printf 'nameserver %s\\n' "$_ns"
        done
        echo "nameserver 9.9.9.9"
      } > /etc/resolv.conf 2>/dev/null || true
    fi
    sleep 1
  fi

  if ! getent ahostsv4 deb.debian.org >/dev/null 2>&1 && ! getent hosts deb.debian.org >/dev/null 2>&1; then
    echo "[ERROR] Cannot resolve deb.debian.org inside LXC container."
    echo "--- Network Diagnostics ---"
    ip -4 addr show dev eth0 2>/dev/null || true
    ip route 2>/dev/null || true
    cat /etc/resolv.conf 2>/dev/null || true
    echo "---------------------------"
    echo "Likely causes: missing default gateway (gw=), wrong Proxmox bridge (\${ARR_BRIDGE:-vmbr0}) or VLAN tag, or PVE/router firewall blocking DNS (UDP/53) and HTTP (TCP/80)."
    exit 1
  fi

  if [[ \${#MISSING_PKGS[@]} -gt 0 ]]; then
    apt-get -o Acquire::ForceIPv4=true -o Acquire::Retries=1 -o Acquire::http::Timeout=15 -o Acquire::https::Timeout=15 update -qq
    apt-get -o Acquire::ForceIPv4=true -o Acquire::Retries=1 -o Acquire::http::Timeout=15 -o Acquire::https::Timeout=15 install -y -qq "\${MISSING_PKGS[@]}"
  fi
fi

# Generate requested UTF-8 locale and fallback C.UTF-8 cleanly
if [[ -f /etc/locale.gen ]]; then
  sed -i -E "s/^# *($ARR_LOCALE UTF-8)/\\1/" /etc/locale.gen || true
  grep -qE "^$ARR_LOCALE[[:space:]]+UTF-8" /etc/locale.gen || echo "$ARR_LOCALE UTF-8" >> /etc/locale.gen
  sed -i -E "s/^# *(en_US\\.UTF-8 UTF-8)/\\1/" /etc/locale.gen || true
  locale-gen "$ARR_LOCALE" en_US.UTF-8 >/dev/null 2>&1 || locale-gen >/dev/null 2>&1 || true
  update-locale LANG="$ARR_LOCALE" LC_ALL="$ARR_LOCALE" >/dev/null 2>&1 || true
fi

if [[ -n "$ARR_TZ" && -f "/usr/share/zoneinfo/$ARR_TZ" ]]; then
  ln -snf "/usr/share/zoneinfo/$ARR_TZ" /etc/localtime
  echo "$ARR_TZ" > /etc/timezone
fi

if ! command -v docker >/dev/null 2>&1; then
  curl -4fsSL https://get.docker.com | sh
fi

if [[ "$ARR_CREATE_USER" == "1" && "$ARR_USER" =~ ^[a-z_][a-z0-9_-]*$ && "$ARR_USER" != "root" ]]; then
  if ! getent group "$ARR_PGID" >/dev/null 2>&1; then
    groupadd -g "$ARR_PGID" "$ARR_USER" || true
  fi
  if ! id -u "$ARR_USER" >/dev/null 2>&1; then
    if id -u "$ARR_PUID" >/dev/null 2>&1; then
      useradd -m -g "$ARR_PGID" -s /bin/bash "$ARR_USER" || true
    else
      useradd -m -u "$ARR_PUID" -g "$ARR_PGID" -s /bin/bash "$ARR_USER" || true
    fi
  fi
  usermod -aG sudo,docker "$ARR_USER" >/dev/null 2>&1 || true
  if [[ -n "$ARR_USER_PASS" ]]; then
    echo "\${ARR_USER}:\${ARR_USER_PASS}" | chpasswd
  fi
  if [[ -n "$ARR_SSH_PUBKEY" ]]; then
    USER_HOME="$(getent passwd "$ARR_USER" | cut -d: -f6)"
    if [[ -n "$USER_HOME" ]]; then
      install -d -m 700 -o "$ARR_USER" "$USER_HOME/.ssh"
      touch "$USER_HOME/.ssh/authorized_keys"
      grep -qxF "$ARR_SSH_PUBKEY" "$USER_HOME/.ssh/authorized_keys" || printf '%s\\n' "$ARR_SSH_PUBKEY" >> "$USER_HOME/.ssh/authorized_keys"
      chown -R "$ARR_USER:$ARR_PGID" "$USER_HOME/.ssh"
      chmod 600 "$USER_HOME/.ssh/authorized_keys"
    fi
  fi
fi

if [[ -n "$ARR_SSH_PUBKEY" ]]; then
  install -d -m 700 /root/.ssh
  touch /root/.ssh/authorized_keys
  grep -qxF "$ARR_SSH_PUBKEY" /root/.ssh/authorized_keys || printf '%s\\n' "$ARR_SSH_PUBKEY" >> /root/.ssh/authorized_keys
  chmod 600 /root/.ssh/authorized_keys
fi

if [[ "$ARR_ENABLE_SSH" == "1" ]]; then
  systemctl enable --now ssh >/dev/null 2>&1 || service ssh start >/dev/null 2>&1 || true
fi
LXC_INIT_EOF

    pct exec "$CTID" -- mkdir -p "$LXC_BUNDLE_DIR"
    tar -C "$SCRIPT_DIR" -cf - . | pct exec "$CTID" -- tar --touch --no-same-owner -xf - -C "$LXC_BUNDLE_DIR"
    pct exec "$CTID" -- chmod +x "$LXC_BUNDLE_DIR/install.sh" "$LXC_BUNDLE_DIR/uninstall.sh" "$LXC_BUNDLE_DIR/backup.sh" "$LXC_BUNDLE_DIR/health.sh" "$LXC_BUNDLE_DIR/auto-wire.py"
  }

  if [[ "$ACTION" == "up" ]]; then
    if [[ "$VERIFY_ONLY" == "true" ]]; then
      echo "[OK] Proxmox host tools (pct) detected. Ready to create ZFS dataset + LXC $CTID -> $LXC_MOUNT_TARGET."
      exit 0
    fi

    provision_proxmox_lxc
    if [[ "$DRY_RUN" == "true" ]]; then
      echo "[DRY-RUN] Copy bundle into LXC $CTID:$LXC_BUNDLE_DIR and run $LXC_BUNDLE_DIR/install.sh --inside-lxc --dry-run"
      exit 0
    fi

    pct exec "$CTID" -- env LANG="$LXC_LOCALE" LC_ALL="$LXC_LOCALE" "$LXC_BUNDLE_DIR/install.sh" --inside-lxc
    exit $?
  else
    if ! pct status "$CTID" >/dev/null 2>&1; then
      if [[ "$DRY_RUN" == "true" ]]; then
        echo "[DRY-RUN] LXC $CTID not created yet; --test-vpn will offer to provision LXC $CTID + Docker + /dev/net/tun first."
        provision_proxmox_lxc
        echo "[DRY-RUN] Copy bundle into LXC $CTID:$LXC_BUNDLE_DIR and run $LXC_BUNDLE_DIR/install.sh --inside-lxc --test-vpn"
        exit 0
      fi
      echo "[INFO] LXC $CTID does not exist yet (Gluetun needs an LXC with Docker + /dev/net/tun to test the VPN tunnel)."
      if [[ -t 0 ]]; then
        read -r -p "Provision ZFS dataset, LXC $CTID, /dev/net/tun & Docker now and run VPN test? [Y/n]: " _PROXMOX_VPN_REPLY
        if [[ "\${_PROXMOX_VPN_REPLY:-Y}" =~ ^[Nn]$ ]]; then
          echo "Skipped provisioning LXC $CTID. Run ./install.sh first to create it, or re-run ./install.sh --test-vpn."
          exit 0
        fi
      fi
    fi

    provision_proxmox_lxc
    if [[ "$DRY_RUN" == "true" ]]; then
      echo "[DRY-RUN] Copy bundle into LXC $CTID:$LXC_BUNDLE_DIR and run $LXC_BUNDLE_DIR/install.sh --inside-lxc --test-vpn"
      exit 0
    fi

    pct exec "$CTID" -- env LANG="$LXC_LOCALE" LC_ALL="$LXC_LOCALE" "$LXC_BUNDLE_DIR/install.sh" --inside-lxc --test-vpn
    exit $?
  fi
fi`
    : ''
}

if ! command -v docker >/dev/null 2>&1; then
  echo "[ERROR] Docker is not installed. Install Docker Engine first: https://docs.docker.com/engine/install/"
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "[ERROR] Docker Compose v2 plugin is required (docker compose)."
  exit 1
fi

if [[ ! -e /dev/net/tun ]]; then
  echo "[WARN] /dev/net/tun not found on host. Gluetun requires TUN kernel support."
fi

${
  needsHomarrKey
    ? `if [[ -z "\${HOMARR_ENCRYPTION_KEY:-}" ]]; then
  if command -v openssl >/dev/null 2>&1; then
    GENERATED_KEY="$(openssl rand -hex 32)"
  else
    GENERATED_KEY="$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \\n')"
  fi
  export HOMARR_ENCRYPTION_KEY="$GENERATED_KEY"
  if [[ "$DRY_RUN" == "true" || "$VERIFY_ONLY" == "true" ]]; then
    echo "[DRY-RUN] Populate HOMARR_ENCRYPTION_KEY in .env (using ephemeral key for verification)"
  else
    if grep -q "^HOMARR_ENCRYPTION_KEY=" .env; then
      sed -i.bak "s/^HOMARR_ENCRYPTION_KEY=.*/HOMARR_ENCRYPTION_KEY=$GENERATED_KEY/" .env && rm -f .env.bak
    else
      echo "HOMARR_ENCRYPTION_KEY=$GENERATED_KEY" >> .env
    fi
    echo "[OK] Generated 64-character SECRET_ENCRYPTION_KEY for Homarr."
  fi
fi`
    : ''
}

if ! docker compose config -q; then
  echo "[ERROR] docker-compose.yml failed Compose validation."
  exit 1
fi
echo "[OK] docker-compose.yml syntax verified."

if [[ "$VERIFY_ONLY" == "true" ]]; then
  echo "[OK] Host verification passed. Run ./install.sh to launch."
  exit 0
fi

${
  isZfsHost
    ? `if [[ "$INSIDE_LXC" != "true" && "$ACTION" == "up" ]]; then
  ensure_zfs_dataset
fi`
    : ''
}

${
  config.host.requireExternalMountCheck
    ? `STORAGE_ROOT="${config.host.storageMode === 'unified' ? '$DATA_DIR' : '$MOVIES_MEDIA_DIR'}"
if [[ "$ACTION" == "up" ]] && command -v findmnt >/dev/null 2>&1; then
  MOUNT_SOURCE="$(findmnt -no SOURCE -T "$STORAGE_ROOT" 2>/dev/null || true)"
  ROOT_SOURCE="$(findmnt -no SOURCE / 2>/dev/null || true)"
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] Verify $STORAGE_ROOT sits on external/ZFS mount (current=\${MOUNT_SOURCE:-pending}, root=\${ROOT_SOURCE:-/})"
  elif [[ -n "$MOUNT_SOURCE" && "$MOUNT_SOURCE" == "$ROOT_SOURCE" ]]; then
    echo "[ERROR] External/ZFS pool check failed: $STORAGE_ROOT resolves to root boot filesystem ($ROOT_SOURCE)."
    echo "Mount your ZFS pool or external drive first so Docker does not fill your boot/LVM partition."
    exit 1
  else
    echo "[OK] Storage mount verified on separate pool/device (\${MOUNT_SOURCE:-mounted})."
  fi
fi`
    : ''
}

if [[ "$ACTION" == "test-vpn" ]]; then
  echo ""
  echo "=== Testing Gluetun VPN Connection ==="
  HOST_IP=""
  if command -v curl >/dev/null 2>&1; then
    HOST_IP="$(curl -fsSL --max-time 4 https://ipinfo.io/ip 2>/dev/null || true)"
  elif command -v wget >/dev/null 2>&1; then
    HOST_IP="$(wget -qO- -T 4 https://ipinfo.io/ip 2>/dev/null || true)"
  fi
  echo "Host Public IP : \${HOST_IP:-unavailable}"

  ensure_dir "$CONFIG_DIR/gluetun"
  if [[ "$DRY_RUN" != "true" ]]; then
    if [[ "$(id -u)" -eq 0 ]]; then
      chown -R "$PUID:$PGID" "$CONFIG_DIR"
    elif [[ ! -w "$CONFIG_DIR/gluetun" ]] && command -v sudo >/dev/null 2>&1; then
      sudo chown -R "$PUID:$PGID" "$CONFIG_DIR" || true
    fi
  fi
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] docker compose up -d gluetun"
    echo "[DRY-RUN] Wait for Gluetun healthcheck and query http://127.0.0.1:\${GLUETUN_PORT:-8000}/v1/publicip/ip"
    exit 0
  fi

  init_docker_access
  docker_cmd compose up -d gluetun
  echo "Waiting for Gluetun tunnel healthcheck (up to 60s)..."
  VPN_HEALTHY=false
  for _attempt in $(seq 1 20); do
    STATUS="$(docker_cmd inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' gluetun 2>/dev/null || echo "missing")"
    if [[ "$STATUS" == "healthy" ]]; then
      VPN_HEALTHY=true
      break
    fi
    sleep 3
  done

  if [[ "$VPN_HEALTHY" != "true" ]]; then
    echo "[FAIL] Gluetun did not become healthy within 60 seconds (status: \${STATUS:-unknown})."
    echo "--- Recent Gluetun Logs ---"
    docker_cmd logs --tail 25 gluetun || true
    exit 1
  fi

  VPN_INFO="$(docker_cmd exec gluetun wget -qO- -T 5 "http://127.0.0.1:8000/v1/publicip/ip" 2>/dev/null || docker_cmd exec gluetun wget -qO- -T 5 "https://ipinfo.io/json" 2>/dev/null || true)"
  echo "[OK] Gluetun container is healthy!"
  echo "VPN Exit Info  : \${VPN_INFO:-unavailable}"

  if docker_cmd exec gluetun nslookup cloudflare.com >/dev/null 2>&1; then
    echo "[OK] Tunnel DNS resolution verified (cloudflare.com)."
  else
    echo "[WARN] DNS check inside Gluetun did not succeed; verify DNS settings."
  fi

  if [[ "\${VPN_PORT_FORWARDING:-off}" == "on" ]]; then
    PF_INFO="$(docker_cmd exec gluetun wget -qO- -T 5 "http://127.0.0.1:8000/v1/portforward" 2>/dev/null || docker_cmd exec gluetun wget -qO- -T 5 "http://127.0.0.1:8000/v1/openvpn/portforwarded" 2>/dev/null || true)"
    echo "Port Forward   : \${PF_INFO:-pending}"
  fi

  if [[ -n "$HOST_IP" && -n "$VPN_INFO" && "$VPN_INFO" == *"$HOST_IP"* ]]; then
    echo "[WARN] Tunnel IP matches host IP ($HOST_IP) — verify provider credentials."
    exit 1
  fi
  echo "[PASS] VPN tunnel verified."
  exit 0
fi

if [[ "$ACTION" == "down" ]]; then
  init_docker_access
  docker_cmd compose down
  exit 0
fi

if [[ "$ACTION" == "update" ]]; then
  ensure_compose_gpu_devices
  init_docker_access
  docker_cmd compose pull
  docker_cmd compose up -d --remove-orphans
  exit 0
fi

echo ""
echo "=== 1. Creating Config & Storage Directories ==="
CONFIG_SUBDIRS=(${enabledConfigs.map((c) => `"${c}"`).join(' ')})
for sub in "\${CONFIG_SUBDIRS[@]}"; do
  ensure_dir "$CONFIG_DIR/$sub"
done

${
  config.host.storageMode === 'unified'
    ? `DATA_SUBDIRS=(${dataSubdirs.map((d) => `"${d}"`).join(' ')})
for sub in "\${DATA_SUBDIRS[@]}"; do
  ensure_dir "$DATA_DIR/$sub"
done
STORAGE_TARGETS=("$DATA_DIR")`
    : `SPLIT_TARGETS=(${splitTargetVars.join(' ')})
for dir in "\${SPLIT_TARGETS[@]}"; do
  ensure_dir "$dir"
done
STORAGE_TARGETS=("\${SPLIT_TARGETS[@]}")`
}

echo "=== 2. Applying Ownership & Group Permissions ($PUID:$PGID, 0775 dirs / 0664 files) ==="
if [[ "$(id -u)" -eq 0 ]]; then
  run_cmd chown -R "$PUID:$PGID" "$CONFIG_DIR" || echo "[WARN] Could not chown $CONFIG_DIR (check filesystem ACLs or mount permissions)."
  for _st in "\${STORAGE_TARGETS[@]}"; do
    run_cmd chown -R "$PUID:$PGID" "$_st" || echo "[WARN] Could not chown $_st (common on Windows WSL2 /mnt/* DrvFs without metadata or Synology ACL shares). Continuing..."
    run_cmd chmod -R u+rwX,g+rwX,o+rX "$_st" || echo "[WARN] Could not chmod $_st (common on Windows WSL2 /mnt/* DrvFs without metadata or Synology ACL shares). Continuing..."
  done
elif command -v sudo >/dev/null 2>&1; then
  echo "[INFO] Not running as root; attempting sudo chown/chmod..."
  run_cmd sudo chown -R "$PUID:$PGID" "$CONFIG_DIR" || echo "[WARN] Could not sudo chown $CONFIG_DIR; continuing..."
  for _st in "\${STORAGE_TARGETS[@]}"; do
    run_cmd sudo chown -R "$PUID:$PGID" "$_st" || echo "[WARN] Could not sudo chown $_st; continuing..."
    run_cmd sudo chmod -R u+rwX,g+rwX,o+rX "$_st" || echo "[WARN] Could not sudo chmod $_st; continuing..."
  done
else
  echo "[WARN] Not running as root and 'sudo' is unavailable; skipping chown/chmod. Ensure $PUID:$PGID can write to $CONFIG_DIR and storage paths."
fi

echo ""
echo "=== 3. Pulling & Starting Containers ==="
ensure_compose_gpu_devices
init_docker_access
docker_cmd compose pull
docker_cmd compose up -d --remove-orphans

if [[ "$DRY_RUN" == "true" ]]; then
  echo ""
  echo "=== 4. Simulating Post-Install Auto-Wire ==="
  ${
    shouldWire
      ? `if command -v python3 >/dev/null 2>&1; then
    python3 ./auto-wire.py --dry-run
  else
    echo "[DRY-RUN] python3 auto-wire.py --dry-run"
  fi`
      : `echo "[DRY-RUN] Automation depth set to '${config.automationDepth}'; skipping API wiring."`
  }
  echo "[DRY-RUN] Complete. Zero changes were made."
  exit 0
fi

${
  shouldWire
    ? `echo ""
echo "=== 4. Running Post-Boot API Auto-Wirer ==="
if command -v python3 >/dev/null 2>&1; then
  python3 ./auto-wire.py
else
  echo "[WARN] python3 not found. Install Python 3 and run: python3 ./auto-wire.py"
fi`
    : `echo ""
echo "[INFO] Containers started! Follow README-FIRST.md to finish manual WebUI wiring."`
}

echo ""
echo "=== Deployment Complete ==="
echo "Check Gluetun public VPN IP: docker exec gluetun wget -qO- https://ipinfo.io/ip"
`;
}

export function generateUninstallScript(config: StackConfig): string {
  const slug = sanitizeSlug(config.stackName);
  const isProxmoxLxc = config.host.os === 'proxmox-lxc';
  const isZfsHost = isZfsPreset(config.host.os);
  const zfsTarget = deriveZfsDataset(config);
  const stackImages = getStackContainerImages(config);

  const splitTargetVars = [
    `"$TORRENTS_DIR"`,
    ...(config.services.sonarr.enabled ? [`"$TV_MEDIA_DIR"`] : []),
    ...(config.services.sonarr.enabled && config.host.separateAnimeFolders
      ? [`"$ANIME_TV_MEDIA_DIR"`]
      : []),
    ...(config.services.radarr.enabled ? [`"$MOVIES_MEDIA_DIR"`] : []),
    ...(config.services.lidarr.enabled ? [`"$MUSIC_MEDIA_DIR"`] : []),
    ...(config.services.books.enabled ? [`"$BOOKS_MEDIA_DIR"`] : []),
  ];

  return `#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# ArrStack Studio — Interactive Selective Uninstaller
# Usage:
#   ./uninstall.sh             Interactively choose what to keep vs. delete
#   ./uninstall.sh --dry-run   Preview every teardown command without deleting files
#   ./uninstall.sh --help      Show usage and safety information
# ==============================================================================

DRY_RUN=false

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --help|-h)
      echo "ArrStack Studio Selective Uninstaller (${slug})"
      echo "Usage:"
      echo "  ./uninstall.sh             Run interactive teardown prompts"
      echo "  ./uninstall.sh --dry-run   Simulate teardown without deleting anything"
      exit 0
      ;;
    *) echo "Unknown flag: $arg"; exit 1 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [[ ! -f .env ]]; then
  echo "[ERROR] .env file not found in $SCRIPT_DIR"
  exit 1
fi

${BASH_SAFE_PATH_SETUP}
${BASH_SAFE_ENV_LOADER}
load_env_file .env

CREATED_ZFS_DATASET=""
STATE_FILE="$SCRIPT_DIR/.arrstack-state"
if [[ -f "$STATE_FILE" ]]; then
  set -a
  source "$STATE_FILE"
  set +a
fi

DOCKER_AVAILABLE=false
DOCKER_USE_SUDO=false
init_docker_access() {
  if ! command -v docker >/dev/null 2>&1; then
    DOCKER_AVAILABLE=false
    return 0
  fi
  if docker info >/dev/null 2>&1; then
    DOCKER_AVAILABLE=true
    DOCKER_USE_SUDO=false
    export ARRSTACK_DOCKER_SUDO=false
    return 0
  fi
  if [[ "$(id -u)" -ne 0 ]] && command -v sudo >/dev/null 2>&1; then
    if sudo docker info >/dev/null 2>&1; then
      DOCKER_AVAILABLE=true
      DOCKER_USE_SUDO=true
      export ARRSTACK_DOCKER_SUDO=true
      return 0
    fi
  fi
  DOCKER_AVAILABLE=false
  return 0
}

docker_cmd() {
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] docker $*"
    return 0
  fi
  if [[ "$DOCKER_USE_SUDO" == "true" ]]; then
    sudo docker "$@"
  else
    docker "$@"
  fi
}

zfs_cmd() {
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] zfs $*"
    return 0
  fi
  if [[ "$(id -u)" -eq 0 ]]; then
    zfs "$@"
  elif command -v sudo >/dev/null 2>&1; then
    sudo zfs "$@"
  else
    zfs "$@"
  fi
}

remove_path() {
  local target="$1"
  if [[ -z "$target" || "$target" == "/" || "$target" == "/mnt" || "$target" == "/srv" || "$target" == "/opt" || "$target" == "/home" ]]; then
    echo "[SAFEGUARD] Refusing to remove protected system root path: \${target:-<empty>}"
    return 1
  fi
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] rm -rf \\"$target\\""
    return 0
  fi
  if [[ ! -e "$target" && ! -L "$target" ]]; then
    echo "[SKIP] Path not found (already absent): $target"
    return 0
  fi
  if command -v mountpoint >/dev/null 2>&1 && mountpoint -q "$target" 2>/dev/null; then
    if find "$target" -mindepth 1 -maxdepth 1 -exec rm -rf {} + 2>/dev/null; then
      echo "[OK] Cleared contents of active mountpoint $target (mountpoint preserved)"
      return 0
    fi
    if [[ "$(id -u)" -ne 0 ]] && command -v sudo >/dev/null 2>&1; then
      echo "[INFO] Elevated permissions needed to clear mountpoint $target; trying sudo..."
      sudo find "$target" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
      echo "[OK] Cleared contents of active mountpoint $target (mountpoint preserved)"
      return 0
    fi
    echo "[ERROR] Permission denied clearing mountpoint $target"
    return 1
  fi
  if rm -rf "$target" 2>/dev/null; then
    echo "[OK] Removed $target"
    return 0
  fi
  if [[ "$(id -u)" -ne 0 ]] && command -v sudo >/dev/null 2>&1; then
    echo "[INFO] Elevated permissions needed to remove $target; trying sudo..."
    sudo rm -rf "$target"
    echo "[OK] Removed $target"
    return 0
  fi
  echo "[ERROR] Permission denied removing $target"
  return 1
}

ask_yes_no() {
  local prompt="$1"
  local default_ans="\${2:-N}"
  local reply=""
  read -r -p "$prompt " reply || reply=""
  reply="\${reply:-\${default_ans}}"
  case "$reply" in
    y|Y|yes|YES|Yes) return 0 ;;
    *) return 1 ;;
  esac
}

ask_confirm_word() {
  local prompt="$1"
  local expected="$2"
  local reply=""
  read -r -p "$prompt " reply || reply=""
  [[ "$reply" == "$expected" ]]
}

init_docker_access

MEDIA_PATHS=(${config.host.storageMode === 'unified' ? `"$DATA_DIR"` : splitTargetVars.join(' ')})
${
  isProxmoxLxc
    ? `PROXMOX_HOST_MODE=false
if command -v pct >/dev/null 2>&1 && [[ ! -f /.dockerenv ]]; then
  PROXMOX_HOST_MODE=true
fi
CTID="\${PROXMOX_CTID:-105}"
LXC_HOSTNAME="\${PROXMOX_HOSTNAME:-media-stack}"
ZFS_HOST_PATH="\${PROXMOX_ZFS_HOST_PATH:-/tank/data}"
if [[ "$PROXMOX_HOST_MODE" == "true" && -d "$ZFS_HOST_PATH" ]]; then
  MEDIA_PATHS=("$ZFS_HOST_PATH")
fi`
    : `PROXMOX_HOST_MODE=false`
}

BAKED_IMAGES=(${stackImages.map((img) => `"${img}"`).join(' ')})
STACK_IMAGES=()
if [[ "$DOCKER_AVAILABLE" == "true" && -f docker-compose.yml ]]; then
  if [[ "$DOCKER_USE_SUDO" == "true" ]]; then
    while IFS= read -r _img; do
      [[ -n "$_img" ]] && STACK_IMAGES+=("$_img")
    done < <(sudo docker compose config --images 2>/dev/null | awk 'NF && !seen[$0]++' || true)
  else
    while IFS= read -r _img; do
      [[ -n "$_img" ]] && STACK_IMAGES+=("$_img")
    done < <(docker compose config --images 2>/dev/null | awk 'NF && !seen[$0]++' || true)
  fi
fi
if [[ \${#STACK_IMAGES[@]} -eq 0 ]]; then
  STACK_IMAGES=("\${BAKED_IMAGES[@]}")
fi

BACKUP_COUNT=0
if [[ -d "$SCRIPT_DIR/backups" ]]; then
  BACKUP_COUNT="$(find "$SCRIPT_DIR/backups" -maxdepth 1 -type f -name '*.tar.gz' 2>/dev/null | wc -l | tr -d ' ')"
fi

ZFS_POOL="\${ZFS_POOL_NAME:-${zfsTarget.pool}}"
ZFS_TARGET="\${ZFS_DATASET:-${zfsTarget.dataset}}"
ZFS_DATASET_EXISTS=false
ZFS_CREATED_BY_STACK=false
if [[ -n "$ZFS_TARGET" ]] && command -v zfs >/dev/null 2>&1; then
  if zfs_cmd list -H -o name "$ZFS_TARGET" >/dev/null 2>&1 || [[ "$DRY_RUN" == "true" && "${isZfsHost ? 'true' : 'false'}" == "true" ]]; then
    ZFS_DATASET_EXISTS=true
  fi
fi
if [[ -n "$CREATED_ZFS_DATASET" && "$CREATED_ZFS_DATASET" == "$ZFS_TARGET" ]]; then
  ZFS_CREATED_BY_STACK=true
fi

echo "=== ArrStack Studio Selective Uninstaller ==="
echo "Stack Name : ${slug}"
echo "Platform   : ${config.host.os}"
echo "Bundle Dir : $SCRIPT_DIR"
echo "Config Dir : \${CONFIG_DIR:-unset}"
echo "Media Paths: \${MEDIA_PATHS[*]}"
${
  isZfsHost
    ? `if [[ "$ZFS_CREATED_BY_STACK" == "true" ]]; then
  echo "ZFS Dataset: $ZFS_TARGET (created by install.sh)"
else
  echo "ZFS Dataset: $ZFS_TARGET (pre-existing / external)"
fi`
    : ''
}
if [[ "$DRY_RUN" == "true" ]]; then
  echo "Mode       : DRY-RUN (no files, containers, LXCs, or ZFS datasets will be deleted)"
fi
echo ""

DO_DOWN=false
DO_LXC=false
DO_IMAGES=false
DO_CONFIG=false
DO_BACKUP_FIRST=false
DO_MEDIA=false
DO_ZFS_SNAPSHOT=false
DO_ZFS_DESTROY=false
DO_BACKUPS=false
DO_BUNDLE=false

if [[ ! -t 0 ]]; then
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[INFO] Non-interactive stdin detected under --dry-run; simulating safe default selections."
    DO_DOWN=true
  else
    echo "[ERROR] ./uninstall.sh requires an interactive terminal to selectively confirm deletions."
    echo "Run ./uninstall.sh directly in your shell, or preview safely with ./uninstall.sh --dry-run."
    exit 1
  fi
else
  PROMPT_STEP=1

  # Containers & stack bridge network
  if ask_yes_no "\${PROMPT_STEP}) Stop and remove all Docker containers and stack network (\${STACK_NETWORK:-media-stack_net})? [Y/n]" "Y"; then
    DO_DOWN=true
  fi
  PROMPT_STEP=$((PROMPT_STEP + 1))

  # Proxmox VE LXC + bind mount (host only)
  if [[ "$PROXMOX_HOST_MODE" == "true" ]]; then
    if pct status "$CTID" >/dev/null 2>&1 || [[ "$DRY_RUN" == "true" ]]; then
      echo ""
      echo "Proxmox VE LXC $CTID ($LXC_HOSTNAME) has mount -mp0 ($ZFS_HOST_PATH -> /mnt/data)."
      if ask_yes_no "\${PROMPT_STEP}) Detach -mp0 bind mount and DESTROY LXC $CTID (keeps host ZFS data unless chosen below)? [y/N]" "N"; then
        DO_LXC=true
      fi
      PROMPT_STEP=$((PROMPT_STEP + 1))
    fi
  fi

  # Stack Docker images
  echo ""
  echo "Stack Docker images (\${#STACK_IMAGES[@]}):"
  for img in "\${STACK_IMAGES[@]}"; do
    echo "  - $img"
  done
  if ask_yes_no "\${PROMPT_STEP}) Remove pulled Docker images used strictly by this stack? [y/N]" "N"; then
    DO_IMAGES=true
  fi
  PROMPT_STEP=$((PROMPT_STEP + 1))

  # App configs ($CONFIG_DIR) + backup offer
  echo ""
  if ask_yes_no "\${PROMPT_STEP}) Delete container config/database folder ($CONFIG_DIR)? [y/N]" "N"; then
    DO_CONFIG=true
    if [[ -d "$CONFIG_DIR" && -f "$SCRIPT_DIR/backup.sh" ]]; then
      if ask_yes_no "   -> Create a backup archive via ./backup.sh BEFORE deleting $CONFIG_DIR? [Y/n]" "Y"; then
        DO_BACKUP_FIRST=true
      fi
    fi
  fi
  PROMPT_STEP=$((PROMPT_STEP + 1))

  # Media & Torrent Data Directories (separate prompt, default No + typed DELETE)
  echo ""
  echo "Media & Torrent directories:"
  for mp in "\${MEDIA_PATHS[@]}"; do
    if [[ -d "$mp" ]]; then
      SIZE_STR="$(du -sh "$mp" 2>/dev/null | awk '{print $1}' || echo "unknown")"
      echo "  - $mp (size: $SIZE_STR)"
    else
      echo "  - $mp"
    fi
  done
  if ask_yes_no "\${PROMPT_STEP}) Delete ALL media and torrent data directories above? (Default: No) [y/N]" "N"; then
    if [[ ! -f "$SCRIPT_DIR/backup.sh" || "$DO_BACKUP_FIRST" != "true" ]]; then
      echo "   [TIP] Ensure any irreplaceable personal media is backed up before proceeding."
    fi
    if [[ "${isZfsHost ? 'true' : 'false'}" == "true" && "$ZFS_DATASET_EXISTS" == "true" ]]; then
      if ask_yes_no "   -> Create a ZFS snapshot of $ZFS_TARGET before media removal? [y/N]" "N"; then
        DO_ZFS_SNAPSHOT=true
      fi
    fi
    if ask_confirm_word "   Type DELETE to confirm deleting media & torrent directories (anything else keeps them):" "DELETE"; then
      DO_MEDIA=true
    else
      echo "   [KEEP] Media and torrent directories will be preserved."
    fi
  fi
  PROMPT_STEP=$((PROMPT_STEP + 1))

  # ZFS Dataset cleanup (ZFS presets only, strictly guarded against pool root)
  if [[ "${isZfsHost ? 'true' : 'false'}" == "true" && "$ZFS_DATASET_EXISTS" == "true" ]]; then
    echo ""
    if [[ -z "$ZFS_TARGET" || "$ZFS_TARGET" == "$ZFS_POOL" || "$ZFS_TARGET" != */* ]]; then
      echo "[SAFEGUARD] Refusing ZFS destroy on pool root '\${ZFS_TARGET:-unset}'."
    else
      if [[ "$ZFS_CREATED_BY_STACK" == "true" ]]; then
        echo "ZFS dataset '$ZFS_TARGET' was created automatically by install.sh."
      else
        echo "WARNING: ZFS dataset '$ZFS_TARGET' existed BEFORE install.sh or was created outside this bundle."
      fi
      if ask_yes_no "\${PROMPT_STEP}) Destroy ZFS dataset '$ZFS_TARGET' (zfs destroy -r)? (Default: No) [y/N]" "N"; then
        if ask_confirm_word "   Type DELETE to permanently destroy ZFS dataset $ZFS_TARGET:" "DELETE"; then
          DO_ZFS_DESTROY=true
        else
          echo "   [KEEP] ZFS dataset $ZFS_TARGET will be preserved."
        fi
      fi
      PROMPT_STEP=$((PROMPT_STEP + 1))
    fi
  fi

  # Saved backup archives
  echo ""
  if [[ "$DO_BACKUP_FIRST" == "true" ]]; then
    echo "Note: You opted to create a fresh backup in $SCRIPT_DIR/backups before removing configs."
  fi
  if ask_yes_no "\${PROMPT_STEP}) Delete saved backup archives in ./backups ($BACKUP_COUNT existing .tar.gz file(s))? [y/N]" "N"; then
    DO_BACKUPS=true
  fi
  PROMPT_STEP=$((PROMPT_STEP + 1))

  # Bundle workspace files
  echo ""
  if ask_yes_no "\${PROMPT_STEP}) Delete generated stack bundle files in $SCRIPT_DIR (docker-compose.yml, .env, scripts)? [y/N]" "N"; then
    DO_BUNDLE=true
  fi

  echo ""
  echo "=== Uninstall Plan Summary ==="
  echo "  Containers & Network : \$([[ "$DO_DOWN" == "true" ]] && echo "[DELETE]" || echo "[KEEP]")"
  if [[ "$PROXMOX_HOST_MODE" == "true" ]]; then
    echo "  Proxmox LXC ($CTID)    : \$([[ "$DO_LXC" == "true" ]] && echo "[DESTROY + DETACH -mp0]" || echo "[KEEP]")"
  fi
  echo "  Stack Docker Images  : \$([[ "$DO_IMAGES" == "true" ]] && echo "[REMOVE \${#STACK_IMAGES[@]} IMAGE(S)]" || echo "[KEEP]")"
  echo "  Pre-Delete Backup    : \$([[ "$DO_BACKUP_FIRST" == "true" ]] && echo "[RUN ./backup.sh]" || echo "[SKIP]")"
  echo "  Config Directory     : \$([[ "$DO_CONFIG" == "true" ]] && echo "[DELETE $CONFIG_DIR]" || echo "[KEEP]")"
  echo "  Media & Torrents     : \$([[ "$DO_MEDIA" == "true" ]] && echo "[DELETE \${MEDIA_PATHS[*]}]" || echo "[KEEP]")"
  if [[ "${isZfsHost ? 'true' : 'false'}" == "true" ]]; then
    echo "  ZFS Dataset          : \$([[ "$DO_ZFS_DESTROY" == "true" ]] && echo "[DESTROY $ZFS_TARGET]" || echo "[KEEP]")"
  fi
  echo "  Backup Archives      : \$([[ "$DO_BACKUPS" == "true" ]] && echo "[DELETE ./backups]" || echo "[KEEP]")"
  echo "  Bundle Workspace     : \$([[ "$DO_BUNDLE" == "true" ]] && echo "[DELETE bundle files]" || echo "[KEEP]")"
  echo ""

  if ! ask_yes_no "Proceed with the plan above? [y/N]" "N"; then
    echo "[ABORTED] Nothing was modified."
    exit 0
  fi
fi

echo ""
echo "=== Executing Uninstall Plan ==="

if [[ "$DO_BACKUP_FIRST" == "true" && -f "$SCRIPT_DIR/backup.sh" ]]; then
  echo "-> Step: Creating pre-uninstall config backup..."
  if [[ "$DRY_RUN" == "true" ]]; then
    bash "$SCRIPT_DIR/backup.sh" --dry-run
  else
    bash "$SCRIPT_DIR/backup.sh"
  fi
fi

if [[ "$DO_ZFS_SNAPSHOT" == "true" && -n "$ZFS_TARGET" ]]; then
  SNAP_NAME="\${ZFS_TARGET}@pre-uninstall-\$(date +%Y%m%d-%H%M%S)"
  echo "-> Step: Creating recursive ZFS snapshot $SNAP_NAME..."
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] zfs snapshot -r \\"$SNAP_NAME\\""
  else
    zfs_cmd snapshot -r "$SNAP_NAME"
    echo "[OK] Snapshot created: $SNAP_NAME"
  fi
fi

if [[ "$DO_DOWN" == "true" ]]; then
  echo "-> Step: Stopping containers & removing stack network..."
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] docker compose down --remove-orphans"
    echo "[DRY-RUN] docker network rm \${STACK_NETWORK:-media-stack_net}"
  elif [[ "$DOCKER_AVAILABLE" == "true" ]]; then
    if [[ -f docker-compose.yml ]]; then
      docker_cmd compose down --remove-orphans || true
    fi
    if [[ -n "\${STACK_NETWORK:-}" ]] && docker_cmd network inspect "$STACK_NETWORK" >/dev/null 2>&1; then
      docker_cmd network rm "$STACK_NETWORK" || true
    fi
    echo "[OK] Containers and stack network removed."
  else
    echo "[WARN] Docker daemon unreachable; skipped container teardown."
  fi
fi

if [[ "$DO_LXC" == "true" && "$PROXMOX_HOST_MODE" == "true" ]]; then
  echo "-> Step: Detaching -mp0 mount & destroying Proxmox LXC $CTID..."
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] pct stop $CTID"
    echo "[DRY-RUN] pct set $CTID -delete mp0"
    echo "[DRY-RUN] pct destroy $CTID --purge"
  elif pct status "$CTID" >/dev/null 2>&1; then
    if pct status "$CTID" | grep -q "running"; then
      pct stop "$CTID" || true
    fi
    LXC_CONF="/etc/pve/lxc/\${CTID}.conf"
    pct set "$CTID" -delete mp0 || true
    if [[ -f "$LXC_CONF" ]]; then
      for _extra_mp in $(grep -oE '^mp[0-9]+' "$LXC_CONF" 2>/dev/null || true); do
        if grep -qE "^\${_extra_mp}:.*,mp=/mnt/data" "$LXC_CONF" 2>/dev/null; then
          pct set "$CTID" -delete "$_extra_mp" || true
        fi
      done
      sed -i.bak '/dev\\/net\\/tun/d; /c 10:200 rwm/d' "$LXC_CONF" 2>/dev/null && rm -f "\${LXC_CONF}.bak" || true
    fi
    pct destroy "$CTID" --purge
    echo "[OK] Proxmox LXC $CTID destroyed cleanly (host ZFS path preserved unless selected for deletion)."
  else
    echo "[SKIP] LXC $CTID not found."
  fi
fi

if [[ "$DO_IMAGES" == "true" ]]; then
  echo "-> Step: Removing stack Docker images..."
  if [[ "$DRY_RUN" == "true" ]]; then
    for img in "\${STACK_IMAGES[@]}"; do
      echo "[DRY-RUN] docker rmi \\"$img\\""
    done
  elif [[ "$DOCKER_AVAILABLE" == "true" ]]; then
    for img in "\${STACK_IMAGES[@]}"; do
      docker_cmd rmi "$img" || true
    done
  else
    echo "[WARN] Docker daemon unreachable; skipped image removal."
  fi
fi

if [[ "$DO_CONFIG" == "true" && -n "\${CONFIG_DIR:-}" ]]; then
  echo "-> Step: Deleting config directory ($CONFIG_DIR)..."
  remove_path "$CONFIG_DIR"
fi

if [[ "$DO_MEDIA" == "true" ]]; then
  echo "-> Step: Deleting media and torrent directories..."
  for mp in "\${MEDIA_PATHS[@]}"; do
    if [[ "$DO_ZFS_DESTROY" == "true" && -n "$ZFS_TARGET" && "$DRY_RUN" != "true" ]] && command -v zfs >/dev/null 2>&1; then
      ZFS_MP="$(zfs_cmd get -H -o value mountpoint "$ZFS_TARGET" 2>/dev/null || true)"
      if [[ -n "$ZFS_MP" && "$ZFS_MP" != "none" && "$ZFS_MP" != "legacy" && ( "$mp" == "$ZFS_MP" || "$mp" == "$ZFS_MP"/* ) ]]; then
        echo "[INFO] $mp is inside $ZFS_TARGET ($ZFS_MP); it will be removed atomically by zfs destroy."
        continue
      fi
    fi
    remove_path "$mp"
  done
fi

if [[ "$DO_ZFS_DESTROY" == "true" && -n "$ZFS_TARGET" ]]; then
  if [[ "$ZFS_TARGET" == "$ZFS_POOL" || "$ZFS_TARGET" != */* ]]; then
    echo "[SAFEGUARD] Blocked ZFS destroy on pool root $ZFS_TARGET."
  else
    echo "-> Step: Destroying ZFS dataset $ZFS_TARGET..."
    if [[ "$DRY_RUN" == "true" ]]; then
      echo "[DRY-RUN] zfs destroy -r \\"$ZFS_TARGET\\""
    else
      zfs_cmd destroy -r "$ZFS_TARGET"
      echo "[OK] Destroyed ZFS dataset $ZFS_TARGET."
    fi
  fi
fi

if [[ "$DO_BACKUPS" == "true" ]]; then
  echo "-> Step: Deleting saved backups ($SCRIPT_DIR/backups)..."
  remove_path "$SCRIPT_DIR/backups"
fi

if [[ "$DO_BUNDLE" == "true" ]]; then
  echo "-> Step: Cleaning generated bundle files in $SCRIPT_DIR..."
  BUNDLE_TARGETS=(
    "docker-compose.yml"
    ".env"
    ".arrstack-state"
    "install.sh"
    "backup.sh"
    "health.sh"
    "auto-wire.py"
    "README-FIRST.md"
    "recyclarr.yml"
    "Caddyfile"
    "homepage"
    "dashy"
    "dashboard-snippets"
    "uninstall.sh"
  )
  for item in "\${BUNDLE_TARGETS[@]}"; do
    if [[ "$DRY_RUN" == "true" ]]; then
      echo "[DRY-RUN] rm -rf \\"$SCRIPT_DIR/$item\\""
    elif [[ -e "$SCRIPT_DIR/$item" || -L "$SCRIPT_DIR/$item" ]]; then
      rm -rf "$SCRIPT_DIR/$item"
    fi
  done
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "[DRY-RUN] rmdir \\"$SCRIPT_DIR\\" (if empty)"
  else
    rmdir "$SCRIPT_DIR" 2>/dev/null || true
  fi
fi

echo ""
echo "=== Uninstall Complete ==="
`;
}

export function generateAutoWireScript(config: StackConfig): string {
  const indexersPayload = config.prowlarr.selectedIndexers.map((id) => {
    const preset = PROWLARR_INDEXER_PRESETS.find((p) => p.id === id);
    return {
      id,
      name: preset?.name ?? id,
      definitionName: preset?.definitionName ?? id,
      requiresFlareSolverr: Boolean(preset?.requiresFlareSolverr),
    };
  });

  const enabledApps = {
    sonarr: config.services.sonarr.enabled,
    radarr: config.services.radarr.enabled,
    lidarr: config.services.lidarr.enabled,
    books: config.services.books.enabled,
    bazarr: config.services.bazarr.enabled,
    flaresolverr: config.services.flaresolverr.enabled,
    recyclarr: config.services.recyclarr.enabled,
  };

  const qbitSeedingPayload = {
    seedingPolicy: config.qbittorrent.seedingPolicy,
    seedRatioLimit: config.qbittorrent.seedRatioLimit,
    seedTimeLimitMinutes: config.qbittorrent.seedTimeLimitMinutes,
    seedLimitAction: config.qbittorrent.seedLimitAction,
    maxActiveDownloads: config.qbittorrent.maxActiveDownloads,
    bindVpnInterface: config.qbittorrent.bindVpnInterface,
  };

  const booksInternalPort = config.booksEngine === 'chaptarr' ? 8789 : 8787;

  return `#!/usr/bin/env python3
"""
ArrStack Studio — Zero-Dependency Post-Install API Auto-Wirer
Uses only Python 3 standard library. Safe to re-run (idempotent).

Test Modes:
  python3 auto-wire.py --dry-run            Prints planned API calls without modifying apps
  python3 auto-wire.py --mock-url URL       Sends requests against a local mock test server
"""

import argparse
import base64
import copy
import hashlib
import http.cookiejar
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ENABLED_APPS = json.loads(${JSON.stringify(JSON.stringify(enabledApps))})
SEPARATE_ANIME_FOLDERS = ${config.host.separateAnimeFolders ? 'True' : 'False'}
QBIT_SEEDING = json.loads(${JSON.stringify(JSON.stringify(qbitSeedingPayload))})
SELECTED_INDEXERS = json.loads(${JSON.stringify(JSON.stringify(indexersPayload))})
CUSTOM_TORZNAB = json.loads(${JSON.stringify(JSON.stringify(config.prowlarr.customTorznab))})
BOOKS_INTERNAL_PORT = ${booksInternalPort}


def docker_cmd_prefix() -> list:
    if os.environ.get("ARRSTACK_DOCKER_SUDO") == "true":
        return ["sudo", "docker"]
    if hasattr(os, "geteuid") and os.geteuid() != 0:
        probe = subprocess.run(["docker", "info"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if probe.returncode != 0:
            return ["sudo", "docker"]
    return ["docker"]


def load_env(env_path: Path) -> dict:
    env = {}
    if not env_path.exists():
        return env
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export "):].lstrip()
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip()
        if len(v) >= 2 and v[0] == '"' and v[-1] == '"':
            v = v[1:-1].replace('\\\\"', '"').replace('\\\\\\\\', '\\\\')
        elif len(v) >= 2 and v[0] == "'" and v[-1] == "'":
            v = v[1:-1]
        env[k] = v
    return env


def read_arr_api_key(config_dir: Path, app_name: str, timeout: int = 90) -> str:
    xml_path = config_dir / app_name / "config.xml"
    deadline = time.time() + timeout
    while time.time() < deadline:
        if xml_path.exists():
            try:
                tree = ET.parse(xml_path)
                key = tree.findtext("ApiKey")
                if key and key.strip():
                    return key.strip()
            except Exception:
                pass
        time.sleep(2)
    raise RuntimeError(f"Timed out waiting for API key in {xml_path}")


def http_json(method: str, url: str, api_key: str = "", payload=None, dry_run: bool = False, timeout: int = 25):
    if dry_run:
        print(f"  [DRY-RUN] {method} {url}")
        return {}
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["X-Api-Key"] = api_key
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8")
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as err:
        body = err.read().decode("utf-8", errors="ignore")
        raise RuntimeError(f"HTTP {err.code} on {method} {url}: {body[:500]}")


def wait_for_service(url: str, dry_run: bool = False, timeout: int = 90):
    if dry_run:
        print(f"  [DRY-RUN] Health check OK: {url}")
        return
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=5) as resp:
                if resp.status < 500:
                    return
        except urllib.error.HTTPError as err:
            # 401/403 (e.g. qBittorrent before auth) confirms the HTTP server is up and listening
            if err.code < 500:
                return
        except Exception:
            pass
        time.sleep(2)
    raise RuntimeError(f"Service did not become ready at {url}")


def set_field_values(fields: list, updates: dict) -> list:
    updated = []
    seen = set()
    for field in (fields or []):
        item = copy.deepcopy(field)
        name = item.get("name")
        if name in updates:
            item["value"] = updates[name]
            seen.add(name)
        updated.append(item)
    for k, v in updates.items():
        if k not in seen:
            updated.append({"name": k, "value": v})
    return updated


def get_first_profile_id(base_url: str, api_key: str, api_ver: str, endpoint: str, default_id: int = 1) -> int:
    try:
        items = http_json("GET", f"{base_url}/api/{api_ver}/{endpoint}", api_key, dry_run=False, timeout=15)
        if isinstance(items, list) and items:
            first_id = items[0].get("id")
            if isinstance(first_id, int) and first_id > 0:
                return first_id
    except Exception:
        pass
    return default_id


def inspect_chaptarr_rootfolder_schema(base_url: str, api_key: str) -> tuple:
    candidates = []
    schema_props = {}
    required_fields = []
    try:
        swagger = http_json("GET", f"{base_url}/swagger/v1/swagger.json", api_key, dry_run=False, timeout=8)
        schemas = (swagger or {}).get("components", {}).get("schemas", {}) if isinstance(swagger, dict) else {}
        rf_schema = schemas.get("RootFolderResource") or {}
        if isinstance(rf_schema, dict):
            schema_props = rf_schema.get("properties") or {}
            required_fields = rf_schema.get("required") or []
        ft_schema = schema_props.get("folderType") or {}
        if "$ref" in ft_schema and isinstance(ft_schema["$ref"], str):
            ref_name = ft_schema["$ref"].split("/")[-1]
            ft_schema = schemas.get(ref_name) or ft_schema
        enum_vals = ft_schema.get("enum") or []
        if isinstance(enum_vals, list):
            preferred = [v for v in enum_vals if str(v).lower() in ("mixed", "both", "all", "ebook", "ebooks")]
            for v in preferred + enum_vals:
                if v not in candidates:
                    candidates.append(v)
    except Exception:
        pass
    for fallback_val in ("mixed", "both", "ebook", "ebooks", "audiobook", "audiobooks", "book", 0, 1):
        if fallback_val not in candidates:
            candidates.append(fallback_val)
    return candidates, schema_props, required_fields


def ensure_root_folder(base_url: str, api_key: str, api_ver: str, path: str, dry_run: bool, app_id: str = ""):
    existing = http_json("GET", f"{base_url}/api/{api_ver}/rootfolder", api_key, dry_run=dry_run)
    if not dry_run and any(item.get("path") == path for item in (existing or [])):
        print(f"  [SKIP] Root folder {path} already configured")
        return

    if api_ver == "v1":
        folder_name = "Music" if app_id == "lidarr" else "Books"
        qp_id = 1 if dry_run else get_first_profile_id(base_url, api_key, api_ver, "qualityprofile", 1)
        mp_id = 1 if dry_run else get_first_profile_id(base_url, api_key, api_ver, "metadataprofile", 1)
        payload = {
            "name": folder_name,
            "path": path,
            "defaultQualityProfileId": qp_id,
            "defaultMetadataProfileId": mp_id,
            "defaultMonitorOption": "all",
            "defaultNewItemMonitorOption": "all",
            "isCalibreLibrary": False,
            "defaultTags": [],
        }

        if app_id == "books":
            payload.update({
                "audiobookQualityProfileId": qp_id,
                "audiobookMetadataProfileId": mp_id,
                "ebookQualityProfileId": qp_id,
                "ebookMetadataProfileId": mp_id,
                "qualityProfileId": qp_id,
                "metadataProfileId": mp_id,
                "tags": [],
            })
            folder_types, schema_props, _required = ([], {}, []) if dry_run else inspect_chaptarr_rootfolder_schema(base_url, api_key)
            if isinstance(schema_props, dict):
                for prop_name in schema_props:
                    low = prop_name.lower()
                    if prop_name not in payload:
                        if low.endswith("qualityprofileid"):
                            payload[prop_name] = qp_id
                        elif low.endswith("metadataprofileid"):
                            payload[prop_name] = mp_id
            # Try posting directly first (Chaptarr accepts payload without folderType when dual profile IDs are provided)
            try:
                http_json("POST", f"{base_url}/api/{api_ver}/rootfolder", api_key, payload, dry_run=dry_run)
                print(f"  [OK] Root folder set: {path}")
                return
            except Exception as first_err:
                last_err = first_err
                for folder_type in (folder_types or ["mixed", "both", "ebook", "ebooks"]):
                    chaptarr_payload = {
                        **payload,
                        "folderType": folder_type,
                        "bookFolder": True,
                    }
                    try:
                        http_json("POST", f"{base_url}/api/{api_ver}/rootfolder", api_key, chaptarr_payload, dry_run=dry_run)
                        print(f"  [OK] Root folder set: {path} (folderType={folder_type})")
                        return
                    except Exception as retry_err:
                        last_err = retry_err
                        if "folderType" not in str(retry_err) and "not valid" not in str(retry_err).lower() and "could not be converted" not in str(retry_err).lower():
                            break
                raise last_err

        http_json("POST", f"{base_url}/api/{api_ver}/rootfolder", api_key, payload, dry_run=dry_run)
        print(f"  [OK] Root folder set: {path}")
        return

    http_json("POST", f"{base_url}/api/{api_ver}/rootfolder", api_key, {"path": path}, dry_run=dry_run)
    print(f"  [OK] Root folder set: {path}")


def ensure_qbit_client(base_url: str, api_key: str, api_ver: str, category_field: str, category: str, qbit_user: str, qbit_pass: str, dry_run: bool, extra_fields: dict = None, app_id: str = ""):
    existing = http_json("GET", f"{base_url}/api/{api_ver}/downloadclient", api_key, dry_run=dry_run)

    field_updates = {
        "host": "gluetun",
        "port": 8080,
        "useSsl": False,
        "username": qbit_user or "admin",
        "password": qbit_pass or "adminadmin",
        category_field: category,
    }
    if extra_fields:
        field_updates.update(extra_fields)

    if not dry_run:
        existing_match = next((item for item in (existing or []) if item.get("name") == "qBittorrent (Gluetun)"), None)
        if existing_match:
            current_fields = {f.get("name"): f.get("value") for f in (existing_match.get("fields") or []) if f.get("name")}
            needs_update = any(current_fields.get(k) != v for k, v in field_updates.items() if k != "password")
            if not needs_update:
                print("  [SKIP] qBittorrent download client already exists")
                return
            updated_payload = copy.deepcopy(existing_match)
            updated_payload["fields"] = set_field_values(updated_payload.get("fields", []), field_updates)
            client_id = existing_match.get("id")
            if client_id is not None:
                http_json("PUT", f"{base_url}/api/{api_ver}/downloadclient/{client_id}?forceSave=true", api_key, updated_payload, dry_run=False)
                print(f"  [OK] Updated qBittorrent download client categories ({category})")
                return
            print("  [SKIP] qBittorrent download client already exists")
            return

    payload = None
    if not dry_run:
        try:
            schemas = http_json("GET", f"{base_url}/api/{api_ver}/downloadclient/schema", api_key, dry_run=False)
            match = next((s for s in (schemas or []) if s.get("implementation") == "QBittorrent"), None)
            if match:
                payload = copy.deepcopy(match)
                payload["enable"] = True
                payload["protocol"] = "torrent"
                payload["priority"] = 1
                payload["removeCompletedDownloads"] = False
                payload["removeFailedDownloads"] = True
                payload["name"] = "qBittorrent (Gluetun)"
                payload["fields"] = set_field_values(payload.get("fields", []), field_updates)
        except Exception:
            payload = None

    if payload is None:
        payload = {
            "enable": True,
            "protocol": "torrent",
            "priority": 1,
            "removeCompletedDownloads": False,
            "removeFailedDownloads": True,
            "name": "qBittorrent (Gluetun)",
            "implementation": "QBittorrent",
            "configContract": "QBittorrentSettings",
            "fields": [{"name": k, "value": v} for k, v in field_updates.items()],
        }

    try:
        http_json("POST", f"{base_url}/api/{api_ver}/downloadclient?forceSave=true", api_key, payload, dry_run=dry_run, timeout=35)
        print(f"  [OK] Connected qBittorrent (category={category})")
    except Exception as exc:
        probe_info = ""
        if not dry_run and app_id:
            try:
                prefix = docker_cmd_prefix()
                probe_cmd = (
                    "if command -v curl >/dev/null 2>&1; then "
                    "curl -sS -m 4 -o /dev/null -w '%{http_code}' http://gluetun:8080/api/v2/app/version 2>/dev/null || echo ERR; "
                    "elif command -v wget >/dev/null 2>&1; then "
                    "wget -q -S -O /dev/null -T 4 http://gluetun:8080/api/v2/app/version 2>&1 | awk '/HTTP\\\\//{c=$2} END{if(c) print c}'; "
                    "else echo NO_HTTP_TOOL; fi"
                )
                p = subprocess.run(
                    prefix + ["exec", app_id, "sh", "-c", probe_cmd],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.DEVNULL,
                    text=True,
                    timeout=8,
                )
                code = (p.stdout or "").strip() or "ERR"
                probe_info = f" [probe {app_id}->gluetun:8080 HTTP={code}]"
            except Exception:
                pass
        raise RuntimeError(f"{exc}{probe_info}")


def read_qbit_temp_password(timeout: int = 20) -> str:
    prefix = docker_cmd_prefix()
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            proc = subprocess.run(
                prefix + ["logs", "--tail", "300", "qbittorrent"],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                timeout=8,
            )
            clean_logs = re.sub(r"\\x1b\\[[0-9;]*m", "", proc.stdout or "")
            matches = re.findall(r"temporary password[^:]*:\\s*(\\S+)", clean_logs, flags=re.IGNORECASE)
            if matches:
                return matches[-1].strip()
        except Exception:
            pass
        time.sleep(2)
    return ""


def find_qbit_conf_paths(config_dir: Path) -> list:
    found = []
    seen = set()

    def add_path(p: Path):
        key = str(p)
        if key not in seen:
            seen.add(key)
            found.append(p)

    # 1. Ask the live container where qBittorrent.conf actually lives inside /config
    prefix = docker_cmd_prefix()
    try:
        proc = subprocess.run(
            prefix + ["exec", "qbittorrent", "sh", "-c", "find /config -maxdepth 4 -name 'qBittorrent.conf' 2>/dev/null"],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=8,
        )
        for raw in (proc.stdout or "").splitlines():
            rel = raw.strip()
            if rel.startswith("/config/"):
                host_p = config_dir / "qbittorrent" / rel[len("/config/"):]
                add_path(host_p)
    except Exception:
        pass

    # 2. Scan host config_dir/qbittorrent for any existing qBittorrent.conf
    qbit_root = config_dir / "qbittorrent"
    if qbit_root.exists():
        for p in sorted(qbit_root.glob("**/qBittorrent.conf")):
            if p.is_file():
                add_path(p)

    # 3. Known LinuxServer / XDG candidate paths
    candidates = [
        qbit_root / "qBittorrent" / "config" / "qBittorrent.conf",
        qbit_root / "qBittorrent" / "qBittorrent.conf",
        qbit_root / "config" / "qBittorrent.conf",
    ]
    for p in candidates:
        if p.exists():
            add_path(p)

    if not found:
        add_path(candidates[0])
        add_path(candidates[1])
    return found


def make_qbit_pbkdf2(password: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.pbkdf2_hmac("sha512", password.encode("utf-8"), salt, 100000)
    b64_salt = base64.b64encode(salt).decode("ascii")
    b64_dk = base64.b64encode(dk).decode("ascii")
    return f'"@ByteArray({b64_salt}:{b64_dk})"'


def chown_path_safe(path: Path, puid: int, pgid: int):
    if hasattr(os, "geteuid") and os.geteuid() != 0:
        return
    try:
        os.chown(path, puid, pgid)
    except Exception:
        pass


def patch_qbit_conf(conf_path: Path, username: str = "admin", password: str = "", reset_auth: bool = False, puid: int = 1000, pgid: int = 1000) -> bool:
    conf_path.parent.mkdir(parents=True, exist_ok=True)
    chown_path_safe(conf_path.parent, puid, pgid)
    if conf_path.parent.parent.exists():
        chown_path_safe(conf_path.parent.parent, puid, pgid)

    lines = conf_path.read_text(encoding="utf-8", errors="ignore").splitlines() if conf_path.exists() else []
    target_user = username or "admin"
    target_pass = password or "adminadmin"
    pref_updates = {
        r"WebUI\\HostHeaderValidation": "false",
        r"WebUI\\ServerDomains": "*",
        r"WebUI\\CSRFProtection": "false",
        r"WebUI\\LocalHostAuth": "false",
        r"WebUI\\AuthSubnetWhitelistEnabled": "true",
        r"WebUI\\AuthSubnetWhitelist": "127.0.0.1/32, ::1/128, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16",
        r"WebUI\\MaxAuthenticationFailCount": "25",
        r"WebUI\\BanDuration": "30",
        r"WebUI\\Address": "*",
        r"WebUI\\Port": "8080",
        r"WebUI\\Username": target_user,
    }
    if reset_auth or password or target_pass:
        pref_updates[r"WebUI\\Password_PBKDF2"] = make_qbit_pbkdf2(target_pass)
    drop_keys = {r"WebUI\\Password_ha1", r"WebUI\\Password"}

    out = []
    section = ""
    has_prefs = False
    has_legal = False
    seen_prefs = set()
    seen_legal = False

    for line in lines:
        stripped = line.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            if section == "preferences":
                for k, v in pref_updates.items():
                    if k not in seen_prefs:
                        out.append(f"{k}={v}")
                        seen_prefs.add(k)
            elif section == "legalnotice" and not seen_legal:
                out.append("Accepted=true")
                seen_legal = True
            section = stripped[1:-1].strip().lower()
            if section == "preferences":
                has_prefs = True
            elif section == "legalnotice":
                has_legal = True
            out.append(line)
            continue

        if section == "preferences" and "=" in line and not stripped.startswith("#") and not stripped.startswith(";"):
            key = line.split("=", 1)[0].strip()
            if key in drop_keys:
                continue
            if key in pref_updates:
                if key not in seen_prefs:
                    out.append(f"{key}={pref_updates[key]}")
                    seen_prefs.add(key)
                continue
        elif section == "legalnotice" and "=" in line and not stripped.startswith("#") and not stripped.startswith(";"):
            key = line.split("=", 1)[0].strip()
            if key.lower() == "accepted":
                if not seen_legal:
                    out.append("Accepted=true")
                    seen_legal = True
                continue
        out.append(line)

    if section == "preferences":
        for k, v in pref_updates.items():
            if k not in seen_prefs:
                out.append(f"{k}={v}")
                seen_prefs.add(k)
    elif section == "legalnotice" and not seen_legal:
        out.append("Accepted=true")
        seen_legal = True

    if not has_legal:
        if out and out[-1].strip():
            out.append("")
        out.extend(["[LegalNotice]", "Accepted=true"])

    if not has_prefs:
        if out and out[-1].strip():
            out.append("")
        out.append("[Preferences]")
        for k, v in pref_updates.items():
            out.append(f"{k}={v}")

    conf_path.write_text("\\n".join(out) + "\\n", encoding="utf-8")
    chown_path_safe(conf_path, puid, pgid)
    return True


def build_qbit_categories() -> list:
    cats = []
    if ENABLED_APPS.get("sonarr"):
        cats.append(("tv-sonarr", "/data/torrents/tv"))
        if SEPARATE_ANIME_FOLDERS:
            cats.append(("anime", "/data/torrents/anime"))
    if ENABLED_APPS.get("radarr"):
        cats.append(("radarr", "/data/torrents/movies"))
    if ENABLED_APPS.get("lidarr"):
        cats.append(("lidarr", "/data/torrents/music"))
    if ENABLED_APPS.get("books"):
        cats.append(("books", "/data/torrents/books"))
    return cats


def configure_qbittorrent(base_url: str, username: str, password: str, config_dir: Path, dry_run: bool, is_mock: bool = False, puid: int = 1000, pgid: int = 1000):
    print("\\n[1/5] Configuring qBittorrent Auto-TMM categories & Gluetun seeding policy...")
    policy = QBIT_SEEDING["seedingPolicy"]
    ratio_limit = float(QBIT_SEEDING["seedRatioLimit"])
    time_limit = int(QBIT_SEEDING["seedTimeLimitMinutes"])
    limit_action = int(QBIT_SEEDING["seedLimitAction"])
    desired_categories = build_qbit_categories()

    pref_dict = {
        "save_path": "/data/torrents",
        "temp_path_enabled": False,
        "auto_tmm_enabled": True,
        "torrent_changed_tmm_enabled": True,
        "category_changed_tmm_enabled": False,
        "max_active_downloads": int(QBIT_SEEDING["maxActiveDownloads"]),
        "web_ui_address": "*",
        "web_ui_host_header_validation_enabled": False,
        "web_ui_csrf_protection_enabled": False,
        "bypass_local_auth": True,
        "bypass_auth_subnet_whitelist_enabled": True,
        "bypass_auth_subnet_whitelist": "127.0.0.1/32, ::1/128, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16",
        "web_ui_username": username or "admin",
    }
    if password:
        pref_dict["web_ui_password"] = password
    if QBIT_SEEDING.get("bindVpnInterface"):
        pref_dict["current_network_interface"] = "tun0"

    if policy == "unlimited":
        pref_dict["max_ratio_enabled"] = False
        pref_dict["max_seeding_time_enabled"] = False
    elif policy == "stop-after-download":
        pref_dict["max_ratio_enabled"] = True
        pref_dict["max_ratio"] = 0.0
        pref_dict["max_seeding_time_enabled"] = False
        pref_dict["max_ratio_act"] = limit_action
    else:
        pref_dict["max_ratio_enabled"] = ratio_limit > 0
        pref_dict["max_ratio"] = ratio_limit
        pref_dict["max_seeding_time_enabled"] = time_limit > 0
        pref_dict["max_seeding_time"] = time_limit
        pref_dict["max_ratio_act"] = limit_action

    if dry_run:
        print(f"  [DRY-RUN] POST {base_url}/api/v2/auth/login -> /api/v2/app/setPreferences (auto_tmm=True, policy={policy}, ratio={ratio_limit}, time_min={time_limit}, action={limit_action})")
        for cat_name, cat_path in desired_categories:
            print(f"  [DRY-RUN] POST {base_url}/api/v2/torrents/createCategory (category={cat_name}, savePath={cat_path})")
        return

    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    qbit_headers = {"Referer": f"{base_url}/", "Origin": base_url}
    last_auth_error = ""

    def qbit_open(url: str, data=None, method: str = "GET", timeout: int = 10):
        req = urllib.request.Request(url, data=data, headers=qbit_headers, method=method)
        return opener.open(req, timeout=timeout)

    def try_login(user: str, pw: str) -> bool:
        nonlocal last_auth_error
        if not pw:
            return False
        body = urllib.parse.urlencode({"username": user, "password": pw}).encode("utf-8")
        try:
            with qbit_open(f"{base_url}/api/v2/auth/login", data=body, method="POST", timeout=10) as resp:
                text = resp.read().decode("utf-8", errors="ignore").strip()
                if resp.status == 204 or text == "Ok.":
                    return True
                last_auth_error = f"login HTTP {resp.status} returned '{text}'"
                return False
        except urllib.error.HTTPError as err:
            err_body = err.read().decode("utf-8", errors="ignore").strip()[:120]
            last_auth_error = f"HTTP {err.code} on login ({err_body})" if err_body else f"HTTP {err.code} on login"
            return False
        except Exception as err:
            last_auth_error = str(err)
            return False

    def check_session() -> bool:
        nonlocal last_auth_error
        try:
            with qbit_open(f"{base_url}/api/v2/app/preferences", timeout=8) as resp:
                return resp.status == 200
        except urllib.error.HTTPError as err:
            err_body = err.read().decode("utf-8", errors="ignore").strip()[:120]
            last_auth_error = f"HTTP {err.code} on preferences ({err_body})" if err_body else f"HTTP {err.code} on preferences"
            return False
        except Exception as err:
            last_auth_error = str(err)
            return False

    effective_pw = password or "adminadmin"
    target_user = username or "admin"
    if not pref_dict.get("web_ui_password"):
        pref_dict["web_ui_password"] = effective_pw

    def check_conf_ready(paths: list) -> bool:
        for cp in paths:
            conf_text = cp.read_text(encoding="utf-8", errors="ignore") if cp.exists() else ""
            if not (
                "WebUI\\\\HostHeaderValidation=false" in conf_text
                and "WebUI\\\\CSRFProtection=false" in conf_text
                and "WebUI\\\\AuthSubnetWhitelistEnabled=true" in conf_text
                and "WebUI\\\\AuthSubnetWhitelist=" in conf_text
                and "WebUI\\\\LocalHostAuth=false" in conf_text
                and "WebUI\\\\Password_PBKDF2=" in conf_text
            ):
                return False
        return True

    def stop_qbit_and_wait(prefix: list, compose_dir: str):
        subprocess.run(prefix + ["compose", "stop", "-t", "15", "qbittorrent"], cwd=compose_dir, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False, timeout=25)
        for _ in range(15):
            insp = subprocess.run(prefix + ["inspect", "-f", "{{.State.Running}}", "qbittorrent"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, timeout=6)
            if insp.stdout.strip().lower() != "true":
                return
            time.sleep(1)
        subprocess.run(prefix + ["kill", "qbittorrent"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False, timeout=10)
        time.sleep(1)

    COOKIE_FILE = "/tmp/qbt_wiring.cookies"

    def docker_exec_qbit(endpoint: str, form_fields: dict = None) -> tuple:
        prefix = docker_cmd_prefix()
        cmd = prefix + [
            "exec",
            "qbittorrent",
            "curl",
            "-sS",
            "-m",
            "8",
            "-c",
            COOKIE_FILE,
            "-b",
            COOKIE_FILE,
            "-w",
            "\\n__STATUS:%{http_code}",
            "-H",
            "Referer: http://127.0.0.1:8080/",
            "-H",
            "Origin: http://127.0.0.1:8080",
        ]
        if form_fields is not None:
            for fk, fv in form_fields.items():
                cmd += ["--data-urlencode", f"{fk}={fv}"]
        cmd.append(f"http://127.0.0.1:8080{endpoint}")
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=15)
        out_txt = proc.stdout or ""
        status = 0
        body = out_txt
        if "\\n__STATUS:" in out_txt:
            body, code_part = out_txt.rsplit("\\n__STATUS:", 1)
            try:
                status = int(code_part.strip())
            except Exception:
                status = 0
        return (status, body.strip(), (proc.stderr or "").strip())

    def try_host_auth(temp_timeout: int = 4) -> bool:
        if check_session():
            return True
        cred_pairs = [
            (target_user, effective_pw),
            ("admin", effective_pw),
            ("admin", "adminadmin"),
        ]
        temp_pw = "" if is_mock else read_qbit_temp_password(timeout=temp_timeout)
        if temp_pw:
            cred_pairs.extend([(target_user, temp_pw), ("admin", temp_pw)])
        seen_pairs = set()
        for cu, cpw in cred_pairs:
            if not cpw or (cu, cpw) in seen_pairs:
                continue
            seen_pairs.add((cu, cpw))
            if try_login(cu, cpw):
                return True
        return False

    def try_container_loopback_auth(temp_timeout: int = 6) -> bool:
        nonlocal last_auth_error
        if is_mock:
            return False
        prefix = docker_cmd_prefix()
        subprocess.run(prefix + ["exec", "qbittorrent", "rm", "-f", COOKIE_FILE], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False, timeout=6)
        st, _b, _e = docker_exec_qbit("/api/v2/app/preferences")
        if st == 200:
            return True
        temp_pw = read_qbit_temp_password(timeout=temp_timeout)
        cred_pairs = [
            (target_user, effective_pw),
            ("admin", effective_pw),
            ("admin", "adminadmin"),
        ]
        if temp_pw:
            cred_pairs.extend([("admin", temp_pw), (target_user, temp_pw)])
        seen_pairs = set()
        for cu, cpw in cred_pairs:
            if not cpw or (cu, cpw) in seen_pairs:
                continue
            seen_pairs.add((cu, cpw))
            lst, lbody, lerr = docker_exec_qbit("/api/v2/auth/login", {"username": cu, "password": cpw})
            if lst in (200, 204) and (lst == 204 or lbody == "Ok."):
                pst, _, _ = docker_exec_qbit("/api/v2/app/preferences")
                if pst == 200:
                    return True
            else:
                last_auth_error = f"container login HTTP {lst} ({lbody or lerr or 'rejected'})"
        return False

    prefs_json = json.dumps(pref_dict)

    def apply_via_container_loopback() -> bool:
        st, _b, _e = docker_exec_qbit("/api/v2/app/setPreferences", {"json": prefs_json})
        if st in (200, 204):
            print(f"  [OK] qBittorrent Auto-TMM, /data/torrents path, WebUI credentials & seeding policy ({policy}) applied.")
            if desired_categories:
                configured_summary = []
                ex_st, ex_body, _ = docker_exec_qbit("/api/v2/torrents/categories")
                existing_cats = json.loads(ex_body) if ex_st == 200 and ex_body.startswith("{") else {}
                for cat_name, cat_path in desired_categories:
                    existing_entry = existing_cats.get(cat_name)
                    if existing_entry and existing_entry.get("savePath") == cat_path:
                        configured_summary.append(f"{cat_name}={cat_path}")
                        continue
                    endpoint = "editCategory" if cat_name in existing_cats else "createCategory"
                    cst, _, _ = docker_exec_qbit(f"/api/v2/torrents/{endpoint}", {"category": cat_name, "savePath": cat_path})
                    if cst in (200, 204):
                        configured_summary.append(f"{cat_name}->{cat_path}")
                if configured_summary:
                    print(f"  [OK] qBittorrent categories ready: {', '.join(configured_summary)}")
            prefix = docker_cmd_prefix()
            subprocess.run(prefix + ["exec", "qbittorrent", "rm", "-f", COOKIE_FILE], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False, timeout=6)
            return True
        return False

    # 1. Try direct host auth (configured creds, legacy adminadmin, or live temp password in logs)
    authenticated = try_host_auth(temp_timeout=6)

    # 2. If host auth was blocked (e.g. Docker NAT / LocalHostAuth), authenticate inside container loopback 127.0.0.1 and apply live
    if not authenticated and not is_mock:
        if try_container_loopback_auth(temp_timeout=8) and apply_via_container_loopback():
            return

    # 3. Only if both host + live container auth failed, patch qBittorrent.conf cleanly on disk and recreate container
    conf_paths = [] if is_mock else find_qbit_conf_paths(config_dir)
    if not authenticated and not is_mock:
        paths_label = ", ".join(str(p) for p in conf_paths)
        print(f"  -> Updating qBittorrent.conf (WebUI credentials & subnet bypass: {paths_label}) and restarting qbittorrent container...")
        prefix = docker_cmd_prefix()
        compose_dir = str(Path(__file__).resolve().parent)
        stop_qbit_and_wait(prefix, compose_dir)
        for cp in conf_paths:
            patch_qbit_conf(cp, username=target_user, password=effective_pw, reset_auth=True, puid=puid, pgid=pgid)
        subprocess.run(prefix + ["compose", "up", "-d", "--no-deps", "--force-recreate", "qbittorrent"], cwd=compose_dir, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False, timeout=45)
        wait_for_service(base_url, dry_run=False, timeout=45)
        cj.clear()
        for _attempt in range(6):
            time.sleep(2)
            if try_host_auth(temp_timeout=4):
                authenticated = True
                break
        if not authenticated:
            if try_container_loopback_auth(temp_timeout=10) and apply_via_container_loopback():
                return
    elif not is_mock and not check_conf_ready(conf_paths):
        # Authenticated already, still ensure host preferences apply (setPreferences persists natively)
        pass

    if not authenticated:
        diag = f" ({last_auth_error})" if last_auth_error else ""
        print(f"  [WARN] Could not authenticate to qBittorrent WebUI{diag} (check logs via: docker logs qbittorrent)")
        if not is_mock:
            try:
                prefix = docker_cmd_prefix()
                logs = subprocess.run(prefix + ["logs", "--tail", "15", "qbittorrent"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=8)
                if logs.stdout:
                    print("  --- Recent qbittorrent logs ---")
                    for ln in logs.stdout.strip().splitlines()[-10:]:
                        print(f"    {ln}")
            except Exception:
                pass
        return

    data = urllib.parse.urlencode({"json": prefs_json}).encode("utf-8")
    try:
        qbit_open(f"{base_url}/api/v2/app/setPreferences", data=data, method="POST", timeout=10)
        print(f"  [OK] qBittorrent Auto-TMM, /data/torrents path, WebUI credentials & seeding policy ({policy}) applied.")
    except Exception as exc:
        print(f"  [WARN] Could not auto-apply qBittorrent preferences: {exc}")

    if desired_categories:
        existing_cats = {}
        try:
            with qbit_open(f"{base_url}/api/v2/torrents/categories", timeout=10) as resp:
                raw_cats = resp.read().decode("utf-8", errors="ignore").strip()
                if raw_cats:
                    existing_cats = json.loads(raw_cats)
        except Exception:
            existing_cats = {}

        configured_summary = []
        for cat_name, cat_path in desired_categories:
            existing_entry = existing_cats.get(cat_name)
            if existing_entry and existing_entry.get("savePath") == cat_path:
                configured_summary.append(f"{cat_name}={cat_path}")
                continue
            endpoint = "editCategory" if cat_name in existing_cats else "createCategory"
            cat_body = urllib.parse.urlencode({"category": cat_name, "savePath": cat_path}).encode("utf-8")
            try:
                qbit_open(f"{base_url}/api/v2/torrents/{endpoint}", data=cat_body, method="POST", timeout=10)
                configured_summary.append(f"{cat_name}->{cat_path}")
            except Exception as exc:
                print(f"  [WARN] Could not configure qBittorrent category '{cat_name}': {exc}")
        if configured_summary:
            print(f"  [OK] qBittorrent categories ready: {', '.join(configured_summary)}")


def ensure_prowlarr_tag(prowlarr_url: str, prowlarr_key: str, label: str, dry_run: bool):
    if dry_run:
        return 1
    existing_tags = http_json("GET", f"{prowlarr_url}/api/v1/tag", prowlarr_key, dry_run=False) or []
    for t in existing_tags:
        if (t.get("label") or "").lower() == label.lower():
            return t.get("id")
    created = http_json("POST", f"{prowlarr_url}/api/v1/tag", prowlarr_key, {"label": label}, dry_run=False)
    return created.get("id") if isinstance(created, dict) else None


def update_env_api_keys(env_path: Path, keys: dict, dry_run: bool):
    if dry_run:
        print(f"  [DRY-RUN] Write discovered API keys to {env_path}")
        return
    content = env_path.read_text(encoding="utf-8")
    for k, v in keys.items():
        if not v:
            continue
        os.environ[k] = v
        lines = content.splitlines()
        replaced = False
        for i, line in enumerate(lines):
            if line.startswith(f"{k}="):
                lines[i] = f"{k}={v}"
                replaced = True
                break
        if not replaced:
            lines.append(f"{k}={v}")
        content = "\\n".join(lines) + "\\n"
    env_path.write_text(content, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description="ArrStack Studio Post-Install API Auto-Wirer")
    parser.add_argument("--dry-run", action="store_true", help="Simulate all API calls without modifying containers")
    parser.add_argument("--mock-url", default="", help="Base URL of a mock test server instead of localhost ports")
    args = parser.parse_args()

    root_dir = Path(__file__).resolve().parent
    env_path = root_dir / ".env"
    env = load_env(env_path)
    config_dir = Path(env.get("CONFIG_DIR", "./config")).expanduser()

    def service_url(port_env: str, default_port: int, prefix: str = "") -> str:
        if args.mock_url:
            return f"{args.mock_url.rstrip('/')}/{prefix}"
        return f"http://127.0.0.1:{env.get(port_env, default_port)}"

    qbit_url = service_url("QBIT_PORT", ${config.services.qbittorrent.port}, "qbittorrent")
    prowlarr_url = service_url("PROWLARR_PORT", ${config.services.prowlarr.port}, "prowlarr")

    wait_for_service(qbit_url, dry_run=args.dry_run)
    wait_for_service(f"{prowlarr_url}/ping", dry_run=args.dry_run)

    puid = int(env.get("PUID", "1000") or "1000")
    pgid = int(env.get("PGID", "1000") or "1000")
    configure_qbittorrent(
        qbit_url,
        env.get("QBIT_USER", "admin"),
        env.get("QBIT_PASS", ""),
        config_dir,
        args.dry_run,
        is_mock=bool(args.mock_url),
        puid=puid,
        pgid=pgid,
    )

    prowlarr_key = "DRY_RUN_PROWLARR_KEY" if args.dry_run else read_arr_api_key(config_dir, "prowlarr")
    discovered_keys = {"PROWLARR_API_KEY": prowlarr_key}

    # Wire FlareSolverr & Indexers into Prowlarr
    print("\\n[2/5] Configuring Prowlarr proxies & indexers...")
    flaresolverr_tag_id = None
    if ENABLED_APPS.get("flaresolverr"):
        try:
            flaresolverr_tag_id = ensure_prowlarr_tag(prowlarr_url, prowlarr_key, "flaresolverr", args.dry_run)
        except Exception:
            flaresolverr_tag_id = None

        existing_proxies = http_json("GET", f"{prowlarr_url}/api/v1/indexerProxy", prowlarr_key, dry_run=args.dry_run)
        if not args.dry_run and any(
            p.get("name") == "FlareSolverr" or p.get("implementation") == "FlareSolverr"
            for p in (existing_proxies or [])
        ):
            print("  [SKIP] FlareSolverr proxy already registered in Prowlarr")
        else:
            proxy_payload = {
                "name": "FlareSolverr",
                "implementation": "FlareSolverr",
                "configContract": "FlareSolverrSettings",
                "tags": [flaresolverr_tag_id] if flaresolverr_tag_id is not None else [],
                "fields": [{"name": "host", "value": "http://flaresolverr:8191/"}, {"name": "requestTimeout", "value": 60}],
            }
            try:
                http_json(
                    "POST",
                    f"{prowlarr_url}/api/v1/indexerProxy?forceSave=true",
                    prowlarr_key,
                    proxy_payload,
                    dry_run=args.dry_run,
                    timeout=45,
                )
                print("  [OK] Registered FlareSolverr proxy in Prowlarr")
            except Exception as exc:
                print(f"  [WARN] Could not register FlareSolverr proxy in Prowlarr: {exc}")

    existing_indexers = http_json("GET", f"{prowlarr_url}/api/v1/indexer", prowlarr_key, dry_run=args.dry_run)
    indexer_schemas = []
    if not args.dry_run:
        for _schema_try in range(3):
            indexer_schemas = http_json("GET", f"{prowlarr_url}/api/v1/indexer/schema", prowlarr_key, dry_run=False, timeout=35) or []
            if indexer_schemas:
                break
            time.sleep(3)

    def norm_key(val: str) -> str:
        return re.sub(r"[^a-z0-9]", "", (val or "").lower())

    INDEXER_ALIASES = {
        "torrentgalaxy": ["torrentgalaxy", "torrentgalaxyclone", "tgx"],
        "rutracker": ["rutracker", "rutrackerru", "rutrackerorg"],
        "solidtorrents": ["solidtorrents", "toros"],
        "bitsearch": ["bitsearch", "bitsearchto"],
        "audiobookbay": ["audiobookbay", "audiobookbaynl"],
        "thepiratebay": ["thepiratebay", "piratebay", "tpb"],
        "internetarchive": ["internetarchive", "archiveorg"],
        "academictorrents": ["academictorrents"],
        "publicdomaintorrents": ["publicdomaintorrents"],
    }

    def indexer_is_saved(idx_name: str, def_name: str = "") -> bool:
        try:
            current = http_json("GET", f"{prowlarr_url}/api/v1/indexer", prowlarr_key, dry_run=False, timeout=20) or []
        except Exception:
            return False
        want_name = (idx_name or "").lower()
        want_def = (def_name or "").lower()
        return any(
            (want_def and (item.get("definitionName") or "").lower() == want_def)
            or (want_name and (item.get("name") or "").lower() == want_name)
            for item in current
        )

    for idx in SELECTED_INDEXERS:
        if not args.dry_run and any(
            (item.get("definitionName") or "").lower() == idx["definitionName"].lower()
            or (item.get("name") or "").lower() == idx["name"].lower()
            for item in (existing_indexers or [])
        ):
            print(f"  [SKIP] Prowlarr indexer already exists: {idx['name']}")
            continue

        if args.dry_run:
            print(f"  [OK] Queueing Prowlarr indexer preset: {idx['name']} (Cloudflare={idx['requiresFlareSolverr']})")
            http_json(
                "POST",
                f"{prowlarr_url}/api/v1/indexer?forceSave=true",
                prowlarr_key,
                {"name": idx["name"], "definitionName": idx["definitionName"], "implementation": "Cardigann", "configContract": "CardigannSettings", "enable": True},
                dry_run=True,
            )
            continue

        candidates = set(INDEXER_ALIASES.get(idx["definitionName"].lower(), []))
        candidates.add(norm_key(idx["definitionName"]))
        candidates.add(norm_key(idx["name"]))

        schema_match = next(
            (
                s
                for s in indexer_schemas
                if norm_key(s.get("definitionName") or "") in candidates
                or norm_key(s.get("name") or "") in candidates
                or norm_key(s.get("implementationName") or "") in candidates
                or norm_key(s.get("implementation") or "") in candidates
            ),
            None,
        )
        if not schema_match:
            print(f"  [INFO] Indexer '{idx['name']}' ({idx['definitionName']}) is not available in this Prowlarr image's definitions; skipping.")
            continue

        payload = copy.deepcopy(schema_match)
        payload["name"] = idx["name"]
        payload["enable"] = True
        payload["appProfileId"] = payload.get("appProfileId") or 1
        payload["priority"] = payload.get("priority") or 25
        tags = list(payload.get("tags") or [])
        if idx.get("requiresFlareSolverr") and flaresolverr_tag_id is not None and flaresolverr_tag_id not in tags:
            tags.append(flaresolverr_tag_id)
        payload["tags"] = tags

        field_map = { (f.get("name") or "").lower(): f.get("value") for f in (payload.get("fields") or []) }
        if "username" in field_map and "password" in field_map and not str(field_map.get("username") or "").strip():
            print(f"  [INFO] Indexer '{idx['name']}' requires account login credentials; skipping auto-add (configure in Prowlarr WebUI -> Indexers).")
            continue

        added = False
        last_err = None
        for _attempt in range(2):
            try:
                http_json("POST", f"{prowlarr_url}/api/v1/indexer?forceSave=true", prowlarr_key, payload, dry_run=False, timeout=120)
                print(f"  [OK] Added Prowlarr indexer: {idx['name']} (Cloudflare={idx['requiresFlareSolverr']})")
                added = True
                break
            except Exception as exc:
                last_err = exc
                msg = str(exc)
                if "must not be empty" in msg and ("Username" in msg or "Password" in msg or "Cookie" in msg):
                    print(f"  [INFO] Indexer '{idx['name']}' requires account login/cookie credentials; skipping auto-add (configure in Prowlarr WebUI -> Indexers).")
                    added = True
                    break
                if "timed out" in msg.lower():
                    time.sleep(3)
                    if indexer_is_saved(idx["name"], idx["definitionName"]):
                        print(f"  [OK] Added Prowlarr indexer: {idx['name']} (saved after delayed test)")
                        added = True
                        break
                    continue
                break
        if not added and last_err is not None:
            print(f"  [WARN] Could not add indexer {idx['name']}: {last_err}")

    for feed in CUSTOM_TORZNAB:
        if not args.dry_run and any((item.get("name") or "").lower() == feed["name"].lower() for item in (existing_indexers or [])):
            print(f"  [SKIP] Custom Torznab feed already exists: {feed['name']}")
            continue
        print(f"  [OK] Adding custom Torznab feed: {feed['name']}")
        http_json(
            "POST",
            f"{prowlarr_url}/api/v1/indexer?forceSave=true",
            prowlarr_key,
            {
                "name": feed["name"],
                "implementation": "Torznab",
                "configContract": "TorznabSettings",
                "enable": True,
                "appProfileId": 1,
                "priority": 25,
                "tags": [],
                "fields": [
                    {"name": "baseUrl", "value": feed["url"]},
                    {"name": "apiKey", "value": feed["apiKey"]},
                ],
            },
            dry_run=args.dry_run,
            timeout=110,
        )

    print("\\n[3/5] Wiring Arr applications (root folders + qBittorrent + Prowlarr sync)...")
    arr_specs = [
        ("sonarr", "SONARR_PORT", ${config.services.sonarr.port}, 8989, "v3", "/data/media/tv", "tvCategory", "tv-sonarr", "Sonarr", "SONARR_API_KEY"),
        ("radarr", "RADARR_PORT", ${config.services.radarr.port}, 7878, "v3", "/data/media/movies", "movieCategory", "radarr", "Radarr", "RADARR_API_KEY"),
        ("lidarr", "LIDARR_PORT", ${config.services.lidarr.port}, 8686, "v1", "/data/media/music", "musicCategory", "lidarr", "Lidarr", "LIDARR_API_KEY"),
        ("books", "BOOKS_PORT", ${config.services.books.port}, BOOKS_INTERNAL_PORT, "v1", "/data/media/books", "bookCategory", "books", "Readarr", "BOOKS_API_KEY"),
    ]

    existing_apps = http_json("GET", f"{prowlarr_url}/api/v1/applications", prowlarr_key, dry_run=args.dry_run)
    app_schemas = (
        []
        if args.dry_run
        else (http_json("GET", f"{prowlarr_url}/api/v1/applications/schema", prowlarr_key, dry_run=False) or [])
    )

    wiring_warnings = []
    for app_id, port_env, def_port, internal_port, api_ver, root_path, cat_field, cat_val, prowlarr_impl, env_key_name in arr_specs:
        if not ENABLED_APPS.get(app_id):
            continue
        url = service_url(port_env, def_port, app_id)
        wait_for_service(f"{url}/ping", dry_run=args.dry_run)
        app_key = f"DRY_RUN_{app_id.upper()}_KEY" if args.dry_run else read_arr_api_key(config_dir, app_id)
        discovered_keys[env_key_name] = app_key
        print(f"  -> Wiring {app_id}...")
        try:
            ensure_root_folder(url, app_key, api_ver, root_path, args.dry_run, app_id=app_id)
            if SEPARATE_ANIME_FOLDERS and app_id == "sonarr":
                ensure_root_folder(url, app_key, api_ver, "/data/media/anime", args.dry_run, app_id=app_id)
        except Exception as exc:
            print(f"  [WARN] Root folder setup issue for {app_id}: {exc}")
            wiring_warnings.append(f"{app_id} root folder: {exc}")

        try:
            extra_qbit_fields = {"animeCategory": "anime"} if (app_id == "sonarr" and SEPARATE_ANIME_FOLDERS) else None
            ensure_qbit_client(url, app_key, api_ver, cat_field, cat_val, env.get("QBIT_USER", "admin"), env.get("QBIT_PASS", ""), args.dry_run, extra_qbit_fields, app_id=app_id)
        except Exception as exc:
            print(f"  [WARN] Could not wire qBittorrent in {app_id}: {exc}")
            wiring_warnings.append(f"{app_id} qBittorrent: {exc}")

        if not args.dry_run and any((a.get("name") or "").lower() == app_id.lower() for a in (existing_apps or [])):
            print(f"  [SKIP] Prowlarr -> {app_id} application link already exists")
            continue

        app_fields = {
            "prowlarrUrl": "http://prowlarr:9696",
            "baseUrl": f"http://{app_id}:{internal_port}",
            "apiKey": app_key,
        }
        app_payload = None
        if not args.dry_run:
            app_schema = next((s for s in app_schemas if s.get("implementation") == prowlarr_impl), None)
            if app_schema:
                app_payload = copy.deepcopy(app_schema)
                app_payload["name"] = app_id.capitalize()
                app_payload["syncLevel"] = "fullSync"
                app_payload["fields"] = set_field_values(app_payload.get("fields", []), app_fields)

        if app_payload is None:
            app_payload = {
                "name": app_id.capitalize(),
                "syncLevel": "fullSync",
                "implementation": prowlarr_impl,
                "configContract": f"{prowlarr_impl}Settings",
                "fields": [{"name": k, "value": v} for k, v in app_fields.items()],
            }

        try:
            http_json(
                "POST",
                f"{prowlarr_url}/api/v1/applications?forceSave=true",
                prowlarr_key,
                app_payload,
                dry_run=args.dry_run,
                timeout=35,
            )
            print(f"  [OK] Synced Prowlarr -> {app_id}")
        except Exception as exc:
            print(f"  [WARN] Could not sync Prowlarr -> {app_id}: {exc}")
            wiring_warnings.append(f"Prowlarr -> {app_id}: {exc}")

    print("\\n[4/5] Saving API keys to .env for Recyclarr & Homepage...")
    update_env_api_keys(env_path, discovered_keys, args.dry_run)

    print("\\n[5/5] Running Recyclarr TRaSH Guides sync...")
    if ENABLED_APPS.get("recyclarr") and (ENABLED_APPS.get("sonarr") or ENABLED_APPS.get("radarr")):
        if args.dry_run:
            print("  [DRY-RUN] docker compose up -d --force-recreate recyclarr && docker compose run --rm recyclarr sync")
        else:
            prefix = docker_cmd_prefix()
            subprocess.run(prefix + ["compose", "up", "-d", "--force-recreate", "recyclarr"], check=False)
            sync_proc = subprocess.run(prefix + ["compose", "run", "--rm", "recyclarr", "sync"], check=False)
            if sync_proc.returncode != 0:
                print(f"  [WARN] Recyclarr sync exited with status {sync_proc.returncode}; inspect recyclarr.yml or run: docker compose run --rm recyclarr sync")
                wiring_warnings.append(f"recyclarr sync exited with code {sync_proc.returncode}")
    else:
        print("  [SKIP] Recyclarr not active.")

    if wiring_warnings:
        print("\\n[DONE WITH WARNINGS] ArrStack Studio auto-wiring finished with warnings:")
        for w in wiring_warnings:
            print(f"  - {w}")
    else:
        print("\\n[DONE] ArrStack Studio auto-wiring finished cleanly.")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        sys.exit(1)
`;
}

export function generateHealthScript(config: StackConfig): string {
  const slug = sanitizeSlug(config.stackName);
  const containers: Array<{ name: string; label: string; port: number }> = [
    { name: 'gluetun', label: 'Gluetun VPN', port: config.services.gluetun.port },
    { name: 'qbittorrent', label: 'qBittorrent', port: config.services.qbittorrent.port },
    { name: 'prowlarr', label: 'Prowlarr', port: config.services.prowlarr.port },
    { name: 'jellyfin', label: 'Jellyfin', port: config.services.jellyfin.port },
  ];

  if (config.services.sonarr.enabled) {
    containers.push({ name: 'sonarr', label: 'Sonarr', port: config.services.sonarr.port });
  }
  if (config.services.radarr.enabled) {
    containers.push({ name: 'radarr', label: 'Radarr', port: config.services.radarr.port });
  }
  if (config.services.lidarr.enabled) {
    containers.push({ name: 'lidarr', label: 'Lidarr', port: config.services.lidarr.port });
  }
  if (config.services.books.enabled) {
    containers.push({
      name: 'books',
      label: BOOKS_ENGINE_OPTIONS[config.booksEngine].label.split(' (')[0],
      port: config.services.books.port,
    });
  }
  if (config.services.bazarr.enabled) {
    containers.push({ name: 'bazarr', label: 'Bazarr', port: config.services.bazarr.port });
  }
  if (config.services.seerr.enabled) {
    containers.push({ name: 'seerr', label: 'Seerr', port: config.services.seerr.port });
  }
  if (config.services.flaresolverr.enabled) {
    containers.push({
      name: 'flaresolverr',
      label: 'FlareSolverr',
      port: config.services.flaresolverr.port,
    });
  }
  if (
    config.services.recyclarr.enabled &&
    (config.services.sonarr.enabled || config.services.radarr.enabled)
  ) {
    containers.push({ name: 'recyclarr', label: 'Recyclarr', port: 0 });
  }
  if (config.services.homepage.enabled && config.dashboardMode !== 'existing-dashboard') {
    const dashContainer = config.dashboardEngine || 'homepage';
    containers.push({
      name: dashContainer,
      label: DASHBOARD_ENGINE_OPTIONS[dashContainer].shortName,
      port: config.services.homepage.port,
    });
  }
  if (config.services.portainer.enabled) {
    const portainerContainer = config.portainerMode === 'agent' ? 'portainer_agent' : 'portainer';
    containers.push({
      name: portainerContainer,
      label: PORTAINER_MODE_OPTIONS[config.portainerMode].shortName,
      port: config.services.portainer.port,
    });
  }
  if (config.services.updater.enabled && config.updatePolicy !== 'manual') {
    containers.push({
      name: config.updatePolicy === 'watchtower-fork' ? 'watchtower' : 'wud',
      label: config.updatePolicy === 'watchtower-fork' ? 'Watchtower' : 'WUD',
      port: config.updatePolicy === 'wud' ? config.services.updater.port : 0,
    });
  }
  if (config.remoteAccess.mode === 'caddy-https') {
    containers.push({ name: 'caddy', label: 'Caddy Proxy', port: config.remoteAccess.caddyHttpsPort });
  } else if (config.remoteAccess.mode === 'tailscale') {
    containers.push({ name: 'tailscale', label: 'Tailscale', port: 0 });
  } else if (config.remoteAccess.mode === 'cloudflare-tunnel') {
    containers.push({ name: 'cloudflared', label: 'Cloudflare Tunnel', port: 0 });
  }

  const containerNamesList = containers.map((c) => `"${c.name}"`).join(' ');

  return `#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# ArrStack Studio — Stack Health Monitor & Webhook Watchdog
# Usage:
#   ./health.sh               Check container health, VPN tunnel & exit status
#   ./health.sh --json        Emit structured JSON summary for dashboards/scripts
#   ./health.sh --cron        Quiet mode for cron; sends alerts only on failures
#   ./health.sh --test-alert  Send a test notification to configured Discord/ntfy
# ==============================================================================

OUTPUT_JSON=false
CRON_MODE=false
TEST_ALERT=false

for arg in "$@"; do
  case "$arg" in
    --json) OUTPUT_JSON=true ;;
    --cron|--quiet) CRON_MODE=true ;;
    --test-alert) TEST_ALERT=true ;;
    *) echo "Unknown flag: $arg"; exit 1 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

${BASH_SAFE_PATH_SETUP}
${BASH_SAFE_ENV_LOADER}

if [[ -f .env ]]; then
  load_env_file .env
fi

send_alert() {
  local title="$1"
  local body="$2"
  local provider="\${HEALTH_WEBHOOK_PROVIDER:-none}"
  local url="\${HEALTH_WEBHOOK_URL:-}"

  if [[ "$provider" == "none" || -z "$url" ]]; then
    if [[ "$TEST_ALERT" == "true" ]]; then
      echo "[WARN] HEALTH_WEBHOOK_PROVIDER or HEALTH_WEBHOOK_URL is not set in .env"
      exit 1
    fi
    return 0
  fi

  local safe_title safe_body
  safe_title="$(printf '%s' "$title" | tr '\\n' ' ' | sed 's/"/\\\\"/g')"
  safe_body="$(printf '%s' "$body" | tr '\\n' ' ' | sed 's/"/\\\\"/g')"

  if [[ "$provider" == "discord" ]]; then
    local payload
    payload="{\\"username\\":\\"ArrStack Health Monitor\\",\\"content\\":\\"**\${safe_title}** — \${safe_body}\\"}"
    if command -v curl >/dev/null 2>&1; then
      curl -fsSL -X POST -H "Content-Type: application/json" -d "$payload" "$url" >/dev/null
    else
      wget -qO- --header="Content-Type: application/json" --post-data="$payload" "$url" >/dev/null
    fi
  elif [[ "$provider" == "ntfy" ]]; then
    if command -v curl >/dev/null 2>&1; then
      curl -fsSL -H "Title: \${title}" -H "Priority: high" -d "$body" "$url" >/dev/null
    else
      wget -qO- --header="Title: \${title}" --post-data="$body" "$url" >/dev/null
    fi
  fi
}

if [[ "$TEST_ALERT" == "true" ]]; then
  send_alert "ArrStack Studio Test Alert (${slug})" "Health monitor webhook test succeeded on $(hostname)."
  echo "[OK] Sent test alert via \${HEALTH_WEBHOOK_PROVIDER:-none}."
  exit 0
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "[ERROR] Docker CLI is not available on this host."
  exit 1
fi

DOCKER_CMD=(docker)
if ! docker info >/dev/null 2>&1; then
  if [[ "$(id -u)" -ne 0 ]] && command -v sudo >/dev/null 2>&1; then
    if [[ "$CRON_MODE" == "true" || "$OUTPUT_JSON" == "true" ]]; then
      if sudo -n docker info >/dev/null 2>&1; then
        DOCKER_CMD=(sudo -n docker)
      else
        echo "[ERROR] Cannot access /var/run/docker.sock without sudo privileges. Run ./health.sh interactively or add user to docker group." >&2
        exit 1
      fi
    else
      DOCKER_CMD=(sudo docker)
    fi
  else
    echo "[ERROR] Cannot connect to Docker daemon at /var/run/docker.sock." >&2
    exit 1
  fi
fi

CONTAINERS=(${containerNamesList})
UNHEALTHY_LIST=()
DOWN_LIST=()
JSON_ROWS=()

for cname in "\${CONTAINERS[@]}"; do
  STATE="$("\${DOCKER_CMD[@]}" inspect --format='{{.State.Status}}' "$cname" 2>/dev/null || echo "missing")"
  HEALTH="$("\${DOCKER_CMD[@]}" inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$cname" 2>/dev/null || echo "unknown")"
  RESTARTS="$("\${DOCKER_CMD[@]}" inspect --format='{{.RestartCount}}' "$cname" 2>/dev/null || echo "0")"

  if [[ "$STATE" != "running" ]]; then
    DOWN_LIST+=("$cname ($STATE)")
  elif [[ "$HEALTH" == "unhealthy" ]]; then
    UNHEALTHY_LIST+=("$cname ($HEALTH, restarts=$RESTARTS)")
  fi

  if [[ "$OUTPUT_JSON" == "true" ]]; then
    JSON_ROWS+=("{\\"container\\":\\"$cname\\",\\"state\\":\\"$STATE\\",\\"health\\":\\"$HEALTH\\",\\"restarts\\":$RESTARTS}")
  elif [[ "$CRON_MODE" != "true" ]]; then
    printf "%-18s | state=%-10s | health=%-10s | restarts=%s\\n" "$cname" "$STATE" "$HEALTH" "$RESTARTS"
  fi
done

VPN_ISSUE=""
HOST_IP=""
VPN_IP=""

if command -v curl >/dev/null 2>&1; then
  HOST_IP="$(curl -fsSL --max-time 4 https://ipinfo.io/ip 2>/dev/null || true)"
fi
VPN_IP="$("\${DOCKER_CMD[@]}" exec gluetun wget -qO- -T 4 "http://127.0.0.1:8000/v1/publicip/ip" 2>/dev/null || true)"
QBIT_IP="$("\${DOCKER_CMD[@]}" exec qbittorrent wget -qO- -T 4 https://ipinfo.io/ip 2>/dev/null || "\${DOCKER_CMD[@]}" exec qbittorrent curl -fsSL --max-time 4 https://ipinfo.io/ip 2>/dev/null || true)"

if [[ -z "$VPN_IP" ]]; then
  VPN_ISSUE="Gluetun tunnel public IP unreachable"
elif [[ -n "$HOST_IP" && -n "$QBIT_IP" && "$HOST_IP" == "$QBIT_IP" ]]; then
  VPN_ISSUE="qBittorrent egress IP matches host IP ($HOST_IP)"
fi

if [[ "$OUTPUT_JSON" == "true" ]]; then
  ROWS_JOINED="$(IFS=,; echo "\${JSON_ROWS[*]}")"
  printf '{"stack":"${slug}","downCount":%d,"unhealthyCount":%d,"vpnIssue":"%s","containers":[%s]}\\n' \\
    "\${#DOWN_LIST[@]}" "\${#UNHEALTHY_LIST[@]}" "$VPN_ISSUE" "$ROWS_JOINED"
  exit 0
fi

if [[ "$CRON_MODE" != "true" ]]; then
  echo ""
  echo "VPN Check : Gluetun=\${VPN_IP:-unavailable} | qBittorrent=\${QBIT_IP:-unavailable}"
  [[ -n "$VPN_ISSUE" ]] && echo "[WARN] $VPN_ISSUE"
fi

ALERT_PARTS=()
if [[ "\${HEALTH_NOTIFY_UNHEALTHY:-true}" == "true" ]]; then
  [[ \${#DOWN_LIST[@]} -gt 0 ]] && ALERT_PARTS+=("Down: \${DOWN_LIST[*]}")
  [[ \${#UNHEALTHY_LIST[@]} -gt 0 ]] && ALERT_PARTS+=("Unhealthy: \${UNHEALTHY_LIST[*]}")
fi
if [[ "\${HEALTH_NOTIFY_VPN_LEAK:-true}" == "true" && -n "$VPN_ISSUE" ]]; then
  ALERT_PARTS+=("VPN: $VPN_ISSUE")
fi

if [[ \${#ALERT_PARTS[@]} -gt 0 ]]; then
  SUMMARY="$(IFS='; '; echo "\${ALERT_PARTS[*]}")"
  send_alert "ArrStack Alert (${slug})" "$SUMMARY" || true
  if [[ "$CRON_MODE" != "true" ]]; then
    echo "[FAIL] $SUMMARY"
  fi
  exit 1
fi

if [[ "$CRON_MODE" != "true" ]]; then
  echo "[OK] All monitored containers and VPN tunnel checks passed."
fi
`;
}

export function generateReadme(config: StackConfig): string {
  const activeServices = SERVICE_CATALOG.filter((s) => {
    if (!config.services[s.id]?.enabled) return false;
    if (s.id === 'updater' && config.updatePolicy === 'manual') return false;
    return true;
  });

  const urlTable = activeServices
    .filter(
      (s) =>
        s.id !== 'recyclarr' &&
        (s.id !== 'homepage' || config.dashboardMode !== 'existing-dashboard') &&
        (s.id !== 'updater' || config.updatePolicy === 'wud'),
    )
    .map((s) => {
      const port = config.services[s.id].port;
      const label =
        s.id === 'books'
          ? BOOKS_ENGINE_OPTIONS[config.booksEngine].label
          : s.id === 'homepage'
            ? DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].shortName
            : s.id === 'portainer'
              ? PORTAINER_MODE_OPTIONS[config.portainerMode].shortName
              : s.name;
      const proto = s.id === 'portainer' && config.portainerMode === 'server' ? 'https' : 'http';
      return `| ${label} | ${proto}://localhost:${port} | ${s.role} |`;
    })
    .join('\n');

  return `# ${sanitizeSlug(config.stackName)} — ArrStack Deployment Guide

## 1. Test Safely First (Recommended)
Before modifying your host or launching containers, validate syntax and preview every folder/permission action:
\`\`\`bash
chmod +x install.sh uninstall.sh backup.sh health.sh auto-wire.py
./install.sh --verify
./install.sh --dry-run
./install.sh --test-vpn
\`\`\`

## 2. Launch the Complete Stack
\`\`\`bash
./install.sh
\`\`\`

## 3. Service URLs
| Service | URL | Purpose |
| --- | --- | --- |
${urlTable}

## 4. Health Monitor, VPN Kill-Switch & Backups
Run an immediate health sweep (or add \`./health.sh --cron\` to crontab for Discord/ntfy alerts):
\`\`\`bash
./health.sh
./health.sh --json
\`\`\`
Confirm qBittorrent is exiting through your VPN tunnel (should show your VPN IP, never your home IP):
\`\`\`bash
docker exec qbittorrent wget -qO- https://ipinfo.io/ip
\`\`\`
Create a timestamped backup of all container databases and compose files anytime:
\`\`\`bash
./backup.sh
\`\`\`

## 5. Selective Uninstall & Rollback
Preview or interactively tear down containers, stack images, configs, Proxmox LXC/ZFS datasets, or bundle files (media directories strictly default to **No** and require typed \`DELETE\` confirmation):
\`\`\`bash
./uninstall.sh --dry-run
./uninstall.sh
\`\`\`
${
  config.services.portainer.enabled
    ? `
## Portainer (${PORTAINER_MODE_OPTIONS[config.portainerMode].shortName})
${
  config.portainerMode === 'agent'
    ? `Add this host inside your existing Portainer Server via **Environments -> Add environment -> Docker Standalone -> Agent** using \`<server-ip>:${config.services.portainer.port}\`${config.portainerAgentSecret.trim() ? ' (matching `PORTAINER_AGENT_SECRET` in `.env`)' : ''}.`
    : `Open Portainer CE at \`https://localhost:${config.services.portainer.port}\` within 5 minutes of launch to create your initial administrator password.`
}
`
    : ''
}

## 6. Final 2-Minute UI Steps (Jellyfin & Seerr)
1. Open **Jellyfin** (\`http://localhost:${config.services.jellyfin.port}\`), create your admin account, and add libraries pointing to \`/data/media/movies\`, \`/data/media/tv\`${config.host.separateAnimeFolders ? ', and `/data/media/anime`' : ''}.
${
  config.services.seerr.enabled
    ? `2. Open **Seerr** (\`http://localhost:${config.services.seerr.port}\`), sign in with your Jellyfin account, and connect Sonarr (\`http://sonarr:8989\`) and Radarr (\`http://radarr:7878\`) using the API keys saved inside \`.env\`.`
    : `2. Start requesting or adding series/movies inside Sonarr & Radarr.`
}
${
  config.remoteAccess.mode !== 'lan-only'
    ? `
## 7. Remote Access (${config.remoteAccess.mode})
${
  config.remoteAccess.mode === 'caddy-https'
    ? `Caddy reverse proxy is configured in \`Caddyfile\` for \`${config.remoteAccess.domain}\` (HTTP \`${config.remoteAccess.caddyHttpPort}\` / HTTPS \`${config.remoteAccess.caddyHttpsPort}\`). Point DNS or local hosts entries to your server IP.`
    : config.remoteAccess.mode === 'tailscale'
      ? `Tailscale sidecar (\`${sanitizeSlug(config.remoteAccess.tailscaleHostname || 'media-stack', 'media-stack')}\`) joins your tailnet cleanly. Paste a \`TAILSCALE_AUTHKEY\` into \`.env\` before running \`./install.sh\`, or authenticate via \`docker logs tailscale\`.`
      : `Cloudflare Tunnel (\`cloudflared\`) requires \`CLOUDFLARE_TUNNEL_TOKEN\` inside \`.env\`. Create the tunnel in Cloudflare Zero Trust and point public hostnames to \`http://jellyfin:8096\` or \`http://seerr:5055\`.`
}
`
    : ''
}${
  config.host.os === 'proxmox-lxc'
    ? `
## Proxmox LXC + ZFS Automated Provisioning
When you run \`./install.sh\` (or \`./install.sh --test-vpn\`) directly on your **Proxmox VE host**, the script automatically creates ZFS dataset \`${deriveZfsDataset(config).dataset}\`${deriveZfsDataset(config).mediaDataset !== deriveZfsDataset(config).dataset ? ` and dedicated media ZFS dataset \`${deriveZfsDataset(config).mediaDataset}\`` : ''} (\`compression=lz4\`, \`atime=off\`, \`recordsize=1M\`), provisions LXC \`${config.host.proxmoxLxcId || '105'}\` (\`${config.host.proxmoxLxcCores} vCPU\`, \`${config.host.proxmoxLxcMemoryMb} MB RAM\`, \`${config.host.proxmoxLxcSwapMb} MB Swap\`, \`${config.host.proxmoxLxcStorage || 'local-lvm'}:${config.host.proxmoxLxcDiskGb}G\`, \`onboot=${config.host.proxmoxLxcStartOnBoot ? 1 : 0}\`), enables \`/dev/net/tun\` for Gluetun, mounts your ZFS host paths (\`${config.host.proxmoxZfsHostPath || '/tank/data'}\` at \`/mnt/data\` via \`-mp0\`${deriveZfsDataset(config).mediaDataset !== deriveZfsDataset(config).dataset ? ` and \`${(config.host.proxmoxZfsHostPath || '/tank/data').replace(/\/+$/, '')}/media\` at \`/mnt/data/media\` via \`-mp1\`` : ''}), installs Docker, and launches either the Gluetun VPN test or the full stack.

Manual equivalent if configuring an existing LXC:
\`\`\`bash
zfs create -p -o compression=lz4 -o atime=off -o recordsize=1M ${deriveZfsDataset(config).dataset}
${deriveZfsDataset(config).mediaDataset !== deriveZfsDataset(config).dataset ? `zfs create -p -o compression=lz4 -o atime=off -o recordsize=1M ${deriveZfsDataset(config).mediaDataset}\n` : ''}pct set ${config.host.proxmoxLxcId || '105'} -mp0 ${config.host.proxmoxZfsHostPath || '/tank/data'},mp=/mnt/data${deriveZfsDataset(config).mediaDataset !== deriveZfsDataset(config).dataset ? `\npct set ${config.host.proxmoxLxcId || '105'} -mp1 ${(config.host.proxmoxZfsHostPath || '/tank/data').replace(/\/+$/, '')}/media,mp=/mnt/data/media` : ''}
\`\`\`
`
    : config.host.os === 'zfs-linux' || config.host.os === 'truenas-scale'
      ? `
## ZFS Automated Dataset Provisioning
When pool \`${deriveZfsDataset(config).pool}\` is available on the host, \`./install.sh\` automatically provisions \`${deriveZfsDataset(config).dataset}\`${deriveZfsDataset(config).mediaDataset !== deriveZfsDataset(config).dataset ? ` and \`${deriveZfsDataset(config).mediaDataset}\`` : ''} via \`zfs create -p -o compression=lz4 -o atime=off -o recordsize=1M\`.
`
      : ''
}
## 7. Permissions & Checking Your User ID (\`id\`)
- **Configured Ownership**: \`PUID=${config.host.puid}\`, \`PGID=${config.host.pgid}\`, \`UMASK=${config.host.umask}\`.
- **On Standard Linux / ZFS Hosts**: Run \`id\` as your normal non-root terminal user (\`id -u\` and \`id -g\`, typically \`1000:1000\`). Avoid running \`id\` inside a root shell (\`sudo su\`), which returns \`0:0\`.
- **On Proxmox VE (\`proxmox-lxc\`)**: Running \`id\` on the Proxmox VE node shell returns \`uid=0(root) gid=0(root)\` because you are logged in as PVE \`root\`. **Keep \`PUID=1000\` / \`PGID=1000\`**—\`./install.sh\` creates an **unprivileged** Debian 12 LXC where container ID \`1000:1000\` maps safely to unprivileged host sub-IDs (\`101000:101000\`) on your ZFS \`-mp0\` bind mount without creating root-owned files.

## 8. How qBittorrent Download Sorting & Categories Work
qBittorrent does **not** guess whether a torrent is a movie, TV series, anime, or album on its own. Instead:
- **Arr-Managed Downloads**: Sonarr, Radarr, Lidarr, and ${BOOKS_ENGINE_OPTIONS[config.booksEngine].label.split(' ')[0]} automatically attach a category when sending torrents to qBittorrent, and \`auto-wire.py\` enables **Automatic Torrent Management (\`auto_tmm_enabled\`)** with pre-created category folders so downloads save straight into the matching subfolder:
${
  [
    ...(config.services.sonarr.enabled
      ? [`  - \`tv-sonarr\` -> \`/data/torrents/tv\` (Sonarr TV Series -> \`/data/media/tv\`)`]
      : []),
    ...(config.services.sonarr.enabled && config.host.separateAnimeFolders
      ? [`  - \`anime\` -> \`/data/torrents/anime\` (Sonarr Anime Series -> \`/data/media/anime\`)`]
      : []),
    ...(config.services.radarr.enabled
      ? [`  - \`radarr\` -> \`/data/torrents/movies\` (Radarr Movies, including anime films -> \`/data/media/movies\`)`]
      : []),
    ...(config.services.lidarr.enabled
      ? [`  - \`lidarr\` -> \`/data/torrents/music\` (Lidarr Music -> \`/data/media/music\`)`]
      : []),
    ...(config.services.books.enabled
      ? [`  - \`books\` -> \`/data/torrents/books\` (Books -> \`/data/media/books\`)`]
      : []),
  ].join('\n') || '  - Default staging path: `/data/torrents`'
}
- **Manual Torrents**: If you add a \`.torrent\` or magnet link directly inside the qBittorrent WebUI, select a category in the Add Torrent dialog (or right-click -> **Category** afterward) so Automatic Torrent Management moves/saves it into the matching \`/data/torrents/*\` subfolder instead of leaving it uncategorized.

## Lawful Use & Disclaimer
This bundle is intended strictly for legal media automation, Linux/FOSS ISOs, public-domain works, and personal archives. Scripts are provided "AS IS" without warranty.
`;
}

export function generateExistingDashboardGuide(config: StackConfig): string {
  const dashName = DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].shortName;
  const networkName = config.existingDashboardNetwork.trim();
  const host = resolveEndpointHost(config);
  const rows: string[] = [
    ...(config.services.jellyfin.enabled
      ? [`| Jellyfin | http://${host}:${config.services.jellyfin.port} | \`http://jellyfin:8096\` |`]
      : []),
    ...(config.services.seerr.enabled
      ? [`| Seerr | http://${host}:${config.services.seerr.port} | \`http://seerr:5055\` |`]
      : []),
    ...(config.services.prowlarr.enabled
      ? [`| Prowlarr | http://${host}:${config.services.prowlarr.port} | \`http://prowlarr:9696\` |`]
      : []),
    ...(config.services.sonarr.enabled
      ? [`| Sonarr | http://${host}:${config.services.sonarr.port} | \`http://sonarr:8989\` |`]
      : []),
    ...(config.services.radarr.enabled
      ? [`| Radarr | http://${host}:${config.services.radarr.port} | \`http://radarr:7878\` |`]
      : []),
    ...(config.services.lidarr.enabled
      ? [`| Lidarr | http://${host}:${config.services.lidarr.port} | \`http://lidarr:8686\` |`]
      : []),
    ...(config.services.books.enabled
      ? [
          `| ${BOOKS_ENGINE_OPTIONS[config.booksEngine].label.split(' ')[0]} | http://${host}:${config.services.books.port} | \`http://books:${config.booksEngine === 'chaptarr' ? 8789 : 8787}\` |`,
        ]
      : []),
    ...(config.services.bazarr.enabled
      ? [`| Bazarr | http://${host}:${config.services.bazarr.port} | \`http://bazarr:6767\` |`]
      : []),
    ...(config.services.qbittorrent.enabled
      ? [`| qBittorrent | http://${host}:${config.services.qbittorrent.port} | \`http://gluetun:${config.services.qbittorrent.port}\` |`]
      : []),
    ...(config.services.gluetun.enabled
      ? [`| Gluetun Control | http://${host}:${config.services.gluetun.port}/v1/publicip/ip | \`http://gluetun:8000/v1/publicip/ip\` |`]
      : []),
  ];

  const isDashOnly = config.stackMode === 'dashboard-only';

  return `# Integrating ${isDashOnly ? 'Your Existing ArrStack' : 'ArrStack'} Into Your Existing ${dashName} Dashboard

${
  isDashOnly
    ? `ArrStack Studio generated **dashboard integration files only** for **${dashName}** using server host \`${host}\`, without altering or redeploying your existing media containers.`
    : `ArrStack Studio skipped deploying a duplicate dashboard container so you can plug these services cleanly into your existing **${dashName}** setup.`
}

## 1. Docker Networking
${
  networkName
    ? `Attach your dashboard and Arr containers to the shared external Docker network **\`${sanitizeSlug(networkName, networkName)}\`** (see \`dashboard-snippets/docker-compose.snippet.yml\`), allowing ${dashName} to reach services by container hostname (e.g. \`http://sonarr:8989\`) or host LAN URL (\`http://${host}:8989\`).`
    : `No external Docker network was specified, so add widgets/links using your server LAN IP + host port (\`http://${host}:8989\`). To use internal container hostnames instead, enter your existing stack's Docker network name in Step 01.`
}

## 2. Service Endpoints & API Keys
${
  isDashOnly
    ? `Collect your API keys from each running app under **Settings -> General -> Security -> API Key** (or from your existing \`.env\`):`
    : `After running \`./install.sh\`, your generated Arr API keys are automatically written into \`.env\` (\`SONARR_API_KEY\`, \`RADARR_API_KEY\`, \`PROWLARR_API_KEY\`, \`LIDARR_API_KEY\`, \`BOOKS_API_KEY\`, \`BAZARR_API_KEY\`).`
}

| Service | Host URL (LAN / Port) | Internal Docker URL |
| --- | --- | --- |
${rows.join('\n') || '| (Enable services in Step 01) | - | - |'}

## 3. Importing Snippets Into ${dashName}
${
  config.dashboardEngine === 'homepage'
    ? `- Merge \`dashboard-snippets/homepage-services.yaml\` into your existing Homepage \`services.yaml\`.\n- Merge \`dashboard-snippets/homepage-widgets.yaml\` and \`dashboard-snippets/homepage-settings.yaml\` if desired.\n- Ensure \`HOMEPAGE_ALLOWED_HOSTS=*\` (or your LAN IP/domain) is set in Homepage's environment.`
    : config.dashboardEngine === 'dashy'
      ? `- Copy the sections inside \`dashboard-snippets/dashy-conf.yml\` directly under \`sections:\` in your existing Dashy \`conf.yml\`.`
      : config.dashboardEngine === 'homarr'
        ? `- In your existing Homarr instance, add each app from the table above (using the Internal Docker URL if on the same network, or \`http://${host}:<port>\`) and paste each app's API key into Homarr's app integration tab.`
        : `- In your existing Heimdall instance, add each service from the table above using Enhanced App tiles where supported and paste each app's API key.`
}
`;
}

function generateDashboardOnlyEnv(config: StackConfig): string {
  const dashEngine = config.dashboardEngine || 'homepage';
  const lines = [
    `# ArrStack Studio — Standalone ${DASHBOARD_ENGINE_OPTIONS[dashEngine].shortName} Dashboard Environment`,
    `PUID=${config.host.puid}`,
    `PGID=${config.host.pgid}`,
    `UMASK=${escapeEnv(config.host.umask)}`,
    `TZ=${escapeEnv(config.host.timezone)}`,
    `CONFIG_DIR=${escapeEnv(config.host.configDir)}`,
    `DASHBOARD_PORT=${config.services.homepage.port}`,
    `STACK_NETWORK=${escapeEnv(sanitizeSlug(config.host.networkName, 'arrstack_net'))}`,
  ];
  if (dashEngine === 'homarr') {
    lines.push(`HOMARR_ENCRYPTION_KEY=`);
  }
  return lines.join('\n') + '\n';
}

function generateDashboardOnlyInstallScript(config: StackConfig): string {
  const dashEngine = config.dashboardEngine || 'homepage';
  const needsHomarrKey = dashEngine === 'homarr';
  return `#!/usr/bin/env bash
set -euo pipefail
export LANG="\${LANG:-C.UTF-8}"
export LC_ALL="\${LC_ALL:-C.UTF-8}"

DRY_RUN=false
VERIFY_ONLY=false
ACTION="up"
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    --verify) VERIFY_ONLY=true ;;
    --down) ACTION="down" ;;
    --update) ACTION="update" ;;
    *) echo "Unknown flag: $arg"; exit 1 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

${BASH_SAFE_ENV_LOADER}
load_env_file .env

if [[ "$ACTION" == "down" ]]; then
  docker compose down
  exit 0
fi

if [[ "$ACTION" == "update" ]]; then
  docker compose pull && docker compose up -d --remove-orphans
  exit 0
fi

${
  needsHomarrKey
    ? `if [[ -z "\${HOMARR_ENCRYPTION_KEY:-}" ]]; then
  GENERATED_KEY="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \\n')"
  export HOMARR_ENCRYPTION_KEY="$GENERATED_KEY"
  if [[ "$DRY_RUN" != "true" && "$VERIFY_ONLY" != "true" ]]; then
    sed -i.bak "s/^HOMARR_ENCRYPTION_KEY=.*/HOMARR_ENCRYPTION_KEY=$GENERATED_KEY/" .env && rm -f .env.bak
  fi
fi`
    : ''
}

docker compose config -q
echo "[OK] Dashboard Compose configuration verified."
if [[ "$VERIFY_ONLY" == "true" ]]; then
  exit 0
fi
if [[ "$DRY_RUN" == "true" ]]; then
  echo "[DRY-RUN] mkdir -p $CONFIG_DIR/${dashEngine}"
  echo "[DRY-RUN] docker compose up -d"
  exit 0
fi
mkdir -p "$CONFIG_DIR/${dashEngine}"
chown -R "$PUID:$PGID" "$CONFIG_DIR/${dashEngine}" 2>/dev/null || true
docker compose up -d
echo "[OK] ${DASHBOARD_ENGINE_OPTIONS[dashEngine].shortName} started on port \${DASHBOARD_PORT}."
`;
}

function generateDashboardOnlyReadme(config: StackConfig): string {
  const dashName = DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].shortName;
  const host = resolveEndpointHost(config);
  if (config.dashboardMode === 'existing-dashboard') {
    return generateExistingDashboardGuide(config);
  }
  return `# ${sanitizeSlug(config.stackName)} — Standalone ${dashName} Dashboard Setup

ArrStack Studio generated a standalone **${dashName}** deployment wired to your existing ArrStack services at \`${host}\`.

## 1. Launch ${dashName}
\`\`\`bash
chmod +x install.sh
./install.sh --verify
./install.sh
\`\`\`

Open your dashboard at **\`http://${host === 'localhost' ? 'localhost' : host}:${config.services.homepage.port}\`**.

## 2. Generated Config Files
${
  config.dashboardEngine === 'homepage'
    ? `- \`homepage/services.yaml\`, \`homepage/settings.yaml\`, \`homepage/widgets.yaml\` — pre-filled with your existing service ports at \`${host}\`.`
    : config.dashboardEngine === 'dashy'
      ? `- \`dashy/conf.yml\` — pre-wired Dashy config listing every selected service at \`${host}\`.`
      : `- \`docker-compose.yml\` & \`.env\` — ready to launch ${dashName}; add your services pointing at \`http://${host}:<port>\` inside the web UI.`
}
${
  config.existingDashboardNetwork.trim()
    ? `\n## 3. Shared Docker Network\n\`docker-compose.yml\` joins external network \`${sanitizeSlug(config.existingDashboardNetwork.trim(), config.existingDashboardNetwork.trim())}\` so ${dashName} can also query internal container hostnames.`
    : ''
}
`;
}

export function generateBundleFiles(config: StackConfig): BundleFiles {
  if (config.stackMode === 'dashboard-only') {
    const hp = generateHomepageConfig(config);
    if (config.dashboardMode === 'existing-dashboard') {
      const files: BundleFiles = {
        'dashboard-snippets/existing-dashboard-guide.md': generateExistingDashboardGuide(config),
        'dashboard-snippets/docker-compose.snippet.yml': generateDashboardComposeSnippet(config),
        'README-FIRST.md': generateDashboardOnlyReadme(config),
      };
      if (config.dashboardEngine === 'homepage') {
        files['dashboard-snippets/homepage-services.yaml'] = hp.services;
        files['dashboard-snippets/homepage-widgets.yaml'] = hp.widgets;
        files['dashboard-snippets/homepage-settings.yaml'] = hp.settings;
      } else if (config.dashboardEngine === 'dashy') {
        files['dashboard-snippets/dashy-conf.yml'] = generateDashyConfYml(config);
      } else {
        // Provide both YAML references as optional convenience alongside the guide
        files['dashboard-snippets/homepage-services.yaml'] = hp.services;
        files['dashboard-snippets/dashy-conf.yml'] = generateDashyConfYml(config);
      }
      return files;
    }

    const files: BundleFiles = {
      'docker-compose.yml': generateDockerCompose(config),
      '.env': generateDashboardOnlyEnv(config),
      'install.sh': generateDashboardOnlyInstallScript(config),
      'README-FIRST.md': generateDashboardOnlyReadme(config),
    };
    if (config.dashboardEngine === 'homepage') {
      files['homepage/services.yaml'] = hp.services;
      files['homepage/settings.yaml'] = hp.settings;
      files['homepage/widgets.yaml'] = hp.widgets;
    } else if (config.dashboardEngine === 'dashy') {
      files['dashy/conf.yml'] = generateDashyConfYml(config);
    }
    return files;
  }

  const files: BundleFiles = {
    'docker-compose.yml': generateDockerCompose(config),
    '.env': generateEnvFile(config),
    'install.sh': generateInstallScript(config),
    'uninstall.sh': generateUninstallScript(config),
    'backup.sh': generateBackupScript(config),
    'health.sh': generateHealthScript(config),
    'auto-wire.py': generateAutoWireScript(config),
    'README-FIRST.md': generateReadme(config),
  };

  if (config.remoteAccess.mode === 'caddy-https') {
    files['Caddyfile'] = generateCaddyfile(config);
  }

  if (
    config.services.recyclarr.enabled &&
    (config.services.sonarr.enabled || config.services.radarr.enabled)
  ) {
    files['recyclarr.yml'] = generateRecyclarrYml(config);
  }

  if (config.services.homepage.enabled) {
    if (config.dashboardMode === 'existing-dashboard') {
      files['dashboard-snippets/existing-dashboard-guide.md'] =
        generateExistingDashboardGuide(config);
      files['dashboard-snippets/docker-compose.snippet.yml'] =
        generateDashboardComposeSnippet(config);
      if (config.dashboardEngine === 'homepage') {
        const hp = generateHomepageConfig(config);
        files['dashboard-snippets/homepage-services.yaml'] = hp.services;
        files['dashboard-snippets/homepage-widgets.yaml'] = hp.widgets;
        files['dashboard-snippets/homepage-settings.yaml'] = hp.settings;
      } else if (config.dashboardEngine === 'dashy') {
        files['dashboard-snippets/dashy-conf.yml'] = generateDashyConfYml(config);
      }
    } else if (config.dashboardEngine === 'homepage') {
      const hp = generateHomepageConfig(config);
      files['homepage/services.yaml'] = hp.services;
      files['homepage/settings.yaml'] = hp.settings;
      files['homepage/widgets.yaml'] = hp.widgets;
    } else if (config.dashboardEngine === 'dashy') {
      files['dashy/conf.yml'] = generateDashyConfYml(config);
    }
  }

  return files;
}
