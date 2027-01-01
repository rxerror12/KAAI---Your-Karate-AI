import type {
  BoutCompetitor,
  Bracket,
  Division,
  Gender,
  KataPoolScoreEntry,
  PodiumSlots,
} from '../types.ts';
import { loadTatamiConfig } from './tatamiConfig.ts';

export function calcAge(dobStr: string, cutoffDateStr?: string | null): number | null {
  if (!dobStr) return null;
  const dob = new Date(dobStr);
  if (Number.isNaN(dob.getTime())) return null;

  const effectiveCutoff = cutoffDateStr?.trim()
    ? new Date(cutoffDateStr)
    : (() => {
        try {
          const cfg = loadTatamiConfig();
          return cfg.ageCutoffDate?.trim() ? new Date(cfg.ageCutoffDate) : new Date();
        } catch {
          return new Date();
        }
      })();

  const targetDate = Number.isNaN(effectiveCutoff.getTime()) ? new Date() : effectiveCutoff;

  let age = targetDate.getFullYear() - dob.getFullYear();
  const monthDiff = targetDate.getMonth() - dob.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && targetDate.getDate() < dob.getDate())) {
    age--;
  }
  return age;
}

export function assignKataDivision(
  gender: Gender,
  dob: string,
  kataDivisions: Division[],
  cutoffDate?: string | null,
  isTeam = false,
): string {
  const age = calcAge(dob, cutoffDate);
  if (age === null) return 'Unknown';
  const pool = kataDivisions.filter((d) => Boolean(d.isTeam) === Boolean(isTeam));
  const exact =
    pool.find((d) => d.gender === gender && age >= d.minAge && age <= d.maxAge) ??
    (isTeam
      ? pool.find(
          (d) =>
            (d.gender === 'Mixed' || gender === 'Mixed') &&
            age >= d.minAge &&
            age <= d.maxAge,
        )
      : undefined);
  if (exact) return exact.name;
  if (isTeam) {
    const genderFallback =
      pool.find((d) => d.gender === gender || d.gender === 'Mixed' || gender === 'Mixed') ??
      undefined;
    if (genderFallback) return genderFallback.name;
  }
  return 'No Division';
}

export function assignKumiteDivision(
  gender: Gender,
  dob: string,
  weight: number,
  kumiteDivisions: Division[],
  cutoffDate?: string | null,
  isTeam = false,
): string {
  const age = calcAge(dob, cutoffDate);
  if (age === null || (!isTeam && Number.isNaN(weight))) return 'Unknown';

  const pool = kumiteDivisions.filter((d) => Boolean(d.isTeam) === Boolean(isTeam));
  const sortWeight = (a: Division, b: Division) => {
    const aw = a.maxWeight === 0 ? Infinity : a.maxWeight;
    const bw = b.maxWeight === 0 ? Infinity : b.maxWeight;
    return aw - bw;
  };
  const exactCandidates = pool
    .filter((d) => d.gender === gender && age >= d.minAge && age <= d.maxAge)
    .sort(sortWeight);
  const mixedCandidates = isTeam
    ? pool
        .filter(
          (d) =>
            (d.gender === 'Mixed' || gender === 'Mixed') &&
            age >= d.minAge &&
            age <= d.maxAge,
        )
        .sort(sortWeight)
    : [];
  const candidates = exactCandidates.length > 0 ? exactCandidates : mixedCandidates;

  if (isTeam) {
    if (candidates[0]) return candidates[0].name;
    const genderFallback = pool.find(
      (d) => d.gender === gender || d.gender === 'Mixed' || gender === 'Mixed',
    );
    return genderFallback ? genderFallback.name : 'No Division';
  }

  const div = candidates.find((d) => d.maxWeight === 0 || weight <= d.maxWeight);
  return div ? div.name : 'No Division';
}

export function parseDateFlexible(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().split('T')[0];
  }
  if (typeof val === 'number') {
    const d = new Date(Math.round((val - 25569) * 86400 * 1000));
    if (!Number.isNaN(d.getTime())) return d.toISOString().split('T')[0];
  }
  const s = String(val).trim();
  if (!s) return null;

  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const parsed = new Date(`${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().split('T')[0];
  }

  const slashMatch2 = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slashMatch2) {
    const [, dStr, mStr, yStr] = slashMatch2;
    const day = parseInt(dStr, 10);
    const month = parseInt(mStr, 10);
    let year = parseInt(yStr, 10);
    if (yStr.length === 2) {
      year = year < 50 ? 2000 + year : 1900 + year;
    }
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 1900 && year <= 2100) {
      const parsed = new Date(
        `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T00:00:00Z`,
      );
      if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().split('T')[0];
    }
  }

  const slashMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slashMatch) {
    const [, a, b, y] = slashMatch;
    const numA = parseInt(a, 10);
    const numB = parseInt(b, 10);
    const month = numA > 12 ? b : a;
    const day = numA > 12 ? a : b;
    const parsed = new Date(
      `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T00:00:00Z`,
    );
    if (!Number.isNaN(parsed.getTime()) && numB <= 31 && numA <= 31) {
      return parsed.toISOString().split('T')[0];
    }
  }

  const dotMatch = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (dotMatch) {
    const [, da, mo, y] = dotMatch;
    const parsed = new Date(`${y}-${mo.padStart(2, '0')}-${da.padStart(2, '0')}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().split('T')[0];
  }

  const fallback = new Date(s);
  if (!Number.isNaN(fallback.getTime())) {
    return fallback.toISOString().split('T')[0];
  }
  return null;
}

