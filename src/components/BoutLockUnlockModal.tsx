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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bout-lock-unlock-title"
        className="w-full max-w-md rounded-xl bg-[#0F1624] border border-slate-800 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4 text-amber-400" aria-hidden="true" />
            </div>
            <div>
              <h2 id="bout-lock-unlock-title" className="text-base font-bold text-white">
                {title}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>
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

        <form onSubmit={handleUnlock} className="space-y-4 mt-4">
          {!dualAuthReady ? (
            <div className="rounded-lg bg-amber-950/40 border border-amber-700/60 p-4 space-y-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-200">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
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
                className="w-full py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-500 rounded-lg transition-colors"
              >
                Open Bout Lock Password Setup
              </button>
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Tatami Manager Password
                </label>
                <input
                  type="password"
                  required
                  autoFocus
                  value={tmPassword}
                  onChange={(e) => setTmPassword(e.target.value)}
                  placeholder="Enter Tatami Manager password"
                  className="w-full px-3 py-2 text-xs bg-[#090d16] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Official Password
                </label>
                <input
                  type="password"
                  required
                  value={offPassword}
                  onChange={(e) => setOffPassword(e.target.value)}
                  placeholder="Enter Official password"
                  className="w-full px-3 py-2 text-xs bg-[#090d16] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-amber-400"
                />
              </div>
            </>
          )}

          {error && (
            <div className="text-xs text-red-300 bg-red-950/60 border border-red-800 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            {dualAuthReady ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSecuritySettings();
                }}
                className="text-[11px] font-semibold text-blue-400 hover:text-blue-300"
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
                className="px-3.5 py-2 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
              >
                Cancel
              </button>
              {dualAuthReady && (
                <button
                  type="submit"
                  disabled={verifying}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-50 rounded-lg transition-colors"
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
