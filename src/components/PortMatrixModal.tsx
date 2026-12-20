import React, { useEffect } from 'react';
import { Network, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { StackConfig } from '../types/stack';

interface PortRow {
  name: string;
  port: number;
  note?: string;
}

interface PortMatrixModalProps {
  open: boolean;
  onClose: () => void;
  config: StackConfig;
  activePorts: PortRow[];
}

export const PortMatrixModal: React.FC<PortMatrixModalProps> = ({
  open,
  onClose,
  config,
  activePorts,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const portCounts = new Map<number, number>();
  activePorts.forEach((row) => {
    portCounts.set(row.port, (portCounts.get(row.port) ?? 0) + 1);
  });

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="port-matrix-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="port-matrix-modal-title"
          onClick={onClose}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/75 backdrop-blur-sm"
        >
          <motion.div
            key="port-matrix-card"
            onClick={(e) => e.stopPropagation()}
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="w-full max-w-lg max-h-[85dvh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <Network className="w-4 h-4 text-amber-500 shrink-0" />
                <h2
                  id="port-matrix-modal-title"
                  className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-50 truncate"
                >
                  Application Ports ({activePorts.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Application Ports"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                {activePorts.map((row) => {
                  const hasCollision = (portCounts.get(row.port) ?? 0) > 1;
                  return (
                    <div
                      key={`${row.name}-${row.port}`}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                          {row.name}
                        </div>
                        {row.note && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {row.note}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {hasCollision && (
                          <span className="text-[11px] font-medium text-red-600 dark:text-red-400">
                            Conflict
                          </span>
                        )}
                        <span
                          className={`font-mono tabular-nums font-medium ${
                            hasCollision
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-900 dark:text-slate-200'
                          }`}
                        >
                          :{row.port}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
                <div>
                  <span className="font-medium text-slate-800 dark:text-slate-200">VPN Tunnel:</span>{' '}
                  qBittorrent routed through Gluetun ({config.vpn.provider} · {config.vpn.protocol})
                </div>
                <div className="break-all">
                  <span className="font-medium text-slate-800 dark:text-slate-200">Hardlink Root:</span>{' '}
                  <code className="font-mono">{config.host.dataDir}</code> -&gt;{' '}
                  <code className="font-mono">/data</code>
                </div>
                <div>
                  <span className="font-medium text-slate-800 dark:text-slate-200">Network:</span>{' '}
                  <code className="font-mono">{config.host.networkName}</code>
                  {config.services.homepage.enabled &&
                    config.dashboardMode === 'existing-dashboard' &&
                    config.existingDashboardNetwork.trim() && (
                      <span>
                        {' '}
                        + <code className="font-mono">{config.existingDashboardNetwork.trim()}</code>
                      </span>
                    )}
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
