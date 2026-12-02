import type { SecurityStatus } from '../types';

const STORAGE_KEY = 'kaai_dual_auth_v1';

interface StoredDualAuth {
  tatamiManagerSalt: string;
  tatamiManagerHash: string;
  officialSalt: string;
  officialHash: string;
  recoveryQuestion?: string | null;
  recoveryAnswerSalt?: string;
  recoveryAnswerHash?: string;
  recoveryCodeSalt?: string;
  recoveryCodeHash?: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomHex(byteLength: number): string {
  const arr = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(arr);
}

function randomSaltHex(): string {
  return randomHex(16);
}

function generateLocalRecoveryCode(): string {
  const hex = randomHex(6).toUpperCase();
  return `TM-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

// Pure-JS SHA-256 fallback if window.crypto.subtle is unavailable (e.g. non-HTTPS non-localhost)
function sha256Fallback(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let i = 0; i < paddedLen; i += 64) {
    for (let t = 0; t < 16; t++) {
      w[t] = view.getUint32(i + t * 4, false);
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return Array.from(H)
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

async function hashWithSalt(password: string, salt: string): Promise<string> {
  const input = `${salt}:${password}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    try {
      const data = new TextEncoder().encode(input);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return bytesToHex(new Uint8Array(digest));
    } catch {
      // fall through
    }
  }
  return sha256Fallback(input);
}

function readLocalAuth(): StoredDualAuth | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDualAuth>;
    if (
      parsed.tatamiManagerSalt &&
      parsed.tatamiManagerHash &&
      parsed.officialSalt &&
      parsed.officialHash
    ) {
      return parsed as StoredDualAuth;
    }
    return null;
  } catch {
    return null;
  }
}

export function getLocalSecurityStatus(): SecurityStatus {
  const stored = readLocalAuth();
  return {
    tatamiManagerConfigured: Boolean(stored?.tatamiManagerHash),
    officialConfigured: Boolean(stored?.officialHash),
    recoveryQuestion: stored?.recoveryQuestion ?? null,
    recoveryCodeConfigured: Boolean(stored?.recoveryCodeHash),
  };
}

