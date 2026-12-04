import { useEffect, useRef, useState } from 'react';
import { Award, ExternalLink, Flag, Monitor, RotateCw, Tablet, Trophy, X } from 'lucide-react';
import type { Bout, BoutSide, JudgeKataInput } from '../types';
import {
  getArenaSpectatorHref,
  openArenaSpectatorWindow,
  publishLiveArena,
} from '../utils/arenaSync';
import { playTimeUpBuzzer, warmUpAudioContext } from '../utils/audio';
import { fetchJudgeState, subscribeJudgeChannel } from '../utils/judgeSync';
import { resolveKataOutcome } from '../utils/tournament';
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

  useEffect(() => {
    if (!bout || !judgeKeypadsEnabled) {
      setTabletKataInputs([]);
      return;
    }
    let cancelled = false;
    const syncOnce = async () => {
      try {
        const res = await fetchJudgeState({
          tatami: tatami || undefined,
          boutId: bout.id,
        });
        if (res && !cancelled) setTabletKataInputs(res.kataInputs);
      } catch {
        // ignore
      }
    };
    void syncOnce();
    const unsub = subscribeJudgeChannel({
      onInit: ({ kataInputs }) => {
        if (!cancelled) setTabletKataInputs(kataInputs);
      },
      onKataUpdated: (kataInputs) => {
        if (!cancelled) setTabletKataInputs(kataInputs);
      },
      onCleared: ({ kataInputs }) => {
        if (!cancelled) setTabletKataInputs(kataInputs);
      },
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [bout, judgeKeypadsEnabled, tatami]);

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
      playTimeUpBuzzer();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Kata scores.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kata-modal-title"
        className="w-full max-w-2xl rounded-xl bg-[#111827] border border-slate-800 p-6 shadow-2xl max-h-[92vh] overflow-y-auto scrollbar-thin"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 id="kata-modal-title" className="text-lg font-bold text-white">
                Kata Judging Panel · Bout {bout.number}
              </h2>
              {tieBreakRound >= 2 && (
                <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/70 text-amber-300 text-[11px] font-extrabold font-mono-tabular uppercase">
                  Round {tieBreakRound} · Tie-Break
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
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
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-200 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
              TV Window
            </a>
            <button
              type="button"
              onClick={() => setArenaOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-200 bg-blue-950/60 hover:bg-blue-900/70 border border-blue-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
              Arena Display
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Kata judging modal"
              className="p-1 text-slate-400 hover:text-white rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* SYSTEM MODE SELECTOR: POINT SCORING (DEFAULT) VS WKF FLAG SYSTEM */}
        <div className="mt-4 p-3 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-slate-300">Judging System:</span>
            <div className="inline-flex p-0.5 rounded-lg bg-slate-950 border border-slate-700">
              <button
                type="button"
                onClick={() => setJudgingSystem('scoring')}
                className={`px-3 py-1 text-xs font-bold rounded-md transition-all ${
                  judgingSystem === 'scoring'
                    ? 'bg-amber-400 text-slate-950 shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Point Scoring (Default)
              </button>
              <button
                type="button"
                onClick={() => setJudgingSystem('flags')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-md transition-all ${
                  judgingSystem === 'flags'
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Flag className="w-3 h-3" />
                WKF Flag System
              </button>
            </div>
          </div>

          {judgingSystem === 'flags' && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">Judges:</span>
              <div className="inline-flex p-0.5 rounded-lg bg-slate-950 border border-slate-700">
                <button
                  type="button"
                  onClick={() => setFlagJudgeCount(5)}
                  className={`px-2.5 py-0.5 text-xs font-bold rounded ${
                    flagJudgeCount === 5
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  5 Judges (Standard)
                </button>
                <button
                  type="button"
                  onClick={() => setFlagJudgeCount(3)}
                  className={`px-2.5 py-0.5 text-xs font-bold rounded ${
                    flagJudgeCount === 3
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  3 Judges
                </button>
              </div>
            </div>
          )}
        </div>

        {judgeKeypadsEnabled &&
          (() => {
            const matching = tabletKataInputs.filter(
              (k) => (!k.boutId || k.boutId === bout.id) && (!tatami || k.tatami === tatami),
            );
            const applyTabletScores = () => {
              if (judgingSystem === 'flags') {
                const nextFlags: Array<BoutSide | null> = [...judgeFlags];
                for (const k of matching) {
                  if (k.flagSide) nextFlags[k.judgeSlot - 1] = k.flagSide;
                }
                setJudgeFlags(nextFlags);
              } else {
                const nextAka = [...akaInputs];
                const nextAo = [...aoInputs];
                for (const k of matching) {
                  if (typeof k.score === 'number') {
                    if (k.side === 'aka') nextAka[k.judgeSlot - 1] = k.score.toFixed(1);
                    else nextAo[k.judgeSlot - 1] = k.score.toFixed(1);
                  }
                }
                setAkaInputs(nextAka);
                setAoInputs(nextAo);
              }
            };
            return (
              <div className="mt-3 rounded-xl bg-violet-950/35 border border-violet-700/60 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-2 text-violet-200 font-semibold">
                  <Tablet className="w-3.5 h-3.5 text-violet-400" />
                  5-Tablet Judge Inputs:{' '}
                  <strong className="font-mono-tabular text-white">{matching.length}</strong> received
                </span>
                <button
                  type="button"
                  disabled={matching.length === 0}
                  onClick={applyTabletScores}
                  className="px-3 py-1 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white font-bold text-[11px] transition-colors"
                >
                  Import Tablet {judgingSystem === 'flags' ? 'Flags' : 'Scores'}
                </button>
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
                className={`rounded-xl p-4 border transition-colors ${
                  flagsWinner === 'aka'
                    ? 'bg-red-950/90 border-red-500 ring-2 ring-red-500/50'
                    : 'bg-red-950/40 border-red-900/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-red-300">AKA (Red)</span>
                  <div className="flex items-center gap-1.5">
                    {onDeclareKiken && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleKikenWithdrawal('aka')}
                        title="AKA withdraws (Kiken) — AO automatically wins"
                        className="px-2 py-0.5 rounded bg-amber-950/70 hover:bg-amber-900 border border-amber-500/60 text-amber-200 text-[10px] font-bold disabled:opacity-40 transition-colors"
                      >
                        Kiken
                      </button>
                    )}
                    <span className="text-xs font-semibold px-2 py-0.5 rounded bg-red-900/60 text-red-200">
                      {flagsWinner === 'aka' ? '★ WINNER' : 'Red Flag'}
                    </span>
                  </div>
                </div>
                <div className="text-lg font-extrabold text-white mt-1">
                  {bout.aka?.name ?? 'TBD'}
                </div>
                <div className="text-xs text-red-200/70">{bout.aka?.dojo ?? ''}</div>
                <div className="mt-3 pt-3 border-t border-red-900/60 flex items-baseline justify-between">
                  <span className="text-xs font-medium text-red-200/80">Flags Awarded</span>
                  <span className="text-3xl font-extrabold text-white font-mono-tabular">
                    {akaFlags}
                  </span>
                </div>
              </div>

              {/* AO */}
              <div
                className={`rounded-xl p-4 border transition-colors ${
                  flagsWinner === 'ao'
                    ? 'bg-blue-950/90 border-blue-500 ring-2 ring-blue-500/50'
                    : 'bg-blue-950/40 border-blue-900/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-blue-300">AO (Blue)</span>
                  <div className="flex items-center gap-1.5">
                    {onDeclareKiken && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleKikenWithdrawal('ao')}
                        title="AO withdraws (Kiken) — AKA automatically wins"
                        className="px-2 py-0.5 rounded bg-amber-950/70 hover:bg-amber-900 border border-amber-500/60 text-amber-200 text-[10px] font-bold disabled:opacity-40 transition-colors"
                      >
                        Kiken
                      </button>
                    )}
                    <span className="text-xs font-semibold px-2 py-0.5 rounded bg-blue-900/60 text-blue-200">
                      {flagsWinner === 'ao' ? '★ WINNER' : 'Blue Flag'}
                    </span>
                  </div>
                </div>
                <div className="text-lg font-extrabold text-white mt-1">
                  {bout.ao?.name ?? 'TBD'}
                </div>
                <div className="text-xs text-blue-200/70">{bout.ao?.dojo ?? ''}</div>
                <div className="mt-3 pt-3 border-t border-blue-900/60 flex items-baseline justify-between">
                  <span className="text-xs font-medium text-blue-200/80">Flags Awarded</span>
                  <span className="text-3xl font-extrabold text-white font-mono-tabular">
                    {aoFlags}
                  </span>
                </div>
              </div>
            </div>

            {/* Quick WKF Presets */}
            <div className="p-3 rounded-lg bg-slate-900/60 border border-slate-800">
              <div className="text-[11px] font-semibold text-slate-400 mb-2">
                Quick WKF Presets ({flagJudgeCount} Judges):
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {flagJudgeCount === 5 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(5, 0)}
                      className="px-2.5 py-1 text-xs font-bold rounded bg-red-900/70 hover:bg-red-800 text-red-200 border border-red-700/60 transition-colors"
                    >
                      5 - 0 AKA
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(4, 1)}
                      className="px-2.5 py-1 text-xs font-bold rounded bg-red-900/50 hover:bg-red-800 text-red-200 border border-red-700/50 transition-colors"
                    >
                      4 - 1 AKA
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(3, 2)}
                      className="px-2.5 py-1 text-xs font-bold rounded bg-red-900/40 hover:bg-red-800 text-red-200 border border-red-700/40 transition-colors"
                    >
                      3 - 2 AKA
                    </button>
                    <span className="text-slate-600">|</span>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(2, 3)}
                      className="px-2.5 py-1 text-xs font-bold rounded bg-blue-900/40 hover:bg-blue-800 text-blue-200 border border-blue-700/40 transition-colors"
                    >
                      3 - 2 AO
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(1, 4)}
                      className="px-2.5 py-1 text-xs font-bold rounded bg-blue-900/50 hover:bg-blue-800 text-blue-200 border border-blue-700/50 transition-colors"
                    >
                      4 - 1 AO
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(0, 5)}
                      className="px-2.5 py-1 text-xs font-bold rounded bg-blue-900/70 hover:bg-blue-800 text-blue-200 border border-blue-700/60 transition-colors"
                    >
                      5 - 0 AO
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(3, 0)}
                      className="px-2.5 py-1 text-xs font-bold rounded bg-red-900/70 hover:bg-red-800 text-red-200 border border-red-700/60 transition-colors"
                    >
                      3 - 0 AKA
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(2, 1)}
                      className="px-2.5 py-1 text-xs font-bold rounded bg-red-900/50 hover:bg-red-800 text-red-200 border border-red-700/50 transition-colors"
                    >
                      2 - 1 AKA
                    </button>
                    <span className="text-slate-600">|</span>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(1, 2)}
                      className="px-2.5 py-1 text-xs font-bold rounded bg-blue-900/50 hover:bg-blue-800 text-blue-200 border border-blue-700/50 transition-colors"
                    >
                      2 - 1 AO
                    </button>
                    <button
                      type="button"
                      onClick={() => applyFlagPreset(0, 3)}
                      className="px-2.5 py-1 text-xs font-bold rounded bg-blue-900/70 hover:bg-blue-800 text-blue-200 border border-blue-700/60 transition-colors"
                    >
                      3 - 0 AO
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Individual Judge Flag Toggles */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-300">
                Judge Votes ({flagsCastCount}/{flagJudgeCount} cast):
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                {Array.from({ length: flagJudgeCount }, (_, idx) => {
                  const vote = judgeFlags[idx];
                  return (
                    <div
                      key={idx}
                      className="p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-center flex flex-col justify-between gap-2"
                    >
                      <span className="text-xs font-extrabold text-slate-400 font-mono-tabular">
                        Judge {idx + 1}
                      </span>
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() => setJudgeVote(idx, 'aka')}
                          className={`py-1.5 px-1 rounded text-xs font-bold transition-all ${
                            vote === 'aka'
                              ? 'bg-red-600 text-white ring-2 ring-red-400'
                              : 'bg-red-950/40 text-red-300/80 hover:bg-red-900/50 border border-red-900/50'
                          }`}
                        >
                          🔴 AKA
                        </button>
                        <button
                          type="button"
                          onClick={() => setJudgeVote(idx, 'ao')}
                          className={`py-1.5 px-1 rounded text-xs font-bold transition-all ${
                            vote === 'ao'
                              ? 'bg-blue-600 text-white ring-2 ring-blue-400'
                              : 'bg-blue-950/40 text-blue-300/80 hover:bg-blue-900/50 border border-blue-900/50'
                          }`}
                        >
                          🔵 AO
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* WKF Rule Status Box */}
            <div
              className={`p-3 rounded-lg border text-xs flex items-center justify-between gap-3 ${
                flagsWinner
                  ? 'bg-emerald-950/50 border-emerald-700 text-emerald-200'
                  : 'bg-slate-900 border-slate-800 text-slate-300'
              }`}
            >
              <div>
                <span className="font-bold">WKF Rule: </span>
                Majority vote of an odd number of judges ({majorityNeeded} of {flagJudgeCount})
                decides the winner immediately.
              </div>
              {flagsWinner && (
                <span className="font-extrabold text-white text-sm shrink-0">
                  Majority: {flagsWinner === 'aka' ? '🔴 AKA' : '🔵 AO'} ({Math.max(akaFlags, aoFlags)}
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
              <div className="rounded-xl bg-red-950/60 border border-red-900/70 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-red-300">AKA (Red)</div>
                  {onDeclareKiken && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleKikenWithdrawal('aka')}
                      title="AKA withdraws (Kiken) — AO automatically wins"
                      className="px-2 py-0.5 rounded bg-amber-950/70 hover:bg-amber-900 border border-amber-500/60 text-amber-200 text-[10px] font-bold disabled:opacity-40 transition-colors"
                    >
                      Kiken
                    </button>
                  )}
                </div>
                <div className="text-base font-extrabold text-white mt-0.5">
                  {bout.aka?.name ?? 'TBD'}
                </div>
                <div className="text-xs text-red-200/70">{bout.aka?.dojo ?? ''}</div>

                <div className="grid grid-cols-5 gap-2 mt-4">
                  {akaInputs.map((val, idx) => {
                    const isDropped = akaDropped.has(idx);
                    return (
                      <div key={idx}>
                        <div className="flex items-center justify-between text-[10px] text-red-200/70 mb-1 font-mono-tabular">
                          <span>J{idx + 1}</span>
                          {isDropped && (
                            <span className="text-[9px] font-bold text-rose-300 uppercase">Drop</span>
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
                          className={`w-full px-1.5 py-2 text-base bg-slate-950 border rounded font-mono-tabular font-bold text-center focus:outline-none focus:border-amber-400 ${
                            isDropped
                              ? 'border-red-950/60 text-slate-400 line-through opacity-70'
                              : 'border-red-900/70 text-white'
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>

                <div className="mt-4 pt-3 border-t border-red-900/60 flex items-baseline justify-between">
                  <span className="text-xs font-medium text-red-200/80">Trimmed Total</span>
                  <span className="text-2xl font-extrabold text-white font-mono-tabular">
                    {akaTotal.toFixed(1)}
                  </span>
                </div>
              </div>

              {/* AO */}
              <div className="rounded-xl bg-blue-950/60 border border-blue-900/70 p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-blue-300">AO (Blue)</div>
                  {onDeclareKiken && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleKikenWithdrawal('ao')}
                      title="AO withdraws (Kiken) — AKA automatically wins"
                      className="px-2 py-0.5 rounded bg-amber-950/70 hover:bg-amber-900 border border-amber-500/60 text-amber-200 text-[10px] font-bold disabled:opacity-40 transition-colors"
                    >
                      Kiken
                    </button>
                  )}
                </div>
                <div className="text-base font-extrabold text-white mt-0.5">
                  {bout.ao?.name ?? 'TBD'}
                </div>
                <div className="text-xs text-blue-200/70">{bout.ao?.dojo ?? ''}</div>

                <div className="grid grid-cols-5 gap-2 mt-4">
                  {aoInputs.map((val, idx) => {
                    const isDropped = aoDropped.has(idx);
                    return (
                      <div key={idx}>
                        <div className="flex items-center justify-between text-[10px] text-blue-200/70 mb-1 font-mono-tabular">
                          <span>J{idx + 1}</span>
                          {isDropped && (
                            <span className="text-[9px] font-bold text-rose-300 uppercase">Drop</span>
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
                          className={`w-full px-1.5 py-2 text-base bg-slate-950 border rounded font-mono-tabular font-bold text-center focus:outline-none focus:border-amber-400 ${
                            isDropped
                              ? 'border-blue-950/60 text-slate-400 line-through opacity-70'
                              : 'border-blue-900/70 text-white'
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>

                <div className="mt-4 pt-3 border-t border-blue-900/60 flex items-baseline justify-between">
                  <span className="text-xs font-medium text-blue-200/80">Trimmed Total</span>
                  <span className="text-2xl font-extrabold text-white font-mono-tabular">
                    {aoTotal.toFixed(1)}
                  </span>
                </div>
              </div>
            </div>

            {/* AUTO TIE-BREAK STATUS OR ROUND 2 TRIGGER */}
            {pointScoresReady && resolution.tieBreakMethod && resolution.winnerSide && (
              <div className="mt-4 rounded-lg bg-emerald-950/45 border border-emerald-700/70 px-4 py-3 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-emerald-300">Tie-Break Resolved Automatically: </span>
                  Trimmed totals are tied at {akaTotal.toFixed(1)}, resolved by{' '}
                  <span className="font-semibold text-white">{resolution.tieBreakMethod}</span>.
                </div>
                <span className="font-bold text-white">
                  Winner: {resolution.winnerSide === 'aka' ? bout.aka?.name : bout.ao?.name} (
                  {resolution.winnerSide.toUpperCase()})
                </span>
              </div>
            )}

            {pointScoresReady && resolution.requiresRound2 && (
              <div className="mt-4 rounded-xl bg-amber-950/40 border border-amber-500/60 p-4 space-y-3">
                <div className="text-xs font-bold text-amber-300">
                  Complete Tie Detected ({akaTotal.toFixed(1)} - {aoTotal.toFixed(1)})
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {tieBreakRound < 2
                    ? 'Trimmed total, Full Judge Sum, Highest Min Score, and Highest Max Score are all identical. Start Round 2 (Tie-Break Kata) to score a decisive second Kata.'
                    : `Round ${tieBreakRound} trimmed score and all automatic tie-breakers remain identical. Run another tie-break Kata or declare the winner by Hantei (Judges' Decision).`}
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleStartRound2()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-50 rounded-lg transition-colors"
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
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-red-700 hover:bg-red-600 disabled:opacity-50 rounded-lg transition-colors"
                      >
                        <Award className="w-3.5 h-3.5" aria-hidden="true" />
                        AKA Hantei
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSave('ao')}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-white bg-blue-700 hover:bg-blue-600 disabled:opacity-50 rounded-lg transition-colors"
                      >
                        <Award className="w-3.5 h-3.5" aria-hidden="true" />
                        AO Hantei
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            <p className="text-xs text-slate-400 mt-4">
              Type 2 digits per judge (e.g. &ldquo;85&rdquo; → 8.5) to auto-format and advance across AKA J1–J5 → AO J1–J5. With 5 judges, highest and lowest scores are dropped; ties auto-check Full Sum, Highest Low, and Highest High before Round 2.
            </p>
          </>
        )}

        {error && (
          <div className="mt-3 text-xs text-red-300 bg-red-950/60 border border-red-800 rounded-lg px-3 py-2">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-3 mt-6">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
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
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-colors"
          >
            <Trophy className="w-4 h-4" aria-hidden="true" />
            {saving
              ? 'Saving...'
              : judgingSystem === 'flags'
                ? flagsWinner
                  ? `Declare ${flagsWinner.toUpperCase()} Winner (${Math.max(akaFlags, aoFlags)}-${Math.min(akaFlags, aoFlags)})`
                  : 'Select Flags'
                : 'Determine Winner & Advance'}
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
