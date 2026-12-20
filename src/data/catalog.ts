import {
  BooksEngine,
  DashboardEngine,
  DashboardIntegrationMode,
  HostOs,
  IndexerPreset,
  PortainerMode,
  ProxmoxIpMode,
  ProxmoxIpv6Mode,
  RemoteAccessMode,
  ServiceCatalogItem,
  ServiceId,
  StackConfig,
  StackMode,
  TrashProfileOption,
  VpnProviderPreset,
  WebhookProvider,
} from '../types/stack';

export const HOST_OS_LABELS: Record<HostOs, string> = {
  linux: 'Linux',
  'zfs-linux': 'ZFS Pool (Linux)',
  'truenas-scale': 'TrueNAS SCALE',
  'proxmox-lxc': 'Proxmox VE (LXC)',
  'external-pool': 'External Pool',
  unraid: 'Unraid',
  synology: 'Synology DSM',
  macos: 'macOS',
  'windows-wsl2': 'Windows WSL2',
};

export function safeClone<T>(value: T): T {
  try {
    if (typeof structuredClone === 'function') {
      return structuredClone(value);
    }
  } catch {
    // Fallback below
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export function normalizeStackSlug(input: string, fallback = 'media-stack'): string {
  const clean = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || fallback;
}

export function deriveConfigDirForOs(
  os: HostOs,
  stackNameOrSlug: string,
  zfsPool = 'tank',
): string {
  const slug = normalizeStackSlug(stackNameOrSlug, 'media-stack');
  const pool = zfsPool.trim().replace(/[^a-zA-Z0-9_-]+/g, '') || 'tank';
  switch (os) {
    case 'linux':
      return `/srv/${slug}/config`;
    case 'zfs-linux':
    case 'proxmox-lxc':
    case 'external-pool':
      return `/opt/${slug}/config`;
    case 'truenas-scale':
      return `/mnt/${pool}/apps/${slug}`;
    case 'unraid':
      return `/mnt/user/appdata/${slug}`;
    case 'synology':
      return `/volume1/docker/${slug}/config`;
    case 'macos':
      return `~/${slug}/config`;
    case 'windows-wsl2':
      return `/home/${slug}/config`;
  }
}

export function deriveDataDirForOs(
  os: HostOs,
  stackNameOrSlug: string,
  zfsPool = 'tank',
): string | null {
  const slug = normalizeStackSlug(stackNameOrSlug, 'media-stack');
  const pool = zfsPool.trim().replace(/[^a-zA-Z0-9_-]+/g, '') || 'tank';
  if (os === 'linux') return `/srv/${slug}/data`;
  if (os === 'macos') return `~/${slug}/data`;
  if (os === 'zfs-linux') return `/${pool}/data`;
  if (os === 'truenas-scale') return `/mnt/${pool}/data`;
  return null;
}

export function deriveNetworkName(stackNameOrSlug: string): string {
  return `${normalizeStackSlug(stackNameOrSlug, 'media-stack')}_net`;
}

export function getRecommendedUidGid(os: HostOs): { puid: number; pgid: number } {
  switch (os) {
    case 'truenas-scale':
      return { puid: 568, pgid: 568 };
    case 'unraid':
      return { puid: 99, pgid: 100 };
    case 'synology':
      return { puid: 1026, pgid: 100 };
    case 'macos':
      return { puid: 501, pgid: 20 };
    case 'linux':
    case 'zfs-linux':
    case 'proxmox-lxc':
    case 'external-pool':
    case 'windows-wsl2':
    default:
      return { puid: 1000, pgid: 1000 };
  }
}

export const SERVICE_CATALOG: ServiceCatalogItem[] = [
  {
    id: 'gluetun',
    name: 'Gluetun VPN',
    category: 'Core Network & Download',
    role: 'VPN Kill-Switch Gateway',
    description:
      'Isolates torrent traffic behind an encrypted WireGuard or OpenVPN tunnel. If the VPN drops, qBittorrent loses internet automatically.',
    defaultImage: 'qmcgaw/gluetun:latest',
    defaultPort: 8000,
    containerPort: 8000,
    required: true,
    needsDataMount: false,
    configMountPath: '/gluetun',
    notes: 'Exposes qBittorrent WebUI and torrent ports securely on the host.',
  },
  {
    id: 'qbittorrent',
    name: 'qBittorrent',
    category: 'Core Network & Download',
    role: 'Torrent Download Client',
    description:
      'Downloads releases queued by your Arr apps and stores them in /data/torrents for instant hardlink importing.',
    defaultImage: 'lscr.io/linuxserver/qbittorrent:latest',
    defaultPort: 8080,
    containerPort: 8080,
    required: true,
    routedThroughVpn: true,
    needsDataMount: true,
    configMountPath: '/config',
    notes: 'Runs inside Gluetun network namespace (network_mode: service:gluetun).',
  },
  {
    id: 'prowlarr',
    name: 'Prowlarr',
    category: 'Core Network & Download',
    role: 'Unified Indexer Manager',
    description:
      'Manages all your torrent trackers in one place and automatically syncs search feeds across Sonarr, Radarr, Lidarr, and Books.',
    defaultImage: 'lscr.io/linuxserver/prowlarr:latest',
    defaultPort: 9696,
    containerPort: 9696,
    required: true,
    needsDataMount: false,
    configMountPath: '/config',
  },
  {
    id: 'jellyfin',
    name: 'Jellyfin',
    category: 'Streaming & Ops',
    role: 'Media Streaming Server',
    description:
      'Free, open-source media server that indexes /data/media and streams movies, TV, music, and books to TVs, phones, and browsers.',
    defaultImage: 'lscr.io/linuxserver/jellyfin:latest',
    defaultPort: 8096,
    containerPort: 8096,
    required: true,
    needsDataMount: true,
    configMountPath: '/config',
  },
  {
    id: 'sonarr',
    name: 'Sonarr',
    category: 'Media Automation',
    role: 'TV Series Automation',
    description:
      'Monitors upcoming TV episodes, grabs releases via Prowlarr + qBittorrent, and hardlinks files into /data/media/tv.',
    defaultImage: 'lscr.io/linuxserver/sonarr:latest',
    defaultPort: 8989,
    containerPort: 8989,
    needsDataMount: true,
    configMountPath: '/config',
  },
  {
    id: 'radarr',
    name: 'Radarr',
    category: 'Media Automation',
    role: 'Movie Automation',
    description:
      'Tracks wanted movies, upgrades quality profiles automatically, and hardlinks completed films into /data/media/movies.',
    defaultImage: 'lscr.io/linuxserver/radarr:latest',
    defaultPort: 7878,
    containerPort: 7878,
    needsDataMount: true,
    configMountPath: '/config',
  },
  {
    id: 'lidarr',
    name: 'Lidarr',
    category: 'Media Automation',
    role: 'Music Automation',
    description:
      'Automates artist discographies and album releases into /data/media/music. Toggle off cleanly if you do not collect music.',
    defaultImage: 'lscr.io/linuxserver/lidarr:latest',
    defaultPort: 8686,
    containerPort: 8686,
    needsDataMount: true,
    configMountPath: '/config',
  },
  {
    id: 'books',
    name: 'Chaptarr / Books',
    category: 'Media Automation',
    role: 'eBooks & Audiobooks',
    description:
      'Since official Readarr retired in June 2025, defaults to Chaptarr (unified eBook + Audiobook fork with working metadata). Switchable to Bookshelf or patched Readarr.',
    defaultImage: 'chaptarr/chaptarr:latest',
    defaultPort: 8789,
    containerPort: 8789,
    needsDataMount: true,
    configMountPath: '/config',
  },
  {
    id: 'bazarr',
    name: 'Bazarr',
    category: 'Companion & Quality',
    role: 'Subtitle Automation',
    description:
      'Pairs with Sonarr and Radarr to download and sync multi-language subtitles automatically into your media folders.',
    defaultImage: 'lscr.io/linuxserver/bazarr:latest',
    defaultPort: 6767,
    containerPort: 6767,
    needsDataMount: true,
    configMountPath: '/config',
    recommendedWith: ['sonarr', 'radarr'],
  },
  {
    id: 'seerr',
    name: 'Seerr',
    category: 'Companion & Quality',
    role: 'Media Request Portal',
    description:
      'The unified successor to Jellyseerr and Overseerr. Gives household users a clean Netflix-style storefront to request movies & shows for Jellyfin.',
    defaultImage: 'ghcr.io/seerr-team/seerr:latest',
    defaultPort: 5055,
    containerPort: 5055,
    needsDataMount: false,
    configMountPath: '/app/config',
    recommendedWith: ['jellyfin', 'sonarr', 'radarr'],
  },
  {
    id: 'flaresolverr',
    name: 'FlareSolverr',
    category: 'Companion & Quality',
    role: 'Cloudflare Bypass Proxy',
    description:
      'Solves Cloudflare anti-bot challenges for Prowlarr so public and semi-private torrent indexers keep working reliably.',
    defaultImage: 'ghcr.io/flaresolverr/flaresolverr:latest',
    defaultPort: 8191,
    containerPort: 8191,
    needsDataMount: false,
    configMountPath: '/config',
    recommendedWith: ['prowlarr'],
  },
  {
    id: 'recyclarr',
    name: 'Recyclarr',
    category: 'Companion & Quality',
    role: 'TRaSH Guides Profile Sync',
    description:
      'Automatically syncs community-vetted TRaSH Guides Custom Formats and Quality Profiles into Sonarr and Radarr so releases avoid bloat or bad encodes.',
    defaultImage: 'ghcr.io/recyclarr/recyclarr:8',
    defaultPort: 0,
    containerPort: 0,
    needsDataMount: false,
    configMountPath: '/config',
    recommendedWith: ['sonarr', 'radarr'],
    notes: 'Runs on a cron schedule or via manual sync; pinned to v8 tag matching guide-backed TRaSH quality_profiles (no :latest tag exists on GHCR).',
  },
  {
    id: 'homepage',
    name: 'Dashboard Portal',
    category: 'Streaming & Ops',
    role: 'Unified Service Portal (Optional)',
    description:
      'Optional landing page unifying your media services. Choose between Homepage, Homarr, Heimdall, or Dashy—pre-wired to match your enabled ports.',
    defaultImage: 'ghcr.io/gethomepage/homepage:latest',
    defaultPort: 3010,
    containerPort: 3000,
    needsDataMount: false,
    configMountPath: '/app/config',
    notes: 'Switchable between Homepage, Homarr, Heimdall, and Dashy.',
  },
  {
    id: 'portainer',
    name: 'Portainer Management',
    category: 'Streaming & Ops',
    role: 'Docker UI or Remote Agent (Optional)',
    description:
      'Deploy a lightweight Portainer Agent to connect this stack to an existing Portainer instance, or launch a full Portainer CE web control plane.',
    defaultImage: 'portainer/agent:latest',
    defaultPort: 9001,
    containerPort: 9001,
    needsDataMount: false,
    configMountPath: '/data',
    notes: 'Agent listens on 9001; full Portainer CE uses HTTPS port 9443 (keeps 8000 free for Gluetun).',
  },
  {
    id: 'updater',
    name: 'Update Monitor',
    category: 'Streaming & Ops',
    role: 'Container Update Policy (Optional)',
    description:
      'Since containrrr/watchtower is archived, choose between safe manual updates, WUD update alerts, or the maintained nickfedor/watchtower fork.',
    defaultImage: 'getwud/wud:latest',
    defaultPort: 3005,
    containerPort: 3000,
    needsDataMount: false,
    configMountPath: '/store',
  },
];

export const BOOKS_ENGINE_OPTIONS: Record<
  BooksEngine,
  { label: string; image: string; badge: string; summary: string }
> = {
  chaptarr: {
    label: 'Chaptarr (Recommended)',
    image: 'chaptarr/chaptarr:latest',
    badge: 'Active Fork · eBooks + Audiobooks',
    summary:
      'Actively maintained Readarr successor handling both eBooks and audiobooks in one instance with a working metadata aggregator.',
  },
  bookshelf: {
    label: 'Bookshelf (Hardcover Fork)',
    image: 'ghcr.io/pennydreadful/bookshelf:hardcover',
    badge: 'Community Fork',
    summary:
      'Clean Readarr fork backed by Hardcover metadata without Servarr telemetry.',
  },
  'readarr-legacy': {
    label: 'Legacy Readarr (Develop)',
    image: 'lscr.io/linuxserver/readarr:develop',
    badge: 'Retired · Requires Proxy',
    summary:
      'Original Readarr container. Official metadata servers are offline; requires configuring api.bookinfo.pro in Development Settings.',
  },
};

export const DASHBOARD_ENGINE_OPTIONS: Record<
  DashboardEngine,
  {
    label: string;
    shortName: string;
    image: string;
    defaultPort: number;
    containerPort: number;
    summary: string;
  }
> = {
  homepage: {
    label: 'Homepage (YAML + Docker Widgets)',
    shortName: 'Homepage',
    image: 'ghcr.io/gethomepage/homepage:latest',
    defaultPort: 3010,
    containerPort: 3000,
    summary:
      'Fast, lightweight static-YAML portal with pre-generated services.yaml, settings.yaml, and Docker socket status integration (host port 3010).',
  },
  homarr: {
    label: 'Homarr (Drag-and-Drop + Arr Widgets)',
    shortName: 'Homarr',
    image: 'ghcr.io/homarr-labs/homarr:latest',
    defaultPort: 7575,
    containerPort: 7575,
    summary:
      'Modern GUI-editable dashboard with built-in Sonarr/Radarr/qBittorrent widgets and automatic SECRET_ENCRYPTION_KEY generation via install.sh.',
  },
  heimdall: {
    label: 'Heimdall (Classic App Launcher)',
    shortName: 'Heimdall',
    image: 'lscr.io/linuxserver/heimdall:latest',
    defaultPort: 8085,
    containerPort: 80,
    summary:
      'Minimal LinuxServer.io bookmark & status launcher with simple in-browser tile setup and PUID/PGID ownership.',
  },
  dashy: {
    label: 'Dashy (Pre-Wired conf.yml Portal)',
    shortName: 'Dashy',
    image: 'lissy93/dashy:latest',
    defaultPort: 4000,
    containerPort: 8080,
    summary:
      'Feature-rich customizable dashboard shipping with a pre-built dashy/conf.yml listing every enabled Arr, VPN, and streaming service.',
  },
};

export const PORTAINER_MODE_OPTIONS: Record<
  PortainerMode,
  {
    label: string;
    shortName: string;
    image: string;
    defaultPort: number;
    containerPort: number;
    summary: string;
  }
> = {
  agent: {
    label: 'Portainer Agent (Connect to Existing Portainer)',
    shortName: 'Portainer Agent',
    image: 'portainer/agent:latest',
    defaultPort: 9001,
    containerPort: 9001,
    summary:
      'Lightweight agent exposing this host Docker socket & volumes on port 9001 so your existing Portainer Server can manage the stack remotely.',
  },
  server: {
    label: 'Full Portainer CE (Fresh Standalone Install)',
    shortName: 'Portainer CE',
    image: 'portainer/portainer-ce:latest',
    defaultPort: 9443,
    containerPort: 9443,
    summary:
      'Complete Portainer Community Edition web UI on HTTPS port 9443 with persistent /data config storage (omits port 8000 so Gluetun remains conflict-free).',
  },
};

export const VPN_PROVIDER_PRESETS: VpnProviderPreset[] = [
  {
    id: 'protonvpn',
    name: 'ProtonVPN',
    supportedProtocols: ['wireguard', 'openvpn'],
    defaultProtocol: 'wireguard',
    supportsPortForwarding: true,
    setupHint:
      'In Proton Account -> Downloads -> WireGuard configuration, generate a GNU/Linux or Router config (enable NAT-PMP for Port Forwarding) and paste the .conf below.',
    protocolGuides: {
      wireguard: {
        portalPath: 'Proton Account -> Downloads -> WireGuard configuration -> GNU/Linux or Router',
        supportsConfPaste: true,
        steps: [
          'Open Downloads -> WireGuard configuration and choose GNU/Linux or Router as the platform.',
          'Optional: If you want automated torrent port forwarding, toggle NAT-PMP (Port Forwarding) ON before generating the config.',
          'Pick a country/server (paid Plus/Unlimited tier required for P2P + NAT-PMP) and click Create.',
          'Paste the generated .conf text into Quick Auto-Fill below, or copy PrivateKey and Address manually.',
        ],
        configMapping: [
          {
            sourceLine: '[Interface] PrivateKey',
            targetField: 'WIREGUARD_PRIVATE_KEY',
            status: 'required',
            note: '44-character secret key ending in "=". Never paste your Public Key.',
          },
          {
            sourceLine: '[Interface] Address',
            targetField: 'WIREGUARD_ADDRESSES',
            status: 'required',
            note: 'Usually 10.2.0.2/32 (IPv4 CIDR only).',
          },
          {
            sourceLine: '[Peer] PublicKey & Endpoint',
            targetField: 'Optional Handshake Tester only',
            status: 'optional',
            note: 'Gluetun routes automatically via SERVER_COUNTRIES, or keeps these for live UDP handshake testing.',
          },
          {
            sourceLine: 'DNS & AllowedIPs',
            targetField: 'Managed by Gluetun',
            status: 'auto',
            note: 'Gluetun handles internal DNS-over-TLS and kill-switch firewall rules.',
          },
        ],
        gotchas: [
          'Port forwarding only works if NAT-PMP was enabled when you created the WireGuard config in Proton.',
          'Do not enter your Proton Mail login password anywhere here—WireGuard only uses your generated PrivateKey.',
        ],
      },
      openvpn: {
        portalPath: 'Proton Account -> Account -> OpenVPN / IKEv2 username',
        supportsConfPaste: false,
        steps: [
          'In your Proton dashboard, open Account -> OpenVPN / IKEv2 username (do NOT use your Proton Mail login).',
          'Copy the dedicated OpenVPN Username into OPENVPN_USER and the Password into OPENVPN_PASSWORD.',
          'If enabling Port Forwarding, turn on Enable Gluetun VPN Port Forwarding below (Gluetun appends +pmp if needed).',
          'Optionally filter servers by SERVER_COUNTRIES (for example, Netherlands,Switzerland).',
        ],
        configMapping: [
          {
            sourceLine: 'OpenVPN / IKEv2 username',
            targetField: 'OPENVPN_USER',
            status: 'required',
            note: 'Dedicated OpenVPN service username, not your @proton.me email.',
          },
          {
            sourceLine: 'OpenVPN / IKEv2 password',
            targetField: 'OPENVPN_PASSWORD',
            status: 'required',
            note: 'Dedicated OpenVPN service password.',
          },
          {
            sourceLine: 'Download .ovpn files',
            targetField: 'Managed by Gluetun',
            status: 'auto',
            note: 'Gluetun includes Proton server profiles—you do not need to upload .ovpn files.',
          },
        ],
        gotchas: [
          'Your Proton web login email and password will fail authentication in OpenVPN mode.',
        ],
      },
    },
    fields: [
      {
        key: 'wireguardPrivateKey',
        label: 'WireGuard Private Key',
        envVar: 'WIREGUARD_PRIVATE_KEY',
        placeholder: 'e.g. aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcdef=',
        secret: true,
        required: true,
        protocols: ['wireguard'],
        helpText: 'From [Interface] PrivateKey in your Proton WireGuard .conf (NOT your Public Key).',
      },
      {
        key: 'wireguardAddresses',
        label: 'WireGuard Interface Address',
        envVar: 'WIREGUARD_ADDRESSES',
        placeholder: '10.2.0.2/32',
        required: true,
        protocols: ['wireguard'],
        helpText: 'From [Interface] Address in your Proton .conf (typically 10.2.0.2/32).',
      },
      {
        key: 'openvpnUser',
        label: 'OpenVPN / IKEv2 Username',
        envVar: 'OPENVPN_USER',
        placeholder: 'Proton OpenVPN service username',
        required: true,
        protocols: ['openvpn'],
        helpText: 'Found under Account -> OpenVPN / IKEv2 username (NOT your Proton email).',
      },
      {
        key: 'openvpnPassword',
        label: 'OpenVPN / IKEv2 Password',
        envVar: 'OPENVPN_PASSWORD',
        placeholder: 'Proton OpenVPN service password',
        secret: true,
        required: true,
        protocols: ['openvpn'],
        helpText: 'Found under Account -> OpenVPN / IKEv2 username.',
      },
      {
        key: 'serverCountries',
        label: 'Server Countries (Optional)',
        envVar: 'SERVER_COUNTRIES',
        placeholder: 'Netherlands,Switzerland',
        required: false,
        helpText: 'Comma-separated country names for automatic server selection.',
      },
    ],
  },
  {
    id: 'surfshark',
    name: 'Surfshark',
    supportedProtocols: ['wireguard', 'openvpn'],
    defaultProtocol: 'wireguard',
    supportsPortForwarding: false,
    setupHint:
      'In Surfshark Account -> VPN -> Manual setup -> Desktop or Mobile -> WireGuard, choose "I don\'t have a key pair" to generate a key & download the .conf, then paste it into Auto-Fill below.',
    protocolGuides: {
      wireguard: {
        portalPath: 'Surfshark Account -> VPN -> Manual setup -> Desktop or Mobile -> WireGuard',
        supportsConfPaste: true,
        steps: [
          'Go to VPN -> Manual setup -> Desktop or Mobile -> WireGuard and click Set up.',
          'Select "I don\'t have a key pair" so Surfshark generates both keys and shows your Private Key (or paste an existing Public Key under "I have a key pair").',
          'Click Choose a location, select a server, and download the .conf file (or keep the generated keys screen open).',
          'Paste the downloaded .conf into Quick Auto-Fill below—only PrivateKey and Address (10.14.0.2/16) are required by Gluetun.',
        ],
        configMapping: [
          {
            sourceLine: '[Interface] PrivateKey',
            targetField: 'WIREGUARD_PRIVATE_KEY',
            status: 'required',
            note: '44-character Private Key ending in "=". Do NOT paste the Public Key shown on Surfshark\'s key screen.',
          },
          {
            sourceLine: '[Interface] Address',
            targetField: 'WIREGUARD_ADDRESSES',
            status: 'required',
            note: 'Surfshark uses 10.14.0.2/16. If your .conf lists an IPv6 address after a comma, keep only 10.14.0.2/16.',
          },
          {
            sourceLine: '[Peer] PublicKey & Endpoint',
            targetField: 'Optional Handshake Tester only',
            status: 'optional',
            note: 'Gluetun uses Surfshark\'s built-in server directory + SERVER_COUNTRIES; kept here only for live handshake verification.',
          },
          {
            sourceLine: 'DNS & AllowedIPs',
            targetField: 'Managed by Gluetun',
            status: 'auto',
            note: 'Gluetun configures internal DNS and kill-switch routing automatically.',
          },
          {
            sourceLine: 'OpenVPN Username / Password',
            targetField: 'Do NOT enter for WireGuard',
            status: 'ignore',
            note: 'Surfshark\'s Manual Setup service credentials are only for the OpenVPN protocol.',
          },
        ],
        gotchas: [
          'If you chose "I have a key pair", Surfshark writes "PrivateKey = <insert private key>" in the .conf—replace that placeholder with your real private key.',
          'Surfshark hides the generated Private Key after you close the modal; save the .conf or key somewhere safe.',
          'Surfshark does not support VPN port forwarding.',
        ],
      },
      openvpn: {
        portalPath: 'Surfshark Account -> VPN -> Manual setup -> Router -> OpenVPN -> Credentials',
        supportsConfPaste: false,
        steps: [
          'Open VPN -> Manual setup -> Router -> OpenVPN and select the Credentials tab (not Locations).',
          'Copy the generated random Service Username into OPENVPN_USER and Service Password into OPENVPN_PASSWORD.',
          'Set SERVER_COUNTRIES (optional) so Gluetun selects servers in your preferred country.',
        ],
        configMapping: [
          {
            sourceLine: 'Manual setup -> Username',
            targetField: 'OPENVPN_USER',
            status: 'required',
            note: 'Random service username from the Credentials tab (NOT your email).',
          },
          {
            sourceLine: 'Manual setup -> Password',
            targetField: 'OPENVPN_PASSWORD',
            status: 'required',
            note: 'Random service password from the Credentials tab (NOT your login password).',
          },
          {
            sourceLine: '.ovpn config files (Locations tab)',
            targetField: 'Managed by Gluetun',
            status: 'auto',
            note: 'Gluetun bundles Surfshark\'s server list—you do not need to download .ovpn files.',
          },
          {
            sourceLine: 'WireGuard Key Pair',
            targetField: 'Not used in OpenVPN mode',
            status: 'ignore',
          },
        ],
        gotchas: [
          'Using your Surfshark account email and password will always fail with AUTH_FAILED.',
        ],
      },
    },
    fields: [
      {
        key: 'wireguardPrivateKey',
        label: 'WireGuard Private Key',
        envVar: 'WIREGUARD_PRIVATE_KEY',
        placeholder: '44-char PrivateKey from Surfshark .conf (ending in =)',
        secret: true,
        required: true,
        protocols: ['wireguard'],
        helpText: 'From [Interface] PrivateKey in your Surfshark .conf—do NOT paste the Public Key.',
      },
      {
        key: 'wireguardAddresses',
        label: 'WireGuard Interface Address',
        envVar: 'WIREGUARD_ADDRESSES',
        placeholder: '10.14.0.2/16',
        required: true,
        protocols: ['wireguard'],
        helpText: 'Surfshark default is 10.14.0.2/16 (from [Interface] Address, IPv4 CIDR only).',
      },
      {
        key: 'openvpnUser',
        label: 'Surfshark Service Username',
        envVar: 'OPENVPN_USER',
        placeholder: 'Manual setup -> OpenVPN -> Credentials username',
        required: true,
        protocols: ['openvpn'],
        helpText: 'Generated under VPN -> Manual setup -> OpenVPN -> Credentials (NOT your email).',
      },
      {
        key: 'openvpnPassword',
        label: 'Surfshark Service Password',
        envVar: 'OPENVPN_PASSWORD',
        placeholder: 'Manual setup -> OpenVPN -> Credentials password',
        secret: true,
        required: true,
        protocols: ['openvpn'],
        helpText: 'Separate random password from the OpenVPN Credentials tab.',
      },
      {
        key: 'serverCountries',
        label: 'Server Countries (Optional)',
        envVar: 'SERVER_COUNTRIES',
        placeholder: 'United States',
        required: false,
        helpText: 'Optional preferred country for Gluetun automatic server selection.',
      },
    ],
  },
  {
    id: 'nordvpn',
    name: 'NordVPN',
    supportedProtocols: ['wireguard', 'openvpn'],
    defaultProtocol: 'wireguard',
    supportsPortForwarding: false,
    setupHint:
      'NordVPN WireGuard (NordLynx) requires a 44-char nordlynx_private_key (via NordAccount Access Token). Prefer zero CLI steps? Switch the toggle above to OpenVPN and use Manual Setup Service Credentials.',
    protocolGuides: {
      wireguard: {
        portalPath: 'NordAccount -> Services -> NordVPN -> Access Tokens (Generate New Token)',
        supportsConfPaste: false,
        steps: [
          'NordVPN does not provide downloadable WireGuard .conf files in its dashboard.',
          'In NordAccount -> Services -> NordVPN -> Manual setup -> Access Token, generate a token, then run: curl -s -u token:YOUR_TOKEN https://api.nordvpn.com/v1/users/services/credentials',
          'Copy the 44-character "nordlynx_private_key" value from the JSON response into WIREGUARD_PRIVATE_KEY below.',
          'Prefer not to run a token command? Switch the protocol toggle above to OpenVPN to use your simple Service Username & Password.',
        ],
        configMapping: [
          {
            sourceLine: 'nordlynx_private_key (from token API)',
            targetField: 'WIREGUARD_PRIVATE_KEY',
            status: 'required',
            note: '44-character Base64 key ending in "=". Do NOT paste the raw hex Access Token here.',
          },
          {
            sourceLine: 'Interface IP, Peer PublicKey & Endpoint',
            targetField: 'Managed by Gluetun',
            status: 'auto',
            note: 'Gluetun uses 10.5.0.2/32 and picks NordLynx endpoints automatically via SERVER_COUNTRIES.',
          },
          {
            sourceLine: 'Service Username & Password',
            targetField: 'Only used in OpenVPN mode',
            status: 'ignore',
            note: 'Gluetun ignores OpenVPN service credentials when VPN_TYPE=wireguard.',
          },
        ],
        gotchas: [
          'Pasting your raw NordAccount Access Token (64 hex chars) into WIREGUARD_PRIVATE_KEY will fail—you must exchange it for nordlynx_private_key.',
          'NordVPN does not support port forwarding.',
        ],
      },
      openvpn: {
        portalPath: 'NordAccount -> Services -> NordVPN -> Set up manually -> Service credentials',
        supportsConfPaste: false,
        steps: [
          'Log into my.nordaccount.com -> Services -> NordVPN -> Manual setup -> Service credentials.',
          'Copy the random Service Username into OPENVPN_USER and Service Password into OPENVPN_PASSWORD.',
          'Optionally enter SERVER_COUNTRIES (for example, Canada or Netherlands).',
        ],
        configMapping: [
          {
            sourceLine: 'Service credentials -> Username',
            targetField: 'OPENVPN_USER',
            status: 'required',
            note: 'Random service username (never your NordAccount email).',
          },
          {
            sourceLine: 'Service credentials -> Password',
            targetField: 'OPENVPN_PASSWORD',
            status: 'required',
            note: 'Random service password.',
          },
          {
            sourceLine: '.ovpn server configs',
            targetField: 'Managed by Gluetun',
            status: 'auto',
            note: 'Gluetun manages NordVPN OpenVPN server selection automatically.',
          },
        ],
        gotchas: [
          'Your NordAccount email and login password will fail—always use the Manual Setup Service Credentials.',
        ],
      },
    },
    fields: [
      {
        key: 'wireguardPrivateKey',
        label: 'NordLynx WireGuard Private Key',
        envVar: 'WIREGUARD_PRIVATE_KEY',
        placeholder: '44-char nordlynx_private_key from Nord token API',
        secret: true,
        required: true,
        protocols: ['wireguard'],
        helpText: 'The 44-char Base64 nordlynx_private_key exchanged from a NordAccount Access Token.',
      },
      {
        key: 'openvpnUser',
        label: 'NordVPN Service Username',
        envVar: 'OPENVPN_USER',
        placeholder: 'Service credentials username (not email)',
        required: true,
        protocols: ['openvpn'],
        helpText: 'NordAccount -> Services -> NordVPN -> Set up manually -> Service credentials.',
      },
      {
        key: 'openvpnPassword',
        label: 'NordVPN Service Password',
        envVar: 'OPENVPN_PASSWORD',
        placeholder: 'Service credentials password',
        secret: true,
        required: true,
        protocols: ['openvpn'],
        helpText: 'Service credentials password (NOT your NordAccount login password).',
      },
      {
        key: 'serverCountries',
        label: 'Server Countries (Optional)',
        envVar: 'SERVER_COUNTRIES',
        placeholder: 'Canada',
        required: false,
        helpText: 'Optional country filter for NordVPN server selection.',
      },
    ],
  },
  {
    id: 'mullvad',
    name: 'Mullvad',
    supportedProtocols: ['wireguard', 'openvpn'],
    defaultProtocol: 'wireguard',
    supportsPortForwarding: false,
    setupHint:
      'Download a WireGuard .conf from Mullvad Account -> WireGuard configuration and paste it into Auto-Fill below (or enter your 16-digit account ID in OpenVPN mode).',
    protocolGuides: {
      wireguard: {
        portalPath: 'Mullvad Account -> Manage devices / WireGuard configuration',
        supportsConfPaste: true,
        steps: [
          'Log into mullvad.net with your 16-digit account number and open WireGuard configuration.',
          'Generate a new key pair (or choose an existing device) and download the .conf file for any server.',
          'Paste the downloaded .conf into Quick Auto-Fill below—ArrStack Studio keeps your PrivateKey and IPv4 Address (10.64.x.x/32).',
        ],
        configMapping: [
          {
            sourceLine: '[Interface] PrivateKey',
            targetField: 'WIREGUARD_PRIVATE_KEY',
            status: 'required',
            note: '44-character secret key ending in "=".',
          },
          {
            sourceLine: '[Interface] Address',
            targetField: 'WIREGUARD_ADDRESSES',
            status: 'required',
            note: 'IPv4 /32 only (for example 10.64.12.34/32). Strip the ", fc00:..." IPv6 part if shown.',
          },
          {
            sourceLine: '[Peer] PublicKey & Endpoint',
            targetField: 'Optional Handshake Tester only',
            status: 'optional',
            note: 'Gluetun routes via SERVER_COUNTRIES / SERVER_CITIES automatically.',
          },
          {
            sourceLine: 'DNS & AllowedIPs',
            targetField: 'Managed by Gluetun',
            status: 'auto',
          },
        ],
        gotchas: [
          'Mullvad allows up to 5 WireGuard keys per account; revoking the device in Mullvad\'s portal breaks this container.',
          'Mullvad discontinued port forwarding in 2023—use ProtonVPN, PIA, or AirVPN if you need port forwarding.',
        ],
      },
      openvpn: {
        portalPath: 'Mullvad Account -> Account Number (16 digits)',
        supportsConfPaste: false,
        steps: [
          'Copy your 16-digit Mullvad Account Number (without spaces or dashes).',
          'Paste it into OPENVPN_USER below—no password is required (Gluetun fills "m" automatically).',
          'Optionally set SERVER_CITIES (for example Zurich,Stockholm).',
        ],
        configMapping: [
          {
            sourceLine: '16-digit Account Number',
            targetField: 'OPENVPN_USER',
            status: 'required',
            note: 'Digits only, no spaces.',
          },
          {
            sourceLine: 'Password',
            targetField: 'Managed by Gluetun',
            status: 'auto',
            note: 'Mullvad OpenVPN uses a fixed dummy password handled by Gluetun.',
          },
        ],
        gotchas: [
          'Make sure your Mullvad account has active time remaining.',
        ],
      },
    },
    fields: [
      {
        key: 'wireguardPrivateKey',
        label: 'WireGuard Private Key',
        envVar: 'WIREGUARD_PRIVATE_KEY',
        placeholder: 'Mullvad WireGuard PrivateKey',
        secret: true,
        required: true,
        protocols: ['wireguard'],
        helpText: 'From [Interface] PrivateKey in your Mullvad WireGuard .conf.',
      },
      {
        key: 'wireguardAddresses',
        label: 'WireGuard Interface Address',
        envVar: 'WIREGUARD_ADDRESSES',
        placeholder: '10.64.x.x/32',
        required: true,
        protocols: ['wireguard'],
        helpText: 'Assigned IPv4/32 from your Mullvad key (omit any fc00:: IPv6 address).',
      },
      {
        key: 'openvpnUser',
        label: 'Mullvad Account Number',
        envVar: 'OPENVPN_USER',
        placeholder: '16-digit account number (no spaces)',
        required: true,
        protocols: ['openvpn'],
        helpText: 'Your 16-digit Mullvad account ID (no password required).',
      },
      {
        key: 'serverCities',
        label: 'Server Cities (Optional)',
        envVar: 'SERVER_CITIES',
        placeholder: 'Zurich,Stockholm',
        required: false,
        helpText: 'Optional city filter for lowest latency.',
      },
    ],
  },
  {
    id: 'pia',
    name: 'Private Internet Access (PIA)',
    supportedProtocols: ['openvpn', 'wireguard'],
    defaultProtocol: 'openvpn',
    supportsPortForwarding: true,
    setupHint:
      'PIA is unique: BOTH OpenVPN and WireGuard use your standard PIA p-username (p1234567) and password—Gluetun negotiates PIA WireGuard keys and port forwarding automatically.',
    protocolGuides: {
      wireguard: {
        portalPath: 'PIA Client Control Panel -> Account Username (p1234567) & Password',
        supportsConfPaste: false,
        steps: [
          'PIA does not use manual WireGuard .conf files—Gluetun logs into PIA\'s API using your standard PIA username and password to generate WireGuard keys automatically.',
          'Enter your p-prefixed username (for example p1234567) in OPENVPN_USER and your PIA password in OPENVPN_PASSWORD.',
          'If using Port Forwarding, choose a non-US region in SERVER_REGIONS (such as CA Toronto or Netherlands) and check Enable Gluetun VPN Port Forwarding below.',
        ],
        configMapping: [
          {
            sourceLine: 'PIA Username (p1234567)',
            targetField: 'OPENVPN_USER',
            status: 'required',
            note: 'Even in WireGuard mode, Gluetun uses OPENVPN_USER to request a PIA WireGuard token.',
          },
          {
            sourceLine: 'PIA Account Password',
            targetField: 'OPENVPN_PASSWORD',
            status: 'required',
          },
          {
            sourceLine: 'WireGuard Keys & Interface IP',
            targetField: 'Managed by Gluetun',
            status: 'auto',
            note: 'Negotiated and rotated automatically by Gluetun at container startup.',
          },
          {
            sourceLine: 'Port Forwarding Token',
            targetField: 'Managed by Gluetun',
            status: 'auto',
            note: 'Enable the checkbox below to forward a port into qBittorrent automatically.',
          },
        ],
        gotchas: [
          'PIA US server regions do NOT support port forwarding—pick CA Toronto, Netherlands, Switzerland, or another non-US region.',
          'Use your p1234567 username, never your billing email address.',
        ],
      },
      openvpn: {
        portalPath: 'PIA Client Control Panel -> Account Username (p1234567) & Password',
        supportsConfPaste: false,
        steps: [
          'Enter your standard p-prefixed PIA username and account password below.',
          'Set SERVER_REGIONS (choose a non-US region if enabling Port Forwarding).',
        ],
        configMapping: [
          {
            sourceLine: 'PIA Username (p1234567)',
            targetField: 'OPENVPN_USER',
            status: 'required',
          },
          {
            sourceLine: 'PIA Account Password',
            targetField: 'OPENVPN_PASSWORD',
            status: 'required',
          },
          {
            sourceLine: '.ovpn server configs',
            targetField: 'Managed by Gluetun',
            status: 'auto',
          },
        ],
        gotchas: [
          'PIA US server regions do NOT support port forwarding.',
        ],
      },
    },
    fields: [
      {
        key: 'openvpnUser',
        label: 'PIA Username',
        envVar: 'OPENVPN_USER',
        placeholder: 'p1234567',
        required: true,
        helpText: 'Your PIA p-prefixed username (used by Gluetun for both WireGuard & OpenVPN).',
      },
      {
        key: 'openvpnPassword',
        label: 'PIA Password',
        envVar: 'OPENVPN_PASSWORD',
        placeholder: 'PIA password',
        secret: true,
        required: true,
        helpText: 'Your PIA account password.',
      },
      {
        key: 'serverRegions',
        label: 'Server Regions',
        envVar: 'SERVER_REGIONS',
        placeholder: 'CA Toronto,Netherlands',
        required: false,
        helpText: 'Choose a port-forwarding capable region (outside US) for best seeding.',
      },
    ],
  },
  {
    id: 'airvpn',
    name: 'AirVPN',
    supportedProtocols: ['wireguard'],
    defaultProtocol: 'wireguard',
    supportsPortForwarding: true,
    setupHint:
      'Generate a Linux WireGuard config in AirVPN Client Area -> Config Generator and paste it into Auto-Fill below (requires PrivateKey, PresharedKey & Address). Need AirVPN OpenVPN? Use the Custom OpenVPN (.ovpn) preset.',
    protocolGuides: {
      wireguard: {
        portalPath: 'AirVPN Client Area -> Config Generator -> Linux -> WireGuard',
        supportsConfPaste: true,
        steps: [
          'Open Client Area -> Config Generator, select Linux, check WireGuard, pick a server/country, and click Generate.',
          'Paste the downloaded .conf into Quick Auto-Fill below—AirVPN requires PrivateKey, PresharedKey, and Address.',
          'For Port Forwarding, reserve a static port in AirVPN Client Area -> Forwarded Ports and enter that port as qBittorrent Torrent Listen Port on the right.',
        ],
        configMapping: [
          {
            sourceLine: '[Interface] PrivateKey',
            targetField: 'WIREGUARD_PRIVATE_KEY',
            status: 'required',
          },
          {
            sourceLine: '[Interface] Address',
            targetField: 'WIREGUARD_ADDRESSES',
            status: 'required',
            note: 'IPv4 CIDR from [Interface] Address (for example 10.128.x.x/32).',
          },
          {
            sourceLine: '[Peer] PresharedKey',
            targetField: 'WIREGUARD_PRESHARED_KEY',
            status: 'required',
            note: 'Required by AirVPN—included in every AirVPN WireGuard .conf file.',
          },
          {
            sourceLine: '[Peer] PublicKey & Endpoint',
            targetField: 'Optional Handshake Tester only',
            status: 'optional',
            note: 'Gluetun routes automatically via SERVER_COUNTRIES, or keep these to test a live UDP handshake.',
          },
        ],
        gotchas: [
          'Do not leave WIREGUARD_PRESHARED_KEY empty—AirVPN WireGuard handshakes drop without it.',
          'AirVPN uses static forwarded ports configured in Client Area rather than NAT-PMP dynamic rotation.',
          'If you specifically need AirVPN OpenVPN (which uses embedded TLS certificates), choose the Custom OpenVPN (.ovpn) preset instead.',
        ],
      },
    },
    fields: [
      {
        key: 'wireguardPrivateKey',
        label: 'WireGuard Private Key',
        envVar: 'WIREGUARD_PRIVATE_KEY',
        placeholder: 'AirVPN WireGuard PrivateKey',
        secret: true,
        required: true,
        protocols: ['wireguard'],
        helpText: 'From [Interface] PrivateKey in AirVPN Config Generator.',
      },
      {
        key: 'wireguardPresharedKey',
        label: 'WireGuard Preshared Key',
        envVar: 'WIREGUARD_PRESHARED_KEY',
        placeholder: 'AirVPN PresharedKey',
        secret: true,
        required: true,
        protocols: ['wireguard'],
        helpText: 'Required by AirVPN—from [Peer] PresharedKey in your .conf.',
      },
      {
        key: 'wireguardAddresses',
        label: 'WireGuard Interface Address',
        envVar: 'WIREGUARD_ADDRESSES',
        placeholder: '10.128.x.x/32',
        required: true,
        protocols: ['wireguard'],
        helpText: 'IPv4 Address from [Interface] Address in your AirVPN .conf.',
      },
      {
        key: 'serverCountries',
        label: 'Server Countries (Optional)',
        envVar: 'SERVER_COUNTRIES',
        placeholder: 'Netherlands',
        required: false,
        helpText: 'Optional preferred country.',
      },
    ],
  },
  {
    id: 'custom-wireguard',
    name: 'Custom WireGuard (.conf)',
    supportedProtocols: ['wireguard'],
    defaultProtocol: 'wireguard',
    supportsPortForwarding: false,
    setupHint:
      'Works with any WireGuard provider or self-hosted server. Paste your entire .conf below to map [Interface] and [Peer] lines into all required Gluetun variables.',
    protocolGuides: {
      wireguard: {
        portalPath: 'Any VPN Provider Portal -> Export / Download WireGuard .conf',
        supportsConfPaste: true,
        steps: [
          'Download a WireGuard .conf file for a single VPN server from your provider.',
          'Paste the full .conf text into Quick Auto-Fill below to populate all [Interface] and [Peer] variables at once.',
          'Click Test VPN Connection below to run a real WireGuard handshake against your Endpoint and verify your keys.',
        ],
        configMapping: [
          {
            sourceLine: '[Interface] PrivateKey',
            targetField: 'WIREGUARD_PRIVATE_KEY',
            status: 'required',
            note: 'Your 44-char client secret key.',
          },
          {
            sourceLine: '[Interface] Address',
            targetField: 'WIREGUARD_ADDRESSES',
            status: 'required',
            note: 'IPv4 CIDR (for example 10.0.0.2/32). Strip IPv6 addresses if listed.',
          },
          {
            sourceLine: '[Peer] PublicKey',
            targetField: 'WIREGUARD_PUBLIC_KEY',
            status: 'required',
            note: 'The VPN server\'s 44-char public key.',
          },
          {
            sourceLine: '[Peer] PresharedKey',
            targetField: 'WIREGUARD_PRESHARED_KEY',
            status: 'optional',
            note: 'Include if present in your .conf; omit if your provider doesn\'t use one.',
          },
          {
            sourceLine: '[Peer] Endpoint (host:port)',
            targetField: 'WIREGUARD_ENDPOINT_IP & _PORT',
            status: 'required',
            note: 'Split at the colon into IP/host and UDP port (usually 51820).',
          },
          {
            sourceLine: 'DNS, AllowedIPs, MTU',
            targetField: 'Managed by Gluetun',
            status: 'auto',
          },
        ],
        gotchas: [
          'Unlike built-in brand presets, Custom WireGuard requires the server PublicKey, Endpoint IP, and Endpoint Port because Gluetun has no server list for "custom".',
        ],
      },
    },
    fields: [
      {
        key: 'wireguardPrivateKey',
        label: 'Interface PrivateKey',
        envVar: 'WIREGUARD_PRIVATE_KEY',
        placeholder: 'Base64 PrivateKey (44 chars ending in =)',
        secret: true,
        required: true,
        helpText: 'From [Interface] PrivateKey in your .conf file.',
      },
      {
        key: 'wireguardAddresses',
        label: 'Interface Address',
        envVar: 'WIREGUARD_ADDRESSES',
        placeholder: '10.0.0.2/32',
        required: true,
        helpText: 'From [Interface] Address in your .conf file (IPv4 CIDR).',
      },
      {
        key: 'wireguardPublicKey',
        label: 'Peer PublicKey',
        envVar: 'WIREGUARD_PUBLIC_KEY',
        placeholder: 'Base64 server PublicKey (44 chars ending in =)',
        required: true,
        helpText: 'From [Peer] PublicKey in your .conf file.',
      },
      {
        key: 'wireguardPresharedKey',
        label: 'Peer PresharedKey (Optional)',
        envVar: 'WIREGUARD_PRESHARED_KEY',
        placeholder: 'Optional 44-char PresharedKey',
        secret: true,
        required: false,
        helpText: 'Only needed if [Peer] PresharedKey appears in your .conf file.',
      },
      {
        key: 'wireguardEndpointIp',
        label: 'Peer Endpoint IP / Host',
        envVar: 'WIREGUARD_ENDPOINT_IP',
        placeholder: '198.51.100.10',
        required: true,
        helpText: 'Host/IP portion of [Peer] Endpoint (before the colon).',
      },
      {
        key: 'wireguardEndpointPort',
        label: 'Peer Endpoint Port',
        envVar: 'WIREGUARD_ENDPOINT_PORT',
        placeholder: '51820',
        required: true,
        helpText: 'UDP port portion of [Peer] Endpoint (after the colon, usually 51820).',
      },
    ],
  },
  {
    id: 'custom-openvpn',
    name: 'Custom OpenVPN (.ovpn)',
    supportedProtocols: ['openvpn'],
    defaultProtocol: 'openvpn',
    supportsPortForwarding: false,
    setupHint:
      'Place your .ovpn file at ${CONFIG_DIR}/gluetun/custom.ovpn on your Docker host before running install.sh, and supply OPENVPN_USER / OPENVPN_PASSWORD only if your profile prompts for login.',
    protocolGuides: {
      openvpn: {
        portalPath: 'Any VPN Provider Portal -> Download OpenVPN (.ovpn) Profile',
        supportsConfPaste: false,
        steps: [
          'Download a UDP .ovpn profile from your provider (with certificates embedded inline if possible).',
          'Before starting the stack, copy that file to ${CONFIG_DIR}/gluetun/custom.ovpn on your host (mapped inside Gluetun as /gluetun/custom.ovpn).',
          'If your .ovpn uses auth-user-pass, enter OPENVPN_USER and OPENVPN_PASSWORD below; leave them blank if authentication uses embedded client certificates only.',
        ],
        configMapping: [
          {
            sourceLine: 'Downloaded .ovpn file on host',
            targetField: 'OPENVPN_CUSTOM_CONFIG (/gluetun/custom.ovpn)',
            status: 'required',
            note: 'Place at ${CONFIG_DIR}/gluetun/custom.ovpn on your host.',
          },
          {
            sourceLine: 'Service Username (if auth-user-pass)',
            targetField: 'OPENVPN_USER',
            status: 'optional',
            note: 'Only needed if your .ovpn profile prompts for username/password.',
          },
          {
            sourceLine: 'Service Password (if auth-user-pass)',
            targetField: 'OPENVPN_PASSWORD',
            status: 'optional',
            note: 'Leave blank if your .ovpn embeds client keys/certs.',
          },
        ],
        gotchas: [
          'Make sure external ca.crt / ta.key references inside custom.ovpn are either embedded inline (<ca>...</ca>) or copied alongside custom.ovpn in ${CONFIG_DIR}/gluetun/.',
        ],
      },
    },
    fields: [
      {
        key: 'customOvpnPath',
        label: 'Container Path to .ovpn',
        envVar: 'OPENVPN_CUSTOM_CONFIG',
        placeholder: '/gluetun/custom.ovpn',
        required: true,
        helpText: 'Mapped automatically from ${CONFIG_DIR}/gluetun/custom.ovpn.',
      },
      {
        key: 'openvpnUser',
        label: 'OpenVPN Username (Optional)',
        envVar: 'OPENVPN_USER',
        placeholder: 'Username if required by .ovpn',
        required: false,
        helpText: 'Leave blank if auth certificates are embedded in the .ovpn file.',
      },
      {
        key: 'openvpnPassword',
        label: 'OpenVPN Password (Optional)',
        envVar: 'OPENVPN_PASSWORD',
        placeholder: 'Password if required',
        secret: true,
        required: false,
        helpText: 'Leave blank if not required.',
      },
    ],
  },
];

export const PROWLARR_INDEXER_PRESETS: IndexerPreset[] = [
  {
    id: 'internetarchive',
    name: 'Internet Archive',
    definitionName: 'internetarchive',
    categories: ['Movies', 'TV', 'Music', 'Books', 'Software'],
    contentScope: 'Pure Public Domain / FOSS',
    legalExamples: 'Public domain films, LibriVox audio, Project Gutenberg books, open-source software',
    privacy: 'Public',
    requiresFlareSolverr: false,
    description:
      'Non-profit digital library offering millions of verified public-domain films, audio, books, and open software.',
  },
  {
    id: 'linuxtracker',
    name: 'LinuxTracker',
    definitionName: 'linuxtracker',
    categories: ['Software'],
    contentScope: 'Pure Public Domain / FOSS',
    legalExamples: 'Ubuntu, Debian, Fedora, Arch, BSD, and open-source OS ISOs',
    privacy: 'Public',
    requiresFlareSolverr: false,
    description:
      'Dedicated public tracker strictly for Linux distributions, BSD releases, and free open-source OS images.',
  },
  {
    id: '1337x',
    name: '1337x',
    definitionName: '1337x',
    categories: ['Movies', 'TV', 'Music', 'Software'],
    contentScope: 'General / Multi-Purpose (Includes Legal)',
    legalExamples: 'Linux ISOs, open-source utilities, Creative Commons docs, general user-selected releases',
    privacy: 'Public',
    requiresFlareSolverr: true,
    description:
      'Broad public index hosting Linux distributions, freeware, and Creative Commons media alongside general releases.',
  },
  {
    id: 'thepiratebay',
    name: 'The Pirate Bay',
    definitionName: 'thepiratebay',
    categories: ['Movies', 'TV', 'Music', 'Books', 'Software'],
    contentScope: 'General / Multi-Purpose (Includes Legal)',
    legalExamples: 'Creative Commons audio/video, open-source ISOs, 3D-printable Physibles',
    privacy: 'Public',
    requiresFlareSolverr: false,
    description:
      'Long-running general index including Creative Commons works, Linux ISOs, and open 3D-printable models.',
  },
  {
    id: 'limetorrents',
    name: 'LimeTorrents',
    definitionName: 'limetorrents',
    categories: ['Movies', 'TV', 'Music', 'Books', 'Software'],
    contentScope: 'General / Multi-Purpose (Includes Legal)',
    legalExamples: 'Freeware, Linux ISOs, public-domain ebooks, general media',
    privacy: 'Public',
    requiresFlareSolverr: true,
    description:
      'General public directory covering open-source software, ebooks, documentaries, and media.',
  },
  {
    id: 'knaben',
    name: 'Knaben',
    definitionName: 'knaben',
    categories: ['Movies', 'TV', 'Music', 'Books', 'Software'],
    contentScope: 'General / Multi-Purpose (Includes Legal)',
    legalExamples: 'Aggregated open-source software, public domain media, general indexes',
    privacy: 'Public',
    requiresFlareSolverr: false,
    description:
      'Multi-source public aggregator helpful as a resilient fallback index in Prowlarr.',
  },
  {
    id: 'nyaasi',
    name: 'Nyaa.si',
    definitionName: 'nyaasi',
    categories: ['Anime', 'TV', 'Movies', 'Music', 'Books', 'Software'],
    contentScope: 'General / Multi-Purpose (Includes Legal)',
    legalExamples: 'Indie doujinshi, Creative Commons soundtracks, open visual novels, anime',
    privacy: 'Public',
    requiresFlareSolverr: false,
    description:
      'Primary public index for independent doujin works, Creative Commons audio, software, and anime.',
  },
  {
    id: 'rutracker',
    name: 'RuTracker',
    definitionName: 'rutracker',
    categories: ['Music', 'Books', 'Software', 'Movies', 'TV'],
    contentScope: 'General / Multi-Purpose (Includes Legal)',
    legalExamples: 'Public-domain classical/folk lossless audio, open textbooks, FOSS distributions',
    privacy: 'Semi-Private',
    requiresFlareSolverr: true,
    requiresAuth: true,
    description:
      'Curated archive rich in lossless classical/public-domain recordings, technical books, and FOSS. Requires entering your RuTracker account login inside Prowlarr WebUI -> Indexers.',
  },
];

export const TRASH_PROFILE_OPTIONS: TrashProfileOption[] = [
  {
    id: 'sonarr-web-1080p',
    app: 'sonarr',
    name: 'WEB-1080p (Recommended)',
    templateId: '72dae194fc92bf828f32cde7744e51a1',
    description: 'Balanced 1080p streaming rips, penalizes bloated or poor-quality groups.',
  },
  {
    id: 'sonarr-web-2160p',
    app: 'sonarr',
    name: 'WEB-2160p (4K HDR/DV)',
    templateId: 'c4cadd6b35b95f62c3d47a408e53e2f7',
    description: 'Prioritizes 4K HDR10/Dolby Vision streaming releases with clean fallback.',
  },
  {
    id: 'sonarr-anime-1080p',
    app: 'sonarr',
    name: 'Anime Remux-1080p',
    templateId: '20e0fc959f1f1704bed501f23bdae76f',
    description: 'TRaSH Anime custom formats prioritizing SeaDex/Fansub dual-audio releases.',
  },
  {
    id: 'radarr-hd-bluray-web',
    app: 'radarr',
    name: 'HD Bluray + WEB (Recommended)',
    templateId: 'd1d67249d3890e49bc12e275d989a7e9',
    description: 'Clean 1080p Bluray & WEB-DL hierarchy with x265/low-quality safeguards.',
  },
  {
    id: 'radarr-uhd-bluray-web',
    app: 'radarr',
    name: 'UHD Bluray + WEB (4K)',
    templateId: '64fb5f9858489bdac2af690e27c8f42f',
    description: 'Balanced 4K encodes and WEB-DLs without 70GB full disc remuxes.',
  },
  {
    id: 'radarr-remux-2160p',
    app: 'radarr',
    name: 'Remux + WEB 2160p',
    templateId: 'fd161a61e3ab826d3a22d53f935696dd',
    description: 'Uncompressed 4K Remux priority for home theater setups with large drives.',
  },
];

export const INDEXER_BUNDLE_PRESETS: Array<{
  id: string;
  label: string;
  description: string;
  indexerIds: string[];
}> = [
  {
    id: 'all',
    label: 'All Public (No-Login)',
    description: 'Enable all 7 active no-login public indexers verified in Prowlarr',
    indexerIds: PROWLARR_INDEXER_PRESETS.filter((p) => !p.requiresAuth).map((p) => p.id),
  },
  {
    id: 'balanced',
    label: 'Recommended Starter',
    description: 'Clean mix of active public-domain and broad general indexes',
    indexerIds: ['linuxtracker', 'knaben', 'thepiratebay', '1337x', 'limetorrents'],
  },
  {
    id: 'pure-legal',
    label: 'Pure FOSS & Public Domain',
    description: 'Strictly verified open-source & public-domain archives',
    indexerIds: ['internetarchive', 'linuxtracker'],
  },
  {
    id: 'movies-tv',
    label: 'Movies & TV',
    description: 'General video-focused public trackers & fallback meta-search',
    indexerIds: ['internetarchive', '1337x', 'thepiratebay', 'limetorrents', 'knaben'],
  },
  {
    id: 'anime',
    label: 'Anime',
    description: 'Anime-first indexers led by Nyaa.si + general mirrors',
    indexerIds: ['nyaasi', '1337x', 'knaben', 'limetorrents'],
  },
  {
    id: 'music-books',
    label: 'Music & Books',
    description: 'Audio, lossless archives, ebooks & spoken-word collections (RuTracker requires login)',
    indexerIds: ['internetarchive', 'thepiratebay', 'knaben', 'limetorrents', 'rutracker'],
  },
  {
    id: 'none',
    label: 'Clear All',
    description: 'Deselect all presets (use manual Torznab only)',
    indexerIds: [],
  },
];

export const DEFAULT_STACK_CONFIG: StackConfig = {
  stackName: 'arrstack',
  stackMode: 'full-stack',
  existingStackHost: 'localhost',
  deploymentMode: 'bundle',
  automationDepth: 'full-api-wire',
  host: {
    os: 'linux',
    puid: 1000,
    pgid: 1000,
    umask: '002',
    timezone: 'America/New_York',
    configDir: '/srv/arrstack/config',
    dataDir: '/srv/arrstack/data',
    storageMode: 'unified',
    separateAnimeFolders: false,
    splitPaths: {
      torrentsDir: '/mnt/nvme/torrents',
      tvDir: '/mnt/tank/media/tv',
      animeTvDir: '/mnt/tank/media/anime',
      moviesDir: '/mnt/tank/media/movies',
      animeMoviesDir: '/mnt/tank/media/anime-movies',
      musicDir: '/mnt/tank/media/music',
      booksDir: '/mnt/tank/media/books',
    },
    requireExternalMountCheck: false,
    proxmoxLxcId: '105',
    proxmoxLxcHostname: 'arrstack',
    proxmoxLxcStorage: 'local-lvm',
    proxmoxBridge: 'vmbr0',
    proxmoxZfsHostPath: '/tank/data',
    proxmoxLxcCores: 4,
    proxmoxLxcMemoryMb: 4096,
    proxmoxLxcSwapMb: 512,
    proxmoxLxcDiskGb: 24,
    proxmoxLxcStartOnBoot: true,
    proxmoxIpMode: 'dhcp',
    proxmoxStaticIp: '',
    proxmoxGateway: '',
    proxmoxDnsServer: '',
    proxmoxSearchDomain: '',
    proxmoxVlanTag: '',
    proxmoxIpv6Mode: 'none',
    proxmoxMacAddress: '',
    proxmoxMtu: '',
    proxmoxFirewall: false,
    proxmoxUnprivileged: true,
    proxmoxFeatureNesting: true,
    proxmoxFeatureKeyctl: true,
    proxmoxFeatureFuse: false,
    proxmoxRootPassword: '',
    proxmoxCreateSudoUser: true,
    proxmoxUsername: 'arrstack',
    proxmoxUserPassword: '',
    proxmoxEnableSsh: true,
    proxmoxSshPublicKey: '',
    proxmoxLocale: 'en_US.UTF-8',
    proxmoxTags: 'arrstack,docker,media',
    zfsPoolName: 'tank',
    customBindMounts: [],
    networkName: 'arrstack_net',
  },
  services: {
    gluetun: { enabled: true, port: 8000, imageTag: 'latest' },
    qbittorrent: { enabled: true, port: 8080, imageTag: 'latest' },
    prowlarr: { enabled: true, port: 9696, imageTag: 'latest' },
    sonarr: { enabled: true, port: 8989, imageTag: 'latest' },
    radarr: { enabled: true, port: 7878, imageTag: 'latest' },
    lidarr: { enabled: true, port: 8686, imageTag: 'latest' },
    books: { enabled: true, port: 8789, imageTag: 'latest' },
    bazarr: { enabled: true, port: 6767, imageTag: 'latest' },
    seerr: { enabled: true, port: 5055, imageTag: 'latest' },
    flaresolverr: { enabled: true, port: 8191, imageTag: 'latest' },
    recyclarr: { enabled: true, port: 0, imageTag: '8' },
    jellyfin: { enabled: true, port: 8096, imageTag: 'latest' },
    homepage: { enabled: true, port: 3010, imageTag: 'latest' },
    portainer: { enabled: false, port: 9001, imageTag: 'latest' },
    updater: { enabled: false, port: 3005, imageTag: 'latest' },
  },
  booksEngine: 'chaptarr',
  dashboardEngine: 'homepage',
  dashboardMode: 'new-container',
  existingDashboardNetwork: '',
  portainerMode: 'agent',
  portainerAgentSecret: '',
  updatePolicy: 'manual',
  vpn: {
    provider: 'protonvpn',
    protocol: 'wireguard',
    credentials: {
      wireguardPrivateKey: '',
      wireguardAddresses: '10.2.0.2/32',
      wireguardPublicKey: '',
      wireguardPresharedKey: '',
      wireguardEndpointIp: '',
      wireguardEndpointPort: '51820',
      openvpnUser: '',
      openvpnPassword: '',
      serverCountries: 'Netherlands,Switzerland',
      serverCities: '',
      serverRegions: 'Netherlands',
      portForwarding: false,
      autoSyncPortForwarding: true,
      customOvpnPath: '/gluetun/custom.ovpn',
    },
  },
  qbittorrent: {
    username: 'admin',
    password: 'changeme-arrstack',
    torrentPort: 6881,
    seedingPolicy: 'limits',
    seedRatioLimit: 2.0,
    seedTimeLimitMinutes: 10080,
    seedLimitAction: 0,
    maxActiveDownloads: 5,
    bindVpnInterface: true,
  },
  prowlarr: {
    selectedIndexers: ['linuxtracker', 'knaben', 'thepiratebay', 'nyaasi'],
    customTorznab: [],
  },
  recyclarr: {
    sonarrProfiles: ['sonarr-web-1080p'],
    radarrProfiles: ['radarr-hd-bluray-web'],
    syncSchedule: 'daily',
  },
  jellyfin: {
    hwAccel: 'none',
    publishedServerUrl: '',
  },
  remoteAccess: {
    mode: 'lan-only',
    domain: 'media.home.arpa',
    caddyHttpPort: 80,
    caddyHttpsPort: 443,
    tailscaleHostname: 'arrstack',
  },
  homepage: {
    title: 'Home Media Stack',
  },
  monitoring: {
    remoteProbeUrl: '',
    autoRefresh: false,
    webhookProvider: 'none',
    webhookUrl: '',
    notifyOnUnhealthy: true,
    notifyOnVpnLeak: true,
  },
};

export function createPresetConfig(
  preset: 'full-suite' | 'movies-tv-starter' | 'minimal-core' | 'dashboard-only' | 'test-sandbox',
): StackConfig {
  const base: StackConfig = safeClone(DEFAULT_STACK_CONFIG);

  if (preset === 'dashboard-only') {
    base.stackMode = 'dashboard-only';
    base.dashboardMode = 'existing-dashboard';
    base.services.homepage.enabled = true;
    return base;
  }

  if (preset === 'movies-tv-starter') {
    base.services.lidarr.enabled = false;
    base.services.books.enabled = false;
    base.services.homepage.enabled = true;
    return base;
  }

  if (preset === 'minimal-core') {
    base.services.lidarr.enabled = false;
    base.services.books.enabled = false;
    base.services.bazarr.enabled = false;
    base.services.seerr.enabled = false;
    base.services.recyclarr.enabled = false;
    base.services.homepage.enabled = false;
    return base;
  }

  if (preset === 'test-sandbox') {
    base.host.separateAnimeFolders = true;
    base.vpn.provider = 'protonvpn';
    base.vpn.protocol = 'wireguard';
    base.vpn.credentials.wireguardPrivateKey = 'SANDBOX_TEST_PRIVATE_KEY_DO_NOT_USE_IN_PROD=';
    base.vpn.credentials.wireguardAddresses = '10.2.0.2/32';
    base.vpn.credentials.serverCountries = 'Netherlands';
    base.vpn.credentials.portForwarding = true;
    base.vpn.credentials.autoSyncPortForwarding = true;
    base.prowlarr.selectedIndexers = [
      'internetarchive',
      'linuxtracker',
      '1337x',
      'nyaasi',
      'knaben',
    ];
    base.prowlarr.customTorznab = [
      {
        id: 'custom-sample',
        name: 'MyPrivateTracker (Torznab)',
        url: 'https://tracker.example.org/api',
        apiKey: 'sandbox-torznab-key-01',
      },
    ];
    base.jellyfin.hwAccel = 'intel-qsv';
    return base;
  }

  return base;
}

export function normalizeStackConfig(raw: unknown): StackConfig {
  const base = safeClone(DEFAULT_STACK_CONFIG);
  if (!raw || typeof raw !== 'object') return base;
  const candidate = raw as Partial<StackConfig>;

  const mergedServices = { ...base.services };
  if (candidate.services && typeof candidate.services === 'object') {
    (Object.keys(base.services) as ServiceId[]).forEach((id) => {
      const incoming = candidate.services?.[id];
      if (incoming && typeof incoming === 'object') {
        const merged = {
          ...base.services[id],
          ...incoming,
          port: Number(incoming.port ?? base.services[id].port) || 0,
        };
        if (
          id === 'recyclarr' &&
          (!merged.imageTag || merged.imageTag.trim() === 'latest' || merged.imageTag.trim() === '7')
        ) {
          merged.imageTag = '8';
        }
        mergedServices[id] = merged;
      }
    });
  }

  const validDashboards: DashboardEngine[] = ['homepage', 'homarr', 'heimdall', 'dashy'];
  const dashboardEngine: DashboardEngine =
    candidate.dashboardEngine && validDashboards.includes(candidate.dashboardEngine)
      ? candidate.dashboardEngine
      : base.dashboardEngine;

  const validRemoteModes: RemoteAccessMode[] = [
    'lan-only',
    'caddy-https',
    'tailscale',
    'cloudflare-tunnel',
  ];
  const remoteMode: RemoteAccessMode =
    candidate.remoteAccess?.mode && validRemoteModes.includes(candidate.remoteAccess.mode)
      ? candidate.remoteAccess.mode
      : base.remoteAccess.mode;

  const validWebhookProviders: WebhookProvider[] = ['none', 'discord', 'ntfy'];
  const webhookProvider: WebhookProvider =
    candidate.monitoring?.webhookProvider &&
    validWebhookProviders.includes(candidate.monitoring.webhookProvider)
      ? candidate.monitoring.webhookProvider
      : base.monitoring.webhookProvider;

  const portainerMode: PortainerMode =
    candidate.portainerMode === 'server' ? 'server' : 'agent';

  const stackMode: StackMode =
    candidate.stackMode === 'dashboard-only' ? 'dashboard-only' : 'full-stack';
  const proxmoxIpMode: ProxmoxIpMode =
    candidate.host?.proxmoxIpMode === 'static' ? 'static' : 'dhcp';
  const proxmoxIpv6Mode: ProxmoxIpv6Mode =
    candidate.host?.proxmoxIpv6Mode === 'dhcp' || candidate.host?.proxmoxIpv6Mode === 'slaac'
      ? candidate.host.proxmoxIpv6Mode
      : 'none';

  return {
    ...base,
    ...candidate,
    stackMode,
    existingStackHost:
      typeof candidate.existingStackHost === 'string' && candidate.existingStackHost.trim()
        ? candidate.existingStackHost
        : base.existingStackHost,
    host: {
      ...base.host,
      ...(candidate.host ?? {}),
      puid: Number(candidate.host?.puid ?? base.host.puid) || 0,
      pgid: Number(candidate.host?.pgid ?? base.host.pgid) || 0,
      proxmoxLxcCores: Math.max(
        1,
        Math.round(Number(candidate.host?.proxmoxLxcCores ?? base.host.proxmoxLxcCores) || base.host.proxmoxLxcCores),
      ),
      proxmoxLxcMemoryMb: Math.max(
        512,
        Math.round(Number(candidate.host?.proxmoxLxcMemoryMb ?? base.host.proxmoxLxcMemoryMb) || base.host.proxmoxLxcMemoryMb),
      ),
      proxmoxLxcSwapMb: Math.max(
        0,
        Math.round(
          Number.isFinite(Number(candidate.host?.proxmoxLxcSwapMb))
            ? Number(candidate.host?.proxmoxLxcSwapMb)
            : base.host.proxmoxLxcSwapMb,
        ),
      ),
      proxmoxLxcDiskGb: Math.max(
        8,
        Math.round(Number(candidate.host?.proxmoxLxcDiskGb ?? base.host.proxmoxLxcDiskGb) || base.host.proxmoxLxcDiskGb),
      ),
      proxmoxLxcStartOnBoot: Boolean(
        candidate.host?.proxmoxLxcStartOnBoot ?? base.host.proxmoxLxcStartOnBoot,
      ),
      proxmoxIpMode,
      proxmoxStaticIp:
        typeof candidate.host?.proxmoxStaticIp === 'string'
          ? candidate.host.proxmoxStaticIp
          : base.host.proxmoxStaticIp,
      proxmoxGateway:
        typeof candidate.host?.proxmoxGateway === 'string'
          ? candidate.host.proxmoxGateway
          : base.host.proxmoxGateway,
      proxmoxDnsServer:
        typeof candidate.host?.proxmoxDnsServer === 'string'
          ? candidate.host.proxmoxDnsServer
          : base.host.proxmoxDnsServer,
      proxmoxSearchDomain:
        typeof candidate.host?.proxmoxSearchDomain === 'string'
          ? candidate.host.proxmoxSearchDomain
          : base.host.proxmoxSearchDomain,
      proxmoxVlanTag:
        typeof candidate.host?.proxmoxVlanTag === 'string'
          ? candidate.host.proxmoxVlanTag
          : base.host.proxmoxVlanTag,
      proxmoxIpv6Mode,
      proxmoxMacAddress:
        typeof candidate.host?.proxmoxMacAddress === 'string'
          ? candidate.host.proxmoxMacAddress
          : base.host.proxmoxMacAddress,
      proxmoxMtu:
        typeof candidate.host?.proxmoxMtu === 'string'
          ? candidate.host.proxmoxMtu
          : base.host.proxmoxMtu,
      proxmoxFirewall: Boolean(candidate.host?.proxmoxFirewall ?? base.host.proxmoxFirewall),
      proxmoxUnprivileged: Boolean(
        candidate.host?.proxmoxUnprivileged ?? base.host.proxmoxUnprivileged,
      ),
      proxmoxFeatureNesting: Boolean(
        candidate.host?.proxmoxFeatureNesting ?? base.host.proxmoxFeatureNesting,
      ),
      proxmoxFeatureKeyctl: Boolean(
        candidate.host?.proxmoxFeatureKeyctl ?? base.host.proxmoxFeatureKeyctl,
      ),
      proxmoxFeatureFuse: Boolean(
        candidate.host?.proxmoxFeatureFuse ?? base.host.proxmoxFeatureFuse,
      ),
      proxmoxRootPassword:
        typeof candidate.host?.proxmoxRootPassword === 'string'
          ? candidate.host.proxmoxRootPassword
          : base.host.proxmoxRootPassword,
      proxmoxCreateSudoUser: Boolean(
        candidate.host?.proxmoxCreateSudoUser ?? base.host.proxmoxCreateSudoUser,
      ),
      proxmoxUsername:
        typeof candidate.host?.proxmoxUsername === 'string'
          ? candidate.host.proxmoxUsername
          : base.host.proxmoxUsername,
      proxmoxUserPassword:
        typeof candidate.host?.proxmoxUserPassword === 'string'
          ? candidate.host.proxmoxUserPassword
          : base.host.proxmoxUserPassword,
      proxmoxEnableSsh: Boolean(
        candidate.host?.proxmoxEnableSsh ?? base.host.proxmoxEnableSsh,
      ),
      proxmoxSshPublicKey:
        typeof candidate.host?.proxmoxSshPublicKey === 'string'
          ? candidate.host.proxmoxSshPublicKey
          : base.host.proxmoxSshPublicKey,
      proxmoxLocale:
        typeof candidate.host?.proxmoxLocale === 'string' && candidate.host.proxmoxLocale.trim()
          ? candidate.host.proxmoxLocale
          : base.host.proxmoxLocale,
      proxmoxTags:
        typeof candidate.host?.proxmoxTags === 'string'
          ? candidate.host.proxmoxTags
          : base.host.proxmoxTags,
      separateAnimeFolders: Boolean(
        candidate.host?.separateAnimeFolders ?? base.host.separateAnimeFolders,
      ),
      splitPaths: {
        ...base.host.splitPaths,
        ...(candidate.host?.splitPaths ?? {}),
      },
      customBindMounts: Array.isArray(candidate.host?.customBindMounts)
        ? candidate.host.customBindMounts
        : base.host.customBindMounts,
    },
    services: mergedServices,
    dashboardEngine,
    dashboardMode:
      (candidate.dashboardMode as DashboardIntegrationMode) === 'existing-dashboard'
        ? 'existing-dashboard'
        : 'new-container',
    existingDashboardNetwork:
      typeof candidate.existingDashboardNetwork === 'string'
        ? candidate.existingDashboardNetwork
        : base.existingDashboardNetwork,
    portainerMode,
    portainerAgentSecret:
      typeof candidate.portainerAgentSecret === 'string'
        ? candidate.portainerAgentSecret
        : base.portainerAgentSecret,
    vpn: (() => {
      const mergedVpn = {
        ...base.vpn,
        ...(candidate.vpn ?? {}),
        credentials: {
          ...base.vpn.credentials,
          ...(candidate.vpn?.credentials ?? {}),
        },
      };
      const matchedPreset = VPN_PROVIDER_PRESETS.find((p) => p.id === mergedVpn.provider);
      if (matchedPreset && !matchedPreset.supportedProtocols.includes(mergedVpn.protocol)) {
        mergedVpn.protocol = matchedPreset.defaultProtocol;
      }
      return mergedVpn;
    })(),
    qbittorrent: {
      ...base.qbittorrent,
      ...(candidate.qbittorrent ?? {}),
      username:
        typeof candidate.qbittorrent?.username === 'string' && candidate.qbittorrent.username.trim()
          ? candidate.qbittorrent.username
          : base.qbittorrent.username,
      password:
        typeof candidate.qbittorrent?.password === 'string'
          ? candidate.qbittorrent.password
          : base.qbittorrent.password,
      seedRatioLimit: Number(candidate.qbittorrent?.seedRatioLimit ?? base.qbittorrent.seedRatioLimit) || 0,
      seedTimeLimitMinutes:
        Number(candidate.qbittorrent?.seedTimeLimitMinutes ?? base.qbittorrent.seedTimeLimitMinutes) || 0,
    },
    prowlarr: {
      ...base.prowlarr,
      ...(candidate.prowlarr ?? {}),
      selectedIndexers: Array.isArray(candidate.prowlarr?.selectedIndexers)
        ? candidate.prowlarr.selectedIndexers.filter((id) =>
            PROWLARR_INDEXER_PRESETS.some((preset) => preset.id === id),
          )
        : base.prowlarr.selectedIndexers,
      customTorznab: Array.isArray(candidate.prowlarr?.customTorznab)
        ? candidate.prowlarr.customTorznab
        : base.prowlarr.customTorznab,
    },
    recyclarr: {
      ...base.recyclarr,
      ...(candidate.recyclarr ?? {}),
      sonarrProfiles: Array.isArray(candidate.recyclarr?.sonarrProfiles)
        ? candidate.recyclarr.sonarrProfiles
        : base.recyclarr.sonarrProfiles,
      radarrProfiles: Array.isArray(candidate.recyclarr?.radarrProfiles)
        ? candidate.recyclarr.radarrProfiles
        : base.recyclarr.radarrProfiles,
    },
    jellyfin: {
      ...base.jellyfin,
      ...(candidate.jellyfin ?? {}),
    },
    remoteAccess: {
      ...base.remoteAccess,
      ...(candidate.remoteAccess ?? {}),
      mode: remoteMode,
      caddyHttpPort: Number(candidate.remoteAccess?.caddyHttpPort ?? base.remoteAccess.caddyHttpPort) || 80,
      caddyHttpsPort: Number(candidate.remoteAccess?.caddyHttpsPort ?? base.remoteAccess.caddyHttpsPort) || 443,
    },
    homepage: {
      ...base.homepage,
      ...(candidate.homepage ?? {}),
    },
    monitoring: {
      remoteProbeUrl:
        typeof candidate.monitoring?.remoteProbeUrl === 'string'
          ? candidate.monitoring.remoteProbeUrl
          : base.monitoring.remoteProbeUrl,
      autoRefresh: Boolean(candidate.monitoring?.autoRefresh ?? base.monitoring.autoRefresh),
      webhookProvider,
      webhookUrl:
        typeof candidate.monitoring?.webhookUrl === 'string'
          ? candidate.monitoring.webhookUrl
          : base.monitoring.webhookUrl,
      notifyOnUnhealthy: Boolean(
        candidate.monitoring?.notifyOnUnhealthy ?? base.monitoring.notifyOnUnhealthy,
      ),
      notifyOnVpnLeak: Boolean(
        candidate.monitoring?.notifyOnVpnLeak ?? base.monitoring.notifyOnVpnLeak,
      ),
    },
  };
}