export function calcKataTotal(scores: Array<number | null>): number {
  const valid = scores
    .slice(0, 5)
    .filter((s): s is number => typeof s === 'number' && !Number.isNaN(s));
  if (valid.length < 3) return 0;
  const sorted = [...valid].sort((a, b) => a - b);
  const toRemove = sorted.length >= 5 ? 1 : 0;
  const trimmed = sorted.slice(toRemove, sorted.length - toRemove);
  const sum = trimmed.reduce((acc, v) => acc + v, 0);
  return Math.round(sum * 10) / 10;
}

export interface KataOutcomeResolution {
  akaTotal: number;
  aoTotal: number;
  winnerSide: 'aka' | 'ao' | null;
  tieBreakMethod: string | null;
  requiresRound2: boolean;
}

export function resolveKataOutcome(
  akaScores: Array<number | null>,
  aoScores: Array<number | null>,
): KataOutcomeResolution {
  const akaValid = akaScores
    .slice(0, 5)
    .filter((s): s is number => typeof s === 'number' && !Number.isNaN(s));
  const aoValid = aoScores
    .slice(0, 5)
    .filter((s): s is number => typeof s === 'number' && !Number.isNaN(s));

  const akaTotal = calcKataTotal(akaScores);
  const aoTotal = calcKataTotal(aoScores);

  if (akaValid.length < 3 || aoValid.length < 3 || (akaTotal === 0 && aoTotal === 0)) {
    return { akaTotal, aoTotal, winnerSide: null, tieBreakMethod: null, requiresRound2: false };
  }

  if (akaTotal !== aoTotal) {
    return {
      akaTotal,
      aoTotal,
      winnerSide: akaTotal > aoTotal ? 'aka' : 'ao',
      tieBreakMethod: null,
      requiresRound2: false,
    };
  }

  // Tie-Break 1: Full untrimmed sum across all entered judges
  const akaRawSum = Math.round(akaValid.reduce((a, b) => a + b, 0) * 10) / 10;
  const aoRawSum = Math.round(aoValid.reduce((a, b) => a + b, 0) * 10) / 10;
  if (akaRawSum !== aoRawSum) {
    return {
      akaTotal,
      aoTotal,
      winnerSide: akaRawSum > aoRawSum ? 'aka' : 'ao',
      tieBreakMethod: `Auto Tie-Break: Full Sum (${akaRawSum.toFixed(1)} vs ${aoRawSum.toFixed(1)})`,
      requiresRound2: false,
    };
  }

  // Tie-Break 2: Highest minimum judge score
  const akaMin = Math.min(...akaValid);
  const aoMin = Math.min(...aoValid);
  if (akaMin !== aoMin) {
    return {
      akaTotal,
      aoTotal,
      winnerSide: akaMin > aoMin ? 'aka' : 'ao',
      tieBreakMethod: `Auto Tie-Break: Low Score (${akaMin.toFixed(1)} vs ${aoMin.toFixed(1)})`,
      requiresRound2: false,
    };
  }

  // Tie-Break 3: Highest maximum judge score
  const akaMax = Math.max(...akaValid);
  const aoMax = Math.max(...aoValid);
  if (akaMax !== aoMax) {
    return {
      akaTotal,
      aoTotal,
      winnerSide: akaMax > aoMax ? 'aka' : 'ao',
      tieBreakMethod: `Auto Tie-Break: High Score (${akaMax.toFixed(1)} vs ${aoMax.toFixed(1)})`,
      requiresRound2: false,
    };
  }

  // All automatic tie-breakers are also tied -> Round 2 required
  return {
    akaTotal,
    aoTotal,
    winnerSide: null,
    tieBreakMethod: null,
    requiresRound2: true,
  };
}

export interface DivisionSeed {
  discipline: 'kata' | 'kumite';
  name: string;
  gender: Gender;
  minAge: number;
  maxAge: number;
  maxWeight: number;
  isTeam?: boolean;
  teamSize?: number;
}

