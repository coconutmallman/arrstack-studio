import React, { useState } from 'react';
import { AlertTriangle, Eye, EyeOff, FileCode2 } from 'lucide-react';
import { VPN_PROVIDER_PRESETS } from '../data/catalog';
import {
  SeedingPolicy,
  SeedLimitAction,
  StackConfig,
  VpnCredentials,
  VpnFieldMappingRow,
  VpnProtocol,
  VpnProvider,
} from '../types/stack';
import { VpnConnectionTester } from './VpnConnectionTester';

interface VpnStepProps {
  config: StackConfig;
  dockerSocketAvailable?: boolean;
  onChangeVpnProvider: (provider: VpnProvider) => void;
  onChangeVpnProtocol: (protocol: VpnProtocol) => void;
  onChangeVpnCredentials: (patch: Partial<VpnCredentials>) => void;
  onChangeQbit: (patch: Partial<StackConfig['qbittorrent']>) => void;
}

const MAPPING_STATUS_LABEL: Record<
  VpnFieldMappingRow['status'],
  { text: string; className: string }
> = {
  required: {
    text: 'Required',
    className: 'text-amber-700 dark:text-amber-400 font-semibold',
  },
  optional: {
    text: 'Optional',
    className: 'text-sky-700 dark:text-sky-400 font-medium',
  },
  auto: {
    text: 'Auto-handled',
    className: 'text-emerald-700 dark:text-emerald-400 font-medium',
  },
  ignore: {
    text: 'Skip',
    className: 'text-slate-500 dark:text-slate-400 font-medium',
  },
};

