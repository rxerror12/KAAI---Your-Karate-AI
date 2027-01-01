import { deleteApp, initializeApp, getApps } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  initializeAuth,
  inMemoryPersistence,
  sendEmailVerification,
  signOut,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);

export const auth = getAuth(app);

export const firebaseProjectId = firebaseConfig.projectId;
export const firestoreDatabaseId = firebaseConfig.firestoreDatabaseId;

/**
 * Creates a Firebase Auth email/password user using a temporary in-memory secondary app
 * so the currently signed-in operator session is never interrupted or overwritten.
 */
export async function createAuthUserWithoutSignOut(
  rawEmail: string,
  password: string,
  options?: { sendVerification?: boolean },
): Promise<{ uid: string; email: string; verificationSent: boolean }> {
  const email = rawEmail.trim().toLowerCase();
  const appName = `kaai-user-create-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const secondaryApp = initializeApp(firebaseConfig, appName);
  const secondaryAuth = initializeAuth(secondaryApp, { persistence: inMemoryPersistence });
  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    let verificationSent = false;
    if (options?.sendVerification) {
      try {
        await sendEmailVerification(cred.user);
        verificationSent = true;
      } catch {
        verificationSent = false;
      }
    }
    return {
      uid: cred.user.uid,
      email: cred.user.email ?? email,
      verificationSent,
    };
  } finally {
    await signOut(secondaryAuth).catch(() => undefined);
    await deleteApp(secondaryApp).catch(() => undefined);
  }
}

export const PHONE_EMAIL_DOMAIN = 'phone.kaai.local';
export const ACTIVE_CLOUD_TOURNAMENT_KEY = 'kaai_active_cloud_tournament_v1';

/**
 * Normalizes either an email address or a phone number into a Firebase Auth email string.
 * - Emails containing '@' are trimmed and lowercased.
 * - Phone numbers keep only digits; 10-digit numbers default to India country code (+91).
 */
export function toAuthEmail(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) {
    return trimmed.toLowerCase();
  }
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  const withCountry = digits.length === 10 ? `91${digits}` : digits;
  return `${withCountry}@${PHONE_EMAIL_DOMAIN}`;
}

export function isPhoneMappedEmail(email: string | null | undefined): boolean {
  return Boolean(email && email.toLowerCase().endsWith(`@${PHONE_EMAIL_DOMAIN}`));
}

export function formatFallbackIdentifier(email: string | null | undefined): string {
  if (!email) return 'Account';
  if (isPhoneMappedEmail(email)) {
    const digits = email.split('@')[0] ?? '';
    return digits.startsWith('91') && digits.length === 12
      ? `+91 ${digits.slice(2)}`
      : `+${digits}`;
  }
  return email;
}

export function isEmailIdentifier(input: string): boolean {
  return input.trim().includes('@');
}

/**
 * Formats a phone number into E.164 format (+countryCodeNumber).
 * 10-digit numbers default to India (+91).
 */
export function toE164Phone(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}

/**
 * Masks a phone number while keeping country code (if present) and the last 4 digits visible.
 * Example: "+919876543210" -> "+91 ••••••3210"
 */
export function maskPhoneNumber(input: string): string {
  const e164 = toE164Phone(input);
  const digits = e164.replace(/\D/g, '');
  if (digits.length <= 4) return e164 || input;
  const last4 = digits.slice(-4);
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${'•'.repeat(6)}${last4}`;
  }
  if (digits.length > 10) {
    const countryLen = digits.length - 10;
    const country = digits.slice(0, countryLen);
    return `+${country} ${'•'.repeat(6)}${last4}`;
  }
  return `+${'•'.repeat(digits.length - 4)}${last4}`;
}

export const PENDING_VERIFICATION_KEY = 'kaai_pending_verification_v1';

export interface PendingVerificationState {
  uid: string;
  method: 'email' | 'phone';
  destination: string;
  displayLabel: string;
}

export function readPendingVerification(): PendingVerificationState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_VERIFICATION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingVerificationState>;
    if (
      typeof parsed.uid === 'string' &&
      (parsed.method === 'email' || parsed.method === 'phone') &&
      typeof parsed.destination === 'string' &&
      typeof parsed.displayLabel === 'string'
    ) {
      return parsed as PendingVerificationState;
    }
    return null;
  } catch {
    return null;
  }
}

export function writePendingVerification(state: PendingVerificationState | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!state) {
      window.sessionStorage.removeItem(PENDING_VERIFICATION_KEY);
    } else {
      window.sessionStorage.setItem(PENDING_VERIFICATION_KEY, JSON.stringify(state));
    }
  } catch {
    // ignore storage errors
  }
}

export function getActiveCloudTournamentId(): string {
  if (typeof window === 'undefined') return 'default';
  try {
    const val = window.localStorage.getItem(ACTIVE_CLOUD_TOURNAMENT_KEY)?.trim();
    return val && /^[a-zA-Z0-9_\-]+$/.test(val) ? val : 'default';
  } catch {
    return 'default';
  }
}

export function setActiveCloudTournamentId(id: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = id.replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, 120) || 'default';
    window.localStorage.setItem(ACTIVE_CLOUD_TOURNAMENT_KEY, clean);
  } catch {
    // ignore storage errors
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errMsg = error instanceof Error ? error.message : String(error);
  const errCode = String((error as { code?: unknown })?.code ?? '').toLowerCase();
  const errStatus = Number((error as { status?: unknown })?.status ?? 0);
  const lower = errMsg.toLowerCase();
  const isRecoverableNetworkOrQuota =
    errCode === 'unavailable' ||
    errCode === 'resource-exhausted' ||
    errStatus >= 500 ||
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('offline') ||
    lower.includes('unavailable') ||
    lower.includes('quota') ||
    lower.includes('bandwidth') ||
    lower.includes('509');

  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  if (isRecoverableNetworkOrQuota) {
    console.warn('MySQL Cloud sync unavailable (using local backup):', errMsg, {
      operationType,
      path,
    });
  } else {
    console.error('Firestore Error: ', JSON.stringify(errInfo));
  }
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<{ ok: boolean; offline: boolean }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, offline: true };
  }
  return { ok: true, offline: false };
}
