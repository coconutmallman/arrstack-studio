import React, { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  DASHBOARD_ENGINE_OPTIONS,
  INDEXER_BUNDLE_PRESETS,
  PROWLARR_INDEXER_PRESETS,
  TRASH_PROFILE_OPTIONS,
} from '../data/catalog';
import {
  AutomationDepth,
  CustomTorznabFeed,
  HwAccelType,
  RemoteAccessMode,
  StackConfig,
} from '../types/stack';

interface TrackersAndMediaStepProps {
  config: StackConfig;
  onToggleIndexer: (id: string) => void;
  onSetSelectedIndexers: (ids: string[]) => void;
  onAddCustomTorznab: (feed: CustomTorznabFeed) => void;
  onRemoveCustomTorznab: (id: string) => void;
  onToggleTrashProfile: (app: 'sonarr' | 'radarr', profileId: string) => void;
  onChangeRecyclarrSchedule: (schedule: StackConfig['recyclarr']['syncSchedule']) => void;
  onChangeJellyfin: (patch: Partial<StackConfig['jellyfin']>) => void;
  onChangeRemoteAccess: (patch: Partial<StackConfig['remoteAccess']>) => void;
  onChangeAutomationDepth: (depth: AutomationDepth) => void;
  onChangeHomepageTitle: (title: string) => void;
}

