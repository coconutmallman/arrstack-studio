import React, { useEffect } from 'react';
import { ShieldAlert, Terminal, X } from 'lucide-react';

interface DisclaimerOverlayProps {
  open: boolean;
  onAcknowledge: () => void;
}

export const DisclaimerOverlay: React.FC<DisclaimerOverlayProps> = ({
  open,
  onAcknowledge,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onAcknowledge();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onAcknowledge]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="arrstack-disclaimer-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-slate-950/75 backdrop-blur-sm"
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-2xl">
        <div className="flex items-start justify-between gap-4 px-6 py-5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="text-xs font-mono text-amber-600 dark:text-amber-400">
              ArrStack Studio · Notice &amp; Terms
            </div>
            <h2
              id="arrstack-disclaimer-title"
              className="mt-1 text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50"
            >
              About This Tool, Lawful Use &amp; Liability Disclaimer
            </h2>
          </div>
          <button
            type="button"
            onClick={onAcknowledge}
            aria-label="Close disclaimer overlay"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-900 dark:text-slate-100">
              1. About ArrStack Studio
            </h3>
            <p>
              ArrStack Studio is a configuration builder and deployment bundle generator for
              self-hosted media infrastructure. It produces standard{' '}
              <code className="font-mono text-xs text-slate-900 dark:text-slate-100">
                docker-compose.yml
              </code>
              ,{' '}
              <code className="font-mono text-xs text-slate-900 dark:text-slate-100">
                .env
              </code>
              ,{' '}
              <code className="font-mono text-xs text-slate-900 dark:text-slate-100">
                install.sh
              </code>
              , and{' '}
              <code className="font-mono text-xs text-slate-900 dark:text-slate-100">
                auto-wire.py
              </code>{' '}
              files to wire Gluetun VPN, qBittorrent, Prowlarr, Arr managers, Recyclarr,
              Jellyfin, and your chosen dashboard portal cleanly on your own hardware. This
              web app does not host, index, cache, stream, or transmit any media files.
            </p>
          </section>

          <section className="p-4 rounded-lg border border-amber-500/35 bg-amber-500/8 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>2. Anti-Piracy &amp; Lawful-Use Policy</span>
            </div>
            <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200">
              This software is provided strictly for legitimate self-hosting workflows—such as
              archiving Linux/BSD/FOSS distributions, public-domain films and literature,
              Creative Commons catalogs, open academic datasets, and authorized personal media
              backups. Using this stack to search, download, seed, or distribute copyrighted
              material without authorization is strictly against the intended purpose of this
              project and may violate civil and criminal laws in your jurisdiction.
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              You are solely responsible for verifying that every indexer preset, custom
              Torznab feed, and downloaded file complies with all applicable copyright laws and
              terms of service.
            </p>
          </section>

          <section className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-900 dark:text-slate-100">
              <Terminal className="w-4 h-4 shrink-0" />
              <span>3. Script Execution &amp; Warranty Disclaimer (&ldquo;AS IS&rdquo;)</span>
            </div>
            <p className="text-xs sm:text-sm">
              Generated scripts execute privileged system operations when launched on a server,
              including creating directories, modifying Linux file ownership/permissions (
              <code className="font-mono text-xs">chown</code> /{' '}
              <code className="font-mono text-xs">chmod</code>), running Docker containers, and
              (on Proxmox VE hosts) creating LXC containers and attaching ZFS bind mounts via{' '}
              <code className="font-mono text-xs">pct set ... -mp0 ...,mp=/mnt/data</code>.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All files and scripts are provided &ldquo;AS IS&rdquo; without warranty of any
              kind. The authors and contributors assume zero liability for data loss,
              misconfigured ZFS/Proxmox storage paths, exposed ports, VPN provider outages, or
              actions taken with third-party images and trackers. Always back up existing
              pools, inspect the generated files in Step 05, and run{' '}
              <code className="font-mono">./install.sh --verify</code> and{' '}
              <code className="font-mono">./install.sh --dry-run</code> before live execution.
            </p>
          </section>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0E131D]">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Re-open this notice anytime via &ldquo;About &amp; Disclaimers&rdquo; in the footer.
          </span>
          <button
            type="button"
            onClick={onAcknowledge}
            className="px-4 py-2 text-xs sm:text-sm font-medium rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            I Understand &amp; Continue
          </button>
        </div>
      </div>
    </div>
  );
};
