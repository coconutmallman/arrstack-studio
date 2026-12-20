import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  Download,
  ExternalLink,
  Github,
  Info,
  Moon,
  Network,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Upload,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { CatalogStep, QuickBlueprintId } from './components/CatalogStep';
import { DeployAndTestStep } from './components/DeployAndTestStep';
import { DisclaimerOverlay } from './components/DisclaimerOverlay';
import { PortMatrixModal } from './components/PortMatrixModal';
import { ResetConfirmModal } from './components/ResetConfirmModal';
import { ResourcesPage } from './components/ResourcesPage';
import { StackHealthMonitor } from './components/StackHealthMonitor';
import { StorageStep } from './components/StorageStep';
import { TrackersAndMediaStep } from './components/TrackersAndMediaStep';
import { VpnStep } from './components/VpnStep';
import {
  BOOKS_ENGINE_OPTIONS,
  DASHBOARD_ENGINE_OPTIONS,
  DEFAULT_STACK_CONFIG,
  PORTAINER_MODE_OPTIONS,
  SERVICE_CATALOG,
  VPN_PROVIDER_PRESETS,
  createPresetConfig,
  deriveConfigDirForOs,
  deriveDataDirForOs,
  deriveNetworkName,
  getRecommendedUidGid,
  normalizeStackConfig,
  normalizeStackSlug,
  safeClone,
} from './data/catalog';
import {
  isZfsPreset,
  sanitizeSlug,
  suggestNonNestedDataRoot,
  validateStackConfig,
} from './lib/generators';
import {
  AutomationDepth,
  BooksEngine,
  CustomTorznabFeed,
  DashboardEngine,
  DashboardIntegrationMode,
  MonitoringConfig,
  PortainerMode,
  ServiceId,
  StackConfig,
  StackMode,
  UpdatePolicy,
  ValidationIssue,
  VpnCredentials,
  VpnProtocol,
  VpnProvider,
} from './types/stack';

type StepId = 'catalog' | 'storage' | 'vpn' | 'indexers' | 'deploy';

const STEPS: Array<{ id: StepId; number: string; label: string; shortLabel: string }> = [
  { id: 'catalog', number: '01', label: 'Stack & Apps', shortLabel: 'Apps' },
  { id: 'storage', number: '02', label: 'Storage & Permissions', shortLabel: 'Storage' },
  { id: 'vpn', number: '03', label: 'Gluetun VPN & Client', shortLabel: 'VPN' },
  { id: 'indexers', number: '04', label: 'Trackers & TRaSH', shortLabel: 'Indexers' },
  { id: 'deploy', number: '05', label: 'Test & Export', shortLabel: 'Deploy' },
];

const NEXT_STEP_META: Record<StepId, { next: StepId; label: string; shortLabel: string } | null> = {
  catalog: { next: 'storage', label: 'Continue to Storage', shortLabel: 'Continue' },
  storage: { next: 'vpn', label: 'Continue to VPN', shortLabel: 'Continue' },
  vpn: { next: 'indexers', label: 'Continue to Indexers', shortLabel: 'Continue' },
  indexers: { next: 'deploy', label: 'Review, Test & Export', shortLabel: 'Continue' },
  deploy: null,
};

const PREV_STEP_META: Record<StepId, { prev: StepId; label: string } | null> = {
  catalog: null,
  storage: { prev: 'catalog', label: 'Back' },
  vpn: { prev: 'storage', label: 'Back' },
  indexers: { prev: 'vpn', label: 'Back' },
  deploy: { prev: 'indexers', label: 'Back' },
};

const STORAGE_KEY = 'arrstack_studio_config_v1';
const DISCLAIMER_ACK_KEY = 'arrstack_disclaimer_ack_v1';
const GITHUB_REPO_URL = 'https://github.com/arrstack-studio/arrstack-studio';

