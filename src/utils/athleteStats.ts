import type { Athlete, Bout, Bracket, TournamentState } from '../types';
import { getBoutRoundLabel } from './arenaSync';
import {
  getJoinedRemoteServerUrl,
  hasActiveBackendServer,
  resolveApiUrl,
} from './serverEndpoint';
import {
  calcAge,
  computeBracketPodium,
  computeDojoMedalTally,
  rankKataPoolEntries,
  type DojoMedalRow,
} from './tournament';

export const DEFAULT_SHARED_QR_BASE_URL =
  'https://ais-pre-j566e24ribl3x3nirwwjwm-990868376677.asia-southeast1.run.app';

const QR_BASE_URL_STORAGE_KEY = 'kaai_qr_base_url_v1';
const ATHLETE_CACHE_PREFIX = 'kaai_athlete_profile_v1_';

export type MedalPlaceKey = 'gold' | 'silver' | 'bronze' | 'fourth';

export interface AthleteMedalRecord {
  bracketId: string;
  divisionName: string;
  discipline: 'kata' | 'kumite';
  place: '1st · Gold' | '2nd · Silver' | '3rd · Bronze' | '4th Place';
  placeKey: MedalPlaceKey;
  tatami?: string | null;
}

export interface AthleteBoutRecord {
  boutId: string;
  boutNumber: number;
  divisionName: string;
  discipline: 'kata' | 'kumite';
  roundLabel: string;
  tatami?: string | null;
  side: 'aka' | 'ao';
  opponentName: string;
  opponentDojo: string;
  status: 'pending' | 'in_progress' | 'completed';
  result: 'won' | 'lost' | 'pending';
  winReason?: string | null;
  myScore: number;
  opponentScore: number;
  myPenalties: number;
  mySenshu: boolean;
  kataTotal?: number;
}

export interface AthleteKataPoolSummary {
  bracketId: string;
  divisionName: string;
  tatami?: string | null;
  rank: number | null;
  totalCompetitors: number;
  scoredCount: number;
  judgeScores: Array<number | null>;
  totalScore: number;
}

export interface AthleteProfileStats {
  id: string;
  name: string;
  dob: string;
  age: number | null;
  gender: 'Male' | 'Female';
  weight: number;
  dojo: string;
  discipline: 'Kata' | 'Kumite' | 'Both';
  kataDivision: string;
  kumiteDivision: string;
  checkedIn: boolean;
  checkedInAt?: string | null;
  kataTatami?: string | null;
  kumiteTatami?: string | null;
  kataPool: AthleteKataPoolSummary | null;
  bouts: AthleteBoutRecord[];
  wins: number;
  losses: number;
  pendingBouts: number;
  totalKumitePoints: number;
  totalPenalties: number;
  highestKataScore: number;
  medals: AthleteMedalRecord[];
  generatedAt: string;
}

function getBracketRosterCount(br: Bracket, athletes: Athlete[]): number {
  const fromAthletes = athletes.filter(
    (a) =>
      (a.discipline === 'Kata' || a.discipline === 'Both') &&
      a.kataDivision === br.divisionName,
  ).length;
  return Math.max(fromAthletes, br.athleteCount);
}

