import { useEffect, useRef, useState } from 'react';
import { Award, ExternalLink, Flag, Monitor, RotateCw, Tablet, Trophy, X } from 'lucide-react';
import type { Bout, BoutSide, JudgeKataInput } from '../types';
import {
  getArenaSpectatorHref,
  openArenaSpectatorWindow,
  publishLiveArena,
} from '../utils/arenaSync';
import { playTimeUpBuzzer, warmUpAudioContext } from '../utils/audio';
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import {
  calcTrimmedKataTotal,
  clearFirestoreJudgeScoresForMat,
  judgeDocsToKataInputs,
  normalizeMatNumber,
  publishActiveMatSession,
  subscribeFirestoreJudgeScores,
} from '../utils/judgeSync';
import { recordJudgeAnalyticsEvent } from '../utils/judgeAnalytics';
import { resolveKataOutcome } from '../utils/tournament';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';
import { ArenaDisplayModal } from './ArenaDisplayModal';

interface KataScoreModalProps {
  bout: Bout | null;
  divisionName: string;
  roundLabel?: string;
  defaultJudgingSystem?: 'scoring' | 'flags';
  judgeKeypadsEnabled?: boolean;
  tatami?: string | null;
  onClose: () => void;
  onStartTieBreakRound?: (boutId: string, round: number) => Promise<void>;
  onDeclareKiken?: (boutId: string, winnerSide: BoutSide, reason: string) => Promise<void>;
  onSubmit: (
    boutId: string,
    akaScores: Array<number | null>,
    aoScores: Array<number | null>,
    options?: {
      tieBreakRound?: number;
      hanteiWinner?: BoutSide;
      judgingSystem?: 'scoring' | 'flags';
      flagScores?: { aka: number; ao: number };
      winReason?: string;
    },
  ) => Promise<void>;
}

function parseWkfScore(val: string): number | null {
  const clean = val.trim();
  if (!clean) return null;
  const num = parseFloat(clean);
  if (Number.isNaN(num)) return null;

  if (!clean.includes('.') && /^\d{2}$/.test(clean)) {
    return Math.round(Math.max(0, Math.min(10, num / 10)) * 10) / 10;
  }
  return Math.round(Math.max(0, Math.min(10, num)) * 10) / 10;
}

function parseJudgeList(list: string[]): Array<number | null> {
  return list.map(parseWkfScore);
}

function getDroppedIndices(scores: Array<number | null>): Set<number> {
  const validPairs = scores
    .map((val, idx) => ({ val, idx }))
    .filter((p): p is { val: number; idx: number } => p.val !== null);
  if (validPairs.length < 5) return new Set<number>();

  let minIdx = validPairs[0].idx;
  let maxIdx = validPairs[0].idx;
  let minVal = validPairs[0].val;
  let maxVal = validPairs[0].val;
  for (const p of validPairs) {
    if (p.val < minVal) {
      minVal = p.val;
      minIdx = p.idx;
    }
    if (p.val > maxVal) {
      maxVal = p.val;
      maxIdx = p.idx;
    }
  }
  if (minIdx === maxIdx) {
    return new Set<number>([0, 4]);
  }
  return new Set<number>([minIdx, maxIdx]);
}