export const WKF_STANDARD_DIVISIONS: DivisionSeed[] = [
  // Kata
  { discipline: 'kata', name: 'Children U10 Male Kata', gender: 'Male', minAge: 6, maxAge: 9, maxWeight: 0 },
  { discipline: 'kata', name: 'Children U10 Female Kata', gender: 'Female', minAge: 6, maxAge: 9, maxWeight: 0 },
  { discipline: 'kata', name: 'Youth U14 Male Kata', gender: 'Male', minAge: 10, maxAge: 13, maxWeight: 0 },
  { discipline: 'kata', name: 'Youth U14 Female Kata', gender: 'Female', minAge: 10, maxAge: 13, maxWeight: 0 },
  { discipline: 'kata', name: 'Cadet Male Kata (14-15)', gender: 'Male', minAge: 14, maxAge: 15, maxWeight: 0 },
  { discipline: 'kata', name: 'Cadet Female Kata (14-15)', gender: 'Female', minAge: 14, maxAge: 15, maxWeight: 0 },
  { discipline: 'kata', name: 'Junior Male Kata (16-17)', gender: 'Male', minAge: 16, maxAge: 17, maxWeight: 0 },
  { discipline: 'kata', name: 'Junior Female Kata (16-17)', gender: 'Female', minAge: 16, maxAge: 17, maxWeight: 0 },
  { discipline: 'kata', name: 'Senior Male Kata (18+)', gender: 'Male', minAge: 18, maxAge: 999, maxWeight: 0 },
  { discipline: 'kata', name: 'Senior Female Kata (18+)', gender: 'Female', minAge: 18, maxAge: 999, maxWeight: 0 },

  // Kumite - Youth
  { discipline: 'kumite', name: 'Youth Male Kumite -40kg', gender: 'Male', minAge: 10, maxAge: 13, maxWeight: 40 },
  { discipline: 'kumite', name: 'Youth Male Kumite -50kg', gender: 'Male', minAge: 10, maxAge: 13, maxWeight: 50 },
  { discipline: 'kumite', name: 'Youth Male Kumite +50kg', gender: 'Male', minAge: 10, maxAge: 13, maxWeight: 0 },
  { discipline: 'kumite', name: 'Youth Female Kumite -40kg', gender: 'Female', minAge: 10, maxAge: 13, maxWeight: 40 },
  { discipline: 'kumite', name: 'Youth Female Kumite +40kg', gender: 'Female', minAge: 10, maxAge: 13, maxWeight: 0 },

  // Kumite - Cadet (14-15)
  { discipline: 'kumite', name: 'Cadet Male Kumite -52kg', gender: 'Male', minAge: 14, maxAge: 15, maxWeight: 52 },
  { discipline: 'kumite', name: 'Cadet Male Kumite -57kg', gender: 'Male', minAge: 14, maxAge: 15, maxWeight: 57 },
  { discipline: 'kumite', name: 'Cadet Male Kumite -63kg', gender: 'Male', minAge: 14, maxAge: 15, maxWeight: 63 },
  { discipline: 'kumite', name: 'Cadet Male Kumite -70kg', gender: 'Male', minAge: 14, maxAge: 15, maxWeight: 70 },
  { discipline: 'kumite', name: 'Cadet Male Kumite +70kg', gender: 'Male', minAge: 14, maxAge: 15, maxWeight: 0 },
  { discipline: 'kumite', name: 'Cadet Female Kumite -47kg', gender: 'Female', minAge: 14, maxAge: 15, maxWeight: 47 },
  { discipline: 'kumite', name: 'Cadet Female Kumite -54kg', gender: 'Female', minAge: 14, maxAge: 15, maxWeight: 54 },
  { discipline: 'kumite', name: 'Cadet Female Kumite +54kg', gender: 'Female', minAge: 14, maxAge: 15, maxWeight: 0 },

  // Kumite - Junior (16-17)
  { discipline: 'kumite', name: 'Junior Male Kumite -55kg', gender: 'Male', minAge: 16, maxAge: 17, maxWeight: 55 },
  { discipline: 'kumite', name: 'Junior Male Kumite -61kg', gender: 'Male', minAge: 16, maxAge: 17, maxWeight: 61 },
  { discipline: 'kumite', name: 'Junior Male Kumite -68kg', gender: 'Male', minAge: 16, maxAge: 17, maxWeight: 68 },
  { discipline: 'kumite', name: 'Junior Male Kumite -76kg', gender: 'Male', minAge: 16, maxAge: 17, maxWeight: 76 },
  { discipline: 'kumite', name: 'Junior Male Kumite +76kg', gender: 'Male', minAge: 16, maxAge: 17, maxWeight: 0 },
  { discipline: 'kumite', name: 'Junior Female Kumite -48kg', gender: 'Female', minAge: 16, maxAge: 17, maxWeight: 48 },
  { discipline: 'kumite', name: 'Junior Female Kumite -53kg', gender: 'Female', minAge: 16, maxAge: 17, maxWeight: 53 },
  { discipline: 'kumite', name: 'Junior Female Kumite -59kg', gender: 'Female', minAge: 16, maxAge: 17, maxWeight: 59 },
  { discipline: 'kumite', name: 'Junior Female Kumite -66kg', gender: 'Female', minAge: 16, maxAge: 17, maxWeight: 66 },
  { discipline: 'kumite', name: 'Junior Female Kumite +66kg', gender: 'Female', minAge: 16, maxAge: 17, maxWeight: 0 },

  // Kumite - Senior (18+)
  { discipline: 'kumite', name: 'Senior Male Kumite -60kg', gender: 'Male', minAge: 18, maxAge: 999, maxWeight: 60 },
  { discipline: 'kumite', name: 'Senior Male Kumite -67kg', gender: 'Male', minAge: 18, maxAge: 999, maxWeight: 67 },
  { discipline: 'kumite', name: 'Senior Male Kumite -75kg', gender: 'Male', minAge: 18, maxAge: 999, maxWeight: 75 },
  { discipline: 'kumite', name: 'Senior Male Kumite -84kg', gender: 'Male', minAge: 18, maxAge: 999, maxWeight: 84 },
  { discipline: 'kumite', name: 'Senior Male Kumite +84kg', gender: 'Male', minAge: 18, maxAge: 999, maxWeight: 0 },
  { discipline: 'kumite', name: 'Senior Female Kumite -50kg', gender: 'Female', minAge: 18, maxAge: 999, maxWeight: 50 },
  { discipline: 'kumite', name: 'Senior Female Kumite -55kg', gender: 'Female', minAge: 18, maxAge: 999, maxWeight: 55 },
  { discipline: 'kumite', name: 'Senior Female Kumite -61kg', gender: 'Female', minAge: 18, maxAge: 999, maxWeight: 61 },
  { discipline: 'kumite', name: 'Senior Female Kumite -68kg', gender: 'Female', minAge: 18, maxAge: 999, maxWeight: 68 },
  { discipline: 'kumite', name: 'Senior Female Kumite +68kg', gender: 'Female', minAge: 18, maxAge: 999, maxWeight: 0 },

  // Team Kata (WKF 3-athlete synchronized squads)
  { discipline: 'kata', name: 'Cadet / Junior Male Team Kata (14-17)', gender: 'Male', minAge: 14, maxAge: 17, maxWeight: 0, isTeam: true, teamSize: 3 },
  { discipline: 'kata', name: 'Cadet / Junior Female Team Kata (14-17)', gender: 'Female', minAge: 14, maxAge: 17, maxWeight: 0, isTeam: true, teamSize: 3 },
  { discipline: 'kata', name: 'Senior Male Team Kata (18+)', gender: 'Male', minAge: 18, maxAge: 999, maxWeight: 0, isTeam: true, teamSize: 3 },
  { discipline: 'kata', name: 'Senior Female Team Kata (18+)', gender: 'Female', minAge: 18, maxAge: 999, maxWeight: 0, isTeam: true, teamSize: 3 },

  // Team Kumite (WKF 3 or 5-bout team matches)
  { discipline: 'kumite', name: 'Junior Male Team Kumite (16-17)', gender: 'Male', minAge: 16, maxAge: 17, maxWeight: 0, isTeam: true, teamSize: 3 },
  { discipline: 'kumite', name: 'Junior Female Team Kumite (16-17)', gender: 'Female', minAge: 16, maxAge: 17, maxWeight: 0, isTeam: true, teamSize: 3 },
  { discipline: 'kumite', name: 'Senior Male Team Kumite (18+)', gender: 'Male', minAge: 18, maxAge: 999, maxWeight: 0, isTeam: true, teamSize: 5 },
  { discipline: 'kumite', name: 'Senior Female Team Kumite (18+)', gender: 'Female', minAge: 18, maxAge: 999, maxWeight: 0, isTeam: true, teamSize: 3 },
];

