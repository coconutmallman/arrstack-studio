export type ServiceId =
  | 'gluetun'
  | 'qbittorrent'
  | 'prowlarr'
  | 'sonarr'
  | 'radarr'
  | 'lidarr'
  | 'books'
  | 'bazarr'
  | 'seerr'
  | 'flaresolverr'
  | 'recyclarr'
  | 'jellyfin'
  | 'homepage'
  | 'portainer'
  | 'updater';

export type StackMode = 'full-stack' | 'dashboard-only';
export type ProxmoxIpMode = 'dhcp' | 'static';
export type ProxmoxIpv6Mode = 'none' | 'dhcp' | 'slaac';
export type BooksEngine = 'chaptarr' | 'bookshelf' | 'readarr-legacy';
export type DashboardEngine = 'homepage' | 'homarr' | 'heimdall' | 'dashy';
export type DashboardIntegrationMode = 'new-container' | 'existing-dashboard';
export type PortainerMode = 'agent' | 'server';
export type WebhookProvider = 'none' | 'discord' | 'ntfy';
export type UpdatePolicy = 'manual' | 'wud' | 'watchtower-fork';
export type VpnProvider =
  | 'protonvpn'
  | 'surfshark'
  | 'nordvpn'
  | 'mullvad'
  | 'pia'
  | 'airvpn'
  | 'custom-wireguard'
  | 'custom-openvpn';
export type VpnProtocol = 'wireguard' | 'openvpn';
export type HostOs =
  | 'linux'
  | 'truenas-scale'
  | 'proxmox-lxc'
  | 'zfs-linux'
  | 'external-pool'
  | 'unraid'
  | 'synology'
  | 'macos'
  | 'windows-wsl2';
export type StorageLayoutMode = 'unified' | 'split-bind-mounts';
export type AutomationDepth =
  | 'full-api-wire'
  | 'compose-and-permissions'
  | 'checklist-only';
export type HwAccelType = 'none' | 'intel-qsv' | 'nvidia-nvenc' | 'amd-vaapi';
export type RemoteAccessMode = 'lan-only' | 'caddy-https' | 'tailscale' | 'cloudflare-tunnel';
export type SeedingPolicy = 'unlimited' | 'limits' | 'stop-after-download';
export type SeedLimitAction = 0 | 1 | 3;

export interface CustomBindMount {
  id: string;
  hostPath: string;
  containerPath: string;
  readOnly: boolean;
  target: 'all-media' | 'jellyfin-only' | 'downloads-only';
}

export interface ServiceState {
  enabled: boolean;
  port: number;
  imageTag: string;
}

export interface ServiceCatalogItem {
  id: ServiceId;
  name: string;
  category: 'Core Network & Download' | 'Media Automation' | 'Companion & Quality' | 'Streaming & Ops';
  role: string;
  description: string;
  defaultImage: string;
  defaultPort: number;
  containerPort: number;
  required?: boolean;
  routedThroughVpn?: boolean;
  needsDataMount: boolean;
  configMountPath: string;
  recommendedWith?: ServiceId[];
  notes?: string;
}

export interface VpnCredentialField {
  key: keyof VpnCredentials;
  label: string;
  envVar: string;
  placeholder: string;
  secret?: boolean;
  required: boolean;
  helpText: string;
  protocols?: VpnProtocol[];
}

export interface VpnFieldMappingRow {
  sourceLine: string;
  targetField: string;
  status: 'required' | 'optional' | 'auto' | 'ignore';
  note?: string;
}

export interface VpnProtocolGuide {
  portalPath: string;
  steps: string[];
  configMapping: VpnFieldMappingRow[];
  gotchas: string[];
  supportsConfPaste?: boolean;
}

export interface VpnProviderPreset {
  id: VpnProvider;
  name: string;
  supportedProtocols: VpnProtocol[];
  defaultProtocol: VpnProtocol;
  supportsPortForwarding: boolean;
  setupHint: string;
  protocolGuides?: Partial<Record<VpnProtocol, VpnProtocolGuide>>;
  fields: VpnCredentialField[];
}

export interface VpnCredentials {
  wireguardPrivateKey: string;
  wireguardAddresses: string;
  wireguardPublicKey: string;
  wireguardPresharedKey: string;
  wireguardEndpointIp: string;
  wireguardEndpointPort: string;
  openvpnUser: string;
  openvpnPassword: string;
  serverCountries: string;
  serverCities: string;
  serverRegions: string;
  portForwarding: boolean;
  autoSyncPortForwarding: boolean;
  customOvpnPath: string;
}

