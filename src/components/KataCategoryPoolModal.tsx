import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  RotateCcw,
  Search,
  Trophy,
  Tv,
  UserCheck,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import type { Athlete, Bout, Bracket, KataPoolScoreEntry } from '../types';
import {
  getArenaSpectatorHref,
  openArenaSpectatorWindow,
  publishLiveArena,
  type LiveArenaKataPoolState,
} from '../utils/arenaSync';
import { announcePlayerName, playTimeUpBuzzer, warmUpAudioContext } from '../utils/audio';
import { analyzeKataPoolStandings, calcKataTotal } from '../utils/tournament';
import { ArenaDisplayModal } from './ArenaDisplayModal';

interface KataCategoryPoolModalProps {
  open: boolean;
  brackets: Bracket[];
  athletes: Athlete[];
  initialBracketId?: string | null;
  initialAthleteId?: string | null;
  onClose: () => void;
  onSavePoolEntry: (
    bracketId: string,
    entry: {
      athleteId: string;
      name: string;
      dojo: string;
      judgeScores: Array<number | null>;
      round2JudgeScores?: Array<number | null>;
    },
  ) => Promise<void>;
  onDeletePoolEntry: (bracketId: string, athleteId: string) => Promise<void>;
  onPoolCompleted?: (payload: { bracket: Bracket; ranked: KataPoolScoreEntry[] }) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

interface CategoryCompetitor {
  id: string;
  name: string;
  dojo: string;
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

export function KataCategoryPoolModal({
  open,
  brackets,
  athletes,
  initialBracketId,
  initialAthleteId,
  onClose,
  onSavePoolEntry,
  onDeletePoolEntry,
  onPoolCompleted,
  onNotify,
}: KataCategoryPoolModalProps) {
  const kataBrackets = useMemo(
    () => brackets.filter((b) => b.discipline === 'kata'),
    [brackets],
  );

  const [selectedBracketId, setSelectedBracketId] = useState<string>(
    initialBracketId || kataBrackets[0]?.id || '',
  );
  const [selectedAthleteId, setSelectedAthleteId] = useState<string>('');
  const [judgeInputs, setJudgeInputs] = useState<string[]>(Array(5).fill(''));
  const [round2Inputs, setRound2Inputs] = useState<string[]>(Array(5).fill(''));
  const [showRound2Panel, setShowRound2Panel] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [rosterFilter, setRosterFilter] = useState<'all' | 'pending' | 'scored'>('all');
  const [saving, setSaving] = useState(false);
  const [poolArenaDisplayOpen, setPoolArenaDisplayOpen] = useState(false);

  const judgeInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const round2InputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const saveNextBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastBracketInitKeyRef = useRef<string>('__CLOSED__');
  const lastAthleteInitKeyRef = useRef<string>('__CLOSED__');

  useEffect(() => {
    if (!open) setPoolArenaDisplayOpen(false);
  }, [open]);

  // Sync initialBracketId only when modal opens or initialBracketId prop changes
  useEffect(() => {
    if (!open) {
      lastBracketInitKeyRef.current = '__CLOSED__';
      return;
    }
    const bracketKey = initialBracketId ?? '';
    if (lastBracketInitKeyRef.current !== bracketKey) {
      lastBracketInitKeyRef.current = bracketKey;
      if (initialBracketId && kataBrackets.some((b) => b.id === initialBracketId)) {
        setSelectedBracketId(initialBracketId);
        return;
      }
    }
    if (
      kataBrackets.length > 0 &&
      (!selectedBracketId || !kataBrackets.some((b) => b.id === selectedBracketId))
    ) {
      setSelectedBracketId(kataBrackets[0].id);
    }
  }, [open, initialBracketId, kataBrackets, selectedBracketId]);

  const activeBracket = useMemo(
    () => kataBrackets.find((b) => b.id === selectedBracketId) ?? null,
    [kataBrackets, selectedBracketId],
  );

  // Collect competitors in this category
  const categoryCompetitors = useMemo<CategoryCompetitor[]>(() => {
    if (!activeBracket) return [];
    const divisionAthletes = athletes.filter(
      (a) =>
        (a.discipline === 'Kata' || a.discipline === 'Both') &&
        a.kataDivision === activeBracket.divisionName,
    );
    if (divisionAthletes.length > 0) {
      return divisionAthletes.map((a) => ({ id: a.id, name: a.name, dojo: a.dojo }));
    }

    const fallback = new Map<string, CategoryCompetitor>();
    for (const round of activeBracket.rounds) {
      for (const bout of round) {
        if (bout.aka && !bout.aka.isBye) fallback.set(bout.aka.id, bout.aka);
        if (bout.ao && !bout.ao.isBye) fallback.set(bout.ao.id, bout.ao);
      }
    }
    return Array.from(fallback.values());
  }, [activeBracket, athletes]);

  const savedPoolMap = useMemo<Record<string, KataPoolScoreEntry>>(
    () => activeBracket?.kataPoolScores ?? {},
    [activeBracket],
  );

  const standingsAnalysis = useMemo(
    () => analyzeKataPoolStandings(Object.values(savedPoolMap)),
    [savedPoolMap],
  );
  const rankedStandings = standingsAnalysis.rankedEntries;
  const analysisById = standingsAnalysis.byAthleteId;
  const hasUnresolvedTies = standingsAnalysis.hasUnresolvedTies;

  const rankIndexById = useMemo(() => {
    const map = new Map<string, number>();
    rankedStandings.forEach((entry, idx) => {
      map.set(entry.athleteId, analysisById[entry.athleteId]?.rank ?? idx + 1);
    });
    return map;
  }, [rankedStandings, analysisById]);

  // Pick competitor only when modal opens, initialAthleteId changes, or current selection is missing
  useEffect(() => {
    if (!open) {
      lastAthleteInitKeyRef.current = '__CLOSED__';
      return;
    }
    if (categoryCompetitors.length === 0) return;

    const initKey = `${selectedBracketId}|${initialAthleteId ?? ''}`;
    if (lastAthleteInitKeyRef.current !== initKey) {
      lastAthleteInitKeyRef.current = initKey;
      if (initialAthleteId && categoryCompetitors.some((c) => c.id === initialAthleteId)) {
        setSelectedAthleteId(initialAthleteId);
        return;
      }
    }

    if (!selectedAthleteId || !categoryCompetitors.some((c) => c.id === selectedAthleteId)) {
      const firstPending = categoryCompetitors.find((c) => !savedPoolMap[c.id]);
      setSelectedAthleteId(firstPending?.id ?? categoryCompetitors[0].id);
    }
  }, [open, initialAthleteId, selectedBracketId, categoryCompetitors, savedPoolMap, selectedAthleteId]);

  const activeCompetitor = useMemo(
    () => categoryCompetitors.find((c) => c.id === selectedAthleteId) ?? null,
    [categoryCompetitors, selectedAthleteId],
  );

  // Hydrate judge inputs when switching selected competitor
  useEffect(() => {
    if (!activeCompetitor) {
      setJudgeInputs(Array(5).fill(''));
      setRound2Inputs(Array(5).fill(''));
      setShowRound2Panel(false);
      return;
    }
    const existing = savedPoolMap[activeCompetitor.id];
    const activeInfo = analysisById[activeCompetitor.id];
    if (existing) {
      setJudgeInputs(
        Array.from({ length: 5 }, (_, i) => {
          const val = existing.judgeScores[i];
          return typeof val === 'number' && !Number.isNaN(val) ? val.toFixed(1) : '';
        }),
      );
      const r2Existing = existing.round2JudgeScores ?? [];
      const hasAnyR2 = r2Existing.some((v) => typeof v === 'number' && !Number.isNaN(v));
      setRound2Inputs(
        Array.from({ length: 5 }, (_, i) => {
          const val = r2Existing[i];
          return typeof val === 'number' && !Number.isNaN(val) ? val.toFixed(1) : '';
        }),
      );
      setShowRound2Panel(hasAnyR2 || Boolean(activeInfo?.isUnresolvedTie));
      window.setTimeout(() => {
        if (activeInfo?.isUnresolvedTie && !activeInfo.hasRound2) {
          round2InputRefs.current[0]?.focus();
        } else {
          judgeInputRefs.current[0]?.focus();
        }
      }, 40);
    } else {
      setJudgeInputs(Array(5).fill(''));
      setRound2Inputs(Array(5).fill(''));
      setShowRound2Panel(false);
      window.setTimeout(() => {
        judgeInputRefs.current[0]?.focus();
      }, 40);
    }
  }, [activeCompetitor?.id, selectedBracketId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !poolArenaDisplayOpen) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, poolArenaDisplayOpen]);

