import { getStoredQrBaseUrl, type MedalPlaceKey } from './athleteStats';
import type { CertificateCategory, CertificateRecipient, CertificateSettings } from './pdfPassesAndCerts';

export interface CertificateVerificationPayload {
  /** Schema version */
  v: 1;
  /** Official serial number */
  s: string;
  /** Recipient full name */
  n: string;
  /** Dojo or affiliation */
  d: string;
  /** Division or service area */
  div: string;
  /** Discipline */
  disc: 'kata' | 'kumite';
  /** Medal key */
  p: MedalPlaceKey;
  /** Award / recognition label */
  pl: string;
  /** Recipient category */
  t: CertificateCategory;
  /** Tournament title */
  ev: string;
  /** Organizing body */
  org: string;
  /** Event date string */
  dt: string;
  /** Integrity checksum (FNV-1a 64-bit style dual-hash hex) */
  sig: string;
}

export interface ParsedVerificationResult {
  valid: boolean;
  tampered: boolean;
  payload: CertificateVerificationPayload | null;
  error?: string;
}

function canonicalString(p: Omit<CertificateVerificationPayload, 'sig'>): string {
  return [
    p.v,
    p.s.trim().toUpperCase(),
    p.n.trim(),
    p.d.trim(),
    p.div.trim(),
    p.disc,
    p.p,
    p.pl.trim(),
    p.t,
    p.ev.trim(),
    p.org.trim(),
    p.dt.trim(),
  ].join('|');
}

/**
 * Deterministic dual-lane FNV-1a integrity signature so any URL edit to name,
 * division, medal, or event immediately fails verification.
 */
export function computeVerificationSignature(
  p: Omit<CertificateVerificationPayload, 'sig'>,
): string {
  const input = `KAAI-VERIFY-V1::${canonicalString(p)}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i * 31) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`.toUpperCase();
}

export function deriveCertificateSerial(recipient: CertificateRecipient): string {
  if (recipient.serialNumber?.trim()) {
    return recipient.serialNumber.trim().toUpperCase();
  }
  const seed = `${recipient.athleteName}|${recipient.divisionName}|${recipient.placeKey}|${recipient.dojo}|${recipient.recipientType ?? 'winner'}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const prefix =
    recipient.recipientType === 'referee'
      ? 'REF'
      : recipient.recipientType === 'volunteer'
        ? 'VOL'
        : recipient.discipline === 'kata'
          ? 'KTA'
          : 'KMT';
  const code = (h >>> 0).toString(36).toUpperCase().padStart(6, '0').slice(0, 6);
  return `KAAI-${prefix}-${code}`;
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64url: string): string {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const full = padded + '='.repeat(padLen);
  if (typeof atob === 'function') {
    const binary = atob(full);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(full, 'base64').toString('utf8');
}

export function buildVerificationPayload(
  recipient: CertificateRecipient,
  settings: Pick<CertificateSettings, 'tournamentTitle' | 'organizer' | 'eventDate'>,
): CertificateVerificationPayload {
  const core: Omit<CertificateVerificationPayload, 'sig'> = {
    v: 1,
    s: deriveCertificateSerial(recipient),
    n: recipient.athleteName.trim(),
    d: (recipient.dojo || settings.organizer || 'Independent').trim(),
    div: (recipient.divisionName || '').trim(),
    disc: recipient.discipline === 'kumite' ? 'kumite' : 'kata',
    p: recipient.placeKey,
    pl: (recipient.placeLabel || '').trim(),
    t: recipient.recipientType ?? 'winner',
    ev: (settings.tournamentTitle || 'KAAI Open Karate Championship').trim(),
    org: (settings.organizer || 'Karate Association & Tournament Committee').trim(),
    dt: (settings.eventDate || '').trim(),
  };
  return {
    ...core,
    sig: computeVerificationSignature(core),
  };
}

export function encodeVerificationToken(payload: CertificateVerificationPayload): string {
  return toBase64Url(JSON.stringify(payload));
}

export function verifyCertificateToken(token: string): ParsedVerificationResult {
  const clean = token.trim();
  if (!clean) {
    return { valid: false, tampered: false, payload: null, error: 'Missing verification code.' };
  }
  try {
    const raw = JSON.parse(fromBase64Url(clean)) as Partial<CertificateVerificationPayload>;
    if (
      !raw ||
      raw.v !== 1 ||
      typeof raw.n !== 'string' ||
      typeof raw.s !== 'string' ||
      typeof raw.sig !== 'string'
    ) {
      return {
        valid: false,
        tampered: true,
        payload: null,
        error: 'This verification QR code is malformed or incomplete.',
      };
    }

    const core: Omit<CertificateVerificationPayload, 'sig'> = {
      v: 1,
      s: raw.s,
      n: raw.n,
      d: typeof raw.d === 'string' ? raw.d : '',
      div: typeof raw.div === 'string' ? raw.div : '',
      disc: raw.disc === 'kumite' ? 'kumite' : 'kata',
      p:
        raw.p === 'gold' || raw.p === 'silver' || raw.p === 'bronze' || raw.p === 'fourth'
          ? raw.p
          : 'gold',
      pl: typeof raw.pl === 'string' ? raw.pl : '',
      t: raw.t === 'referee' || raw.t === 'volunteer' ? raw.t : 'winner',
      ev: typeof raw.ev === 'string' ? raw.ev : '',
      org: typeof raw.org === 'string' ? raw.org : '',
      dt: typeof raw.dt === 'string' ? raw.dt : '',
    };

    const expectedSig = computeVerificationSignature(core);
    const fullPayload: CertificateVerificationPayload = {
      ...core,
      sig: raw.sig,
    };

    if (raw.sig.toUpperCase() !== expectedSig) {
      return {
        valid: false,
        tampered: true,
        payload: fullPayload,
        error: 'Integrity checksum mismatch. The certificate link may have been altered.',
      };
    }

    return { valid: true, tampered: false, payload: fullPayload };
  } catch {
    return {
      valid: false,
      tampered: true,
      payload: null,
      error: 'Could not decode this verification code.',
    };
  }
}

export function buildCertificateVerificationUrl(
  recipient: CertificateRecipient,
  settings: Pick<CertificateSettings, 'tournamentTitle' | 'organizer' | 'eventDate'>,
  baseUrlOverride?: string,
): string {
  const payload = buildVerificationPayload(recipient, settings);
  const token = encodeVerificationToken(payload);
  const base =
    baseUrlOverride?.trim().replace(/\/+$/, '') ||
    (typeof window !== 'undefined' ? getStoredQrBaseUrl().replace(/\/+$/, '') : '') ||
    '';
  const query = `verify=${encodeURIComponent(token)}`;
  return base ? `${base}/?${query}` : `?${query}`;
}

export function isCertificateVerifyMode(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(new URLSearchParams(window.location.search).get('verify'));
}

export function parseCertificateVerificationFromUrl(): ParsedVerificationResult {
  if (typeof window === 'undefined') {
    return { valid: false, tampered: false, payload: null, error: 'Unavailable outside browser.' };
  }
  const token = new URLSearchParams(window.location.search).get('verify') ?? '';
  return verifyCertificateToken(token);
}
