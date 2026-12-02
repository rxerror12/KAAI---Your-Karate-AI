import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type Auth,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { TournamentState } from '../types';

export const SCOPES = ['https://www.googleapis.com/auth/drive.file'];

let cachedAuth: Auth | null = null;
let cachedProvider: GoogleAuthProvider | null = null;

function getDriveAuth(): { auth: Auth; provider: GoogleAuthProvider } {
  if (!cachedAuth || !cachedProvider) {
    const app = initializeApp(firebaseConfig);
    cachedAuth = getAuth(app);
    cachedProvider = new GoogleAuthProvider();
    for (const scope of SCOPES) {
      cachedProvider.addScope(scope);
    }
  }
  return { auth: cachedAuth, provider: cachedProvider };
}

let isSigningIn = false;
// Strictly in-memory token cache (never stored in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

export interface DriveBackupFile {
  id: string;
  name: string;
  modifiedTime: string;
  size?: string;
}

export function initGoogleDriveAuth(
  onAuthReady: (user: User, token: string) => void,
  onSignedOut: () => void,
): () => void {
  const { auth } = getDriveAuth();
  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      onAuthReady(user, cachedAccessToken);
    } else if (!isSigningIn) {
      if (!user) cachedAccessToken = null;
      onSignedOut();
    }
  });
}

export async function signInWithGoogleDrive(): Promise<{
  user: User;
  accessToken: string;
}> {
  try {
    isSigningIn = true;
    const { auth, provider } = getDriveAuth();
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive access token.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  if (cachedAuth) {
    await cachedAuth.signOut();
  }
}

export function getCachedDriveToken(): string | null {
  return cachedAccessToken;
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  content: string,
  boundary: string,
): string {
  return (
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`
  );
}

export async function listDriveBackups(accessToken: string): Promise<DriveBackupFile[]> {
  const query = encodeURIComponent(
    "mimeType = 'application/json' and trashed = false and name contains 'kaai-tournament'",
  );
  const fields = encodeURIComponent('files(id,name,modifiedTime,size)');
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&orderBy=modifiedTime desc&pageSize=20`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Drive list failed (${res.status}): ${errText}`);
  }
  const data = (await res.json()) as { files?: DriveBackupFile[] };
  return data.files ?? [];
}

export async function createDriveBackup(
  accessToken: string,
  state: TournamentState,
  customName?: string,
): Promise<DriveBackupFile> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 16);
  const fileName = customName?.trim() || `kaai-tournament-backup-${stamp}.json`;
  const boundary = 'kaai_drive_boundary_' + Date.now();
  const body = buildMultipartBody(
    {
      name: fileName.endsWith('.json') ? fileName : `${fileName}.json`,
      mimeType: 'application/json',
      description: 'KAAI Karate Tournament Manager backup (divisions, athletes, brackets, bouts)',
    },
    JSON.stringify(state, null, 2),
    boundary,
  );

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Drive upload failed (${res.status}): ${errText}`);
  }

  return (await res.json()) as DriveBackupFile;
}

export async function overwriteDriveBackup(
  accessToken: string,
  fileId: string,
  fileName: string,
  state: TournamentState,
): Promise<DriveBackupFile> {
  const boundary = 'kaai_drive_update_' + Date.now();
  const body = buildMultipartBody(
    { name: fileName, mimeType: 'application/json' },
    JSON.stringify(state, null, 2),
    boundary,
  );

  const res = await fetch(
    `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
      fileId,
    )}?uploadType=multipart&fields=id,name,modifiedTime,size`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    },
  );

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Drive update failed (${res.status}): ${errText}`);
  }

  return (await res.json()) as DriveBackupFile;
}

export async function downloadDriveBackup(
  accessToken: string,
  fileId: string,
): Promise<TournamentState> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Drive download failed (${res.status}): ${errText}`);
  }
  const parsed = (await res.json()) as Partial<TournamentState>;
  if (
    !Array.isArray(parsed.kataDivisions) ||
    !Array.isArray(parsed.kumiteDivisions) ||
    !Array.isArray(parsed.athletes) ||
    !Array.isArray(parsed.brackets)
  ) {
    throw new Error('Selected Drive file is not a valid KAAI tournament backup.');
  }
  return {
    kataDivisions: parsed.kataDivisions,
    kumiteDivisions: parsed.kumiteDivisions,
    athletes: parsed.athletes,
    brackets: parsed.brackets,
  };
}

export async function deleteDriveBackup(
  accessToken: string,
  fileId: string,
): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Drive delete failed (${res.status}): ${errText}`);
  }
}