  const parsedJudgeScores = judgeInputs.map(parseWkfScore);
  const validJudgeCount = parsedJudgeScores.filter((v) => v !== null).length;
  const activeTrimmedTotal = calcKataTotal(parsedJudgeScores);
  const fullSum =
    Math.round(
      parsedJudgeScores
        .filter((v): v is number => v !== null)
        .reduce((a, b) => a + b, 0) * 10,
    ) / 10;

  const parsedRound2Scores = round2Inputs.map(parseWkfScore);
  const validRound2Count = parsedRound2Scores.filter((v) => v !== null).length;
  const activeRound2TrimmedTotal = calcKataTotal(parsedRound2Scores);
  const round2FullSum =
    Math.round(
      parsedRound2Scores
        .filter((v): v is number => v !== null)
        .reduce((a, b) => a + b, 0) * 10,
    ) / 10;

  // Determine which judge indices are dropped (lowest & highest when 5 scores entered)
  const getDroppedSet = (scores: Array<number | null>) => {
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
  };

  const droppedIndices = useMemo(() => getDroppedSet(parsedJudgeScores), [parsedJudgeScores]);
  const round2DroppedIndices = useMemo(
    () => getDroppedSet(parsedRound2Scores),
    [parsedRound2Scores],
  );

  const scoredCount = categoryCompetitors.filter((c) => Boolean(savedPoolMap[c.id])).length;
  const allCompetitorsScored =
    categoryCompetitors.length > 0 && scoredCount === categoryCompetitors.length;

  const activeOrderNumber = useMemo(() => {
    if (!activeCompetitor) return 1;
    const idx = categoryCompetitors.findIndex((c) => c.id === activeCompetitor.id);
    return idx >= 0 ? idx + 1 : 1;
  }, [activeCompetitor, categoryCompetitors]);

  const liveKataPoolState = useMemo<LiveArenaKataPoolState | undefined>(() => {
    if (!activeBracket || !activeCompetitor) return undefined;
    return {
      divisionName: activeBracket.divisionName,
      activeAthleteId: activeCompetitor.id,
      activeName: activeCompetitor.name,
      activeDojo: activeCompetitor.dojo,
      activeOrder: activeOrderNumber,
      totalCompetitors: categoryCompetitors.length,
      scoredCount,
      allScored: allCompetitorsScored,
      hasUnresolvedTies,
      activeJudgeScores: parsedJudgeScores,
      activeTotal: activeTrimmedTotal,
      activeRound2JudgeScores: parsedRound2Scores,
      activeRound2Total: activeRound2TrimmedTotal,
      showRound2: showRound2Panel || validRound2Count > 0,
      standings: rankedStandings.map((entry, idx) => {
        const info = analysisById[entry.athleteId];
        return {
          athleteId: entry.athleteId,
          rank: info?.rank ?? idx + 1,
          name: entry.name,
          dojo: entry.dojo,
          judgeScores: entry.judgeScores,
          totalScore: entry.totalScore,
          round2JudgeScores: entry.round2JudgeScores,
          round2TotalScore: entry.round2TotalScore,
          tieBreakReason: info?.tieBreakReason ?? null,
          isUnresolvedTie: Boolean(info?.isUnresolvedTie),
          hasRound2: Boolean(info?.hasRound2),
        };
      }),
    };
  }, [
    activeBracket,
    activeCompetitor,
    activeOrderNumber,
    categoryCompetitors.length,
    scoredCount,
    allCompetitorsScored,
    hasUnresolvedTies,
    parsedJudgeScores,
    activeTrimmedTotal,
    parsedRound2Scores,
    activeRound2TrimmedTotal,
    showRound2Panel,
    validRound2Count,
    rankedStandings,
    analysisById,
  ]);