export interface IndexerPreset {
  id: string;
  name: string;
  definitionName: string;
  categories: ('TV' | 'Movies' | 'Anime' | 'Music' | 'Books' | 'Software')[];
  contentScope: 'Pure Public Domain / FOSS' | 'General / Multi-Purpose (Includes Legal)';
  legalExamples: string;
  privacy: 'Public' | 'Semi-Private';
  requiresFlareSolverr: boolean;
  requiresAuth?: boolean;
  description: string;
}

export interface CustomTorznabFeed {
  id: string;
  name: string;
  url: string;
  apiKey: string;
}

export interface TrashProfileOption {
  id: string;
  app: 'sonarr' | 'radarr';
  name: string;
  templateId: string;
  description: string;
}

export interface MonitoringConfig {
  remoteProbeUrl: string;
  autoRefresh: boolean;
  webhookProvider: WebhookProvider;
  webhookUrl: string;
  notifyOnUnhealthy: boolean;
  notifyOnVpnLeak: boolean;
}

export interface StackConfig {
  stackName: string;
  stackMode: StackMode;
  existingStackHost: string;
  deploymentMode: 'bundle' | 'self-hosted';
  automationDepth: AutomationDepth;
  host: {
    os: HostOs;
    puid: number;
    pgid: number;
    umask: string;
    timezone: string;
    configDir: string;
    dataDir: string;
    storageMode: StorageLayoutMode;
    separateAnimeFolders: boolean;
    splitPaths: {
      torrentsDir: string;
      tvDir: string;
      animeTvDir: string;
      moviesDir: string;
      animeMoviesDir: string;
      musicDir: string;
      booksDir: string;
    };
    requireExternalMountCheck: boolean;
    proxmoxLxcId: string;
    proxmoxLxcHostname: string;
    proxmoxLxcStorage: string;
    proxmoxBridge: string;
    proxmoxZfsHostPath: string;
    proxmoxLxcCores: number;
    proxmoxLxcMemoryMb: number;
    proxmoxLxcSwapMb: number;
    proxmoxLxcDiskGb: number;
    proxmoxLxcStartOnBoot: boolean;
    proxmoxIpMode: ProxmoxIpMode;
    proxmoxStaticIp: string;
    proxmoxGateway: string;
    proxmoxDnsServer: string;
    proxmoxSearchDomain: string;
    proxmoxVlanTag: string;
    proxmoxIpv6Mode: ProxmoxIpv6Mode;
    proxmoxMacAddress: string;
    proxmoxMtu: string;
    proxmoxFirewall: boolean;
    proxmoxUnprivileged: boolean;
    proxmoxFeatureNesting: boolean;
    proxmoxFeatureKeyctl: boolean;
    proxmoxFeatureFuse: boolean;
    proxmoxRootPassword: string;
    proxmoxCreateSudoUser: boolean;
    proxmoxUsername: string;
    proxmoxUserPassword: string;
    proxmoxEnableSsh: boolean;
    proxmoxSshPublicKey: string;
    proxmoxLocale: string;
    proxmoxTags: string;
    zfsPoolName: string;
    customBindMounts: CustomBindMount[];
    networkName: string;
  };
  services: Record<ServiceId, ServiceState>;
  booksEngine: BooksEngine;
  dashboardEngine: DashboardEngine;
  dashboardMode: DashboardIntegrationMode;
  existingDashboardNetwork: string;
  portainerMode: PortainerMode;
  portainerAgentSecret: string;
  updatePolicy: UpdatePolicy;
  vpn: {
    provider: VpnProvider;
    protocol: VpnProtocol;
    credentials: VpnCredentials;
  };
  qbittorrent: {
    username: string;
    password: string;
    torrentPort: number;
    seedingPolicy: SeedingPolicy;
    seedRatioLimit: number;
    seedTimeLimitMinutes: number;
    seedLimitAction: SeedLimitAction;
    maxActiveDownloads: number;
    bindVpnInterface: boolean;
  };
  prowlarr: {
    selectedIndexers: string[];
    customTorznab: CustomTorznabFeed[];
  };
  recyclarr: {
    sonarrProfiles: string[];
    radarrProfiles: string[];
    syncSchedule: 'daily' | 'weekly' | 'manual';
  };
  jellyfin: {
    hwAccel: HwAccelType;
    publishedServerUrl: string;
  };
  remoteAccess: {
    mode: RemoteAccessMode;
    domain: string;
    caddyHttpPort: number;
    caddyHttpsPort: number;
    tailscaleHostname: string;
  };
  homepage: {
    title: string;
  };
  monitoring: MonitoringConfig;
}