export function getBoutLoser(aka: BoutCompetitor | null, ao: BoutCompetitor | null, winner: BoutCompetitor | null): BoutCompetitor | null {
  if (!winner) return null;
  if (aka && !aka.isBye && aka.id !== winner.id) return aka;
  if (ao && !ao.isBye && ao.id !== winner.id) return ao;
  return null;
}

export interface KataPoolEntryAnalysis {
  athleteId: string;
  rank: number;
  fullSum: number;
  minScore: number;
  maxScore: number;
  hasRound2: boolean;
  round2FullSum: number;
  round2MinScore: number;
  round2MaxScore: number;
  tieBreakReason: string | null;
  isUnresolvedTie: boolean;
  needsRound2: boolean;
}

export interface KataPoolStandingsAnalysis {
  rankedEntries: KataPoolScoreEntry[];
  byAthleteId: Record<string, KataPoolEntryAnalysis>;
  hasUnresolvedTies: boolean;
}

function getKataScoreMetrics(scores?: Array<number | null>): {
  validCount: number;
  trimmed: number;
  fullSum: number;
  min: number;
  max: number;
} {
  const valid = (scores ?? [])
    .slice(0, 5)
    .filter((s): s is number => typeof s === 'number' && !Number.isNaN(s));
  const trimmed = calcKataTotal(scores ?? []);
  const fullSum = Math.round(valid.reduce((a, b) => a + b, 0) * 10) / 10;
  const min = valid.length > 0 ? Math.min(...valid) : 0;
  const max = valid.length > 0 ? Math.max(...valid) : 0;
  return { validCount: valid.length, trimmed, fullSum, min, max };
}

function getKataR1TieKey(r1: ReturnType<typeof getKataScoreMetrics>): string {
  return `${r1.trimmed}|${r1.fullSum}|${r1.min}|${r1.max}`;
}

