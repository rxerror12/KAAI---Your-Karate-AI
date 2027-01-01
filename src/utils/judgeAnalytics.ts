import type { BoutSide, JudgeSlot } from '../types';
import { loadAppSettings } from './appSettings';
import { normalizeMatNumber, safeFirestoreSegment } from './judgeSync';

export const JUDGE_ANALYTICS_STORAGE_KEY = 'kaai_judge_analytics_v1';
const MAX_LOCAL_EVENTS = 500;

export interface JudgeAnalyticsEvent {
  id: string;
  kind: 'kumite_consensus' | 'kumite_call' | 'kata_scores' | 'kata_flags';
  matNumber: string;
  divisionName: string;
  boutId: string | null;
  competitorLabel: string;
  timestamp: number;
  // Kumite fields
  side?: BoutSide;
  points?: 1 | 2 | 3 | null;
  isPenalty?: boolean;
  outcome?: 'consensus' | 'confirmed' | 'rejected';
  judgeSlots?: JudgeSlot[];
  /** Reaction lag in ms relative to the earliest matching judge tap in the consensus cluster. */
  reactionLagMsByJudge?: Partial<Record<JudgeSlot, number>>;
  consensusSpreadMs?: number;
  // Kata fields (indices 0..4 map to J1..J5)
  kataScores?: Array<number | null>;
  kataTotal?: number;
  kataSide?: BoutSide | 'pool';
  kataFlags?: Array<BoutSide | null>;
  kataWinner?: BoutSide | null;
}

export interface JudgeSlotCalibration {
  judgeSlot: JudgeSlot;
  kumiteCalls: number;
  consensusMatches: number;
  consensusRatePct: number | null;
  avgReactionLagMs: number | null;
  akaCalls: number;
  aoCalls: number;
  sideBiasPct: number; // positive = leans Aka, negative = leans Ao
  sideBiasLabel: 'Balanced' | 'Slight Aka Lean' | 'Slight Ao Lean' | 'Aka Bias Alert' | 'Ao Bias Alert';
  kataCount: number;
  avgKataDeviation: number | null; // positive = runs higher than panel median
  kataDroppedCount: number;
  kataDropRatePct: number | null;
  kataBiasLabel: 'Balanced' | 'Runs High' | 'Runs Low' | 'Insufficient Data';
  flagVotes: number;
  flagMajorityMatches: number;
}

export interface JudgeCalibrationSummary {
  totalEvents: number;
  totalConsensusEvents: number;
  avgConsensusSpreadMs: number | null;
  avgKataSpread: number | null;
  overallConsistencyScore: number | null;
  alertCount: number;
  byJudge: JudgeSlotCalibration[];
}

function readLocalEvents(): JudgeAnalyticsEvent[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(JUDGE_ANALYTICS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as JudgeAnalyticsEvent[]) : [];
  } catch {
    return [];
  }
}

function writeLocalEvents(events: JudgeAnalyticsEvent[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      JUDGE_ANALYTICS_STORAGE_KEY,
      JSON.stringify(events.slice(0, MAX_LOCAL_EVENTS)),
    );
  } catch {
    // ignore quota errors
  }
}

export function loadLocalJudgeAnalytics(): JudgeAnalyticsEvent[] {
  return readLocalEvents().sort((a, b) => b.timestamp - a.timestamp);
}

export async function recordJudgeAnalyticsEvent(
  event: Omit<JudgeAnalyticsEvent, 'id' | 'timestamp'> & { id?: string; timestamp?: number },
  cloud?: { ownerUid?: string | null; tournamentId?: string | null },
): Promise<JudgeAnalyticsEvent | null> {
  if (!loadAppSettings().judgeAnalyticsEnabled) {
    return null;
  }
  const timestamp = event.timestamp ?? Date.now();
  const id =
    event.id ??
    `ja_${timestamp}_${Math.random().toString(36).slice(2, 8)}`;
  const matNumber = normalizeMatNumber(event.matNumber);

  const normalized: JudgeAnalyticsEvent = {
    ...event,
    id: safeFirestoreSegment(id, `ja_${timestamp}`),
    matNumber,
    divisionName: String(event.divisionName ?? '').slice(0, 120),
    competitorLabel: String(event.competitorLabel ?? '').slice(0, 120),
    timestamp,
  };

  const existing = readLocalEvents().filter((e) => e.id !== normalized.id);
  writeLocalEvents([normalized, ...existing].slice(0, MAX_LOCAL_EVENTS));

  return normalized;
}

export function subscribeJudgeAnalytics(
  _ownerUid: string | null | undefined,
  _tournamentIdRaw: string | null | undefined,
  onUpdate: (events: JudgeAnalyticsEvent[]) => void,
): () => void {
  onUpdate(loadLocalJudgeAnalytics());
  if (typeof window === 'undefined') {
    return () => {};
  }
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === JUDGE_ANALYTICS_STORAGE_KEY) {
      onUpdate(loadLocalJudgeAnalytics());
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener('storage', onStorage);
  };
}