  const livePoolBout = useMemo<Bout | null>(() => {
    if (!activeBracket || !activeCompetitor) return null;
    const currentLeader = rankedStandings[0] ?? null;
    const leaderUnresolved = currentLeader
      ? Boolean(analysisById[currentLeader.athleteId]?.isUnresolvedTie)
      : false;
    return {
      id: `pool-${activeBracket.id}-${activeCompetitor.id}`,
      bracketId: activeBracket.id,
      round: 1,
      slotIndex: 0,
      number: activeOrderNumber,
      aka: {
        id: activeCompetitor.id,
        name: activeCompetitor.name,
        dojo: activeCompetitor.dojo,
      },
      ao: currentLeader
        ? {
            id: currentLeader.athleteId,
            name: `${leaderUnresolved ? 'Tied 1st' : '1st'} · ${currentLeader.name}`,
            dojo: currentLeader.dojo || 'Current Pool Leader',
          }
        : {
            id: 'POOL_LEADER',
            name: 'Category Top Score',
            dojo: 'Pool Leaderboard',
          },
      winner:
        allCompetitorsScored && !hasUnresolvedTies && currentLeader
          ? {
              id: currentLeader.athleteId,
              name: currentLeader.name,
              dojo: currentLeader.dojo,
            }
          : null,
      winReason:
        allCompetitorsScored && !hasUnresolvedTies && currentLeader ? 'Category Pool 1st' : null,
      isBye: false,
      akaScore: 0,
      aoScore: 0,
      akaPenalties: 0,
      aoPenalties: 0,
      akaSenshu: false,
      aoSenshu: false,
      durationSeconds: 120,
      remainingSeconds: 120,
      pointGap: 8,
      atoshiBarakuSeconds: 15,
      status: allCompetitorsScored && !hasUnresolvedTies ? 'completed' : 'in_progress',
    };
  }, [
    activeBracket,
    activeCompetitor,
    rankedStandings,
    analysisById,
    activeOrderNumber,
    allCompetitorsScored,
    hasUnresolvedTies,
  ]);

  const livePoolKataFallback = useMemo(() => {
    const currentLeader = rankedStandings[0] ?? null;
    return {
      akaJudgeScores: parsedJudgeScores,
      aoJudgeScores: currentLeader ? currentLeader.judgeScores : Array(5).fill(null),
      akaTotal: activeTrimmedTotal,
      aoTotal: currentLeader ? currentLeader.totalScore : 0,
      judgingSystem: 'scoring' as const,
    };
  }, [rankedStandings, parsedJudgeScores, activeTrimmedTotal]);

  // Publish live Kata pool athlete + Top 4 leaderboard to connected Arena TV window
  useEffect(() => {
    if (!open || !activeBracket || !livePoolBout || !liveKataPoolState) return;
    publishLiveArena({
      updatedAt: Date.now(),
      mode: 'kata',
      bout: livePoolBout,
      divisionName: `${activeBracket.divisionName} · Category Pool`,
      roundLabel:
        allCompetitorsScored && !hasUnresolvedTies
          ? 'Final Top 4 Standings'
          : `Competitor #${activeOrderNumber} of ${categoryCompetitors.length}`,
      kata: livePoolKataFallback,
      kataPool: liveKataPoolState,
    });
  }, [
    open,
    activeBracket,
    livePoolBout,
    liveKataPoolState,
    livePoolKataFallback,
    allCompetitorsScored,
    hasUnresolvedTies,
    activeOrderNumber,
    categoryCompetitors.length,
  ]);

  if (!open) return null;
  const top4 = rankedStandings.slice(0, 4);

  const filteredCompetitors = categoryCompetitors.filter((comp) => {
    const isScored = Boolean(savedPoolMap[comp.id]);
    if (rosterFilter === 'pending' && isScored) return false;
    if (rosterFilter === 'scored' && !isScored) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    return comp.name.toLowerCase().includes(q) || comp.dojo.toLowerCase().includes(q);
  });

  function handleJudgeChange(jIdx: number, rawVal: string) {
    // Allow digits and at most one decimal dot
    const sanitized = rawVal.replace(/[^\d.]/g, '');

    // Smart WKF auto-formatting: entering 2 raw digits like "21" -> "2.1", "85" -> "8.5"
    if (/^\d{2}$/.test(sanitized)) {
      const formatted = (parseInt(sanitized, 10) / 10).toFixed(1);
      setJudgeInputs((prev) => {
        const next = [...prev];
        next[jIdx] = formatted;
        return next;
      });
      if (jIdx < 4) {
        judgeInputRefs.current[jIdx + 1]?.focus();
        judgeInputRefs.current[jIdx + 1]?.select();
      } else {
        saveNextBtnRef.current?.focus();
      }
      return;
    }

    setJudgeInputs((prev) => {
      const next = [...prev];
      next[jIdx] = sanitized;
      return next;
    });
  }

  function handleJudgeBlur(jIdx: number, rawVal: string) {
    const parsed = parseWkfScore(rawVal);
    if (parsed !== null) {
      const formatted = parsed.toFixed(1);
      setJudgeInputs((prev) => {
        if (prev[jIdx] === formatted) return prev;
        const next = [...prev];
        next[jIdx] = formatted;
        return next;
      });
    }
  }

  function handleRound2JudgeChange(jIdx: number, rawVal: string) {
    const sanitized = rawVal.replace(/[^\d.]/g, '');

    if (/^\d{2}$/.test(sanitized)) {
      const formatted = (parseInt(sanitized, 10) / 10).toFixed(1);
      setRound2Inputs((prev) => {
        const next = [...prev];
        next[jIdx] = formatted;
        return next;
      });
      if (jIdx < 4) {
        round2InputRefs.current[jIdx + 1]?.focus();
        round2InputRefs.current[jIdx + 1]?.select();
      } else {
        saveNextBtnRef.current?.focus();
      }
      return;
    }

    setRound2Inputs((prev) => {
      const next = [...prev];
      next[jIdx] = sanitized;
      return next;
    });
  }

  function handleRound2JudgeBlur(jIdx: number, rawVal: string) {
    const parsed = parseWkfScore(rawVal);
    if (parsed !== null) {
      const formatted = parsed.toFixed(1);
      setRound2Inputs((prev) => {
        if (prev[jIdx] === formatted) return prev;
        const next = [...prev];
        next[jIdx] = formatted;
        return next;
      });
    }
  }