export interface ValidationIssue {
  id: string;
  severity: 'error' | 'warning' | 'info';
  area: 'ports' | 'vpn' | 'paths' | 'dependencies' | 'permissions';
  title: string;
  detail: string;
  fixLabel?: string;
  fixAction?:
    | 'reassign-ports'
    | 'enable-flaresolverr'
    | 'disable-orphans'
    | 'fix-paths'
    | 'fix-nested-media'
    | 'load-sandbox'
    | 'reset-safe-uid';
}

export interface BundleFiles {
  'docker-compose.yml'?: string;
  '.env'?: string;
  'install.sh'?: string;
  'uninstall.sh'?: string;
  'backup.sh'?: string;
  'health.sh'?: string;
  'auto-wire.py'?: string;
  'recyclarr.yml'?: string;
  'Caddyfile'?: string;
  'homepage/services.yaml'?: string;
  'homepage/settings.yaml'?: string;
  'homepage/widgets.yaml'?: string;
  'dashy/conf.yml'?: string;
  'dashboard-snippets/docker-compose.snippet.yml'?: string;
  'dashboard-snippets/homepage-services.yaml'?: string;
  'dashboard-snippets/homepage-widgets.yaml'?: string;
  'dashboard-snippets/homepage-settings.yaml'?: string;
  'dashboard-snippets/dashy-conf.yml'?: string;
  'dashboard-snippets/existing-dashboard-guide.md'?: string;
  'README-FIRST.md': string;
}

export interface DryRunStepResult {
  step: string;
  status: 'passed' | 'warning' | 'failed';
  durationMs: number;
  summary: string;
  output: string[];
}

export interface TestBundleResponse {
  ok: boolean;
  yamlValid: boolean;
  bashSyntaxChecked: boolean;
  pythonSyntaxChecked: boolean;
  parsedServiceCount: number;
  warningsCount: number;
  errorsCount: number;
  steps: DryRunStepResult[];
}

export interface VpnTestCheck {
  name: string;
  status: 'passed' | 'warning' | 'failed' | 'info';
  summary: string;
  detail: string;
}

export interface TestVpnResponse {
  ok: boolean;
  verificationState: 'verified' | 'unverified' | 'failed';
  mode: 'live-gluetun' | 'wireguard-handshake' | 'preflight-and-network';
  provider: VpnProvider;
  protocol: VpnProtocol;
  tunnelVerified: boolean;
  handshakeVerified: boolean;
  derivedPublicKey?: string;
  publicIp?: string;
  publicCountry?: string;
  forwardedPort?: number;
  latencyMs?: number;
  checks: VpnTestCheck[];
}

export type HealthRowStatus = 'healthy' | 'degraded' | 'down' | 'ready' | 'unconfigured';
export type HealthCheckSource = 'docker' | 'remote' | 'preflight';

export interface ServiceHealthReport {
  id: string;
  name: string;
  containerName: string;
  role: string;
  source: HealthCheckSource;
  status: HealthRowStatus;
  statusLabel: string;
  endpoint: string;
  port: number;
  dockerState?: string;
  dockerHealth?: string;
  restartCount?: number;
  httpStatus?: number;
  latencyMs?: number;
  hasComposeHealthcheck: boolean;
  detail: string;
}

export interface StackHealthResponse {
  overallStatus: 'healthy' | 'degraded' | 'critical' | 'ready';
  checkedAt: string;
  dockerSocketAvailable: boolean;
  remoteProbeStatus: 'skipped' | 'probed' | 'blocked' | 'error';
  remoteProbeMessage?: string;
  vpnTunnel: {
    status: 'verified' | 'warning' | 'offline' | 'not-running';
    publicIp?: string;
    publicCountry?: string;
    forwardedPort?: number;
    killSwitchArmed: boolean;
    summary: string;
  };
  summary: {
    totalServices: number;
    healthyCount: number;
    degradedCount: number;
    downCount: number;
    composeHealthcheckCount: number;
  };
  services: ServiceHealthReport[];
}

export interface TestAlertResponse {
  ok: boolean;
  provider: WebhookProvider;
  statusCode?: number;
  latencyMs?: number;
  message: string;
}
