import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  Globe,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { sanitizeSlug } from '../lib/generators';
import {
  HealthCheckSource,
  HealthRowStatus,
  MonitoringConfig,
  StackConfig,
  StackHealthResponse,
  TestAlertResponse,
  WebhookProvider,
} from '../types/stack';

interface StackHealthMonitorProps {
  config: StackConfig;
  onChangeMonitoring: (patch: Partial<MonitoringConfig>) => void;
  onBackToBuilder: () => void;
  onInspectHealthScript: () => void;
}

type StatusFilter = 'all' | 'healthy-ready' | 'degraded' | 'down';
type SourceFilter = 'all' | HealthCheckSource;

export const StackHealthMonitor: React.FC<StackHealthMonitorProps> = ({
  config,
  onChangeMonitoring,
  onBackToBuilder,
  onInspectHealthScript,
}) => {
  const [report, setReport] = useState<StackHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const prefersReducedMotion = useReducedMotion();

  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [testingAlert, setTestingAlert] = useState(false);
  const [alertResult, setAlertResult] = useState<TestAlertResponse | null>(null);
  const [copiedCron, setCopiedCron] = useState(false);

  const stackSlug = sanitizeSlug(config.stackName);
  const suggestedRemoteUrl = useMemo(() => {
    if (config.jellyfin.publishedServerUrl.trim()) {
      return config.jellyfin.publishedServerUrl.trim();
    }
    if (config.remoteAccess.mode === 'caddy-https' && config.remoteAccess.domain.trim()) {
      return `https://${config.remoteAccess.domain.trim()}`;
    }
    return '';
  }, [config.jellyfin.publishedServerUrl, config.remoteAccess.domain, config.remoteAccess.mode]);

  const runHealthSweep = useCallback(
    async (overrideUrl?: string) => {
      setRefreshing(true);
      setFetchError('');
      try {
        const resp = await fetch('/api/stack-health', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            config,
            remoteProbeUrl:
              overrideUrl !== undefined ? overrideUrl : config.monitoring.remoteProbeUrl,
          }),
        });
        const data = (await resp.json()) as StackHealthResponse & { error?: string };
        if (!resp.ok) {
          throw new Error(data.error || `Health check failed (${resp.status})`);
        }
        setReport(data);
      } catch (err) {
        setFetchError(err instanceof Error ? err.message : 'Unable to reach health monitor API.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [config],
  );

  useEffect(() => {
    void runHealthSweep();
  }, [runHealthSweep]);

  useEffect(() => {
    if (!config.monitoring.autoRefresh) return;
    const timer = setInterval(() => {
      void runHealthSweep();
    }, 30000);
    return () => clearInterval(timer);
  }, [config.monitoring.autoRefresh, runHealthSweep]);

  const handleSendTestAlert = async () => {
    setTestingAlert(true);
    setAlertResult(null);
    try {
      const resp = await fetch('/api/test-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: config.monitoring.webhookProvider,
          webhookUrl: config.monitoring.webhookUrl,
          stackName: config.stackName,
        }),
      });
      const data = (await resp.json()) as TestAlertResponse;
      setAlertResult(data);
    } catch (err) {
      setAlertResult({
        ok: false,
        provider: config.monitoring.webhookProvider,
        message: err instanceof Error ? err.message : 'Failed to deliver test alert.',
      });
    } finally {
      setTestingAlert(false);
    }
  };

  const cronLine = `*/5 * * * * cd ${config.host.configDir.replace(/\/config$/, '')} && ./health.sh --cron >> /var/log/${stackSlug}-health.log 2>&1`;

  const handleCopyCron = async () => {
    try {
      await navigator.clipboard.writeText(cronLine);
      setCopiedCron(true);
      setTimeout(() => setCopiedCron(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const filteredServices = useMemo(() => {
    if (!report) return [];
    const q = searchQuery.trim().toLowerCase();
    return report.services.filter((row) => {
      if (sourceFilter !== 'all' && row.source !== sourceFilter) return false;
      if (statusFilter === 'healthy-ready' && row.status !== 'healthy' && row.status !== 'ready') {
        return false;
      }
      if (statusFilter === 'degraded' && row.status !== 'degraded') return false;
      if (statusFilter === 'down' && row.status !== 'down') return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.containerName.toLowerCase().includes(q) ||
        row.endpoint.toLowerCase().includes(q) ||
        row.detail.toLowerCase().includes(q)
      );
    });
  }, [report, searchQuery, sourceFilter, statusFilter]);

  const overallBadge = useMemo(() => {
    if (!report || refreshing) {
      return {
        label: 'Checking...',
        tone: 'text-sky-600 dark:text-sky-400',
        pulseTone: 'bg-sky-500/35',
        pulse: true,
        icon: Activity,
      };
    }
    switch (report.overallStatus) {
      case 'healthy':
        return {
          label: 'Healthy',
          tone: 'text-emerald-600 dark:text-emerald-400',
          pulseTone: '',
          pulse: false,
          icon: CheckCircle2,
        };
      case 'ready':
        return {
          label: 'Bundle Ready',
          tone: 'text-emerald-600 dark:text-emerald-400',
          pulseTone: '',
          pulse: false,
          icon: ShieldCheck,
        };
      case 'degraded':
        return {
          label: 'Warning · Degraded',
          tone: 'text-amber-600 dark:text-amber-400',
          pulseTone: 'bg-amber-500/35',
          pulse: true,
          icon: AlertTriangle,
        };
      case 'critical':
        return {
          label: 'Attention Required',
          tone: 'text-red-600 dark:text-red-400',
          pulseTone: '',
          pulse: false,
          icon: XCircle,
        };
    }
  }, [report, refreshing]);

  const renderStatusIcon = (
    Icon: React.ComponentType<{ className?: string }>,
    iconClassName: string,
    shouldPulse: boolean,
    ringClassName: string,
  ) => {
    if (!shouldPulse || prefersReducedMotion) {
      return <Icon className={iconClassName} />;
    }

    return (
      <span className="relative inline-flex items-center justify-center shrink-0">
        <motion.span
          aria-hidden="true"
          className={`absolute inset-0 rounded-full ${ringClassName}`}
          animate={{ scale: [0.95, 1.55], opacity: [0.55, 0] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeOut' }}
        />
        <motion.span
          className="relative inline-flex items-center justify-center"
          animate={{ scale: [1, 1.12, 1], opacity: [1, 0.55, 1] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
        >
          <Icon className={iconClassName} />
        </motion.span>
      </span>
    );
  };

  const renderStatusCell = (status: HealthRowStatus, label: string) => {
    if (refreshing) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-600 dark:text-sky-400 whitespace-nowrap">
          {renderStatusIcon(Activity, 'w-3.5 h-3.5 shrink-0', true, 'bg-sky-500/35')}
          <span>Checking...</span>
        </span>
      );
    }
    if (status === 'healthy' || status === 'ready') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{label}</span>
        </span>
      );
    }
    if (status === 'degraded') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap">
          {renderStatusIcon(AlertTriangle, 'w-3.5 h-3.5 shrink-0', true, 'bg-amber-500/35')}
          <span>{label}</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  };

  const OverallIcon = overallBadge.icon;

  return (
    <div className="space-y-6 min-w-0">
      {/* Header Row */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={onBackToBuilder}
              className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Builder
            </button>
            <span aria-hidden="true">·</span>
            <span>Stack: {stackSlug}</span>
            <span aria-hidden="true">·</span>
            <span>
              {report?.dockerSocketAvailable ? 'Docker Socket Connected' : 'Bundle Studio & Remote Mode'}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
            Stack Health Monitor
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
            Inspect live Docker container health, probe public reverse-proxy URLs, verify Gluetun
            kill-switch readiness, and configure Discord or ntfy webhook alerts for <code className="font-mono text-xs">health.sh</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            role="switch"
            aria-checked={config.monitoring.autoRefresh}
            onClick={() => onChangeMonitoring({ autoRefresh: !config.monitoring.autoRefresh })}
            className={`inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              config.monitoring.autoRefresh
                ? 'border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <span>Auto-Refresh (30s)</span>
            <span className="font-mono tabular-nums">
              {config.monitoring.autoRefresh ? 'ON' : 'OFF'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void runHealthSweep()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-medium rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Sweeping...' : 'Run Health Sweep'}</span>
          </button>
        </div>
      </div>

      {fetchError && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-red-500/40 bg-red-500/10 text-xs text-red-700 dark:text-red-300">
          <div className="flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0" />
            <span>{fetchError}</span>
          </div>
          <button
            type="button"
            onClick={() => void runHealthSweep()}
            className="px-3 py-1.5 rounded-lg border border-red-500/40 bg-red-500/15 hover:bg-red-500/25 font-medium cursor-pointer self-start sm:self-auto"
          >
            Retry Sweep
          </button>
        </div>
      )}

      {/* 4-Metric Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Overall Stack Status</div>
          <div className={`flex items-center gap-2 text-lg font-semibold ${overallBadge.tone}`}>
            {renderStatusIcon(
              OverallIcon,
              'w-4 h-4 shrink-0',
              overallBadge.pulse,
              overallBadge.pulseTone,
            )}
            <span>{overallBadge.label}</span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {report ? `Checked ${new Date(report.checkedAt).toLocaleTimeString()}` : 'Initializing...'}
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Targets Passing</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
            {report ? `${report.summary.healthyCount} / ${report.summary.totalServices}` : '— / —'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {report
              ? `${report.summary.degradedCount} degraded · ${report.summary.downCount} down`
              : 'Scanning targets'}
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Gluetun VPN Tunnel</div>
          <div
            className={`text-lg font-semibold truncate ${
              report?.vpnTunnel.status === 'verified'
                ? 'text-emerald-600 dark:text-emerald-400'
                : report?.vpnTunnel.status === 'offline'
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-slate-900 dark:text-slate-50'
            }`}
          >
            {report
              ? report.vpnTunnel.publicIp
                ? report.vpnTunnel.publicIp
                : report.vpnTunnel.status === 'not-running'
                  ? 'Kill-Switch Armed'
                  : 'Needs Check'
              : 'Checking...'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {report?.vpnTunnel.forwardedPort
              ? `Port forward: ${report.vpnTunnel.forwardedPort}`
              : report?.vpnTunnel.killSwitchArmed
                ? 'tun0 + service:gluetun'
                : 'service:gluetun namespace'}
          </div>
        </div>

        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Compose Healthchecks</div>
          <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
            {report
              ? `${report.summary.composeHealthcheckCount}`
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            Native Docker probes + <code className="font-mono">health.sh</code>
          </div>
        </div>
      </div>

      {/* Remote Server Probe & Filter Bar */}
      <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end gap-3 justify-between">
          <div className="flex-1 min-w-0 space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Remote Server URL Probe (Optional Public HTTPS / Reverse Proxy Endpoint)
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1 min-w-0">
                <Globe className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="url"
                  value={config.monitoring.remoteProbeUrl}
                  onChange={(e) => onChangeMonitoring({ remoteProbeUrl: e.target.value })}
                  placeholder="https://media.yourdomain.com"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-8 pr-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              {suggestedRemoteUrl &&
                suggestedRemoteUrl !== config.monitoring.remoteProbeUrl.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      onChangeMonitoring({ remoteProbeUrl: suggestedRemoteUrl });
                      void runHealthSweep(suggestedRemoteUrl);
                    }}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                  >
                    Use {suggestedRemoteUrl}
                  </button>
                )}
              <button
                type="button"
                onClick={() => void runHealthSweep()}
                disabled={refreshing}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                Probe Target
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Public endpoints are probed with HTTP latency checks. Private LAN IPs (such as{' '}
              <code className="font-mono">192.168.x.x</code> or <code className="font-mono">localhost</code>)
              are blocked from remote proxy checks—run <code className="font-mono">./health.sh</code> on your host for internal LAN checks.
            </p>
          </div>
        </div>

        {report?.remoteProbeMessage && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs ${
              report.remoteProbeStatus === 'probed'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : report.remoteProbeStatus === 'blocked'
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
            }`}
          >
            {report.remoteProbeMessage}
          </div>
        )}

        {/* Filter & Search Row */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter services, containers, or ports..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by inspection source"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as SourceFilter)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
            >
              <option value="all">All Sources</option>
              <option value="docker">Docker Socket</option>
              <option value="remote">Remote Probe</option>
              <option value="preflight">Pre-Flight Check</option>
            </select>

            <select
              aria-label="Filter by health status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500"
            >
              <option value="all">All Statuses</option>
              <option value="healthy-ready">Healthy / Ready</option>
              <option value="degraded">Degraded</option>
              <option value="down">Down / Blocking</option>
            </select>
          </div>
        </div>
      </section>

      {/* Service Health Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-900/60">
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Service &amp; Container Health Matrix
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {report?.vpnTunnel.summary}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">Service</th>
                <th className="py-3 px-4 font-medium">Source</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Endpoint</th>
                <th className="py-3 px-4 font-medium">Healthcheck</th>
                <th className="py-3 px-4 font-medium">Latency / Restarts</th>
                <th className="py-3 px-4 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
              {loading ? (
                Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={idx}>
                    <td colSpan={7} className="py-3.5 px-4">
                      <div className="h-4 rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : filteredServices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 px-4 text-center space-y-2">
                    <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      No health targets match your current filter.
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSourceFilter('all');
                        setStatusFilter('all');
                      }}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Clear Filters
                    </button>
                  </td>
                </tr>
              ) : (
                filteredServices.map((row) => (
                  <tr
                    key={`${row.source}-${row.id}-${row.containerName}`}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors"
                  >
                    <td className="py-3 px-4 min-w-[170px]">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {row.name}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {row.containerName}
                      </div>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300">
                      {row.source === 'docker'
                        ? 'Docker'
                        : row.source === 'remote'
                          ? 'Remote HTTP'
                          : 'Pre-Flight'}
                    </td>
                    <td className="py-3 px-4">{renderStatusCell(row.status, row.statusLabel)}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {row.endpoint}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300">
                      {row.source === 'remote'
                        ? 'HTTP GET'
                        : row.hasComposeHealthcheck
                          ? 'Armed in Compose'
                          : 'Container status'}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {row.latencyMs !== undefined
                        ? `${row.latencyMs}ms`
                        : row.restartCount !== undefined
                          ? `${row.restartCount} restart(s)`
                          : '—'}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-400 min-w-[240px]">
                      {row.detail}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Automated Webhook Alerting & health.sh Export Panel */}
      <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="space-y-1">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-500 shrink-0" />
              <span>Automated Watchdog (health.sh) &amp; Webhook Alerts</span>
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Saved settings populate <code className="font-mono">.env</code> and <code className="font-mono">health.sh</code> inside your exported deployment ZIP.
            </p>
          </div>
          <button
            type="button"
            onClick={onInspectHealthScript}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            <span>View health.sh in Step 05</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Notification Provider
              </span>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                {(
                  [
                    { id: 'none', label: 'Disabled' },
                    { id: 'discord', label: 'Discord Webhook' },
                    { id: 'ntfy', label: 'ntfy Topic' },
                  ] as Array<{ id: WebhookProvider; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setAlertResult(null);
                      onChangeMonitoring({ webhookProvider: opt.id });
                    }}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      config.monitoring.webhookProvider === opt.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {config.monitoring.webhookProvider !== 'none' && (
              <div className="space-y-3">
                <label className="block">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {config.monitoring.webhookProvider === 'discord'
                      ? 'Discord Webhook URL'
                      : 'ntfy Topic URL'}
                  </span>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      value={config.monitoring.webhookUrl}
                      onChange={(e) => {
                        setAlertResult(null);
                        onChangeMonitoring({ webhookUrl: e.target.value });
                      }}
                      placeholder={
                        config.monitoring.webhookProvider === 'discord'
                          ? 'https://discord.com/api/webhooks/123456/abcdef...'
                          : 'https://ntfy.sh/my-arrstack-alerts'
                      }
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSendTestAlert()}
                      disabled={testingAlert || !config.monitoring.webhookUrl.trim()}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{testingAlert ? 'Pinging...' : 'Test Webhook'}</span>
                    </button>
                  </div>
                </label>

                <div className="space-y-2 pt-1">
                  <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.monitoring.notifyOnUnhealthy}
                      onChange={(e) => onChangeMonitoring({ notifyOnUnhealthy: e.target.checked })}
                      className="rounded border-slate-300 dark:border-slate-700 text-amber-500 focus:ring-amber-500"
                    />
                    <span>Alert when any container stops or fails its Docker healthcheck</span>
                  </label>
                  <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.monitoring.notifyOnVpnLeak}
                      onChange={(e) => onChangeMonitoring({ notifyOnVpnLeak: e.target.checked })}
                      className="rounded border-slate-300 dark:border-slate-700 text-amber-500 focus:ring-amber-500"
                    />
                    <span>Alert if Gluetun tunnel drops or qBittorrent cannot confirm VPN IP</span>
                  </label>
                </div>

                {alertResult && (
                  <div
                    className={`px-3.5 py-2.5 rounded-lg border text-xs ${
                      alertResult.ok
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                    }`}
                  >
                    {alertResult.message}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Host Cron Watchdog Command
              </span>
              <button
                type="button"
                onClick={handleCopyCron}
                className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                {copiedCron ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedCron ? 'Copied' : 'Copy cron line'}</span>
              </button>
            </div>
            <pre className="p-3.5 rounded-lg bg-slate-950 text-slate-200 text-xs font-mono max-w-full overflow-x-auto leading-relaxed">
              {cronLine}
            </pre>
            <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1">
              <p>
                Run <code className="font-mono">./health.sh</code> interactively for a colorized table,{' '}
                <code className="font-mono">./health.sh --json</code> for JSON output, or{' '}
                <code className="font-mono">./health.sh --test-alert</code> directly on your host.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