function compareKataPoolMetrics(
  a: { r1: ReturnType<typeof getKataScoreMetrics>; r2: ReturnType<typeof getKataScoreMetrics>; hasR2: boolean },
  b: { r1: ReturnType<typeof getKataScoreMetrics>; r2: ReturnType<typeof getKataScoreMetrics>; hasR2: boolean },
  allowR2Comparison = true,
): { diff: number; reason: string | null; exactTie: boolean } {
  if (b.r1.trimmed !== a.r1.trimmed) {
    return { diff: b.r1.trimmed - a.r1.trimmed, reason: null, exactTie: false };
  }
  if (b.r1.fullSum !== a.r1.fullSum) {
    return { diff: b.r1.fullSum - a.r1.fullSum, reason: 'Full Sum', exactTie: false };
  }
  if (b.r1.min !== a.r1.min) {
    return { diff: b.r1.min - a.r1.min, reason: 'Lowest Score', exactTie: false };
  }
  if (b.r1.max !== a.r1.max) {
    return { diff: b.r1.max - a.r1.max, reason: 'Highest Score', exactTie: false };
  }

  // Round 1 is completely identical (trimmed, fullSum, min, max all equal).
  // Do NOT break the tie until EVERY competitor in this tie group has entered Round 2.
  if (!allowR2Comparison) {
    return { diff: 0, reason: null, exactTie: true };
  }

  if (a.hasR2 && b.hasR2) {
    if (b.r2.trimmed !== a.r2.trimmed) {
      return { diff: b.r2.trimmed - a.r2.trimmed, reason: 'Round 2', exactTie: false };
    }
    if (b.r2.fullSum !== a.r2.fullSum) {
      return { diff: b.r2.fullSum - a.r2.fullSum, reason: 'R2 Full Sum', exactTie: false };
    }
    if (b.r2.min !== a.r2.min) {
      return { diff: b.r2.min - a.r2.min, reason: 'R2 Low Score', exactTie: false };
    }
    if (b.r2.max !== a.r2.max) {
      return { diff: b.r2.max - a.r2.max, reason: 'R2 High Score', exactTie: false };
    }
  }

  return { diff: 0, reason: null, exactTie: true };
}

export function analyzeKataPoolStandings(
  entries: KataPoolScoreEntry[],
): KataPoolStandingsAnalysis {
  const validEntries = entries.filter((e) => {
    const validCount = e.judgeScores.filter(
      (s): s is number => typeof s === 'number' && !Number.isNaN(s),
    ).length;
    return validCount >= 3 && e.totalScore > 0;
  });

  const metricById = new Map<
    string,
    {
      r1: ReturnType<typeof getKataScoreMetrics>;
      r2: ReturnType<typeof getKataScoreMetrics>;
      hasR2: boolean;
    }
  >();

  const r1Groups = new Map<string, string[]>();

  for (const e of validEntries) {
    const r1 = getKataScoreMetrics(e.judgeScores);
    const r2 = getKataScoreMetrics(e.round2JudgeScores);
    const hasR2 =
      r2.validCount >= 3 &&
      (typeof e.round2TotalScore === 'number' ? e.round2TotalScore > 0 : r2.trimmed > 0);
    metricById.set(e.athleteId, { r1, r2, hasR2 });

    const r1Key = getKataR1TieKey(r1);
    const group = r1Groups.get(r1Key) ?? [];
    group.push(e.athleteId);
    r1Groups.set(r1Key, group);
  }

  const r1GroupComplete = new Map<string, boolean>();
  for (const [key, ids] of r1Groups.entries()) {
    r1GroupComplete.set(
      key,
      ids.length <= 1 || ids.every((id) => Boolean(metricById.get(id)?.hasR2)),
    );
  }

  const rankedEntries = [...validEntries].sort((a, b) => {
    const ma = metricById.get(a.athleteId)!;
    const mb = metricById.get(b.athleteId)!;
    const r1Key = getKataR1TieKey(ma.r1);
    const allowR2 = Boolean(r1GroupComplete.get(r1Key));
    const cmp = compareKataPoolMetrics(ma, mb, allowR2);
    return cmp.diff !== 0 ? cmp.diff : a.name.localeCompare(b.name);
  });

  const byAthleteId: Record<string, KataPoolEntryAnalysis> = {};
  let hasUnresolvedTies = false;

  for (let i = 0; i < rankedEntries.length; i++) {
    const entry = rankedEntries[i];
    const m = metricById.get(entry.athleteId)!;
    const r1Key = getKataR1TieKey(m.r1);
    const allowR2 = Boolean(r1GroupComplete.get(r1Key));
    const prev = i > 0 ? rankedEntries[i - 1] : null;
    const next = i < rankedEntries.length - 1 ? rankedEntries[i + 1] : null;
    const prevM = prev ? metricById.get(prev.athleteId)! : null;
    const nextM = next ? metricById.get(next.athleteId)! : null;

    let rank = i + 1;
    let isUnresolvedTie = false;
    let needsRound2 = false;
    let tieBreakReason: string | null = null;

    if (prevM) {
      const cmpPrev = compareKataPoolMetrics(prevM, m, allowR2);
      if (cmpPrev.exactTie) {
        isUnresolvedTie = true;
        rank = byAthleteId[prev!.athleteId].rank;
        needsRound2 = true;
      } else if (prevM.r1.trimmed === m.r1.trimmed && cmpPrev.reason) {
        tieBreakReason = cmpPrev.reason;
      }
    }

    if (nextM) {
      const cmpNext = compareKataPoolMetrics(m, nextM, allowR2);
      if (cmpNext.exactTie) {
        isUnresolvedTie = true;
        needsRound2 = true;
      } else if (!tieBreakReason && m.r1.trimmed === nextM.r1.trimmed && cmpNext.reason) {
        tieBreakReason = cmpNext.reason;
      }
    }

    if (isUnresolvedTie) {
      hasUnresolvedTies = true;
    }

    byAthleteId[entry.athleteId] = {
      athleteId: entry.athleteId,
      rank,
      fullSum: m.r1.fullSum,
      minScore: m.r1.min,
      maxScore: m.r1.max,
      hasRound2: m.hasR2,
      round2FullSum: m.r2.fullSum,
      round2MinScore: m.r2.min,
      round2MaxScore: m.r2.max,
      tieBreakReason,
      isUnresolvedTie,
      needsRound2,
    };
  }

  return { rankedEntries, byAthleteId, hasUnresolvedTies };
}

