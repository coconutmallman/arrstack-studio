import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Info,
  Play,
  Send,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import { generateBundleFiles, sanitizeSlug } from '../lib/generators';
import {
  BundleFiles,
  MonitoringConfig,
  StackConfig,
  TestAlertResponse,
  TestBundleResponse,
  ValidationIssue,
  VpnCredentials,
  WebhookProvider,
} from '../types/stack';
import { VpnConnectionTester } from './VpnConnectionTester';

interface DeployAndTestStepProps {
  config: StackConfig;
  issues: ValidationIssue[];
  dockerSocketAvailable: boolean;
  onApplyFix: (action: NonNullable<ValidationIssue['fixAction']>) => void;
  onChangeMonitoring: (patch: Partial<MonitoringConfig>) => void;
  onChangeVpnCredentials: (patch: Partial<VpnCredentials>) => void;
  onOpenHealthMonitor: () => void;
  onOpenSetupRunbook: () => void;
}

export const DeployAndTestStep: React.FC<DeployAndTestStepProps> = ({
  config,
  issues,
  dockerSocketAvailable,
  onApplyFix,
  onChangeMonitoring,
  onChangeVpnCredentials,
  onOpenHealthMonitor,
  onOpenSetupRunbook,
}) => {
  const isDashboardOnly = config.stackMode === 'dashboard-only';
  const files = useMemo(() => generateBundleFiles(config), [config]);
  const fileNames = useMemo(
    () => Object.keys(files).filter((k) => Boolean(files[k as keyof BundleFiles])),
    [files],
  );

  const [activeFile, setActiveFile] = useState<string>('docker-compose.yml');
  const [copiedFile, setCopiedFile] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestBundleResponse | null>(null);
  const [testError, setTestError] = useState('');

  const [testingWebhook, setTestingWebhook] = useState(false);
  const [webhookResult, setWebhookResult] = useState<TestAlertResponse | null>(null);

  const [dockerContainers, setDockerContainers] = useState<
    Array<{ id: string; name: string; image: string; state: string; status: string }> | null
  >(null);
  const [loadingDocker, setLoadingDocker] = useState(false);
  const [dockerError, setDockerError] = useState('');

  const currentFileKey = fileNames.includes(activeFile) ? activeFile : fileNames[0];
  const currentContent = files[currentFileKey as keyof BundleFiles] ?? '';
  const blockingErrors = issues.filter((i) => i.severity === 'error');

  const slug = sanitizeSlug(config.stackName);
  const quickCommands = isDashboardOnly
    ? config.dashboardMode === 'existing-dashboard'
      ? `unzip ${slug}-bundle.zip -d ${slug}-dashboard\ncd ${slug}-dashboard/dashboard-snippets\ncat existing-dashboard-guide.md`
      : `unzip ${slug}-bundle.zip && cd ${slug}\nchmod +x install.sh\n./install.sh --verify\n./install.sh`
    : `unzip ${slug}-bundle.zip && cd ${slug}\nchmod +x install.sh uninstall.sh backup.sh health.sh auto-wire.py\n./install.sh --verify && ./install.sh --dry-run\n./install.sh --test-vpn\n./install.sh`;

  const handleCopyContent = async () => {
    try {
      await navigator.clipboard.writeText(currentContent);
      setCopiedFile(currentFileKey);
      setTimeout(() => setCopiedFile(null), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleCopyCommands = async () => {
    try {
      await navigator.clipboard.writeText(quickCommands);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleDownloadZip = async () => {
    setDownloading(true);
    setDownloadError('');
    try {
      const resp = await fetch('/api/bundle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });

      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Export failed (${resp.status})`);
      }

      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug}-bundle.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Download failed');
    } finally {
      setDownloading(false);
    }
  };

  const handleRunDryRunTest = async () => {
    setTesting(true);
    setTestError('');
    try {
      const resp = await fetch('/api/test-bundle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      const data = (await resp.json()) as TestBundleResponse & { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || `Dry-run test failed (${resp.status})`);
      }
      setTestResult(data);
    } catch (err) {
      setTestError(err instanceof Error ? err.message : 'Failed to run verification');
    } finally {
      setTesting(false);
    }
  };

  const handleInspectLocalDocker = async () => {
    setLoadingDocker(true);
    setDockerError('');
    try {
      const resp = await fetch('/api/docker/containers');
      if (!resp.ok) {
        const body = (await resp.json().catch(() => ({}))) as { error?: string; message?: string };
        throw new Error(body.error || body.message || `Docker inspect failed (${resp.status})`);
      }
      const data = (await resp.json()) as {
        containers?: Array<{ id: string; name: string; image: string; state: string; status: string }>;
      };
      setDockerContainers(data.containers ?? []);
    } catch (err) {
      setDockerError(err instanceof Error ? err.message : 'Unable to query Docker socket');
    } finally {
      setLoadingDocker(false);
    }
  };

  const handleTestWebhook = async () => {
    setTestingWebhook(true);
    setWebhookResult(null);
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
      setWebhookResult(data);
    } catch (err) {
      setWebhookResult({
        ok: false,
        provider: config.monitoring.webhookProvider,
        message: err instanceof Error ? err.message : 'Failed to send test webhook ping.',
      });
    } finally {
      setTestingWebhook(false);
    }
  };

  return (
    <div className="space-y-8 min-w-0">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="max-w-2xl min-w-0">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
            05. Audit, Script Dry-Run &amp; Export Bundle
          </h1>
          <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400">
            {isDashboardOnly ? (
              <>
                Validate your generated dashboard YAML snippets and Compose wiring in the sandbox,
                download the archive, or follow your{' '}
                <button
                  type="button"
                  onClick={onOpenSetupRunbook}
                  className="underline decoration-dotted underline-offset-2 text-amber-600 dark:text-amber-400 hover:opacity-80 cursor-pointer"
                >
                  Personalized Setup Runbook
                </button>
                .
              </>
            ) : (
              <>
                Verify YAML syntax, test <code className="font-mono text-xs">install.sh</code> and{' '}
                <code className="font-mono text-xs">auto-wire.py --dry-run</code> directly in the
                server sandbox, then download your ready-to-run deployment archive.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenSetupRunbook}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111827] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
          >
            <BookOpen className="w-4 h-4 text-amber-500" />
            <span>Open Setup Runbook</span>
          </button>
          <button
            type="button"
            onClick={handleRunDryRunTest}
            disabled={testing}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap cursor-pointer"
          >
            <Play className="w-4 h-4" />
            {testing ? 'Running Dry-Run...' : 'Test Scripts & Dry-Run'}
          </button>
          <button
            type="button"
            onClick={handleDownloadZip}
            disabled={downloading || blockingErrors.length > 0}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4" />
            {downloading ? 'Building ZIP...' : 'Download Bundle (.zip)'}
          </button>
        </div>
      </div>

      {downloadError && (
        <div className="p-4 rounded-xl border border-red-500/40 bg-red-500/10 text-sm text-red-600 dark:text-red-300">
          {downloadError}
        </div>
      )}

      {/* Pre-Flight Validation Issues */}
      <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Pre-Flight Configuration Audit
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {blockingErrors.length} errors · {issues.filter((i) => i.severity === 'warning').length} warnings
          </span>
        </div>

        {issues.length === 0 ? (
          <div className="flex items-center gap-2.5 text-sm text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {isDashboardOnly
                ? 'All checks passed. Dashboard endpoints, network name, and host ports are ready for export.'
                : 'All checks passed. Ports, unified /data hardlink paths, dependencies, and VPN fields are valid.'}
            </span>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
            {issues.map((issue) => (
              <div
                key={issue.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {issue.severity === 'error' ? (
                    <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                  ) : issue.severity === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  ) : (
                    <Info className="w-4 h-4 text-sky-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {issue.severity.toUpperCase()} · {issue.title}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      {issue.detail}
                    </p>
                  </div>
                </div>

                {issue.fixAction && issue.fixLabel && (
                  <button
                    type="button"
                    onClick={() => onApplyFix(issue.fixAction!)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    {issue.fixLabel}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {!isDashboardOnly && (
        <>
          <VpnConnectionTester
            config={config}
            dockerSocketAvailable={dockerSocketAvailable}
            compact
            onChangeVpnCredentials={onChangeVpnCredentials}
          />

          {/* Stack Health Monitor & Webhook Connectivity Check */}
          <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Bell className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>Stack Health Monitor &amp; Webhook Alerts</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Configure Discord or ntfy notifications for <code className="font-mono">health.sh</code> and send a sample JSON ping to verify webhook connectivity before exporting.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenHealthMonitor}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5 text-emerald-500" />
                Open Health Monitor
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
              <div className="lg:col-span-4 space-y-1.5">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Alert Provider
                </span>
                <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800">
                  {(
                    [
                      { id: 'none', label: 'Disabled' },
                      { id: 'discord', label: 'Discord' },
                      { id: 'ntfy', label: 'ntfy' },
                    ] as Array<{ id: WebhookProvider; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setWebhookResult(null);
                        onChangeMonitoring({ webhookProvider: opt.id });
                      }}
                      className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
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

              <div className="lg:col-span-8 space-y-1.5">
                <label className="block">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                    {config.monitoring.webhookProvider === 'discord'
                      ? 'Discord Webhook URL'
                      : config.monitoring.webhookProvider === 'ntfy'
                        ? 'ntfy Topic URL'
                        : 'Webhook URL (select Discord or ntfy)'}
                  </span>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      disabled={config.monitoring.webhookProvider === 'none'}
                      value={config.monitoring.webhookUrl}
                      onChange={(e) => {
                        setWebhookResult(null);
                        onChangeMonitoring({ webhookUrl: e.target.value });
                      }}
                      placeholder={
                        config.monitoring.webhookProvider === 'discord'
                          ? 'https://discord.com/api/webhooks/123456/abcdef...'
                          : 'https://ntfy.sh/my-arrstack-alerts'
                      }
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                    <button
                      type="button"
                      onClick={() => void handleTestWebhook()}
                      disabled={
                        testingWebhook ||
                        config.monitoring.webhookProvider === 'none' ||
                        !config.monitoring.webhookUrl.trim()
                      }
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{testingWebhook ? 'Pinging...' : 'Test Webhook'}</span>
                    </button>
                  </div>
                </label>
              </div>
            </div>

            {config.monitoring.webhookProvider !== 'none' && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600 dark:text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.monitoring.notifyOnUnhealthy}
                    onChange={(e) => onChangeMonitoring({ notifyOnUnhealthy: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-700 text-amber-500 focus:ring-amber-500"
                  />
                  <span>Alert on unhealthy or stopped containers</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.monitoring.notifyOnVpnLeak}
                    onChange={(e) => onChangeMonitoring({ notifyOnVpnLeak: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-700 text-amber-500 focus:ring-amber-500"
                  />
                  <span>Alert on VPN tunnel drop or IP mismatch</span>
                </label>
              </div>
            )}

            {webhookResult && (
              <div
                className={`flex items-center gap-2 px-3.5 py-2.5 rounded-lg border text-xs ${
                  webhookResult.ok
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                }`}
              >
                {webhookResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{webhookResult.message}</span>
              </div>
            )}
          </section>
        </>
      )}

      {/* Interactive Script & Stack Test Harness */}
      <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Script &amp; Compose Sandbox Verification
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isDashboardOnly ? (
                <>
                  Parses your generated dashboard YAML snippets, validates Docker network keys,
                  and checks standalone script syntax if deploying a new dashboard container.
                </>
              ) : (
                <>
                  Parses your generated YAML AST, runs <code className="font-mono">bash -n</code> on{' '}
                  <code className="font-mono">install.sh</code>, <code className="font-mono">uninstall.sh</code>,{' '}
                  <code className="font-mono">backup.sh</code> &amp; <code className="font-mono">health.sh</code>, and executes{' '}
                  <code className="font-mono">python3 auto-wire.py --dry-run</code> on the server.
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunDryRunTest}
            disabled={testing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Terminal className="w-3.5 h-3.5" />
            {testing ? 'Testing...' : testResult ? 'Re-Run Sandbox Test' : 'Run Sandbox Test'}
          </button>
        </div>

        {testError && (
          <div className="text-xs text-red-500">{testError}</div>
        )}

        {!testResult ? (
          <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
            {isDashboardOnly
              ? 'Click "Run Sandbox Test" above to verify your generated dashboard YAML snippets and endpoints.'
              : 'Click "Run Sandbox Test" above to verify your generated Docker Compose topology and watch auto-wire.py --dry-run execute step-by-step without touching any real server.'}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
              <span className={testResult.ok ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-red-500 font-semibold'}>
                Result: {testResult.ok ? 'PASSED' : 'FAILED'}
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-600 dark:text-slate-300">
                Services parsed: {testResult.parsedServiceCount}
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-600 dark:text-slate-300">
                YAML: {testResult.yamlValid ? 'Valid' : 'Invalid'}
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-600 dark:text-slate-300">
                Bash: {testResult.bashSyntaxChecked ? 'Verified' : 'Skipped'}
              </span>
              <span className="text-slate-500">·</span>
              <span className="text-slate-600 dark:text-slate-300">
                Python Dry-Run: {testResult.pythonSyntaxChecked ? 'Executed OK' : 'Skipped'}
              </span>
            </div>

            <div className="space-y-2.5">
              {testResult.steps.map((step) => (
                <div
                  key={step.step}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-50 dark:bg-slate-900/70">
                    <div className="flex items-center gap-2 min-w-0">
                      {step.status === 'passed' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      ) : step.status === 'warning' ? (
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-500 shrink-0" />
                      )}
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {step.step}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 shrink-0">
                      <span className="hidden sm:inline">{step.summary}</span>
                      <span className="font-mono tabular-nums">{step.durationMs}ms</span>
                    </div>
                  </div>
                  <pre className="p-3 bg-slate-950 text-slate-200 text-xs font-mono max-w-full overflow-x-auto leading-relaxed">
                    {step.output.join('\n')}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Terminal Quick-Start + Optional Self-Hosted Docker Status */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 min-w-0">
        <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Server Quick-Start Commands
            </h2>
            <button
              type="button"
              onClick={handleCopyCommands}
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer shrink-0"
            >
              {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedCmd ? 'Copied' : 'Copy commands'}
            </button>
          </div>
          <pre className="p-3.5 rounded-lg bg-slate-950 text-slate-200 text-xs font-mono max-w-full overflow-x-auto leading-relaxed">
            {quickCommands}
          </pre>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isDashboardOnly ? (
              config.dashboardMode === 'existing-dashboard' ? (
                <>
                  Follow <code className="font-mono">dashboard-snippets/existing-dashboard-guide.md</code> or open your{' '}
                  <button
                    type="button"
                    onClick={onOpenSetupRunbook}
                    className="underline decoration-dotted underline-offset-2 text-amber-600 dark:text-amber-400 cursor-pointer"
                  >
                    Personalized Setup Runbook
                  </button>{' '}
                  for step-by-step merge instructions.
                </>
              ) : (
                <>
                  Run <code className="font-mono">./install.sh --verify</code> before{' '}
                  <code className="font-mono">./install.sh</code> to verify your existing Docker network{' '}
                  (<code className="font-mono">{config.existingDashboardNetwork || 'media-stack_net'}</code>) is present.
                </>
              )
            ) : (
              <>
                Run <code className="font-mono">--verify</code>, <code className="font-mono">--dry-run</code>, and <code className="font-mono">--test-vpn</code> first{config.host.os === 'proxmox-lxc' ? ' (on Proxmox VE, --test-vpn offers to provision the LXC + Docker first if it does not exist yet)' : ''}. Use{' '}
                <code className="font-mono">./backup.sh</code> anytime to snapshot configs, or{' '}
                <code className="font-mono">./uninstall.sh</code> for selective rollback.
              </>
            )}
          </p>
        </section>

        <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-3 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Self-Hosted Local Docker Mode
            </h2>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {dockerSocketAvailable ? 'Socket Mounted' : 'Bundle Studio Mode'}
            </span>
          </div>

          {dockerSocketAvailable ? (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Local <code className="font-mono">/var/run/docker.sock</code> detected. Inspect running containers directly on this host:
              </p>
              <button
                type="button"
                onClick={handleInspectLocalDocker}
                disabled={loadingDocker}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 cursor-pointer"
              >
                {loadingDocker ? 'Querying...' : 'Inspect Host Containers'}
              </button>
              {dockerError && (
                <div className="text-xs text-red-500">{dockerError}</div>
              )}
              {dockerContainers && (
                <div className="max-h-40 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 text-xs font-mono">
                  {dockerContainers.length === 0 ? (
                    <div className="p-3 text-slate-500">No containers currently found.</div>
                  ) : (
                    dockerContainers.map((c) => (
                      <div key={c.id} className="flex items-center justify-between px-3 py-2">
                        <span className="text-slate-900 dark:text-slate-100">{c.name}</span>
                        <span className="text-slate-500">{c.state}</span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              You are running in safe <strong>Bundle Studio Mode</strong> (no host Docker socket exposed). Download the generated <code className="font-mono">.zip</code> bundle above and run <code className="font-mono">./install.sh</code> on your Proxmox VE host, Linux, Unraid, TrueNAS, Synology, or WSL2 host.
            </p>
          )}
        </section>
      </div>

      {/* Live Generated Artifact Inspector */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Generated Bundle Inspector
          </div>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 w-full sm:w-auto min-w-0">
            <select
              aria-label="Select generated file to view"
              value={currentFileKey}
              onChange={(e) => setActiveFile(e.target.value)}
              className="flex-1 sm:flex-initial min-w-0 sm:min-w-[230px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            >
              {fileNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleCopyContent}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedFile === currentFileKey ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy {currentFileKey}
                </>
              )}
            </button>
          </div>
        </div>

        <pre className="p-4 bg-slate-950 text-slate-200 text-xs font-mono max-w-full overflow-x-auto max-h-[540px] leading-relaxed">
          {currentContent}
        </pre>
      </section>
    </div>
  );
};
