import { useEffect, useState } from 'react';
import {
  deleteUser,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import {
  Cloud,
  CloudDownload,
  CloudUpload,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { TournamentState } from '../types';
import { loadAppSettings, saveAppSettings } from '../utils/appSettings';
import {
  auth,
  firebaseProjectId,
  formatFallbackIdentifier,
  getActiveCloudTournamentId,
  setActiveCloudTournamentId,
  testConnection,
  toAuthEmail,
} from '../lib/firebase';
import {
  deleteAllUserCloudData,
  deleteTournamentFromCloud,
  getUserDisplayIdentifier,
  kataModeToScoringType,
  listCloudTournaments,
  loadTournamentFromCloud,
  saveTournamentToCloud,
  saveUserDisplayIdentifier,
  scoringTypeToKataMode,
  type CloudTournamentSummary,
} from '../lib/firestoreSync';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';

interface FirebaseCloudPanelProps {
  state: TournamentState;
  onRestoreBackup: (backup: TournamentState) => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

function formatAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is not enabled yet. Enable it in Firebase Console → Authentication → Sign-in method.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
    return 'Invalid email/phone number or password.';
  }
  if (code === 'auth/user-not-found') {
    return 'No account found for this email or phone number.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account already exists with this email or phone number.';
  }
  if (code === 'auth/weak-password') {
    return 'Password should be at least 6 characters.';
  }
  if (code === 'auth/invalid-email') {
    return 'Enter a valid email address or phone number.';
  }
  return err instanceof Error ? err.message : 'Sign-in failed.';
}

export function FirebaseCloudPanel({
  state,
  onRestoreBackup,
  onNotify,
}: FirebaseCloudPanelProps) {
  const [user, setUser] = useState<User | null>(null);
  const [displayIdentifier, setDisplayIdentifier] = useState<string>('');
  const [authReady, setAuthReady] = useState(false);
  const [connOffline, setConnOffline] = useState(false);

  const [identifierInput, setIdentifierInput] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [loadingList, setLoadingList] = useState(false);
  const [snapshotName, setSnapshotName] = useState('Main Tournament');
  const [activeId, setActiveId] = useState<string>(() => getActiveCloudTournamentId());
  const [snapshots, setSnapshots] = useState<CloudTournamentSummary[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmAccountDelete, setConfirmAccountDelete] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);

  useEffect(() => {
    void testConnection().then((res) => setConnOffline(res.offline));
    return onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
  }, []);

  const wsUid = resolveWorkspaceUid(user?.uid);
  const isWorkspaceOwner = Boolean(user && wsUid && user.uid === wsUid);

  useEffect(() => {
    if (!authReady || !user) {
      setSnapshots([]);
      setDisplayIdentifier('');
      return;
    }
    void getUserDisplayIdentifier(user)
      .then((label) => setDisplayIdentifier(label))
      .catch(() => setDisplayIdentifier(formatFallbackIdentifier(user.email)));
    void refreshSnapshots(wsUid);
  }, [authReady, user?.uid, wsUid]);

  async function refreshSnapshots(uid: string) {
    setLoadingList(true);
    try {
      const list = await listCloudTournaments(uid);
      setSnapshots(list);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not load cloud tournaments.',
        'error',
      );
    } finally {
      setLoadingList(false);
    }
  }

  async function handleSignIn() {
    const rawIdentifier = identifierInput.trim();
    const normalizedEmail = toAuthEmail(rawIdentifier);
    if (!normalizedEmail) {
      onNotify('Enter a valid email address or phone number.', 'error');
      return;
    }
    if (password.length < 6) {
      onNotify('Password must be at least 6 characters.', 'error');
      return;
    }

    setBusy(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, normalizedEmail, password);
      const savedLabel = await saveUserDisplayIdentifier(cred.user, rawIdentifier);
      setDisplayIdentifier(savedLabel);
      setPassword('');
      setIdentifierInput('');
      onNotify(`Signed in as ${savedLabel}.`, 'success');
    } catch (err) {
      onNotify(formatAuthError(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSnapshot() {
    if (!user) return;
    setSyncing(true);
    try {
      const slug =
        snapshotName
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'default';
      const settings = loadAppSettings();
      await saveTournamentToCloud(
        user,
        slug,
        snapshotName.trim() || 'Main Tournament',
        state,
        {
          kataScoringType: kataModeToScoringType(settings.defaultKataMode),
          repechageEnabled: settings.repechageEnabled,
        },
      );
      setActiveCloudTournamentId(slug);
      setActiveId(slug);
      await refreshSnapshots(wsUid);
      onNotify(`Saved "${snapshotName.trim() || 'Main Tournament'}" to cloud.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to save tournament to cloud.',
        'error',
      );
    } finally {
      setSyncing(false);
    }
  }

  async function handleLoadSnapshot(item: CloudTournamentSummary) {
    if (!user) return;
    setSyncing(true);
    try {
      const loaded = await loadTournamentFromCloud(wsUid, item.id);
      const currentSettings = loadAppSettings();
      saveAppSettings({
        ...currentSettings,
        defaultKataMode: scoringTypeToKataMode(loaded.kataScoringType),
        repechageEnabled: loaded.repechageEnabled,
      });
      await onRestoreBackup(loaded.state);
      setActiveCloudTournamentId(item.id);
      setActiveId(item.id);
      setSnapshotName(item.name);
      onNotify(`Loaded "${item.name}" from your cloud workspace.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to load tournament from cloud.',
        'error',
      );
    } finally {
      setSyncing(false);
    }
  }

  async function handleDeleteSnapshot(item: CloudTournamentSummary) {
    if (!user) return;
    setSyncing(true);
    try {
      await deleteTournamentFromCloud(wsUid, item.id);
      setConfirmDeleteId(null);
      await refreshSnapshots(wsUid);
      onNotify(`Deleted "${item.name}".`, 'info');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to delete cloud tournament.',
        'error',
      );
    } finally {
      setSyncing(false);
    }
  }

  async function handleDeleteAccountAndData() {
    if (!user || !isWorkspaceOwner) return;
    setDeletingAccount(true);
    try {
      await deleteAllUserCloudData(wsUid);
      await deleteUser(user);
      setSnapshots([]);
      setDisplayIdentifier('');
      setConfirmAccountDelete(false);
      onNotify('Your account and all cloud tournament data have been deleted.', 'info');
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/requires-recent-login') {
        onNotify(
          'For security, please sign out, sign back in, and then try deleting your account again.',
          'error',
        );
      } else {
        onNotify(
          err instanceof Error ? err.message : 'Failed to delete account and data.',
          'error',
        );
      }
    } finally {
      setDeletingAccount(false);
    }
  }

  async function handleSignOut() {
    await signOut(auth);
    setSnapshots([]);
    setDisplayIdentifier('');
    setConfirmAccountDelete(false);
    onNotify('Signed out of cloud workspace.', 'info');
  }

  return (
    <section className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] divide-y divide-[#EEE9E0] dark:divide-[#1F232B] shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
      <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#F5F0E5] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] flex items-center justify-center shrink-0">
            <Cloud className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37]" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
              Cloud Workspace &amp; Sync (Email or Phone Number)
            </h2>
            <p className="text-xs text-[#716D65] dark:text-[#A8A298]">
              Project: <span className="font-mono-tabular">{firebaseProjectId}</span>
              {connOffline ? ' · Offline cache active' : ' · Auto-sync enabled across devices'}
            </p>
          </div>
        </div>

        {user && (
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] text-xs font-semibold bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] hover:border-[#D4AF37]"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        )}
      </div>

      <div className="p-6 text-xs space-y-4">
        {!authReady ? (
          <div className="text-[#716D65] dark:text-[#A8A298]">Checking cloud workspace session...</div>
        ) : !user ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSignIn();
            }}
            className="space-y-3 max-w-md"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="firebase-identifier"
                className="block font-semibold text-[#27251F] dark:text-[#F3F4F6]"
              >
                Email or Phone Number
              </label>
              <input
                id="firebase-identifier"
                type="text"
                autoComplete="username"
                value={identifierInput}
                onChange={(e) => setIdentifierInput(e.target.value)}
                placeholder="you@example.com or 9876543210"
                required
                className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F3F4F6] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="firebase-password"
                className="block font-semibold text-[#27251F] dark:text-[#F3F4F6]"
              >
                Password
              </label>
              <input
                id="firebase-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                required
                minLength={6}
                className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F3F4F6] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-[10px] font-bold bg-[#D4AF37] hover:bg-[#C09C2B] text-[#0C0D10] disabled:opacity-50 transition-colors"
              >
                {busy ? 'Please wait...' : 'Sign In'}
              </button>
              <span className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
                New accounts are provisioned by KAAI Owner or your Organizer.
              </span>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3.5">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#D4AF37] shrink-0" />
                <div>
                  <div className="font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                    {displayIdentifier || formatFallbackIdentifier(user.email)}
                  </div>
                  <div className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
                    {isWorkspaceOwner
                      ? 'Private cloud workspace active · Syncs automatically across devices'
                      : 'Connected to Organizer cloud workspace · Live synced across team devices'}
                  </div>
                </div>
              </div>
              <span className="text-[11px] font-mono-tabular text-[#D4AF37]">
                Active: {activeId}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={snapshotName}
                onChange={(e) => setSnapshotName(e.target.value)}
                placeholder="Tournament name"
                maxLength={120}
                className="flex-1 min-w-[200px] px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F3F4F6] focus:outline-none focus:border-[#D4AF37]"
              />
              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleSaveSnapshot()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] font-bold bg-[#D4AF37] hover:bg-[#C09C2B] text-[#0C0D10] disabled:opacity-50 transition-colors"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                {syncing ? 'Syncing...' : 'Save to Cloud'}
              </button>
              <button
                type="button"
                disabled={loadingList}
                onClick={() => void refreshSnapshots(wsUid)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] font-semibold bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] hover:border-[#D4AF37]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] divide-y divide-[#EEE9E0] dark:divide-[#1C1F26]">
              {snapshots.length === 0 ? (
                <div className="p-4 text-[#716D65] dark:text-[#9CA3AF]">
                  No cloud tournaments saved yet. Click Save to Cloud to back up this workspace.
                </div>
              ) : (
                snapshots.map((item) => (
                  <div
                    key={item.id}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-semibold text-[#27251F] dark:text-[#F3F4F6] flex items-center gap-2">
                        <span>{item.name}</span>
                        {item.id === activeId && (
                          <span className="text-[10px] font-bold text-[#D4AF37]">Active</span>
                        )}
                        {item.isFrozen && (
                          <span className="text-[10px] font-semibold text-[#9CA3AF]">Frozen</span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#716D65] dark:text-[#9CA3AF] font-mono-tabular">
                        {item.athleteCount} athletes · {item.divisionCount} divisions ·{' '}
                        {item.bracketCount} brackets
                        {item.updatedAtIso
                          ? ` · Updated ${new Date(item.updatedAtIso).toLocaleString()}`
                          : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={syncing}
                        onClick={() => void handleLoadSnapshot(item)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] font-semibold bg-[#F5F0E5] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6] hover:border-[#D4AF37]"
                      >
                        <CloudDownload className="w-3.5 h-3.5" />
                        Load
                      </button>
                      {confirmDeleteId === item.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={syncing}
                            onClick={() => void handleDeleteSnapshot(item)}
                            className="px-2.5 py-1.5 rounded-[8px] font-bold bg-[#C83E35] hover:bg-[#B2332B] text-white disabled:opacity-50"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            disabled={syncing}
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-1.5 rounded-[8px] font-semibold border border-[#D8D0C2] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={syncing}
                          onClick={() => setConfirmDeleteId(item.id)}
                          aria-label={`Delete ${item.name}`}
                          className="p-1.5 rounded-[8px] border border-[#D8D0C2] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF] hover:text-[#C83E35] hover:border-[#C83E35]/50 disabled:opacity-40"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {isWorkspaceOwner && (
              <div className="rounded-xl bg-[#C83E35]/5 border border-[#C83E35]/25 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-[#C83E35] dark:text-[#F26B61]">
                    Delete Account &amp; Cloud Data
                  </div>
                  <div className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
                    Permanently deletes your organizer account and all saved cloud tournaments, divisions, athletes, brackets, and judge scores.
                  </div>
                </div>
                {confirmAccountDelete ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={deletingAccount}
                      onClick={() => void handleDeleteAccountAndData()}
                      className="px-3 py-1.5 rounded-[8px] font-bold bg-[#C83E35] hover:bg-[#B2332B] text-white disabled:opacity-50"
                    >
                      {deletingAccount ? 'Deleting...' : 'Permanently Delete'}
                    </button>
                    <button
                      type="button"
                      disabled={deletingAccount}
                      onClick={() => setConfirmAccountDelete(false)}
                      className="px-3 py-1.5 rounded-[8px] font-semibold border border-[#D8D0C2] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF]"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={syncing || deletingAccount}
                    onClick={() => setConfirmAccountDelete(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] font-semibold border border-[#C83E35]/40 text-[#C83E35] dark:text-[#F26B61] hover:bg-[#C83E35]/10 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Account
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
