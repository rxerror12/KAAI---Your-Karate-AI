import { useEffect, useState } from 'react';
import { Lock, ShieldAlert, Unlock, X } from 'lucide-react';
import { api } from '../api';
import type { SecurityStatus } from '../types';

interface BoutLockUnlockModalProps {
  open: boolean;
  securityStatus: SecurityStatus;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  onOpenSecuritySettings: () => void;
  onUnlocked: () => void;
}

export function BoutLockUnlockModal({
  open,
  securityStatus,
  title = 'Unlock Flowchart & Bout Editing',
  subtitle = 'Enter Tatami Manager and Official passwords once for this session to connect players or edit bouts.',
  onClose,
  onOpenSecuritySettings,
  onUnlocked,
}: BoutLockUnlockModalProps) {
  const [tmPassword, setTmPassword] = useState('');
  const [offPassword, setOffPassword] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dualAuthReady =
    securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured;

  useEffect(() => {
    if (!open) return;
    setTmPassword('');
    setOffPassword('');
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

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!dualAuthReady) {
      setError('Set both Tatami Manager and Official passwords in Security Settings first.');
      return;
    }

    if (!tmPassword.trim() || !offPassword.trim()) {
      setError('Both passwords are required.');
      return;
    }

    setVerifying(true);
    try {
      await api.verifyDualPasswords(tmPassword, offPassword);
      sessionStorage.setItem('kaai_bout_lock_unlocked', 'true');
      sessionStorage.setItem('kaai_tm_pwd', tmPassword);
      sessionStorage.setItem('kaai_off_pwd', offPassword);
      onUnlocked();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid authorization passwords.');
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
        aria-labelledby="bout-lock-unlock-title"
        className="w-full max-w-md rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_24px_60px_rgba(39,37,31,0.16)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D8D0C2] dark:border-[#302D28] flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
            </div>
            <div>
              <h2 id="bout-lock-unlock-title" className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">
                {title}
              </h2>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">{subtitle}</p>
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

        <form onSubmit={handleUnlock} className="space-y-4 mt-4">
          {!dualAuthReady ? (
            <div className="rounded-[12px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/35 p-4 space-y-3">
              <div className="flex items-start gap-2.5 text-xs text-[#27251F] dark:text-[#F5F2EB]">
                <ShieldAlert className="w-4 h-4 text-[#C28A35] dark:text-[#E5AC4E] shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Dual Bout Lock passwords are not configured yet. Configure both the Tatami Manager and Official passwords before using flowchart connect or manual bout edits.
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
                Open Bout Lock Password Setup
              </button>
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium text-[#27251F] dark:text-[#F5F2EB] mb-1">
                  Tatami Manager Password
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  value={tmPassword}
                  onChange={(e) => setTmPassword(e.target.value)}
                  placeholder="Enter Tatami Manager password"
                  className="w-full px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#27251F] dark:text-[#F5F2EB] mb-1">
                  Official Password
                </label>
                <input
                  type="password"
                  required
                  value={offPassword}
                  onChange={(e) => setOffPassword(e.target.value)}
                  placeholder="Enter Official password"
                  className="w-full px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
                />
              </div>
            </>
          )}

          {error && (
            <div className="text-xs text-[#C83E35] dark:text-[#F26B61] bg-[#C83E35]/10 border border-[#C83E35]/30 rounded-[10px] px-3 py-2 font-medium">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
            {dualAuthReady ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSecuritySettings();
                }}
                className="text-[11px] font-semibold text-[#4776AD] dark:text-[#75ACE8] hover:underline"
              >
                Forgot / Change Passwords?
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
              >
                Cancel
              </button>
              {dualAuthReady && (
                <button
                  type="submit"
                  disabled={verifying}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] disabled:opacity-50 rounded-[10px] transition-colors"
                >
                  <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                  {verifying ? 'Verifying...' : 'Unlock for Session'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
