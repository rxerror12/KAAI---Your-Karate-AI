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
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import {
  calcTrimmedKataTotal,
  clearFirestoreJudgeScoresForMat,
  normalizeMatNumber,
  publishActiveMatSession,
  subscribeFirestoreJudgeScores,
  type FirestoreJudgeScoreDoc,
} from '../utils/judgeSync';
import { recordJudgeAnalyticsEvent } from '../utils/judgeAnalytics';
import { announcePlayerName, playTimeUpBuzzer, warmUpAudioContext } from '../utils/audio';
import { analyzeKataPoolStandings, calcKataTotal } from '../utils/tournament';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';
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
  isTeam?: boolean;
  teamMembers?: string[];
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
  const [cloudJudgeScores, setCloudJudgeScores] = useState<FirestoreJudgeScoreDoc[]>([]);

  const judgeInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const round2InputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const saveNextBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastBracketInitKeyRef = useRef<string>('__CLOSED__');
  const lastAthleteInitKeyRef = useRef<string>('__CLOSED__');

  useEffect(() => {
    if (!open) {
      setPoolArenaDisplayOpen(false);
      setCloudJudgeScores([]);
      return;
    }
    const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
    const tournamentId = getActiveCloudTournamentId();
    if (!ownerUid || !tournamentId) return;
    const unsub = subscribeFirestoreJudgeScores(ownerUid, tournamentId, (scores) => {
      setCloudJudgeScores(scores);
    });
    return () => unsub();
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
      return divisionAthletes.map((a) => ({
        id: a.id,
        name: a.name,
        dojo: a.dojo,
        isTeam: Boolean(a.isTeam),
        teamMembers: a.teamMembers,
      }));
    }

    const fallback = new Map<string, CategoryCompetitor>();
    for (const round of activeBracket.rounds) {
      for (const bout of round) {
        if (bout.aka && !bout.aka.isBye) {
          fallback.set(bout.aka.id, {
            id: bout.aka.id,
            name: bout.aka.name,
            dojo: bout.aka.dojo,
            isTeam: Boolean(bout.aka.isTeam),
            teamMembers: bout.aka.teamMembers,
          });
        }
        if (bout.ao && !bout.ao.isBye) {
          fallback.set(bout.ao.id, {
            id: bout.ao.id,
            name: bout.ao.name,
            dojo: bout.ao.dojo,
            isTeam: Boolean(bout.ao.isTeam),
            teamMembers: bout.ao.teamMembers,
          });
        }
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
      matNumber: normalizeMatNumber(activeBracket.tatami),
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

  const activeMatNumber = normalizeMatNumber(activeBracket?.tatami);

  // Sync active Kata Pool competitor to instant local OBS bus & Firestore activeMatSessions/mat_{matNumber}
  useEffect(() => {
    if (!open || !activeBracket || !activeCompetitor) return;
    const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
    const tournamentId = getActiveCloudTournamentId();
    void publishActiveMatSession(
      ownerUid,
      tournamentId,
      activeMatNumber,
      {
        discipline: 'kata',
        mode: 'pool_top4',
        divisionId: activeBracket.id,
        divisionName: activeBracket.divisionName,
        boutId: null,
        competitorId: activeCompetitor.id,
        competitorName: activeCompetitor.name,
        dojo: activeCompetitor.dojo || 'Independent',
        akaName: activeCompetitor.name,
        aoName: '',
        kataTotal: activeTrimmedTotal > 0 ? activeTrimmedTotal : undefined,
        kataJudgeScores: parsedJudgeScores,
        round: showRound2Panel ? 2 : 1,
        status: saving ? 'locked' : 'scoring',
      },
      { localOnly: !ownerUid || !tournamentId },
    );
  }, [
    open,
    activeBracket,
    activeCompetitor,
    activeMatNumber,
    activeTrimmedTotal,
    judgeInputs,
    showRound2Panel,
    saving,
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

      // Log Kata 5-judge spread & deviation for Referee Calibration Analytics
      void recordJudgeAnalyticsEvent(
        {
          kind: 'kata_scores',
          matNumber: activeMatNumber,
          divisionName: activeBracket.divisionName,
          boutId: null,
          competitorLabel: activeCompetitor.name,
          kataScores: parsedJudgeScores,
          kataTotal: activeTrimmedTotal,
          kataSide: 'pool',
        },
        {
          ownerUid: resolveWorkspaceUid(auth.currentUser?.uid) || undefined,
          tournamentId: getActiveCloudTournamentId(),
        },
      );

      // Clear remote judge submissions for this mat once the operator confirms & saves
      const wsUid = resolveWorkspaceUid(auth.currentUser?.uid);
      if (wsUid) {
        void clearFirestoreJudgeScoresForMat(
          wsUid,
          getActiveCloudTournamentId(),
          activeMatNumber,
          cloudJudgeScores,
        );
      }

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/45 dark:bg-black/80 backdrop-blur-[2px] p-3 md:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kata-pool-modal-title"
        className="w-full max-w-7xl h-[92vh] max-h-[92vh] rounded-[20px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] shadow-[0_24px_60px_rgba(39,37,31,0.18)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* TOP BAR */}
        <div className="px-5 py-4 bg-[#FFFFFF] dark:bg-[#161616] border-b border-[#EEE9E0] dark:border-[#1B1A17] flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 id="kata-pool-modal-title" className="text-lg md:text-xl font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                Kata Category Pool Scorer
              </h2>
              {(activeBracket?.isTeam || /\bteam\b/i.test(activeBracket?.divisionName ?? '')) && (
                <span className="px-2.5 py-0.5 rounded-[8px] bg-[#D4AF37]/20 border border-[#D4AF37]/50 text-[#8A692B] dark:text-[#D4AF37] text-[11px] font-extrabold uppercase">
                  Team Kata
                </span>
              )}
              <span className="px-2.5 py-0.5 rounded-[8px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/45 text-[#8A692B] dark:text-[#DFBE76] text-[11px] font-extrabold uppercase font-mono-tabular">
                Main Kata System · Live Top 4
              </span>
              {activeBracket && (
                <span className="px-2.5 py-0.5 rounded-[8px] bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298] text-xs font-mono-tabular font-bold">
                  {scoredCount} / {categoryCompetitors.length} Scored
                </span>
              )}
            </div>
            <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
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
              className="px-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-xs text-[#27251F] dark:text-[#F5F2EB] font-bold focus:outline-none focus:border-[#B9954D] min-w-[240px]"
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
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] disabled:opacity-45 border border-[#B9954D]/45 rounded-[10px] transition-colors whitespace-nowrap"
            >
              <Tv className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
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
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#4776AD] dark:text-[#75ACE8] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#4776AD] dark:text-[#75ACE8]" />
              Arena TV
            </a>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-2 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* BIG-SCREEN 3-COLUMN WORKSPACE */}
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#E8E2D8] dark:divide-[#22201D] overflow-y-auto lg:overflow-hidden">
          {/* COLUMN 1: COMPETITOR ROSTER SELECTOR (3 cols) */}
          <div className="lg:col-span-3 flex flex-col min-h-[260px] lg:min-h-0 bg-[#F7F4ED] dark:bg-[#000000]">
            <div className="p-3.5 border-b border-[#E8E2D8] dark:border-[#22201D] space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
                  1. Select Competitor
                </span>
                <span className="text-[11px] font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                  {categoryCompetitors.length} total
                </span>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#A09A90] dark:text-[#787268] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search athlete or dojo..."
                  className="w-full pl-8 pr-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-xs text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
                />
              </div>

              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-[10px] bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D]">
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
                    className={`py-1 px-1 text-[11px] font-bold rounded-[8px] transition-colors ${
                      rosterFilter === tab.id
                        ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] shadow-sm'
                        : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto scrollbar-thin p-2.5 space-y-1.5">
              {filteredCompetitors.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#A09A90] dark:text-[#787268]">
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
                      className={`w-full text-left px-3 py-2.5 rounded-[12px] border transition-all flex items-center justify-between gap-2 ${
                        isSelected
                          ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] ring-1 ring-[#B9954D]/35'
                          : saved
                            ? 'bg-[#FFFFFF] dark:bg-[#161616] border-[#32835C]/35 hover:border-[#B9954D]/60'
                            : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] hover:border-[#D8D0C2]'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span
                          className={`w-6 h-6 rounded-[8px] flex items-center justify-center text-[11px] font-mono-tabular font-extrabold shrink-0 ${
                            isSelected
                              ? 'bg-[#B9954D] text-white'
                              : 'bg-[#F1EDE4] dark:bg-[#0A0A0A] text-[#716D65] dark:text-[#A8A298]'
                          }`}
                        >
                          {orderIdx}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-[#27251F] dark:text-[#F5F2EB] truncate">
                            {comp.name}
                          </div>
                          <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] truncate">
                            {comp.dojo || 'Independent'}
                            {comp.isTeam && comp.teamMembers && comp.teamMembers.length > 0
                              ? ` · ${comp.teamMembers.length} athletes`
                              : ''}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        {saved ? (
                          <div>
                            <div className="text-xs font-extrabold font-mono-tabular text-[#32835C] dark:text-[#4BC489]">
                              {saved.totalScore.toFixed(1)}
                              {typeof saved.round2TotalScore === 'number' && saved.round2TotalScore > 0
                                ? ` · R2 ${saved.round2TotalScore.toFixed(1)}`
                                : ''}
                            </div>
                            {analysisById[comp.id]?.isUnresolvedTie ? (
                              <div className="text-[10px] font-bold text-[#9C6C22] dark:text-[#EAB354]">
                                {analysisById[comp.id]?.hasRound2
                                  ? 'R2 Saved · Waiting'
                                  : 'TIED · R2 Needed'}
                              </div>
                            ) : (
                              rank && (
                                <div className="text-[10px] font-bold text-[#8A692B] dark:text-[#DFBE76]">
                                  Rank #{rank}
                                </div>
                              )
                            )}
                          </div>
                        ) : (
                          <span className="px-2 py-0.5 rounded-[6px] bg-[#F1EDE4] dark:bg-[#0A0A0A] text-[#716D65] dark:text-[#A8A298] text-[10px] font-semibold">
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
          <div className="lg:col-span-5 flex flex-col justify-between p-5 md:p-6 bg-[#FFFDF9] dark:bg-[#111111] overflow-y-auto scrollbar-thin">
            {activeCompetitor ? (
              <div className="space-y-6">
                {/* Active Player Card */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-[#8A692B] dark:text-[#DFBE76]">
                    2. Enter Judge Scores
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => selectRelativeCompetitor(-1)}
                      title="Previous competitor"
                      className="p-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298] px-2">
                      {activeQueueIndex + 1} / {categoryCompetitors.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => selectRelativeCompetitor(1)}
                      title="Next competitor"
                      className="p-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] transition-colors"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="rounded-[16px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-5 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded-[8px] bg-[#F1EDE4] dark:bg-[#0A0A0A] text-[#716D65] dark:text-[#A8A298] text-[11px] font-mono-tabular font-bold">
                          Competitor #{activeQueueIndex + 1}
                        </span>
                        {activeSavedEntry ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] bg-[#32835C]/10 border border-[#32835C]/30 text-[#32835C] dark:text-[#4BC489] text-[11px] font-bold">
                            <UserCheck className="w-3 h-3" />
                            Scored {activeCurrentRank ? `· Rank #${activeCurrentRank}` : ''}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-[8px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/40 text-[#9C6C22] dark:text-[#EAB354] text-[11px] font-bold">
                            Awaiting Score
                          </span>
                        )}
                      </div>
                      <h3 className="text-2xl md:text-3xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] tracking-tight mt-2 truncate">
                        {activeCompetitor.name}
                      </h3>
                      <p className="text-sm text-[#716D65] dark:text-[#A8A298] mt-0.5">
                        {activeCompetitor.dojo || 'Independent'}
                      </p>
                      {(activeCompetitor.isTeam || (activeCompetitor.teamMembers?.length ?? 0) > 0) &&
                        activeCompetitor.teamMembers &&
                        activeCompetitor.teamMembers.length > 0 && (
                          <div className="mt-1.5 text-xs text-[#6E531F] dark:text-[#DFBE76] font-medium">
                            Squad ({activeCompetitor.teamMembers.length}): {activeCompetitor.teamMembers.join(', ')}
                          </div>
                        )}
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
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#B9954D] hover:bg-[#A7833D] text-white text-xs font-extrabold transition-colors shrink-0"
                    >
                      <Volume2 className="w-4 h-4" />
                      Call Out (IN)
                    </button>
                  </div>
                </div>

                {/* 5 LARGE JUDGE INPUTS */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-[#716D65] dark:text-[#A8A298]">
                    <span>WKF 5-Judge Panel (0.0 – 10.0)</span>
                    <span className="font-mono-tabular">
                      {validJudgeCount === 5
                        ? 'High & Low auto-dropped'
                        : `${validJudgeCount}/5 entered (min 3)`}
                    </span>
                  </div>

                  {(() => {
                    const liveForActive = cloudJudgeScores.filter(
                      (s) =>
                        s.matNumber === activeMatNumber &&
                        s.discipline === 'kata' &&
                        (s.mode === 'kata_pool' || s.mode === 'kata_points') &&
                        typeof s.score === 'number' &&
                        (!s.competitorId || !activeCompetitor || s.competitorId === activeCompetitor.id),
                    );
                    const liveBySlot: Array<number | null> = Array(5).fill(null);
                    for (const s of liveForActive) {
                      if (typeof s.score === 'number' && s.judgeId >= 1 && s.judgeId <= 5) {
                        liveBySlot[s.judgeId - 1] = s.score;
                      }
                    }
                    const liveCalc = calcTrimmedKataTotal(liveBySlot);
                    const applyLiveCloudScores = () => {
                      const next = [...judgeInputs];
                      for (let i = 0; i < 5; i++) {
                        if (typeof liveBySlot[i] === 'number') {
                          next[i] = (liveBySlot[i] as number).toFixed(1);
                        }
                      }
                      setJudgeInputs(next);
                      onNotify(
                        `Loaded ${liveCalc.validCount} live judge score${liveCalc.validCount === 1 ? '' : 's'} into inputs. Click Confirm & Save Score to record.`,
                        'info',
                      );
                    };
                    return (
                      <>
                        <div className="rounded-[12px] bg-[#14161B] border border-[#D4AF37]/40 px-3.5 py-2.5 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-[#D4AF37] font-bold font-mono-tabular">
                              Remote Judges (Tatami {activeMatNumber}): {liveCalc.validCount}/5 submitted
                              {liveCalc.validCount >= 3
                                ? ` · Live Total ${liveCalc.trimmedTotal.toFixed(1)}${liveCalc.validCount === 5 ? ' (Hi/Lo dropped)' : ''}`
                                : ''}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={liveCalc.validCount === 0}
                                onClick={applyLiveCloudScores}
                                className="px-2.5 py-1 rounded-[8px] bg-[#D4AF37] hover:bg-[#E0BD4D] disabled:opacity-40 text-[#0C0D10] font-bold text-[11px] transition-colors"
                              >
                                Load Live Scores
                              </button>
                              <button
                                type="button"
                                disabled={liveCalc.validCount === 0}
                                onClick={() => {
                                  const wsUid = resolveWorkspaceUid(auth.currentUser?.uid);
                                  if (!wsUid) return;
                                  void clearFirestoreJudgeScoresForMat(
                                    wsUid,
                                    getActiveCloudTournamentId(),
                                    activeMatNumber,
                                    cloudJudgeScores,
                                  );
                                }}
                                className="px-2 py-1 rounded-[8px] bg-[#0C0D10] hover:bg-[#1C1F26] disabled:opacity-40 text-[#9CA3AF] border border-[#262A33] font-semibold text-[11px] transition-colors"
                              >
                                Clear Live
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-5 gap-2">
                            {[0, 1, 2, 3, 4].map((idx) => {
                              const val = liveBySlot[idx];
                              const dropped = liveCalc.droppedIndices.has(idx);
                              return (
                                <div
                                  key={idx}
                                  className={`rounded-[8px] border px-2 py-1.5 text-center font-mono-tabular ${
                                    val !== null
                                      ? dropped
                                        ? 'bg-[#0C0D10] border-[#262A33] text-[#6B7280] line-through'
                                        : 'bg-[#1C1810] border-[#D4AF37]/50 text-[#D4AF37]'
                                      : 'bg-[#0C0D10] border-[#262A33] text-[#6B7280]'
                                  }`}
                                >
                                  <div className="text-[9px] font-bold">
                                    J{idx + 1}
                                    {val !== null && dropped ? ' DROP' : ''}
                                  </div>
                                  <div className="text-xs font-black">
                                    {val !== null ? val.toFixed(1) : '—'}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        <div className="grid grid-cols-5 gap-2.5">
                          {Array.from({ length: 5 }, (_, jIdx) => {
                            const isDropped = droppedIndices.has(jIdx);
                            const liveVal = liveBySlot[jIdx];
                            return (
                              <div
                                key={jIdx}
                                className={`rounded-[12px] border p-2.5 text-center transition-all ${
                                  isDropped
                                    ? 'bg-[#F1EDE4] dark:bg-[#0A0A0A] border-[#E8E2D8] dark:border-[#22201D] opacity-75'
                                    : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] focus-within:border-[#B9954D]'
                                }`}
                              >
                                <div className="flex items-center justify-between text-[11px] font-mono-tabular mb-1.5">
                                  <span className="font-bold text-[#716D65] dark:text-[#A8A298]">J{jIdx + 1}</span>
                                  {isDropped && (
                                    <span className="text-[9px] font-bold text-[#DC2626] dark:text-[#FCA5A5] uppercase">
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
                                  className={`w-full py-2.5 px-1 bg-[#F7F4ED] dark:bg-[#000000] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-center text-xl md:text-2xl font-extrabold font-mono-tabular focus:outline-none focus:border-[#B9954D] ${
                                    isDropped ? 'text-[#A09A90] dark:text-[#787268] line-through' : 'text-[#27251F] dark:text-[#F5F2EB]'
                                  }`}
                                />
                                {liveVal !== null && judgeInputs[jIdx] !== liveVal.toFixed(1) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next = [...judgeInputs];
                                      next[jIdx] = liveVal.toFixed(1);
                                      setJudgeInputs(next);
                                    }}
                                    className="mt-1 w-full text-[10px] font-bold font-mono-tabular text-[#D4AF37] hover:underline"
                                  >
                                    Use {liveVal.toFixed(1)}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </>
                    );
                  })()}
                </div>

                {/* LIVE SCORE TOTAL CARD */}
                <div className="rounded-[16px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/45 px-5 py-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-bold text-[#8A692B] dark:text-[#DFBE76] uppercase tracking-wide">
                      Round 1 Trimmed Total
                    </div>
                    <div className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5 font-mono-tabular">
                      Full Sum: {fullSum.toFixed(1)} · {validJudgeCount >= 5 ? '3 middle judges' : `${validJudgeCount} judges`}
                    </div>
                  </div>
                  <div className="text-4xl md:text-5xl font-extrabold font-mono-tabular text-[#8A692B] dark:text-[#DFBE76]">
                    {activeTrimmedTotal > 0 ? activeTrimmedTotal.toFixed(1) : '0.0'}
                  </div>
                </div>

                {/* TIE-BREAKER / ROUND 2 OPTION */}
                {(activeAnalysis?.isUnresolvedTie || activeAnalysis?.tieBreakReason || activeAnalysis?.hasRound2 || hasUnresolvedTies || showRound2Panel) ? (
                  <div
                    className={`rounded-[16px] border p-4 space-y-3 ${
                      activeAnalysis?.isUnresolvedTie
                        ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#C28A35]/60'
                        : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-extrabold uppercase tracking-wide text-[#9C6C22] dark:text-[#EAB354]">
                          {activeAnalysis?.isUnresolvedTie
                            ? activeAnalysis.hasRound2
                              ? 'Round 2 Saved · Waiting for Other Tied Competitor(s)'
                              : 'Complete Tie Detected · Round 2 (Tie-Break Kata)'
                            : activeAnalysis?.tieBreakReason
                              ? `Auto Tie-Break Resolved (${activeAnalysis.tieBreakReason})`
                              : 'Round 2 (Tie-Break Kata)'}
                        </div>
                        <p className="text-[11px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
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
                        className="px-3 py-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#B9954D]/50 text-[#8A692B] dark:text-[#DFBE76] text-xs font-bold whitespace-nowrap transition-colors"
                      >
                        {showRound2Panel ? 'Hide Round 2' : 'Enter Round 2 Scores'}
                      </button>
                    </div>

                    {(showRound2Panel || activeAnalysis?.hasRound2) && (
                      <div className="space-y-3 pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
                        <div className="flex items-center justify-between text-xs text-[#716D65] dark:text-[#A8A298]">
                          <span className="font-bold text-[#8A692B] dark:text-[#DFBE76]">Round 2 Judges (J1–J5)</span>
                          <span className="font-mono-tabular">
                            R2 Total: <strong className="text-[#27251F] dark:text-[#F5F2EB]">{activeRound2TrimmedTotal.toFixed(1)}</strong> · Full: {round2FullSum.toFixed(1)}
                          </span>
                        </div>
                        <div className="grid grid-cols-5 gap-2">
                          {Array.from({ length: 5 }, (_, jIdx) => {
                            const isDropped = round2DroppedIndices.has(jIdx);
                            return (
                              <div
                                key={jIdx}
                                className={`rounded-[12px] border p-2 text-center ${
                                  isDropped
                                    ? 'bg-[#F1EDE4] dark:bg-[#0A0A0A] border-[#E8E2D8] dark:border-[#22201D] opacity-75'
                                    : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#B9954D]/45 focus-within:border-[#B9954D]'
                                }`}
                              >
                                <div className="flex items-center justify-between text-[10px] font-mono-tabular mb-1">
                                  <span className="font-bold text-[#8A692B] dark:text-[#DFBE76]">R2 J{jIdx + 1}</span>
                                  {isDropped && (
                                    <span className="text-[9px] font-bold text-[#C83E35] dark:text-[#F26B61] uppercase">Drop</span>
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
                                  className={`w-full py-1.5 px-1 bg-[#F7F4ED] dark:bg-[#000000] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-center text-lg font-extrabold font-mono-tabular focus:outline-none focus:border-[#B9954D] ${
                                    isDropped ? 'text-[#A09A90] dark:text-[#787268] line-through' : 'text-[#27251F] dark:text-[#F5F2EB]'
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
                              className="text-[11px] font-semibold text-[#C83E35] dark:text-[#F26B61] hover:underline"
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
                    <span className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
                      Auto tie-breakers active: Full Sum → Highest Low → Highest High
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowRound2Panel(true);
                        window.setTimeout(() => round2InputRefs.current[0]?.focus(), 40);
                      }}
                      className="text-[11px] font-bold text-[#8A692B] dark:text-[#DFBE76] hover:text-[#A7833D] whitespace-nowrap"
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
                    className="w-full py-3.5 px-5 rounded-[10px] bg-[#B9954D] hover:bg-[#A7833D] disabled:opacity-45 disabled:cursor-not-allowed text-white font-extrabold text-sm md:text-base shadow-sm transition-all flex items-center justify-center gap-2"
                  >
                    <Check className="w-5 h-5" />
                    <span>
                      {saving ? 'Saving Score...' : 'Confirm & Save Score (Next Player)'}
                    </span>
                    <ArrowRight className="w-5 h-5" />
                  </button>

                  <div className="flex items-center justify-between gap-2.5">
                    <button
                      type="button"
                      disabled={saving || validJudgeCount < 3 || activeTrimmedTotal <= 0}
                      onClick={() => void handleSaveCompetitor(false)}
                      className="flex-1 py-2.5 px-4 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] disabled:opacity-45 text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] border border-[#D8D0C2] dark:border-[#302D28] transition-colors"
                    >
                      Confirm &amp; Save Score
                    </button>

                    {activeSavedEntry && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleClearCompetitorScore()}
                        className="inline-flex items-center gap-1.5 py-2.5 px-4 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#C83E35]/8 text-xs font-bold text-[#C83E35] dark:text-[#F26B61] border border-[#C83E35]/35 transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Clear Score
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-12 text-[#716D65] dark:text-[#A8A298]">
                <p className="text-sm font-semibold">
                  No competitors registered in this Kata division yet.
                </p>
              </div>
            )}
          </div>

          {/* COLUMN 3: LIVE TOP 4 & FULL LEADERBOARD (4 cols) */}
          <div className="lg:col-span-4 flex flex-col min-h-[280px] lg:min-h-0 bg-[#F7F4ED] dark:bg-[#000000]">
            <div className="p-4 border-b border-[#E8E2D8] dark:border-[#22201D] shrink-0">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#8A692B] dark:text-[#DFBE76] flex items-center gap-1.5">
                  <Trophy className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E]" />
                  3. Live Top 4 Podium
                </h3>
                <span className="text-[11px] font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                  Auto-updates on save
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 mt-3">
                {[
                  {
                    label: '1st · Gold',
                    entry: top4[0],
                    cls: 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]/60 text-[#8A692B] dark:text-[#DFBE76]',
                  },
                  {
                    label: '2nd · Silver',
                    entry: top4[1],
                    cls: 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB]',
                  },
                  {
                    label: '3rd · Bronze',
                    entry: top4[2],
                    cls: 'bg-[#FFFFFF] dark:bg-[#161616] border-[#C28A35]/45 text-[#9C6C22] dark:text-[#EAB354]',
                  },
                  {
                    label: '4th Place',
                    entry: top4[3],
                    cls: 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298]',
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
                      className={`text-left p-2.5 rounded-[12px] border transition-colors disabled:opacity-75 ${slot.cls}`}
                    >
                      <div className="flex items-center justify-between gap-1 text-[10px] font-extrabold uppercase">
                        <span>{slot.label}</span>
                        <span className="font-mono-tabular">
                          {slot.entry ? slot.entry.totalScore.toFixed(1) : '—'}
                        </span>
                      </div>
                      <div className="text-xs font-extrabold text-[#27251F] dark:text-[#F5F2EB] truncate mt-1">
                        {slot.entry ? slot.entry.name : 'Pending'}
                      </div>
                      <div className="text-[10px] text-[#716D65] dark:text-[#A8A298] truncate flex items-center justify-between gap-1">
                        <span className="truncate">{slot.entry ? slot.entry.dojo : '—'}</span>
                        {slotAnalysis?.isUnresolvedTie && (
                          <span className="text-[9px] font-bold text-[#9C6C22] dark:text-[#EAB354] shrink-0">TIED</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="px-4 py-2.5 border-b border-[#E8E2D8] dark:border-[#22201D] flex items-center justify-between text-[11px] font-bold text-[#716D65] dark:text-[#A8A298] shrink-0 gap-2">
              <span>Full Category Standings</span>
              <div className="flex items-center gap-2">
                {hasUnresolvedTies && (
                  <span className="px-2 py-0.5 rounded-[8px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/50 text-[#9C6C22] dark:text-[#EAB354] text-[10px] font-extrabold">
                    Round 2 Tie-Break Needed
                  </span>
                )}
                <span className="font-mono-tabular">{rankedStandings.length} Ranked</span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto scrollbar-thin p-3 space-y-1.5">
              {rankedStandings.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#A09A90] dark:text-[#787268]">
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
                      className={`w-full text-left p-2.5 rounded-[12px] border transition-all flex items-center justify-between gap-2 ${
                        isSelected
                          ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]'
                          : info?.isUnresolvedTie
                            ? 'bg-[#F5F0E5]/70 dark:bg-[#221A0E] border-[#C28A35]/50 hover:border-[#C28A35]'
                            : isTop4
                              ? 'bg-[#FFFFFF] dark:bg-[#161616] border-[#B9954D]/45 hover:border-[#B9954D]'
                              : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] hover:border-[#D8D0C2]'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <span
                          className={`w-6 h-6 rounded-[8px] flex items-center justify-center text-xs font-mono-tabular font-extrabold shrink-0 ${
                            rankNum === 1
                              ? 'bg-[#B9954D] text-white'
                              : rankNum === 2
                                ? 'bg-[#D8D0C2] text-[#27251F] dark:text-[#F5F2EB]'
                                : rankNum === 3
                                  ? 'bg-[#C28A35] text-white'
                                  : rankNum === 4
                                    ? 'bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] text-white'
                                    : 'bg-[#F1EDE4] dark:bg-[#0A0A0A] text-[#716D65] dark:text-[#A8A298]'
                          }`}
                        >
                          {rankNum}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-extrabold text-[#27251F] dark:text-[#F5F2EB] truncate">
                              {entry.name}
                            </span>
                            {info?.isUnresolvedTie && (
                              <span className="px-1.5 py-0.5 rounded-[6px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/45 text-[#9C6C22] dark:text-[#EAB354] text-[9px] font-extrabold uppercase">
                                {info.hasRound2 ? 'R2 Saved · Wait' : 'TIED · R2 Needed'}
                              </span>
                            )}
                            {!info?.isUnresolvedTie && info?.tieBreakReason && (
                              <span className="px-1.5 py-0.5 rounded-[6px] bg-[#32835C]/10 border border-[#32835C]/30 text-[#32835C] dark:text-[#4BC489] text-[9px] font-bold">
                                TB: {info.tieBreakReason}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-[#716D65] dark:text-[#A8A298] font-mono-tabular truncate">
                            {entry.judgeScores
                              .map((s) => (typeof s === 'number' ? s.toFixed(1) : '—'))
                              .join(' · ')}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className={`text-sm font-extrabold font-mono-tabular ${
                            isTop4 ? 'text-[#8A692B] dark:text-[#DFBE76]' : 'text-[#27251F] dark:text-[#F5F2EB]'
                          }`}
                        >
                          {entry.totalScore.toFixed(1)}
                        </div>
                        {info?.hasRound2 && typeof entry.round2TotalScore === 'number' && (
                          <div className="text-[10px] font-bold font-mono-tabular text-[#9C6C22] dark:text-[#EAB354]">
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
        <div className="px-5 py-3 bg-[#FFFFFF] dark:bg-[#161616] border-t border-[#EEE9E0] dark:border-[#1B1A17] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-[#716D65] dark:text-[#A8A298]">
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#B9954D]/45 rounded-[10px] transition-colors"
              >
                <Trophy className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
                Announce Pool Winner
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-bold text-white bg-[#32835C] hover:bg-[#296D4C] rounded-[10px] transition-colors"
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