export default function App() {
  const [step, setStep] = useState<StepId>('catalog');
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [healthMonitorOpen, setHealthMonitorOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(true);
  const [dockerSocketAvailable, setDockerSocketAvailable] = useState(false);
  const [exportingTop, setExportingTop] = useState(false);
  const [portMatrixOpen, setPortMatrixOpen] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [mobileOptionsOpen, setMobileOptionsOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const [appRuntimeError, setAppRuntimeError] = useState<string | null>(null);
  const [selectedBlueprint, setSelectedBlueprint] = useState<QuickBlueprintId | null>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) ? null : 'full-suite';
    } catch {
      return 'full-suite';
    }
  });
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const mobileOptionsRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [disclaimerOpen, setDisclaimerOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DISCLAIMER_ACK_KEY) !== '1';
    } catch {
      return true;
    }
  });

  const [config, setConfig] = useState<StackConfig>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return normalizeStackConfig(JSON.parse(saved));
      }
    } catch {
      // Ignore invalid localStorage state
    }
    return safeClone(DEFAULT_STACK_CONFIG);
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // Ignore quota errors
    }
  }, [config]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { dockerSocketAvailable?: boolean } | null) => {
        if (active && data?.dockerSocketAvailable) {
          setDockerSocketAvailable(true);
        }
      })
      .catch(() => {
        // Health endpoint unavailable during static preview
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const isIgnoredRuntimeNoise = (msg: string) => {
      const lower = msg.toLowerCase();
      return (
        lower.includes('resizeobserver loop') ||
        lower.includes('websocket closed without opened') ||
        lower.includes('failed to connect to websocket') ||
        lower.includes('[vite]')
      );
    };

    const handleWindowError = (event: ErrorEvent) => {
      const msg = event.message || event.error?.message || 'Unexpected runtime error';
      if (isIgnoredRuntimeNoise(msg)) {
        event.preventDefault();
        return;
      }
      setAppRuntimeError(msg);
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      event.preventDefault();
      const reason = event.reason;
      const msg =
        reason instanceof Error
          ? reason.message
          : typeof reason === 'string'
            ? reason
            : 'Unexpected async error occurred';
      if (isIgnoredRuntimeNoise(msg)) return;
      setAppRuntimeError(msg);
    };

    window.addEventListener('error', handleWindowError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    return () => {
      window.removeEventListener('error', handleWindowError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!mobileOptionsOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (mobileOptionsRef.current && !mobileOptionsRef.current.contains(e.target as Node)) {
        setMobileOptionsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOptionsOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileOptionsOpen]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => setToastMsg(''), 1400);
  };

  const goToStep = (nextStep: StepId) => {
    setResourcesOpen(false);
    setHealthMonitorOpen(false);
    setStep(nextStep);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openResourcesPage = () => {
    setMobileOptionsOpen(false);
    setHealthMonitorOpen(false);
    setResourcesOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openHealthMonitor = () => {
    setMobileOptionsOpen(false);
    setResourcesOpen(false);
    setHealthMonitorOpen(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const nextStepMeta = NEXT_STEP_META[step];
  const prevStepMeta = PREV_STEP_META[step];
  const activeStepIndex = STEPS.findIndex((s) => s.id === step);

  const issues = useMemo(() => validateStackConfig(config), [config]);
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  const activePorts = useMemo(() => {
    const rows: Array<{ name: string; port: number; note?: string }> = [];
    const isDashboardOnly = config.stackMode === 'dashboard-only';
    SERVICE_CATALOG.forEach((item) => {
      const state = config.services[item.id];
      if (!state?.enabled || state.port <= 0) return;
      if (isDashboardOnly) {
        if (config.dashboardMode === 'new-container') {
          if (item.id !== 'homepage') return;
        } else {
          if (item.id === 'homepage' || item.id === 'updater') return;
        }
      } else {
        if (item.id === 'homepage' && config.dashboardMode === 'existing-dashboard') return;
        if (item.id === 'updater' && config.updatePolicy !== 'wud') return;
      }
      const displayName =
        item.id === 'books'
          ? BOOKS_ENGINE_OPTIONS[config.booksEngine].label.split(' (')[0]
          : item.id === 'homepage'
            ? DASHBOARD_ENGINE_OPTIONS[config.dashboardEngine].shortName
            : item.id === 'portainer'
              ? PORTAINER_MODE_OPTIONS[config.portainerMode].shortName
              : item.name;
      rows.push({
        name: displayName,
        port: state.port,
        ...(isDashboardOnly
          ? config.dashboardMode === 'existing-dashboard'
            ? { note: 'Existing Host' }
            : { note: 'Standalone Container' }
          : item.id === 'qbittorrent'
            ? { note: 'Routed via Gluetun' }
            : {}),
      });
    });
    if (!isDashboardOnly && config.remoteAccess.mode === 'caddy-https') {
      rows.push(
        { name: 'Caddy HTTP', port: config.remoteAccess.caddyHttpPort, note: 'Reverse Proxy' },
        { name: 'Caddy HTTPS', port: config.remoteAccess.caddyHttpsPort, note: 'Reverse Proxy' },
      );
    }
    return rows;
  }, [config]);

  const handleAcknowledgeDisclaimer = () => {
    setDisclaimerOpen(false);
    try {
      localStorage.setItem(DISCLAIMER_ACK_KEY, '1');
    } catch {
      // Ignore storage failures
    }
  };

  const handleToggleService = (id: ServiceId) => {
    setSelectedBlueprint(null);
    setConfig((prev) => ({
      ...prev,
      services: {
        ...prev.services,
        [id]: {
          ...prev.services[id],
          enabled: !prev.services[id].enabled,
        },
      },
    }));
  };

  const handleUpdatePort = (id: ServiceId, port: number) => {
    setSelectedBlueprint(null);
    setConfig((prev) => ({
      ...prev,
      services: {
        ...prev.services,
        [id]: {
          ...prev.services[id],
          port,
        },
      },
    }));
  };

  const handleSelectBooksEngine = (booksEngine: BooksEngine) => {
    setSelectedBlueprint(null);
    setConfig((prev) => ({ ...prev, booksEngine }));
  };

  const handleSelectDashboardEngine = (dashboardEngine: DashboardEngine) => {
    setSelectedBlueprint(null);
    const defaultDashPorts = new Set([3010, 7575, 8085, 4000]);
    setConfig((prev) => {
      const currentPort = prev.services.homepage.port;
      const nextPort = defaultDashPorts.has(currentPort)
        ? DASHBOARD_ENGINE_OPTIONS[dashboardEngine].defaultPort
        : currentPort;
      return {
        ...prev,
        dashboardEngine,
        services: {
          ...prev.services,
          homepage: {
            ...prev.services.homepage,
            port: nextPort,
          },
        },
      };
    });
  };

  const handleChangeDashboardMode = (dashboardMode: DashboardIntegrationMode) => {
    setSelectedBlueprint(null);
    setConfig((prev) => ({ ...prev, dashboardMode }));
  };

  const handleChangeExistingDashboardNetwork = (existingDashboardNetwork: string) => {
    setConfig((prev) => ({ ...prev, existingDashboardNetwork }));
  };

  const handleChangeStackMode = (stackMode: StackMode) => {
    setSelectedBlueprint(stackMode === 'dashboard-only' ? 'dashboard-only' : null);
    setConfig((prev) => ({
      ...prev,
      stackMode,
      services: {
        ...prev.services,
        homepage: {
          ...prev.services.homepage,
          enabled: stackMode === 'dashboard-only' ? true : prev.services.homepage.enabled,
        },
      },
    }));
  };

  const handleChangeExistingStackHost = (existingStackHost: string) => {
    setConfig((prev) => ({ ...prev, existingStackHost }));
  };

  const handleSelectPortainerMode = (portainerMode: PortainerMode) => {
    setSelectedBlueprint(null);
    setConfig((prev) => {
      const currentPort = prev.services.portainer.port;
      const defaultPorts = new Set([9001, 9443]);
      const nextPort = defaultPorts.has(currentPort)
        ? PORTAINER_MODE_OPTIONS[portainerMode].defaultPort
        : currentPort;
      return {
        ...prev,
        portainerMode,
        services: {
          ...prev.services,
          portainer: {
            ...prev.services.portainer,
            port: nextPort,
          },
        },
      };
    });
  };

  const handleChangePortainerAgentSecret = (portainerAgentSecret: string) => {
    setConfig((prev) => ({ ...prev, portainerAgentSecret }));
  };

  const handleChangeMonitoring = (patch: Partial<MonitoringConfig>) => {
    setConfig((prev) => ({
      ...prev,
      monitoring: { ...prev.monitoring, ...patch },
    }));
  };

  const handleOpenResetConfirm = () => {
    setMobileOptionsOpen(false);
    setResetModalOpen(true);
  };

  const handleConfirmReset = () => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
    setSelectedBlueprint('full-suite');
    setConfig(safeClone(DEFAULT_STACK_CONFIG));
    setResetModalOpen(false);
    goToStep('catalog');
    showToast('Reset configuration to defaults.');
  };

  const handleSelectUpdatePolicy = (updatePolicy: UpdatePolicy) => {
    setSelectedBlueprint(null);
    setConfig((prev) => ({
      ...prev,
      updatePolicy,
      services: {
        ...prev.services,
        updater: {
          ...prev.services.updater,
          enabled: updatePolicy !== 'manual',
        },
      },
    }));
  };

  const handleApplyPreset = (preset: QuickBlueprintId) => {
    setSelectedBlueprint(preset);
    setConfig(createPresetConfig(preset));
  };

  const handleChangeVpnProvider = (provider: VpnProvider) => {
    const preset = VPN_PROVIDER_PRESETS.find((p) => p.id === provider);
    const knownDefaultAddresses = new Set(['', '10.2.0.2/32', '10.14.0.2/16', '10.0.0.2/32']);
    const providerDefaultAddr: Partial<Record<VpnProvider, string>> = {
      protonvpn: '10.2.0.2/32',
      surfshark: '10.14.0.2/16',
    };
    setConfig((prev) => {
      const currentAddr = prev.vpn.credentials.wireguardAddresses.trim();
      const nextAddr = knownDefaultAddresses.has(currentAddr)
        ? (providerDefaultAddr[provider] ?? '')
        : prev.vpn.credentials.wireguardAddresses;
      return {
        ...prev,
        vpn: {
          ...prev.vpn,
          provider,
          protocol: preset?.defaultProtocol ?? 'wireguard',
          credentials: {
            ...prev.vpn.credentials,
            wireguardAddresses: nextAddr,
          },
        },
      };
    });
  };

  const handleChangeVpnProtocol = (protocol: VpnProtocol) => {
    setConfig((prev) => ({
      ...prev,
      vpn: { ...prev.vpn, protocol },
    }));
  };

  const handleChangeVpnCredentials = (patch: Partial<VpnCredentials>) => {
    setConfig((prev) => ({
      ...prev,
      vpn: {
        ...prev.vpn,
        credentials: { ...prev.vpn.credentials, ...patch },
      },
    }));
  };

  const handleToggleIndexer = (id: string) => {
    setConfig((prev) => {
      const exists = prev.prowlarr.selectedIndexers.includes(id);
      return {
        ...prev,
        prowlarr: {
          ...prev.prowlarr,
          selectedIndexers: exists
            ? prev.prowlarr.selectedIndexers.filter((x) => x !== id)
            : [...prev.prowlarr.selectedIndexers, id],
        },
      };
    });
  };

  const handleSetSelectedIndexers = (selectedIndexers: string[]) => {
    setConfig((prev) => ({
      ...prev,
      prowlarr: {
        ...prev.prowlarr,
        selectedIndexers,
      },
    }));
  };

  const handleRenameStack = (rawValue: string, field: 'stackName' | 'proxmoxLxcHostname') => {
    setConfig((prev) => {
      const slug = normalizeStackSlug(rawValue, 'media-stack');
      const nextData = deriveDataDirForOs(prev.host.os, slug, prev.host.zfsPoolName);
      return {
        ...prev,
        stackName: field === 'stackName' ? rawValue : slug,
        host: {
          ...prev.host,
          proxmoxLxcHostname: field === 'proxmoxLxcHostname' ? rawValue : slug,
          configDir: deriveConfigDirForOs(prev.host.os, slug, prev.host.zfsPoolName),
          ...(nextData && (prev.host.os === 'linux' || prev.host.os === 'macos')
            ? { dataDir: nextData }
            : {}),
          networkName: deriveNetworkName(slug),
        },
      };
    });
  };

  const handleToggleTrashProfile = (app: 'sonarr' | 'radarr', profileId: string) => {
    setConfig((prev) => {
      const key = app === 'sonarr' ? 'sonarrProfiles' : 'radarrProfiles';
      const list = prev.recyclarr[key];
      const next = list.includes(profileId)
        ? list.filter((x) => x !== profileId)
        : [...list, profileId];
      return {
        ...prev,
        recyclarr: { ...prev.recyclarr, [key]: next },
      };
    });
  };

  const handleApplyFix = (action: NonNullable<ValidationIssue['fixAction']>) => {
    if (action === 'fix-paths') {
      setConfig((prev) => ({
        ...prev,
        host: {
          ...prev.host,
          configDir: '/srv/arrstack/config',
          dataDir: '/srv/arrstack/data',
        },
      }));
      showToast('Restored clean /srv/arrstack/config and /srv/arrstack/data paths.');
      return;
    }

    if (action === 'fix-nested-media') {
      let nextPath = '/tank/data';
      setConfig((prev) => {
        const currentRoot =
          prev.host.os === 'proxmox-lxc' ? prev.host.proxmoxZfsHostPath : prev.host.dataDir;
        nextPath = suggestNonNestedDataRoot(
          currentRoot,
          prev.host.zfsPoolName,
          isZfsPreset(prev.host.os),
        );
        return {
          ...prev,
          host: {
            ...prev.host,
            ...(prev.host.os === 'proxmox-lxc'
              ? { proxmoxZfsHostPath: nextPath }
              : { dataDir: nextPath }),
          },
        };
      });
      showToast(`Updated root data path to ${nextPath} (prevents nested /media/media folders).`);
      return;
    }

    if (action === 'enable-flaresolverr') {
      setConfig((prev) => ({
        ...prev,
        services: {
          ...prev.services,
          flaresolverr: { ...prev.services.flaresolverr, enabled: true },
        },
      }));
      showToast('Enabled FlareSolverr for Cloudflare-protected trackers.');
      return;
    }

    if (action === 'disable-orphans') {
      setConfig((prev) => ({
        ...prev,
        services: {
          ...prev.services,
          bazarr: {
            ...prev.services.bazarr,
            enabled:
              prev.services.bazarr.enabled &&
              (prev.services.sonarr.enabled || prev.services.radarr.enabled),
          },
          recyclarr: {
            ...prev.services.recyclarr,
            enabled:
              prev.services.recyclarr.enabled &&
              (prev.services.sonarr.enabled || prev.services.radarr.enabled),
          },
        },
      }));
      showToast('Disabled orphaned companion services.');
      return;
    }

    if (action === 'load-sandbox') {
      setConfig((prev) => ({
        ...prev,
        vpn: {
          ...prev.vpn,
          provider: 'protonvpn',
          protocol: 'wireguard',
          credentials: {
            ...prev.vpn.credentials,
            wireguardPrivateKey: 'SANDBOX_TEST_PRIVATE_KEY_DO_NOT_USE_IN_PROD=',
            wireguardAddresses: '10.2.0.2/32',
            serverCountries: 'Netherlands',
          },
        },
      }));
      showToast('Filled sandbox WireGuard credentials for testing.');
      return;
    }

    if (action === 'reset-safe-uid') {
      const safeIds = getRecommendedUidGid(config.host.os);
      setConfig((prev) => ({
        ...prev,
        host: {
          ...prev.host,
          puid: safeIds.puid,
          pgid: safeIds.pgid,
        },
      }));
      showToast(`Restored recommended non-root PUID=${safeIds.puid} / PGID=${safeIds.pgid}.`);
      return;
    }

    if (action === 'reassign-ports') {
      setConfig((prev) => {
        const nextServices = safeClone(prev.services);
        const taken = new Set<number>([prev.qbittorrent.torrentPort]);
        (Object.keys(nextServices) as ServiceId[]).forEach((id) => {
          const svc = nextServices[id];
          if (!svc.enabled || svc.port <= 0) return;
          while (taken.has(svc.port)) {
            svc.port += 1;
          }
          taken.add(svc.port);
        });
        return { ...prev, services: nextServices };
      });
      showToast('Reassigned colliding host ports automatically.');
    }
  };

  const handleHeaderExport = async () => {
    if (errorCount > 0) {
      setStep('deploy');
      showToast('Resolve blocking validation errors before exporting.');
      return;
    }
    setExportingTop(true);
    try {
      const resp = await fetch('/api/bundle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Bundle export failed (${resp.status})`);
      }
      const blob = await resp.blob();
      const slug = sanitizeSlug(config.stackName);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug}-bundle.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast(`Downloaded ${slug}-bundle.zip`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Bundle export failed');
      setStep('deploy');
    } finally {
      setExportingTop(false);
    }
  };

  const handleExportProfileJson = () => {
    const normalizedExport = normalizeStackConfig(config);
    const blob = new Blob([JSON.stringify(normalizedExport, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sanitizeSlug(normalizedExport.stackName)}-profile.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(
      'Saved blueprint .json profile (qBittorrent WebUI login is under "qbittorrent") — handle privately, as exported .json files may contain secrets.',
    );
  };

  const handleImportProfileJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as unknown;
        if (parsed && typeof parsed === 'object') {
          setSelectedBlueprint(null);
          setConfig(normalizeStackConfig(parsed));
          showToast('Imported stack blueprint JSON.');
        } else {
          showToast('Invalid JSON profile file.');
        }
      } catch {
        showToast('Invalid JSON profile file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip bg-slate-50 text-slate-900 dark:bg-[#0B0F17] dark:text-slate-100">
      {/* Compact Sticky Top Navigation & Actions Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0B0F17]/95 backdrop-blur">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              goToStep('catalog');
            }}
            className="text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0"
          >
            ArrStack Studio
          </a>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0 min-w-0">
            {resourcesOpen || healthMonitorOpen ? (
              <button
                type="button"
                onClick={() => {
                  setResourcesOpen(false);
                  setHealthMonitorOpen(false);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 sm:py-2 text-xs sm:text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                <span>Back to Builder</span>
              </button>
            ) : (
              <>
                {prevStepMeta && (
                  <button
                    type="button"
                    onClick={() => goToStep(prevStepMeta.prev)}
                    className="inline-flex items-center gap-1 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs sm:text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                    <span>{prevStepMeta.label}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleHeaderExport}
                  disabled={exportingTop}
                  className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    nextStepMeta
                      ? 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                      : 'border border-transparent bg-amber-500 text-slate-950 hover:bg-amber-400'
                  }`}
                >
                  <Download className="w-3.5 h-3.5 hidden sm:inline shrink-0" />
                  <span className="hidden sm:inline">
                    {exportingTop ? 'Exporting...' : 'Export Bundle'}
                  </span>
                  <span className="sm:hidden">{exportingTop ? '...' : 'Export'}</span>
                </button>

                {nextStepMeta && (
                  <button
                    type="button"
                    onClick={() => goToStep(nextStepMeta.next)}
                    className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs sm:text-sm font-medium rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span className="hidden sm:inline">{nextStepMeta.label}</span>
                    <span className="sm:hidden">{nextStepMeta.shortLabel}</span>
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      {/* Workspace Toolbar — Utility Controls Across All Screen Sizes */}
      {!resourcesOpen && !healthMonitorOpen && (
      <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131D]">
        <div
          className={`max-w-[1440px] mx-auto px-3 sm:px-6 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 text-xs ${
            errorCount > 0 || warningCount > 0 ? 'justify-between' : 'sm:justify-end'
          }`}
        >
          {/* Actionable Alert Link (Only rendered when errors or warnings exist) */}
          {(errorCount > 0 || warningCount > 0) && (
            <div className="min-w-0 flex items-center">
              <button
                type="button"
                onClick={() => goToStep('deploy')}
                title={issues.find((i) => i.severity !== 'info')?.title}
                className={`font-mono tabular-nums whitespace-nowrap underline decoration-dotted underline-offset-2 cursor-pointer ${
                  errorCount > 0
                    ? 'text-red-600 dark:text-red-400 font-medium'
                    : 'text-amber-600 dark:text-amber-400 font-medium'
                }`}
              >
                {errorCount > 0
                  ? `${errorCount} blocking error(s) — Review`
                  : `${warningCount} warning(s) — Review`}
              </button>
            </div>
          )}

          <input
            ref={importInputRef}
            type="file"
            accept="application/json"
            onChange={handleImportProfileJson}
            className="hidden"
          />

          {/* Right: Health Monitor + Application Ports + Organized Utility Controls */}
          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0 w-full sm:w-auto">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openResourcesPage}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 text-slate-800 dark:text-slate-200 hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 transition-colors whitespace-nowrap font-medium cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>Setup Guide</span>
              </button>

              <button
                type="button"
                onClick={openHealthMonitor}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 text-slate-800 dark:text-slate-200 hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 transition-colors whitespace-nowrap font-medium cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span>Health Monitor</span>
              </button>

              <button
                type="button"
                onClick={() => setPortMatrixOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70 text-slate-800 dark:text-slate-200 hover:border-amber-500/50 hover:text-amber-600 dark:hover:text-amber-400 transition-colors whitespace-nowrap font-medium cursor-pointer"
              >
                <Network className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span className="tabular-nums">Application Ports ({activePorts.length})</span>
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {/* Theme toggle button on sm+ (also inside Options on mobile) */}
              <button
                type="button"
                aria-label="Toggle color theme"
                title={darkMode ? 'Switch to Light theme' : 'Switch to Dark theme'}
                onClick={() => setDarkMode((d) => !d)}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
              >
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span className="hidden lg:inline">{darkMode ? 'Light' : 'Dark'}</span>
              </button>

              {/* Unified Options / Tools Dropdown (All Screen Sizes) */}
              <div ref={mobileOptionsRef} className="relative shrink-0">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={mobileOptionsOpen}
                  onClick={() => setMobileOptionsOpen((open) => !open)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 font-medium hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>Options</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${mobileOptionsOpen ? 'rotate-180' : ''}`}
                  />
                </button>

                {mobileOptionsOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-56 max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-xl p-1.5 z-40 space-y-1"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMobileOptionsOpen(false);
                        handleApplyPreset('test-sandbox');
                        goToStep('deploy');
                      }}
                      className="w-full text-left px-3 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      Quick Sandbox Test
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMobileOptionsOpen(false);
                        handleExportProfileJson();
                      }}
                      className="w-full flex items-start gap-2 px-3 py-2 rounded-lg text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-slate-500 mt-0.5 shrink-0" />
                      <span>
                        <span className="block">Save JSON Profile</span>
                        <span className="block text-[10px] font-normal text-amber-600 dark:text-amber-400">
                          Exported .json may contain secrets
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMobileOptionsOpen(false);
                        importInputRef.current?.click();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-slate-500" />
                      Load JSON Profile
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={openHealthMonitor}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <Activity className="w-3.5 h-3.5 text-emerald-500" />
                      Stack Health Monitor
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={openResourcesPage}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-slate-500" />
                      Resources &amp; Docs
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setDarkMode((d) => !d);
                        setMobileOptionsOpen(false);
                      }}
                      className="w-full sm:hidden flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      {darkMode ? (
                        <Sun className="w-3.5 h-3.5 text-amber-500" />
                      ) : (
                        <Moon className="w-3.5 h-3.5 text-slate-500" />
                      )}
                      Switch to {darkMode ? 'Light' : 'Dark'} Theme
                    </button>

                    <div className="my-1 sm:hidden border-t border-slate-200 dark:border-slate-800" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleOpenResetConfirm}
                      className="w-full sm:hidden flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 border border-red-500/30 transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset to Defaults
                    </button>
                  </div>
                )}
              </div>

              {/* Standalone Red Reset Button on sm+ (Tablet Portrait, Tablet Landscape, Laptop) */}
              <button
                type="button"
                onClick={handleOpenResetConfirm}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 font-medium transition-colors whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>
          </div>
        </div>
      </div>
      )}

      {appRuntimeError && (
        <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 pt-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-700 dark:text-red-300">
            <div className="min-w-0">
              <span className="font-semibold">Recovered from runtime error: </span>
              <span className="font-mono break-all">{appRuntimeError}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.removeItem(STORAGE_KEY);
                  } catch {
                    // Ignore
                  }
                  setSelectedBlueprint('full-suite');
                  setConfig(safeClone(DEFAULT_STACK_CONFIG));
                  setAppRuntimeError(null);
                  showToast('Cleared saved configuration and restored defaults.');
                }}
                className="px-2.5 py-1 rounded border border-red-500/40 bg-red-500/15 hover:bg-red-500/25 font-medium cursor-pointer"
              >
                Reset Saved Config
              </button>
              <button
                type="button"
                onClick={() => setAppRuntimeError(null)}
                className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Banner styled to match Selected Preset cards */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            key="toast-banner"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="fixed top-[62px] sm:top-[72px] inset-x-0 z-50 pointer-events-none"
          >
            <div className="max-w-[1440px] w-full mx-auto px-3 sm:px-6">
              <div className="rounded-lg border border-amber-500 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md shadow-md overflow-hidden pointer-events-auto">
                <div className="px-4 py-2.5 bg-amber-500/15 text-xs font-medium text-amber-700 dark:text-amber-300">
                  {toastMsg}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Full-Width Single-Column Workbench */}
      <div className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-6 sm:space-y-8 min-w-0">
        {resourcesOpen ? (
          <main className="w-full min-w-0">
            <ResourcesPage
              config={config}
              githubRepoUrl={GITHUB_REPO_URL}
              onBackToBuilder={() => {
                setResourcesOpen(false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onOpenDisclaimer={() => setDisclaimerOpen(true)}
              onGoToDeploy={() => goToStep('deploy')}
            />
          </main>
        ) : healthMonitorOpen ? (
          <main className="w-full min-w-0">
            <StackHealthMonitor
              config={config}
              onChangeMonitoring={handleChangeMonitoring}
              onBackToBuilder={() => {
                setHealthMonitorOpen(false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onInspectHealthScript={() => {
                setHealthMonitorOpen(false);
                goToStep('deploy');
              }}
            />
          </main>
        ) : (
          <>
            {/* Horizontal 5-Step Timeline Bar */}
            <nav
              aria-label="Deployment workflow steps"
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-2.5 py-2.5 sm:px-4 sm:py-3 min-w-0"
            >
              <ol className="grid grid-cols-5 items-center gap-1 sm:gap-2">
                {STEPS.map((s, idx) => {
                  const isCurrent = step === s.id;
                  const isCompleted = idx < activeStepIndex;
                  return (
                    <li key={s.id} className="flex items-center min-w-0">
                      <button
                        type="button"
                        onClick={() => goToStep(s.id)}
                        aria-current={isCurrent ? 'step' : undefined}
                        className={`group flex-1 min-w-0 flex items-center justify-center md:justify-start gap-1.5 sm:gap-2.5 px-1.5 py-1.5 sm:px-3 sm:py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          isCurrent
                            ? 'bg-amber-500/15 border border-amber-500 text-amber-700 dark:text-amber-300'
                            : isCompleted
                              ? 'bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:border-amber-500/40'
                              : 'border border-transparent text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        <span
                          className={`w-5 h-5 sm:w-6 sm:h-6 rounded-full flex items-center justify-center text-[11px] font-mono tabular-nums shrink-0 transition-colors ${
                            isCurrent
                              ? 'bg-amber-500 text-slate-950 font-semibold'
                              : isCompleted
                                ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/40'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {isCompleted ? <Check className="w-3 h-3" /> : s.number}
                        </span>
                        <span className="hidden lg:inline truncate">{s.label}</span>
                        <span className="hidden sm:inline lg:hidden truncate">{s.shortLabel}</span>
                      </button>

                      {idx < STEPS.length - 1 && (
                        <div
                          aria-hidden="true"
                          className={`hidden md:block w-3 lg:w-6 h-px mx-1 shrink-0 ${
                            idx < activeStepIndex
                              ? 'bg-emerald-500/50'
                              : 'bg-slate-200 dark:bg-slate-800'
                          }`}
                        />
                      )}
                    </li>
                  );
                })}
              </ol>
              <div className="sm:hidden mt-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400 px-1">
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {STEPS[activeStepIndex]?.number}. {STEPS[activeStepIndex]?.label}
                </span>
                <span className="font-mono tabular-nums">
                  Step {activeStepIndex + 1} of {STEPS.length}
                </span>
              </div>
            </nav>

            {/* Full-Width Active Step Canvas */}
            <main className="w-full min-w-0">
          {step === 'catalog' && (
            <CatalogStep
              config={config}
              selectedBlueprint={selectedBlueprint}
              onToggleService={handleToggleService}
              onUpdatePort={handleUpdatePort}
              onSelectBooksEngine={handleSelectBooksEngine}
              onSelectDashboardEngine={handleSelectDashboardEngine}
              onChangeDashboardMode={handleChangeDashboardMode}
              onChangeExistingDashboardNetwork={handleChangeExistingDashboardNetwork}
              onChangeStackMode={handleChangeStackMode}
              onChangeExistingStackHost={handleChangeExistingStackHost}
              onChangeHomepageTitle={(title) =>
                setConfig((prev) => ({ ...prev, homepage: { ...prev.homepage, title } }))
              }
              onSelectPortainerMode={handleSelectPortainerMode}
              onChangePortainerAgentSecret={handleChangePortainerAgentSecret}
              onSelectUpdatePolicy={handleSelectUpdatePolicy}
              onApplyPreset={handleApplyPreset}
              onJumpToDeploy={() => goToStep('deploy')}
            />
          )}

          {step === 'storage' && (
            <StorageStep
              config={config}
              onChangeHost={(patch) =>
                setConfig((prev) => ({ ...prev, host: { ...prev.host, ...patch } }))
              }
              onRenameStack={handleRenameStack}
            />
          )}

          {step === 'vpn' && (
            <VpnStep
              config={config}
              dockerSocketAvailable={dockerSocketAvailable}
              onChangeVpnProvider={handleChangeVpnProvider}
              onChangeVpnProtocol={handleChangeVpnProtocol}
              onChangeVpnCredentials={handleChangeVpnCredentials}
              onChangeQbit={(patch) =>
                setConfig((prev) => ({
                  ...prev,
                  qbittorrent: { ...prev.qbittorrent, ...patch },
                }))
              }
            />
          )}

          {step === 'indexers' && (
            <TrackersAndMediaStep
              config={config}
              onToggleIndexer={handleToggleIndexer}
              onSetSelectedIndexers={handleSetSelectedIndexers}
              onAddCustomTorznab={(feed: CustomTorznabFeed) =>
                setConfig((prev) => ({
                  ...prev,
                  prowlarr: {
                    ...prev.prowlarr,
                    customTorznab: [...prev.prowlarr.customTorznab, feed],
                  },
                }))
              }
              onRemoveCustomTorznab={(id) =>
                setConfig((prev) => ({
                  ...prev,
                  prowlarr: {
                    ...prev.prowlarr,
                    customTorznab: prev.prowlarr.customTorznab.filter((f) => f.id !== id),
                  },
                }))
              }
              onToggleTrashProfile={handleToggleTrashProfile}
              onChangeRecyclarrSchedule={(syncSchedule) =>
                setConfig((prev) => ({
                  ...prev,
                  recyclarr: { ...prev.recyclarr, syncSchedule },
                }))
              }
              onChangeJellyfin={(patch) =>
                setConfig((prev) => ({
                  ...prev,
                  jellyfin: { ...prev.jellyfin, ...patch },
                }))
              }
              onChangeRemoteAccess={(patch) =>
                setConfig((prev) => ({
                  ...prev,
                  remoteAccess: { ...prev.remoteAccess, ...patch },
                }))
              }
              onChangeAutomationDepth={(automationDepth: AutomationDepth) =>
                setConfig((prev) => ({ ...prev, automationDepth }))
              }
              onChangeHomepageTitle={(title) =>
                setConfig((prev) => ({ ...prev, homepage: { ...prev.homepage, title } }))
              }
            />
          )}

          {step === 'deploy' && (
            <DeployAndTestStep
              config={config}
              issues={issues}
              dockerSocketAvailable={dockerSocketAvailable}
              onApplyFix={handleApplyFix}
              onChangeMonitoring={handleChangeMonitoring}
              onChangeVpnCredentials={handleChangeVpnCredentials}
              onOpenHealthMonitor={openHealthMonitor}
              onOpenSetupRunbook={openResourcesPage}
            />
          )}
            </main>
          </>
        )}
      </div>

      {/* Site Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0E131D]">
        <div className="max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-5 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
          <div className="space-y-1 min-w-0">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              ArrStack Studio
            </div>
            <p className="text-slate-500 dark:text-slate-400">
              Self-hosted Docker Compose &amp; VPN bundle generator · Provided AS-IS for lawful personal archives and FOSS media automation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={openResourcesPage}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-medium transition-colors whitespace-nowrap cursor-pointer ${
                resourcesOpen
                  ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Resources &amp; Reference</span>
            </button>

            <a
              href={`${GITHUB_REPO_URL}/issues`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium transition-colors whitespace-nowrap"
            >
              <Github className="w-3.5 h-3.5 shrink-0" />
              <span>GitHub &amp; Issues</span>
              <ExternalLink className="w-3 h-3 text-slate-400 shrink-0" />
            </a>

            <button
              type="button"
              onClick={() => setDisclaimerOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium transition-colors whitespace-nowrap cursor-pointer"
            >
              <Info className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
              <span>About &amp; Disclaimers</span>
            </button>
          </div>
        </div>
      </footer>

      <PortMatrixModal
        open={portMatrixOpen}
        onClose={() => setPortMatrixOpen(false)}
        config={config}
        activePorts={activePorts}
      />

      <ResetConfirmModal
        open={resetModalOpen}
        onCancel={() => setResetModalOpen(false)}
        onConfirm={handleConfirmReset}
      />

      <DisclaimerOverlay
        open={disclaimerOpen}
        onAcknowledge={handleAcknowledgeDisclaimer}
      />
    </div>
  );
}