export function computeAthleteProfileStats(
  athlete: Athlete,
  state: TournamentState,
): AthleteProfileStats {
  const age = calcAge(athlete.dob);
  const medals: AthleteMedalRecord[] = [];
  const bouts: AthleteBoutRecord[] = [];
  let kataTatami: string | null = null;
  let kumiteTatami: string | null = null;
  let kataPool: AthleteKataPoolSummary | null = null;
  let highestKataScore = 0;
  let wins = 0;
  let losses = 0;
  let pendingBouts = 0;
  let totalKumitePoints = 0;
  let totalPenalties = 0;

  for (const br of state.brackets) {
    // Track tatami assignment
    if (br.discipline === 'kata' && br.divisionName === athlete.kataDivision) {
      kataTatami = br.tatami ?? null;
    }
    if (br.discipline === 'kumite' && br.divisionName === athlete.kumiteDivision) {
      kumiteTatami = br.tatami ?? null;
    }

    // Track Kata Pool performance
    if (br.discipline === 'kata' && (br.kataMode ?? 'pool') === 'pool') {
      const poolEntries = Object.values(br.kataPoolScores ?? {});
      const ranked = rankKataPoolEntries(poolEntries);
      const myRankIdx = ranked.findIndex((e) => e.athleteId === athlete.id);
      const myEntry = br.kataPoolScores?.[athlete.id];
      const belongs =
        athlete.kataDivision === br.divisionName || Boolean(myEntry);

      if (belongs) {
        if (myEntry && myEntry.totalScore > highestKataScore) {
          highestKataScore = myEntry.totalScore;
        }
        kataPool = {
          bracketId: br.id,
          divisionName: br.divisionName,
          tatami: br.tatami ?? null,
          rank: myRankIdx >= 0 ? myRankIdx + 1 : null,
          totalCompetitors: getBracketRosterCount(br, state.athletes),
          scoredCount: ranked.length,
          judgeScores: myEntry?.judgeScores ?? [],
          totalScore: myEntry?.totalScore ?? 0,
        };
      }
    }

    // Track podium medals
    const podium = computeBracketPodium(br);
    const podiumCheck: Array<{
      comp: typeof podium.gold;
      place: AthleteMedalRecord['place'];
      placeKey: MedalPlaceKey;
    }> = [
      { comp: podium.gold, place: '1st · Gold', placeKey: 'gold' },
      { comp: podium.silver, place: '2nd · Silver', placeKey: 'silver' },
      { comp: podium.bronze1, place: '3rd · Bronze', placeKey: 'bronze' },
      { comp: podium.bronze2, place: '3rd · Bronze', placeKey: 'bronze' },
      { comp: podium.fourth ?? null, place: '4th Place', placeKey: 'fourth' },
    ];

    for (const slot of podiumCheck) {
      if (slot.comp && !slot.comp.isBye && slot.comp.id === athlete.id) {
        medals.push({
          bracketId: br.id,
          divisionName: br.divisionName,
          discipline: br.discipline,
          place: slot.place,
          placeKey: slot.placeKey,
          tatami: br.tatami ?? null,
        });
      }
    }

    // Skip sidelined 1v1 Kata bouts if division is using Category Pool
    const isSidelinedKataPool =
      br.discipline === 'kata' && (br.kataMode ?? 'pool') === 'pool';
    if (isSidelinedKataPool) continue;

    // Collect 1v1 bouts
    for (const round of br.rounds) {
      for (const bout of round) {
        if (bout.isBye) continue;
        const isAka = bout.aka?.id === athlete.id;
        const isAo = bout.ao?.id === athlete.id;
        if (!isAka && !isAo) continue;

        const side: 'aka' | 'ao' = isAka ? 'aka' : 'ao';
        const opponent = side === 'aka' ? bout.ao : bout.aka;
        const myKata = side === 'aka' ? bout.kataScores?.aka.totalScore : bout.kataScores?.ao.totalScore;
        if (typeof myKata === 'number' && myKata > highestKataScore) {
          highestKataScore = myKata;
        }

        let result: 'won' | 'lost' | 'pending' = 'pending';
        if (bout.winner) {
          if (bout.winner.id === athlete.id) {
            result = 'won';
            wins++;
          } else {
            result = 'lost';
            losses++;
          }
        } else {
          pendingBouts++;
        }

        const myScore = side === 'aka' ? bout.akaScore : bout.aoScore;
        const oppScore = side === 'aka' ? bout.aoScore : bout.akaScore;
        const myPenalties = side === 'aka' ? bout.akaPenalties : bout.aoPenalties;
        const mySenshu = side === 'aka' ? bout.akaSenshu : bout.aoSenshu;

        if (br.discipline === 'kumite') {
          totalKumitePoints += myScore;
          totalPenalties += myPenalties;
        }

        bouts.push({
          boutId: bout.id,
          boutNumber: bout.number,
          divisionName: br.divisionName,
          discipline: br.discipline,
          roundLabel: getBoutRoundLabel(bout, br.rounds.length),
          tatami: br.tatami ?? null,
          side,
          opponentName: opponent?.isBye ? 'BYE' : opponent?.name ?? 'TBD',
          opponentDojo: opponent?.isBye ? '' : opponent?.dojo ?? '',
          status: bout.status,
          result,
          winReason: bout.winReason,
          myScore,
          opponentScore: oppScore,
          myPenalties,
          mySenshu,
          kataTotal: myKata,
        });
      }
    }
  }

  return {
    id: athlete.id,
    name: athlete.name,
    dob: athlete.dob,
    age,
    gender: athlete.gender,
    weight: athlete.weight,
    dojo: athlete.dojo,
    discipline: athlete.discipline,
    kataDivision: athlete.kataDivision,
    kumiteDivision: athlete.kumiteDivision,
    checkedIn: Boolean(athlete.checkedIn),
    checkedInAt: athlete.checkedInAt ?? null,
    kataTatami,
    kumiteTatami,
    kataPool,
    bouts: bouts.sort((a, b) => a.boutNumber - b.boutNumber),
    wins,
    losses,
    pendingBouts,
    totalKumitePoints,
    totalPenalties,
    highestKataScore,
    medals,
    generatedAt: new Date().toISOString(),
  };
}

