import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Copy, Info, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  deriveConfigDirForOs,
  deriveDataDirForOs,
  deriveNetworkName,
  getRecommendedUidGid,
  normalizeStackSlug,
} from '../data/catalog';
import {
  buildProxmoxCreatePreview,
  deriveZfsDataset,
  isZfsPreset,
  suggestNonNestedDataRoot,
} from '../lib/generators';
import {
  CustomBindMount,
  HostOs,
  ProxmoxIpMode,
  ProxmoxIpv6Mode,
  StackConfig,
  StorageLayoutMode,
} from '../types/stack';

interface StorageStepProps {
  config: StackConfig;
  onChangeHost: (patch: Partial<StackConfig['host']>) => void;
  onRenameStack: (name: string, field: 'stackName' | 'proxmoxLxcHostname') => void;
}

const OS_PRESETS: Array<{
  id: HostOs;
  label: string;
  puid: number;
  pgid: number;
  configDir: string;
  dataDir: string;
  storageMode: StorageLayoutMode;
  requireMountCheck: boolean;
  tip: string;
}> = [
  {
    id: 'linux',
    label: 'Linux (Ubuntu / Debian)',
    puid: 1000,
    pgid: 1000,
    configDir: '/srv/arrstack/config',
    dataDir: '/srv/arrstack/data',
    storageMode: 'unified',
    requireMountCheck: false,
    tip: 'Run "id" in your terminal to confirm your user UID/GID (usually 1000:1000).',
  },
  {
    id: 'zfs-linux',
    label: 'ZFS Pool (Linux)',
    puid: 1000,
    pgid: 1000,
    configDir: '/opt/arrstack/config',
    dataDir: '/tank/data',
    storageMode: 'unified',
    requireMountCheck: true,
    tip: 'Keep /config on your NVMe/SSD boot pool and mount your ZFS pool dataset (e.g. /tank/data) for data so torrents/ and media/ share one hardlink-safe dataset without nesting /media/media.',
  },
  {
    id: 'truenas-scale',
    label: 'TrueNAS SCALE (ZFS)',
    puid: 568,
    pgid: 568,
    configDir: '/mnt/tank/apps/arrstack',
    dataDir: '/mnt/tank/data',
    storageMode: 'unified',
    requireMountCheck: true,
    tip: 'TrueNAS SCALE defaults to built-in user apps (UID 568, GID 568). Keep torrents and media inside one ZFS dataset (/mnt/tank/data) for instant hardlinks.',
  },
  {
    id: 'proxmox-lxc',
    label: 'Proxmox VE (LXC + Bind Mount)',
    puid: 1000,
    pgid: 1000,
    configDir: '/opt/arrstack/config',
    dataDir: '/mnt/data',
    storageMode: 'unified',
    requireMountCheck: true,
    tip: 'When run on your Proxmox host, install.sh creates an unprivileged Debian 12 LXC, passes /dev/net/tun, and runs pct set -mp0 to mount your ZFS pool at /mnt/data inside the LXC.',
  },
  {
    id: 'external-pool',
    label: 'External Drive Pool (Separate from Boot/LVM)',
    puid: 1000,
    pgid: 1000,
    configDir: '/opt/arrstack/config',
    dataDir: '/mnt/external-pool/data',
    storageMode: 'unified',
    requireMountCheck: true,
    tip: 'Keeps databases on your OS SSD (/opt/<stack>/config) while isolating downloads/media onto /mnt/external-pool with a pre-boot mountpoint guard so the root LVM never fills up.',
  },
  {
    id: 'unraid',
    label: 'Unraid',
    puid: 99,
    pgid: 100,
    configDir: '/mnt/user/appdata/arrstack',
    dataDir: '/mnt/user/data',
    storageMode: 'unified',
    requireMountCheck: false,
    tip: 'Unraid uses nobody:users (PUID 99, PGID 100) and /mnt/user/data for hardlinks.',
  },
  {
    id: 'synology',
    label: 'Synology DSM',
    puid: 1026,
    pgid: 100,
    configDir: '/volume1/docker/arrstack/config',
    dataDir: '/volume1/data',
    storageMode: 'unified',
    requireMountCheck: false,
    tip: 'Synology primary admin user is typically UID 1026 and users group GID 100.',
  },
  {
    id: 'macos',
    label: 'macOS (Docker Desktop)',
    puid: 501,
    pgid: 20,
    configDir: '~/arrstack/config',
    dataDir: '~/arrstack/data',
    storageMode: 'unified',
    requireMountCheck: false,
    tip: 'Ensure both folders are inside your home directory for Docker Desktop file sharing.',
  },
  {
    id: 'windows-wsl2',
    label: 'Windows (WSL2 Ubuntu)',
    puid: 1000,
    pgid: 1000,
    configDir: '/home/arrstack/config',
    dataDir: '/mnt/d/media-data',
    storageMode: 'unified',
    requireMountCheck: false,
    tip: 'Keep /config inside the WSL2 Linux filesystem for SQLite speed; /data can live on a mounted drive.',
  },
];