export function KataScoreModal({
  bout,
  divisionName,
  roundLabel,
  defaultJudgingSystem = 'scoring',
  judgeKeypadsEnabled = false,
  tatami,
  onClose,
  onStartTieBreakRound,
  onDeclareKiken,
  onSubmit,
}: KataScoreModalProps) {
  // System mode: Point Scoring (default) vs WKF Flag System
  const [judgingSystem, setJudgingSystem] = useState<'scoring' | 'flags'>(defaultJudgingSystem);
  const [flagJudgeCount, setFlagJudgeCount] = useState<3 | 5>(5);
  const [judgeFlags, setJudgeFlags] = useState<Array<BoutSide | null>>(Array(5).fill(null));

  const [akaInputs, setAkaInputs] = useState<string[]>(Array(5).fill(''));
  const [aoInputs, setAoInputs] = useState<string[]>(Array(5).fill(''));
  const [tieBreakRound, setTieBreakRound] = useState<number>(1);
  const [round1Summary, setRound1Summary] = useState<{ akaTotal: number; aoTotal: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [arenaOpen, setArenaOpen] = useState(false);
  const [tabletKataInputs, setTabletKataInputs] = useState<JudgeKataInput[]>([]);

  const akaInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const aoInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const saveBtnRef = useRef<HTMLButtonElement | null>(null);

  const boutId = bout?.id ?? null;

  useEffect(() => {
    if (!bout) return;
    setError(null);
    setTieBreakRound(bout.tieBreakRound && bout.tieBreakRound >= 2 ? bout.tieBreakRound : 1);
    setRound1Summary(null);

    // Detect if this bout was previously scored with flags
    const isPreviousFlags =
      bout.winReason?.toLowerCase().includes('flag') ||
      (bout.kataScores &&
        Number.isInteger(bout.kataScores.aka.totalScore) &&
        Number.isInteger(bout.kataScores.ao.totalScore) &&
        bout.kataScores.aka.totalScore + bout.kataScores.ao.totalScore <= 5 &&
        bout.kataScores.aka.judgeScores.every((s) => s === null || s === 0 || s === 1));

    if (isPreviousFlags && bout.kataScores) {
      setJudgingSystem('flags');
      const votes: Array<BoutSide | null> = Array(5).fill(null);
      for (let i = 0; i < 5; i++) {
        if (bout.kataScores.aka.judgeScores[i] === 1) votes[i] = 'aka';
        else if (bout.kataScores.ao.judgeScores[i] === 1) votes[i] = 'ao';
      }
      setJudgeFlags(votes);
      const activeCount = votes.filter((v) => v !== null).length;
      if (activeCount === 3) setFlagJudgeCount(3);
      else setFlagJudgeCount(5);
    } else if (!bout.kataScores && defaultJudgingSystem === 'flags') {
      setJudgingSystem('flags');
      setJudgeFlags(Array(5).fill(null));
      setAkaInputs(Array(5).fill(''));
      setAoInputs(Array(5).fill(''));
    } else {
      setJudgingSystem('scoring');
      setJudgeFlags(Array(5).fill(null));
      if (bout.kataScores) {
        setAkaInputs(
          Array.from({ length: 5 }, (_, i) => {
            const v = bout.kataScores?.aka.judgeScores[i];
            return typeof v === 'number' && !Number.isNaN(v) ? v.toFixed(1) : '';
          }),
        );
        setAoInputs(
          Array.from({ length: 5 }, (_, i) => {
            const v = bout.kataScores?.ao.judgeScores[i];
            return typeof v === 'number' && !Number.isNaN(v) ? v.toFixed(1) : '';
          }),
        );
      } else {
        setAkaInputs(Array(5).fill(''));
        setAoInputs(Array(5).fill(''));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boutId, defaultJudgingSystem]);

  useEffect(() => {
    if (!bout) {
      setArenaOpen(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !arenaOpen) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bout, arenaOpen, onClose]);

  const activeMatNumber = normalizeMatNumber(tatami);

  // Always listen for live judgeScores on this mat when Kata 1v1 modal is open
  useEffect(() => {
    if (!bout) {
      setTabletKataInputs([]);
      return;
    }
    const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
    const tournamentId = getActiveCloudTournamentId();
    if (!ownerUid || !tournamentId) {
      setTabletKataInputs([]);
      return;
    }
    const unsub = subscribeFirestoreJudgeScores(ownerUid, tournamentId, (docs) => {
      setTabletKataInputs(judgeDocsToKataInputs(docs));
    });
    return () => {
      unsub();
    };
  }, [bout, activeMatNumber]);

  // Point scoring resolution
  const akaNums = parseJudgeList(akaInputs);
  const aoNums = parseJudgeList(aoInputs);
  const akaDropped = getDroppedIndices(akaNums);
  const aoDropped = getDroppedIndices(aoNums);
  const resolution = resolveKataOutcome(akaNums, aoNums);
  const { akaTotal, aoTotal } = resolution;

  // Flag system resolution
  const activeFlags = judgeFlags.slice(0, flagJudgeCount);
  const akaFlags = activeFlags.filter((f) => f === 'aka').length;
  const aoFlags = activeFlags.filter((f) => f === 'ao').length;
  const flagsCastCount = activeFlags.filter((f) => f !== null).length;
  const majorityNeeded = Math.ceil(flagJudgeCount / 2); // 3 for 5 judges, 2 for 3 judges
  const flagsWinner: BoutSide | null =
    akaFlags >= majorityNeeded ? 'aka' : aoFlags >= majorityNeeded ? 'ao' : null;
  const allFlagsCast = flagsCastCount === flagJudgeCount;

  // Sync active Kata 1v1 bout, judge scores, and flag votes to local OBS bus & Firestore (single deduplicated write)
  useEffect(() => {
    if (!bout) return;
    const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
    const tournamentId = getActiveCloudTournamentId();
    const winnerSide: BoutSide | null = bout.winner
      ? bout.winner.id && bout.aka?.id && bout.winner.id === bout.aka.id
        ? 'aka'
        : bout.winner.id && bout.ao?.id && bout.winner.id === bout.ao.id
          ? 'ao'
          : null
      : null;
    void publishActiveMatSession(
      ownerUid,
      tournamentId,
      activeMatNumber,
      {
        discipline: 'kata',
        mode: judgingSystem === 'flags' ? '1v1_flags' : '1v1_points',
        divisionId: bout.bracketId,
        divisionName,
        boutId: bout.id,
        competitorId: null,
        competitorName: `${bout.aka?.name ?? 'AKA'} vs ${bout.ao?.name ?? 'AO'}`,
        dojo: '',
        akaName: bout.aka?.name ?? 'AKA',
        aoName: bout.ao?.name ?? 'AO',
        akaDojo: bout.aka?.dojo ?? '',
        aoDojo: bout.ao?.dojo ?? '',
        akaKataTotal: akaTotal > 0 ? akaTotal : undefined,
        aoKataTotal: aoTotal > 0 ? aoTotal : undefined,
        akaKataScores: akaNums,
        aoKataScores: aoNums,
        akaFlags,
        aoFlags,
        flagJudgeCount,
        judgeFlagVotes: activeFlags,
        winnerSide,
        winnerName: bout.winner?.name ?? '',
        winReason: bout.winReason ?? '',
        round: tieBreakRound,
        status: saving || bout.winner ? 'locked' : 'scoring',
      },
      { localOnly: !ownerUid || !tournamentId },
    );
  }, [
    bout,
    activeMatNumber,
    judgingSystem,
    divisionName,
    tieBreakRound,
    saving,
    akaTotal,
    aoTotal,
    akaInputs,
    aoInputs,
    akaFlags,
    aoFlags,
    flagJudgeCount,
    judgeFlags,
  ]);

  // Publish to Arena Display
  const akaSyncKey = akaNums.map((n) => (n === null ? '' : n.toFixed(1))).join(',');
  const aoSyncKey = aoNums.map((n) => (n === null ? '' : n.toFixed(1))).join(',');
  const flagsSyncKey = activeFlags.map((f) => f ?? '-').join(',');

  useEffect(() => {
    if (!bout) return;

    if (judgingSystem === 'flags') {
      const akaScoresArray = Array.from({ length: 5 }, (_, i) =>
        i < flagJudgeCount ? (activeFlags[i] === 'aka' ? 1 : 0) : null,
      );
      const aoScoresArray = Array.from({ length: 5 }, (_, i) =>
        i < flagJudgeCount ? (activeFlags[i] === 'ao' ? 1 : 0) : null,
      );

      publishLiveArena({
        updatedAt: Date.now(),
        mode: 'kata',
        matNumber: normalizeMatNumber(tatami),
        bout: { ...bout, tieBreakRound },
        divisionName,
        roundLabel: roundLabel || (bout.isThirdPlace ? '3rd / 4th Place' : `Round ${bout.round}`),
        kata: {
          akaJudgeScores: akaScoresArray,
          aoJudgeScores: aoScoresArray,
          akaTotal: akaFlags,
          aoTotal: aoFlags,
          tieBreakRound,
          judgingSystem: 'flags',
          flagScores: { aka: akaFlags, ao: aoFlags },
        },
      });
    } else {
      publishLiveArena({
        updatedAt: Date.now(),
        mode: 'kata',
        matNumber: normalizeMatNumber(tatami),
        bout: { ...bout, tieBreakRound },
        divisionName,
        roundLabel: roundLabel || (bout.isThirdPlace ? '3rd / 4th Place' : `Round ${bout.round}`),
        kata: {
          akaJudgeScores: akaNums,
          aoJudgeScores: aoNums,
          akaTotal,
          aoTotal,
          tieBreakRound,
          judgingSystem: 'scoring',
        },
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    bout,
    divisionName,
    roundLabel,
    judgingSystem,
    flagJudgeCount,
    flagsSyncKey,
    akaFlags,
    aoFlags,
    akaSyncKey,
    aoSyncKey,
    akaTotal,
    aoTotal,
    tieBreakRound,
  ]);

  if (!bout) return null;

  const akaCount = akaNums.filter((v) => v !== null).length;
  const aoCount = aoNums.filter((v) => v !== null).length;
  const hasAllZeroScores = akaCount >= 3 && aoCount >= 3 && akaTotal === 0 && aoTotal === 0;
  const pointScoresReady = akaCount >= 3 && aoCount >= 3 && !hasAllZeroScores;

  function setJudgeVote(idx: number, side: BoutSide) {
    const next = [...judgeFlags];
    next[idx] = next[idx] === side ? null : side;
    setJudgeFlags(next);
  }

  function applyFlagPreset(presetAka: number, presetAo: number) {
    const next: Array<BoutSide | null> = Array(5).fill(null);
    for (let i = 0; i < presetAka; i++) {
      next[i] = 'aka';
    }
    for (let i = presetAka; i < presetAka + presetAo; i++) {
      next[i] = 'ao';
    }
    setJudgeFlags(next);
  }

  function handlePointInputChange(side: 'aka' | 'ao', idx: number, rawVal: string) {
    const sanitized = rawVal.replace(/[^\d.]/g, '');
    const setInputs = side === 'aka' ? setAkaInputs : setAoInputs;

    // Smart WKF auto-formatting: entering 2 raw digits like "85" -> "8.5" and auto-advancing
    if (/^\d{2}$/.test(sanitized)) {
      const num = parseInt(sanitized, 10) / 10;
      const clamped = Math.max(0, Math.min(10, num));
      const formatted = clamped.toFixed(1);
      setInputs((prev) => {
        const next = [...prev];
        next[idx] = formatted;
        return next;
      });

      if (side === 'aka') {
        if (idx < 4) {
          akaInputRefs.current[idx + 1]?.focus();
          akaInputRefs.current[idx + 1]?.select();
        } else {
          aoInputRefs.current[0]?.focus();
          aoInputRefs.current[0]?.select();
        }
      } else {
        if (idx < 4) {
          aoInputRefs.current[idx + 1]?.focus();
          aoInputRefs.current[idx + 1]?.select();
        } else {
          saveBtnRef.current?.focus();
        }
      }
      return;
    }

    setInputs((prev) => {
      const next = [...prev];
      next[idx] = sanitized;
      return next;
    });
  }

  function handlePointInputBlur(side: 'aka' | 'ao', idx: number, rawVal: string) {
    const parsed = parseWkfScore(rawVal);
    if (parsed !== null) {
      const formatted = parsed.toFixed(1);
      const setInputs = side === 'aka' ? setAkaInputs : setAoInputs;
      setInputs((prev) => {
        if (prev[idx] === formatted) return prev;
        const next = [...prev];
        next[idx] = formatted;
        return next;
      });
    }
  }

  async function handleStartRound2() {
    if (!bout) return;
    setRound1Summary({ akaTotal, aoTotal });
    const nextRound = Math.max(2, tieBreakRound + 1);
    setTieBreakRound(nextRound);
    setAkaInputs(Array(5).fill(''));
    setAoInputs(Array(5).fill(''));
    setError(null);
    window.setTimeout(() => {
      akaInputRefs.current[0]?.focus();
    }, 40);
    if (onStartTieBreakRound) {
      try {
        await onStartTieBreakRound(bout.id, nextRound);
      } catch {
        // State still proceeds cleanly in UI
      }
    }
  }

  async function handleKikenWithdrawal(withdrawingSide: BoutSide) {
    if (!bout || !onDeclareKiken || saving) return;
    warmUpAudioContext();
    const winnerSide: BoutSide = withdrawingSide === 'aka' ? 'ao' : 'aka';
    setSaving(true);
    setError(null);
    try {
      await onDeclareKiken(
        bout.id,
        winnerSide,
        `Kiken (${withdrawingSide.toUpperCase()} Withdrawal)`,
      );
      playTimeUpBuzzer();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record Kiken result.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSave(hanteiWinner?: BoutSide) {
    if (!bout || saving) return;
    warmUpAudioContext();

    if (judgingSystem === 'flags') {
      if (!allFlagsCast) {
        setError(
          `Please cast flags for all ${flagJudgeCount} judges (or select a quick WKF preset).`,
        );
        return;
      }
      if (!flagsWinner) {
        setError(
          `A majority winner is required (${majorityNeeded} out of ${flagJudgeCount} flags).`,
        );
        return;
      }

      setSaving(true);
      setError(null);
      try {
        const akaScoresArray = Array.from({ length: 5 }, (_, i) =>
          i < flagJudgeCount ? (activeFlags[i] === 'aka' ? 1 : 0) : null,
        );
        const aoScoresArray = Array.from({ length: 5 }, (_, i) =>
          i < flagJudgeCount ? (activeFlags[i] === 'ao' ? 1 : 0) : null,
        );

        await onSubmit(bout.id, akaScoresArray, aoScoresArray, {
          tieBreakRound,
          judgingSystem: 'flags',
          flagScores: { aka: akaFlags, ao: aoFlags },
          winReason: `Kata Flags ${akaFlags} - ${aoFlags}`,
        });
        void recordJudgeAnalyticsEvent(
          {
            kind: 'kata_flags',
            matNumber: activeMatNumber,
            divisionName,
            boutId: bout.id,
            competitorLabel: `${bout.aka?.name ?? 'AKA'} vs ${bout.ao?.name ?? 'AO'}`,
            kataFlags: activeFlags,
            kataWinner: flagsWinner,
          },
          { ownerUid: resolveWorkspaceUid(auth.currentUser?.uid) || undefined, tournamentId: getActiveCloudTournamentId() },
        );
        const wsUid = resolveWorkspaceUid(auth.currentUser?.uid);
        if (wsUid) {
          void clearFirestoreJudgeScoresForMat(
            wsUid,
            getActiveCloudTournamentId(),
            activeMatNumber,
          );
        }
        playTimeUpBuzzer();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save Kata flag outcome.');
      } finally {
        setSaving(false);
      }
      return;
    }

    // Point scoring flow
    if (!pointScoresReady) {
      setError('Enter at least 3 judge scores (0.0–10.0) for each competitor.');
      return;
    }
    if (resolution.requiresRound2 && !hanteiWinner) {
      setError(
        tieBreakRound < 2
          ? 'All automatic tie-breakers are also tied. Click "Start Round 2 (Tie-Break Kata)" below.'
          : 'Round 2 scores and all tie-breakers are still identical. Choose a Hantei winner below.',
      );
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSubmit(bout.id, akaNums, aoNums, {
        tieBreakRound,
        hanteiWinner,
        judgingSystem: 'scoring',
      });
      const wsUid = resolveWorkspaceUid(auth.currentUser?.uid);
      const cloud = { ownerUid: wsUid || undefined, tournamentId: getActiveCloudTournamentId() };
      void recordJudgeAnalyticsEvent(
        {
          kind: 'kata_scores',
          matNumber: activeMatNumber,
          divisionName,
          boutId: bout.id,
          competitorLabel: `${bout.aka?.name ?? 'AKA'} (AKA)`,
          kataScores: akaNums,
          kataTotal: akaTotal,
          kataSide: 'aka',
        },
        cloud,
      );
      void recordJudgeAnalyticsEvent(
        {
          kind: 'kata_scores',
          matNumber: activeMatNumber,
          divisionName,
          boutId: bout.id,
          competitorLabel: `${bout.ao?.name ?? 'AO'} (AO)`,
          kataScores: aoNums,
          kataTotal: aoTotal,
          kataSide: 'ao',
        },
        cloud,
      );
      if (wsUid) {
        void clearFirestoreJudgeScoresForMat(
          wsUid,
          getActiveCloudTournamentId(),
          activeMatNumber,
        );
      }
      playTimeUpBuzzer();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Kata scores.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kata-modal-title"
        className="w-full max-w-2xl rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_24px_60px_rgba(39,37,31,0.16)] max-h-[92vh] overflow-y-auto scrollbar-thin"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 id="kata-modal-title" className="text-lg font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Kata Judging Panel · Bout {bout.number}
              </h2>
              {(bout.aka?.isTeam || bout.ao?.isTeam || /\bteam\b/i.test(divisionName)) && (
                <span className="px-2 py-0.5 rounded-[8px] bg-[#D4AF37]/15 border border-[#D4AF37]/45 text-[#8A692B] dark:text-[#D4AF37] text-[10px] font-extrabold uppercase tracking-wider">
                  Team Kata
                </span>
              )}
              {tieBreakRound >= 2 && (
                <span className="px-2 py-0.5 rounded-[8px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/50 text-[#8A692B] dark:text-[#DFBE76] text-[11px] font-extrabold font-mono-tabular uppercase">
                  Round {tieBreakRound} · Tie-Break
                </span>
              )}
            </div>
            <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
              {divisionName}
              {roundLabel ? ` · ${roundLabel}` : ''}
              {round1Summary
                ? ` · Round 1 Tied (${round1Summary.akaTotal.toFixed(1)} - ${round1Summary.aoTotal.toFixed(1)})`
                : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={getArenaSpectatorHref()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                openArenaSpectatorWindow();
              }}
              title="Open dedicated connected Arena TV window"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#4776AD] dark:text-[#75ACE8]" aria-hidden="true" />
              TV Window
            </a>
            <button
              type="button"
              onClick={() => setArenaOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#B9954D]/45 rounded-[10px] transition-colors whitespace-nowrap"
            >
              <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
              Arena Display
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Kata judging modal"
              className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] rounded-[8px] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* SYSTEM MODE SELECTOR: POINT SCORING (DEFAULT) VS WKF FLAG SYSTEM */}
        <div className="mt-4 p-3 rounded-[12px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298]">Judging System:</span>
            <div className="inline-flex p-0.5 rounded-[10px] bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D]">
              <button
                type="button"
                onClick={() => setJudgingSystem('scoring')}
                className={`px-3 py-1 text-xs font-bold rounded-[8px] transition-all ${
                  judgingSystem === 'scoring'
                    ? 'bg-[#B9954D] text-white shadow-sm'
                    : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                }`}
              >
                Point Scoring (Default)
              </button>
              <button
                type="button"
                onClick={() => setJudgingSystem('flags')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-[8px] transition-all ${
                  judgingSystem === 'flags'
                    ? 'bg-[#C83E35] text-white shadow-sm'
                    : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                }`}
              >
                <Flag className="w-3 h-3" />
                WKF Flag System
              </button>
            </div>
          </div>

          {judgingSystem === 'flags' && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-[#716D65] dark:text-[#A8A298]">Judges:</span>
              <div className="inline-flex p-0.5 rounded-[10px] bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D]">
                <button
                  type="button"
                  onClick={() => setFlagJudgeCount(5)}
                  className={`px-2.5 py-0.5 text-xs font-bold rounded-[8px] transition-colors ${
                    flagJudgeCount === 5
                      ? 'bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] text-white'
                      : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                  }`}
                >
                  5 Judges (Standard)
                </button>
                <button
                  type="button"
                  onClick={() => setFlagJudgeCount(3)}
                  className={`px-2.5 py-0.5 text-xs font-bold rounded-[8px] transition-colors ${
                    flagJudgeCount === 3
                      ? 'bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] text-white'
                      : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                  }`}
                >
                  3 Judges
                </button>
              </div>
            </div>
          )}
        </div>

        {(() => {
          const matching = tabletKataInputs.filter(
            (k) => normalizeMatNumber(k.tatami) === activeMatNumber,
          );
          if (!judgeKeypadsEnabled && matching.length === 0) return null;

          const liveBySlot: Array<JudgeKataInput | null> = Array(5).fill(null);
          for (const k of matching) {
            if (k.judgeSlot >= 1 && k.judgeSlot <= 5) {
              const existing = liveBySlot[k.judgeSlot - 1];
              if (!existing || k.updatedAt >= existing.updatedAt) {
                liveBySlot[k.judgeSlot - 1] = k;
              }
            }
          }
          const numericScores = liveBySlot.map((k) =>
            k && typeof k.score === 'number' ? k.score : null,
          );
          const liveCalc = calcTrimmedKataTotal(numericScores);

          const applyTabletScores = () => {
            if (judgingSystem === 'flags') {
              const nextFlags: Array<BoutSide | null> = [...judgeFlags];
              for (const k of liveBySlot) {
                if (k?.flagSide) nextFlags[k.judgeSlot - 1] = k.flagSide;
              }
              setJudgeFlags(nextFlags);
            } else {
              const nextAka = [...akaInputs];
              const nextAo = [...aoInputs];
              for (const k of liveBySlot) {
                if (k && typeof k.score === 'number') {
                  if (k.side === 'aka') nextAka[k.judgeSlot - 1] = k.score.toFixed(1);
                  else nextAo[k.judgeSlot - 1] = k.score.toFixed(1);
                }
              }
              setAkaInputs(nextAka);
              setAoInputs(nextAo);
            }
          };

          return (
            <div className="mt-3 rounded-[12px] bg-[#14161B] border border-[#D4AF37]/40 px-3.5 py-2.5 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-[#F3F4F6] font-semibold">
                  <Tablet className="w-3.5 h-3.5 text-[#D4AF37]" />
                  Remote Judges (Tatami {activeMatNumber}):{' '}
                  <strong className="font-mono-tabular text-[#D4AF37]">
                    {liveBySlot.filter(Boolean).length}/5
                  </strong>
                  {judgingSystem === 'scoring' && liveCalc.validCount >= 3 && (
                    <span className="font-mono-tabular text-[#9CA3AF]">
                      · Live {liveCalc.trimmedTotal.toFixed(1)}
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={matching.length === 0}
                    onClick={applyTabletScores}
                    className="px-3 py-1 rounded-[8px] bg-[#D4AF37] hover:bg-[#E0BD4D] disabled:opacity-40 text-[#0C0D10] font-bold text-[11px] transition-colors"
                  >
                    Load Live {judgingSystem === 'flags' ? 'Flags' : 'Scores'}
                  </button>
                  <button
                    type="button"
                    disabled={matching.length === 0}
                    onClick={() => {
                      const wsUid = resolveWorkspaceUid(auth.currentUser?.uid);
                      if (!wsUid) return;
                      void clearFirestoreJudgeScoresForMat(
                        wsUid,
                        getActiveCloudTournamentId(),
                        activeMatNumber,
                      );
                    }}
                    className="px-2.5 py-1 rounded-[8px] bg-[#0C0D10] hover:bg-[#1C1F26] disabled:opacity-40 text-[#9CA3AF] font-semibold text-[11px] border border-[#262A33] transition-colors"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {[0, 1, 2, 3, 4].map((idx) => {
                  const k = liveBySlot[idx];
                  return (
                    <div
                      key={idx}
                      className={`rounded-[8px] border px-2 py-1 text-center font-mono-tabular ${
                        k
                          ? k.flagSide === 'aka'
                            ? 'bg-[#DC2626]/20 border-[#DC2626]/50 text-[#FCA5A5]'
                            : k.flagSide === 'ao'
                              ? 'bg-[#2563EB]/20 border-[#2563EB]/50 text-[#93C5FD]'
                              : 'bg-[#1C1810] border-[#D4AF37]/50 text-[#D4AF37]'
                          : 'bg-[#0C0D10] border-[#262A33] text-[#6B7280]'
                      }`}
                    >
                      <div className="text-[9px] font-bold">J{idx + 1}</div>
                      <div className="text-[11px] font-black truncate">
                        {k
                          ? judgingSystem === 'flags'
                            ? k.flagSide?.toUpperCase() ?? '—'
                            : typeof k.score === 'number'
                              ? `${k.side.toUpperCase()} ${k.score.toFixed(1)}`
                              : '—'
                          : '—'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* ===================== WKF FLAG SYSTEM INTERFACE ===================== */}
        {judgingSystem === 'flags' ? (
          <div className="mt-4 space-y-4">
            {/* Competitor Overview with Flag Count */}
            <div className="grid sm:grid-cols-2 gap-4">
              {/* AKA */}
              <div
                className={`rounded-[16px] p-4 border transition-colors ${
                  flagsWinner === 'aka'
                    ? 'bg-[#FFFDF9] dark:bg-[#111111] border-[#C83E35] ring-2 ring-[#C83E35]/20'
                    : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#C83E35]/35'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#C83E35] dark:text-[#F26B61]">AKA (Red)</span>
                  <div className="flex items-center gap-1.5">
                    {onDeclareKiken && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleKikenWithdrawal('aka')}
                        title="AKA withdraws (Kiken) — AO automatically wins"
                        className="px-2 py-0.5 rounded-[8px] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#C28A35]/40 text-[#9C6C22] dark:text-[#EAB354] text-[10px] font-bold disabled:opacity-40 transition-colors"
                      >
                        Kiken
                      </button>
                    )}
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-[8px] bg-[#C83E35]/10 text-[#C83E35] dark:text-[#F26B61]">
                      {flagsWinner === 'aka' ? '★ WINNER' : 'Red Flag'}
                    </span>
                  </div>
                </div>
                <div className="text-lg font-extrabold text-[#27251F] dark:text-[#F5F2EB] mt-1">
                  {bout.aka?.name ?? 'TBD'}
                </div>
                <div className="text-xs text-[#716D65] dark:text-[#A8A298]">{bout.aka?.dojo ?? ''}</div>
                {bout.aka?.teamMembers && bout.aka.teamMembers.length > 0 && (
                  <div className="mt-1.5 text-[11px] text-[#6E531F] dark:text-[#DFBE76] leading-snug">
                    Squad: {bout.aka.teamMembers.join(', ')}
                  </div>
                )}
                <div className="mt-3 pt-3 border-t border-[#EEE9E0] dark:border-[#1B1A17] flex items-baseline justify-between">
                  <span className="text-xs font-medium text-[#716D65] dark:text-[#A8A298]">Flags Awarded</span>
                  <span className="text-3xl font-extrabold text-[#C83E35] dark:text-[#F26B61] font-mono-tabular">
                    {akaFlags}
                  </span>
                </div>
              </div>

              {/* AO */}
              <div
                className={`rounded-[16px] p-4 border transition-colors ${
                  flagsWinner === 'ao'
                    ? 'bg-[#FFFDF9] dark:bg-[#111111] border-[#2861CE] ring-2 ring-[#2861CE]/20'
                    : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#2861CE]/35'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#2861CE] dark:text-[#6CA2FF]">AO (Blue)</span>
                  <div className="flex items-center gap-1.5">
                    {onDeclareKiken && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleKikenWithdrawal('ao')}
                        title="AO withdraws (Kiken) — AKA automatically wins"
                        className="px-2 py-0.5 rounded-[8px] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#C28A35]/40 text-[#9C6C22] dark:text-[#EAB354] text-[10px] font-bold disabled:opacity-40 transition-colors"
                      >
                        Kiken
                      </button>
                    )}
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-[8px] bg-[#2861CE]/10 text-[#2861CE] dark:text-[#6CA2FF]">
                      {flagsWinner === 'ao' ? '★ WINNER' : 'Blue Flag'}
                    </span>
                  </div>
                </div>
                <div className="text-lg font-extrabold text-[#27251F] dark:text-[#F5F2EB] mt-1">
                  {bout.ao?.name ?? 'TBD'}
                </div>
                <div className="text-xs text-[#716D65] dark:text-[#A8A298]">{bout.ao?.dojo ?? ''}</div>
                {bout.ao?.teamMembers && bout.ao.teamMembers.length > 0 && (
                  <div className="mt-1.5 text-[11px] text-[#4776AD] dark:text-[#93C5FD] leading-snug">
                    Squad: {bout.ao.teamMembers.join(', ')}
                  </div>
                )}
                <div className="mt-3 pt-3 border-t border-[#EEE9E0] dark:border-[#1B1A17] flex items-baseline justify-between">
                  <span className="text-xs font-medium text-[#716D65] dark:text-[#A8A298]">Flags Awarded</span>
                  <span className="text-3xl font-extrabold text-[#2861CE] dark:text-[#6CA2FF] font-mono-tabular">
                    {aoFlags}
                  </span>
                </div>
              </div>
            </div>

            {/* Quick WKF Presets */}
            <div className="p-3.5 rounded-[12px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D]">
              <div className="text-[11px] font-semibold text-[#716D65] dark:text-[#A8A298] mb-2">
                Quick WKF Presets ({flagJudgeCount} Judges):
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {flagJudgeCount === 5 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(5, 0)}
                      className="px-2.5 py-1 text-xs font-bold rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#C83E35]/10 text-[#C83E35] dark:text-[#F26B61] border border-[#C83E35]/35 transition-colors"
                    >
                      5 - 0 AKA
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(4, 1)}
                      className="px-2.5 py-1 text-xs font-bold rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#C83E35]/10 text-[#C83E35] dark:text-[#F26B61] border border-[#C83E35]/30 transition-colors"
                    >
                      4 - 1 AKA
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(3, 2)}
                      className="px-2.5 py-1 text-xs font-bold rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#C83E35]/10 text-[#C83E35] dark:text-[#F26B61] border border-[#C83E35]/25 transition-colors"
                    >
                      3 - 2 AKA
                    </button>
                    <span className="text-[#D8D0C2] dark:text-[#3A372F]">|</span>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(2, 3)}
                      className="px-2.5 py-1 text-xs font-bold rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#2861CE]/10 text-[#2861CE] dark:text-[#6CA2FF] border border-[#2861CE]/25 transition-colors"
                    >
                      3 - 2 AO
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(1, 4)}
                      className="px-2.5 py-1 text-xs font-bold rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#2861CE]/10 text-[#2861CE] dark:text-[#6CA2FF] border border-[#2861CE]/30 transition-colors"
                    >
                      4 - 1 AO
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(0, 5)}
                      className="px-2.5 py-1 text-xs font-bold rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#2861CE]/10 text-[#2861CE] dark:text-[#6CA2FF] border border-[#2861CE]/35 transition-colors"
                    >
                      5 - 0 AO
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(3, 0)}
                      className="px-2.5 py-1 text-xs font-bold rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#C83E35]/10 text-[#C83E35] dark:text-[#F26B61] border border-[#C83E35]/35 transition-colors"
                    >
                      3 - 0 AKA
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(2, 1)}
                      className="px-2.5 py-1 text-xs font-bold rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#C83E35]/10 text-[#C83E35] dark:text-[#F26B61] border border-[#C83E35]/30 transition-colors"
                    >
                      2 - 1 AKA
                    </button>
                    <span className="text-[#D8D0C2] dark:text-[#3A372F]">|</span>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(1, 2)}
                      className="px-2.5 py-1 text-xs font-bold rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#2861CE]/10 text-[#2861CE] dark:text-[#6CA2FF] border border-[#2861CE]/30 transition-colors"
                    >
                      2 - 1 AO
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(0, 3)}
                      className="px-2.5 py-1 text-xs font-bold rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#2861CE]/10 text-[#2861CE] dark:text-[#6CA2FF] border border-[#2861CE]/35 transition-colors"
                    >
                      3 - 0 AO
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Individual Judge Flag Toggles */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Judge Votes ({flagsCastCount}/{flagJudgeCount} cast):
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                {Array.from({ length: flagJudgeCount }, (_, idx) => {
                  const vote = judgeFlags[idx];
                  return (
                    <div
                      key={idx}
                      className="p-2.5 rounded-[12px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] text-center flex flex-col justify-between gap-2"
                    >
                      <span className="text-xs font-extrabold text-[#716D65] dark:text-[#A8A298] font-mono-tabular">
                        Judge {idx + 1}
                      </span>
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => setJudgeVote(idx, 'aka')}
                          className={`py-1.5 px-1 rounded-[8px] text-xs font-bold transition-all ${
                            vote === 'aka'
                              ? 'bg-[#C83E35] text-white ring-2 ring-[#C83E35]/30'
                              : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#C83E35] dark:text-[#F26B61] hover:bg-[#C83E35]/8 border border-[#C83E35]/30'
                          }`}
                        >
                          AKA
                        </button>
                        <button
                          type="button"
                          onClick={() => setJudgeVote(idx, 'ao')}
                          className={`py-1.5 px-1 rounded-[8px] text-xs font-bold transition-all ${
                            vote === 'ao'
                              ? 'bg-[#2861CE] text-white ring-2 ring-[#2861CE]/30'
                              : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#2861CE] dark:text-[#6CA2FF] hover:bg-[#2861CE]/8 border border-[#2861CE]/30'
                          }`}
                        >
                          AO
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* WKF Rule Status Box */}
            <div
              className={`p-3 rounded-[12px] border text-xs flex items-center justify-between gap-3 ${
                flagsWinner
                  ? 'bg-[#32835C]/10 border-[#32835C]/35 text-[#32835C] dark:text-[#4BC489]'
                  : 'bg-[#F7F4ED] dark:bg-[#000000] border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298]'
              }`}
            >
              <div>
                <span className="font-bold">WKF Rule: </span>
                Majority vote of an odd number of judges ({majorityNeeded} of {flagJudgeCount})
                decides the winner immediately.
              </div>
              {flagsWinner && (
                <span className="font-extrabold text-[#27251F] dark:text-[#F5F2EB] text-sm shrink-0">
                  Majority: {flagsWinner === 'aka' ? 'AKA' : 'AO'} ({Math.max(akaFlags, aoFlags)}
                  -{Math.min(akaFlags, aoFlags)})
                </span>
              )}
            </div>
          </div>
        ) : (
          /* ===================== POINT SCORING SYSTEM INTERFACE (DEFAULT) ===================== */
          <>
            <div className="grid sm:grid-cols-2 gap-5 mt-5">
              {/* AKA */}
              <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] border-t-[3px] border-t-[#C83E35] p-4 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#C83E35] dark:text-[#F26B61]">AKA (Red)</div>
                  {onDeclareKiken && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleKikenWithdrawal('aka')}
                      title="AKA withdraws (Kiken) — AO automatically wins"
                      className="px-2 py-0.5 rounded-[8px] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#C28A35]/40 text-[#9C6C22] dark:text-[#EAB354] text-[10px] font-bold disabled:opacity-40 transition-colors"
                    >
                      Kiken
                    </button>
                  )}
                </div>
                <div className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB] mt-0.5">
                  {bout.aka?.name ?? 'TBD'}
                </div>
                <div className="text-xs text-[#716D65] dark:text-[#A8A298]">{bout.aka?.dojo ?? ''}</div>
                {bout.aka?.teamMembers && bout.aka.teamMembers.length > 0 && (
                  <div className="mt-1 text-[11px] text-[#6E531F] dark:text-[#DFBE76] leading-snug">
                    Squad: {bout.aka.teamMembers.join(', ')}
                  </div>
                )}

                <div className="grid grid-cols-5 gap-2 mt-4">
                  {akaInputs.map((val, idx) => {
                    const isDropped = akaDropped.has(idx);
                    return (
                      <div key={idx}>
                        <div className="flex items-center justify-between text-[10px] text-[#716D65] dark:text-[#A8A298] mb-1 font-mono-tabular">
                          <span>J{idx + 1}</span>
                          {isDropped && (
                            <span className="text-[9px] font-bold text-[#C83E35] dark:text-[#F26B61] uppercase">Drop</span>
                          )}
                        </div>
                        <input
                          ref={(el) => {
                            akaInputRefs.current[idx] = el;
                          }}
                          type="text"
                          inputMode="decimal"
                          maxLength={4}
                          value={val}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => handlePointInputChange('aka', idx, e.target.value)}
                          onBlur={(e) => handlePointInputBlur('aka', idx, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (idx < 4) {
                                akaInputRefs.current[idx + 1]?.focus();
                              } else {
                                aoInputRefs.current[0]?.focus();
                              }
                            }
                          }}
                          placeholder="0.0"
                          aria-label={`AKA Judge ${idx + 1} score`}
                          className={`w-full px-1.5 py-2 text-base border rounded-[8px] font-mono-tabular font-bold text-center focus:outline-none focus:border-[#B9954D] ${
                            isDropped
                              ? 'bg-[#F1EDE4] dark:bg-[#0A0A0A] border-[#E8E2D8] dark:border-[#22201D] text-[#A09A90] dark:text-[#787268] line-through'
                              : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB]'
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>

                <div className="mt-4 pt-3 border-t border-[#EEE9E0] dark:border-[#1B1A17] flex items-baseline justify-between">
                  <span className="text-xs font-medium text-[#716D65] dark:text-[#A8A298]">Trimmed Total</span>
                  <span className="text-2xl font-extrabold text-[#C83E35] dark:text-[#F26B61] font-mono-tabular">
                    {akaTotal.toFixed(1)}
                  </span>
                </div>
              </div>

              {/* AO */}
              <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] border-t-[3px] border-t-[#2861CE] p-4 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#2861CE] dark:text-[#6CA2FF]">AO (Blue)</div>
                  {onDeclareKiken && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleKikenWithdrawal('ao')}
                      title="AO withdraws (Kiken) — AKA automatically wins"
                      className="px-2 py-0.5 rounded-[8px] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#C28A35]/40 text-[#9C6C22] dark:text-[#EAB354] text-[10px] font-bold disabled:opacity-40 transition-colors"
                    >
                      Kiken
                    </button>
                  )}
                </div>
                <div className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB] mt-0.5">
                  {bout.ao?.name ?? 'TBD'}
                </div>
                <div className="text-xs text-[#716D65] dark:text-[#A8A298]">{bout.ao?.dojo ?? ''}</div>
                {bout.ao?.teamMembers && bout.ao.teamMembers.length > 0 && (
                  <div className="mt-1 text-[11px] text-[#4776AD] dark:text-[#93C5FD] leading-snug">
                    Squad: {bout.ao.teamMembers.join(', ')}
                  </div>
                )}

                <div className="grid grid-cols-5 gap-2 mt-4">
                  {aoInputs.map((val, idx) => {
                    const isDropped = aoDropped.has(idx);
                    return (
                      <div key={idx}>
                        <div className="flex items-center justify-between text-[10px] text-[#716D65] dark:text-[#A8A298] mb-1 font-mono-tabular">
                          <span>J{idx + 1}</span>
                          {isDropped && (
                            <span className="text-[9px] font-bold text-[#C83E35] dark:text-[#F26B61] uppercase">Drop</span>
                          )}
                        </div>
                        <input
                          ref={(el) => {
                            aoInputRefs.current[idx] = el;
                          }}
                          type="text"
                          inputMode="decimal"
                          maxLength={4}
                          value={val}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => handlePointInputChange('ao', idx, e.target.value)}
                          onBlur={(e) => handlePointInputBlur('ao', idx, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              if (idx < 4) {
                                aoInputRefs.current[idx + 1]?.focus();
                              } else if (pointScoresReady && !resolution.requiresRound2) {
                                void handleSave();
                              } else {
                                saveBtnRef.current?.focus();
                              }
                            }
                          }}
                          placeholder="0.0"
                          aria-label={`AO Judge ${idx + 1} score`}
                          className={`w-full px-1.5 py-2 text-base border rounded-[8px] font-mono-tabular font-bold text-center focus:outline-none focus:border-[#B9954D] ${
                            isDropped
                              ? 'bg-[#F1EDE4] dark:bg-[#0A0A0A] border-[#E8E2D8] dark:border-[#22201D] text-[#A09A90] dark:text-[#787268] line-through'
                              : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB]'
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>

                <div className="mt-4 pt-3 border-t border-[#EEE9E0] dark:border-[#1B1A17] flex items-baseline justify-between">
                  <span className="text-xs font-medium text-[#716D65] dark:text-[#A8A298]">Trimmed Total</span>
                  <span className="text-2xl font-extrabold text-[#2861CE] dark:text-[#6CA2FF] font-mono-tabular">
                    {aoTotal.toFixed(1)}
                  </span>
                </div>
              </div>
            </div>

            {/* AUTO TIE-BREAK STATUS OR ROUND 2 TRIGGER */}
            {pointScoresReady && resolution.tieBreakMethod && resolution.winnerSide && (
              <div className="mt-4 rounded-[12px] bg-[#32835C]/10 border border-[#32835C]/35 px-4 py-3 text-xs text-[#27251F] dark:text-[#F5F2EB] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-[#32835C] dark:text-[#4BC489]">Tie-Break Resolved Automatically: </span>
                  Trimmed totals are tied at {akaTotal.toFixed(1)}, resolved by{' '}
                  <span className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">{resolution.tieBreakMethod}</span>.
                </div>
                <span className="font-bold text-[#32835C] dark:text-[#4BC489]">
                  Winner: {resolution.winnerSide === 'aka' ? bout.aka?.name : bout.ao?.name} (
                  {resolution.winnerSide.toUpperCase()})
                </span>
              </div>
            )}

            {pointScoresReady && resolution.requiresRound2 && (
              <div className="mt-4 rounded-[16px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/45 p-4 space-y-3">
                <div className="text-xs font-bold text-[#9C6C22] dark:text-[#EAB354]">
                  Complete Tie Detected ({akaTotal.toFixed(1)} - {aoTotal.toFixed(1)})
                </div>
                <p className="text-xs text-[#716D65] dark:text-[#A8A298] leading-relaxed">
                  {tieBreakRound < 2
                    ? 'Trimmed total, Full Judge Sum, Highest Min Score, and Highest Max Score are all identical. Start Round 2 (Tie-Break Kata) to score a decisive second Kata.'
                    : `Round ${tieBreakRound} trimmed score and all automatic tie-breakers remain identical. Run another tie-break Kata or declare the winner by Hantei (Judges' Decision).`}
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleStartRound2()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#B9954D] hover:bg-[#A7833D] disabled:opacity-50 rounded-[10px] transition-colors"
                  >
                    <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
                    {tieBreakRound < 2
                      ? 'Start Round 2 (Tie-Break Kata)'
                      : `Start Round ${tieBreakRound + 1}`}
                  </button>

                  {tieBreakRound >= 2 && (
                    <>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSave('aka')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-[#C83E35] hover:bg-[#B2332B] disabled:opacity-50 rounded-[10px] transition-colors"
                      >
                        <Award className="w-3.5 h-3.5" aria-hidden="true" />
                        AKA Hantei
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSave('ao')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-[#2861CE] hover:bg-[#2050AE] disabled:opacity-50 rounded-[10px] transition-colors"
                      >
                        <Award className="w-3.5 h-3.5" aria-hidden="true" />
                        AO Hantei
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-4">
              Type 2 digits per judge (e.g. &ldquo;85&rdquo; → 8.5) to auto-format and advance across AKA J1–J5 → AO J1–J5. With 5 judges, highest and lowest scores are dropped; ties auto-check Full Sum, Highest Low, and Highest High before Round 2.
            </p>
          </>
        )}

        {error && (
          <div className="mt-3 text-xs text-[#C83E35] dark:text-[#F26B61] bg-[#C83E35]/10 border border-[#C83E35]/35 rounded-[10px] px-3 py-2">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-3 mt-6 pt-4 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
          >
            Cancel
          </button>
          <button
            ref={saveBtnRef}
            type="button"
            disabled={
              saving ||
              (judgingSystem === 'scoring'
                ? pointScoresReady && resolution.requiresRound2
                : !allFlagsCast || !flagsWinner)
            }
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#32835C] hover:bg-[#296D4C] disabled:opacity-50 rounded-[10px] transition-colors"
          >
            <Trophy className="w-4 h-4" aria-hidden="true" />
            {saving
              ? 'Saving...'
              : judgingSystem === 'flags'
                ? flagsWinner
                  ? `Confirm & Save ${flagsWinner.toUpperCase()} (${Math.max(akaFlags, aoFlags)}-${Math.min(akaFlags, aoFlags)})`
                  : 'Select Flags'
                : 'Confirm & Save Score'}
          </button>
        </div>
      </div>

      <ArenaDisplayModal
        open={arenaOpen}
        mode="kata"
        bout={{ ...bout, tieBreakRound }}
        divisionName={divisionName}
        roundLabel={roundLabel}
        kata={
          judgingSystem === 'flags'
            ? {
                akaJudgeScores: Array.from({ length: 5 }, (_, i) =>
                  i < flagJudgeCount ? (activeFlags[i] === 'aka' ? 1 : 0) : null,
                ),
                aoJudgeScores: Array.from({ length: 5 }, (_, i) =>
                  i < flagJudgeCount ? (activeFlags[i] === 'ao' ? 1 : 0) : null,
                ),
                akaTotal: akaFlags,
                aoTotal: aoFlags,
                tieBreakRound,
                judgingSystem: 'flags',
                flagScores: { aka: akaFlags, ao: aoFlags },
              }
            : {
                akaJudgeScores: akaNums,
                aoJudgeScores: aoNums,
                akaTotal,
                aoTotal,
                tieBreakRound,
                judgingSystem: 'scoring',
              }
        }
        onClose={() => setArenaOpen(false)}
      />
    </div>
  );
}
