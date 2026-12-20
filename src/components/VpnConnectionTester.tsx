import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Info,
  KeyRound,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { StackConfig, TestVpnResponse, VpnCredentials } from '../types/stack';

interface VpnConnectionTesterProps {
  config: StackConfig;
  dockerSocketAvailable?: boolean;
  compact?: boolean;
  onChangeVpnCredentials?: (patch: Partial<VpnCredentials>) => void;
}

export const VpnConnectionTester: React.FC<VpnConnectionTesterProps> = ({
  config,
  dockerSocketAvailable = false,
  compact = false,
  onChangeVpnCredentials,
}) => {
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestVpnResponse | null>(null);
  const [testedSignature, setTestedSignature] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [peerPanelOverride, setPeerPanelOverride] = useState<boolean | null>(null);

  const hasPeerFields = Boolean(
    config.vpn.credentials.wireguardEndpointIp.trim() ||
      config.vpn.credentials.wireguardPublicKey.trim(),
  );
  const showPeerHandshakeInputs =
    config.vpn.protocol === 'wireguard' &&
    config.vpn.provider !== 'custom-wireguard' &&
    Boolean(onChangeVpnCredentials);
  const peerPanelOpen = peerPanelOverride ?? hasPeerFields;

  const currentSignature = useMemo(
    () =>
      JSON.stringify({
        vpn: config.vpn,
        bind: config.qbittorrent.bindVpnInterface,
        port: config.services.gluetun.port,
      }),
    [config.vpn, config.qbittorrent.bindVpnInterface, config.services.gluetun.port],
  );

  const isStale = Boolean(result && testedSignature && testedSignature !== currentSignature);

  const handleRunVpnTest = async () => {
    setTesting(true);
    setError('');
    try {
      const resp = await fetch('/api/test-vpn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      });
      const data = (await resp.json()) as TestVpnResponse & { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || `VPN test failed (${resp.status})`);
      }
      setResult(data);
      setTestedSignature(currentSignature);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run VPN connection test');
    } finally {
      setTesting(false);
    }
  };

  const handleCopyTestCmd = async () => {
    try {
      await navigator.clipboard.writeText('./install.sh --test-vpn');
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const isVerified = result?.verificationState === 'verified';
  const isUnverified = result?.verificationState === 'unverified';

  return (
    <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              VPN Connection &amp; Endpoint Verification
            </h2>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {dockerSocketAvailable
              ? 'Validates Curve25519 keys, tests WireGuard Noise_IKpsk2 UDP handshakes when peer details are provided, and inspects any running Gluetun container.'
              : 'Validates Curve25519 key derivation, tests WireGuard Noise_IKpsk2 UDP handshakes (when peer endpoint & server public key are supplied), and verifies kill-switch rules.'}
          </p>
        </div>

        <button
          type="button"
          onClick={handleRunVpnTest}
          disabled={testing}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Activity className="w-3.5 h-3.5" />
          {testing ? 'Testing VPN...' : result ? 'Re-Test VPN Connection' : 'Test VPN Connection'}
        </button>
      </div>

      {showPeerHandshakeInputs && onChangeVpnCredentials && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
          <button
            type="button"
            onClick={() => setPeerPanelOverride(!peerPanelOpen)}
            className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/40 rounded-lg cursor-pointer"
          >
            <span>
              Peer Endpoint &amp; Server Public Key (Optional Live Handshake Check)
              {hasPeerFields && (
                <span className="ml-2 text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                  Configured
                </span>
              )}
            </span>
            {peerPanelOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>

          {peerPanelOpen && (
            <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-slate-200 dark:border-slate-800">
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Provider presets only store your Private Key for Gluetun. Paste your <code className="font-mono">.conf</code> or enter a server Endpoint and Peer Public Key here to authenticate your Private Key with a live WireGuard UDP handshake.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <label className="block sm:col-span-4">
                  <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Peer Endpoint IP / Host
                  </span>
                  <input
                    type="text"
                    value={config.vpn.credentials.wireguardEndpointIp}
                    onChange={(e) =>
                      onChangeVpnCredentials({ wireguardEndpointIp: e.target.value })
                    }
                    placeholder="198.51.100.10"
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </label>

                <label className="block sm:col-span-2">
                  <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    UDP Port
                  </span>
                  <input
                    type="text"
                    value={config.vpn.credentials.wireguardEndpointPort}
                    onChange={(e) =>
                      onChangeVpnCredentials({ wireguardEndpointPort: e.target.value })
                    }
                    placeholder="51820"
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </label>

                <label className="block sm:col-span-6">
                  <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Server Peer Public Key
                  </span>
                  <input
                    type="text"
                    value={config.vpn.credentials.wireguardPublicKey}
                    onChange={(e) =>
                      onChangeVpnCredentials({ wireguardPublicKey: e.target.value })
                    }
                    placeholder="44-char base64 public key from [Peer]"
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </label>
              </div>

              {hasPeerFields && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeVpnCredentials({
                        wireguardEndpointIp: '',
                        wireguardEndpointPort: '51820',
                        wireguardPublicKey: '',
                      })
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    Clear Peer Target
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      {!result ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
          <span>
            Click <strong>Test VPN Connection</strong> to verify your {config.vpn.provider} ({config.vpn.protocol}) key validity and endpoint authentication before exporting.
          </span>
          {!compact && (
            <button
              type="button"
              onClick={handleCopyTestCmd}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-mono text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedCmd ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
              {copiedCmd ? 'Copied' : './install.sh --test-vpn'}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div
            className={`flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border ${
              isVerified
                ? 'bg-emerald-500/10 border-emerald-500/30'
                : isUnverified
                  ? 'bg-amber-500/10 border-amber-500/30'
                  : 'bg-red-500/10 border-red-500/30'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              {isVerified ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  {result.tunnelVerified
                    ? 'Live VPN Tunnel Verified'
                    : 'Live WireGuard Handshake Authenticated'}
                </span>
              ) : isUnverified ? (
                <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Key Syntax Valid Only — VPN Credentials Not Authenticated
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-semibold text-red-700 dark:text-red-400">
                  <XCircle className="w-4 h-4 shrink-0" />
                  VPN Verification Failed
                </span>
              )}

              {isStale && (
                <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-800 dark:text-amber-200 text-[11px] font-medium">
                  Settings changed — re-test recommended
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {typeof result.latencyMs === 'number' && (
                <span>RTT: {result.latencyMs}ms</span>
              )}
              {result.publicIp && (
                <span>
                  Tunnel IP: {result.publicIp}
                  {result.publicCountry ? ` (${result.publicCountry})` : ''}
                </span>
              )}
              {typeof result.forwardedPort === 'number' && (
                <span>Port: {result.forwardedPort}</span>
              )}
            </div>
          </div>

          {result.derivedPublicKey && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                  <KeyRound className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>Derived WireGuard Public Key</span>
                </div>
                <div className="font-mono text-[11px] text-slate-900 dark:text-slate-100 break-all select-all">
                  {result.derivedPublicKey}
                </div>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 sm:text-right max-w-xs">
                Compare against your VPN dashboard. Editing any character in your Private Key changes this key.
              </span>
            </div>
          )}

          <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            {result.checks.map((check) => (
              <div key={check.name} className="p-3 flex items-start gap-2.5">
                {check.status === 'passed' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                ) : check.status === 'warning' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                ) : check.status === 'failed' ? (
                  <XCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                ) : (
                  <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {check.name}
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        check.status === 'passed'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : check.status === 'warning'
                            ? 'text-amber-600 dark:text-amber-400'
                            : check.status === 'failed'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {check.summary}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                    {check.detail}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {!result.tunnelVerified && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
              <span>
                To test the full live encrypted tunnel on your host (<code className="font-mono">/dev/net/tun</code> + public IP check):
              </span>
              <button
                type="button"
                onClick={handleCopyTestCmd}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-mono text-[11px] whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedCmd ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                {copiedCmd ? 'Copied' : './install.sh --test-vpn'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