export const StorageStep: React.FC<StorageStepProps> = ({
  config,
  onChangeHost,
  onRenameStack,
}) => {
  const [mountHostPath, setMountHostPath] = useState('');
  const [mountContainerPath, setMountContainerPath] = useState('');
  const [mountTarget, setMountTarget] = useState<CustomBindMount['target']>('all-media');
  const [mountReadOnly, setMountReadOnly] = useState(false);
  const [osDropdownOpen, setOsDropdownOpen] = useState(false);
  const [copiedIdCmd, setCopiedIdCmd] = useState(false);
  const osDropdownRef = useRef<HTMLDivElement | null>(null);

  const activeOs = OS_PRESETS.find((o) => o.id === config.host.os) ?? OS_PRESETS[0];
  const recommendedIds = getRecommendedUidGid(config.host.os);
  const hasRootIds = config.host.puid === 0 || config.host.pgid === 0;
  const activeUnifiedPath = (
    config.host.os === 'proxmox-lxc'
      ? config.host.proxmoxZfsHostPath
      : config.host.dataDir
  )
    .trim()
    .replace(/\/+$/, '');
  const hasNestedMediaRoot =
    config.host.storageMode === 'unified' && activeUnifiedPath.endsWith('/media');
  const suggestedDataRoot = hasNestedMediaRoot
    ? suggestNonNestedDataRoot(
        activeUnifiedPath,
        config.host.zfsPoolName,
        isZfsPreset(config.host.os),
      )
    : '';

  const handleCopyIdCommand = async () => {
    try {
      await navigator.clipboard.writeText('id');
      setCopiedIdCmd(true);
      setTimeout(() => setCopiedIdCmd(false), 1800);
    } catch {
      // Clipboard blocked in restricted browser frame
    }
  };

  useEffect(() => {
    if (!osDropdownOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (osDropdownRef.current && !osDropdownRef.current.contains(e.target as Node)) {
        setOsDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOsDropdownOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [osDropdownOpen]);

  const handleSelectOs = (os: HostOs) => {
    const preset = OS_PRESETS.find((o) => o.id === os);
    if (!preset) return;
    const slug = normalizeStackSlug(config.stackName || config.host.proxmoxLxcHostname, 'media-stack');
    const derivedData = deriveDataDirForOs(os, slug, config.host.zfsPoolName);
    onChangeHost({
      os,
      puid: preset.puid,
      pgid: preset.pgid,
      configDir: deriveConfigDirForOs(os, slug, config.host.zfsPoolName),
      dataDir: derivedData ?? preset.dataDir,
      storageMode: preset.storageMode,
      requireExternalMountCheck: preset.requireMountCheck,
      proxmoxLxcHostname: slug,
      networkName: deriveNetworkName(slug),
    });
  };

  const handleAddBindMount = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mountHostPath.trim() || !mountContainerPath.trim()) return;
    const next: CustomBindMount = {
      id: `bm-${Date.now()}`,
      hostPath: mountHostPath.trim(),
      containerPath: mountContainerPath.trim(),
      readOnly: mountReadOnly,
      target: mountTarget,
    };
    onChangeHost({
      customBindMounts: [...config.host.customBindMounts, next],
    });
    setMountHostPath('');
    setMountContainerPath('');
    setMountReadOnly(false);
  };

  const handleRemoveBindMount = (id: string) => {
    onChangeHost({
      customBindMounts: config.host.customBindMounts.filter((m) => m.id !== id),
    });
  };

  const treeLines: string[] =
    config.host.storageMode === 'unified'
      ? [
          `${config.host.dataDir.replace(/\/+$/, '')}/`,
          `├── torrents/              # Mounted as /data/torrents in qBittorrent (Auto-TMM categories)`,
          ...(config.services.sonarr.enabled ? [`│   ├── tv/                # Category: tv-sonarr`] : []),
          ...(config.host.separateAnimeFolders && config.services.sonarr.enabled
            ? [`│   ├── anime/             # Category: anime (Sonarr animeCategory)`]
            : []),
          ...(config.services.radarr.enabled ? [`│   ├── movies/            # Category: radarr`] : []),
          ...(config.services.lidarr.enabled ? [`│   ├── music/             # Category: lidarr`] : []),
          ...(config.services.books.enabled ? [`│   └── books/             # Category: books`] : []),
          `└── media/                 # Mounted as /data/media in Jellyfin & Bazarr`,
          ...(config.services.sonarr.enabled ? [`    ├── tv/                # Hardlinked from torrents/tv (0 extra GB)`] : []),
          ...(config.services.sonarr.enabled && config.host.separateAnimeFolders
            ? [`    ├── anime/             # Sonarr Anime Series root folder`]
            : []),
          ...(config.services.radarr.enabled ? [`    ├── movies/            # Hardlinked from torrents/movies (incl. anime movies)`] : []),
          ...(config.services.lidarr.enabled ? [`    ├── music/             # Hardlinked from torrents/music`] : []),
          ...(config.services.books.enabled ? [`    └── books/             # Hardlinked from torrents/books`] : []),
        ]
      : [
          `# Split Bind Mounts -> Mapped into unified /data inside containers`,
          `${config.host.splitPaths.torrentsDir}  -->  /data/torrents (qBittorrent + Arr)`,
          ...(config.services.sonarr.enabled
            ? [`${config.host.splitPaths.tvDir}       -->  /data/media/tv (Sonarr, Bazarr, Jellyfin)`]
            : []),
          ...(config.services.sonarr.enabled && config.host.separateAnimeFolders
            ? [`${config.host.splitPaths.animeTvDir}   -->  /data/media/anime (Sonarr Anime, Jellyfin)`]
            : []),
          ...(config.services.radarr.enabled
            ? [`${config.host.splitPaths.moviesDir}  -->  /data/media/movies (Radarr, Bazarr, Jellyfin)`]
            : []),
          ...(config.services.lidarr.enabled
            ? [`${config.host.splitPaths.musicDir}   -->  /data/media/music (Lidarr, Jellyfin)`]
            : []),
          ...(config.services.books.enabled
            ? [`${config.host.splitPaths.booksDir}   -->  /data/media/books (Books, Jellyfin)`]
            : []),
        ];

  return (
    <div className="space-y-8 min-w-0">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
          02. Storage Pools, Bind Mounts &amp; Permissions
        </h1>
        <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-3xl">
          Point your media at a ZFS pool, TrueNAS SCALE dataset, Proxmox LXC bind mount, or
          external drive pool separate from your boot/LVM disk—either as one unified{' '}
          <code className="font-mono text-xs">/data</code> root or via custom per-library bind mounts.
        </p>
      </div>

      {/* Host / Storage Platform Presets */}
      <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Host &amp; Storage Platform Preset
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Automatically configures UID/GID permissions, ZFS/external mount guards, and recommended directory layouts.
            </p>
          </div>

          {/* Robust Platform Preset Dropdown Menu (All Screen Types) */}
          <div ref={osDropdownRef} className="relative w-full lg:w-[400px] shrink-0">
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={osDropdownOpen}
              aria-label="Select Host and Storage Platform Preset"
              onClick={() => setOsDropdownOpen((open) => !open)}
              className={`w-full flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                osDropdownOpen
                  ? 'border-amber-500 bg-amber-500/10 ring-2 ring-amber-500/20'
                  : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:border-amber-500/60'
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeOs.label}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  PUID {activeOs.puid} : PGID {activeOs.pgid} ·{' '}
                  {activeOs.requireMountCheck ? 'Mount Guard Active' : 'Standard Mount'}
                </div>
              </div>
              <ChevronDown
                className={`w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 transition-transform duration-150 ${
                  osDropdownOpen ? 'rotate-180 text-amber-500' : ''
                }`}
              />
            </button>

            <AnimatePresence>
              {osDropdownOpen && (
                <motion.div
                  key="os-preset-listbox"
                  role="listbox"
                  aria-label="Host and Storage Platform Presets"
                  initial={{ opacity: 0, y: -4, scale: 0.99 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.99 }}
                  transition={{ duration: 0.14, ease: 'easeOut' }}
                  className="absolute left-0 right-0 mt-1.5 z-30 max-h-80 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] shadow-2xl p-1.5 divide-y divide-slate-100 dark:divide-slate-800/80"
                >
                  {OS_PRESETS.map((preset) => {
                    const selected = config.host.os === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          handleSelectOs(preset.id);
                          setOsDropdownOpen(false);
                        }}
                        className={`w-full text-left px-3 py-2.5 rounded-lg transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                          selected
                            ? 'bg-amber-500/15 text-amber-800 dark:text-amber-200'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold truncate">{preset.label}</span>
                            <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                              {preset.puid}:{preset.pgid}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                            {preset.tip}
                          </p>
                        </div>
                        {selected && <Check className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />}
                      </button>
                    );
                  })}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        <div className="px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
          <span className="font-medium text-slate-800 dark:text-slate-200">Platform Note:</span>{' '}
          {activeOs.tip}
        </div>

        {/* Platform-specific Proxmox / ZFS Helper */}
        {(config.host.os === 'proxmox-lxc' ||
          config.host.os === 'zfs-linux' ||
          config.host.os === 'truenas-scale') && (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <label className="block">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                ZFS Pool Name
              </span>
              <input
                type="text"
                value={config.host.zfsPoolName}
                onChange={(e) => {
                  const pool = e.target.value;
                  onChangeHost({
                    zfsPoolName: pool,
                    ...(config.host.os === 'proxmox-lxc'
                      ? { proxmoxZfsHostPath: `/${pool.trim() || 'tank'}/data` }
                      : {}),
                  });
                }}
                placeholder="tank"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </label>

            {config.host.os === 'proxmox-lxc' && (
              <>
                <label className="block">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Host ZFS Pool Path (Source for /mnt/data)
                  </span>
                  <input
                    type="text"
                    value={config.host.proxmoxZfsHostPath}
                    onChange={(e) => onChangeHost({ proxmoxZfsHostPath: e.target.value })}
                    placeholder="/tank/data"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="block">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Proxmox LXC CTID
                  </span>
                  <input
                    type="text"
                    value={config.host.proxmoxLxcId}
                    onChange={(e) => onChangeHost({ proxmoxLxcId: e.target.value })}
                    placeholder="105"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="block">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    LXC Hostname (Syncs Stack, Config Dir &amp; Network)
                  </span>
                  <input
                    type="text"
                    value={config.host.proxmoxLxcHostname}
                    onChange={(e) => onRenameStack(e.target.value, 'proxmoxLxcHostname')}
                    placeholder="media-stack"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="block">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    LXC RootFS Storage Pool
                  </span>
                  <input
                    type="text"
                    value={config.host.proxmoxLxcStorage}
                    onChange={(e) => onChangeHost({ proxmoxLxcStorage: e.target.value })}
                    placeholder="local-lvm"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </label>

                <label className="block">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Proxmox Network Bridge
                  </span>
                  <input
                    type="text"
                    value={config.host.proxmoxBridge}
                    onChange={(e) => onChangeHost({ proxmoxBridge: e.target.value })}
                    placeholder="vmbr0"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </label>

                <div className="sm:col-span-2 lg:col-span-3 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-5 min-w-0">
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 min-w-0">
                    {/* Left Column: LXC Hardware, Security & Features */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-4 min-w-0">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            LXC Hardware, Security &amp; Features
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Applied automatically when creating LXC {config.host.proxmoxLxcId || '105'}.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 shrink-0">
                          {(
                            [
                              { id: 'compact', label: 'Compact (2c · 2G)', cores: 2, mem: 2048, swap: 512, disk: 16 },
                              { id: 'balanced', label: 'Balanced (4c · 4G)', cores: 4, mem: 4096, swap: 512, disk: 24 },
                              { id: 'heavy', label: 'Transcode (8c · 8G)', cores: 8, mem: 8192, swap: 1024, disk: 40 },
                            ] as const
                          ).map((tier) => {
                            const active =
                              config.host.proxmoxLxcCores === tier.cores &&
                              config.host.proxmoxLxcMemoryMb === tier.mem &&
                              config.host.proxmoxLxcSwapMb === tier.swap &&
                              config.host.proxmoxLxcDiskGb === tier.disk;
                            return (
                              <button
                                key={tier.id}
                                type="button"
                                onClick={() =>
                                  onChangeHost({
                                    proxmoxLxcCores: tier.cores,
                                    proxmoxLxcMemoryMb: tier.mem,
                                    proxmoxLxcSwapMb: tier.swap,
                                    proxmoxLxcDiskGb: tier.disk,
                                  })
                                }
                                className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                  active
                                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                                }`}
                              >
                                {tier.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <label className="block">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            CPU Cores
                          </span>
                          <input
                            type="number"
                            min={1}
                            max={64}
                            step={1}
                            value={config.host.proxmoxLxcCores}
                            onChange={(e) =>
                              onChangeHost({
                                proxmoxLxcCores: Math.max(1, Math.min(64, Number(e.target.value) || 1)),
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                          />
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                            {config.host.proxmoxLxcCores} vCPU
                          </span>
                        </label>

                        <label className="block">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Memory (MB)
                          </span>
                          <input
                            type="number"
                            min={512}
                            max={262144}
                            step={512}
                            value={config.host.proxmoxLxcMemoryMb}
                            onChange={(e) =>
                              onChangeHost({
                                proxmoxLxcMemoryMb: Math.max(512, Number(e.target.value) || 512),
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                          />
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                            {(config.host.proxmoxLxcMemoryMb / 1024).toFixed(1)} GB RAM
                          </span>
                        </label>

                        <label className="block">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Swap (MB)
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={65536}
                            step={256}
                            value={config.host.proxmoxLxcSwapMb}
                            onChange={(e) =>
                              onChangeHost({
                                proxmoxLxcSwapMb: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                          />
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                            {config.host.proxmoxLxcSwapMb === 0 ? 'Disabled' : `${config.host.proxmoxLxcSwapMb} MB`}
                          </span>
                        </label>

                        <label className="block">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            RootFS (GB)
                          </span>
                          <input
                            type="number"
                            min={8}
                            max={4096}
                            step={4}
                            value={config.host.proxmoxLxcDiskGb}
                            onChange={(e) =>
                              onChangeHost({
                                proxmoxLxcDiskGb: Math.max(8, Number(e.target.value) || 8),
                              })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                          />
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                            {config.host.proxmoxLxcStorage || 'local-lvm'}:{config.host.proxmoxLxcDiskGb}
                          </span>
                        </label>
                      </div>

                      {/* Privilege Mode */}
                      <div className="space-y-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Container Security Mode
                        </span>
                        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => onChangeHost({ proxmoxUnprivileged: true })}
                            className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                              config.host.proxmoxUnprivileged
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            Unprivileged (Recommended)
                          </button>
                          <button
                            type="button"
                            onClick={() => onChangeHost({ proxmoxUnprivileged: false })}
                            className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                              !config.host.proxmoxUnprivileged
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            Privileged (UID 0+Direct)
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {config.host.proxmoxUnprivileged
                            ? `install.sh maps host subUID ${(100000 + config.host.puid).toString()}:${(100000 + config.host.pgid).toString()} onto your ZFS dataset so container UID ${config.host.puid}:${config.host.pgid} can write without permission denied errors.`
                            : 'Privileged mode uses direct 1:1 UID mapping (required only for certain NFS/CIFs or strict kernel passthrough setups).'}
                        </p>
                      </div>

                      {/* LXC Features + OnBoot */}
                      <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-slate-800">
                        <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          LXC Features &amp; Boot
                        </span>
                        <div className="grid grid-cols-2 gap-2 text-xs text-slate-700 dark:text-slate-300">
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={config.host.proxmoxFeatureNesting}
                              onChange={(e) => onChangeHost({ proxmoxFeatureNesting: e.target.checked })}
                              className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
                            />
                            <span className="font-mono text-[11px]">nesting=1 (Docker)</span>
                          </label>
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={config.host.proxmoxFeatureKeyctl}
                              onChange={(e) => onChangeHost({ proxmoxFeatureKeyctl: e.target.checked })}
                              className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
                            />
                            <span className="font-mono text-[11px]">keyctl=1 (AppArmor)</span>
                          </label>
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={config.host.proxmoxFeatureFuse}
                              onChange={(e) => onChangeHost({ proxmoxFeatureFuse: e.target.checked })}
                              className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
                            />
                            <span className="font-mono text-[11px]">fuse=1 (Overlay/FUSE)</span>
                          </label>
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={config.host.proxmoxLxcStartOnBoot}
                              onChange={(e) => onChangeHost({ proxmoxLxcStartOnBoot: e.target.checked })}
                              className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
                            />
                            <span className="font-mono text-[11px]">onboot={config.host.proxmoxLxcStartOnBoot ? 1 : 0}</span>
                          </label>
                        </div>
                      </div>

                      {/* Locale & Tags */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-200 dark:border-slate-800">
                        <label className="block">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Debian Locale (Fixes Perl/apt warnings)
                          </span>
                          <select
                            value={config.host.proxmoxLocale}
                            onChange={(e) => onChangeHost({ proxmoxLocale: e.target.value })}
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                          >
                            <option value="en_US.UTF-8">en_US.UTF-8</option>
                            <option value="C.UTF-8">C.UTF-8</option>
                            <option value="en_GB.UTF-8">en_GB.UTF-8</option>
                            <option value="de_DE.UTF-8">de_DE.UTF-8</option>
                            <option value="fr_FR.UTF-8">fr_FR.UTF-8</option>
                            <option value="es_ES.UTF-8">es_ES.UTF-8</option>
                          </select>
                        </label>

                        <label className="block">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Proxmox Tags (--tags)
                          </span>
                          <input
                            type="text"
                            value={config.host.proxmoxTags}
                            onChange={(e) => onChangeHost({ proxmoxTags: e.target.value })}
                            placeholder="arrstack,docker,media"
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Right Column: LXC Networking & Access Credentials */}
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 space-y-4 min-w-0">
                      <div>
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          LXC Networking &amp; Access Credentials
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Community-script style network addressing, DNS, SSH keys, and container user setup.
                        </p>
                      </div>

                      {/* IPv4 Mode + Static CIDR / Gateway */}
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                          {(
                            [
                              { id: 'dhcp', label: 'IPv4 DHCP' },
                              { id: 'static', label: 'Static IPv4 (CIDR)' },
                            ] as Array<{ id: ProxmoxIpMode; label: string }>
                          ).map((mode) => (
                            <button
                              key={mode.id}
                              type="button"
                              onClick={() => onChangeHost({ proxmoxIpMode: mode.id })}
                              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                                config.host.proxmoxIpMode === mode.id
                                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {mode.label}
                            </button>
                          ))}
                        </div>

                        {config.host.proxmoxIpMode === 'static' && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="block">
                              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                                Static IPv4 / CIDR
                              </span>
                              <input
                                type="text"
                                value={config.host.proxmoxStaticIp}
                                onChange={(e) => onChangeHost({ proxmoxStaticIp: e.target.value })}
                                placeholder="192.168.1.50/24"
                                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                              />
                            </label>
                            <label className="block">
                              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                                Gateway IPv4
                              </span>
                              <input
                                type="text"
                                value={config.host.proxmoxGateway}
                                onChange={(e) => onChangeHost({ proxmoxGateway: e.target.value })}
                                placeholder="192.168.1.1"
                                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                              />
                            </label>
                          </div>
                        )}
                      </div>

                      {/* DNS, Search Domain, VLAN, IPv6 */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 border-t border-slate-200 dark:border-slate-800">
                        <label className="block col-span-2 sm:col-span-1">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            DNS Server
                          </span>
                          <input
                            type="text"
                            value={config.host.proxmoxDnsServer}
                            onChange={(e) => onChangeHost({ proxmoxDnsServer: e.target.value })}
                            placeholder="1.1.1.1"
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                          />
                          <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">
                            Optional for DHCP; set 1.1.1.1 for Static IP
                          </span>
                        </label>
                        <label className="block col-span-2 sm:col-span-1">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            Search Domain
                          </span>
                          <input
                            type="text"
                            value={config.host.proxmoxSearchDomain}
                            onChange={(e) => onChangeHost({ proxmoxSearchDomain: e.target.value })}
                            placeholder="home.arpa"
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        </label>
                        <label className="block">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            VLAN Tag
                          </span>
                          <input
                            type="text"
                            value={config.host.proxmoxVlanTag}
                            onChange={(e) => onChangeHost({ proxmoxVlanTag: e.target.value })}
                            placeholder="None"
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                          />
                        </label>
                        <label className="block">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            IPv6 Mode
                          </span>
                          <select
                            value={config.host.proxmoxIpv6Mode}
                            onChange={(e) =>
                              onChangeHost({ proxmoxIpv6Mode: e.target.value as ProxmoxIpv6Mode })
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                          >
                            <option value="none">Disabled</option>
                            <option value="dhcp">DHCPv6</option>
                            <option value="slaac">SLAAC</option>
                          </select>
                        </label>
                      </div>

                      {/* MAC, MTU, Firewall */}
                      <div className="grid grid-cols-3 gap-3 items-end">
                        <label className="block">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            MAC (Optional)
                          </span>
                          <input
                            type="text"
                            value={config.host.proxmoxMacAddress}
                            onChange={(e) => onChangeHost({ proxmoxMacAddress: e.target.value })}
                            placeholder="Auto"
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                          />
                        </label>
                        <label className="block">
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            MTU (Optional)
                          </span>
                          <input
                            type="text"
                            value={config.host.proxmoxMtu}
                            onChange={(e) => onChangeHost({ proxmoxMtu: e.target.value })}
                            placeholder="1500"
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                          />
                        </label>
                        <label className="inline-flex items-center gap-2 pb-2 cursor-pointer text-xs text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={config.host.proxmoxFirewall}
                            onChange={(e) => onChangeHost({ proxmoxFirewall: e.target.checked })}
                            className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
                          />
                          <span>PVE Firewall</span>
                        </label>
                      </div>

                      {/* Root Password & SSH Access */}
                      <div className="space-y-3 pt-1 border-t border-slate-200 dark:border-slate-800">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                          <label className="block">
                            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              LXC Root Password (Optional)
                            </span>
                            <input
                              type="password"
                              value={config.host.proxmoxRootPassword}
                              onChange={(e) => onChangeHost({ proxmoxRootPassword: e.target.value })}
                              placeholder="Leave blank if using pct enter / SSH key"
                              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                            />
                          </label>

                          <label className="inline-flex items-center gap-2 pb-2 cursor-pointer text-xs text-slate-700 dark:text-slate-300">
                            <input
                              type="checkbox"
                              checked={config.host.proxmoxEnableSsh}
                              onChange={(e) => onChangeHost({ proxmoxEnableSsh: e.target.checked })}
                              className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
                            />
                            <span>Install &amp; Enable OpenSSH Server</span>
                          </label>
                        </div>

                        {config.host.proxmoxEnableSsh && (
                          <label className="block">
                            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Authorized SSH Public Key (Optional)
                            </span>
                            <input
                              type="text"
                              value={config.host.proxmoxSshPublicKey}
                              onChange={(e) => onChangeHost({ proxmoxSshPublicKey: e.target.value })}
                              placeholder="ssh-ed25519 AAAA... user@workstation"
                              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                            />
                          </label>
                        )}
                      </div>

                      {/* Non-Root Sudo/Docker User */}
                      <div className="space-y-2.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                        <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-800 dark:text-slate-200">
                          <input
                            type="checkbox"
                            checked={config.host.proxmoxCreateSudoUser}
                            onChange={(e) => onChangeHost({ proxmoxCreateSudoUser: e.target.checked })}
                            className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
                          />
                          <span>
                            Create Non-Root Sudo &amp; Docker User (UID {config.host.puid}:{config.host.pgid})
                          </span>
                        </label>

                        {config.host.proxmoxCreateSudoUser && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <label className="block">
                              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                                LXC Username
                              </span>
                              <input
                                type="text"
                                value={config.host.proxmoxUsername}
                                onChange={(e) => onChangeHost({ proxmoxUsername: e.target.value })}
                                placeholder="arrstack"
                                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                              />
                            </label>
                            <label className="block">
                              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                                User Password (Optional)
                              </span>
                              <input
                                type="password"
                                value={config.host.proxmoxUserPassword}
                                onChange={(e) => onChangeHost({ proxmoxUserPassword: e.target.value })}
                                placeholder="Optional password for sudo/SSH"
                                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}

            {hasNestedMediaRoot && config.host.os === 'proxmox-lxc' && (
              <div className="sm:col-span-2 lg:col-span-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                    <span className="font-semibold">Nested /media/media warning:</span>{' '}
                    Because <code className="font-mono">{activeUnifiedPath}</code> mounts into LXC{' '}
                    <code className="font-mono">/mnt/data</code> where{' '}
                    <code className="font-mono">install.sh</code> creates{' '}
                    <code className="font-mono">torrents/</code> and{' '}
                    <code className="font-mono">media/</code>, media files will land in{' '}
                    <code className="font-mono">{activeUnifiedPath}/media/tv</code>. Use{' '}
                    <code className="font-mono">{suggestedDataRoot}</code> instead.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onChangeHost({ proxmoxZfsHostPath: suggestedDataRoot })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-500/50 bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Use {suggestedDataRoot}
                </button>
              </div>
            )}

            <div className="sm:col-span-2 lg:col-span-3 min-w-0">
              {(() => {
                const zfsTarget = deriveZfsDataset(config);
                return (
                  <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 text-xs font-mono overflow-x-auto max-w-full leading-relaxed">
                    {config.host.os === 'proxmox-lxc'
                      ? buildProxmoxCreatePreview(config)
                      : `# Executed automatically by ./install.sh when ZFS pool '${zfsTarget.pool}' exists:\nzfs create -p -o compression=lz4 -o atime=off -o recordsize=1M ${zfsTarget.dataset}`}
                  </pre>
                );
              })()}
            </div>
          </div>
        )}
      </section>

      {/* Storage Mount Topology & Path Inputs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 min-w-0">
        <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Host Directories &amp; Bind Mount Layout
            </h2>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => onChangeHost({ storageMode: 'unified' })}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  config.host.storageMode === 'unified'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Unified /data
              </button>
              <button
                type="button"
                onClick={() => onChangeHost({ storageMode: 'split-bind-mounts' })}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  config.host.storageMode === 'split-bind-mounts'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Split Bind Mounts
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <label className="block">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Compose Stack Name (Syncs Config Dir, LXC Hostname &amp; Network)
              </span>
              <input
                type="text"
                value={config.stackName}
                onChange={(e) => onRenameStack(e.target.value, 'stackName')}
                placeholder="media-stack"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </label>

            <label className="block">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                App Config Directory (Keep on SSD / Boot NVMe for SQLite speed)
              </span>
              <input
                type="text"
                value={config.host.configDir}
                onChange={(e) => onChangeHost({ configDir: e.target.value })}
                placeholder="/opt/media-stack/config"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </label>

            {config.host.storageMode === 'unified' ? (
              <div className="space-y-2">
                <label className="block">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Unified Pool / Drive Path (Mounted as /data — creates torrents/ &amp; media/ inside)
                  </span>
                  <input
                    type="text"
                    value={config.host.dataDir}
                    onChange={(e) => onChangeHost({ dataDir: e.target.value })}
                    placeholder="/tank/data"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </label>
                {hasNestedMediaRoot && config.host.os !== 'proxmox-lxc' && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                        <span className="font-semibold">Nested /media/media warning:</span>{' '}
                        <code className="font-mono">install.sh</code> creates{' '}
                        <code className="font-mono">torrents/</code> and{' '}
                        <code className="font-mono">media/</code> inside{' '}
                        <code className="font-mono">{activeUnifiedPath}</code>, producing{' '}
                        <code className="font-mono">{activeUnifiedPath}/media/tv</code>. Use{' '}
                        <code className="font-mono">{suggestedDataRoot}</code> instead.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onChangeHost({ dataDir: suggestedDataRoot })}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-500/50 bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Use {suggestedDataRoot}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5 pt-1">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Bind-mount separate ZFS datasets, NVMe scratch drives, or external HDDs into each container&apos;s <code className="font-mono">/data/*</code> paths:
                </p>

                <label className="block">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Downloads / Staging Path (-&gt; /data/torrents)
                  </span>
                  <input
                    type="text"
                    value={config.host.splitPaths.torrentsDir}
                    onChange={(e) =>
                      onChangeHost({
                        splitPaths: { ...config.host.splitPaths, torrentsDir: e.target.value },
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </label>

                {config.services.radarr.enabled && (
                  <label className="block">
                    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Movies Path (-&gt; /data/media/movies)
                    </span>
                    <input
                      type="text"
                      value={config.host.splitPaths.moviesDir}
                      onChange={(e) =>
                        onChangeHost({
                          splitPaths: { ...config.host.splitPaths, moviesDir: e.target.value },
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </label>
                )}

                {config.services.sonarr.enabled && (
                  <label className="block">
                    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      TV Series Path (-&gt; /data/media/tv)
                    </span>
                    <input
                      type="text"
                      value={config.host.splitPaths.tvDir}
                      onChange={(e) =>
                        onChangeHost({
                          splitPaths: { ...config.host.splitPaths, tvDir: e.target.value },
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </label>
                )}

                {config.services.sonarr.enabled && config.host.separateAnimeFolders && (
                  <label className="block">
                    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Anime TV Series Path (-&gt; /data/media/anime)
                    </span>
                    <input
                      type="text"
                      value={config.host.splitPaths.animeTvDir}
                      onChange={(e) =>
                        onChangeHost({
                          splitPaths: { ...config.host.splitPaths, animeTvDir: e.target.value },
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </label>
                )}

                {config.services.lidarr.enabled && (
                  <label className="block">
                    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Music Path (-&gt; /data/media/music)
                    </span>
                    <input
                      type="text"
                      value={config.host.splitPaths.musicDir}
                      onChange={(e) =>
                        onChangeHost({
                          splitPaths: { ...config.host.splitPaths, musicDir: e.target.value },
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </label>
                )}

                {config.services.books.enabled && (
                  <label className="block">
                    <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Books &amp; Audiobooks Path (-&gt; /data/media/books)
                    </span>
                    <input
                      type="text"
                      value={config.host.splitPaths.booksDir}
                      onChange={(e) =>
                        onChangeHost({
                          splitPaths: { ...config.host.splitPaths, booksDir: e.target.value },
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </label>
                )}
              </div>
            )}

            <label className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Separate Anime TV Series Folder
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Creates a dedicated <code className="font-mono">/data/media/anime</code> library for Sonarr TV alongside{' '}
                  <code className="font-mono">/data/media/tv</code> (anime films stay in{' '}
                  <code className="font-mono">/data/media/movies</code> for seamless Radarr &amp; Seerr tracking).
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.host.separateAnimeFolders}
                onChange={(e) => onChangeHost({ separateAnimeFolders: e.target.checked })}
                className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Enforce External / ZFS Mountpoint Guard in install.sh
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Aborts boot if your ZFS pool or external drive is unmounted so containers never fill up your boot/LVM disk.
                </div>
              </div>
              <input
                type="checkbox"
                checked={config.host.requireExternalMountCheck}
                onChange={(e) => onChangeHost({ requireExternalMountCheck: e.target.checked })}
                className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
              />
            </label>
          </div>
        </section>

        {/* Permissions + Custom Bind Mounts */}
        <div className="space-y-6 min-w-0">
          <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Linux File Permissions &amp; Timezone
            </h2>

            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  PUID
                </span>
                <input
                  type="number"
                  min={0}
                  value={config.host.puid}
                  onChange={(e) => onChangeHost({ puid: Number(e.target.value) || 0 })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="block">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  PGID
                </span>
                <input
                  type="number"
                  min={0}
                  value={config.host.pgid}
                  onChange={(e) => onChangeHost({ pgid: Number(e.target.value) || 0 })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="block">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  UMASK
                </span>
                <input
                  type="text"
                  value={config.host.umask}
                  onChange={(e) => onChangeHost({ umask: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </label>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200">
                  <Info className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span>
                    Check UID/GID with <code className="font-mono">id</code> (or <code className="font-mono">id -u</code> / <code className="font-mono">id -g</code>)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyIdCommand}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedIdCmd ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-500" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      Copy id
                    </>
                  )}
                </button>
              </div>
              {config.host.os === 'proxmox-lxc' ? (
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  Running <code className="font-mono">id</code> on a Proxmox VE host shell returns{' '}
                  <code className="font-mono tabular-nums">0:0</code> because you are logged in as PVE{' '}
                  <code className="font-mono">root</code>. Keep{' '}
                  <code className="font-mono tabular-nums">PUID=1000</code> /{' '}
                  <code className="font-mono tabular-nums">PGID=1000</code> here—<code className="font-mono">install.sh</code>{' '}
                  creates an unprivileged Debian 12 LXC where container <code className="font-mono tabular-nums">1000:1000</code> maps safely to host sub-IDs (<code className="font-mono tabular-nums">101000:101000</code>) on your ZFS bind mount.
                </p>
              ) : (
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                  Run <code className="font-mono">id</code> as your regular non-root user (avoid{' '}
                  <code className="font-mono">sudo su</code>, which returns <code className="font-mono tabular-nums">0:0</code>). Recommended for {activeOs.label}:{' '}
                  <code className="font-mono tabular-nums">{recommendedIds.puid}:{recommendedIds.pgid}</code>.
                </p>
              )}
            </div>

            {hasRootIds && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                    <span className="font-semibold">Warning · PUID/PGID 0 detected:</span>{' '}
                    {config.host.os === 'proxmox-lxc'
                      ? 'Do not copy 0:0 from your PVE root shell into container permissions; use 1000:1000 inside the unprivileged LXC.'
                      : 'Running containers as 0:0 creates root-owned files that are difficult to access over SMB/NFS.'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onChangeHost({
                      puid: recommendedIds.puid,
                      pgid: recommendedIds.pgid,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-500/50 bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-amber-950/50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Use {recommendedIds.puid}:{recommendedIds.pgid}
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Timezone (IANA TZ)
                </span>
                <input
                  type="text"
                  value={config.host.timezone}
                  onChange={(e) => onChangeHost({ timezone: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="block">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Docker Network Name
                </span>
                <input
                  type="text"
                  value={config.host.networkName}
                  onChange={(e) => onChangeHost({ networkName: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </label>
            </div>

            <div className="pt-2 min-w-0">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                Container Mount Mapping Preview
              </div>
              <pre className="p-3.5 rounded-lg bg-slate-950 text-slate-200 text-xs font-mono overflow-x-auto max-w-full leading-relaxed">
                {treeLines.join('\n')}
              </pre>
            </div>
          </section>

          {/* Extra Custom Bind Mounts */}
          <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3 min-w-0">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Additional Custom Bind Mounts (Optional)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Attach extra external drives, archive folders, or 4K pools directly into Jellyfin or Arr containers.
              </p>
            </div>

            <form onSubmit={handleAddBindMount} className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={mountHostPath}
                onChange={(e) => setMountHostPath(e.target.value)}
                placeholder="Host path (e.g. /mnt/usb-archive)"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <input
                type="text"
                value={mountContainerPath}
                onChange={(e) => setMountContainerPath(e.target.value)}
                placeholder="Container path (e.g. /data/archive)"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
              <select
                value={mountTarget}
                onChange={(e) => setMountTarget(e.target.value as CustomBindMount['target'])}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="all-media">Attach to Arr + Jellyfin</option>
                <option value="jellyfin-only">Attach to Jellyfin Only</option>
                <option value="downloads-only">Attach to qBittorrent Only</option>
              </select>
              <div className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mountReadOnly}
                    onChange={(e) => setMountReadOnly(e.target.checked)}
                    className="h-4 w-4 accent-amber-500 rounded"
                  />
                  Read-only (:ro)
                </label>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Mount
                </button>
              </div>
            </form>

            {config.host.customBindMounts.length > 0 && (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {config.host.customBindMounts.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-mono"
                  >
                    <span className="truncate text-slate-800 dark:text-slate-200">
                      {m.hostPath}:{m.containerPath}
                      {m.readOnly ? ':ro' : ''} · {m.target}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveBindMount(m.id)}
                      aria-label="Remove bind mount"
                      className="text-slate-400 hover:text-red-500 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