export async function saveLocalSecurityPasswords(payload: {
  currentTatamiManagerPassword?: string;
  currentOfficialPassword?: string;
  newTatamiManagerPassword: string;
  newOfficialPassword: string;
  recoveryQuestion?: string;
  recoveryAnswer?: string;
}): Promise<SecurityStatus & { recoveryCode?: string }> {
  const tmNew = payload.newTatamiManagerPassword.trim();
  const offNew = payload.newOfficialPassword.trim();
  if (tmNew.length < 4 || offNew.length < 4) {
    throw new Error('Both passwords must be at least 4 characters long.');
  }
  if (tmNew === offNew) {
    throw new Error('Tatami Manager and Official passwords must be different.');
  }

  const recoveryQuestion = (payload.recoveryQuestion ?? '').trim();
  const recoveryAnswer = (payload.recoveryAnswer ?? '').trim().toLowerCase();
  if ((recoveryQuestion && !recoveryAnswer) || (!recoveryQuestion && recoveryAnswer)) {
    throw new Error('Provide both a recovery security question and answer, or leave both empty.');
  }

  const existing = readLocalAuth();
  if (existing) {
    const tmOld = await hashWithSalt(
      payload.currentTatamiManagerPassword ?? '',
      existing.tatamiManagerSalt,
    );
    const offOld = await hashWithSalt(
      payload.currentOfficialPassword ?? '',
      existing.officialSalt,
    );
    if (tmOld !== existing.tatamiManagerHash || offOld !== existing.officialHash) {
      throw new Error('Current Tatami Manager or Official password is incorrect.');
    }
  }

  const tmSalt = randomSaltHex();
  const offSalt = randomSaltHex();
  const recoveryCode = generateLocalRecoveryCode();
  const recoveryCodeSalt = randomSaltHex();

  let finalQuestion = existing?.recoveryQuestion ?? null;
  let finalAnswerSalt = existing?.recoveryAnswerSalt;
  let finalAnswerHash = existing?.recoveryAnswerHash;

  if (recoveryQuestion && recoveryAnswer) {
    finalQuestion = recoveryQuestion;
    finalAnswerSalt = randomSaltHex();
    finalAnswerHash = await hashWithSalt(recoveryAnswer, finalAnswerSalt);
  }

  const next: StoredDualAuth = {
    tatamiManagerSalt: tmSalt,
    tatamiManagerHash: await hashWithSalt(tmNew, tmSalt),
    officialSalt: offSalt,
    officialHash: await hashWithSalt(offNew, offSalt),
    recoveryQuestion: finalQuestion,
    recoveryAnswerSalt: finalAnswerSalt,
    recoveryAnswerHash: finalAnswerHash,
    recoveryCodeSalt,
    recoveryCodeHash: await hashWithSalt(recoveryCode, recoveryCodeSalt),
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return {
    tatamiManagerConfigured: true,
    officialConfigured: true,
    recoveryQuestion: finalQuestion,
    recoveryCodeConfigured: true,
    recoveryCode,
  };
}

export async function recoverLocalTatamiManagerPassword(payload: {
  verificationMethod: 'code' | 'official';
  recoveryCode?: string;
  officialPassword?: string;
  recoveryAnswer?: string;
  newTatamiManagerPassword: string;
}): Promise<SecurityStatus & { recoveryCode?: string }> {
  const existing = readLocalAuth();
  if (!existing) {
    throw new Error('Dual-authorization passwords are not configured yet.');
  }

  const tmNew = payload.newTatamiManagerPassword.trim();
  if (tmNew.length < 4) {
    throw new Error('New Tatami Manager password must be at least 4 characters long.');
  }
  const sameAsOff = await hashWithSalt(tmNew, existing.officialSalt);
  if (sameAsOff === existing.officialHash) {
    throw new Error('New Tatami Manager password must differ from the Official password.');
  }

  if (payload.verificationMethod === 'code') {
    if (!existing.recoveryCodeSalt || !existing.recoveryCodeHash) {
      throw new Error('No recovery code is configured. Verify with Official Co-Sign instead.');
    }
    const normalizedCode = (payload.recoveryCode ?? '').trim().toUpperCase();
    const codeHash = await hashWithSalt(normalizedCode, existing.recoveryCodeSalt);
    if (!normalizedCode || codeHash !== existing.recoveryCodeHash) {
      throw new Error('Invalid Tatami Manager recovery code.');
    }
  } else {
    const offHash = await hashWithSalt(payload.officialPassword ?? '', existing.officialSalt);
    if (offHash !== existing.officialHash) {
      throw new Error('Official password verification failed.');
    }
    if (existing.recoveryAnswerSalt && existing.recoveryAnswerHash) {
      const normalizedAns = (payload.recoveryAnswer ?? '').trim().toLowerCase();
      const ansHash = await hashWithSalt(normalizedAns, existing.recoveryAnswerSalt);
      if (!normalizedAns || ansHash !== existing.recoveryAnswerHash) {
        throw new Error('Recovery security answer is incorrect.');
      }
    }
  }

  const tmSalt = randomSaltHex();
  const nextRecoveryCode = generateLocalRecoveryCode();
  const nextRecoveryCodeSalt = randomSaltHex();

  const next: StoredDualAuth = {
    ...existing,
    tatamiManagerSalt: tmSalt,
    tatamiManagerHash: await hashWithSalt(tmNew, tmSalt),
    recoveryCodeSalt: nextRecoveryCodeSalt,
    recoveryCodeHash: await hashWithSalt(nextRecoveryCode, nextRecoveryCodeSalt),
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));

  return {
    tatamiManagerConfigured: true,
    officialConfigured: true,
    recoveryQuestion: existing.recoveryQuestion ?? null,
    recoveryCodeConfigured: true,
    recoveryCode: nextRecoveryCode,
  };
}