export function rankKataPoolEntries(entries: KataPoolScoreEntry[]): KataPoolScoreEntry[] {
  return analyzeKataPoolStandings(entries).rankedEntries;
}

export function computeKataPoolPodium(entries: KataPoolScoreEntry[]): PodiumSlots {
  const ranked = rankKataPoolEntries(entries);
  const toComp = (e?: KataPoolScoreEntry): BoutCompetitor | null =>
    e ? { id: e.athleteId, name: e.name, dojo: e.dojo } : null;

  return {
    gold: toComp(ranked[0]),
    silver: toComp(ranked[1]),
    bronze1: toComp(ranked[2]),
    bronze2: null,
    fourth: toComp(ranked[3]),
  };
}

export interface RepechagePoolEntry {
  round: number;
  roundLabel: string;
  boutNumber: number;
  competitor: BoutCompetitor;
}

export interface RepechagePoolResult {
  side: 'A' | 'B';
  finalist: BoutCompetitor | null;
  losersInOrder: RepechagePoolEntry[];
  bronzeMatch: {
    aka: BoutCompetitor | null;
    ao: BoutCompetitor | null;
    winner: BoutCompetitor | null;
  } | null;
}

export interface BracketRepechageSummary {
  enabled: boolean;
  poolA: RepechagePoolResult;
  poolB: RepechagePoolResult;
}

function getPoolRoundName(roundIdx: number, totalRounds: number): string {
  const fromEnd = totalRounds - roundIdx;
  if (fromEnd === 1) return 'Final';
  if (fromEnd === 2) return 'Semifinal';
  if (fromEnd === 3) return 'Quarterfinal';
  return `Round ${roundIdx + 1}`;
}

function traceFinalistLosers(
  bracket: Bracket,
  side: 'A' | 'B',
  finalist: BoutCompetitor | null,
): RepechagePoolResult {
  if (!finalist || finalist.isBye || bracket.rounds.length < 2) {
    return { side, finalist, losersInOrder: [], bronzeMatch: null };
  }

  const totalRounds = bracket.rounds.length;
  const losersInOrder: RepechagePoolEntry[] = [];

  for (let rIdx = 0; rIdx < totalRounds - 1; rIdx++) {
    const round = bracket.rounds[rIdx];
    for (const bout of round) {
      if (bout.isBye || !bout.winner || bout.winner.id !== finalist.id) continue;
      const loser = getBoutLoser(bout.aka, bout.ao, bout.winner);
      if (loser && !loser.isBye) {
        losersInOrder.push({
          round: rIdx + 1,
          roundLabel: getPoolRoundName(rIdx, totalRounds),
          boutNumber: bout.number,
          competitor: loser,
        });
      }
    }
  }

  const bronzeMatch =
    losersInOrder.length >= 2
      ? {
          aka: losersInOrder[losersInOrder.length - 2].competitor,
          ao: losersInOrder[losersInOrder.length - 1].competitor,
          winner: null,
        }
      : losersInOrder.length === 1
        ? {
            aka: losersInOrder[0].competitor,
            ao: null,
            winner: null,
          }
        : null;

  return { side, finalist, losersInOrder, bronzeMatch };
}

/**
 * Computes WKF Repechage A and Repechage B pools from the main single-elimination tree.
 * Pool A feeds the Final's AKA side; Pool B feeds the Final's AO side.
 */
export function computeRepechagePools(
  bracket: Bracket,
  defaultRepechageEnabled = true,
): BracketRepechageSummary {
  const isKataPool = bracket.discipline === 'kata' && (bracket.kataMode ?? 'pool') === 'pool';
  const enabled =
    !isKataPool &&
    (typeof bracket.repechageEnabled === 'boolean'
      ? bracket.repechageEnabled
      : defaultRepechageEnabled);

  if (!enabled || bracket.rounds.length < 2) {
    return {
      enabled: false,
      poolA: { side: 'A', finalist: null, losersInOrder: [], bronzeMatch: null },
      poolB: { side: 'B', finalist: null, losersInOrder: [], bronzeMatch: null },
    };
  }

  const finalRound = bracket.rounds[bracket.rounds.length - 1] ?? [];
  const finalBout = finalRound.find((b) => !b.isThirdPlace) ?? finalRound[0];
  const finalistA = finalBout?.aka && !finalBout.aka.isBye ? finalBout.aka : null;
  const finalistB = finalBout?.ao && !finalBout.ao.isBye ? finalBout.ao : null;

  return {
    enabled: true,
    poolA: traceFinalistLosers(bracket, 'A', finalistA),
    poolB: traceFinalistLosers(bracket, 'B', finalistB),
  };
}

