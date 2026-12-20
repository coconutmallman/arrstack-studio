import React from 'react';
import {
  ArrowRight,
  LayoutGrid,
} from 'lucide-react';
import {
  BOOKS_ENGINE_OPTIONS,
  DASHBOARD_ENGINE_OPTIONS,
  PORTAINER_MODE_OPTIONS,
  SERVICE_CATALOG,
} from '../data/catalog';
import { getServiceImage } from '../lib/generators';
import {
  BooksEngine,
  DashboardEngine,
  DashboardIntegrationMode,
  PortainerMode,
  ServiceCatalogItem,
  ServiceId,
  StackConfig,
  StackMode,
  UpdatePolicy,
} from '../types/stack';

export type QuickBlueprintId =
  | 'full-suite'
  | 'movies-tv-starter'
  | 'minimal-core'
  | 'dashboard-only'
  | 'test-sandbox';

interface CatalogStepProps {
  config: StackConfig;
  selectedBlueprint: QuickBlueprintId | null;
  onToggleService: (id: ServiceId) => void;
  onUpdatePort: (id: ServiceId, port: number) => void;
  onSelectBooksEngine: (engine: BooksEngine) => void;
  onSelectDashboardEngine: (engine: DashboardEngine) => void;
  onChangeDashboardMode: (mode: DashboardIntegrationMode) => void;
  onChangeExistingDashboardNetwork: (network: string) => void;
  onChangeStackMode: (mode: StackMode) => void;
  onChangeExistingStackHost: (host: string) => void;
  onChangeHomepageTitle: (title: string) => void;
  onSelectPortainerMode: (mode: PortainerMode) => void;
  onChangePortainerAgentSecret: (secret: string) => void;
  onSelectUpdatePolicy: (policy: UpdatePolicy) => void;
  onApplyPreset: (preset: QuickBlueprintId) => void;
  onJumpToDeploy: () => void;
}

const CATEGORIES: ServiceCatalogItem['category'][] = [
  'Core Network & Download',
  'Media Automation',
  'Companion & Quality',
  'Streaming & Ops',
];