export async function verifyLocalDualPasswords(
  tatamiManagerPassword: string,
  officialPassword: string,
): Promise<void> {
  const existing = readLocalAuth();
  if (!existing) {
    throw new Error(
      'Dual-authorization passwords are not configured yet. Set both Tatami Manager and Official passwords in Settings first.',
    );
  }
  const tmHash = await hashWithSalt(tatamiManagerPassword, existing.tatamiManagerSalt);
  const offHash = await hashWithSalt(officialPassword, existing.officialSalt);
  if (tmHash !== existing.tatamiManagerHash || offHash !== existing.officialHash) {
    throw new Error('Verification failed: Tatami Manager or Official password is incorrect.');
  }
}

export async function syncLocalDualAuthPasswords(payload: {
  newTatamiManagerPassword: string;
  newOfficialPassword: string;
  recoveryQuestion?: string;
  recoveryAnswer?: string;
  recoveryCode?: string;
}): Promise<void> {
  try {
    const existing = readLocalAuth();
    const tmSalt = randomSaltHex();
    const offSalt = randomSaltHex();
    const q = (payload.recoveryQuestion ?? '').trim();
    const a = (payload.recoveryAnswer ?? '').trim().toLowerCase();

    let finalQuestion = existing?.recoveryQuestion ?? null;
    let finalAnswerSalt = existing?.recoveryAnswerSalt;
    let finalAnswerHash = existing?.recoveryAnswerHash;
    if (q && a) {
      finalQuestion = q;
      finalAnswerSalt = randomSaltHex();
      finalAnswerHash = await hashWithSalt(a, finalAnswerSalt);
    }

    const code = (payload.recoveryCode ?? '').trim().toUpperCase() || generateLocalRecoveryCode();
    const codeSalt = randomSaltHex();

    const next: StoredDualAuth = {
      tatamiManagerSalt: tmSalt,
      tatamiManagerHash: await hashWithSalt(payload.newTatamiManagerPassword.trim(), tmSalt),
      officialSalt: offSalt,
      officialHash: await hashWithSalt(payload.newOfficialPassword.trim(), offSalt),
      recoveryQuestion: finalQuestion,
      recoveryAnswerSalt: finalAnswerSalt,
      recoveryAnswerHash: finalAnswerHash,
      recoveryCodeSalt: codeSalt,
      recoveryCodeHash: await hashWithSalt(code, codeSalt),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore local sync errors
  }
}

export async function syncLocalRecoveredTmPassword(payload: {
  newTatamiManagerPassword: string;
  officialPassword?: string;
  recoveryCode?: string;
}): Promise<void> {
  try {
    const existing = readLocalAuth();
    const tmSalt = randomSaltHex();
    const code = (payload.recoveryCode ?? '').trim().toUpperCase() || generateLocalRecoveryCode();
    const codeSalt = randomSaltHex();

    if (existing) {
      const next: StoredDualAuth = {
        ...existing,
        tatamiManagerSalt: tmSalt,
        tatamiManagerHash: await hashWithSalt(payload.newTatamiManagerPassword.trim(), tmSalt),
        recoveryCodeSalt: codeSalt,
        recoveryCodeHash: await hashWithSalt(code, codeSalt),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } else if (payload.officialPassword) {
      const offSalt = randomSaltHex();
      const next: StoredDualAuth = {
        tatamiManagerSalt: tmSalt,
        tatamiManagerHash: await hashWithSalt(payload.newTatamiManagerPassword.trim(), tmSalt),
        officialSalt: offSalt,
        officialHash: await hashWithSalt(payload.officialPassword, offSalt),
        recoveryQuestion: null,
        recoveryCodeSalt: codeSalt,
        recoveryCodeHash: await hashWithSalt(code, codeSalt),
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore local sync errors
  }
}
