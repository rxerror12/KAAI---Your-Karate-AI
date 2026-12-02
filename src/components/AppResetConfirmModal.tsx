import { useEffect, useState } from 'react';
import { AlertTriangle, Lock, ShieldAlert, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type { SecurityStatus } from '../types';

interface AppResetConfirmModalProps {
  open: boolean;
  securityStatus: SecurityStatus;
  onClose: () => void;
  onOpenSecuritySettings: () => void;
  onResetComplete: () => void;
}

export function AppResetConfirmModal({
  open,
  securityStatus,
  onClose,
  onOpenSecuritySettings,
  onResetComplete,
}: AppResetConfirmModalProps) {
  const [tmPassword, setTmPassword] = useState('');
  const [offPassword, setOffPassword] = useState('');
  const [confirmedCheckbox, setConfirmedCheckbox] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dualAuthReady =
    securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured;

  useEffect(() => {
    if (!open) return;
    setTmPassword('');
    setOffPassword('');
    setConfirmedCheckbox(false);
    setConfirmText('');
    setError(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  async function handleFactoryReset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!dualAuthReady) {
      setError('Both Tatami Manager and Official passwords must be configured in Security Settings before factory resetting.');
      return;
    }

    if (!tmPassword.trim() || !offPassword.trim()) {
      setError('Both Tatami Manager and Official passwords are required.');
      return;
    }

    if (!confirmedCheckbox) {
      setError('Please check the confirmation box acknowledging permanent data loss.');
      return;
    }

    if (confirmText.trim().toUpperCase() !== 'RESET EVERYTHING') {
      setError('You must type "RESET EVERYTHING" exactly to confirm.');
      return;
    }

    setVerifying(true);
    try {
      // 1. Verify dual passwords
      await api.verifyDualPasswords(tmPassword, offPassword);

      // 2. Clear tournament state on server/local storage
      await api.restoreState({
        athletes: [],
        kataDivisions: [],
        kumiteDivisions: [],
        brackets: [],
      });

      // 3. Clear app storage items related to tournament settings & snapshots
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem('kaai_app_settings_v1');
        window.localStorage.removeItem('kaai_tatami_config_v1');
        window.localStorage.removeItem('kaai_local_snapshot_v1');
        window.localStorage.removeItem('kaai_qr_base_url');
        sessionStorage.clear();
      }

      onResetComplete();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Factory reset authorization failed.');
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="factory-reset-title"
        className="w-full max-w-lg rounded-xl bg-[#0F1624] border border-rose-900/80 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/50 flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5 text-rose-400" aria-hidden="true" />
            </div>
            <div>
              <h2 id="factory-reset-title" className="text-base font-bold text-white">
                Factory Reset &amp; Wipe All App Data
              </h2>
              <p className="text-xs text-rose-300 mt-0.5">
                Permanently deletes all athletes, divisions, brackets, scores, and resets custom settings.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 text-slate-400 hover:text-white rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleFactoryReset} className="space-y-4 mt-5 text-xs">
          {!dualAuthReady ? (
            <div className="rounded-lg bg-amber-950/40 border border-amber-700/60 p-4 space-y-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-200">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Dual-authorization passwords are not configured yet. Configure both Tatami Manager and Official passwords in Security Settings before performing a factory reset.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSecuritySettings();
                }}
                className="w-full py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-500 rounded-lg transition-colors"
              >
                Open Security Password Setup
              </button>
            </div>
          ) : (
            <>
              <div className="rounded-lg bg-rose-950/30 border border-rose-900/60 p-3.5 flex items-start gap-3 text-rose-200">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold text-white">Warning: This action cannot be undone.</div>
                  <div>
                    All tournament data, brackets, weigh-in statuses, judge pairings, and custom preferences will be erased.
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-300 mb-1">
                    Tatami Manager Password
                  </label>
                  <input
                    type="password"
                    required
                    value={tmPassword}
                    onChange={(e) => setTmPassword(e.target.value)}
                    placeholder="Tatami Manager password"
                    className="w-full px-3 py-2 bg-[#090d16] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-rose-500"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-300 mb-1">
                    Official Password
                  </label>
                  <input
                    type="password"
                    required
                    value={offPassword}
                    onChange={(e) => setOffPassword(e.target.value)}
                    placeholder="Official password"
                    className="w-full px-3 py-2 bg-[#090d16] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-rose-500"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-2">
                <label className="flex items-start gap-2.5 cursor-pointer text-slate-300">
                  <input
                    type="checkbox"
                    checked={confirmedCheckbox}
                    onChange={(e) => setConfirmedCheckbox(e.target.checked)}
                    className="mt-0.5 rounded border-slate-700 bg-slate-950 text-rose-600"
                  />
                  <span>
                    I understand that this action is irreversible and will wipe all tournament data and settings.
                  </span>
                </label>

                <div>
                  <label className="block font-medium text-slate-300 mb-1">
                    Type <span className="font-mono text-rose-400 font-bold">RESET EVERYTHING</span> to confirm:
                  </label>
                  <input
                    type="text"
                    required
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder="Type RESET EVERYTHING"
                    className="w-full px-3 py-2 bg-[#090d16] border border-slate-700 rounded-lg text-white font-mono-tabular focus:outline-none focus:border-rose-500"
                  />
                </div>
              </div>
            </>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-rose-950/50 border border-rose-800 text-rose-200">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={verifying}
              className="px-4 py-2 font-semibold text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors"
            >
              Cancel
            </button>
            {dualAuthReady && (
              <button
                type="submit"
                disabled={verifying}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-50 rounded-lg transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {verifying ? 'Wiping App Data...' : 'Wipe & Reset Everything'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