// ==================== UTF-8 SAFE BASE64URL ENCODING ====================
function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64u: string): string {
  const norm = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const binary = atob(norm + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

// Compact payload schema so QR codes remain low-density & super easy to scan offline
interface CompactQrPayload {
  v: 1;
  id: string;
  n: string;
  db: string;
  ag: number | null;
  g: 'Male' | 'Female';
  w: number;
  dj: string;
  ds: 'Kata' | 'Kumite' | 'Both';
  kd: string;
  ud: string;
  ci: 0 | 1;
  kt?: string | null;
  ut?: string | null;
  kp?: {
    dn: string;
    rk: number | null;
    tc: number;
    js: Array<number | null>;
    ts: number;
  } | null;
  wl: [number, number, number]; // wins, losses, pending
  pts: number;
  hk: number;
  md: Array<[string, 'kata' | 'kumite', MedalPlaceKey]>;
  bt: Array<[number, string, 'kata' | 'kumite', string, string, 'won' | 'lost' | 'pending', number, number, string | null]>;
}

export function encodeAthleteSnapshot(stats: AthleteProfileStats): string {
  const compact: CompactQrPayload = {
    v: 1,
    id: stats.id,
    n: stats.name,
    db: stats.dob,
    ag: stats.age,
    g: stats.gender,
    w: stats.weight,
    dj: stats.dojo,
    ds: stats.discipline,
    kd: stats.kataDivision,
    ud: stats.kumiteDivision,
    ci: stats.checkedIn ? 1 : 0,
    kt: stats.kataTatami ?? null,
    ut: stats.kumiteTatami ?? null,
    kp: stats.kataPool
      ? {
          dn: stats.kataPool.divisionName,
          rk: stats.kataPool.rank,
          tc: stats.kataPool.totalCompetitors,
          js: stats.kataPool.judgeScores,
          ts: stats.kataPool.totalScore,
        }
      : null,
    wl: [stats.wins, stats.losses, stats.pendingBouts],
    pts: stats.totalKumitePoints,
    hk: stats.highestKataScore,
    md: stats.medals.map((m) => [m.divisionName, m.discipline, m.placeKey]),
    bt: stats.bouts.slice(0, 8).map((b) => [
      b.boutNumber,
      b.roundLabel,
      b.discipline,
      b.opponentName,
      b.opponentDojo,
      b.result,
      b.myScore,
      b.opponentScore,
      b.winReason ?? null,
    ]),
  };
  return toBase64Url(JSON.stringify(compact));
}

const PLACE_LABEL_MAP: Record<MedalPlaceKey, AthleteMedalRecord['place']> = {
  gold: '1st · Gold',
  silver: '2nd · Silver',
  bronze: '3rd · Bronze',
  fourth: '4th Place',
};

export function decodeAthleteSnapshot(encoded: string): AthleteProfileStats | null {
  try {
    const parsed = JSON.parse(fromBase64Url(encoded)) as Partial<CompactQrPayload>;
    if (!parsed || parsed.v !== 1 || !parsed.n) return null;
    return {
      id: parsed.id || 'offline',
      name: parsed.n,
      dob: parsed.db || '',
      age: parsed.ag ?? null,
      gender: parsed.g === 'Female' ? 'Female' : 'Male',
      weight: Number(parsed.w) || 0,
      dojo: parsed.dj || 'Independent',
      discipline: parsed.ds || 'Kata',
      kataDivision: parsed.kd || '—',
      kumiteDivision: parsed.ud || '—',
      checkedIn: parsed.ci === 1,
      checkedInAt: null,
      kataTatami: parsed.kt ?? null,
      kumiteTatami: parsed.ut ?? null,
      kataPool: parsed.kp
        ? {
            bracketId: '',
            divisionName: parsed.kp.dn,
            tatami: parsed.kt ?? null,
            rank: parsed.kp.rk,
            totalCompetitors: parsed.kp.tc,
            scoredCount: parsed.kp.tc,
            judgeScores: parsed.kp.js ?? [],
            totalScore: parsed.kp.ts ?? 0,
          }
        : null,
      bouts: (parsed.bt ?? []).map((b, i) => ({
        boutId: `offline-${i}`,
        boutNumber: b[0],
        divisionName: b[2] === 'kata' ? parsed.kd || 'Kata' : parsed.ud || 'Kumite',
        discipline: b[2],
        roundLabel: b[1],
        side: 'aka',
        opponentName: b[3],
        opponentDojo: b[4],
        status: b[5] === 'pending' ? 'pending' : 'completed',
        result: b[5],
        winReason: b[8],
        myScore: b[6],
        opponentScore: b[7],
        myPenalties: 0,
        mySenshu: false,
      })),
      wins: parsed.wl?.[0] ?? 0,
      losses: parsed.wl?.[1] ?? 0,
      pendingBouts: parsed.wl?.[2] ?? 0,
      totalKumitePoints: parsed.pts ?? 0,
      totalPenalties: 0,
      highestKataScore: parsed.hk ?? 0,
      medals: (parsed.md ?? []).map((m, idx) => ({
        bracketId: `offline-m-${idx}`,
        divisionName: m[0],
        discipline: m[1],
        placeKey: m[2],
        place: PLACE_LABEL_MAP[m[2]] ?? '4th Place',
      })),
      generatedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

// ==================== QR BASE URL & ROUTING HELPERS ====================
export function getStoredQrBaseUrl(): string {
  if (typeof window === 'undefined') return DEFAULT_SHARED_QR_BASE_URL;
  const joinedRemote = getJoinedRemoteServerUrl();
  if (joinedRemote) return joinedRemote;
  try {
    const saved = window.localStorage.getItem(QR_BASE_URL_STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim().replace(/\/+$/, '');
  } catch {
    // ignore storage errors
  }
  if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
    return window.location.origin;
  }
  return DEFAULT_SHARED_QR_BASE_URL;
}

export function setStoredQrBaseUrl(url: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = url.trim().replace(/\/+$/, '');
    if (clean) {
      window.localStorage.setItem(QR_BASE_URL_STORAGE_KEY, clean);
    } else {
      window.localStorage.removeItem(QR_BASE_URL_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export interface LanNetworkInfo {
  port: number;
  mode?: 'public' | 'lan';
  publicUrl?: string | null;
  tunnelUrl?: string | null;
  tunnelStatus?: 'idle' | 'starting' | 'online' | 'error';
  tunnelError?: string | null;
  lanUrls?: string[];
  urls: string[];
  recommendedUrl: string | null;
}

export function isLocalLoopbackUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (
      u.hostname === 'localhost' ||
      u.hostname === '127.0.0.1' ||
      u.hostname === '0.0.0.0' ||
      u.hostname === '::1'
    );
  } catch {
    return false;
  }
}

export async function fetchLanNetworkInfo(): Promise<LanNetworkInfo | null> {
  if (typeof window === 'undefined' || !hasActiveBackendServer()) return null;
  try {
    const res = await fetch(resolveApiUrl('/api/network-info'), { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as LanNetworkInfo;
  } catch {
    return null;
  }
}

export function isAthleteProfileMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const search = new URLSearchParams(window.location.search);
    if (search.get('athlete')) return true;
  } catch {
    // ignore
  }
  const hash = window.location.hash || '';
  if (hash.includes('athlete=')) return true;
  if (window.name.startsWith('KAAI_ATHLETE_')) return true;
  return false;
}

export function getAthleteProfileIdFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const search = new URLSearchParams(window.location.search);
    const id = search.get('athlete');
    if (id) return id;
  } catch {
    // ignore
  }
  const hash = window.location.hash || '';
  const match = hash.match(/athlete=([^&]+)/);
  if (match && match[1]) return decodeURIComponent(match[1]);
  if (window.name.startsWith('KAAI_ATHLETE_')) {
    return window.name.replace('KAAI_ATHLETE_', '');
  }
  return null;
}

export function readEmbeddedAthleteSnapshotFromLocation(): AthleteProfileStats | null {
  if (typeof window === 'undefined') return null;
  try {
    const hash = window.location.hash || '';
    const match = hash.match(/(?:^|[&#])p=([^&]+)/);
    if (match && match[1]) {
      const decoded = decodeAthleteSnapshot(match[1]);
      if (decoded) return decoded;
    }
    const search = new URLSearchParams(window.location.search);
    const pParam = search.get('p');
    if (pParam) {
      const decoded = decodeAthleteSnapshot(pParam);
      if (decoded) return decoded;
    }
  } catch {
    // ignore
  }
  return null;
}

export function cacheAthleteStatsLocally(stats: AthleteProfileStats): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${ATHLETE_CACHE_PREFIX}${stats.id}`, JSON.stringify(stats));
  } catch {
    // ignore
  }
}

export function readCachedAthleteStatsLocally(athleteId: string): AthleteProfileStats | null {
  if (typeof window === 'undefined' || !athleteId) return null;
  try {
    const raw = window.localStorage.getItem(`${ATHLETE_CACHE_PREFIX}${athleteId}`);
    if (!raw) return null;
    return JSON.parse(raw) as AthleteProfileStats;
  } catch {
    return null;
  }
}

export function getAthleteProfileQrUrl(
  athlete: Athlete,
  state: TournamentState,
  baseUrlOverride?: string,
): string {
  const stats = computeAthleteProfileStats(athlete, state);
  const encoded = encodeAthleteSnapshot(stats);
  const base = (baseUrlOverride?.trim() || getStoredQrBaseUrl()).replace(/\/+$/, '');
  const idEnc = encodeURIComponent(athlete.id);
  return `${base}/?athlete=${idEnc}#athlete=${idEnc}&p=${encoded}`;
}

export function openAthleteProfileWindow(
  athlete: Athlete,
  state: TournamentState,
): Window | null {
  if (typeof window === 'undefined') return null;
  const stats = computeAthleteProfileStats(athlete, state);
  cacheAthleteStatsLocally(stats);
  const encoded = encodeAthleteSnapshot(stats);
  const idEnc = encodeURIComponent(athlete.id);

  let targetUrl = `?athlete=${idEnc}#athlete=${idEnc}&p=${encoded}`;
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('athlete', athlete.id);
    url.hash = `athlete=${idEnc}&p=${encoded}`;
    targetUrl = url.toString();
  } catch {
    // fallback relative
  }

  const width = Math.min(1180, Math.max(420, Math.floor(window.screen.availWidth * 0.72)));
  const height = Math.min(920, Math.max(600, Math.floor(window.screen.availHeight * 0.86)));
  const left = Math.floor((window.screen.availWidth - width) / 2);
  const top = Math.floor((window.screen.availHeight - height) / 2);

  const win = window.open(
    targetUrl,
    `KAAI_ATHLETE_${athlete.id}`,
    `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes`,
  );
  if (win) {
    try {
      win.focus();
    } catch {
      // ignore
    }
  }
  return win;
}

export function getAthletePassCode(athleteId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < athleteId.length; i++) {
    hash ^= athleteId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const num = (Math.abs(hash) % 9000) + 1000;
  return `KA-${num}`;
}

export function parseCheckInScanInput(rawInput: string, athletes: Athlete[]): Athlete | null {
  const raw = rawInput.trim();
  if (!raw || athletes.length === 0) return null;

  // 1. Check URL with ?athlete=... or #athlete=...
  const urlMatch = raw.match(/(?:[?&#]|^)athlete=([^&#\s]+)/i);
  if (urlMatch && urlMatch[1]) {
    try {
      const id = decodeURIComponent(urlMatch[1]);
      const byId = athletes.find((a) => a.id === id);
      if (byId) return byId;
    } catch {
      // continue
    }
  }

  // 2. Check Offline Text QR "ID: ..." line
  const idLineMatch = raw.match(/^ID:\s*([^\r\n]+)/im);
  if (idLineMatch && idLineMatch[1]) {
    const id = idLineMatch[1].trim();
    const byId = athletes.find((a) => a.id === id);
    if (byId) return byId;
  }

  // 3. Check Pass Code ("KA-4829", "4829", "PASS: KA-4829")
  const passMatch = raw.match(/(?:KA-?)?(\d{4})/i);
  if (passMatch && passMatch[1]) {
    const codeTarget = `KA-${passMatch[1]}`;
    const byCode = athletes.find((a) => getAthletePassCode(a.id) === codeTarget);
    if (byCode) return byCode;
  }

  // 4. Direct ID match
  const exactId = athletes.find((a) => a.id.toLowerCase() === raw.toLowerCase());
  if (exactId) return exactId;

  // 5. Offline Text QR "NAME: ..." line
  const nameLineMatch = raw.match(/^NAME:\s*([^\r\n]+)/im);
  if (nameLineMatch && nameLineMatch[1]) {
    const n = nameLineMatch[1].trim().toLowerCase();
    const byName = athletes.find((a) => a.name.trim().toLowerCase() === n);
    if (byName) return byName;
  }

  // 6. Exact full name match
  const exactName = athletes.find((a) => a.name.trim().toLowerCase() === raw.toLowerCase());
  if (exactName) return exactName;

  return null;
}

/**
 * Plain-text zero-internet QR payload readable directly inside ANY offline phone camera/QR scanner app.
 */
export function buildOfflinePassQrText(stats: AthleteProfileStats): string {
  const passCode = getAthletePassCode(stats.id);
  const lines: string[] = [
    'KAAI KARATE TOURNAMENT PASS',
    `PASS: ${passCode}`,
    `ID: ${stats.id}`,
    `NAME: ${stats.name}`,
    `DOJO: ${stats.dojo}`,
    `INFO: ${stats.gender}${stats.age !== null ? ` | ${stats.age} yrs` : ''} | ${stats.weight} kg`,
    `CHECK-IN: ${stats.checkedIn ? 'CHECKED IN' : 'PENDING'}`,
  ];

  if (stats.discipline === 'Kata' || stats.discipline === 'Both') {
    lines.push(
      `KATA: ${stats.kataDivision}${stats.kataTatami ? ` [${stats.kataTatami}]` : ''}`,
    );
  }
  if (stats.discipline === 'Kumite' || stats.discipline === 'Both') {
    lines.push(
      `KUMITE: ${stats.kumiteDivision}${stats.kumiteTatami ? ` [${stats.kumiteTatami}]` : ''}`,
    );
  }

  if (stats.kataPool && stats.kataPool.totalScore > 0) {
    lines.push(
      `KATA POOL: ${stats.kataPool.totalScore.toFixed(1)} pts (Rank #${stats.kataPool.rank ?? '-'}/${stats.kataPool.totalCompetitors})`,
    );
  } else if (stats.highestKataScore > 0) {
    lines.push(`BEST KATA SCORE: ${stats.highestKataScore.toFixed(1)}`);
  }

  if (stats.bouts.length > 0) {
    lines.push(
      `RECORD: ${stats.wins}W - ${stats.losses}L (${stats.pendingBouts} pending) | PTS: ${stats.totalKumitePoints}`,
    );
  }

  if (stats.medals.length > 0) {
    lines.push(
      `MEDALS: ${stats.medals.map((m) => `${m.place} (${m.divisionName})`).join('; ')}`,
    );
  }

  return lines.join('\n');
}

// ==================== TOURNAMENT HIGHLIGHTS AGGREGATOR ====================
export interface KataHighlightEntry {
  athleteId: string;
  name: string;
  dojo: string;
  divisionName: string;
  score: number;
  judgeScores: Array<number | null>;
  source: 'Pool' | '1v1 Bout';
}

export interface KumiteBoutHighlight {
  boutId: string;
  boutNumber: number;
  divisionName: string;
  winnerName: string;
  loserName: string;
  winnerScore: number;
  loserScore: number;
  combinedScore: number;
  margin: number;
  winReason: string;
}

export interface MultiMedalistRow {
  athleteId: string;
  name: string;
  dojo: string;
  gold: number;
  silver: number;
  bronze: number;
  fourth: number;
  points: number;
  divisions: string[];
}

export interface CompletedDivisionHighlight {
  bracketId: string;
  divisionName: string;
  discipline: 'kata' | 'kumite';
  tatami?: string | null;
  gold: { id: string; name: string; dojo: string } | null;
  silver: { id: string; name: string; dojo: string } | null;
  bronze1: { id: string; name: string; dojo: string } | null;
  bronze2: { id: string; name: string; dojo: string } | null;
  fourth: { id: string; name: string; dojo: string } | null;
}

export interface TournamentHighlightsData {
  summary: {
    totalAthletes: number;
    checkedInCount: number;
    totalDojos: number;
    totalDivisions: number;
    totalBouts: number;
    completedBouts: number;
    totalMedalsAwarded: number;
  };
  topKataPerformances: KataHighlightEntry[];
  highestScoringKumiteBout: KumiteBoutHighlight | null;
  biggestMarginKumiteBout: KumiteBoutHighlight | null;
  topDojo: DojoMedalRow | null;
  dojoStandings: DojoMedalRow[];
  multiMedalists: MultiMedalistRow[];
  completedDivisions: CompletedDivisionHighlight[];
}

export function computeTournamentHighlights(
  state: TournamentState,
): TournamentHighlightsData {
  const kataScoresMap = new Map<string, KataHighlightEntry>();
  let highestScoringKumiteBout: KumiteBoutHighlight | null = null;
  let biggestMarginKumiteBout: KumiteBoutHighlight | null = null;

  let totalBouts = 0;
  let completedBouts = 0;
  let totalMedalsAwarded = 0;

  const athleteMedals = new Map<string, MultiMedalistRow>();
  const completedDivisions: CompletedDivisionHighlight[] = [];

  for (const br of state.brackets) {
    // Kata Pool Scores
    if (br.discipline === 'kata' && br.kataPoolScores) {
      for (const entry of Object.values(br.kataPoolScores)) {
        if (entry.totalScore <= 0) continue;
        const key = `${entry.athleteId}|${br.id}`;
        const prev = kataScoresMap.get(key);
        if (!prev || entry.totalScore > prev.score) {
          kataScoresMap.set(key, {
            athleteId: entry.athleteId,
            name: entry.name,
            dojo: entry.dojo,
            divisionName: br.divisionName,
            score: entry.totalScore,
            judgeScores: entry.judgeScores,
            source: 'Pool',
          });
        }
      }
    }

    // 1v1 bouts
    for (const round of br.rounds) {
      for (const bout of round) {
        if (bout.isBye) continue;
        totalBouts++;
        if (bout.winner) completedBouts++;

        if (br.discipline === 'kata' && bout.kataScores) {
          const sides = [
            { comp: bout.aka, data: bout.kataScores.aka },
            { comp: bout.ao, data: bout.kataScores.ao },
          ];
          for (const s of sides) {
            if (!s.comp || s.comp.isBye || s.data.totalScore <= 0) continue;
            const key = `${s.comp.id}|${br.id}`;
            const prev = kataScoresMap.get(key);
            if (!prev || s.data.totalScore > prev.score) {
              kataScoresMap.set(key, {
                athleteId: s.comp.id,
                name: s.comp.name,
                dojo: s.comp.dojo,
                divisionName: br.divisionName,
                score: s.data.totalScore,
                judgeScores: s.data.judgeScores,
                source: '1v1 Bout',
              });
            }
          }
        }

        if (br.discipline === 'kumite' && bout.winner && bout.aka && bout.ao) {
          const akaWon = bout.winner.id === bout.aka.id;
          const winnerScore = akaWon ? bout.akaScore : bout.aoScore;
          const loserScore = akaWon ? bout.aoScore : bout.akaScore;
          const loserName = akaWon ? bout.ao.name : bout.aka.name;
          const combinedScore = winnerScore + loserScore;
          const margin = Math.abs(winnerScore - loserScore);

          const candidate: KumiteBoutHighlight = {
            boutId: bout.id,
            boutNumber: bout.number,
            divisionName: br.divisionName,
            winnerName: bout.winner.name,
            loserName,
            winnerScore,
            loserScore,
            combinedScore,
            margin,
            winReason: bout.winReason || 'Decision',
          };

          if (
            !highestScoringKumiteBout ||
            candidate.combinedScore > highestScoringKumiteBout.combinedScore
          ) {
            highestScoringKumiteBout = candidate;
          }
          if (
            !biggestMarginKumiteBout ||
            candidate.margin > biggestMarginKumiteBout.margin
          ) {
            biggestMarginKumiteBout = candidate;
          }
        }
      }
    }

    // Podium & medals
    const podium = computeBracketPodium(br);
    const addMedalist = (
      comp: { id: string; name: string; dojo: string } | null,
      type: MedalPlaceKey,
    ) => {
      if (!comp) return;
      if (type !== 'fourth') totalMedalsAwarded++;
      const row = athleteMedals.get(comp.id) ?? {
        athleteId: comp.id,
        name: comp.name,
        dojo: comp.dojo,
        gold: 0,
        silver: 0,
        bronze: 0,
        fourth: 0,
        points: 0,
        divisions: [],
      };
      row[type] += 1;
      row.points = row.gold * 4 + row.silver * 3 + row.bronze * 2 + row.fourth;
      row.divisions.push(`${br.divisionName}`);
      athleteMedals.set(comp.id, row);
    };

    addMedalist(podium.gold, 'gold');
    addMedalist(podium.silver, 'silver');
    addMedalist(podium.bronze1, 'bronze');
    addMedalist(podium.bronze2, 'bronze');
    addMedalist(podium.fourth ?? null, 'fourth');

    if (podium.gold || podium.silver || podium.bronze1 || podium.bronze2) {
      completedDivisions.push({
        bracketId: br.id,
        divisionName: br.divisionName,
        discipline: br.discipline,
        tatami: br.tatami ?? null,
        gold: podium.gold,
        silver: podium.silver,
        bronze1: podium.bronze1,
        bronze2: podium.bronze2,
        fourth: podium.fourth ?? null,
      });
    }
  }

  const topKataPerformances = Array.from(kataScoresMap.values())
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, 5);

  const dojoStandings = computeDojoMedalTally(state.brackets);
  const topDojo = dojoStandings[0] ?? null;

  const multiMedalists = Array.from(athleteMedals.values())
    .sort(
      (a, b) =>
        b.gold - a.gold ||
        b.silver - a.silver ||
        b.bronze - a.bronze ||
        b.points - a.points ||
        a.name.localeCompare(b.name),
    )
    .slice(0, 12);

  return {
    summary: {
      totalAthletes: state.athletes.length,
      checkedInCount: state.athletes.filter((a) => Boolean(a.checkedIn)).length,
      totalDojos: new Set(state.athletes.map((a) => a.dojo.trim().toLowerCase())).size,
      totalDivisions: state.brackets.length,
      totalBouts,
      completedBouts,
      totalMedalsAwarded,
    },
    topKataPerformances,
    highestScoringKumiteBout,
    biggestMarginKumiteBout,
    topDojo,
    dojoStandings,
    multiMedalists,
    completedDivisions,
  };
}
