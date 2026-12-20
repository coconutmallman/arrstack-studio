import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ExternalLink,
  FolderTree,
  Github,
  HardDrive,
  Info,
  Layers,
  Lock,
  RotateCcw,
  Shield,
  Terminal,
} from 'lucide-react';
import {
  BOOKS_ENGINE_OPTIONS,
  DASHBOARD_ENGINE_OPTIONS,
  PORTAINER_MODE_OPTIONS,
} from '../data/catalog';
import { deriveZfsDataset, resolveEndpointHost } from '../lib/generators';
import { DashboardEngine, StackConfig } from '../types/stack';

const DASHBOARD_DOCS_URL: Record<DashboardEngine, string> = {
  homepage: 'https://gethomepage.dev/',
  homarr: 'https://homarr.dev/docs/getting-started/',
  heimdall: 'https://heimdall.site/',
  dashy: 'https://dashy.to/docs/',
};

interface ResourcesPageProps {
  config: StackConfig;
  githubRepoUrl: string;
  onBackToBuilder: () => void;
  onOpenDisclaimer: () => void;
  onGoToDeploy?: () => void;
}

type ResourceTab = 'runbook' | 'reference';

interface RunbookTask {
  id: string;
  title: string;
  subtitle: string;
  url?: string;
  internalUrl?: string;
  command?: string;
  steps: string[];
  gotcha?: string;
  docsUrl: string;
  docsLabel: string;
}

const CHECKLIST_STORAGE_KEY = 'arrstack_runbook_checks_v1';
const HOST_OVERRIDE_STORAGE_KEY = 'arrstack_runbook_host_v1';

const REFERENCE_LINKS: Array<{
  category: string;
  items: Array<{ name: string; url: string; description: string }>;
}> = [
  {
    category: 'Architecture, Hardlinks & Quality',
    items: [
      {
        name: 'TRaSH Guides',
        url: 'https://trash-guides.info/',
        description:
          'Canonical guide for atomic hardlinks (/data/torrents + /data/media), naming schemes, and custom formats.',
      },
      {
        name: 'Recyclarr Documentation',
        url: 'https://recyclarr.dev/',
        description:
          'Automated CLI tool that synchronizes TRaSH Guides custom formats and quality profiles into Sonarr & Radarr.',
      },
      {
        name: 'Docker Compose Overview',
        url: 'https://docs.docker.com/compose/',
        description:
          'Official Docker Compose v2 specification, environment substitution, and container networking docs.',
      },
    ],
  },
  {
    category: 'VPN Kill-Switch & Download Client',
    items: [
      {
        name: 'Gluetun Wiki',
        url: 'https://github.com/qdm12/gluetun-wiki',
        description:
          'Provider-specific WireGuard & OpenVPN environment variables, firewall rules, and port-forwarding guides.',
      },
      {
        name: 'qBittorrent Documentation',
        url: 'https://github.com/qbittorrent/qBittorrent/wiki',
        description:
          'Seeding ratio/time policies, network interface binding (tun0), Auto-TMM categories, and WebUI configuration.',
      },
    ],
  },
  {
    category: 'Arr Suite, Streaming & Dashboards',
    items: [
      {
        name: 'Servarr Wiki (Sonarr, Radarr, Lidarr, Prowlarr)',
        url: 'https://wiki.servarr.com/',
        description:
          'Indexers, download client root folders, quality profiles, and API key troubleshooting across the Arr ecosystem.',
      },
      {
        name: 'Jellyfin Documentation',
        url: 'https://jellyfin.org/docs/',
        description:
          'Hardware-accelerated transcoding (Intel QSV, NVIDIA NVENC, AMD VAAPI) and reverse proxy setup.',
      },
      {
        name: 'Homepage Dashboard Docs',
        url: 'https://gethomepage.dev/',
        description:
          'YAML service widgets, Docker socket integration, and Arr/Gluetun status cards.',
      },
      {
        name: 'Homarr / Dashy / Heimdall Docs',
        url: 'https://homarr.dev/docs/getting-started/',
        description:
          'Configuration guides for integrating generated ArrStack endpoints into existing Homarr, Dashy, or Heimdall portals.',
      },
    ],
  },
];

const CLI_FLAGS: Array<{ flag: string; description: string }> = [
  {
    flag: './install.sh --verify',
    description:
      'Validates .env secrets, host mountpoints, PUID/PGID ownership, and /dev/net/tun availability without starting containers.',
  },
  {
    flag: './install.sh --dry-run',
    description:
      'Prints every directory creation, Proxmox pct command, Compose invocation, and auto-wire step without changing the host.',
  },
  {
    flag: './install.sh --test-vpn',
    description:
      'Boots Gluetun alone in isolation, verifies the WireGuard/OpenVPN tunnel IP, DNS, and optional forwarded port.',
  },
  {
    flag: './install.sh',
    description:
      'Creates unified hardlink directories, boots the Compose stack, and executes auto-wire.py + Recyclarr sync.',
  },
  {
    flag: './backup.sh',
    description:
      'Creates a timestamped tar.gz snapshot of your /config databases and .env settings before container upgrades.',
  },
  {
    flag: 'python3 auto-wire.py --dry-run',
    description:
      'Simulates qBittorrent setup and Prowlarr <-> Sonarr/Radarr/Lidarr/Books API wiring without network calls.',
  },
];

function deriveInitialRunbookHost(config: StackConfig): string {
  if (config.stackMode === 'dashboard-only') {
    return resolveEndpointHost(config);
  }
  if (config.host.os === 'proxmox-lxc' && config.host.proxmoxIpMode === 'static') {
    const bare = config.host.proxmoxStaticIp.trim().split('/')[0];
    if (bare) return bare;
  }
  if (config.existingStackHost.trim()) {
    return resolveEndpointHost(config);
  }
  return 'localhost';
}