export async function clearJudgeAnalytics(
  _ownerUid: string | null | undefined,
  _tournamentIdRaw: string | null | undefined,
  _events: JudgeAnalyticsEvent[],
): Promise<void> {
  writeLocalEvents([]);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function computeJudgeCalibrationSummary(
  events: JudgeAnalyticsEvent[],
  matFilter: string = 'all',
): JudgeCalibrationSummary {
  const scoped =
    matFilter === 'all'
      ? events
      : events.filter((e) => normalizeMatNumber(e.matNumber) === normalizeMatNumber(matFilter));

  const slots: JudgeSlot[] = [1, 2, 3, 4, 5];
  const accumulators = new Map<
    JudgeSlot,
    {
      kumiteCalls: number;
      consensusMatches: number;
      lagSamples: number[];
      akaCalls: number;
      aoCalls: number;
      kataDevs: number[];
      kataDropped: number;
      flagVotes: number;
      flagMajorityMatches: number;
    }
  >();

  for (const s of slots) {
    accumulators.set(s, {
      kumiteCalls: 0,
      consensusMatches: 0,
      lagSamples: [],
      akaCalls: 0,
      aoCalls: 0,
      kataDevs: [],
      kataDropped: 0,
      flagVotes: 0,
      flagMajorityMatches: 0,
    });
  }

  let totalConsensusEvents = 0;
  const consensusSpreads: number[] = [];
  const kataSpreads: number[] = [];

  for (const ev of scoped) {
    if (ev.kind === 'kumite_consensus') {
      totalConsensusEvents += 1;
      if (typeof ev.consensusSpreadMs === 'number' && Number.isFinite(ev.consensusSpreadMs)) {
        consensusSpreads.push(Math.max(0, ev.consensusSpreadMs));
      }
      const evSlots = ev.judgeSlots ?? [];
      for (const s of evSlots) {
        const acc = accumulators.get(s);
        if (!acc) continue;
        acc.kumiteCalls += 1;
        acc.consensusMatches += 1;
        if (ev.side === 'aka') acc.akaCalls += 1;
        else if (ev.side === 'ao') acc.aoCalls += 1;
        const lag = ev.reactionLagMsByJudge?.[s];
        if (typeof lag === 'number' && Number.isFinite(lag)) {
          acc.lagSamples.push(Math.max(0, lag));
        }
      }
    } else if (ev.kind === 'kumite_call') {
      const evSlots = ev.judgeSlots ?? [];
      for (const s of evSlots) {
        const acc = accumulators.get(s);
        if (!acc) continue;
        acc.kumiteCalls += 1;
        if (ev.outcome === 'confirmed') acc.consensusMatches += 1;
        if (ev.side === 'aka') acc.akaCalls += 1;
        else if (ev.side === 'ao') acc.aoCalls += 1;
      }
    } else if (ev.kind === 'kata_scores' && Array.isArray(ev.kataScores)) {
      const validPairs = ev.kataScores
        .slice(0, 5)
        .map((score, idx) => ({ score, slot: (idx + 1) as JudgeSlot }))
        .filter((p): p is { score: number; slot: JudgeSlot } => typeof p.score === 'number' && Number.isFinite(p.score));

      if (validPairs.length >= 3) {
        const scores = validPairs.map((p) => p.score);
        const med = median(scores);
        const minScore = Math.min(...scores);
        const maxScore = Math.max(...scores);
        kataSpreads.push(Math.round((maxScore - minScore) * 100) / 100);

        let droppedMinSlot: JudgeSlot | null = null;
        let droppedMaxSlot: JudgeSlot | null = null;
        if (validPairs.length >= 5) {
          droppedMinSlot = validPairs.find((p) => p.score === minScore)?.slot ?? null;
          droppedMaxSlot = [...validPairs].reverse().find((p) => p.score === maxScore)?.slot ?? null;
        }

        for (const p of validPairs) {
          const acc = accumulators.get(p.slot);
          if (!acc) continue;
          acc.kataDevs.push(p.score - med);
          if (p.slot === droppedMinSlot || p.slot === droppedMaxSlot) {
            acc.kataDropped += 1;
          }
        }
      }
    } else if (ev.kind === 'kata_flags' && Array.isArray(ev.kataFlags)) {
      ev.kataFlags.slice(0, 5).forEach((vote, idx) => {
        if (vote !== 'aka' && vote !== 'ao') return;
        const acc = accumulators.get((idx + 1) as JudgeSlot);
        if (!acc) return;
        acc.flagVotes += 1;
        if (vote === 'aka') acc.akaCalls += 1;
        else acc.aoCalls += 1;
        if (ev.kataWinner && vote === ev.kataWinner) {
          acc.flagMajorityMatches += 1;
        }
      });
    }
  }

  let alertCount = 0;

  const byJudge: JudgeSlotCalibration[] = slots.map((slot) => {
    const acc = accumulators.get(slot)!;
    const totalSideCalls = acc.akaCalls + acc.aoCalls;
    const sideBiasPct =
      totalSideCalls >= 3
        ? Math.round(((acc.akaCalls - acc.aoCalls) / totalSideCalls) * 100)
        : 0;

    let sideBiasLabel: JudgeSlotCalibration['sideBiasLabel'] = 'Balanced';
    if (totalSideCalls >= 5 && Math.abs(sideBiasPct) >= 40) {
      sideBiasLabel = sideBiasPct > 0 ? 'Aka Bias Alert' : 'Ao Bias Alert';
      alertCount += 1;
    } else if (totalSideCalls >= 4 && Math.abs(sideBiasPct) >= 25) {
      sideBiasLabel = sideBiasPct > 0 ? 'Slight Aka Lean' : 'Slight Ao Lean';
    }

    const avgKataDeviation =
      acc.kataDevs.length > 0
        ? Math.round((acc.kataDevs.reduce((a, b) => a + b, 0) / acc.kataDevs.length) * 100) / 100
        : null;

    let kataBiasLabel: JudgeSlotCalibration['kataBiasLabel'] = 'Insufficient Data';
    if (acc.kataDevs.length >= 2 && avgKataDeviation !== null) {
      if (avgKataDeviation >= 0.2) {
        kataBiasLabel = 'Runs High';
        alertCount += 1;
      } else if (avgKataDeviation <= -0.2) {
        kataBiasLabel = 'Runs Low';
        alertCount += 1;
      } else {
        kataBiasLabel = 'Balanced';
      }
    }

    const consensusRatePct =
      acc.kumiteCalls > 0
        ? Math.round((acc.consensusMatches / acc.kumiteCalls) * 100)
        : null;
    const avgReactionLagMs =
      acc.lagSamples.length > 0
        ? Math.round(acc.lagSamples.reduce((a, b) => a + b, 0) / acc.lagSamples.length)
        : null;
    const kataDropRatePct =
      acc.kataDevs.length > 0
        ? Math.round((acc.kataDropped / acc.kataDevs.length) * 100)
        : null;

    return {
      judgeSlot: slot,
      kumiteCalls: acc.kumiteCalls,
      consensusMatches: acc.consensusMatches,
      consensusRatePct,
      avgReactionLagMs,
      akaCalls: acc.akaCalls,
      aoCalls: acc.aoCalls,
      sideBiasPct,
      sideBiasLabel,
      kataCount: acc.kataDevs.length,
      avgKataDeviation,
      kataDroppedCount: acc.kataDropped,
      kataDropRatePct,
      kataBiasLabel,
      flagVotes: acc.flagVotes,
      flagMajorityMatches: acc.flagMajorityMatches,
    };
  });

  const avgConsensusSpreadMs =
    consensusSpreads.length > 0
      ? Math.round(consensusSpreads.reduce((a, b) => a + b, 0) / consensusSpreads.length)
      : null;

  const avgKataSpread =
    kataSpreads.length > 0
      ? Math.round((kataSpreads.reduce((a, b) => a + b, 0) / kataSpreads.length) * 100) / 100
      : null;

  // Composite consistency score (0-100) combining consensus agreement, reaction speed, and Kata spread
  const scoreComponents: number[] = [];
  const activeRates = byJudge.map((j) => j.consensusRatePct).filter((v): v is number => v !== null);
  if (activeRates.length > 0) {
    scoreComponents.push(activeRates.reduce((a, b) => a + b, 0) / activeRates.length);
  }
  if (avgConsensusSpreadMs !== null) {
    scoreComponents.push(Math.max(40, Math.min(100, 100 - (avgConsensusSpreadMs / 2000) * 40)));
  }
  if (avgKataSpread !== null) {
    scoreComponents.push(Math.max(30, Math.min(100, 100 - avgKataSpread * 45)));
  }

  const overallConsistencyScore =
    scoreComponents.length > 0
      ? Math.round(scoreComponents.reduce((a, b) => a + b, 0) / scoreComponents.length)
      : null;

  return {
    totalEvents: scoped.length,
    totalConsensusEvents,
    avgConsensusSpreadMs,
    avgKataSpread,
    overallConsistencyScore,
    alertCount,
    byJudge,
  };
}

export function exportJudgeReportCsv(summary: JudgeCalibrationSummary): string {
  const header = [
    'Judge',
    'Kumite Calls',
    'Consensus Matches',
    'Consensus Rate %',
    'Avg Reaction Lag (ms)',
    'Aka Calls',
    'Ao Calls',
    'Side Bias %',
    'Side Bias Status',
    'Kata Evaluations',
    'Avg Kata Deviation',
    'Kata Drop Rate %',
    'Kata Status',
    'Flag Votes',
    'Flag Majority Matches',
  ].join(',');

  const rows = summary.byJudge.map((j) =>
    [
      `J${j.judgeSlot}`,
      j.kumiteCalls,
      j.consensusMatches,
      j.consensusRatePct ?? '',
      j.avgReactionLagMs ?? '',
      j.akaCalls,
      j.aoCalls,
      j.sideBiasPct,
      `"${j.sideBiasLabel}"`,
      j.kataCount,
      j.avgKataDeviation !== null ? j.avgKataDeviation.toFixed(2) : '',
      j.kataDropRatePct ?? '',
      `"${j.kataBiasLabel}"`,
      j.flagVotes,
      j.flagMajorityMatches,
    ].join(','),
  );

  return [header, ...rows].join('\n');
}