export function computeBracketPodium(bracket: Bracket): PodiumSlots {
  const isKataPool = bracket.discipline === 'kata' && (bracket.kataMode ?? 'pool') === 'pool';

  let gold: BoutCompetitor | null = bracket.champion ?? null;
  let silver: BoutCompetitor | null = null;
  let bronze1: BoutCompetitor | null = null;
  let bronze2: BoutCompetitor | null = null;
  let fourth: BoutCompetitor | null = null;

  if (isKataPool) {
    const poolPodium = computeKataPoolPodium(Object.values(bracket.kataPoolScores ?? {}));
    gold = poolPodium.gold ?? gold;
    silver = poolPodium.silver;
    bronze1 = poolPodium.bronze1;
    bronze2 = null;
    fourth = poolPodium.fourth ?? null;
  } else {
    const rounds = bracket.rounds;
    const finalRound = rounds.length >= 1 ? rounds[rounds.length - 1] : [];
    const finalBout = finalRound.find((b) => !b.isThirdPlace) ?? finalRound[0];
    const thirdPlaceBout = finalRound.find((b) => Boolean(b.isThirdPlace)) ?? null;

    if (finalBout && finalBout.winner) {
      gold = finalBout.winner;
      silver = getBoutLoser(finalBout.aka, finalBout.ao, finalBout.winner);
    }

    if (thirdPlaceBout) {
      if (thirdPlaceBout.winner) {
        bronze1 = thirdPlaceBout.winner;
        fourth = getBoutLoser(thirdPlaceBout.aka, thirdPlaceBout.ao, thirdPlaceBout.winner);
      }
    } else if (rounds.length >= 2) {
      // Both WKF repechage (2 pools -> 2 bronzes) and straight KO (shared bronze)
      // award two bronze medals from the two halves.
      const semiRound = rounds[rounds.length - 2];
      const sf0 = semiRound[0];
      const sf1 = semiRound[1];
      if (sf0 && !sf0.isBye && sf0.winner) {
        bronze1 = getBoutLoser(sf0.aka, sf0.ao, sf0.winner);
      }
      if (sf1 && !sf1.isBye && sf1.winner) {
        bronze2 = getBoutLoser(sf1.aka, sf1.ao, sf1.winner);
      }
    }
  }

  const overrides = bracket.podiumOverrides;
  if (!overrides) {
    return { gold, silver, bronze1, bronze2, fourth };
  }

  return {
    gold: overrides.gold !== undefined ? overrides.gold : gold,
    silver: overrides.silver !== undefined ? overrides.silver : silver,
    bronze1: overrides.bronze1 !== undefined ? overrides.bronze1 : bronze1,
    bronze2: overrides.bronze2 !== undefined ? overrides.bronze2 : bronze2,
    fourth: overrides.fourth !== undefined ? overrides.fourth : fourth,
  };
}

export interface DojoMedalRow {
  dojo: string;
  gold: number;
  silver: number;
  bronze: number;
  total: number;
  points: number;
}

export function computeDojoMedalTally(brackets: Bracket[]): DojoMedalRow[] {
  const map = new Map<string, DojoMedalRow>();

  const bump = (competitor: BoutCompetitor | null, medal: 'gold' | 'silver' | 'bronze') => {
    if (!competitor || competitor.isBye || !competitor.dojo?.trim()) return;
    const dojo = competitor.dojo.trim();
    const row = map.get(dojo) ?? { dojo, gold: 0, silver: 0, bronze: 0, total: 0, points: 0 };
    row[medal] += 1;
    row.total += 1;
    row.points = row.gold * 3 + row.silver * 2 + row.bronze * 1;
    map.set(dojo, row);
  };

  for (const br of brackets) {
    const podium = computeBracketPodium(br);
    bump(podium.gold, 'gold');
    bump(podium.silver, 'silver');
    bump(podium.bronze1, 'bronze');
    bump(podium.bronze2, 'bronze');
  }

  return Array.from(map.values()).sort(
    (a, b) =>
      b.gold - a.gold ||
      b.silver - a.silver ||
      b.bronze - a.bronze ||
      a.dojo.localeCompare(b.dojo),
  );
}