  function selectRelativeCompetitor(offset: -1 | 1) {
    if (categoryCompetitors.length === 0) return;
    const currIdx = categoryCompetitors.findIndex((c) => c.id === selectedAthleteId);
    const nextIdx =
      currIdx === -1
        ? 0
        : (currIdx + offset + categoryCompetitors.length) % categoryCompetitors.length;
    setSelectedAthleteId(categoryCompetitors[nextIdx].id);
  }

  async function handleSaveCompetitor(advanceToNext: boolean) {
    if (!activeBracket || !activeCompetitor) return;
    warmUpAudioContext();
    if (validJudgeCount < 3 || activeTrimmedTotal <= 0) {
      onNotify('Enter at least 3 judge scores (0.1–10.0) before saving.', 'error');
      return;
    }
    if (validRound2Count > 0 && (validRound2Count < 3 || activeRound2TrimmedTotal <= 0)) {
      onNotify('Round 2 Tie-Break requires at least 3 judge scores (0.1–10.0), or clear Round 2.', 'error');
      return;
    }

    setSaving(true);
    try {
      const existingEntry = savedPoolMap[activeCompetitor.id];
      const existingHasR2 = Boolean(existingEntry?.round2JudgeScores?.length);
      const round2Payload =
        validRound2Count >= 3 && activeRound2TrimmedTotal > 0
          ? parsedRound2Scores
          : existingHasR2 && validRound2Count === 0
            ? []
            : undefined;

      await onSavePoolEntry(activeBracket.id, {
        athleteId: activeCompetitor.id,
        name: activeCompetitor.name,
        dojo: activeCompetitor.dojo,
        judgeScores: parsedJudgeScores,
        round2JudgeScores: round2Payload,
      });

      const resolvedR2Scores =
        round2Payload !== undefined
          ? round2Payload.length >= 3
            ? round2Payload
            : undefined
          : existingEntry?.round2JudgeScores;
      const resolvedR2Total =
        round2Payload !== undefined
          ? round2Payload.length >= 3
            ? activeRound2TrimmedTotal
            : undefined
          : existingEntry?.round2TotalScore;

      const nextPoolSnapshot: Record<string, KataPoolScoreEntry> = {
        ...savedPoolMap,
        [activeCompetitor.id]: {
          athleteId: activeCompetitor.id,
          name: activeCompetitor.name,
          dojo: activeCompetitor.dojo,
          judgeScores: parsedJudgeScores,
          totalScore: activeTrimmedTotal,
          ...(resolvedR2Scores && resolvedR2Total
            ? { round2JudgeScores: resolvedR2Scores, round2TotalScore: resolvedR2Total }
            : {}),
          updatedAt: new Date().toISOString(),
        },
      };

      const nextStandings = analyzeKataPoolStandings(Object.values(nextPoolSnapshot));
      const allCompetitorsScored =
        categoryCompetitors.length > 0 &&
        categoryCompetitors.every((c) => Boolean(nextPoolSnapshot[c.id]));

      if (advanceToNext) {
        const currIdx = categoryCompetitors.findIndex((c) => c.id === activeCompetitor.id);
        const afterCurr = currIdx >= 0 ? categoryCompetitors.slice(currIdx + 1) : categoryCompetitors;
        const beforeCurr = currIdx >= 0 ? categoryCompetitors.slice(0, currIdx) : [];
        const nextUnscored =
          afterCurr.find((c) => !nextPoolSnapshot[c.id]) ??
          beforeCurr.find((c) => !nextPoolSnapshot[c.id]);

        const needsTieBreakR2 = (comp: CategoryCompetitor) => {
          const info = nextStandings.byAthleteId[comp.id];
          return Boolean(info?.isUnresolvedTie && !info.hasRound2);
        };
        const nextTiedNeedingR2 =
          afterCurr.find(needsTieBreakR2) ?? beforeCurr.find(needsTieBreakR2);

        if (nextUnscored) {
          setSelectedAthleteId(nextUnscored.id);
          onNotify(
            `Saved ${activeCompetitor.name} (${activeTrimmedTotal.toFixed(1)}). Next: ${nextUnscored.name}`,
            'success',
          );
        } else if (nextTiedNeedingR2) {
          setSelectedAthleteId(nextTiedNeedingR2.id);
          onNotify(
            `Saved ${activeCompetitor.name}. Tie-break still open — enter Round 2 for ${nextTiedNeedingR2.name}.`,
            'info',
          );
        } else if (nextStandings.hasUnresolvedTies) {
          const anyStillTied =
            afterCurr.find((c) => nextStandings.byAthleteId[c.id]?.isUnresolvedTie) ??
            beforeCurr.find((c) => nextStandings.byAthleteId[c.id]?.isUnresolvedTie);
          if (anyStillTied) {
            setSelectedAthleteId(anyStillTied.id);
          }
          onNotify(
            `Saved ${activeCompetitor.name}. Tie still unresolved — update Round 2 scores to break the tie.`,
            'info',
          );
        } else {
          if (categoryCompetitors.length > 1) {
            const nextInOrder = categoryCompetitors[(Math.max(0, currIdx) + 1) % categoryCompetitors.length];
            setSelectedAthleteId(nextInOrder.id);
          }
          onNotify(
            `Saved ${activeCompetitor.name} (${activeTrimmedTotal.toFixed(1)}). All ${categoryCompetitors.length} competitors in this category are scored!`,
            'success',
          );
        }
      } else {
        onNotify(
          nextStandings.hasUnresolvedTies && allCompetitorsScored
            ? `Saved ${activeCompetitor.name}. Waiting for remaining tied competitor Round 2 score before crowning winner.`
            : `Saved ${activeCompetitor.name} (${activeTrimmedTotal.toFixed(1)} pts${activeRound2TrimmedTotal > 0 ? ` · R2 ${activeRound2TrimmedTotal.toFixed(1)}` : ''}). Standings updated.`,
          nextStandings.hasUnresolvedTies && allCompetitorsScored ? 'info' : 'success',
        );
      }

      if (allCompetitorsScored && !nextStandings.hasUnresolvedTies) {
        playTimeUpBuzzer();
        onPoolCompleted?.({
          bracket: activeBracket,
          ranked: nextStandings.rankedEntries,
        });
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to save competitor score.',
        'error',
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleClearCompetitorScore() {
    if (!activeBracket || !activeCompetitor) return;
    setSaving(true);
    try {
      await onDeletePoolEntry(activeBracket.id, activeCompetitor.id);
      setJudgeInputs(Array(5).fill(''));
      setRound2Inputs(Array(5).fill(''));
      setShowRound2Panel(false);
      onNotify(`Cleared score for ${activeCompetitor.name}.`, 'info');
      window.setTimeout(() => judgeInputRefs.current[0]?.focus(), 40);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to clear competitor score.',
        'error',
      );
    } finally {
      setSaving(false);
    }
  }

  const activeQueueIndex = categoryCompetitors.findIndex((c) => c.id === activeCompetitor?.id);
  const activeSavedEntry = activeCompetitor ? savedPoolMap[activeCompetitor.id] : undefined;
  const activeCurrentRank = activeCompetitor ? rankIndexById.get(activeCompetitor.id) : undefined;
  const activeAnalysis = activeCompetitor ? analysisById[activeCompetitor.id] : undefined;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 md:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kata-pool-modal-title"
        className="w-full max-w-7xl h-[92vh] max-h-[92vh] rounded-2xl bg-[#0D1322] border border-slate-700/80 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* TOP BAR */}
        <div className="px-5 py-4 bg-[#111827] border-b border-slate-800 flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 id="kata-pool-modal-title" className="text-lg md:text-xl font-extrabold text-white">
                Kata Category Pool Scorer
              </h2>
              <span className="px-2.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[11px] font-extrabold uppercase font-mono-tabular">
                Main Kata System · Live Top 4
              </span>
              {activeBracket && (
                <span className="px-2.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-xs font-mono-tabular font-bold">
                  {scoredCount} / {categoryCompetitors.length} Scored
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Select a competitor on the left, enter J1–J5 (type 2 digits like &ldquo;85&rdquo; → 8.5 to auto-jump), then save to update Top 4 and advance.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <select
              aria-label="Select Kata Category"
              value={selectedBracketId}
              onChange={(e) => {
                setSelectedBracketId(e.target.value);
                setSelectedAthleteId('');
              }}
              className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs text-white font-bold focus:outline-none focus:border-amber-400 min-w-[240px]"
            >
              {kataBrackets.map((br) => {
                const brScored = Object.keys(br.kataPoolScores ?? {}).length;
                return (
                  <option key={br.id} value={br.id}>
                    {br.divisionName} ({brScored}/{br.athleteCount} scored)
                  </option>
                );
              })}
            </select>

            <button
              type="button"
              onClick={() => setPoolArenaDisplayOpen(true)}
              disabled={!livePoolBout || !liveKataPoolState}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-amber-200 bg-amber-950/60 hover:bg-amber-900/70 disabled:opacity-45 border border-amber-600/70 rounded-lg transition-colors whitespace-nowrap"
            >
              <Tv className="w-3.5 h-3.5 text-amber-400" />
              Arena Display
            </button>

            <a
              href={getArenaSpectatorHref()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                openArenaSpectatorWindow();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-200 bg-blue-950/60 hover:bg-blue-900/70 border border-blue-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5 text-blue-400" />
              Arena TV
            </a>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-2 text-slate-400 hover:text-white bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* BIG-SCREEN 3-COLUMN WORKSPACE */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800 overflow-y-auto lg:overflow-hidden">
          {/* COLUMN 1: COMPETITOR ROSTER SELECTOR (3 cols) */}
          <div className="lg:col-span-3 flex flex-col min-h-[260px] lg:min-h-0 bg-[#0F1627]">
            <div className="p-3.5 border-b border-slate-800 space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-amber-400" />
                  1. Select Competitor
                </span>
                <span className="text-[11px] font-mono-tabular text-slate-400">
                  {categoryCompetitors.length} total
                </span>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search athlete or dojo..."
                  className="w-full pl-8 pr-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-950 border border-slate-800">
                {(
                  [
                    { id: 'all', label: `All (${categoryCompetitors.length})` },
                    { id: 'pending', label: `Wait (${categoryCompetitors.length - scoredCount})` },
                    { id: 'scored', label: `Done (${scoredCount})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setRosterFilter(tab.id)}
                    className={`py-1 px-1 text-[11px] font-bold rounded transition-colors ${
                      rosterFilter === tab.id
                        ? 'bg-amber-400 text-slate-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto scrollbar-thin p-2.5 space-y-1.5">
              {filteredCompetitors.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No competitors match this filter.
                </div>
              ) : (
                filteredCompetitors.map((comp) => {
                  const saved = savedPoolMap[comp.id];
                  const isSelected = comp.id === selectedAthleteId;
                  const rank = rankIndexById.get(comp.id);
                  const orderIdx = categoryCompetitors.findIndex((c) => c.id === comp.id) + 1;

                  return (
                    <button
                      key={comp.id}
                      type="button"
                      onClick={() => setSelectedAthleteId(comp.id)}
                      className={`w-full text-left px-3 py-2.5 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                        isSelected
                          ? 'bg-amber-500/15 border-amber-400 ring-1 ring-amber-400/50'
                          : saved
                            ? 'bg-slate-900/70 border-emerald-800/50 hover:border-slate-600'
                            : 'bg-slate-900/40 border-slate-800 hover:border-slate-600'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span
                          className={`w-6 h-6 rounded-md flex items-center justify-center text-[11px] font-mono-tabular font-extrabold shrink-0 ${
                            isSelected
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {orderIdx}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-white truncate">
                            {comp.name}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {comp.dojo || 'Independent'}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        {saved ? (
                          <div>
                            <div className="text-xs font-extrabold font-mono-tabular text-emerald-300">
                              {saved.totalScore.toFixed(1)}
                              {typeof saved.round2TotalScore === 'number' && saved.round2TotalScore > 0
                                ? ` · R2 ${saved.round2TotalScore.toFixed(1)}`
                                : ''}
                            </div>
                            {analysisById[comp.id]?.isUnresolvedTie ? (
                              <div className="text-[10px] font-bold text-orange-300">
                                {analysisById[comp.id]?.hasRound2
                                  ? 'R2 Saved · Waiting'
                                  : 'TIED · R2 Needed'}
                              </div>
                            ) : (
                              rank && (
                                <div className="text-[10px] font-bold text-amber-300">
                                  Rank #{rank}
                                </div>
                              )
                            )}
                          </div>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px] font-semibold">
                            Pending
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* COLUMN 2: SELECTED COMPETITOR SCORING STAGE (5 cols) */}
          <div className="lg:col-span-5 flex flex-col justify-between p-5 md:p-6 bg-[#0B0F19] overflow-y-auto scrollbar-thin">
            {activeCompetitor ? (
              <div className="space-y-6">
                {/* Active Player Card */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
                    2. Enter Judge Scores
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => selectRelativeCompetitor(-1)}
                      title="Previous competitor"
                      className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-mono-tabular text-slate-300 px-2">
                      {activeQueueIndex + 1} / {categoryCompetitors.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => selectRelativeCompetitor(1)}
                      title="Next competitor"
                      className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="rounded-2xl bg-gradient-to-br from-slate-900 to-[#131C31] border border-slate-700/80 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px] font-mono-tabular font-bold">
                          Competitor #{activeQueueIndex + 1}
                        </span>
                        {activeSavedEntry ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-950/70 border border-emerald-700/60 text-emerald-300 text-[11px] font-bold">
                            <UserCheck className="w-3 h-3" />
                            Scored {activeCurrentRank ? `· Rank #${activeCurrentRank}` : ''}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-amber-950/60 border border-amber-700/60 text-amber-300 text-[11px] font-bold">
                            Awaiting Score
                          </span>
                        )}
                      </div>
                      <h3 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight mt-2 truncate">
                        {activeCompetitor.name}
                      </h3>
                      <p className="text-sm text-slate-300 mt-0.5">
                        {activeCompetitor.dojo || 'Independent'}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        announcePlayerName(
                          activeCompetitor.name,
                          activeCompetitor.dojo,
                          activeBracket?.tatami,
                        )
                      }
                      title="Announce player name with Indian pronunciation"
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold transition-colors shrink-0"
                    >
                      <Volume2 className="w-4 h-4" />
                      Call Out (IN)
                    </button>
                  </div>
                </div>

                {/* 5 LARGE JUDGE INPUTS */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>WKF 5-Judge Panel (0.0 – 10.0)</span>
                    <span className="font-mono-tabular">
                      {validJudgeCount === 5
                        ? 'High & Low auto-dropped'
                        : `${validJudgeCount}/5 entered (min 3)`}
                    </span>
                  </div>

                  <div className="grid grid-cols-5 gap-2.5">
                    {Array.from({ length: 5 }, (_, jIdx) => {
                      const isDropped = droppedIndices.has(jIdx);
                      return (
                        <div
                          key={jIdx}
                          className={`rounded-xl border p-2.5 text-center transition-all ${
                            isDropped
                              ? 'bg-slate-900/40 border-slate-800 opacity-65'
                              : 'bg-slate-900/90 border-slate-700 focus-within:border-amber-400'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] font-mono-tabular mb-1.5">
                            <span className="font-bold text-slate-400">J{jIdx + 1}</span>
                            {isDropped && (
                              <span className="text-[9px] font-bold text-rose-400 uppercase">
                                Drop
                              </span>
                            )}
                          </div>
                          <input
                            ref={(el) => {
                              judgeInputRefs.current[jIdx] = el;
                            }}
                            type="text"
                            inputMode="decimal"
                            maxLength={4}
                            value={judgeInputs[jIdx]}
                            onFocus={(e) => e.target.select()}
                            onChange={(e) => handleJudgeChange(jIdx, e.target.value)}
                            onBlur={(e) => handleJudgeBlur(jIdx, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                if (jIdx < 4) {
                                  judgeInputRefs.current[jIdx + 1]?.focus();
                                } else {
                                  void handleSaveCompetitor(true);
                                }
                              }
                            }}
                            placeholder="0.0"
                            aria-label={`Judge ${jIdx + 1} score`}
                            className={`w-full py-2.5 px-1 bg-slate-950 border border-slate-700/80 rounded-lg text-center text-xl md:text-2xl font-extrabold font-mono-tabular focus:outline-none focus:border-amber-400 ${
                              isDropped ? 'text-slate-400 line-through' : 'text-white'
                            }`}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* LIVE SCORE TOTAL CARD */}
                <div className="rounded-2xl bg-[#111827] border border-amber-500/40 px-5 py-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-bold text-amber-300 uppercase tracking-wide">
                      Round 1 Trimmed Total
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
                      Full Sum: {fullSum.toFixed(1)} · {validJudgeCount >= 5 ? '3 middle judges' : `${validJudgeCount} judges`}
                    </div>
                  </div>
                  <div className="text-4xl md:text-5xl font-extrabold font-mono-tabular text-amber-400">
                    {activeTrimmedTotal > 0 ? activeTrimmedTotal.toFixed(1) : '0.0'}
                  </div>
                </div>

                {/* TIE-BREAKER / ROUND 2 OPTION */}
                {(activeAnalysis?.isUnresolvedTie || activeAnalysis?.tieBreakReason || activeAnalysis?.hasRound2 || hasUnresolvedTies || showRound2Panel) ? (
                  <div
                    className={`rounded-2xl border p-4 space-y-3 ${
                      activeAnalysis?.isUnresolvedTie
                        ? 'bg-orange-950/35 border-orange-500/70'
                        : 'bg-slate-900/70 border-slate-700'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-extrabold uppercase tracking-wide text-orange-300">
                          {activeAnalysis?.isUnresolvedTie
                            ? activeAnalysis.hasRound2
                              ? 'Round 2 Saved · Waiting for Other Tied Competitor(s)'
                              : 'Complete Tie Detected · Round 2 (Tie-Break Kata)'
                            : activeAnalysis?.tieBreakReason
                              ? `Auto Tie-Break Resolved (${activeAnalysis.tieBreakReason})`
                              : 'Round 2 (Tie-Break Kata)'}
                        </div>
                        <p className="text-[11px] text-slate-300 mt-0.5">
                          {activeAnalysis?.isUnresolvedTie
                            ? activeAnalysis.hasRound2
                              ? 'Round 2 score recorded. Enter Round 2 scores for all remaining tied competitors before final rank is locked.'
                              : 'Trimmed Total, Full Sum, Low Score, and High Score all overlap. Score a Round 2 tie-break Kata for tied competitors.'
                            : 'WKF Pool Tie-Breaks: 1) Trimmed Total → 2) Full Sum → 3) Highest Low → 4) Highest High → 5) Round 2 Kata.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = !showRound2Panel;
                          setShowRound2Panel(next);
                          if (next) {
                            window.setTimeout(() => round2InputRefs.current[0]?.focus(), 40);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/60 text-amber-200 text-xs font-bold whitespace-nowrap"
                      >
                        {showRound2Panel ? 'Hide Round 2' : 'Enter Round 2 Scores'}
                      </button>
                    </div>

                    {(showRound2Panel || activeAnalysis?.hasRound2) && (
                      <div className="space-y-3 pt-2 border-t border-slate-800">
                        <div className="flex items-center justify-between text-xs text-slate-300">
                          <span className="font-bold text-amber-300">Round 2 Judges (J1–J5)</span>
                          <span className="font-mono-tabular">
                            R2 Total: <strong className="text-white">{activeRound2TrimmedTotal.toFixed(1)}</strong> · Full: {round2FullSum.toFixed(1)}
                          </span>
                        </div>
                        <div className="grid grid-cols-5 gap-2">
                          {Array.from({ length: 5 }, (_, jIdx) => {
                            const isDropped = round2DroppedIndices.has(jIdx);
                            return (
                              <div
                                key={jIdx}
                                className={`rounded-xl border p-2 text-center ${
                                  isDropped
                                    ? 'bg-slate-900/40 border-slate-800 opacity-65'
                                    : 'bg-slate-950/90 border-amber-500/40 focus-within:border-amber-400'
                                }`}
                              >
                                <div className="flex items-center justify-between text-[10px] font-mono-tabular mb-1">
                                  <span className="font-bold text-amber-300">R2 J{jIdx + 1}</span>
                                  {isDropped && (
                                    <span className="text-[9px] font-bold text-rose-400 uppercase">Drop</span>
                                  )}
                                </div>
                                <input
                                  ref={(el) => {
                                    round2InputRefs.current[jIdx] = el;
                                  }}
                                  type="text"
                                  inputMode="decimal"
                                  maxLength={4}
                                  value={round2Inputs[jIdx]}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => handleRound2JudgeChange(jIdx, e.target.value)}
                                  onBlur={(e) => handleRound2JudgeBlur(jIdx, e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      if (jIdx < 4) {
                                        round2InputRefs.current[jIdx + 1]?.focus();
                                      } else {
                                        saveNextBtnRef.current?.focus();
                                      }
                                    }
                                  }}
                                  placeholder="0.0"
                                  aria-label={`Round 2 Judge ${jIdx + 1} score`}
                                  className={`w-full py-1.5 px-1 bg-slate-950 border border-slate-700 rounded-lg text-center text-lg font-extrabold font-mono-tabular focus:outline-none focus:border-amber-400 ${
                                    isDropped ? 'text-slate-400 line-through' : 'text-white'
                                  }`}
                                />
                              </div>
                            );
                          })}
                        </div>
                        {validRound2Count > 0 && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => setRound2Inputs(Array(5).fill(''))}
                              className="text-[11px] font-semibold text-rose-300 hover:text-rose-200"
                            >
                              Clear Round 2 Inputs
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] text-slate-400">
                      Auto tie-breakers active: Full Sum → Highest Low → Highest High
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowRound2Panel(true);
                        window.setTimeout(() => round2InputRefs.current[0]?.focus(), 40);
                      }}
                      className="text-[11px] font-bold text-amber-300 hover:text-amber-200 whitespace-nowrap"
                    >
                      + Round 2 (Tie-Break)
                    </button>
                  </div>
                )}

                {/* SAVE & ADVANCE BUTTONS */}
                <div className="space-y-2.5 pt-1">
                  <button
                    ref={saveNextBtnRef}
                    type="button"
                    disabled={saving || validJudgeCount < 3 || activeTrimmedTotal <= 0}
                    onClick={() => void handleSaveCompetitor(true)}
                    className="w-full py-3.5 px-5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-45 disabled:cursor-not-allowed text-slate-950 font-extrabold text-sm md:text-base shadow-lg transition-all flex items-center justify-center gap-2"
                  >
                    <Check className="w-5 h-5" />
                    <span>
                      {saving ? 'Saving Score...' : 'Save Score & Move to Next Player'}
                    </span>
                    <ArrowRight className="w-5 h-5" />
                  </button>

                  <div className="flex items-center justify-between gap-2.5">
                    <button
                      type="button"
                      disabled={saving || validJudgeCount < 3 || activeTrimmedTotal <= 0}
                      onClick={() => void handleSaveCompetitor(false)}
                      className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-45 text-xs font-bold text-white border border-slate-700 transition-colors"
                    >
                      Save Without Advancing
                    </button>

                    {activeSavedEntry && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleClearCompetitorScore()}
                        className="inline-flex items-center gap-1.5 py-2.5 px-4 rounded-xl bg-red-950/60 hover:bg-red-900/70 text-xs font-bold text-red-200 border border-red-900/60 transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Clear Score
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-12 text-slate-400">
                <p className="text-sm font-semibold">
                  No competitors registered in this Kata division yet.
                </p>
              </div>
            )}
          </div>

          {/* COLUMN 3: LIVE TOP 4 & FULL LEADERBOARD (4 cols) */}
          <div className="lg:col-span-4 flex flex-col min-h-[280px] lg:min-h-0 bg-[#0F1627]">
            <div className="p-4 border-b border-slate-800 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                  <Trophy className="w-4 h-4 text-amber-400" />
                  3. Live Top 4 Podium
                </h3>
                <span className="text-[11px] font-mono-tabular text-slate-400">
                  Auto-updates on save
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 mt-3">
                {[
                  {
                    label: '1st · Gold',
                    entry: top4[0],
                    cls: 'bg-amber-950/40 border-amber-500/60 text-amber-300',
                  },
                  {
                    label: '2nd · Silver',
                    entry: top4[1],
                    cls: 'bg-slate-900 border-slate-600/70 text-slate-200',
                  },
                  {
                    label: '3rd · Bronze',
                    entry: top4[2],
                    cls: 'bg-orange-950/40 border-orange-500/60 text-orange-300',
                  },
                  {
                    label: '4th Place',
                    entry: top4[3],
                    cls: 'bg-slate-900/70 border-slate-700 text-slate-300',
                  },
                ].map((slot) => {
                  const slotAnalysis = slot.entry ? analysisById[slot.entry.athleteId] : undefined;
                  return (
                    <button
                      key={slot.label}
                      type="button"
                      disabled={!slot.entry}
                      onClick={() => {
                        if (slot.entry) setSelectedAthleteId(slot.entry.athleteId);
                      }}
                      className={`text-left p-2.5 rounded-xl border transition-colors disabled:opacity-75 ${slot.cls}`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[10px] font-extrabold uppercase">
                        <span>{slot.label}</span>
                        <span className="font-mono-tabular">
                          {slot.entry ? slot.entry.totalScore.toFixed(1) : '—'}
                        </span>
                      </div>
                      <div className="text-xs font-extrabold text-white truncate mt-1">
                        {slot.entry ? slot.entry.name : 'Pending'}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate flex items-center justify-between gap-1">
                        <span className="truncate">{slot.entry ? slot.entry.dojo : '—'}</span>
                        {slotAnalysis?.isUnresolvedTie && (
                          <span className="text-[9px] font-bold text-orange-300 shrink-0">TIED</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="px-4 py-2.5 border-b border-slate-800/80 flex items-center justify-between text-[11px] font-bold text-slate-400 shrink-0 gap-2">
              <span>Full Category Standings</span>
              <div className="flex items-center gap-2">
                {hasUnresolvedTies && (
                  <span className="px-2 py-0.5 rounded bg-orange-500/20 border border-orange-400/60 text-orange-300 text-[10px] font-extrabold">
                    Round 2 Tie-Break Needed
                  </span>
                )}
                <span className="font-mono-tabular">{rankedStandings.length} Ranked</span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto scrollbar-thin p-3 space-y-1.5">
              {rankedStandings.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  Save the first competitor&apos;s score to populate the live leaderboard.
                </div>
              ) : (
                rankedStandings.map((entry, idx) => {
                  const info = analysisById[entry.athleteId];
                  const rankNum = info?.rank ?? idx + 1;
                  const isTop4 = rankNum <= 4;
                  const isSelected = entry.athleteId === selectedAthleteId;
                  return (
                    <button
                      key={entry.athleteId}
                      type="button"
                      onClick={() => setSelectedAthleteId(entry.athleteId)}
                      className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                        isSelected
                          ? 'bg-amber-500/15 border-amber-400'
                          : info?.isUnresolvedTie
                            ? 'bg-orange-950/25 border-orange-500/50 hover:border-orange-400'
                            : isTop4
                              ? 'bg-slate-900/90 border-amber-700/40 hover:border-amber-500/60'
                              : 'bg-slate-900/40 border-slate-800 hover:border-slate-600'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span
                          className={`w-6 h-6 rounded-md flex items-center justify-center text-xs font-mono-tabular font-extrabold shrink-0 ${
                            rankNum === 1
                              ? 'bg-amber-400 text-slate-950'
                              : rankNum === 2
                                ? 'bg-slate-300 text-slate-950'
                                : rankNum === 3
                                  ? 'bg-orange-400 text-slate-950'
                                  : rankNum === 4
                                    ? 'bg-slate-700 text-white'
                                    : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {rankNum}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-extrabold text-white truncate">
                              {entry.name}
                            </span>
                            {info?.isUnresolvedTie && (
                              <span className="px-1.5 py-0.5 rounded bg-orange-500/20 border border-orange-400/60 text-orange-300 text-[9px] font-extrabold uppercase">
                                {info.hasRound2 ? 'R2 Saved · Wait' : 'TIED · R2 Needed'}
                              </span>
                            )}
                            {!info?.isUnresolvedTie && info?.tieBreakReason && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[9px] font-bold">
                                TB: {info.tieBreakReason}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono-tabular truncate">
                            {entry.judgeScores
                              .map((s) => (typeof s === 'number' ? s.toFixed(1) : '—'))
                              .join(' · ')}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`text-sm font-extrabold font-mono-tabular ${
                            isTop4 ? 'text-amber-300' : 'text-slate-200'
                          }`}
                        >
                          {entry.totalScore.toFixed(1)}
                        </div>
                        {info?.hasRound2 && typeof entry.round2TotalScore === 'number' && (
                          <div className="text-[10px] font-bold font-mono-tabular text-amber-200">
                            R2: {entry.round2TotalScore.toFixed(1)}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* FOOTER */}
        <div className="px-5 py-3 bg-[#111827] border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-400">
            Scores save automatically to the division&apos;s Top 4 podium and Dojo Medal Tally.
          </div>
          <div className="flex items-center gap-2">
            {activeBracket && rankedStandings.length > 0 && !hasUnresolvedTies && onPoolCompleted && (
              <button
                type="button"
                onClick={() => {
                  warmUpAudioContext();
                  playTimeUpBuzzer();
                  onPoolCompleted({
                    bracket: activeBracket,
                    ranked: rankedStandings,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold text-amber-200 bg-amber-950/60 hover:bg-amber-900/70 border border-amber-500/60 rounded-lg transition-colors"
              >
                <Trophy className="w-3.5 h-3.5 text-amber-400" />
                Announce Pool Winner
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors"
            >
              Done Scoring
            </button>
          </div>
        </div>
      </div>

      {activeBracket && livePoolBout && liveKataPoolState && (
        <ArenaDisplayModal
          open={poolArenaDisplayOpen}
          mode="kata"
          bout={livePoolBout}
          divisionName={`${activeBracket.divisionName} · Category Pool`}
          roundLabel={
            allCompetitorsScored && !hasUnresolvedTies
              ? 'Final Top 4 Standings'
              : `Competitor #${activeOrderNumber} of ${categoryCompetitors.length}`
          }
          kata={livePoolKataFallback}
          kataPool={liveKataPoolState}
          onClose={() => setPoolArenaDisplayOpen(false)}
        />
      )}
    </div>
  );
}