export const ResourcesPage: React.FC<ResourcesPageProps> = ({
  config,
  githubRepoUrl,
  onBackToBuilder,
  onOpenDisclaimer,
  onGoToDeploy,
}) => {
  const [activeTab, setActiveTab] = useState<ResourceTab>('runbook');
  const [hostInput, setHostInput] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(HOST_OVERRIDE_STORAGE_KEY);
      if (saved && saved.trim()) return saved.trim();
    } catch {
      // Ignore storage error
    }
    return deriveInitialRunbookHost(config);
  });

  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(CHECKLIST_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(checkedIds));
    } catch {
      // Ignore storage error
    }
  }, [checkedIds]);

  useEffect(() => {
    try {
      localStorage.setItem(HOST_OVERRIDE_STORAGE_KEY, hostInput);
    } catch {
      // Ignore storage error
    }
  }, [hostInput]);

  const effectiveHost = useMemo(() => {
    const raw = hostInput.trim();
    if (!raw) return 'localhost';
    return raw.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  }, [hostInput]);

  const zfsTarget = useMemo(() => deriveZfsDataset(config), [config]);

  const hostPhaseTasks = useMemo<RunbookTask[]>(() => {
    const isDashOnly = config.stackMode === 'dashboard-only';
    const dashInfo = DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine];
    const dashPort = config.services.homepage.port || dashInfo.defaultPort;

    if (isDashOnly && config.dashboardMode === 'existing-dashboard') {
      return [
        {
          id: 'phase1-extract-snippets',
          title: 'Extract Dashboard Integration Bundle',
          subtitle: 'Inspect generated YAML and Docker Compose snippets without touching your existing Arr stack',
          command: `unzip ${config.stackName || 'media-stack'}-bundle.zip -d arr-dashboard-snippets`,
          steps: [
            'Download the bundle ZIP from Step 05 (Test & Export) and extract it on your workstation or Docker host.',
            `Review dashboard-snippets/homepage-services.yaml, dashboard-snippets/docker-compose.snippet.yml, and dashboard-snippets/existing-dashboard-guide.md.`,
            `Verify all service links point to your existing host (${effectiveHost}) and published WebUI ports.`,
          ],
          docsUrl: DASHBOARD_DOCS_URL[config.dashboardEngine],
          docsLabel: `${dashInfo.shortName} Docs`,
        },
        {
          id: 'phase1-attach-network',
          title: 'Attach Existing Dashboard to ArrStack Docker Network',
          subtitle: `Allows ${dashInfo.shortName} server-side widgets to query Sonarr, Radarr, Prowlarr, and qBittorrent`,
          command: `docker network ls | grep ${config.existingDashboardNetwork || 'media-stack_net'}`,
          steps: [
            `Confirm your existing ArrStack Docker network (${config.existingDashboardNetwork || 'media-stack_net'}) is listed under docker network ls.`,
            `Merge dashboard-snippets/docker-compose.snippet.yml into your existing ${dashInfo.shortName} compose file so both stacks share that external network.`,
            'Copy your existing Arr API keys into your dashboard environment file or widget YAML entries.',
          ],
          gotcha:
            'If your existing dashboard runs on a different machine or Proxmox LXC than your ArrStack, keep using the LAN IP address rather than Docker container hostnames.',
          docsUrl: 'https://docs.docker.com/compose/how-tos/networking/',
          docsLabel: 'Compose Networking Docs',
        },
      ];
    }

    if (isDashOnly && config.dashboardMode === 'new-container') {
      return [
        {
          id: 'phase1-verify-net',
          title: 'Verify Existing Docker Network & Unpack Dashboard Bundle',
          subtitle: `Deploys standalone ${dashInfo.shortName} attached to ${config.existingDashboardNetwork || 'media-stack_net'}`,
          command: `unzip ${config.stackName || 'media-stack'}-bundle.zip && cd ${config.stackName || 'media-stack'}\nchmod +x install.sh && ./install.sh --verify`,
          steps: [
            `Run docker network ls on your host and verify "${config.existingDashboardNetwork || 'media-stack_net'}" already exists.`,
            'If running on Proxmox LXC or a separate host, verify your firewall allows inbound TCP traffic on your Arr ports.',
            'Run ./install.sh --verify to validate .env variables and Docker socket permissions.',
          ],
          docsUrl: DASHBOARD_DOCS_URL[config.dashboardEngine],
          docsLabel: `${dashInfo.shortName} Docs`,
        },
        {
          id: 'phase1-launch-dash',
          title: `Launch Standalone ${dashInfo.shortName} Container`,
          subtitle: `Starts ${dashInfo.shortName} on port ${dashPort} without modifying any existing Arr container`,
          command: `./install.sh`,
          url: `http://${effectiveHost}:${dashPort}`,
          steps: [
            'Execute ./install.sh to bring up the dashboard container and attach it to your existing network.',
            `Fill in HOMEPAGE_VAR_* API keys in .env if you want live queue, disk, and VPN IP widgets.`,
            `Open http://${effectiveHost}:${dashPort} in your browser to confirm every link and widget loads.`,
          ],
          docsUrl: DASHBOARD_DOCS_URL[config.dashboardEngine],
          docsLabel: `${dashInfo.shortName} Docs`,
        },
      ];
    }

    if (config.host.os === 'proxmox-lxc') {
      const ctid = config.host.proxmoxLxcId || '105';
      const privilegeNote = config.host.proxmoxUnprivileged
        ? `Unprivileged mode maps container UID ${config.host.puid}:${config.host.pgid} to host subUID ${100000 + config.host.puid}:${100000 + config.host.pgid}. install.sh automatically applies this chown on ${config.host.proxmoxZfsHostPath || `/${zfsTarget.pool}/data`} before entering LXC ${ctid}.`
        : `Privileged mode uses direct 1:1 UID ${config.host.puid}:${config.host.pgid} ownership on ${config.host.proxmoxZfsHostPath || `/${zfsTarget.pool}/data`}.`;

      return [
        {
          id: 'phase1-pve-preflight',
          title: 'Proxmox VE Host Check (PVE Root 0:0 vs LXC UID)',
          subtitle: `Clarifies why host "id" returns uid=0(root) gid=0(root) while containers use ${config.host.puid}:${config.host.pgid}`,
          command: `unzip ${config.stackName || 'media-stack'}-bundle.zip && cd ${config.stackName || 'media-stack'}\nchmod +x install.sh uninstall.sh backup.sh health.sh auto-wire.py\n./install.sh --verify && ./install.sh --dry-run`,
          steps: [
            'On the Proxmox VE host shell, running `id` returns uid=0(root) gid=0(root) because PVE administration runs as root — do NOT set container PUID/PGID to 0.',
            privilegeNote,
            `Verify ZFS dataset targets (${zfsTarget.dataset}${zfsTarget.mediaDataset !== zfsTarget.dataset ? ` & ${zfsTarget.mediaDataset}` : ''}) and LXC hardware/network config (${config.host.proxmoxLxcCores} vCPU · ${config.host.proxmoxLxcMemoryMb} MB RAM · ${config.host.proxmoxIpMode === 'static' ? config.host.proxmoxStaticIp || 'Static IP' : 'DHCP'}) with --verify and --dry-run.`,
          ],
          gotcha:
            'If you already created LXC ' +
            ctid +
            ' earlier and hit "/mnt/data/torrents/tv: permission denied" or "/mnt/data/media/tv: permission denied", the updated install.sh fixes host subUID ownership, child ZFS dataset -mp1 mounts, and Debian locale warnings automatically on re-run.',
          docsUrl: 'https://pve.proxmox.com/wiki/Unprivileged_LXC_containers',
          docsLabel: 'Proxmox Unprivileged LXC Wiki',
        },
        {
          id: 'phase1-pve-install',
          title: `Provision LXC ${ctid}, Storage & Docker Stack`,
          subtitle: 'Creates dataset + Debian 12 LXC with TUN device, locale, Docker Engine, and Compose stack',
          command: `./install.sh`,
          steps: [
            `Run ./install.sh on your Proxmox VE host as root.`,
            `Confirm LXC ${ctid} starts, mounts ${config.host.proxmoxZfsHostPath || `/${zfsTarget.pool}/data`} at /mnt/data (-mp0)${zfsTarget.mediaDataset !== zfsTarget.dataset ? ` and ${(config.host.proxmoxZfsHostPath || `/${zfsTarget.pool}/data`).replace(/\/+$/, '')}/media at /mnt/data/media (-mp1)` : ''}, enables /dev/net/tun, and finishes auto-wire.py.`,
            config.host.proxmoxIpMode === 'dhcp'
              ? `If using DHCP, inspect your container IP with: pct exec ${ctid} -- hostname -I — then paste that IP into the Host IP box above.`
              : `Confirm your static LXC IP responds at ${(config.host.proxmoxStaticIp || '').split('/')[0] || effectiveHost}.`,
          ],
          gotcha:
            `If an existing LXC hits "Temporary failure resolving 'deb.debian.org'", check your bridge (${config.host.proxmoxBridge || 'vmbr0'}), gateway, and DNS Server in Step 02. Updated install.sh waits for an eth0 IPv4 address, applies 1.1.1.1/9.9.9.9 fallback DNS, and forces IPv4 for apt-get.`,
          docsUrl: 'https://trash-guides.info/File-and-Folder-Structure/How-to-set-up/Proxmox/',
          docsLabel: 'TRaSH Proxmox Guide',
        },
        {
          id: 'phase1-pve-vpn',
          title: 'Verify Isolated Gluetun VPN Tunnel Inside LXC',
          subtitle: `Confirms ${config.vpn.provider.toUpperCase()} (${config.vpn.protocol}) tunnel exit IP & DNS before downloading`,
          command: `./install.sh --test-vpn`,
          steps: [
            'Run ./install.sh --test-vpn on the Proxmox host (or inside LXC with --inside-lxc --test-vpn).',
            'Verify the reported public exit IP differs from your home ISP WAN IP and shows no DNS leak.',
          ],
          docsUrl: 'https://github.com/qdm12/gluetun-wiki',
          docsLabel: 'Gluetun Wiki',
        },
      ];
    }

    return [
      {
        id: 'phase1-host-uid',
        title: `Verify Host User Permissions (PUID=${config.host.puid}, PGID=${config.host.pgid})`,
        subtitle: 'Ensures Docker containers match your host user so hardlinks and library imports work cleanly',
        command: `id\nunzip ${config.stackName || 'media-stack'}-bundle.zip && cd ${config.stackName || 'media-stack'}\nchmod +x install.sh uninstall.sh backup.sh health.sh auto-wire.py\n./install.sh --verify && ./install.sh --dry-run`,
        steps: [
          `Run \`id\` on your ${config.host.os} host and confirm your user UID/GID matches ${config.host.puid}:${config.host.pgid}.`,
          `Run ./install.sh --verify and ./install.sh --dry-run to check .env secrets, port availability, and /data mountpoint paths.`,
        ],
        docsUrl: 'https://trash-guides.info/File-and-Folder-Structure/How-to-set-up/Docker/',
        docsLabel: 'TRaSH Docker Hardlink Guide',
      },
      {
        id: 'phase1-vpn-boot',
        title: 'Test Gluetun VPN Tunnel & Launch Stack',
        subtitle: `Verifies ${config.vpn.provider.toUpperCase()} connectivity before booting dependent downloaders`,
        command: `./install.sh --test-vpn && ./install.sh`,
        steps: [
          'Execute ./install.sh --test-vpn first to confirm WireGuard/OpenVPN credentials authenticate and obtain a tunnel IP.',
          'Run ./install.sh to create /data directories, start Docker Compose services, and run auto-wire.py.',
        ],
        docsUrl: 'https://github.com/qdm12/gluetun-wiki',
        docsLabel: 'Gluetun Wiki',
      },
    ];
  }, [config, effectiveHost, zfsTarget]);

  const serviceTasks = useMemo<RunbookTask[]>(() => {
    const tasks: RunbookTask[] = [];
    const s = config.services;
    const isDashOnly = config.stackMode === 'dashboard-only';
    const qbitPort = s.qbittorrent.port;
    const categoriesList = ['tv', 'movies', 'music', 'books', 'prowlarr'];
    if (config.host.separateAnimeFolders) {
      categoriesList.push('anime');
    }

    if (s.gluetun.enabled && !isDashOnly) {
      tasks.push({
        id: 'app-gluetun',
        title: 'Gluetun VPN Gateway',
        subtitle: 'Kill-switch router & DNS-over-TLS privacy tunnel for torrent traffic',
        url: `http://${effectiveHost}:${s.gluetun.port}/v1/publicip/ip`,
        internalUrl: `http://gluetun:${s.gluetun.port}`,
        command: `docker exec gluetun wget -qO- https://ipinfo.io/ip`,
        steps: [
          `Confirm your public VPN exit IP via the HTTP control port (${s.gluetun.port}) or docker exec command above.`,
          config.vpn.credentials.portForwarding
            ? 'Port forwarding is enabled — confirm Gluetun logs report a forwarded port and check that auto-wire synced it into qBittorrent.'
            : 'If your provider supports WireGuard/OpenVPN port forwarding, enable it in Step 03 for faster seeding.',
        ],
        gotcha:
          'Never map ports on the qbittorrent container directly in Compose; qBittorrent shares Gluetun’s network stack via network_mode: service:gluetun.',
        docsUrl: 'https://github.com/qdm12/gluetun-wiki',
        docsLabel: 'Gluetun Wiki',
      });
    }

    if (s.qbittorrent.enabled) {
      tasks.push({
        id: 'app-qbittorrent',
        title: 'qBittorrent Download Client',
        subtitle: 'Auto-TMM category sorting & VPN interface kill-switch',
        url: `http://${effectiveHost}:${qbitPort}`,
        internalUrl: `http://gluetun:${qbitPort}`,
        steps: [
          `Open http://${effectiveHost}:${qbitPort} and sign in with username "${config.qbittorrent.username || 'admin'}" and your QBIT_PASS from .env.`,
          config.qbittorrent.bindVpnInterface
            ? 'Go to Tools -> Options -> Advanced and confirm Network Interface is set to "tun0" (prevents leaks if the VPN drops).'
            : 'Optionally lock Network Interface to "tun0" under Tools -> Options -> Advanced for double leak protection.',
          `Verify Automatic Torrent Management (Auto-TMM) is enabled and Default Save Path is /data/torrents. auto-wire.py creates categories: ${categoriesList.join(', ')}.`,
          'Note: qBittorrent does NOT guess media types from filenames alone — Sonarr, Radarr, Lidarr, and Prowlarr assign the category when sending each download so Auto-TMM saves into /data/torrents/<category>.',
        ],
        gotcha:
          'Keep "Downloads" and "Completed" inside /data/torrents rather than splitting across different host drives so hardlinks stay instant.',
        docsUrl: 'https://github.com/qbittorrent/qBittorrent/wiki',
        docsLabel: 'qBittorrent Wiki',
      });
    }

    if (s.prowlarr.enabled) {
      tasks.push({
        id: 'app-prowlarr',
        title: 'Prowlarr Indexer Hub',
        subtitle: 'Centralized indexer management & automatic sync to Sonarr/Radarr/Lidarr/Books',
        url: `http://${effectiveHost}:${s.prowlarr.port}`,
        internalUrl: `http://prowlarr:${s.prowlarr.port}`,
        steps: [
          `Open http://${effectiveHost}:${s.prowlarr.port} and complete authentication setup if prompted on first launch.`,
          s.flaresolverr.enabled
            ? `Check Settings -> Indexers -> Indexer Proxies and confirm FlareSolverr (${`http://flaresolverr:${s.flaresolverr.port}`}) has tag "flaresolverr".`
            : 'Add your preferred public/private indexers under Indexers -> Add Indexer.',
          `Verify auto-wire.py added your indexers (${config.prowlarr.selectedIndexers.length} selected in studio) and populated Settings -> Apps for every enabled *Arr service.`,
          'Click "Sync App Indexers" once after adding any private tracker cookies or API keys.',
        ],
        docsUrl: 'https://wiki.servarr.com/prowlarr',
        docsLabel: 'Prowlarr Wiki',
      });
    }

    if (s.sonarr.enabled) {
      tasks.push({
        id: 'app-sonarr',
        title: 'Sonarr (TV & Anime)',
        subtitle: 'Automated episode grabbing, season packs, and atomic hardlinks',
        url: `http://${effectiveHost}:${s.sonarr.port}`,
        internalUrl: `http://sonarr:${s.sonarr.port}`,
        steps: [
          `Open http://${effectiveHost}:${s.sonarr.port} and check Settings -> Media Management -> Root Folders.`,
          config.host.separateAnimeFolders
            ? 'Confirm both /data/media/tv (standard series) and /data/media/anime (anime series using category "anime") exist.'
            : 'Confirm Root Folder is set to /data/media/tv.',
          `Check Settings -> Download Clients -> qBittorrent uses host "gluetun" port ${qbitPort} and category "tv" (plus an Anime profile/client if desired).`,
          s.seerr.enabled || s.recyclarr.enabled
            ? 'Confirm Settings -> Profiles shows the TRaSH quality profiles synced by Recyclarr.'
            : 'Configure your preferred 1080p/4K quality profile under Settings -> Profiles.',
        ],
        docsUrl: 'https://wiki.servarr.com/sonarr',
        docsLabel: 'Sonarr Wiki',
      });
    }

    if (s.radarr.enabled) {
      tasks.push({
        id: 'app-radarr',
        title: 'Radarr (Movies)',
        subtitle: 'Automated movie tracking, upgrades, and hardlink imports',
        url: `http://${effectiveHost}:${s.radarr.port}`,
        internalUrl: `http://radarr:${s.radarr.port}`,
        steps: [
          `Open http://${effectiveHost}:${s.radarr.port} and confirm Settings -> Media Management -> Root Folders has /data/media/movies.`,
          `Verify Settings -> Download Clients -> qBittorrent points to gluetun:${qbitPort} with category "movies".`,
          'Verify Settings -> Indexers lists the indexers pushed automatically from Prowlarr.',
        ],
        docsUrl: 'https://wiki.servarr.com/radarr',
        docsLabel: 'Radarr Wiki',
      });
    }

    if (s.lidarr.enabled) {
      tasks.push({
        id: 'app-lidarr',
        title: 'Lidarr (Music)',
        subtitle: 'Artist discography monitoring and FLAC/MP3 upgrades',
        url: `http://${effectiveHost}:${s.lidarr.port}`,
        internalUrl: `http://lidarr:${s.lidarr.port}`,
        steps: [
          `Open http://${effectiveHost}:${s.lidarr.port} and verify Root Folder is /data/media/music.`,
          `Verify qBittorrent download client connects to gluetun:${qbitPort} using category "music".`,
        ],
        docsUrl: 'https://wiki.servarr.com/lidarr',
        docsLabel: 'Lidarr Wiki',
      });
    }

    if (s.books.enabled) {
      const bookMeta = BOOKS_ENGINE_OPTIONS[config.booksEngine];
      tasks.push({
        id: 'app-books',
        title: bookMeta.label.split(' (')[0],
        subtitle: 'Ebooks & audiobooks automation',
        url: `http://${effectiveHost}:${s.books.port}`,
        internalUrl: `http://${config.booksEngine === 'bookshelf' ? 'bookshelf' : config.booksEngine === 'readarr-legacy' ? 'readarr' : 'chaptarr'}:${s.books.port}`,
        steps: [
          `Open http://${effectiveHost}:${s.books.port} and confirm Root Folder is /data/media/books.`,
          `Verify qBittorrent download client uses gluetun:${qbitPort} and category "books".`,
        ],
        ...(config.booksEngine === 'readarr-legacy'
          ? {
              gotcha:
                'Legacy Readarr relies on retired upstream metadata servers (api.bookinfo.pro). Consider switching to Chaptarr or Bookshelf in Step 01 if metadata lookups fail.',
            }
          : {}),
        docsUrl: 'https://wiki.servarr.com/',
        docsLabel: 'Servarr Wiki',
      });
    }

    if (s.bazarr.enabled) {
      tasks.push({
        id: 'app-bazarr',
        title: 'Bazarr Subtitle Manager',
        subtitle: 'Automatic multi-language subtitle downloads synced with Sonarr & Radarr',
        url: `http://${effectiveHost}:${s.bazarr.port}`,
        internalUrl: `http://bazarr:${s.bazarr.port}`,
        steps: [
          `Open http://${effectiveHost}:${s.bazarr.port}.`,
          s.sonarr.enabled
            ? `Under Settings -> Sonarr, connect http://sonarr:${s.sonarr.port} using SONARR_API_KEY from .env.`
            : 'Enable Sonarr integration if you add TV series later.',
          s.radarr.enabled
            ? `Under Settings -> Radarr, connect http://radarr:${s.radarr.port} using RADARR_API_KEY from .env.`
            : 'Enable Radarr integration if you add movies later.',
          'Add OpenSubtitles.com or other subtitle providers under Settings -> Providers and assign a default Languages Profile.',
        ],
        docsUrl: 'https://wiki.bazarr.media/',
        docsLabel: 'Bazarr Wiki',
      });
    }

    if (s.recyclarr.enabled && !isDashOnly) {
      tasks.push({
        id: 'app-recyclarr',
        title: 'Recyclarr TRaSH Custom Format Sync',
        subtitle: `Automated schedule (${config.recyclarr.syncSchedule}) applying TRaSH scoring rules`,
        command: `docker exec recyclarr recyclarr sync`,
        steps: [
          'auto-wire.py automatically runs an initial Recyclarr sync after Sonarr & Radarr generate their API keys.',
          'Run `docker exec recyclarr recyclarr sync` anytime you edit recyclarr.yml to test or push custom format changes immediately.',
        ],
        docsUrl: 'https://recyclarr.dev/',
        docsLabel: 'Recyclarr Docs',
      });
    }

    if (s.jellyfin.enabled) {
      const hwLabel =
        config.jellyfin.hwAccel === 'intel-qsv'
          ? 'Intel QuickSync (/dev/dri)'
          : config.jellyfin.hwAccel === 'amd-vaapi'
            ? 'AMD VAAPI (/dev/dri)'
            : config.jellyfin.hwAccel === 'nvidia-nvenc'
              ? 'NVIDIA NVENC GPU'
              : 'Software / CPU Only';
      tasks.push({
        id: 'app-jellyfin',
        title: 'Jellyfin Media Server',
        subtitle: `4K/HDR streaming & hardware transcoding (${hwLabel})`,
        url: `http://${effectiveHost}:${s.jellyfin.port}`,
        internalUrl: `http://jellyfin:${s.jellyfin.port}`,
        steps: [
          `Open http://${effectiveHost}:${s.jellyfin.port} and complete the first-time admin account wizard.`,
          `Create libraries mapped strictly to /data/media/movies, /data/media/tv${config.host.separateAnimeFolders ? ', /data/media/anime' : ''}${s.lidarr.enabled ? ', /data/media/music' : ''}.`,
          config.jellyfin.hwAccel !== 'none'
            ? `Go to Dashboard -> Playback -> Transcoding and enable ${hwLabel} hardware decoding/encoding.`
            : 'Leave hardware transcoding disabled (CPU mode) or switch hardware passthrough in Step 04 if you add a GPU later.',
          'Generate an API Key under Dashboard -> API Keys if you want Homepage/Seerr widgets to display active streams.',
        ],
        gotcha:
          config.jellyfin.hwAccel === 'intel-qsv' || config.jellyfin.hwAccel === 'amd-vaapi'
            ? 'If Jellyfin fails with "error gathering device information while adding custom device /dev/dri", the Proxmox host either has no iGPU or /dev/dri was not passed into the LXC. The updated install.sh auto-binds /dev/dri when available on PVE or falls back to CPU transcoding cleanly.'
            : undefined,
        docsUrl: 'https://jellyfin.org/docs/',
        docsLabel: 'Jellyfin Docs',
      });
    }

    if (s.seerr.enabled) {
      tasks.push({
        id: 'app-seerr',
        title: 'Seerr Requests Portal',
        subtitle: 'User-friendly request UI backed by Jellyfin, Sonarr, and Radarr',
        url: `http://${effectiveHost}:${s.seerr.port}`,
        internalUrl: `http://seerr:${s.seerr.port}`,
        steps: [
          `Open http://${effectiveHost}:${s.seerr.port} and sign in using your Jellyfin URL (http://jellyfin:${s.jellyfin.port}).`,
          'Sync your Jellyfin libraries so existing movies and shows show as Available.',
          `Connect Radarr (http://radarr:${s.radarr.port}) and Sonarr (http://sonarr:${s.sonarr.port}) using their API keys from .env.`,
        ],
        docsUrl: 'https://docs.seerr.dev/',
        docsLabel: 'Seerr Docs',
      });
    }

    if (s.homepage.enabled) {
      const dashInfo = DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine];
      tasks.push({
        id: 'app-dashboard',
        title: `${dashInfo.shortName} Dashboard`,
        subtitle:
          config.dashboardMode === 'existing-dashboard'
            ? 'Snippets & service widgets merged into your existing portal'
            : 'Unified WebUI launcher and live service status board',
        ...(config.dashboardMode === 'new-container'
          ? {
              url: `http://${effectiveHost}:${s.homepage.port}`,
              internalUrl: `http://${config.dashboardEngine}:${s.homepage.port}`,
            }
          : {}),
        steps:
          config.dashboardEngine === 'homepage'
            ? [
                config.dashboardMode === 'existing-dashboard'
                  ? 'Merge dashboard-snippets/homepage-services.yaml and dashboard-snippets/homepage-settings.yaml into your Homepage config folder.'
                  : `Open http://${effectiveHost}:${s.homepage.port} to view "${config.homepage.title}".`,
                'Set HOMEPAGE_VAR_*_API_KEY values in .env (auto-wire.py fills these automatically in full-stack mode) so queue counts and VPN IP widgets appear live.',
              ]
            : [
                config.dashboardMode === 'existing-dashboard'
                  ? `Import the generated snippet in dashboard-snippets/ into your existing ${dashInfo.shortName} UI or YAML config.`
                  : `Open http://${effectiveHost}:${s.homepage.port} to customize tiles and link widgets for your services.`,
              ],
        docsUrl: DASHBOARD_DOCS_URL[config.dashboardEngine],
        docsLabel: `${dashInfo.shortName} Docs`,
      });
    }

    if (s.portainer.enabled && !isDashOnly) {
      const portainerMeta = PORTAINER_MODE_OPTIONS[config.portainerMode];
      tasks.push({
        id: 'app-portainer',
        title: portainerMeta.shortName,
        subtitle: 'Docker container logs, shell access, and stack telemetry',
        url:
          config.portainerMode === 'server'
            ? `https://${effectiveHost}:${s.portainer.port}`
            : undefined,
        steps:
          config.portainerMode === 'server'
            ? [
                `Open https://${effectiveHost}:${s.portainer.port} within a few minutes of first boot to create the initial admin user.`,
                'Select the "local" Docker environment to view container logs and restart services from your browser.',
              ]
            : [
                `In your central Portainer CE server, add a new Environment -> Docker Standalone -> Agent pointing to ${effectiveHost}:${s.portainer.port}.`,
              ],
        docsUrl: 'https://docs.portainer.io/',
        docsLabel: 'Portainer Docs',
      });
    }

    if (config.remoteAccess.mode !== 'lan-only' && !isDashOnly) {
      const mode = config.remoteAccess.mode;
      tasks.push({
        id: 'app-remote-access',
        title:
          mode === 'caddy-https'
            ? 'Caddy Automatic HTTPS Reverse Proxy'
            : mode === 'tailscale'
              ? 'Tailscale Private Mesh Remote Access'
              : 'Cloudflare Tunnel Zero-Trust Access',
        subtitle: `Exposes Jellyfin & Seerr at ${config.remoteAccess.domain || 'media.home.arpa'}`,
        steps:
          mode === 'caddy-https'
            ? [
                `Point DNS for ${config.remoteAccess.domain || 'media.home.arpa'} to ${effectiveHost} and forward ports ${config.remoteAccess.caddyHttpPort}/${config.remoteAccess.caddyHttpsPort} if exposing publicly.`,
                'Inspect the generated Caddyfile in your bundle root before opening WAN ports.',
              ]
            : mode === 'tailscale'
              ? [
                  `Run \`tailscale up\` on your host or inside the LXC, enable MagicDNS, and access services securely over your private Tailnet without opening router ports.`,
                ]
              : [
                  'Add your CLOUDFLARE_TUNNEL_TOKEN to .env and configure Public Hostnames in Cloudflare Zero Trust pointing to jellyfin:8096 and seerr:5055.',
                ],
        docsUrl:
          mode === 'cloudflare-tunnel'
            ? 'https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/'
            : mode === 'tailscale'
              ? 'https://tailscale.com/kb/1151/what-is-tailscale'
              : 'https://caddyserver.com/docs/',
        docsLabel:
          mode === 'cloudflare-tunnel'
            ? 'Cloudflare Tunnel Docs'
            : mode === 'tailscale'
              ? 'Tailscale Docs'
              : 'Caddy Docs',
      });
    }

    return tasks;
  }, [config, effectiveHost]);

  const allTasks = useMemo(
    () => [...hostPhaseTasks, ...serviceTasks],
    [hostPhaseTasks, serviceTasks],
  );

  const completedCount = allTasks.filter((t) => Boolean(checkedIds[t.id])).length;
  const totalCount = allTasks.length;
  const progressPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  const toggleCheck = (id: string) => {
    setCheckedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard blocked
    }
  };

  const renderTaskCard = (task: RunbookTask, indexNumber: number) => {
    const done = Boolean(checkedIds[task.id]);
    return (
      <article
        key={task.id}
        className={`p-4 sm:p-5 rounded-xl border transition-colors min-w-0 space-y-3 ${
          done
            ? 'border-emerald-500/40 bg-emerald-500/[0.04] dark:bg-emerald-500/[0.04]'
            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <button
              type="button"
              role="checkbox"
              aria-checked={done}
              aria-label={`Mark ${task.title} complete`}
              onClick={() => toggleCheck(task.id)}
              className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                done
                  ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:border-amber-500'
              }`}
            >
              {done && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
            </button>

            <div className="min-w-0">
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Step {String(indexNumber).padStart(2, '0')}
                {task.internalUrl && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span>Docker URL: {task.internalUrl}</span>
                  </>
                )}
              </div>
              <h3
                className={`text-sm sm:text-base font-semibold mt-0.5 ${
                  done
                    ? 'text-slate-500 dark:text-slate-400 line-through'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {task.title}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{task.subtitle}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 pl-8 sm:pl-0">
            {task.url && (
              <>
                <a
                  href={task.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs font-mono tabular-nums font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 transition-colors whitespace-nowrap"
                >
                  <span>{task.url.replace(/^https?:\/\//, '')}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopy(`${task.id}-url`, task.url!)}
                  title="Copy URL"
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {copiedId === `${task.id}-url` ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </>
            )}

            <a
              href={task.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <span>{task.docsLabel}</span>
              <ExternalLink className="w-3 h-3 text-slate-400" />
            </a>
          </div>
        </div>

        <ol className="space-y-1.5 pl-8 text-xs text-slate-700 dark:text-slate-300 list-decimal list-outside ml-4">
          {task.steps.map((line, i) => (
            <li key={i} className="leading-relaxed">
              {line}
            </li>
          ))}
        </ol>

        {task.command && (
          <div className="pl-8">
            <div className="flex items-center justify-between px-3 py-1.5 rounded-t-lg bg-slate-900 border border-b-0 border-slate-800 text-[11px] font-mono text-slate-400">
              <span>Terminal Command</span>
              <button
                type="button"
                onClick={() => void handleCopy(`${task.id}-cmd`, task.command!)}
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white cursor-pointer"
              >
                {copiedId === `${task.id}-cmd` ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <pre className="p-3 rounded-b-lg bg-slate-950 border border-slate-800 text-slate-200 text-xs font-mono overflow-x-auto leading-relaxed">
              {task.command}
            </pre>
          </div>
        )}

        {task.gotcha && (
          <div className="pl-8">
            <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
              <span className="font-semibold">Heads up: </span>
              {task.gotcha}
            </div>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="space-y-8 min-w-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="max-w-3xl min-w-0">
          <div className="inline-flex items-center gap-2 text-xs font-mono text-amber-600 dark:text-amber-400 mb-2">
            <BookOpen className="w-3.5 h-3.5" />
            <span>Personalized Setup Guide, CLI Reference &amp; Upstream Docs</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
            ArrStack Setup Runbook &amp; Resources
          </h1>
          <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400">
            Follow step-by-step interactive directions tailored to your exact stack configuration, or browse CLI commands and official documentation for every container.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0 self-start sm:self-auto">
          {onGoToDeploy && (
            <button
              type="button"
              onClick={onGoToDeploy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs sm:text-sm font-medium rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap cursor-pointer"
            >
              <span>Go to Test &amp; Export</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onBackToBuilder}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Stack Builder
          </button>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="inline-grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setActiveTab('runbook')}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'runbook'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <ClipboardCheck className="w-4 h-4 text-amber-500 shrink-0" />
          <span>Personalized Setup Runbook ({completedCount}/{totalCount})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('reference')}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'reference'
              ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <BookOpen className="w-4 h-4 text-amber-500 shrink-0" />
          <span>Reference &amp; CLI Docs</span>
        </button>
      </div>

      {activeTab === 'runbook' ? (
        <div className="space-y-8 min-w-0">
          {/* Personalized Runbook Context & Progress Header */}
          <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  Stack: <span className="text-slate-900 dark:text-slate-100 font-semibold">{config.stackName || 'media-stack'}</span>
                  <span aria-hidden="true"> · </span>
                  Mode: <span className="text-amber-600 dark:text-amber-400 font-semibold">{config.stackMode === 'dashboard-only' ? 'Dashboard Only' : 'Full ArrStack'}</span>
                  <span aria-hidden="true"> · </span>
                  Platform: <span className="text-slate-900 dark:text-slate-100">{config.host.os}</span>
                  <span aria-hidden="true"> · </span>
                  UID/GID: <span className="tabular-nums text-slate-900 dark:text-slate-100">{config.host.puid}:{config.host.pgid}</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Enter your server&apos;s LAN IP or hostname below so every service link and copy button points straight to your live instance. Progress saves automatically in your browser.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <label className="flex items-center gap-2 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    Host IP / Domain
                  </span>
                  <input
                    type="text"
                    value={hostInput}
                    onChange={(e) => setHostInput(e.target.value)}
                    placeholder="192.168.1.50"
                    className="w-44 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => setCheckedIds({})}
                  disabled={completedCount === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Checks</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="text-slate-600 dark:text-slate-400">
                  Setup Completion
                </span>
                <span className={progressPct === 100 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-slate-900 dark:text-slate-100 font-semibold'}>
                  {completedCount} of {totalCount} steps ({progressPct}%)
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    progressPct === 100 ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          </section>

          {/* Phase 1: Host & Deployment Preparation */}
          <section className="space-y-3 min-w-0">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-amber-500 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Phase 1 · Host Preparation &amp; Bundle Execution
              </h2>
            </div>
            <div className="space-y-4">
              {hostPhaseTasks.map((task, idx) => renderTaskCard(task, idx + 1))}
            </div>
          </section>

          {/* Phase 2: Application-by-Application Walkthrough */}
          <section className="space-y-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-amber-500 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Phase 2 · Application-by-Application Walkthrough ({serviceTasks.length} enabled services)
                </h2>
              </div>
            </div>
            <div className="space-y-4">
              {serviceTasks.map((task, idx) =>
                renderTaskCard(task, hostPhaseTasks.length + idx + 1),
              )}
            </div>
          </section>
        </div>
      ) : (
        <div className="space-y-8 min-w-0">
          {/* About This Project + 3 Core Pillars */}
          <section className="p-5 sm:p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-5 min-w-0">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  About ArrStack Studio
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">
                  ArrStack Studio is an open-architecture deployment bundle generator for self-hosted media automation. Rather than running opaque setup wizards or managing remote servers, it builds transparent, editable Infrastructure-as-Code files you inspect and execute on your own Linux, ZFS, TrueNAS SCALE, Proxmox VE, Unraid, Synology, macOS, or WSL2 host.
                </p>
              </div>
              <a
                href={githubRepoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 self-start"
              >
                <Github className="w-4 h-4" />
                <span>View Project on GitHub</span>
                <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
              </a>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <HardDrive className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>Unified /data Hardlinks</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Every Arr container and qBittorrent mounts the same single host dataset at{' '}
                  <code className="font-mono text-slate-800 dark:text-slate-200">/data</code>, enabling zero-copy atomic hardlinks between torrents and your Jellyfin library.
                </p>
              </div>

              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Lock className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>Gluetun VPN Kill-Switch</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  qBittorrent routes strictly through{' '}
                  <code className="font-mono text-slate-800 dark:text-slate-200">service:gluetun</code>{' '}
                  with optional <code className="font-mono text-slate-800 dark:text-slate-200">tun0</code> binding so torrent traffic never falls back to your ISP IP if the VPN drops.
                </p>
              </div>

              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Layers className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>Automated API Wiring</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  <code className="font-mono text-slate-800 dark:text-slate-200">auto-wire.py</code>{' '}
                  extracts fresh API keys into <code className="font-mono text-slate-800 dark:text-slate-200">.env</code>, links Prowlarr &amp; qBittorrent to your Arr apps, and triggers Recyclarr TRaSH profile syncs.
                </p>
              </div>
            </div>
          </section>

          {/* Generated Script & CLI Command Reference */}
          <section className="p-5 sm:p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-amber-500 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Bundle Scripts &amp; CLI Quick Reference
              </h2>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {CLI_FLAGS.map((item) => (
                <div
                  key={item.flag}
                  className="p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-2 md:gap-6 bg-white dark:bg-[#111827]"
                >
                  <code className="text-xs font-mono font-medium text-amber-700 dark:text-amber-300 shrink-0">
                    {item.flag}
                  </code>
                  <p className="text-xs text-slate-600 dark:text-slate-400 md:text-right">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Upstream Documentation Directory */}
          <section className="space-y-4 min-w-0">
            <div className="flex items-center gap-2">
              <FolderTree className="w-4 h-4 text-amber-500 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Official Project &amp; Upstream Documentation
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {REFERENCE_LINKS.map((group) => (
                <div
                  key={group.category}
                  className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0"
                >
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {group.category}
                  </h3>
                  <div className="space-y-3">
                    {group.items.map((link) => (
                      <a
                        key={link.name}
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 hover:border-amber-500/60 transition-colors group"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors">
                            {link.name}
                          </span>
                          <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-amber-500 shrink-0" />
                        </div>
                        <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                          {link.description}
                        </p>
                      </a>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* Privacy & Lawful Use Footer Callout */}
      <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <Shield className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Local-First Configuration &amp; Lawful Use
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Your stack settings are stored locally in your browser. VPN keys and bundle files are never persisted on our server. Review the full liability and lawful-use terms anytime.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenDisclaimer}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Info className="w-3.5 h-3.5" />
            Read Disclaimers
          </button>
          <button
            type="button"
            onClick={onBackToBuilder}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Return to Builder
          </button>
        </div>
      </section>
    </div>
  );
};
