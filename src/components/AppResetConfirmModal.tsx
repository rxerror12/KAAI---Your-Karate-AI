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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="factory-reset-title"
        className="w-full max-w-lg rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#C83E35]/35 p-6 shadow-[0_24px_60px_rgba(39,37,31,0.16)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-[12px] bg-[#C83E35]/10 border border-[#C83E35]/25 flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5 text-[#C83E35] dark:text-[#F26B61]" aria-hidden="true" />
            </div>
            <div>
              <h2 id="factory-reset-title" className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Factory Reset &amp; Wipe All App Data
              </h2>
              <p className="text-xs text-[#C83E35] dark:text-[#F26B61] mt-0.5">
                Permanently deletes all athletes, divisions, brackets, scores, and resets custom settings.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] rounded-[8px] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleFactoryReset} className="space-y-4 mt-5 text-xs">
          {!dualAuthReady ? (
            <div className="rounded-[12px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/35 p-4 space-y-3">
              <div className="flex items-start gap-2.5 text-xs text-[#27251F] dark:text-[#F5F2EB]">
                <ShieldAlert className="w-4 h-4 text-[#C28A35] dark:text-[#E5AC4E] shrink-0 mt-0.5" aria-hidden="true" />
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
                className="w-full py-2.5 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors"
              >
                Open Security Password Setup
              </button>
            </div>
          ) : (
            <>
              <div className="rounded-[12px] bg-[#C83E35]/8 border border-[#C83E35]/25 p-3.5 flex items-start gap-3 text-[#716D65] dark:text-[#A8A298]">
                <AlertTriangle className="w-4 h-4 text-[#C83E35] dark:text-[#F26B61] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold text-[#C83E35] dark:text-[#F26B61]">Warning: This action cannot be undone.</div>
                  <div>
                    All tournament data, brackets, weigh-in statuses, judge pairings, and custom preferences will be erased.
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-[#27251F] dark:text-[#F5F2EB] mb-1">
                    Tatami Manager Password
                  </label>
                  <input
                    type="password"
                    required
                    value={tmPassword}
                    onChange={(e) => setTmPassword(e.target.value)}
                    placeholder="Tatami Manager password"
                    className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#C83E35]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#27251F] dark:text-[#F5F2EB] mb-1">
                    Official Password
                  </label>
                  <input
                    type="password"
                    required
                    value={offPassword}
                    onChange={(e) => setOffPassword(e.target.value)}
                    placeholder="Official password"
                    className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#C83E35]"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-2">
                <label className="flex items-start gap-2.5 cursor-pointer text-[#716D65] dark:text-[#A8A298]">
                  <input
                    type="checkbox"
                    checked={confirmedCheckbox}
                    onChange={(e) => setConfirmedCheckbox(e.target.checked)}
                    className="mt-0.5 rounded border-[#D8D0C2] dark:border-[#302D28] bg-[#FFFFFF] dark:bg-[#161616] text-[#C83E35] dark:text-[#F26B61] focus:ring-[#C83E35]"
                  />
                  <span>
                    I understand that this action is irreversible and will wipe all tournament data and settings.
                  </span>
                </label>

                <div>
                  <label className="block font-medium text-[#27251F] dark:text-[#F5F2EB] mb-1">
                    Type <span className="font-mono text-[#C83E35] dark:text-[#F26B61] font-bold">RESET EVERYTHING</span> to confirm:
                  </label>
                  <input
                    type="text"
                    required
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder="Type RESET EVERYTHING"
                    className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] font-mono-tabular focus:outline-none focus:border-[#C83E35]"
                  />
                </div>
              </div>
            </>
          )}

          {error && (
            <div className="p-3 rounded-[10px] bg-[#C83E35]/10 border border-[#C83E35]/30 text-[#C83E35] dark:text-[#F26B61] font-medium">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
            <button
              type="button"
              onClick={onClose}
              disabled={verifying}
              className="px-4 py-2 font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
            >
              Cancel
            </button>
            {dualAuthReady && (
              <button
                type="submit"
                disabled={verifying}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-bold text-white bg-[#C83E35] hover:bg-[#B0342C] disabled:opacity-50 rounded-[10px] transition-colors"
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
