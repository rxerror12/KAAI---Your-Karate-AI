import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Cloud,
  CloudUpload,
  Download,
  LogOut,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { TournamentState } from '../types';
import {
  createDriveBackup,
  deleteDriveBackup,
  downloadDriveBackup,
  getCachedDriveToken,
  initGoogleDriveAuth,
  listDriveBackups,
  overwriteDriveBackup,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  type DriveBackupFile,
} from '../utils/googleDrive';
import { ConfirmModal } from './ConfirmModal';

interface GoogleDriveBackupPanelProps {
  state: TournamentState;
  onRestoreBackup: (backup: TournamentState) => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

function formatBytes(sizeStr?: string): string {
  const bytes = Number(sizeStr);
  if (!bytes || Number.isNaN(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatModifiedTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function GoogleDriveBackupPanel({
  state,
  onRestoreBackup,
  onNotify,
}: GoogleDriveBackupPanelProps) {
  const [user, setUser] = useState<User | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(() =>
    getCachedDriveToken(),
  );
  const [backups, setBackups] = useState<DriveBackupFile[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [customBackupName, setCustomBackupName] = useState('');

  const [confirmOverwrite, setConfirmOverwrite] =
    useState<DriveBackupFile | null>(null);
  const [confirmRestore, setConfirmRestore] =
    useState<DriveBackupFile | null>(null);
  const [confirmDelete, setConfirmDelete] =
    useState<DriveBackupFile | null>(null);

  const refreshBackups = useCallback(
    async (token: string) => {
      setLoadingList(true);
      try {
        const files = await listDriveBackups(token);
        setBackups(files);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Unable to list Google Drive backups.';
        if (msg.includes('401')) {
          setAccessToken(null);
          onNotify('Google Drive session expired. Please sign in again.', 'info');
        } else {
          onNotify(msg, 'error');
        }
      } finally {
        setLoadingList(false);
      }
    },
    [onNotify],
  );

  const isLocalFile =
    typeof window !== 'undefined' && window.location.protocol === 'file:';

  useEffect(() => {
    if (isLocalFile) return;
    const unsubscribe = initGoogleDriveAuth(
      (authUser, token) => {
        setUser(authUser);
        setAccessToken(token);
        void refreshBackups(token);
      },
      () => {
        setUser(null);
        setAccessToken(null);
        setBackups([]);
      },
    );
    return unsubscribe;
  }, [isLocalFile, refreshBackups]);

  async function handleSignIn() {
    setBusyAction('signin');
    try {
      const { user: signedInUser, accessToken: token } =
        await signInWithGoogleDrive();
      setUser(signedInUser);
      setAccessToken(token);
      onNotify('Connected to Google Drive.', 'success');
      await refreshBackups(token);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.',
        'error',
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSignOut() {
    setBusyAction('signout');
    try {
      await signOutGoogleDrive();
      setUser(null);
      setAccessToken(null);
      setBackups([]);
      onNotify('Signed out of Google Drive.', 'info');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateBackup() {
    if (!accessToken) return;
    setBusyAction('create');
    try {
      await createDriveBackup(accessToken, state, customBackupName);
      setCustomBackupName('');
      onNotify('Tournament backup saved to Google Drive.', 'success');
      await refreshBackups(accessToken);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to upload backup to Drive.',
        'error',
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmOverwrite() {
    if (!accessToken || !confirmOverwrite) return;
    const target = confirmOverwrite;
    setConfirmOverwrite(null);
    setBusyAction(`overwrite:${target.id}`);
    try {
      await overwriteDriveBackup(accessToken, target.id, target.name, state);
      onNotify(`Updated "${target.name}" on Google Drive.`, 'success');
      await refreshBackups(accessToken);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to overwrite Drive backup.',
        'error',
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmRestore() {
    if (!accessToken || !confirmRestore) return;
    const target = confirmRestore;
    setConfirmRestore(null);
    setBusyAction(`restore:${target.id}`);
    try {
      const downloaded = await downloadDriveBackup(accessToken, target.id);
      await onRestoreBackup(downloaded);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to restore from Drive.',
        'error',
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleConfirmDelete() {
    if (!accessToken || !confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    setBusyAction(`delete:${target.id}`);
    try {
      await deleteDriveBackup(accessToken, target.id);
      onNotify(`Deleted "${target.name}" from Google Drive.`, 'info');
      await refreshBackups(accessToken);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to delete Drive backup.',
        'error',
      );
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <section className="rounded-xl bg-[#111827] border border-slate-800 p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div className="flex items-start gap-3">
          <Cloud className="w-5 h-5 text-blue-400 mt-0.5 shrink-0" aria-hidden="true" />
          <div>
            <h2 className="text-base font-bold text-white">
              Google Drive Cloud Backup
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Save and restore divisions, athlete rosters, brackets, bouts, and match scores to your Google Drive.
            </p>
          </div>
        </div>

        {isLocalFile ? (
          <div className="text-xs text-slate-400">
            Requires opening the hosted web app (<span className="font-mono-tabular text-slate-300">https://</span>). Use <span className="text-slate-200 font-semibold">Export Backup (.json)</span> when running from a local HTML file.
          </div>
        ) : accessToken && user ? (
          <div className="flex items-center gap-3 flex-wrap">
            <div className="text-right">
              <div className="text-xs font-semibold text-slate-200">
                {user.displayName || 'Google Account'}
              </div>
              <div className="text-[11px] text-slate-400">{user.email}</div>
            </div>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              Sign out
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={busyAction === 'signin'}
            onClick={() => void handleSignIn()}
            className="inline-flex items-center gap-2.5 px-4 py-2 text-xs font-semibold text-slate-900 bg-white hover:bg-slate-100 disabled:opacity-60 rounded-lg border border-slate-300 shadow-sm transition-colors whitespace-nowrap shrink-0"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="w-4 h-4 shrink-0"
            >
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            {busyAction === 'signin' ? 'Signing in...' : 'Sign in with Google'}
          </button>
        )}
      </div>

      {accessToken && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[240px]">
              <input
                type="text"
                value={customBackupName}
                onChange={(e) => setCustomBackupName(e.target.value)}
                placeholder="Optional backup name (e.g. kaai-tournament-finals)"
                className="flex-1 px-3 py-2 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
              />
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleCreateBackup()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
                {busyAction === 'create' ? 'Saving...' : 'Save New Backup'}
              </button>
            </div>

            <button
              type="button"
              disabled={loadingList || busyAction !== null}
              onClick={() => void refreshBackups(accessToken)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh List
            </button>
          </div>

          {loadingList && backups.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              Loading backups from Google Drive...
            </div>
          ) : backups.length > 0 ? (
            <div className="divide-y divide-slate-800/80 border-t border-slate-800">
              {backups.map((file) => {
                const fileSize = formatBytes(file.size);
                return (
                  <div
                    key={file.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-200 truncate">
                        {file.name}
                      </div>
                      <div className="text-xs text-slate-400 font-mono-tabular mt-0.5">
                        {formatModifiedTime(file.modifiedTime)}
                        {fileSize ? ` · ${fileSize}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => setConfirmRestore(file)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-300 bg-emerald-950/50 hover:bg-emerald-900/60 border border-emerald-800/70 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        Restore
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => setConfirmOverwrite(file)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <CloudUpload className="w-3.5 h-3.5" aria-hidden="true" />
                        Overwrite
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => setConfirmDelete(file)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-300 bg-red-950/50 hover:bg-red-900/60 border border-red-900/70 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-slate-400 border-t border-slate-800">
              No tournament backups found in Google Drive yet. Click Save New Backup above to create your first cloud snapshot.
            </div>
          )}
        </>
      )}

      <ConfirmModal
        open={confirmRestore !== null}
        title="Restore From Google Drive"
        message={`Replace all current divisions, athletes, brackets, and bout scores on this device with "${confirmRestore?.name ?? ''}"?`}
        confirmLabel="Restore Backup"
        danger
        onCancel={() => setConfirmRestore(null)}
        onConfirm={() => void handleConfirmRestore()}
      />

      <ConfirmModal
        open={confirmOverwrite !== null}
        title="Overwrite Google Drive Backup"
        message={`Overwrite "${confirmOverwrite?.name ?? ''}" in Google Drive with your current tournament state?`}
        confirmLabel="Overwrite File"
        onCancel={() => setConfirmOverwrite(null)}
        onConfirm={() => void handleConfirmOverwrite()}
      />

      <ConfirmModal
        open={confirmDelete !== null}
        title="Delete Google Drive Backup"
        message={`Permanently delete "${confirmDelete?.name ?? ''}" from Google Drive? This action cannot be undone.`}
        confirmLabel="Delete File"
        danger
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </section>
  );
}