export const CatalogStep: React.FC<CatalogStepProps> = ({
  config,
  selectedBlueprint,
  onToggleService,
  onUpdatePort,
  onSelectBooksEngine,
  onSelectDashboardEngine,
  onChangeDashboardMode,
  onChangeExistingDashboardNetwork,
  onChangeStackMode,
  onChangeExistingStackHost,
  onChangeHomepageTitle,
  onSelectPortainerMode,
  onChangePortainerAgentSecret,
  onSelectUpdatePolicy,
  onApplyPreset,
  onJumpToDeploy,
}) => {
  const isDashboardOnly = config.stackMode === 'dashboard-only';

  const enabledCount = (Object.keys(config.services) as ServiceId[]).filter((id) => {
    if (!config.services[id].enabled) return false;
    if (isDashboardOnly) {
      return id !== 'homepage' && id !== 'updater';
    }
    if (id === 'homepage' && config.dashboardMode === 'existing-dashboard') return false;
    if (id === 'updater' && config.updatePolicy === 'manual') return false;
    return true;
  }).length;

  return (
    <div className="space-y-8 min-w-0">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
            01. Choose Your Stack Services
          </h1>
          <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-3xl">
            {isDashboardOnly
              ? 'Already running an ArrStack? Select only the apps and ports on your existing host to export clean dashboard YAML configs, an attachable Compose snippet, and step-by-step wiring directions.'
              : 'Gluetun VPN, qBittorrent, Prowlarr, and Jellyfin form your core pipeline. Toggle any automation or companion container individually, or switch to Dashboard Integration Only if you already have a running stack.'}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 shrink-0 self-start md:self-auto">
          <button
            type="button"
            onClick={() => onChangeStackMode('full-stack')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              !isDashboardOnly
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Full Stack Builder
          </button>
          <button
            type="button"
            onClick={() => onChangeStackMode('dashboard-only')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              isDashboardOnly
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Dashboard Only
          </button>
        </div>
      </div>

      {/* Quick Presets & 1-Click Test Sandbox */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827]">
        <div className="min-w-0">
          <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
            Quick Blueprints · {enabledCount} {isDashboardOnly ? 'existing services mapped' : 'active containers'}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {isDashboardOnly
              ? 'Dashboard-only mode exports Homepage, Homarr, Dashy, or Heimdall files without rebuilding your Arr stack.'
              : 'Start from a curated template, export dashboard-only integration snippets, or load sandbox credentials.'}
          </div>
        </div>

        {/* Mobile Dropdown */}
        <div className="md:hidden w-full">
          <label className="block">
            <span className="sr-only">Choose Quick Blueprint</span>
            <select
              value={selectedBlueprint ?? ''}
              onChange={(e) => {
                if (e.target.value) {
                  onApplyPreset(e.target.value as QuickBlueprintId);
                }
              }}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            >
              {!selectedBlueprint && <option value="">Custom configuration active</option>}
              <option value="full-suite">Full Media Suite</option>
              <option value="movies-tv-starter">Movies &amp; TV Starter</option>
              <option value="minimal-core">Minimal Core</option>
              <option value="dashboard-only">Dashboard Integration Only</option>
              <option value="test-sandbox">Load Test Sandbox</option>
            </select>
          </label>
        </div>

        {/* Tablet & Desktop Preset Buttons */}
        <div className="hidden md:flex flex-wrap items-center gap-2 shrink-0">
          {(
            [
              { id: 'full-suite', label: 'Full Media Suite' },
              { id: 'movies-tv-starter', label: 'Movies & TV Starter' },
              { id: 'minimal-core', label: 'Minimal Core' },
              { id: 'dashboard-only', label: 'Dashboard Integration Only' },
            ] as Array<{ id: QuickBlueprintId; label: string }>
          ).map((bp) => {
            const active = selectedBlueprint === bp.id || (bp.id === 'dashboard-only' && isDashboardOnly && selectedBlueprint === null);
            return (
              <button
                key={bp.id}
                type="button"
                aria-pressed={active}
                onClick={() => onApplyPreset(bp.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {bp.label}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={selectedBlueprint === 'test-sandbox'}
            onClick={() => onApplyPreset('test-sandbox')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              selectedBlueprint === 'test-sandbox'
                ? 'border-amber-500 bg-amber-500 text-slate-950'
                : 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90'
            }`}
          >
            Load Test Sandbox
          </button>
        </div>
      </div>

      {/* Existing ArrStack Dashboard Integration Panel */}
      {isDashboardOnly && (
        <section className="p-4 sm:p-5 rounded-xl border border-amber-500/40 bg-white dark:bg-[#111827] space-y-4 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <LayoutGrid className="w-4 h-4 text-amber-500 shrink-0" />
                <span>Existing ArrStack Dashboard Integration Settings</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                Configure your existing host IP/domain and Docker network, then toggle the apps &amp; ports below that you want wired into your dashboard snippets or standalone container.
              </p>
            </div>
            <button
              type="button"
              onClick={onJumpToDeploy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer self-start sm:self-auto"
            >
              <span>Jump to Test &amp; Export</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Integration Target
              </span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => onChangeDashboardMode('existing-dashboard')}
                  className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    config.dashboardMode === 'existing-dashboard'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Existing Snippets
                </button>
                <button
                  type="button"
                  onClick={() => onChangeDashboardMode('new-container')}
                  className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    config.dashboardMode === 'new-container'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  New Container
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {config.dashboardMode === 'existing-dashboard'
                  ? 'Exports YAML blocks, Compose snippet & merge guide only.'
                  : 'Deploys a standalone dashboard container attached to your existing network.'}
              </p>
            </div>

            <label className="block">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Dashboard Platform
              </span>
              <select
                value={config.dashboardEngine}
                onChange={(e) => onSelectDashboardEngine(e.target.value as DashboardEngine)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                {(Object.keys(DASHBOARD_ENGINE_OPTIONS) as DashboardEngine[]).map((eng) => (
                  <option key={eng} value={eng}>
                    {DASHBOARD_ENGINE_OPTIONS[eng].label}
                  </option>
                ))}
              </select>
              {config.dashboardMode === 'new-container' && (
                <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <span>Dashboard Port</span>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={config.services.homepage.port}
                    onChange={(e) => onUpdatePort('homepage', Number(e.target.value) || 3010)}
                    className="w-24 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-right font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}
            </label>

            <label className="block">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Existing ArrStack Host / LAN IP
              </span>
              <input
                type="text"
                value={config.existingStackHost}
                onChange={(e) => onChangeExistingStackHost(e.target.value)}
                placeholder="192.168.1.50"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Used for browser href links and cross-host dashboard widgets.
              </span>
            </label>

            <div className="space-y-2.5">
              <label className="block">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Existing Docker Network
                </span>
                <input
                  type="text"
                  value={config.existingDashboardNetwork}
                  onChange={(e) => onChangeExistingDashboardNetwork(e.target.value)}
                  placeholder="media-stack_net"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </label>

              <label className="block">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Dashboard Title
                </span>
                <input
                  type="text"
                  value={config.homepage.title}
                  onChange={(e) => onChangeHomepageTitle(e.target.value)}
                  placeholder="Media Command Center"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </label>
            </div>
          </div>
        </section>
      )}

      {CATEGORIES.map((category) => {
        const items = SERVICE_CATALOG.filter((s) => s.category === category).filter((s) =>
          isDashboardOnly ? s.id !== 'updater' && s.id !== 'homepage' : true,
        );
        if (items.length === 0) return null;
        return (
          <section key={category} className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {category}
              </h2>
              {isDashboardOnly && category === 'Core Network & Download' && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Toggle the services running on your existing stack and match their ports
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {items.map((item) => {
                const state = config.services[item.id];
                const isUpdaterManual = item.id === 'updater' && config.updatePolicy === 'manual';
                const isExistingDash =
                  item.id === 'homepage' && state.enabled && config.dashboardMode === 'existing-dashboard';
                const active = state.enabled && !isUpdaterManual;
                const resolvedImage = isExistingDash
                  ? 'dashboard-snippets/* (no container)'
                  : getServiceImage(config, item.id);
                const lockAlwaysOn = item.required && !isDashboardOnly;

                return (
                  <div
                    key={item.id}
                    className={`p-4 sm:p-5 rounded-xl border transition-colors min-w-0 ${
                      active
                        ? 'border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827]'
                        : 'border-slate-200/80 dark:border-slate-800/70 bg-slate-50/70 dark:bg-[#0E131D] opacity-75'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {item.role}
                          {lockAlwaysOn && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="text-amber-600 dark:text-amber-400 font-medium">
                                Core Required
                              </span>
                            </>
                          )}
                          {item.routedThroughVpn && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                                Routed via Gluetun
                              </span>
                            </>
                          )}
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50 mt-1 truncate">
                          {item.id === 'books'
                            ? BOOKS_ENGINE_OPTIONS[config.booksEngine].label.split(' (')[0]
                            : item.id === 'homepage'
                              ? isExistingDash
                                ? `Integrate Existing ${DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].shortName}`
                                : `${DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].shortName} Dashboard`
                              : item.id === 'portainer'
                                ? PORTAINER_MODE_OPTIONS[config.portainerMode].shortName
                                : item.name}
                        </h3>
                      </div>

                      {lockAlwaysOn ? (
                        <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0 pt-0.5">
                          Always On
                        </span>
                      ) : (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={state.enabled}
                          aria-label={`Toggle ${item.name}`}
                          onClick={() => onToggleService(item.id)}
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-amber-500 ${
                            state.enabled
                              ? 'bg-amber-500'
                              : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                              state.enabled ? 'translate-x-5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      )}
                    </div>

                    <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      {item.description}
                    </p>

                    {/* Books Engine Picker */}
                    {item.id === 'books' && state.enabled && (
                      <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Book & Audiobook Engine
                        </label>
                        <select
                          value={config.booksEngine}
                          onChange={(e) => onSelectBooksEngine(e.target.value as BooksEngine)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                        >
                          {(Object.keys(BOOKS_ENGINE_OPTIONS) as BooksEngine[]).map((eng) => (
                            <option key={eng} value={eng}>
                              {BOOKS_ENGINE_OPTIONS[eng].label}
                            </option>
                          ))}
                        </select>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {BOOKS_ENGINE_OPTIONS[config.booksEngine].summary}
                        </p>
                      </div>
                    )}

                    {/* Dashboard Engine & Setup Mode Picker */}
                    {item.id === 'homepage' && state.enabled && (
                      <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                        <div>
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                            Setup Mode
                          </span>
                          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                            <button
                              type="button"
                              onClick={() => onChangeDashboardMode('new-container')}
                              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                                config.dashboardMode === 'new-container'
                                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                              }`}
                            >
                              Deploy New
                            </button>
                            <button
                              type="button"
                              onClick={() => onChangeDashboardMode('existing-dashboard')}
                              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                                config.dashboardMode === 'existing-dashboard'
                                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                              }`}
                            >
                              Integrate Existing
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                            {isExistingDash
                              ? 'Your Existing Dashboard Platform'
                              : 'Dashboard Service'}
                          </label>
                          <select
                            value={config.dashboardEngine}
                            onChange={(e) =>
                              onSelectDashboardEngine(e.target.value as DashboardEngine)
                            }
                            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                          >
                            {(Object.keys(DASHBOARD_ENGINE_OPTIONS) as DashboardEngine[]).map(
                              (eng) => (
                                <option key={eng} value={eng}>
                                  {DASHBOARD_ENGINE_OPTIONS[eng].label}
                                </option>
                              ),
                            )}
                          </select>
                        </div>

                        {isExistingDash ? (
                          <div className="space-y-2">
                            <label className="block">
                              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                                Existing Docker Network (Optional)
                              </span>
                              <input
                                type="text"
                                value={config.existingDashboardNetwork}
                                onChange={(e) =>
                                  onChangeExistingDashboardNetwork(e.target.value)
                                }
                                placeholder="e.g. proxy or homelab_net"
                                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                              />
                            </label>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              Skips launching a duplicate container and exports copy-ready config snippets and endpoint tables inside <code className="font-mono">dashboard-snippets/</code>.
                            </p>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].summary}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Portainer Agent vs Full Portainer CE Picker */}
                    {item.id === 'portainer' && state.enabled && (
                      <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                        <div>
                          <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                            Deployment Mode
                          </span>
                          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                            <button
                              type="button"
                              onClick={() => onSelectPortainerMode('agent')}
                              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                                config.portainerMode === 'agent'
                                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                              }`}
                            >
                              Portainer Agent
                            </button>
                            <button
                              type="button"
                              onClick={() => onSelectPortainerMode('server')}
                              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                                config.portainerMode === 'server'
                                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                              }`}
                            >
                              Full Portainer CE
                            </button>
                          </div>
                        </div>

                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {PORTAINER_MODE_OPTIONS[config.portainerMode].summary}
                        </p>

                        {config.portainerMode === 'agent' && (
                          <label className="block">
                            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                              Agent Shared Secret (Optional)
                            </span>
                            <input
                              type="password"
                              value={config.portainerAgentSecret}
                              onChange={(e) => onChangePortainerAgentSecret(e.target.value)}
                              placeholder="Leave blank or set AGENT_SECRET for your Portainer server"
                              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                            />
                          </label>
                        )}
                      </div>
                    )}

                    {/* Update Policy Picker */}
                    {item.id === 'updater' && (
                      <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Container Update Strategy (containrrr/watchtower is deprecated)
                        </label>
                        <select
                          value={config.updatePolicy}
                          onChange={(e) => onSelectUpdatePolicy(e.target.value as UpdatePolicy)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                        >
                          <option value="manual">
                            Manual Safe Updates (Recommended — ./install.sh --update)
                          </option>
                          <option value="wud">
                            WUD (What&apos;s Up Docker — Update Notifications Only)
                          </option>
                          <option value="watchtower-fork">
                            nickfedor/watchtower (Maintained Auto-Update Fork)
                          </option>
                        </select>
                      </div>
                    )}

                    <div className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                      <code className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                        {resolvedImage}
                      </code>

                      {item.defaultPort > 0 &&
                      active &&
                      !isExistingDash &&
                      (item.id !== 'updater' || config.updatePolicy === 'wud') ? (
                        <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 shrink-0">
                          <span>Port</span>
                          <input
                            type="number"
                            min={1}
                            max={65535}
                            value={state.port}
                            onChange={(e) => onUpdatePort(item.id, Number(e.target.value) || 0)}
                            className="w-20 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-right font-mono tabular-nums text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                          />
                        </label>
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500 shrink-0">
                          {isExistingDash
                            ? 'Snippets only'
                            : active
                              ? 'No WebUI port'
                              : 'Disabled'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
};