export interface DojoSeparatedRound1Slot<T> {
  aka: T;
  ao: T | null;
  isBye: boolean;
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildDyadicSlotOrder(slotCount: number): number[] {
  if (slotCount <= 1) return [0];
  const bits = Math.round(Math.log2(slotCount));
  const bitReverse = (n: number) => {
    let rev = 0;
    for (let b = 0; b < bits; b++) {
      rev = (rev << 1) | ((n >> b) & 1);
    }
    return rev;
  };
  return Array.from({ length: slotCount }, (_, i) => bitReverse(i));
}

function meetingRoundInBracket(posA: number, posB: number): number {
  if (posA === posB) return 0;
  return Math.floor(Math.log2(posA ^ posB)) + 1;
}

/**
 * Places athletes into balanced power-of-2 Round 1 bracket slots while maximizing
 * bracket tree separation between teammates from the same dojo/club so they do not
 * eliminate each other in Round 1 (and pushing later collisions as deep as possible).
 */
export function buildDojoSeparatedRound1<T extends { dojo: string }>(
  athletes: T[],
): Array<DojoSeparatedRound1Slot<T>> {
  if (athletes.length === 0) return [];
  const bracketSize = Math.max(2, Math.pow(2, Math.ceil(Math.log2(athletes.length))));
  const slotCount = bracketSize / 2;
  const byeCount = bracketSize - athletes.length;

  // Distribute BYEs evenly across Top Half, Bottom Half, and Quarters
  const dyadicSlots = buildDyadicSlotOrder(slotCount);
  const byeSlotSet = new Set<number>(dyadicSlots.slice(0, byeCount));

  // Build list of active leaf positions (0..bracketSize-1)
  // For a BYE slot s: only position 2*s is active (ao is BYE).
  // For a regular match slot s: both 2*s (aka) and 2*s+1 (ao) are active.
  const activePositions: number[] = [];
  for (let s = 0; s < slotCount; s++) {
    activePositions.push(s * 2);
    if (!byeSlotSet.has(s)) {
      activePositions.push(s * 2 + 1);
    }
  }

  // Group athletes by normalized dojo; named dojos sorted largest-first before unbranded/independent entries
  const namedGroups = new Map<string, T[]>();
  const independentAthletes: T[] = [];

  for (const athlete of shuffleArray(athletes)) {
    const norm = (athlete.dojo ?? '').trim().toLowerCase();
    if (!norm || norm === 'independent' || norm === 'none' || norm === '-' || norm === '—') {
      independentAthletes.push(athlete);
    } else {
      const list = namedGroups.get(norm) ?? [];
      list.push(athlete);
      namedGroups.set(norm, list);
    }
  }

  const orderedGroups = Array.from(namedGroups.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .map(([key, members]) => ({ key, members }));

  if (independentAthletes.length > 0) {
    // Treat each independent athlete individually so they don't displace real dojos
    independentAthletes.forEach((a, idx) => {
      orderedGroups.push({ key: `__ind_${idx}`, members: [a] });
    });
  }

  const positionToAthlete = new Map<number, T>();
  const placedPositionsByDojo = new Map<string, number[]>();
  const availablePositions = new Set<number>(activePositions);

  // Also track spread order preference so singletons disperse evenly across halves
  const spreadPriority = new Map<number, number>();
  const fullBitOrder = buildDyadicSlotOrder(bracketSize);
  fullBitOrder.forEach((pos, rank) => spreadPriority.set(pos, rank));

  for (const group of orderedGroups) {
    const dojoPlaced: number[] = placedPositionsByDojo.get(group.key) ?? [];

    for (const athlete of group.members) {
      let bestPos = -1;
      let bestScore = -Infinity;

      // Randomize candidate tie-breaking slightly while honoring tree distance
      const candidates = shuffleArray(Array.from(availablePositions));
      for (const pos of candidates) {
        let minRound = 999;
        let sumRound = 0;
        if (dojoPlaced.length > 0) {
          for (const prevPos of dojoPlaced) {
            const mr = meetingRoundInBracket(pos, prevPos);
            if (mr < minRound) minRound = mr;
            sumRound += mr;
          }
        }
        // Heavily prioritize avoiding Round 1 (mr=1), then Round 2 (mr=2), etc.
        // Secondary tie-breaker: total meeting distance sum, then balanced tree spread, then prefer BYE/AKA slots evenly
        const spreadBonus = (bracketSize - (spreadPriority.get(pos) ?? 0)) * 0.001;
        const score =
          dojoPlaced.length === 0
            ? spreadBonus
            : minRound * 10000 + sumRound * 10 + spreadBonus;

        if (score > bestScore) {
          bestScore = score;
          bestPos = pos;
        }
      }

      if (bestPos !== -1) {
        availablePositions.delete(bestPos);
        positionToAthlete.set(bestPos, athlete);
        dojoPlaced.push(bestPos);
      }
    }

    placedPositionsByDojo.set(group.key, dojoPlaced);
  }

  const slots: Array<DojoSeparatedRound1Slot<T>> = [];
  for (let s = 0; s < slotCount; s++) {
    const isBye = byeSlotSet.has(s);
    const aka = positionToAthlete.get(s * 2)!;
    const ao = isBye ? null : (positionToAthlete.get(s * 2 + 1) ?? null);
    slots.push({ aka, ao, isBye: isBye || ao === null });
  }
  return slots;
}

/**
 * Places athletes into balanced power-of-2 Round 1 bracket slots using pure random
 * shuffle without prioritizing same-dojo separation (used when Same-Dojo Separation is OFF).
 */
export function buildRandomRound1<T>(
  athletes: T[],
): Array<DojoSeparatedRound1Slot<T>> {
  if (athletes.length === 0) return [];
  const bracketSize = Math.max(2, Math.pow(2, Math.ceil(Math.log2(athletes.length))));
  const slotCount = bracketSize / 2;
  const byeCount = bracketSize - athletes.length;

  const dyadicSlots = buildDyadicSlotOrder(slotCount);
  const byeSlotSet = new Set<number>(dyadicSlots.slice(0, byeCount));

  const shuffled = shuffleArray(athletes);
  let cursor = 0;
  const slots: Array<DojoSeparatedRound1Slot<T>> = [];

  for (let s = 0; s < slotCount; s++) {
    const isBye = byeSlotSet.has(s);
    const aka = shuffled[cursor++];
    const ao = isBye ? null : (shuffled[cursor++] ?? null);
    slots.push({ aka, ao, isBye: isBye || ao === null });
  }
  return slots;
}