export const VpnStep: React.FC<VpnStepProps> = ({
  config,
  dockerSocketAvailable = false,
  onChangeVpnProvider,
  onChangeVpnProtocol,
  onChangeVpnCredentials,
  onChangeQbit,
}) => {
  const [showSecrets, setShowSecrets] = useState(false);
  const [wgConfDraft, setWgConfDraft] = useState('');
  const [parseFeedback, setParseFeedback] = useState<{
    tone: 'ok' | 'warn';
    text: string;
  } | null>(null);

  const preset =
    VPN_PROVIDER_PRESETS.find((p) => p.id === config.vpn.provider) ??
    VPN_PROVIDER_PRESETS[0];

  const activeGuide =
    preset.protocolGuides?.[config.vpn.protocol] ??
    preset.protocolGuides?.[preset.defaultProtocol];

  const activeFields = preset.fields.filter(
    (f) => !f.protocols || f.protocols.includes(config.vpn.protocol),
  );

  const handleParseWireguardConf = () => {
    if (!wgConfDraft.trim()) {
      setParseFeedback({
        tone: 'warn',
        text: 'Paste a WireGuard .conf block first.',
      });
      return;
    }

    const extract = (key: string) => {
      const regex = new RegExp(`^\\s*${key}\\s*=\\s*(.+)$`, 'mi');
      const match = wgConfDraft.match(regex);
      if (!match) return '';
      return match[1].replace(/\s+#.*$/, '').trim();
    };

    const isPlaceholder = (val: string) =>
      /^<.*>$/.test(val) || /insert|placeholder|your[_-]/i.test(val);

    const priv = extract('PrivateKey');
    const addrRaw = extract('Address');
    const pub = extract('PublicKey');
    const psk = extract('PresharedKey');
    const endpoint = extract('Endpoint');
    const hasDnsOrAllowed = Boolean(extract('DNS') || extract('AllowedIPs'));

    const warnings: string[] = [];
    const filledVars: string[] = [];
    const patch: Partial<VpnCredentials> = {};

    if (priv) {
      if (isPlaceholder(priv)) {
        warnings.push(
          'PrivateKey looks like a placeholder ("' +
            priv +
            '")—replace it with your actual 44-character private key.',
        );
      } else {
        patch.wireguardPrivateKey = priv;
        filledVars.push('WIREGUARD_PRIVATE_KEY');
      }
    }

    if (addrRaw) {
      const candidates = addrRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const ipv4First = candidates.find((c) => !c.includes(':')) ?? candidates[0];
      if (ipv4First) {
        patch.wireguardAddresses = ipv4First;
        filledVars.push('WIREGUARD_ADDRESSES');
      }
    }

    if (pub) {
      if (isPlaceholder(pub)) {
        warnings.push('Peer PublicKey contains a placeholder value.');
      } else {
        patch.wireguardPublicKey = pub;
        filledVars.push('Peer PublicKey');
      }
    }

    if (psk && !isPlaceholder(psk)) {
      patch.wireguardPresharedKey = psk;
      filledVars.push('WIREGUARD_PRESHARED_KEY');
    }

    if (endpoint && endpoint.includes(':')) {
      const lastColon = endpoint.lastIndexOf(':');
      const rawHost = endpoint.slice(0, lastColon).trim();
      const rawPort = endpoint.slice(lastColon + 1).trim();
      if (rawHost && !isPlaceholder(rawHost)) {
        patch.wireguardEndpointIp = rawHost.replace(/^\[(.*)\]$/, '$1');
        patch.wireguardEndpointPort = rawPort || '51820';
        filledVars.push('Peer Endpoint');
      }
    }

    if (filledVars.length === 0 && warnings.length === 0) {
      setParseFeedback({
        tone: 'warn',
        text: 'No WireGuard keys recognized. Check that PrivateKey or Address lines from [Interface] are included.',
      });
      return;
    }

    if (Object.keys(patch).length > 0) {
      onChangeVpnCredentials(patch);
    }

    const parts: string[] = [];
    if (filledVars.length > 0) {
      parts.push(`Filled ${filledVars.join(', ')}.`);
    }
    if (hasDnsOrAllowed) {
      parts.push('DNS / AllowedIPs are managed automatically by Gluetun.');
    }
    if (warnings.length > 0) {
      parts.push(warnings.join(' '));
    }

    setParseFeedback({
      tone: warnings.length > 0 ? 'warn' : 'ok',
      text: parts.join(' '),
    });
  };

  return (
    <div className="space-y-8 min-w-0">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 text-balance">
          03. Gluetun VPN &amp; qBittorrent Kill-Switch
        </h1>
        <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-400 max-w-3xl">
          qBittorrent shares Gluetun&apos;s network namespace (
          <code className="font-mono text-xs">network_mode: &quot;service:gluetun&quot;</code>).
          If your VPN tunnel ever disconnects, torrent traffic stops instantly at the kernel level.
        </p>
      </div>

      {/* Provider Presets & Comprehensive Protocol Guide */}
      <section className="p-4 sm:p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-5 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              VPN Provider &amp; Protocol
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Choose your VPN brand and protocol below to see exact portal instructions and what goes where.
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 shrink-0">
            {preset.supportedProtocols.map((proto) => (
              <button
                key={proto}
                type="button"
                onClick={() => {
                  setParseFeedback(null);
                  onChangeVpnProtocol(proto);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  config.vpn.protocol === proto
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {proto === 'wireguard' ? 'WireGuard (Faster)' : 'OpenVPN'}
              </button>
            ))}
          </div>
        </div>

        {/* Mobile Provider Dropdown */}
        <div className="md:hidden">
          <label className="block">
            <span className="sr-only">Select VPN Provider</span>
            <select
              value={config.vpn.provider}
              onChange={(e) => {
                setParseFeedback(null);
                onChangeVpnProvider(e.target.value as VpnProvider);
              }}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
            >
              {VPN_PROVIDER_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.supportsPortForwarding ? 'Port forwarding OK' : p.supportedProtocols.join(' / ')})
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Tablet & Desktop Provider Grid */}
        <div className="hidden md:grid md:grid-cols-4 gap-2.5">
          {VPN_PROVIDER_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                setParseFeedback(null);
                onChangeVpnProvider(p.id);
              }}
              className={`px-3 py-2.5 text-left rounded-lg border transition-colors cursor-pointer min-w-0 ${
                config.vpn.provider === p.id
                  ? 'border-amber-500 bg-amber-500/10 text-slate-900 dark:text-slate-50'
                  : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
              }`}
            >
              <div className="text-xs font-semibold truncate">{p.name}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {p.supportsPortForwarding ? 'Port forwarding OK' : p.supportedProtocols.join(' / ')}
              </div>
            </button>
          ))}
        </div>

        {/* Comprehensive Protocol Guide + What Goes Where Mapping */}
        {activeGuide ? (
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                {preset.name} ({config.vpn.protocol === 'wireguard' ? 'WireGuard' : 'OpenVPN'}) Setup Guide
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono truncate">
                Portal: {activeGuide.portalPath}
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {/* Step-by-Step + Gotchas */}
              <div className="xl:col-span-5 space-y-3.5">
                <div>
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                    Step-by-Step Instructions
                  </div>
                  <ol className="space-y-1.5 list-decimal list-outside ml-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {activeGuide.steps.map((stepText, idx) => (
                      <li key={idx}>{stepText}</li>
                    ))}
                  </ol>
                </div>

                {activeGuide.gotchas.length > 0 && (
                  <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/25 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Common Pitfalls</span>
                    </div>
                    <ul className="space-y-1 list-disc list-outside ml-4 text-[11px] text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                      {activeGuide.gotchas.map((g, idx) => (
                        <li key={idx}>{g}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Config-to-Field Mapping Table */}
              <div className="xl:col-span-7 space-y-1.5 min-w-0">
                <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  What Goes Where (Provider Config -&gt; Gluetun Settings)
                </div>
                <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-3 font-medium">From Provider / .conf</th>
                        <th className="py-2 px-3 font-medium">Where It Goes</th>
                        <th className="py-2 px-3 font-medium text-right whitespace-nowrap">Rule</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {activeGuide.configMapping.map((row) => {
                        const statusMeta = MAPPING_STATUS_LABEL[row.status];
                        return (
                          <tr key={row.sourceLine} className="align-top">
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-800 dark:text-slate-200 whitespace-nowrap">
                              {row.sourceLine}
                            </td>
                            <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                              <div className="font-mono text-[11px] font-medium text-slate-900 dark:text-slate-100">
                                {row.targetField}
                              </div>
                              {row.note && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                                  {row.note}
                                </div>
                              )}
                            </td>
                            <td
                              className={`py-2 px-3 text-[11px] text-right whitespace-nowrap ${statusMeta.className}`}
                            >
                              {statusMeta.text}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
            {preset.setupHint}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Dynamic Credentials + Auto-Fill Above Fields */}
        <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {preset.name} Credentials ({config.vpn.protocol === 'wireguard' ? 'WireGuard' : 'OpenVPN'})
            </h2>
            <button
              type="button"
              onClick={() => setShowSecrets((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              {showSecrets ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showSecrets ? 'Hide secrets' : 'Show secrets'}
            </button>
          </div>

          {config.vpn.protocol === 'wireguard' && activeGuide?.supportsConfPaste !== false && (
            <div className="pb-4 border-b border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <FileCode2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>Quick Auto-Fill: Paste WireGuard .conf</span>
                </div>
                <button
                  type="button"
                  onClick={handleParseWireguardConf}
                  className="px-2.5 py-1 text-xs font-medium rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 cursor-pointer"
                >
                  Parse &amp; Fill Fields
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                Paste your full <code className="font-mono">.conf</code> below. Required Gluetun fields fill automatically; <code className="font-mono">[Peer]</code> details also load into the live handshake tester.
              </p>
              <textarea
                rows={4}
                value={wgConfDraft}
                onChange={(e) => setWgConfDraft(e.target.value)}
                placeholder={'[Interface]\nPrivateKey = ...\nAddress = 10.14.0.2/16\n\n[Peer]\nPublicKey = ...\nEndpoint = 198.51.100.10:51820'}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              {parseFeedback && (
                <div
                  className={`text-xs leading-snug ${
                    parseFeedback.tone === 'warn'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {parseFeedback.text}
                </div>
              )}
            </div>
          )}

          {config.vpn.protocol === 'wireguard' && activeGuide?.supportsConfPaste === false && (
            <div className="pb-3 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
              {preset.id === 'pia'
                ? 'PIA does not use .conf files—enter your p1234567 username and password below and Gluetun will negotiate WireGuard keys automatically.'
                : 'NordVPN does not provide .conf files—enter your 44-character nordlynx_private_key below (or switch the protocol toggle above to OpenVPN).'}
            </div>
          )}

          <div className="space-y-3.5 pt-1">
            {activeFields.map((field) => {
              const rawVal = config.vpn.credentials[field.key];
              const strVal = typeof rawVal === 'string' ? rawVal : '';
              return (
                <label key={field.key} className="block">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      {field.label}
                      {field.required && <span className="text-amber-500"> *</span>}
                    </span>
                    <code className="text-[11px] font-mono text-slate-400">{field.envVar}</code>
                  </div>
                  <input
                    type={field.secret && !showSecrets ? 'password' : 'text'}
                    value={strVal}
                    onChange={(e) =>
                      onChangeVpnCredentials({ [field.key]: e.target.value })
                    }
                    placeholder={field.placeholder}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {field.helpText}
                  </span>
                </label>
              );
            })}

            {preset.supportsPortForwarding && (
              <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      Enable Gluetun VPN Port Forwarding
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Improves seeding &amp; connectable peers on supported {preset.name} servers.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.vpn.credentials.portForwarding}
                    onChange={(e) =>
                      onChangeVpnCredentials({ portForwarding: e.target.checked })
                    }
                    className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
                  />
                </label>

                {config.vpn.credentials.portForwarding && (
                  <label className="flex items-center justify-between gap-3 pl-3 border-l border-slate-200 dark:border-slate-700 cursor-pointer">
                    <div>
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                        Auto-Sync Forwarded Port to qBittorrent
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Runs Gluetun&apos;s <code className="font-mono">VPN_PORT_FORWARDING_UP_COMMAND</code> whenever the tunnel port rotates.
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.vpn.credentials.autoSyncPortForwarding}
                      onChange={(e) =>
                        onChangeVpnCredentials({ autoSyncPortForwarding: e.target.checked })
                      }
                      className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
                    />
                  </label>
                )}
              </div>
            )}
          </div>
        </section>

        {/* qBittorrent Settings */}
        <section className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            qBittorrent Client &amp; Seeding Policy
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <label className="block">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                WebUI Username
              </span>
              <input
                type="text"
                value={config.qbittorrent.username}
                onChange={(e) => onChangeQbit({ username: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </label>

            <label className="block">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                WebUI Password
              </span>
              <input
                type={showSecrets ? 'text' : 'password'}
                value={config.qbittorrent.password}
                onChange={(e) => onChangeQbit({ password: e.target.value })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </label>

            <label className="block">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Torrent Listen Port (TCP/UDP)
              </span>
              <input
                type="number"
                min={1024}
                max={65535}
                value={config.qbittorrent.torrentPort}
                onChange={(e) =>
                  onChangeQbit({ torrentPort: Number(e.target.value) || 6881 })
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </label>

            <label className="block">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Max Active Downloads
              </span>
              <input
                type="number"
                min={1}
                max={50}
                value={config.qbittorrent.maxActiveDownloads}
                onChange={(e) =>
                  onChangeQbit({ maxActiveDownloads: Number(e.target.value) || 5 })
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </label>
          </div>

          {/* Seeding Policy & Automatic Category Routing via Gluetun */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Seeding Policy &amp; Category Auto-Sorting
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                <code className="font-mono">auto-wire.py</code> enables qBittorrent Automatic Torrent Management (<code className="font-mono">Auto-TMM</code>) and pre-creates categories (<code className="font-mono">tv-sonarr</code>
                {config.host.separateAnimeFolders ? (
                  <>
                    , <code className="font-mono">anime</code>
                  </>
                ) : null}
                , <code className="font-mono">radarr</code>, <code className="font-mono">lidarr</code>, <code className="font-mono">books</code>) into <code className="font-mono">/data/torrents/*</code>. Sonarr/Radarr/Lidarr/Books tag their own downloads automatically; manually added torrents need a category chosen in qBittorrent&apos;s Add dialog.
              </div>
            </div>

            <div className="md:hidden">
              <select
                value={config.qbittorrent.seedingPolicy}
                onChange={(e) => onChangeQbit({ seedingPolicy: e.target.value as SeedingPolicy })}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="limits">Ratio / Time Limits</option>
                <option value="unlimited">Seed Forever</option>
                <option value="stop-after-download">Stop After Download</option>
              </select>
            </div>

            <div className="hidden md:grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'limits', label: 'Ratio / Time Limits' },
                  { id: 'unlimited', label: 'Seed Forever' },
                  { id: 'stop-after-download', label: 'Stop After Download' },
                ] as Array<{ id: SeedingPolicy; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeQbit({ seedingPolicy: opt.id })}
                  className={`px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    config.qbittorrent.seedingPolicy === opt.id
                      ? 'border-amber-500 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {config.qbittorrent.seedingPolicy === 'limits' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Seed Ratio Limit (0 = off)
                  </span>
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    value={config.qbittorrent.seedRatioLimit}
                    onChange={(e) =>
                      onChangeQbit({ seedRatioLimit: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </label>

                <label className="block">
                  <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Max Seeding Time (Hours, 0 = off)
                  </span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={Math.round(config.qbittorrent.seedTimeLimitMinutes / 60)}
                    onChange={(e) =>
                      onChangeQbit({
                        seedTimeLimitMinutes: Math.max(0, (Number(e.target.value) || 0) * 60),
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                    {config.qbittorrent.seedTimeLimitMinutes} min ({(config.qbittorrent.seedTimeLimitMinutes / 1440).toFixed(1)} days)
                  </span>
                </label>
              </div>
            )}

            {config.qbittorrent.seedingPolicy !== 'unlimited' && (
              <label className="block">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  When Seeding Limit Reached
                </span>
                <select
                  value={config.qbittorrent.seedLimitAction}
                  onChange={(e) =>
                    onChangeQbit({ seedLimitAction: Number(e.target.value) as SeedLimitAction })
                  }
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value={0}>Pause torrent (keeps seeding copy &amp; hardlinks intact)</option>
                  <option value={1}>Remove torrent from client (keeps media hardlinks)</option>
                  <option value={3}>Remove torrent &amp; delete /data/torrents files (Arr hardlinks stay in /data/media)</option>
                </select>
              </label>
            )}
          </div>

          <label className="flex items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800 cursor-pointer">
            <div>
              <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                Bind qBittorrent to tun0 VPN Interface
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Double-layer protection alongside Gluetun&apos;s firewall rules.
              </div>
            </div>
            <input
              type="checkbox"
              checked={config.qbittorrent.bindVpnInterface}
              onChange={(e) => onChangeQbit({ bindVpnInterface: e.target.checked })}
              className="h-4 w-4 accent-amber-500 rounded cursor-pointer"
            />
          </label>
        </section>
      </div>

      <VpnConnectionTester
        config={config}
        dockerSocketAvailable={dockerSocketAvailable}
        onChangeVpnCredentials={onChangeVpnCredentials}
      />
    </div>
  );
};