export const TrackersAndMediaStep: React.FC<TrackersAndMediaStepProps> = ({
  config,
  onToggleIndexer,
  onSetSelectedIndexers,
  onAddCustomTorznab,
  onRemoveCustomTorznab,
  onToggleTrashProfile,
  onChangeRecyclarrSchedule,
  onChangeJellyfin,
  onChangeRemoteAccess,
  onChangeAutomationDepth,
  onChangeHomepageTitle,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'pure-legal'>('all');
  const [torznabName, setTorznabName] = useState('');
  const [torznabUrl, setTorznabUrl] = useState('');
  const [torznabKey, setTorznabKey] = useState('');

  const filteredIndexers = useMemo(() => {
    return PROWLARR_INDEXER_PRESETS.filter((idx) => {
      const matchesScope =
        scopeFilter === 'all' || idx.contentScope === 'Pure Public Domain / FOSS';
      const matchesCategory =
        categoryFilter === 'All' ||
        idx.categories.includes(categoryFilter as typeof idx.categories[number]);
      const q = search.trim().toLowerCase();
      const matchesQuery =
        !q ||
        idx.name.toLowerCase().includes(q) ||
        idx.description.toLowerCase().includes(q) ||
        idx.legalExamples.toLowerCase().includes(q);
      return matchesScope && matchesCategory && matchesQuery;
    });
  }, [search, categoryFilter, scopeFilter]);

  const handleAddFeed = (e: React.FormEvent) => {
    e.preventDefault();
    if (!torznabName.trim() || !torznabUrl.trim()) return;
    onAddCustomTorznab({
      id: `torznab-${Date.now()}`,
      name: torznabName.trim(),
      url: torznabUrl.trim(),
      apiKey: torznabKey.trim(),
    });
    setTorznabName('');
    setTorznabUrl('');
    setTorznabKey('');
  };

  const selectedSet = new Set(config.prowlarr.selectedIndexers);
  const activeIndexerPresetId =
    INDEXER_BUNDLE_PRESETS.find(
      (preset) =>
        selectedSet.size === preset.indexerIds.length &&
        preset.indexerIds.every((id) => selectedSet.has(id)),
    )?.id ?? '';

  return (
    <div className="space-y-8 min-w-0">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
          04. Prowlarr Trackers, TRaSH Guides &amp; Jellyfin
        </h1>
        <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-3xl">
          Select curated public-domain, FOSS, and general-purpose indexers for Prowlarr, pick
          community TRaSH quality profiles for Recyclarr, and configure Jellyfin hardware transcoding.
        </p>
      </div>

      {/* Prowlarr Trackers */}
      <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Prowlarr Indexers &amp; Trackers · {config.prowlarr.selectedIndexers.length} selected
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Curated presets include only pure FOSS/public-domain archives and broad multi-purpose
              indexes that host freely distributable content. Sites dedicated strictly to unauthorized
              releases are excluded; you may add any custom indexer URL manually below at your own discretion.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2 shrink-0">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter trackers..."
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setScopeFilter('all')}
                className={`flex-1 sm:flex-initial px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  scopeFilter === 'all'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                All Curated
              </button>
              <button
                type="button"
                onClick={() => setScopeFilter('pure-legal')}
                className={`flex-1 sm:flex-initial px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  scopeFilter === 'pure-legal'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Pure FOSS / Public Domain
              </button>
            </div>
          </div>
        </div>

        {/* Quick Indexer Presets */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Quick Indexer Presets
          </div>

          {/* Mobile Dropdown */}
          <div className="md:hidden grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              value={activeIndexerPresetId}
              onChange={(e) => {
                const chosen = INDEXER_BUNDLE_PRESETS.find((p) => p.id === e.target.value);
                if (chosen) onSetSelectedIndexers(chosen.indexerIds);
              }}
              aria-label="Quick Indexer Preset"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              {!activeIndexerPresetId && (
                <option value="">Custom selection ({config.prowlarr.selectedIndexers.length})</option>
              )}
              {INDEXER_BUNDLE_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  Preset: {preset.label}
                </option>
              ))}
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              aria-label="Filter Indexers by Category"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              {['All', 'Movies', 'TV', 'Anime', 'Music', 'Books', 'Software'].map((cat) => (
                <option key={cat} value={cat}>
                  Category: {cat}
                </option>
              ))}
            </select>
          </div>

          {/* Tablet & Desktop Preset Buttons */}
          <div className="hidden md:flex flex-wrap items-center gap-2">
            {INDEXER_BUNDLE_PRESETS.map((preset) => {
              const isExactMatch = activeIndexerPresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  title={preset.description}
                  onClick={() => onSetSelectedIndexers(preset.indexerIds)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                    isExactMatch
                      ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="hidden md:flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 w-fit max-w-full">
          {['All', 'Movies', 'TV', 'Anime', 'Music', 'Books', 'Software'].map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                categoryFilter === cat
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredIndexers.map((idx) => {
            const checked = config.prowlarr.selectedIndexers.includes(idx.id);
            return (
              <label
                key={idx.id}
                className={`flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                  checked
                    ? 'border-amber-500/70 bg-amber-500/5'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggleIndexer(idx.id)}
                  className="mt-0.5 h-4 w-4 accent-amber-500 rounded cursor-pointer"
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {idx.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    <span
                      className={
                        idx.contentScope === 'Pure Public Domain / FOSS'
                          ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                          : ''
                      }
                    >
                      {idx.contentScope}
                    </span>
                    <span aria-hidden="true"> · </span>
                    {idx.categories.join(', ')}
                    {idx.requiresFlareSolverr && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className="text-amber-600 dark:text-amber-400">
                          Uses FlareSolverr
                        </span>
                      </>
                    )}
                    {idx.requiresAuth && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className="text-sky-600 dark:text-sky-400">
                          Requires account login in Prowlarr
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    {idx.description}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Legal catalog examples: {idx.legalExamples}
                  </p>
                </div>
              </label>
            );
          })}
        </div>

        {/* Custom Manual / Private Torznab Builder */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div>
            <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Manual Custom Indexer / Private Torznab Feed (User-Supplied)
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Enter any additional Torznab/Newznab tracker URL and API key manually. You are solely responsible for content sourced from manually added trackers.
            </p>
          </div>

          <form onSubmit={handleAddFeed} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input
              type="text"
              value={torznabName}
              onChange={(e) => setTorznabName(e.target.value)}
              placeholder="Tracker name"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            <input
              type="url"
              value={torznabUrl}
              onChange={(e) => setTorznabUrl(e.target.value)}
              placeholder="https://tracker.example/api"
              className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={torznabKey}
                onChange={(e) => setTorznabKey(e.target.value)}
                placeholder="API key"
                className="min-w-0 flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
          </form>

          {config.prowlarr.customTorznab.length > 0 && (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {config.prowlarr.customTorznab.map((feed) => (
                <div
                  key={feed.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {feed.name}
                    </span>
                    <span className="mx-2 text-slate-400">·</span>
                    <code className="font-mono text-slate-500 dark:text-slate-400 truncate">
                      {feed.url}
                    </code>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveCustomTorznab(feed.id)}
                    aria-label={`Remove ${feed.name}`}
                    className="text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Dedicated Sections Grid: Recyclarr, Jellyfin, Dashboard, Remote Access & Automation */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start min-w-0">
        {/* Section 2: TRaSH Guides & Recyclarr */}
        <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                TRaSH Guides via Recyclarr
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {config.services.recyclarr.enabled
                  ? 'Generates recyclarr.yml with vetted custom formats.'
                  : 'Recyclarr is currently disabled in Step 01.'}
              </p>
            </div>

            <select
              disabled={!config.services.recyclarr.enabled}
              value={config.recyclarr.syncSchedule}
              onChange={(e) =>
                onChangeRecyclarrSchedule(
                  e.target.value as StackConfig['recyclarr']['syncSchedule'],
                )
              }
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-50"
            >
              <option value="daily">Sync Daily</option>
              <option value="weekly">Sync Weekly</option>
              <option value="manual">Manual Sync Only</option>
            </select>
          </div>

          <div className="space-y-2.5">
            {TRASH_PROFILE_OPTIONS.map((opt) => {
              const appEnabled =
                opt.app === 'sonarr'
                  ? config.services.sonarr.enabled
                  : config.services.radarr.enabled;
              const selectedList =
                opt.app === 'sonarr'
                  ? config.recyclarr.sonarrProfiles
                  : config.recyclarr.radarrProfiles;
              const checked = selectedList.includes(opt.id);

              return (
                <label
                  key={opt.id}
                  className={`flex items-start gap-3 p-3 rounded-lg border transition-colors ${
                    !appEnabled || !config.services.recyclarr.enabled
                      ? 'opacity-45 cursor-not-allowed border-slate-200 dark:border-slate-800'
                      : checked
                        ? 'border-amber-500/70 bg-amber-500/5 cursor-pointer'
                        : 'border-slate-200 dark:border-slate-800 cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={!appEnabled || !config.services.recyclarr.enabled}
                    checked={checked}
                    onChange={() => onToggleTrashProfile(opt.app, opt.id)}
                    className="mt-0.5 h-4 w-4 accent-amber-500 rounded"
                  />
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {opt.app === 'sonarr' ? 'Sonarr' : 'Radarr'} · {opt.name}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {opt.description}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        </section>

        {/* Section 3: Jellyfin Hardware Transcoding */}
        <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Jellyfin Hardware Transcoding
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Select GPU passthrough flags for Jellyfin video transcoding.
            </p>
          </div>

          <div className="md:hidden">
            <select
              value={config.jellyfin.hwAccel}
              onChange={(e) => onChangeJellyfin({ hwAccel: e.target.value as HwAccelType })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              <option value="none">CPU Software Only (Universal)</option>
              <option value="intel-qsv">Intel QuickSync (/dev/dri)</option>
              <option value="amd-vaapi">AMD VA-API (/dev/dri)</option>
              <option value="nvidia-nvenc">NVIDIA NVENC (nvidia-container-toolkit)</option>
            </select>
          </div>

          <div className="hidden md:grid sm:grid-cols-2 gap-2.5">
            {(
              [
                { id: 'none', label: 'CPU Software Only', sub: 'Universal compatibility' },
                { id: 'intel-qsv', label: 'Intel QuickSync', sub: 'Passes /dev/dri:/dev/dri' },
                { id: 'amd-vaapi', label: 'AMD VA-API', sub: 'Passes /dev/dri:/dev/dri' },
                { id: 'nvidia-nvenc', label: 'NVIDIA NVENC', sub: 'Uses nvidia-container-toolkit' },
              ] as Array<{ id: HwAccelType; label: string; sub: string }>
            ).map((hw) => (
              <button
                key={hw.id}
                type="button"
                onClick={() => onChangeJellyfin({ hwAccel: hw.id })}
                className={`p-3 text-left rounded-lg border transition-colors cursor-pointer ${
                  config.jellyfin.hwAccel === hw.id
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {hw.label}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {hw.sub}
                </div>
              </button>
            ))}
          </div>

          {config.host.os === 'proxmox-lxc' && config.jellyfin.hwAccel !== 'none' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {config.jellyfin.hwAccel === 'nvidia-nvenc'
                ? 'Proxmox LXC note: NVIDIA NVENC requires matching NVIDIA host + LXC kernel drivers and nvidia-container-toolkit.'
                : `Proxmox LXC note: install.sh automatically passes /dev/dri from your PVE host into LXC ${config.host.proxmoxLxcId || '105'} if present, or falls back to CPU transcoding if missing.`}
            </p>
          )}

          <label className="block pt-2 border-t border-slate-200 dark:border-slate-800">
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Jellyfin Published Server URL (Optional)
            </span>
            <input
              type="text"
              value={config.jellyfin.publishedServerUrl}
              onChange={(e) => onChangeJellyfin({ publishedServerUrl: e.target.value })}
              placeholder="http://192.168.1.50:8096"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </label>
        </section>

        {/* Section 4: Remote Access & Reverse Proxy */}
        <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Remote Access Method
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Choose how you connect to Jellyfin, Seerr, and your dashboard away from home.
            </p>
          </div>

          <div className="md:hidden">
            <select
              value={config.remoteAccess.mode}
              onChange={(e) => onChangeRemoteAccess({ mode: e.target.value as RemoteAccessMode })}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              <option value="lan-only">LAN Only (No Proxy)</option>
              <option value="caddy-https">Caddy Reverse Proxy (HTTPS)</option>
              <option value="tailscale">Tailscale Mesh VPN</option>
              <option value="cloudflare-tunnel">Cloudflare Tunnel (cloudflared)</option>
            </select>
          </div>

          <div className="hidden md:grid sm:grid-cols-2 gap-2.5">
            {(
              [
                {
                  id: 'lan-only',
                  title: 'LAN Only (No Proxy)',
                  desc: 'Access services via server IP:port on your home network.',
                },
                {
                  id: 'caddy-https',
                  title: 'Caddy Reverse Proxy (HTTPS)',
                  desc: 'Generates Caddyfile with automatic TLS for custom domains.',
                },
                {
                  id: 'tailscale',
                  title: 'Tailscale Mesh VPN',
                  desc: 'Private zero-port-forward access for your devices only.',
                },
                {
                  id: 'cloudflare-tunnel',
                  title: 'Cloudflare Tunnel (cloudflared)',
                  desc: 'Zero-Trust outbound tunnel without opening router ports.',
                },
              ] as Array<{ id: RemoteAccessMode; title: string; desc: string }>
            ).map((rm) => (
              <button
                key={rm.id}
                type="button"
                onClick={() => onChangeRemoteAccess({ mode: rm.id })}
                className={`p-3 text-left rounded-lg border transition-colors cursor-pointer ${
                  config.remoteAccess.mode === rm.id
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {rm.title}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {rm.desc}
                </p>
              </button>
            ))}
          </div>

          {config.remoteAccess.mode === 'caddy-https' && (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <label className="block sm:col-span-2">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Domain / LAN Hostname
                </span>
                <input
                  type="text"
                  value={config.remoteAccess.domain}
                  onChange={(e) => onChangeRemoteAccess({ domain: e.target.value })}
                  placeholder="media.home.arpa"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  HTTP Port
                </span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={config.remoteAccess.caddyHttpPort}
                  onChange={(e) =>
                    onChangeRemoteAccess({ caddyHttpPort: Number(e.target.value) || 80 })
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </label>
              <label className="block">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  HTTPS Port
                </span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={config.remoteAccess.caddyHttpsPort}
                  onChange={(e) =>
                    onChangeRemoteAccess({ caddyHttpsPort: Number(e.target.value) || 443 })
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
                />
              </label>
            </div>
          )}

          {config.remoteAccess.mode === 'tailscale' && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <label className="block">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Tailscale Machine Hostname
                </span>
                <input
                  type="text"
                  value={config.remoteAccess.tailscaleHostname}
                  onChange={(e) => onChangeRemoteAccess({ tailscaleHostname: e.target.value })}
                  placeholder="arrstack"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </label>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                For security, <code className="font-mono">TAILSCALE_AUTHKEY=</code> is exported blank inside <code className="font-mono">.env</code>—paste your Tailscale auth key directly on your server before running <code className="font-mono">./install.sh</code>.
              </p>
            </div>
          )}

          {config.remoteAccess.mode === 'cloudflare-tunnel' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-slate-800">
              For security, <code className="font-mono">CLOUDFLARE_TUNNEL_TOKEN=</code> is exported blank inside <code className="font-mono">.env</code>. Paste your tunnel token directly on your server and route hostnames to <code className="font-mono">http://jellyfin:8096</code> or <code className="font-mono">http://seerr:5055</code>.
            </p>
          )}
        </section>

        {/* Section 5: Post-Install Automation Depth */}
        <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3 min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Post-Install Automation Depth
          </h2>

          <div className="md:hidden">
            <select
              value={config.automationDepth}
              onChange={(e) => onChangeAutomationDepth(e.target.value as AutomationDepth)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100"
            >
              <option value="full-api-wire">Full API Auto-Wiring + Permissions (Recommended)</option>
              <option value="compose-and-permissions">Compose + Directory &amp; Permissions Only</option>
              <option value="checklist-only">Checklist Only (Manual Setup)</option>
            </select>
          </div>

          <div className="hidden md:block space-y-3">
            {(
              [
                {
                  id: 'full-api-wire',
                  title: 'Full API Auto-Wiring + Permissions (Recommended)',
                  desc: 'install.sh sets PUID/PGID permissions, boots Docker, and executes auto-wire.py to link Prowlarr, FlareSolverr, qBittorrent, root folders, and Recyclarr.',
                },
                {
                  id: 'compose-and-permissions',
                  title: 'Compose + Directory & Permissions Script Only',
                  desc: 'Creates storage folders and starts containers cleanly; skips running auto-wire.py so you can configure APIs manually.',
                },
                {
                  id: 'checklist-only',
                  title: 'Checklist Only (Manual Setup)',
                  desc: 'Exports docker-compose.yml, .env, and README-FIRST.md checklist without automatic API calls.',
                },
              ] as Array<{ id: AutomationDepth; title: string; desc: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeAutomationDepth(opt.id)}
                className={`w-full p-3 text-left rounded-lg border transition-colors cursor-pointer ${
                  config.automationDepth === opt.id
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {opt.title}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                  {opt.desc}
                </p>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Section 6: Dedicated Dashboard Settings */}
      <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Dashboard Configuration ({DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].shortName})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {!config.services.homepage.enabled
                ? 'Dashboard service is currently disabled in Step 01.'
                : config.dashboardMode === 'existing-dashboard'
                  ? `Integrating into your existing ${DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].shortName} setup (snippets generated in dashboard-snippets/, no duplicate container deployed).`
                  : DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].summary}
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
            {!config.services.homepage.enabled
              ? 'Disabled'
              : config.dashboardMode === 'existing-dashboard'
                ? 'Existing Setup · Snippets'
                : `Port :${config.services.homepage.port}`}
          </span>
        </div>

        {config.services.homepage.enabled &&
          (config.dashboardEngine === 'homepage' || config.dashboardEngine === 'dashy') && (
            <label className="block max-w-md pt-2 border-t border-slate-200 dark:border-slate-800">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].shortName} Dashboard Title
              </span>
              <input
                type="text"
                value={config.homepage.title}
                onChange={(e) => onChangeHomepageTitle(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </label>
          )}
      </section>
    </div>
  );
};
