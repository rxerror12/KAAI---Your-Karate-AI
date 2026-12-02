import { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Copy, KeyRound, LifeBuoy, ShieldCheck, X } from 'lucide-react';
import type { SecurityStatus } from '../types';

interface SecuritySettingsModalProps {
  open: boolean;
  status: SecurityStatus;
  onClose: () => void;
  onSavePasswords: (payload: {
    currentTatamiManagerPassword?: string;
    currentOfficialPassword?: string;
    newTatamiManagerPassword: string;
    newOfficialPassword: string;
    recoveryQuestion?: string;
    recoveryAnswer?: string;
  }) => Promise<SecurityStatus & { recoveryCode?: string }>;
  onRecoverTatamiManagerPassword: (payload: {
    verificationMethod: 'code' | 'official';
    recoveryCode?: string;
    officialPassword?: string;
    recoveryAnswer?: string;
    newTatamiManagerPassword: string;
  }) => Promise<SecurityStatus & { recoveryCode?: string }>;
}

export function SecuritySettingsModal({
  open,
  status,
  onClose,
  onSavePasswords,
  onRecoverTatamiManagerPassword,
}: SecuritySettingsModalProps) {
  const [activeTab, setActiveTab] = useState<'passwords' | 'recover'>('passwords');

  // Password setup / update state
  const [currentTm, setCurrentTm] = useState('');
  const [currentOff, setCurrentOff] = useState('');
  const [newTm, setNewTm] = useState('');
  const [newOff, setNewOff] = useState('');
  const [recoveryQuestion, setRecoveryQuestion] = useState('');
  const [recoveryAnswer, setRecoveryAnswer] = useState('');

  // Forgot Tatami Manager recovery state
  const [verificationMethod, setVerificationMethod] = useState<'code' | 'official'>('code');
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [officialPasswordForRecovery, setOfficialPasswordForRecovery] = useState('');
  const [recoveryAnswerInput, setRecoveryAnswerInput] = useState('');
  const [recoveredNewTm, setRecoveredNewTm] = useState('');

  // Shared UI state
  const [generatedRecoveryCode, setGeneratedRecoveryCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const alreadyConfigured = status.tatamiManagerConfigured && status.officialConfigured;
  const wasOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;

    setActiveTab('passwords');
    setCurrentTm('');
    setCurrentOff('');
    setNewTm('');
    setNewOff('');
    setRecoveryQuestion(status.recoveryQuestion ?? '');
    setRecoveryAnswer('');
    setVerificationMethod(status.recoveryCodeConfigured ? 'code' : 'official');
    setRecoveryCodeInput('');
    setOfficialPasswordForRecovery('');
    setRecoveryAnswerInput('');
    setRecoveredNewTm('');
    setGeneratedRecoveryCode(null);
    setCopiedCode(false);
    setError(null);
  }, [open, status.recoveryQuestion, status.recoveryCodeConfigured]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  async function handleCopyRecoveryCode() {
    if (!generatedRecoveryCode) return;
    try {
      await navigator.clipboard.writeText(generatedRecoveryCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Clipboard might be restricted; user can still select text manually
    }
  }

  async function handleSubmitPasswords(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const tmTrim = newTm.trim();
    const offTrim = newOff.trim();
    if (tmTrim.length < 4 || offTrim.length < 4) {
      setError('Both passwords must be at least 4 characters long.');
      return;
    }
    if (tmTrim === offTrim) {
      setError('Tatami Manager and Official passwords must be distinct to prevent single-person edits.');
      return;
    }

    const qTrim = recoveryQuestion.trim();
    const aTrim = recoveryAnswer.trim();
    const questionChanged = qTrim !== (status.recoveryQuestion ?? '');
    if (
      (!qTrim && aTrim) ||
      (qTrim && !aTrim && (!status.recoveryQuestion || questionChanged))
    ) {
      setError(
        questionChanged && status.recoveryQuestion
          ? 'Enter a verification answer for your new recovery security question.'
          : 'Enter both a recovery security question and answer, or leave both blank.',
      );
      return;
    }

    setSaving(true);
    try {
      const res = await onSavePasswords({
        currentTatamiManagerPassword: alreadyConfigured ? currentTm : undefined,
        currentOfficialPassword: alreadyConfigured ? currentOff : undefined,
        newTatamiManagerPassword: tmTrim,
        newOfficialPassword: offTrim,
        recoveryQuestion: qTrim && aTrim ? qTrim : undefined,
        recoveryAnswer: qTrim && aTrim ? aTrim : undefined,
      });
      if (res.recoveryCode) {
        setGeneratedRecoveryCode(res.recoveryCode);
      } else {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save passwords.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRecoverSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const tmTrim = recoveredNewTm.trim();
    if (tmTrim.length < 4) {
      setError('New Tatami Manager password must be at least 4 characters long.');
      return;
    }
    if (verificationMethod === 'code' && !recoveryCodeInput.trim()) {
      setError('Enter your one-time Tatami Manager recovery code.');
      return;
    }
    if (verificationMethod === 'official') {
      if (!officialPasswordForRecovery.trim()) {
        setError('Enter the Official password to co-sign this recovery.');
        return;
      }
      if (status.recoveryQuestion && !recoveryAnswerInput.trim()) {
        setError('Answer the recovery security question to verify your identity.');
        return;
      }
    }

    setSaving(true);
    try {
      const res = await onRecoverTatamiManagerPassword({
        verificationMethod,
        recoveryCode: verificationMethod === 'code' ? recoveryCodeInput.trim() : undefined,
        officialPassword:
          verificationMethod === 'official' ? officialPasswordForRecovery : undefined,
        recoveryAnswer: verificationMethod === 'official' ? recoveryAnswerInput.trim() : undefined,
        newTatamiManagerPassword: tmTrim,
      });
      if (res.recoveryCode) {
        setGeneratedRecoveryCode(res.recoveryCode);
      } else {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset Tatami Manager password.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="security-settings-title"
        className="w-full max-w-lg rounded-xl bg-[#111827] border border-slate-800 p-6 shadow-2xl max-h-[92vh] overflow-y-auto scrollbar-thin"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-800">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-400 mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <h2 id="security-settings-title" className="text-lg font-bold text-white">
                Anti-Match-Fixing Security Settings
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Require both Tatami Manager and Official passwords for manual bout or podium edits.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close security settings"
            className="p-1 text-slate-400 hover:text-white rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 rounded-lg bg-slate-900/70 border border-slate-800 px-3.5 py-2.5 flex items-center justify-between text-xs">
          <span className="text-slate-300 font-medium">Dual-Authorization Status</span>
          <span
            className={`inline-flex items-center gap-1.5 font-semibold ${
              alreadyConfigured ? 'text-emerald-400' : 'text-amber-400'
            }`}
          >
            {alreadyConfigured ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                Both Passwords Active
              </>
            ) : (
              <>
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                Not Configured Yet
              </>
            )}
          </span>
        </div>

        {generatedRecoveryCode ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl bg-emerald-950/35 border border-emerald-700/70 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                {activeTab === 'recover'
                  ? 'Tatami Manager Password Reset · Save New Recovery Code'
                  : 'Passwords Saved · Save Your One-Time Recovery Code'}
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Keep this Tatami Manager recovery code offline or printed with the head table. For security, it is stored only as a cryptographic hash and will not be shown again.
              </p>
              <div className="flex items-center justify-between gap-3 rounded-lg bg-slate-950 border border-slate-700 px-3.5 py-2.5">
                <code className="text-sm font-mono-tabular font-bold tracking-wider text-amber-300 select-all">
                  {generatedRecoveryCode}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyRecoveryCode()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 rounded border border-slate-700 transition-colors shrink-0"
                >
                  {copiedCode ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      Copy Code
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg transition-colors"
              >
                I Saved This Code · Done
              </button>
            </div>
          </div>
        ) : (
          <>
            {alreadyConfigured && (
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg mt-4">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('passwords');
                    setError(null);
                  }}
                  className={`py-1.5 px-3 text-xs font-semibold rounded-md transition-colors ${
                    activeTab === 'passwords'
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Update Passwords
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('recover');
                    setError(null);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold rounded-md transition-colors ${
                    activeTab === 'recover'
                      ? 'bg-amber-600 text-white'
                      : 'text-amber-300/80 hover:text-amber-200'
                  }`}
                >
                  <LifeBuoy className="w-3.5 h-3.5" aria-hidden="true" />
                  Forgot Tatami Manager?
                </button>
              </div>
            )}

            {activeTab === 'passwords' ? (
              <form onSubmit={handleSubmitPasswords} className="space-y-4 mt-5">
                {alreadyConfigured && (
                  <div className="grid sm:grid-cols-2 gap-4 pb-4 border-b border-slate-800">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Current Tatami Manager Password
                      </label>
                      <input
                        type="password"
                        required
                        value={currentTm}
                        onChange={(e) => setCurrentTm(e.target.value)}
                        placeholder="Enter current password"
                        className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Current Official Password
                      </label>
                      <input
                        type="password"
                        required
                        value={currentOff}
                        onChange={(e) => setCurrentOff(e.target.value)}
                        placeholder="Enter current password"
                        className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      {alreadyConfigured ? 'New Tatami Manager Password' : 'Tatami Manager Password'}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={4}
                      value={newTm}
                      onChange={(e) => setNewTm(e.target.value)}
                      placeholder="Min 4 characters"
                      className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      {alreadyConfigured ? 'New Official Password' : 'Official Password'}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={4}
                      value={newOff}
                      onChange={(e) => setNewOff(e.target.value)}
                      placeholder="Must differ from Manager"
                      className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="rounded-lg bg-slate-900/60 border border-slate-800 p-3.5 space-y-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      Tatami Manager Recovery Verification (Recommended)
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Set a security question so you can verify identity alongside Official Co-Sign if the Manager password is forgotten. A one-time backup recovery code is also generated automatically.
                    </p>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-300 mb-1">
                        Security Question
                      </label>
                      <input
                        type="text"
                        value={recoveryQuestion}
                        onChange={(e) => setRecoveryQuestion(e.target.value)}
                        placeholder="e.g. Home dojo city?"
                        className="w-full px-3 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-300 mb-1">
                        Verification Answer
                      </label>
                      <input
                        type="text"
                        value={recoveryAnswer}
                        onChange={(e) => setRecoveryAnswer(e.target.value)}
                        placeholder={
                          status.recoveryQuestion ? 'Leave blank to keep existing' : 'Answer'
                        }
                        className="w-full px-3 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                </div>

                {error && (
                  <div className="text-xs text-red-300 bg-red-950/60 border border-red-800 rounded-lg px-3 py-2">
                    {error}
                  </div>
                )}

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 text-sm font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-colors"
                  >
                    {saving ? 'Saving...' : alreadyConfigured ? 'Update Passwords' : 'Enable Dual Lock'}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleRecoverSubmit} className="space-y-4 mt-5">
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-200">
                    Choose Identity Verification Method
                  </label>
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setVerificationMethod('code');
                        setError(null);
                      }}
                      className={`text-left p-3 rounded-lg border transition-colors ${
                        verificationMethod === 'code'
                          ? 'bg-blue-950/50 border-blue-500 text-white'
                          : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <div className="text-xs font-bold">One-Time Recovery Code</div>
                      <div className="text-[11px] opacity-80 mt-0.5">
                        Use your saved TM-XXXX backup code
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setVerificationMethod('official');
                        setError(null);
                      }}
                      className={`text-left p-3 rounded-lg border transition-colors ${
                        verificationMethod === 'official'
                          ? 'bg-blue-950/50 border-blue-500 text-white'
                          : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <div className="text-xs font-bold">Official Co-Sign + Question</div>
                      <div className="text-[11px] opacity-80 mt-0.5">
                        Official approves + security answer
                      </div>
                    </button>
                  </div>
                </div>

                {verificationMethod === 'code' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      One-Time Recovery Code
                    </label>
                    <input
                      type="text"
                      required
                      value={recoveryCodeInput}
                      onChange={(e) => setRecoveryCodeInput(e.target.value)}
                      placeholder="TM-XXXX-XXXX-XXXX"
                      className="w-full px-3 py-2 text-sm font-mono-tabular uppercase bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Current Official Password (Co-Sign)
                      </label>
                      <input
                        type="password"
                        required
                        value={officialPasswordForRecovery}
                        onChange={(e) => setOfficialPasswordForRecovery(e.target.value)}
                        placeholder="Official verifies recovery"
                        className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    {status.recoveryQuestion ? (
                      <div>
                        <label className="block text-xs font-medium text-slate-300 mb-1.5">
                          Security Question: <span className="text-amber-300">{status.recoveryQuestion}</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={recoveryAnswerInput}
                          onChange={(e) => setRecoveryAnswerInput(e.target.value)}
                          placeholder="Enter verification answer"
                          className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400">
                        No security question was configured yet; Official Co-Sign will verify this reset.
                      </p>
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    New Tatami Manager Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={4}
                    value={recoveredNewTm}
                    onChange={(e) => setRecoveredNewTm(e.target.value)}
                    placeholder="Min 4 characters (must differ from Official)"
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>

                {error && (
                  <div className="text-xs text-red-300 bg-red-950/60 border border-red-800 rounded-lg px-3 py-2">
                    {error}
                  </div>
                )}

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 text-sm font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-500 disabled:opacity-50 rounded-lg transition-colors"
                  >
                    {saving ? 'Verifying...' : 'Verify & Reset Manager Password'}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
