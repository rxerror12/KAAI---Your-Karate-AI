import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Bell,
  Camera,
  CameraOff,
  CheckCircle2,
  Clapperboard,
  ExternalLink,
  FileSignature,
  HeartPulse,
  Keyboard,
  Mic,
  MicOff,
  Monitor,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Tablet,
  Trophy,
  Undo2,
  Video,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  Bout,
  BoutSide,
  BoutSignOff,
  BoutTimelineEntry,
  Bracket,
  CoachRequest,
  JudgeHanteiVote,
  JudgePointTap,
  JudgeSlot,
} from '../types';
import {
  buildArenaSnapshotFromBout,
  getArenaSpectatorHref,
  getBoutRoundLabel,
  type LiveArenaVideoReview,
  type LiveArenaWalkoutOverlay,
  openArenaSpectatorWindow,
  publishLiveArena,
} from '../utils/arenaSync';
import {
  announceBoutMatchup,
  playAtoshiBarakuBeep,
  playTimeUpBuzzer,
  playTone,
  playVoiceAckTone,
  playWalkoutStinger,
  speakRefereeCommand,
  warmUpAudioContext,
} from '../utils/audio';
import {
  fetchCoachState,
  resolveCoachRequest,
  subscribeCoachChannel,
} from '../utils/coachSync';
import {
  clearServerJudgeBoutInputs,
  fetchJudgeState,
  subscribeJudgeChannel,
} from '../utils/judgeSync';
import {
  type AppSettings,
  loadAppSettings,
  saveAppSettings,
  subscribeAppSettings,
} from '../utils/appSettings';
import {
  isVoiceRecognitionSupported,
  type KarateVoiceCommand,
  startLowLatencyVoiceControl,
  type VoiceCommandExecutionMeta,
  type VoiceControlLocale,
  type VoiceEngineStatus,
  type VoiceListenerHandle,
} from '../utils/voiceCommands';
import { ArenaDisplayModal } from './ArenaDisplayModal';
import { BoutTimelineSignOffModal } from './BoutTimelineSignOffModal';
import {
  type ReplayFrame,
  useReplayCameraBuffer,
  VideoReplayModal,
} from './VideoReplayModal';

type BoutStatePatch = {
  akaScore?: number;
  aoScore?: number;
  akaPenalties?: number;
  aoPenalties?: number;
  akaSenshu?: boolean;
  aoSenshu?: boolean;
  durationSeconds?: number;
  remainingSeconds?: number;
  pointGap?: number;
  atoshiBarakuSeconds?: number;
  tieBreakRound?: number;
  akaIppons?: number;
  aoIppons?: number;
  status?: 'pending' | 'in_progress' | 'completed';
  timeline?: BoutTimelineEntry[];
  officialSignOff?: BoutSignOff | null;
};

interface ScoreboardViewProps {
  brackets: Bracket[];
  activeBoutId: string | null;
  onSelectBout: (boutId: string) => void;
  onPersistBoutState: (boutId: string, patch: BoutStatePatch) => Promise<void>;
  onDeclareWinner: (
    boutId: string,
    winnerColor: BoutSide,
    reason: string,
    persistPatch?: BoutStatePatch,
  ) => Promise<void>;
  onResetBout: (boutId: string) => Promise<void>;
  onOpenCoachQr?: (defaultTatami?: string | null) => void;
  onOpenJudgeQr?: (defaultTatami?: string | null) => void;
  onNotify?: (message: string, type: 'success' | 'error' | 'info') => void;
  suppressGlobalKeys?: boolean;
}

interface IndexedBout {
  bout: Bout;
  bracket: Bracket;
}

const PENALTY_LEVELS = ['C1', 'C2', 'C3', 'HC', 'H'] as const;
const MAX_PENALTY_LEVEL = PENALTY_LEVELS.length; // 5 = Hansoku (H)

function computeCompetitorRecord(brackets: Bracket[], competitorId?: string | null): string {
  if (!competitorId) return '0W - 0L';
  let wins = 0;
  let losses = 0;
  for (const br of brackets) {
    for (const round of br.rounds) {
      for (const bout of round) {
        if (bout.isBye || !bout.winner || !bout.aka || !bout.ao) continue;
        if (bout.aka.id !== competitorId && bout.ao.id !== competitorId) continue;
        if (bout.winner.id === competitorId) {
          wins += 1;
        } else {
          losses += 1;
        }
      }
    }
  }
  return `${wins}W - ${losses}L`;
}

export function ScoreboardView({
  brackets,
  activeBoutId,
  onSelectBout,
  onPersistBoutState,
  onDeclareWinner,
  onResetBout,
  onOpenCoachQr,
  onOpenJudgeQr,
  onNotify,
  suppressGlobalKeys = false,
}: ScoreboardViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'pending' | 'completed' | 'all'>('pending');
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [appSettings, setAppSettings] = useState<AppSettings>(() => loadAppSettings());

  const allPlayableOrDone = useMemo<IndexedBout[]>(() => {
    const list: IndexedBout[] = [];
    for (const br of brackets) {
      if (br.discipline === 'kata' && (br.kataMode ?? 'pool') === 'pool') {
        continue;
      }
      for (const round of br.rounds) {
        for (const bout of round) {
          if (!bout.isBye && bout.aka && bout.ao) {
            list.push({ bout, bracket: br });
          }
        }
      }
    }
    return list.sort((a, b) => a.bout.number - b.bout.number);
  }, [brackets]);

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allPlayableOrDone.filter(({ bout, bracket }) => {
      const matchesStatus =
        statusFilter === 'all'
          ? true
          : statusFilter === 'pending'
            ? !bout.winner
            : Boolean(bout.winner);

      const matchesSearch =
        !q ||
        bout.aka?.name.toLowerCase().includes(q) ||
        bout.ao?.name.toLowerCase().includes(q) ||
        bracket.divisionName.toLowerCase().includes(q) ||
        String(bout.number).includes(q);

      return matchesStatus && matchesSearch;
    });
  }, [allPlayableOrDone, searchQuery, statusFilter]);

  const activeEntry = useMemo(
    () => allPlayableOrDone.find((item) => item.bout.id === activeBoutId) ?? null,
    [allPlayableOrDone, activeBoutId],
  );

  // Local scoreboard state synced with active bout
  const [akaScore, setAkaScore] = useState(0);
  const [aoScore, setAoScore] = useState(0);
  const [akaPenalties, setAkaPenalties] = useState(0);
  const [aoPenalties, setAoPenalties] = useState(0);
  const [akaSenshu, setAkaSenshu] = useState(false);
  const [aoSenshu, setAoSenshu] = useState(false);
  const [akaIppons, setAkaIppons] = useState(0);
  const [aoIppons, setAoIppons] = useState(0);
  const [tieBreakRound, setTieBreakRound] = useState(1);
  const [tieBreakNotice, setTieBreakNotice] = useState<string | null>(null);
  const [durationSeconds, setDurationSeconds] = useState(120);
  const [remainingSeconds, setRemainingSeconds] = useState(120);
  const [customMinutes, setCustomMinutes] = useState('2');
  const [customSeconds, setCustomSeconds] = useState('00');
  const [pointGap, setPointGap] = useState(8);
  const [customPointGapInput, setCustomPointGapInput] = useState('8');
  const [atoshiBarakuSeconds, setAtoshiBarakuSeconds] = useState(15);
  const [timerRunning, setTimerRunning] = useState(false);
  const [hasStartedOnce, setHasStartedOnce] = useState(false);
  const [showHanteiModal, setShowHanteiModal] = useState(false);
  const [hanteiVotes, setHanteiVotes] = useState<Array<BoutSide | null>>(Array(5).fill(null));
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [kumiteArenaOpen, setKumiteArenaOpen] = useState(false);
  const [kataArenaTarget, setKataArenaTarget] = useState<{
    bout: Bout;
    divisionName: string;
    roundLabel: string;
  } | null>(null);
  const [akaVrCard, setAkaVrCard] = useState(true);
  const [aoVrCard, setAoVrCard] = useState(true);
  const [activeReview, setActiveReview] = useState<LiveArenaVideoReview | null>(null);
  const [walkoutOverlay, setWalkoutOverlay] = useState<LiveArenaWalkoutOverlay | null>(null);
  const [replayModalOpen, setReplayModalOpen] = useState(false);
  const [replayReviewSide, setReplayReviewSide] = useState<BoutSide | null>(null);
  const [replaySnapshotFrames, setReplaySnapshotFrames] = useState<ReplayFrame[]>([]);
  const [voiceControlOn, setVoiceControlOn] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<VoiceEngineStatus>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceInterimText, setVoiceInterimText] = useState('');
  const [lastVoiceEvent, setLastVoiceEvent] = useState<{
    label: string;
    latencyMs: number;
    source: 'interim' | 'final';
    side?: BoutSide;
    at: number;
  } | null>(null);
  const [voiceUndoCount, setVoiceUndoCount] = useState(0);
  const [akaMedicalSeconds, setAkaMedicalSeconds] = useState(180);
  const [aoMedicalSeconds, setAoMedicalSeconds] = useState(180);
  const [activeMedicalSide, setActiveMedicalSide] = useState<BoutSide | null>(null);
  const [medicalTimerRunning, setMedicalTimerRunning] = useState(false);
  const [medicalExpiredAlert, setMedicalExpiredAlert] = useState<BoutSide | null>(null);
  const [medicalMenuOpen, setMedicalMenuOpen] = useState(false);
  const [coachRequests, setCoachRequests] = useState<CoachRequest[]>([]);
  const [judgeTaps, setJudgeTaps] = useState<JudgePointTap[]>([]);
  const [judgeHanteiVotes, setJudgeHanteiVotes] = useState<JudgeHanteiVote[]>([]);
  const [judgeConsensusBanner, setJudgeConsensusBanner] = useState<string | null>(null);
  const [judgeWsConnected, setJudgeWsConnected] = useState(false);
  const [boutTimeline, setBoutTimeline] = useState<BoutTimelineEntry[]>([]);
  const [officialSignOff, setOfficialSignOff] = useState<BoutSignOff | null>(null);
  const [timelineModalOpen, setTimelineModalOpen] = useState(false);
  const [manualUpdatingBout, setManualUpdatingBout] = useState(false);
  const [manualUpdatedRecently, setManualUpdatedRecently] = useState(false);
  const boutTimelineRef = useRef<BoutTimelineEntry[]>([]);
  const manualUpdateTimerRef = useRef<number | null>(null);

  const seenCoachReqIdsRef = useRef<Set<string>>(new Set());
  const coachHydratedRef = useRef(false);
  const processedConsensusIdsRef = useRef<Set<string>>(new Set());
  const pausedJudgeTapIdsRef = useRef<Set<string>>(new Set());
  const judgeHydratedRef = useRef(false);
  const judgeTapsHydratedRef = useRef(false);
  const timerRunningRef = useRef(timerRunning);
  timerRunningRef.current = timerRunning;
  const ttsEnabledRef = useRef(ttsEnabled);
  ttsEnabledRef.current = ttsEnabled;
  const handleScoreChangeRef = useRef<(side: BoutSide, delta: number) => Promise<void>>(
    async () => {},
  );
  const handlePauseTimerRef = useRef<(skipSpeech?: boolean) => Promise<void>>(async () => {});
  const judgeConsensusBannerTimerRef = useRef<number | null>(null);
  const loadedBoutIdRef = useRef<string | null>(null);
  const lastBoutSyncKeyRef = useRef<string>('');
  const clockExpiredRef = useRef(false);
  const resolvingRef = useRef(false);
  const atoshiTriggeredRef = useRef(false);
  const senshuLostInAtoshiRef = useRef<{ aka: boolean; ao: boolean }>({
    aka: false,
    ao: false,
  });
  const liveBoutStateRef = useRef({
    akaScore: 0,
    aoScore: 0,
    akaPenalties: 0,
    aoPenalties: 0,
    akaSenshu: false,
    aoSenshu: false,
    akaIppons: 0,
    aoIppons: 0,
    tieBreakRound: 1,
    durationSeconds: 120,
    remainingSeconds: 120,
    pointGap: 8,
    atoshiBarakuSeconds: 15,
  });
  const walkoutTimerRef = useRef<number | null>(null);
  const reviewTimerRef = useRef<number | null>(null);
  const scoreboardKeyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  const voiceListenerRef = useRef<VoiceListenerHandle | null>(null);
  const voiceUndoStackRef = useRef<Array<() => Promise<void> | void>>([]);
  const voiceCommandExecutorRef = useRef<
    (cmd: KarateVoiceCommand, meta: VoiceCommandExecutionMeta) => void
  >(() => {});

  const currentClockLabel = `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${String(remainingSeconds % 60).padStart(2, '0')}`;
  const replayBuffer = useReplayCameraBuffer({
    clockLabel: currentClockLabel,
    pausedForReview: replayModalOpen && replaySnapshotFrames.length > 0,
  });
  const clearReplayBuffer = replayBuffer.clearBuffer;
  const stopReplayCamera = replayBuffer.stopCamera;

  const akaRecord = useMemo(
    () => computeCompetitorRecord(brackets, activeEntry?.bout.aka?.id),
    [brackets, activeEntry?.bout.aka?.id],
  );
  const aoRecord = useMemo(
    () => computeCompetitorRecord(brackets, activeEntry?.bout.ao?.id),
    [brackets, activeEntry?.bout.ao?.id],
  );

  useEffect(() => {
    return subscribeAppSettings(setAppSettings);
  }, []);

  useEffect(() => {
    if (!appSettings.arenaWalkoutEnabled) {
      if (walkoutTimerRef.current !== null) {
        window.clearTimeout(walkoutTimerRef.current);
        walkoutTimerRef.current = null;
      }
      setWalkoutOverlay(null);
    }
  }, [appSettings.arenaWalkoutEnabled]);

  useEffect(() => {
    if (!appSettings.videoReplayEnabled) {
      if (reviewTimerRef.current !== null) {
        window.clearTimeout(reviewTimerRef.current);
        reviewTimerRef.current = null;
      }
      stopReplayCamera();
      setReplayModalOpen(false);
      setReplayReviewSide(null);
      setActiveReview(null);
    }
  }, [appSettings.videoReplayEnabled, stopReplayCamera]);

  useEffect(() => {
    return () => {
      if (walkoutTimerRef.current !== null) window.clearTimeout(walkoutTimerRef.current);
      if (reviewTimerRef.current !== null) window.clearTimeout(reviewTimerRef.current);
    };
  }, []);

  // Hydrate local console state when switching bouts or on external reset/manual edit
  useEffect(() => {
    if (!activeEntry) {
      loadedBoutIdRef.current = null;
      lastBoutSyncKeyRef.current = '';
      clockExpiredRef.current = false;
      setTimerRunning(false);
      return;
    }
    const { bout } = activeEntry;
    const isCompletedState = bout.status === 'completed' || Boolean(bout.winner);
    const externalSyncKey = `${bout.id}|${isCompletedState}|${bout.winner?.id ?? ''}|${bout.aka?.id ?? ''}|${bout.ao?.id ?? ''}|${bout.winReason ?? ''}`;
    const isNewBout = loadedBoutIdRef.current !== bout.id;
    const isExternalResetOrComplete =
      !isNewBout && lastBoutSyncKeyRef.current !== externalSyncKey && !timerRunning;

    if (isNewBout || isExternalResetOrComplete) {
      loadedBoutIdRef.current = bout.id;
      lastBoutSyncKeyRef.current = externalSyncKey;
      clockExpiredRef.current = false;
      resolvingRef.current = false;
      setTimerRunning(false);
      setShowHanteiModal(false);
      setHanteiVotes(Array(5).fill(null));
      setTieBreakNotice(null);
      if (isNewBout) {
        senshuLostInAtoshiRef.current = { aka: false, ao: false };
        setAkaVrCard(true);
        setAoVrCard(true);
        setActiveReview(null);
        setWalkoutOverlay(null);
        setAkaMedicalSeconds(180);
        setAoMedicalSeconds(180);
        setActiveMedicalSide(null);
        setMedicalTimerRunning(false);
        setMedicalExpiredAlert(null);
        setMedicalMenuOpen(false);
        clearReplayBuffer();
        voiceUndoStackRef.current = [];
        setVoiceUndoCount(0);
      }
      const initTieBreakRound =
        bout.tieBreakRound && bout.tieBreakRound >= 2 ? bout.tieBreakRound : 1;
      const initIpponsAka = bout.akaIppons ?? 0;
      const initIpponsAo = bout.aoIppons ?? 0;
      const dur = bout.durationSeconds || 120;
      const rem = bout.remainingSeconds ?? dur;
      const gap = bout.pointGap ?? 8;
      const ab = bout.atoshiBarakuSeconds ?? 15;

      liveBoutStateRef.current = {
        akaScore: bout.akaScore,
        aoScore: bout.aoScore,
        akaPenalties: bout.akaPenalties,
        aoPenalties: bout.aoPenalties,
        akaSenshu: bout.akaSenshu,
        aoSenshu: bout.aoSenshu,
        akaIppons: initIpponsAka,
        aoIppons: initIpponsAo,
        tieBreakRound: initTieBreakRound,
        durationSeconds: dur,
        remainingSeconds: rem,
        pointGap: gap,
        atoshiBarakuSeconds: ab,
      };

      setAkaScore(bout.akaScore);
      setAoScore(bout.aoScore);
      setAkaPenalties(bout.akaPenalties);
      setAoPenalties(bout.aoPenalties);
      setAkaSenshu(bout.akaSenshu);
      setAoSenshu(bout.aoSenshu);
      setAkaIppons(initIpponsAka);
      setAoIppons(initIpponsAo);
      setTieBreakRound(initTieBreakRound);
      setDurationSeconds(dur);
      setCustomMinutes(String(Math.floor(dur / 60)));
      setCustomSeconds(String(dur % 60).padStart(2, '0'));
      setRemainingSeconds(rem);
      setHasStartedOnce(rem < dur || bout.status === 'in_progress');
      setPointGap(gap);
      setCustomPointGapInput(String(gap));
      setAtoshiBarakuSeconds(ab);
      atoshiTriggeredRef.current = rem <= ab;
      const hydratedTimeline = Array.isArray(bout.timeline) ? bout.timeline : [];
      boutTimelineRef.current = hydratedTimeline;
      setBoutTimeline(hydratedTimeline);
      setOfficialSignOff(bout.officialSignOff ?? null);
      if (isNewBout) {
        setTimelineModalOpen(false);
      }
    }
  }, [activeEntry, timerRunning, clearReplayBuffer]);

  // Keep synchronous ref synced whenever remainingSeconds ticks down
  liveBoutStateRef.current.remainingSeconds = remainingSeconds;

  function recordTimelineEvents(
    entries: Array<{
      action: string;
      side?: BoutSide;
      detail?: string;
      remainingSec?: number;
    }>,
  ): BoutTimelineEntry[] {
    const base = boutTimelineRef.current;
    const added: BoutTimelineEntry[] = entries.map((e, i) => {
      const sec = e.remainingSec ?? remainingSeconds;
      const m = String(Math.floor(sec / 60)).padStart(2, '0');
      const s = String(sec % 60).padStart(2, '0');
      return {
        id: `ev_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        matchClock: `${m}:${s}`,
        remainingSeconds: sec,
        side: e.side,
        action: e.action,
        detail: e.detail,
        recordedAt: new Date().toISOString(),
      };
    });
    const next = [...base, ...added];
    boutTimelineRef.current = next;
    setBoutTimeline(next);
    return next;
  }

  // Continuously sync active Kumite scoreboard state to connected Spectator Arena Displays
  useEffect(() => {
    if (!activeEntry || activeEntry.bracket.discipline !== 'kumite') return;
    publishLiveArena({
      updatedAt: Date.now(),
      mode: 'kumite',
      bout: { ...activeEntry.bout, tieBreakRound },
      divisionName: activeEntry.bracket.divisionName,
      roundLabel: getBoutRoundLabel(activeEntry.bout, activeEntry.bracket.rounds.length),
      kumite: {
        akaScore,
        aoScore,
        akaPenalties,
        aoPenalties,
        akaSenshu,
        aoSenshu,
        akaVrCard,
        aoVrCard,
        showVrBadges: appSettings.videoReplayEnabled,
        activeReview: appSettings.videoReplayEnabled ? activeReview : null,
        remainingSeconds,
        timerRunning,
        atoshiBarakuSeconds,
        pointGap,
        tieBreakRound,
        medicalTimer: activeMedicalSide
          ? {
              side: activeMedicalSide,
              remainingSeconds:
                activeMedicalSide === 'aka' ? akaMedicalSeconds : aoMedicalSeconds,
              running: medicalTimerRunning,
            }
          : null,
      },
      walkout: appSettings.arenaWalkoutEnabled ? walkoutOverlay : null,
    });
  }, [
    activeEntry,
    akaScore,
    aoScore,
    akaPenalties,
    aoPenalties,
    akaSenshu,
    aoSenshu,
    akaVrCard,
    aoVrCard,
    activeReview,
    walkoutOverlay,
    appSettings.videoReplayEnabled,
    appSettings.arenaWalkoutEnabled,
    remainingSeconds,
    timerRunning,
    atoshiBarakuSeconds,
    pointGap,
    tieBreakRound,
    activeMedicalSide,
    akaMedicalSeconds,
    aoMedicalSeconds,
    medicalTimerRunning,
  ]);

  // 3-Minute Medical / Injury Countdown Timer (WKF Rule: 3:00 cumulative per competitor)
  useEffect(() => {
    if (!medicalTimerRunning || !activeMedicalSide || !activeEntry || activeEntry.bout.winner) {
      return;
    }
    const interval = window.setInterval(() => {
      if (activeMedicalSide === 'aka') {
        setAkaMedicalSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
      } else {
        setAoMedicalSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [medicalTimerRunning, activeMedicalSide, activeEntry]);

  // Alert when a competitor's 3:00 medical clock reaches 0:00
  useEffect(() => {
    if (!medicalTimerRunning || !activeMedicalSide) return;
    const currentRem = activeMedicalSide === 'aka' ? akaMedicalSeconds : aoMedicalSeconds;
    if (currentRem === 0) {
      setMedicalTimerRunning(false);
      setMedicalExpiredAlert(activeMedicalSide);
      playTimeUpBuzzer();
      speakRefereeCommand('Kiken', ttsEnabled);
    }
  }, [medicalTimerRunning, activeMedicalSide, akaMedicalSeconds, aoMedicalSeconds, ttsEnabled]);

  // Real-Time Coach QR WebSocket + HTTP fallback listener
  useEffect(() => {
    let cancelled = false;
    const syncRequests = (list: CoachRequest[]) => {
      if (cancelled) return;
      if (!coachHydratedRef.current) {
        coachHydratedRef.current = true;
        list.forEach((r) => seenCoachReqIdsRef.current.add(r.id));
      } else {
        let hasNewPending = false;
        for (const r of list) {
          if (!seenCoachReqIdsRef.current.has(r.id)) {
            seenCoachReqIdsRef.current.add(r.id);
            if (r.status === 'pending') hasNewPending = true;
          }
        }
        if (hasNewPending) {
          playTone(1046.5, 130, 0, 0.28, 'triangle');
          playTone(1318.51, 200, 0.14, 0.3, 'triangle');
        }
      }
      setCoachRequests(list);
    };

    const pollOnce = async () => {
      try {
        const res = await fetchCoachState();
        if (res) syncRequests(res.requests);
      } catch {
        // Ignore transient offline errors
      }
    };

    void pollOnce();
    const unsub = subscribeCoachChannel({
      onInit: ({ requests }) => syncRequests(requests),
      onRequestCreated: (_req, all) => syncRequests(all),
      onRequestUpdated: (_req, all) => syncRequests(all),
      onRequestsCleared: (all) => setCoachRequests(all),
    });

    const interval = window.setInterval(() => {
      void pollOnce();
    }, 5000);

    return () => {
      cancelled = true;
      unsub();
      window.clearInterval(interval);
    };
  }, []);

  // Real-Time 5-Tablet Corner Judge Keypads + 2-Second Sync Rule Arbiter
  useEffect(() => {
    if (!appSettings.judgeKeypadsEnabled) {
      setJudgeTaps([]);
      setJudgeHanteiVotes([]);
      setJudgeConsensusBanner(null);
      setJudgeWsConnected(false);
      judgeHydratedRef.current = false;
      judgeTapsHydratedRef.current = false;
      pausedJudgeTapIdsRef.current.clear();
      return;
    }

    let cancelled = false;
    const activeBoutIdVal = activeEntry?.bout.id ?? null;
    const activeMat = activeEntry?.bracket.tatami ?? null;
    const isCompletedBout = Boolean(activeEntry?.bout.winner);

    const showJudgeBanner = (msg: string) => {
      setJudgeConsensusBanner(msg);
      if (judgeConsensusBannerTimerRef.current !== null) {
        window.clearTimeout(judgeConsensusBannerTimerRef.current);
      }
      judgeConsensusBannerTimerRef.current = window.setTimeout(() => {
        setJudgeConsensusBanner(null);
      }, 4200);
    };

    const pauseClockForJudgeSync = (speakYame: boolean) => {
      if (!timerRunningRef.current || isCompletedBout || resolvingRef.current) return false;
      timerRunningRef.current = false;
      setTimerRunning(false);
      playVoiceAckTone('clock');
      if (speakYame) {
        speakRefereeCommand('Yame', ttsEnabledRef.current);
      }
      void handlePauseTimerRef.current(true);
      return true;
    };

    const checkMultiJudgeVotePause = (taps: JudgePointTap[]) => {
      if (cancelled) return;
      if (!judgeTapsHydratedRef.current) {
        judgeTapsHydratedRef.current = true;
        taps.forEach((t) => pausedJudgeTapIdsRef.current.add(t.id));
        return;
      }
      if (!appSettings.twoSecondSyncRuleEnabled || !activeBoutIdVal || isCompletedBout) return;

      const now = Date.now();
      const recentRelevant = taps
        .filter(
          (t) =>
            now - t.createdAt <= 5000 &&
            (!t.boutId || t.boutId === activeBoutIdVal) &&
            (!activeMat || !t.tatami || t.tatami === activeMat),
        )
        .sort((a, b) => b.createdAt - a.createdAt);

      if (recentRelevant.length < 2) return;
      const latestAt = recentRelevant[0].createdAt;
      const windowTaps = recentRelevant.filter((t) => latestAt - t.createdAt <= 2000);
      const distinctSlots = Array.from(new Set<JudgeSlot>(windowTaps.map((t) => t.judgeSlot))).sort(
        (a, b) => a - b,
      );
      const hasUnseenTap = windowTaps.some((t) => !pausedJudgeTapIdsRef.current.has(t.id));

      if (distinctSlots.length >= 2 && hasUnseenTap) {
        windowTaps.forEach((t) => pausedJudgeTapIdsRef.current.add(t.id));
        if (pauseClockForJudgeSync(true)) {
          showJudgeBanner(
            `2+ Judges Voted (J${distinctSlots.join(' + J')}) — Match Clock Paused (Yame)`,
          );
        }
      }
    };

    const processConsensusList = (
      list: Array<{
        id: string;
        tatami: string;
        boutId: string | null;
        side: BoutSide;
        points: 1 | 2 | 3;
        judgeSlots: JudgeSlot[];
        triggeredAt: number;
      }>,
      tapsSnapshot?: JudgePointTap[],
    ) => {
      if (cancelled) return;
      if (!judgeHydratedRef.current) {
        judgeHydratedRef.current = true;
        list.forEach((c) => processedConsensusIdsRef.current.add(c.id));
        return;
      }

      for (const c of list) {
        if (processedConsensusIdsRef.current.has(c.id)) continue;
        processedConsensusIdsRef.current.add(c.id);

        if (Date.now() - c.triggeredAt > 10000) continue;
        if (!appSettings.twoSecondSyncRuleEnabled) continue;
        if (!activeBoutIdVal || isCompletedBout) continue;
        if (c.boutId && c.boutId !== activeBoutIdVal) continue;
        if (activeMat && c.tatami && activeMat !== c.tatami) continue;

        if (tapsSnapshot) {
          tapsSnapshot
            .filter((t) => t.consumedByConsensusId === c.id)
            .forEach((t) => pausedJudgeTapIdsRef.current.add(t.id));
        }

        const wasPaused = pauseClockForJudgeSync(true);
        const ptName = c.points === 3 ? 'Ippon' : c.points === 2 ? 'Waza-ari' : 'Yuko';
        playVoiceAckTone(c.side);
        showJudgeBanner(
          `2-Second Sync Confirmed: J${c.judgeSlots.join(' + J')} → ${c.side.toUpperCase()} +${c.points} ${ptName}${wasPaused ? ' · Clock Paused (Yame)' : ''}`,
        );
        void handleScoreChangeRef.current(c.side, c.points);
      }
    };

    const syncHantei = (votes: JudgeHanteiVote[]) => {
      if (cancelled) return;
      setJudgeHanteiVotes(votes);
    };

    const pollOnce = async () => {
      try {
        const res = await fetchJudgeState({
          tatami: activeMat || undefined,
          boutId: activeBoutIdVal || undefined,
        });
        if (!res || cancelled) return;
        setJudgeTaps(res.taps);
        syncHantei(res.hanteiVotes);
        processConsensusList(res.consensuses, res.taps);
        checkMultiJudgeVotePause(res.taps);
      } catch {
        // ignore transient offline errors
      }
    };

    void pollOnce();
    const unsub = subscribeJudgeChannel({
      onInit: ({ taps, consensuses, hanteiVotes }) => {
        if (cancelled) return;
        setJudgeTaps(taps);
        syncHantei(hanteiVotes);
        processConsensusList(consensuses, taps);
        checkMultiJudgeVotePause(taps);
      },
      onTap: ({ consensus, taps, consensuses }) => {
        if (cancelled) return;
        setJudgeTaps(taps);
        processConsensusList(consensus ? [consensus, ...consensuses] : consensuses, taps);
        checkMultiJudgeVotePause(taps);
      },
      onHanteiUpdated: (votes) => syncHantei(votes),
      onCleared: ({ taps, hanteiVotes }) => {
        if (cancelled) return;
        pausedJudgeTapIdsRef.current.clear();
        setJudgeTaps(taps);
        syncHantei(hanteiVotes);
      },
      onConnectionChange: setJudgeWsConnected,
    });

    const interval = window.setInterval(() => {
      void pollOnce();
    }, 3500);

    return () => {
      cancelled = true;
      unsub();
      window.clearInterval(interval);
      if (judgeConsensusBannerTimerRef.current !== null) {
        window.clearTimeout(judgeConsensusBannerTimerRef.current);
        judgeConsensusBannerTimerRef.current = null;
      }
    };
  }, [
    appSettings.judgeKeypadsEnabled,
    appSettings.twoSecondSyncRuleEnabled,
    activeEntry?.bout.id,
    activeEntry?.bout.winner,
    activeEntry?.bracket.tatami,
  ]);

  // Countdown timer tick (pure updater; stop & expiry handled in separate effect)
  useEffect(() => {
    if (!timerRunning || !activeEntry || activeEntry.bout.winner) return;
    const interval = window.setInterval(() => {
      setRemainingSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => window.clearInterval(interval);
  }, [timerRunning, activeEntry]);

  // Stop the clock cleanly when a running countdown reaches 0
  useEffect(() => {
    if (timerRunning && remainingSeconds === 0) {
      clockExpiredRef.current = true;
      setTimerRunning(false);
    }
  }, [timerRunning, remainingSeconds]);

  // Detect entering Atoshi Baraku while clock is running
  useEffect(() => {
    if (
      !timerRunning ||
      !activeEntry ||
      activeEntry.bout.winner ||
      atoshiBarakuSeconds <= 0
    ) {
      return;
    }

    if (
      remainingSeconds > 0 &&
      remainingSeconds <= atoshiBarakuSeconds &&
      !atoshiTriggeredRef.current
    ) {
      atoshiTriggeredRef.current = true;
      playAtoshiBarakuBeep();
      speakRefereeCommand('Atoshi Baraku', ttsEnabled);
    }
  }, [remainingSeconds, timerRunning, activeEntry, atoshiBarakuSeconds, ttsEnabled]);

  // Handle running clock reaching 0 -> automatic tie-breaks -> Hantei (or optional Round 2)
  useEffect(() => {
    if (
      !activeEntry ||
      activeEntry.bracket.discipline !== 'kumite' ||
      activeEntry.bout.winner ||
      resolvingRef.current
    ) {
      return;
    }

    if (remainingSeconds === 0 && !timerRunning && clockExpiredRef.current) {
      clockExpiredRef.current = false;
      const boutId = activeEntry.bout.id;
      const live = liveBoutStateRef.current;
      const roundPrefix = live.tieBreakRound >= 2 ? `R${live.tieBreakRound} ` : '';
      playTimeUpBuzzer();

      const resolveWithWinner = (side: BoutSide, reason: string) => {
        resolvingRef.current = true;
        speakRefereeCommand(
          side === 'aka' ? 'Sore Made. Aka no Kachi' : 'Sore Made. Ao no Kachi',
          ttsEnabled,
        );
        const nextTimeline = recordTimelineEvents([
          {
            action: `Winner: ${side.toUpperCase()} (${reason})`,
            side,
            detail: `Final Score ${live.akaScore} - ${live.aoScore}`,
            remainingSec: 0,
          },
        ]);
        const finalPatch: BoutStatePatch = {
          akaScore: live.akaScore,
          aoScore: live.aoScore,
          akaPenalties: live.akaPenalties,
          aoPenalties: live.aoPenalties,
          akaSenshu: live.akaSenshu,
          aoSenshu: live.aoSenshu,
          akaIppons: live.akaIppons,
          aoIppons: live.aoIppons,
          tieBreakRound: live.tieBreakRound,
          durationSeconds: live.durationSeconds,
          remainingSeconds: 0,
          pointGap: live.pointGap,
          atoshiBarakuSeconds: live.atoshiBarakuSeconds,
          timeline: nextTimeline,
        };
        void onDeclareWinner(boutId, side, reason, finalPatch).catch((err) => {
          resolvingRef.current = false;
          onNotify?.(
            err instanceof Error ? err.message : 'Failed to declare match winner.',
            'error',
          );
        });
      };

      if (live.akaScore > live.aoScore) {
        resolveWithWinner('aka', `${roundPrefix}Points`);
      } else if (live.aoScore > live.akaScore) {
        resolveWithWinner('ao', `${roundPrefix}Points`);
      } else if (live.akaSenshu) {
        resolveWithWinner('aka', `${roundPrefix}Senshu`);
      } else if (live.aoSenshu) {
        resolveWithWinner('ao', `${roundPrefix}Senshu`);
      } else if (live.akaPenalties !== live.aoPenalties) {
        const winnerSide: BoutSide = live.akaPenalties < live.aoPenalties ? 'aka' : 'ao';
        resolveWithWinner(winnerSide, `${roundPrefix}Tie-Break: Fewer Penalties`);
      } else if (live.akaIppons !== live.aoIppons) {
        const winnerSide: BoutSide = live.akaIppons > live.aoIppons ? 'aka' : 'ao';
        resolveWithWinner(winnerSide, `${roundPrefix}Tie-Break: Most Ippons`);
      } else {
        speakRefereeCommand('Sore Made. Hantei', ttsEnabled);
        void onPersistBoutState(boutId, {
          akaScore: live.akaScore,
          aoScore: live.aoScore,
          akaPenalties: live.akaPenalties,
          aoPenalties: live.aoPenalties,
          akaSenshu: live.akaSenshu,
          aoSenshu: live.aoSenshu,
          akaIppons: live.akaIppons,
          aoIppons: live.aoIppons,
          tieBreakRound: live.tieBreakRound,
          durationSeconds: live.durationSeconds,
          remainingSeconds: 0,
          pointGap: live.pointGap,
          atoshiBarakuSeconds: live.atoshiBarakuSeconds,
        }).catch(() => {});
        setHanteiVotes(Array(5).fill(null));
        setShowHanteiModal(true);
      }
    }
  }, [
    remainingSeconds,
    timerRunning,
    activeEntry,
    ttsEnabled,
    onDeclareWinner,
    onPersistBoutState,
    onNotify,
  ]);

  const activeRoundClock =
    tieBreakRound >= 2 ? Math.min(60, durationSeconds || 60) : durationSeconds;

  async function handleStartKumiteRound2() {
    if (!activeEntry || activeEntry.bout.winner || resolvingRef.current) return;
    clockExpiredRef.current = false;
    setTimerRunning(false);
    setShowHanteiModal(false);
    const live = liveBoutStateRef.current;
    const nextRound = Math.max(2, live.tieBreakRound + 1);
    const round2Clock = Math.min(60, live.durationSeconds || 60);
    liveBoutStateRef.current = {
      ...live,
      tieBreakRound: nextRound,
      remainingSeconds: round2Clock,
    };
    setTieBreakRound(nextRound);
    setRemainingSeconds(round2Clock);
    setHasStartedOnce(false);
    atoshiTriggeredRef.current = round2Clock <= live.atoshiBarakuSeconds;
    setTieBreakNotice(`Round ${nextRound} (Tie-Break) ready — press Start (Shobu Hajime) when competitors are set.`);
    speakRefereeCommand(`Round ${nextRound}`, ttsEnabled);
    try {
      await onPersistBoutState(activeEntry.bout.id, {
        akaScore: live.akaScore,
        aoScore: live.aoScore,
        akaPenalties: live.akaPenalties,
        aoPenalties: live.aoPenalties,
        akaSenshu: live.akaSenshu,
        aoSenshu: live.aoSenshu,
        akaIppons: live.akaIppons,
        aoIppons: live.aoIppons,
        tieBreakRound: nextRound,
        durationSeconds: live.durationSeconds,
        remainingSeconds: round2Clock,
        pointGap: live.pointGap,
        atoshiBarakuSeconds: live.atoshiBarakuSeconds,
        status: 'in_progress',
      });
    } catch {
      // ignore non-fatal sync error
    }
  }

  async function handleScoreChange(side: BoutSide, delta: number) {
    if (!activeEntry || activeEntry.bout.winner || resolvingRef.current) return;
    warmUpAudioContext();
    const boutId = activeEntry.bout.id;
    const live = liveBoutStateRef.current;

    const nextAka = side === 'aka' ? Math.max(0, live.akaScore + delta) : live.akaScore;
    const nextAo = side === 'ao' ? Math.max(0, live.aoScore + delta) : live.aoScore;
    const ipponAdjust = delta === 3 ? 1 : delta === -3 ? -1 : 0;
    const nextAkaIppons = side === 'aka' ? Math.max(0, live.akaIppons + ipponAdjust) : live.akaIppons;
    const nextAoIppons = side === 'ao' ? Math.max(0, live.aoIppons + ipponAdjust) : live.aoIppons;

    // Auto-award Senshu (S) to whoever scores the first unopposed point (0-0 -> first point)
    let nextAkaSenshu = live.akaSenshu;
    let nextAoSenshu = live.aoSenshu;
    let senshuAutoAwarded = false;
    if (
      delta > 0 &&
      live.akaScore === 0 &&
      live.aoScore === 0 &&
      !live.akaSenshu &&
      !live.aoSenshu &&
      !senshuLostInAtoshiRef.current[side]
    ) {
      if (side === 'aka') nextAkaSenshu = true;
      else nextAoSenshu = true;
      senshuAutoAwarded = true;
      setAkaSenshu(nextAkaSenshu);
      setAoSenshu(nextAoSenshu);
    }

    liveBoutStateRef.current = {
      ...live,
      akaScore: nextAka,
      aoScore: nextAo,
      akaSenshu: nextAkaSenshu,
      aoSenshu: nextAoSenshu,
      akaIppons: nextAkaIppons,
      aoIppons: nextAoIppons,
    };

    setAkaScore(nextAka);
    setAoScore(nextAo);
    if (ipponAdjust !== 0) {
      setAkaIppons(nextAkaIppons);
      setAoIppons(nextAoIppons);
    }
    if (delta > 0 && appSettings.videoReplayEnabled) {
      const pointName = delta === 3 ? 'Ippon' : delta === 2 ? 'Waza' : 'Yuko';
      replayBuffer.addMarker(
        `${side.toUpperCase()} +${delta} ${pointName}`,
        side,
        currentClockLabel,
      );
    }

    const scoreEvents: Array<{ action: string; side?: BoutSide; detail?: string }> = [
      {
        action:
          delta === 3
            ? '+3 Ippon'
            : delta === 2
              ? '+2 Waza-ari'
              : delta === 1
                ? '+1 Yuko'
                : `${delta} Point Adjustment`,
        side,
        detail: `Score ${nextAka} - ${nextAo}`,
      },
    ];
    if (senshuAutoAwarded) {
      scoreEvents.push({
        action: 'Senshu (S) Awarded',
        side,
        detail: 'First unopposed point',
      });
    }

    const activeGap = live.pointGap;
    const pointGapWon = activeGap > 0 && Math.abs(nextAka - nextAo) >= activeGap;
    const gapWinnerSide: BoutSide = nextAka > nextAo ? 'aka' : 'ao';
    if (pointGapWon) {
      resolvingRef.current = true;
      clockExpiredRef.current = false;
      setTimerRunning(false);
      playTimeUpBuzzer();
      scoreEvents.push({
        action: `Winner: ${gapWinnerSide.toUpperCase()} (${activeGap}-Point Gap)`,
        side: gapWinnerSide,
        detail: `Final Score ${nextAka} - ${nextAo}`,
      });
    }
    const nextTimeline = recordTimelineEvents(scoreEvents);

    const statePatch: BoutStatePatch = {
      akaScore: nextAka,
      aoScore: nextAo,
      akaPenalties: live.akaPenalties,
      aoPenalties: live.aoPenalties,
      akaSenshu: nextAkaSenshu,
      aoSenshu: nextAoSenshu,
      akaIppons: nextAkaIppons,
      aoIppons: nextAoIppons,
      tieBreakRound: live.tieBreakRound,
      durationSeconds: live.durationSeconds,
      remainingSeconds: live.remainingSeconds,
      pointGap: activeGap,
      atoshiBarakuSeconds: live.atoshiBarakuSeconds,
      status: 'in_progress',
      timeline: nextTimeline,
    };

    if (pointGapWon) {
      speakRefereeCommand(
        gapWinnerSide === 'aka' ? 'Yame. Aka no Kachi' : 'Yame. Ao no Kachi',
        ttsEnabled,
      );
      try {
        await onDeclareWinner(boutId, gapWinnerSide, `${activeGap}-Point Gap`, statePatch);
      } catch (err) {
        resolvingRef.current = false;
        onNotify?.(
          err instanceof Error ? err.message : 'Failed to declare point-gap winner.',
          'error',
        );
      }
    } else {
      try {
        await onPersistBoutState(boutId, statePatch);
      } catch (err) {
        onNotify?.(
          err instanceof Error ? err.message : 'Failed to save bout score.',
          'error',
        );
      }
    }
  }

  handleScoreChangeRef.current = handleScoreChange;

  async function handlePenaltyChange(side: BoutSide, nextValueOrDelta: number, isAbsolute = false) {
    if (!activeEntry || activeEntry.bout.winner || resolvingRef.current) return;
    warmUpAudioContext();
    const boutId = activeEntry.bout.id;
    const live = liveBoutStateRef.current;

    const clamp = (v: number) => Math.max(0, Math.min(MAX_PENALTY_LEVEL, v));
    const prevSidePen = side === 'aka' ? live.akaPenalties : live.aoPenalties;
    const nextAkaPen =
      side === 'aka'
        ? clamp(isAbsolute ? nextValueOrDelta : live.akaPenalties + nextValueOrDelta)
        : live.akaPenalties;
    const nextAoPen =
      side === 'ao'
        ? clamp(isAbsolute ? nextValueOrDelta : live.aoPenalties + nextValueOrDelta)
        : live.aoPenalties;
    const nextSidePen = side === 'aka' ? nextAkaPen : nextAoPen;

    // Latest WKF Rule: Receiving Hansoku Chui (HC, level >= 4) during Atoshi Baraku automatically removes Senshu (S)
    const inAtoshiNow =
      live.atoshiBarakuSeconds > 0 && live.remainingSeconds <= live.atoshiBarakuSeconds;
    let nextAkaSenshu = live.akaSenshu;
    let nextAoSenshu = live.aoSenshu;
    let senshuRemovedInAtoshi = false;
    if (inAtoshiNow && nextSidePen >= 4 && prevSidePen < 4) {
      senshuLostInAtoshiRef.current[side] = true;
      if (side === 'aka' && live.akaSenshu) {
        nextAkaSenshu = false;
        senshuRemovedInAtoshi = true;
        setAkaSenshu(false);
        setTieBreakNotice(
          'WKF Rule: AKA received HC during Atoshi Baraku — Senshu (S) automatically removed.',
        );
      } else if (side === 'ao' && live.aoSenshu) {
        nextAoSenshu = false;
        senshuRemovedInAtoshi = true;
        setAoSenshu(false);
        setTieBreakNotice(
          'WKF Rule: AO received HC during Atoshi Baraku — Senshu (S) automatically removed.',
        );
      } else {
        setTieBreakNotice(
          `WKF Rule: ${side.toUpperCase()} received HC during Atoshi Baraku — Senshu (S) eligibility forfeited.`,
        );
      }
    }

    liveBoutStateRef.current = {
      ...live,
      akaPenalties: nextAkaPen,
      aoPenalties: nextAoPen,
      akaSenshu: nextAkaSenshu,
      aoSenshu: nextAoSenshu,
    };

    setAkaPenalties(nextAkaPen);
    setAoPenalties(nextAoPen);

    const penEvents: Array<{ action: string; side?: BoutSide; detail?: string }> = [];
    if (nextSidePen > prevSidePen) {
      penEvents.push({
        action: `Penalty ${PENALTY_LEVELS[nextSidePen - 1]}`,
        side,
      });
    } else if (nextSidePen < prevSidePen) {
      penEvents.push({
        action: `Penalty Cleared to ${nextSidePen === 0 ? 'None' : PENALTY_LEVELS[nextSidePen - 1]}`,
        side,
      });
    }
    if (senshuRemovedInAtoshi) {
      penEvents.push({
        action: 'Senshu (S) Automatically Removed',
        side,
        detail: 'HC penalty during Atoshi Baraku',
      });
    }
    if (nextAkaPen === MAX_PENALTY_LEVEL) {
      penEvents.push({
        action: 'Winner: AO (Hansoku Disqualification)',
        side: 'ao',
      });
    } else if (nextAoPen === MAX_PENALTY_LEVEL) {
      penEvents.push({
        action: 'Winner: AKA (Hansoku Disqualification)',
        side: 'aka',
      });
    }
    const nextTimeline = penEvents.length > 0 ? recordTimelineEvents(penEvents) : boutTimelineRef.current;

    const isHansoku = nextAkaPen === MAX_PENALTY_LEVEL || nextAoPen === MAX_PENALTY_LEVEL;
    if (isHansoku) {
      resolvingRef.current = true;
      clockExpiredRef.current = false;
      setTimerRunning(false);
      playTimeUpBuzzer();
    }

    const statePatch: BoutStatePatch = {
      akaScore: live.akaScore,
      aoScore: live.aoScore,
      akaPenalties: nextAkaPen,
      aoPenalties: nextAoPen,
      akaSenshu: nextAkaSenshu,
      aoSenshu: nextAoSenshu,
      akaIppons: live.akaIppons,
      aoIppons: live.aoIppons,
      tieBreakRound: live.tieBreakRound,
      durationSeconds: live.durationSeconds,
      remainingSeconds: live.remainingSeconds,
      pointGap: live.pointGap,
      atoshiBarakuSeconds: live.atoshiBarakuSeconds,
      status: 'in_progress',
      timeline: nextTimeline,
    };

    if (nextAkaPen === MAX_PENALTY_LEVEL) {
      speakRefereeCommand('Aka Hansoku. Ao no Kachi', ttsEnabled);
      try {
        await onDeclareWinner(boutId, 'ao', 'Hansoku (Disqualification)', statePatch);
      } catch (err) {
        resolvingRef.current = false;
        onNotify?.(
          err instanceof Error ? err.message : 'Failed to record Hansoku winner.',
          'error',
        );
      }
    } else if (nextAoPen === MAX_PENALTY_LEVEL) {
      speakRefereeCommand('Ao Hansoku. Aka no Kachi', ttsEnabled);
      try {
        await onDeclareWinner(boutId, 'aka', 'Hansoku (Disqualification)', statePatch);
      } catch (err) {
        resolvingRef.current = false;
        onNotify?.(
          err instanceof Error ? err.message : 'Failed to record Hansoku winner.',
          'error',
        );
      }
    } else {
      try {
        await onPersistBoutState(boutId, statePatch);
      } catch (err) {
        onNotify?.(
          err instanceof Error ? err.message : 'Failed to save penalty.',
          'error',
        );
      }
    }
  }

  async function handleToggleSenshu(side: BoutSide) {
    if (!activeEntry || activeEntry.bout.winner || resolvingRef.current) return;
    const boutId = activeEntry.bout.id;
    const live = liveBoutStateRef.current;

    const nextAkaSenshu = side === 'aka' ? !live.akaSenshu : false;
    const nextAoSenshu = side === 'ao' ? !live.aoSenshu : false;
    if (nextAkaSenshu) senshuLostInAtoshiRef.current.aka = false;
    if (nextAoSenshu) senshuLostInAtoshiRef.current.ao = false;
    liveBoutStateRef.current = {
      ...live,
      akaSenshu: nextAkaSenshu,
      aoSenshu: nextAoSenshu,
    };
    setAkaSenshu(nextAkaSenshu);
    setAoSenshu(nextAoSenshu);

    const granted = side === 'aka' ? nextAkaSenshu : nextAoSenshu;
    const nextTimeline = recordTimelineEvents([
      {
        action: granted ? 'Senshu (S) Granted' : 'Senshu (S) Removed',
        side,
      },
    ]);

    try {
      await onPersistBoutState(boutId, {
        akaScore: live.akaScore,
        aoScore: live.aoScore,
        akaPenalties: live.akaPenalties,
        aoPenalties: live.aoPenalties,
        akaSenshu: nextAkaSenshu,
        aoSenshu: nextAoSenshu,
        akaIppons: live.akaIppons,
        aoIppons: live.aoIppons,
        tieBreakRound: live.tieBreakRound,
        durationSeconds: live.durationSeconds,
        remainingSeconds: live.remainingSeconds,
        pointGap: live.pointGap,
        atoshiBarakuSeconds: live.atoshiBarakuSeconds,
        status: 'in_progress',
        timeline: nextTimeline,
      });
    } catch {
      // ignore non-fatal sync error
    }
  }

  function handleStartTimer() {
    if (!activeEntry || activeEntry.bout.winner || remainingSeconds === 0) return;
    warmUpAudioContext();
    clockExpiredRef.current = false;
    const isFirstStart = !hasStartedOnce;
    if (isFirstStart) {
      setHasStartedOnce(true);
      const nextTimeline = recordTimelineEvents([
        {
          action: tieBreakRound >= 2 ? `Round ${tieBreakRound} Started` : 'Bout Started (Shobu Hajime)',
        },
      ]);
      void onPersistBoutState(activeEntry.bout.id, {
        status: 'in_progress',
        timeline: nextTimeline,
      });
    }
    setTimerRunning(true);
    speakRefereeCommand(isFirstStart ? 'Shobu Hajime' : 'Tsuzukete Hajime', ttsEnabled);
  }

  async function handlePauseTimer(skipSpeech = false) {
    warmUpAudioContext();
    setTimerRunning(false);
    if (skipSpeech !== true) {
      speakRefereeCommand('Yame', ttsEnabled);
    }
    if (activeEntry && !activeEntry.bout.winner) {
      await onPersistBoutState(activeEntry.bout.id, {
        akaScore,
        aoScore,
        akaPenalties,
        aoPenalties,
        akaSenshu,
        aoSenshu,
        akaIppons,
        aoIppons,
        tieBreakRound,
        durationSeconds,
        remainingSeconds,
        pointGap,
        atoshiBarakuSeconds,
        status: 'in_progress',
      });
    }
  }

  handlePauseTimerRef.current = handlePauseTimer;

  async function handleResetClockAndScores() {
    if (!activeEntry) return;
    clockExpiredRef.current = false;
    setTimerRunning(false);
    setHasStartedOnce(false);
    setShowHanteiModal(false);
    setHanteiVotes(Array(5).fill(null));
    setTieBreakNotice(null);
    resolvingRef.current = false;
    senshuLostInAtoshiRef.current = { aka: false, ao: false };
    atoshiTriggeredRef.current = durationSeconds <= atoshiBarakuSeconds;
    setAkaScore(0);
    setAoScore(0);
    setAkaPenalties(0);
    setAoPenalties(0);
    setAkaSenshu(false);
    setAoSenshu(false);
    setAkaIppons(0);
    setAoIppons(0);
    setAkaVrCard(true);
    setAoVrCard(true);
    setActiveReview(null);
    setWalkoutOverlay(null);
    setAkaMedicalSeconds(180);
    setAoMedicalSeconds(180);
    setActiveMedicalSide(null);
    setMedicalTimerRunning(false);
    setMedicalExpiredAlert(null);
    setMedicalMenuOpen(false);
    clearReplayBuffer();
    setTieBreakRound(1);
    setRemainingSeconds(durationSeconds);
    liveBoutStateRef.current = {
      akaScore: 0,
      aoScore: 0,
      akaPenalties: 0,
      aoPenalties: 0,
      akaSenshu: false,
      aoSenshu: false,
      akaIppons: 0,
      aoIppons: 0,
      tieBreakRound: 1,
      durationSeconds,
      remainingSeconds: durationSeconds,
      pointGap,
      atoshiBarakuSeconds,
    };
    boutTimelineRef.current = [];
    setBoutTimeline([]);
    setOfficialSignOff(null);
    if (appSettings.judgeKeypadsEnabled) {
      void clearServerJudgeBoutInputs({ boutId: activeEntry.bout.id });
    }
    await onResetBout(activeEntry.bout.id);
  }

  function handleStartMedicalTimer(side: BoutSide) {
    if (!activeEntry || activeEntry.bout.winner) return;
    if (timerRunning) {
      void handlePauseTimer();
    }
    setActiveMedicalSide(side);
    setMedicalExpiredAlert(null);
    setMedicalTimerRunning(true);
    playAtoshiBarakuBeep();
  }

  function handlePauseMedicalTimer() {
    setMedicalTimerRunning(false);
  }

  function handleClearMedicalTimer() {
    setMedicalTimerRunning(false);
    setActiveMedicalSide(null);
    setMedicalExpiredAlert(null);
  }

  function handleResetMedicalClock(side: BoutSide) {
    if (side === 'aka') setAkaMedicalSeconds(180);
    else setAoMedicalSeconds(180);
    if (medicalExpiredAlert === side) setMedicalExpiredAlert(null);
  }

  async function handleRespondCoachRequest(
    req: CoachRequest,
    action: 'accept' | 'reject' | 'dismiss',
  ) {
    try {
      if (action === 'accept') {
        if (req.type === 'vr') {
          const updated = await resolveCoachRequest(
            req.id,
            'accepted',
            'Table opened Video Replay for review',
          );
          setCoachRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
          if (appSettings.videoReplayEnabled) {
            handleOpenReplay(req.side);
          } else {
            if (timerRunning) void handlePauseTimer();
            setActiveReview({ side: req.side, status: 'reviewing', requestedAt: Date.now() });
          }
        } else if (req.type === 'medical') {
          const updated = await resolveCoachRequest(
            req.id,
            'accepted',
            '3:00 Medical Timer started by table',
          );
          setCoachRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
          handleStartMedicalTimer(req.side);
        } else if (req.type === 'kiken') {
          const opponent: BoutSide = req.side === 'aka' ? 'ao' : 'aka';
          const updated = await resolveCoachRequest(
            req.id,
            'accepted',
            `Kiken confirmed — ${opponent.toUpperCase()} awarded win`,
          );
          setCoachRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
          await handleManualWinner(opponent, 'Kiken (Coach Withdrawal)');
        } else {
          const updated = await resolveCoachRequest(req.id, 'accepted', 'Acknowledged by Table');
          setCoachRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        }
      } else {
        const updated = await resolveCoachRequest(
          req.id,
          action === 'reject' ? 'rejected' : 'dismissed',
          action === 'reject' ? 'Declined by Table' : 'Dismissed',
        );
        setCoachRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      }
    } catch {
      // Ignore network errors
    }
  }

  function handleTriggerWalkout(withVoice = true) {
    if (!appSettings.arenaWalkoutEnabled || !activeEntry) return;
    if (walkoutTimerRef.current !== null) {
      window.clearTimeout(walkoutTimerRef.current);
      walkoutTimerRef.current = null;
    }
    const durationMs = 4500;
    setWalkoutOverlay({
      active: true,
      triggeredAt: Date.now(),
      durationMs,
      tatami: activeEntry.bracket.tatami,
      akaRecord,
      aoRecord,
    });
    playWalkoutStinger();
    if (withVoice && ttsEnabled) {
      announceBoutMatchup(
        activeEntry.bout,
        activeEntry.bracket.divisionName,
        activeEntry.bracket.tatami,
      );
    }
    walkoutTimerRef.current = window.setTimeout(() => {
      walkoutTimerRef.current = null;
      setWalkoutOverlay(null);
    }, durationMs + 150);
  }

  function handleOpenReplay(side: BoutSide | null) {
    if (!appSettings.videoReplayEnabled || !activeEntry) return;
    if (reviewTimerRef.current !== null) {
      window.clearTimeout(reviewTimerRef.current);
      reviewTimerRef.current = null;
    }
    if (side) {
      if (timerRunning) {
        void handlePauseTimer();
      }
      setActiveReview({
        side,
        status: 'reviewing',
        requestedAt: Date.now(),
      });
      replayBuffer.addMarker(`VR Challenge (${side.toUpperCase()})`, side, currentClockLabel);
    }
    setReplaySnapshotFrames(replayBuffer.getFramesSnapshot());
    setReplayReviewSide(side);
    setReplayModalOpen(true);
  }

  function handleResolveVr(side: BoutSide, decision: 'upheld' | 'rejected') {
    if (decision === 'rejected') {
      if (side === 'aka') {
        setAkaVrCard(false);
      } else {
        setAoVrCard(false);
      }
    }
    if (reviewTimerRef.current !== null) {
      window.clearTimeout(reviewTimerRef.current);
      reviewTimerRef.current = null;
    }
    setActiveReview({
      side,
      status: decision,
      requestedAt: Date.now(),
    });
    speakRefereeCommand(
      decision === 'upheld' ? 'Video Review Upheld' : 'Video Review Rejected',
      ttsEnabled,
    );
    reviewTimerRef.current = window.setTimeout(() => {
      reviewTimerRef.current = null;
      setActiveReview(null);
    }, 4500);

    // Sync final VR decision back to any Coach phone challenge for this corner
    const matchingReq = coachRequests.find(
      (r) =>
        r.type === 'vr' &&
        r.side === side &&
        (!activeEntry?.bout.id || r.boutId === activeEntry.bout.id) &&
        (r.status === 'pending' ||
          (r.status === 'accepted' && r.resolutionNote?.includes('opened Video Replay'))),
    );
    if (matchingReq) {
      void resolveCoachRequest(
        matchingReq.id,
        decision === 'upheld' ? 'accepted' : 'rejected',
        decision === 'upheld'
          ? 'Video Review Upheld — VR Card Retained'
          : 'Video Review Rejected — VR Card Forfeited',
      )
        .then((updated) => {
          setCoachRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        })
        .catch(() => {});
    }
  }

  async function handleDurationPreset(seconds: number) {
    if (timerRunning || !activeEntry || activeEntry.bout.winner) return;
    const cleanSeconds = Math.max(5, Math.min(3600, Math.round(seconds)));
    liveBoutStateRef.current.durationSeconds = cleanSeconds;
    liveBoutStateRef.current.remainingSeconds = cleanSeconds;
    setDurationSeconds(cleanSeconds);
    setRemainingSeconds(cleanSeconds);
    setCustomMinutes(String(Math.floor(cleanSeconds / 60)));
    setCustomSeconds(String(cleanSeconds % 60).padStart(2, '0'));
    atoshiTriggeredRef.current = cleanSeconds <= liveBoutStateRef.current.atoshiBarakuSeconds;
    try {
      await onPersistBoutState(activeEntry.bout.id, {
        durationSeconds: cleanSeconds,
        remainingSeconds: cleanSeconds,
      });
    } catch {
      // ignore non-fatal sync error
    }
  }

  async function handleApplyCustomTime(e: React.FormEvent) {
    e.preventDefault();
    const m = Math.max(0, Math.min(59, parseInt(customMinutes, 10) || 0));
    const s = Math.max(0, Math.min(59, parseInt(customSeconds, 10) || 0));
    const total = m * 60 + s;
    if (total < 5) return;
    await handleDurationPreset(total);
  }

  async function handlePointGapUpdate(nextGap: number) {
    warmUpAudioContext();
    const cleanGap = Math.max(0, Math.min(99, Math.round(nextGap)));
    liveBoutStateRef.current.pointGap = cleanGap;
    setPointGap(cleanGap);
    setCustomPointGapInput(String(cleanGap));
    if (!activeEntry || activeEntry.bout.winner) return;

    const live = liveBoutStateRef.current;
    if (cleanGap > 0 && Math.abs(live.akaScore - live.aoScore) >= cleanGap && !resolvingRef.current) {
      resolvingRef.current = true;
      clockExpiredRef.current = false;
      setTimerRunning(false);
      playTimeUpBuzzer();
      const winnerSide: BoutSide = live.akaScore > live.aoScore ? 'aka' : 'ao';
      speakRefereeCommand(
        winnerSide === 'aka' ? 'Yame. Aka no Kachi' : 'Yame. Ao no Kachi',
        ttsEnabled,
      );
      const nextTimeline = recordTimelineEvents([
        {
          action: `Winner: ${winnerSide.toUpperCase()} (${cleanGap}-Point Gap)`,
          side: winnerSide,
          detail: `Final Score ${live.akaScore} - ${live.aoScore}`,
        },
      ]);
      try {
        await onDeclareWinner(activeEntry.bout.id, winnerSide, `${cleanGap}-Point Gap`, {
          akaScore: live.akaScore,
          aoScore: live.aoScore,
          akaPenalties: live.akaPenalties,
          aoPenalties: live.aoPenalties,
          akaSenshu: live.akaSenshu,
          aoSenshu: live.aoSenshu,
          akaIppons: live.akaIppons,
          aoIppons: live.aoIppons,
          tieBreakRound: live.tieBreakRound,
          durationSeconds: live.durationSeconds,
          remainingSeconds: live.remainingSeconds,
          pointGap: cleanGap,
          atoshiBarakuSeconds: live.atoshiBarakuSeconds,
          timeline: nextTimeline,
        });
      } catch (err) {
        resolvingRef.current = false;
        onNotify?.(
          err instanceof Error ? err.message : 'Failed to declare point-gap winner.',
          'error',
        );
      }
    } else {
      try {
        await onPersistBoutState(activeEntry.bout.id, { pointGap: cleanGap });
      } catch {
        // ignore non-fatal sync error
      }
    }
  }

  async function handleAtoshiBarakuUpdate(nextThreshold: number) {
    const clean = Math.max(0, Math.min(liveBoutStateRef.current.durationSeconds, nextThreshold));
    liveBoutStateRef.current.atoshiBarakuSeconds = clean;
    setAtoshiBarakuSeconds(clean);
    atoshiTriggeredRef.current = liveBoutStateRef.current.remainingSeconds <= clean;
    if (!activeEntry || activeEntry.bout.winner) return;
    try {
      await onPersistBoutState(activeEntry.bout.id, { atoshiBarakuSeconds: clean });
    } catch {
      // ignore non-fatal sync error
    }
  }

  async function handleManualWinner(side: BoutSide, reason = 'Manual Decision') {
    if (!activeEntry || activeEntry.bout.winner || resolvingRef.current) return;
    warmUpAudioContext();
    resolvingRef.current = true;
    clockExpiredRef.current = false;
    setTimerRunning(false);
    playTimeUpBuzzer();
    setMedicalTimerRunning(false);
    setActiveMedicalSide(null);
    setMedicalExpiredAlert(null);
    setMedicalMenuOpen(false);
    setShowHanteiModal(false);
    setActiveReview(null);

    if (/kiken/i.test(reason)) {
      speakRefereeCommand(
        side === 'aka' ? 'Kiken. Aka no Kachi' : 'Kiken. Ao no Kachi',
        ttsEnabled,
      );
    } else if (/shikkaku/i.test(reason)) {
      speakRefereeCommand(
        side === 'aka' ? 'Ao Shikkaku. Aka no Kachi' : 'Aka Shikkaku. Ao no Kachi',
        ttsEnabled,
      );
    } else {
      speakRefereeCommand(
        side === 'aka' ? 'Aka no Kachi' : 'Ao no Kachi',
        ttsEnabled,
      );
    }

    const live = liveBoutStateRef.current;
    const nextTimeline = recordTimelineEvents([
      {
        action: `Winner: ${side.toUpperCase()} (${reason})`,
        side,
        detail: `Score ${live.akaScore} - ${live.aoScore}`,
      },
    ]);

    try {
      await onDeclareWinner(activeEntry.bout.id, side, reason, {
        akaScore: live.akaScore,
        aoScore: live.aoScore,
        akaPenalties: live.akaPenalties,
        aoPenalties: live.aoPenalties,
        akaSenshu: live.akaSenshu,
        aoSenshu: live.aoSenshu,
        akaIppons: live.akaIppons,
        aoIppons: live.aoIppons,
        tieBreakRound: live.tieBreakRound,
        durationSeconds: live.durationSeconds,
        remainingSeconds: live.remainingSeconds,
        pointGap: live.pointGap,
        atoshiBarakuSeconds: live.atoshiBarakuSeconds,
        timeline: nextTimeline,
      });
    } catch (err) {
      resolvingRef.current = false;
      onNotify?.(
        err instanceof Error ? err.message : 'Failed to declare winner.',
        'error',
      );
    }
  }

  async function handleCompleteBout() {
    if (!activeEntry || activeEntry.bout.winner || resolvingRef.current) return;
    const live = liveBoutStateRef.current;
    const roundPrefix = live.tieBreakRound >= 2 ? `R${live.tieBreakRound} ` : '';
    if (live.akaScore > live.aoScore) {
      await handleManualWinner('aka', `${roundPrefix}Points`);
    } else if (live.aoScore > live.akaScore) {
      await handleManualWinner('ao', `${roundPrefix}Points`);
    } else if (live.akaSenshu) {
      await handleManualWinner('aka', `${roundPrefix}Senshu`);
    } else if (live.aoSenshu) {
      await handleManualWinner('ao', `${roundPrefix}Senshu`);
    } else if (live.akaPenalties !== live.aoPenalties) {
      const side: BoutSide = live.akaPenalties < live.aoPenalties ? 'aka' : 'ao';
      await handleManualWinner(side, `${roundPrefix}Tie-Break: Fewer Penalties`);
    } else if (live.akaIppons !== live.aoIppons) {
      const side: BoutSide = live.akaIppons > live.aoIppons ? 'aka' : 'ao';
      await handleManualWinner(side, `${roundPrefix}Tie-Break: Most Ippons`);
    } else {
      if (timerRunning) {
        await handlePauseTimer();
      }
      setHanteiVotes(Array(5).fill(null));
      setShowHanteiModal(true);
    }
  }

  async function handleManualBackupUpdate() {
    if (!activeEntry || manualUpdatingBout) return;
    setManualUpdatingBout(true);
    try {
      const computedStatus: 'pending' | 'in_progress' | 'completed' = activeEntry.bout.winner
        ? 'completed'
        : hasStartedOnce ||
            akaScore > 0 ||
            aoScore > 0 ||
            akaPenalties > 0 ||
            aoPenalties > 0 ||
            akaSenshu ||
            aoSenshu ||
            remainingSeconds < durationSeconds
          ? 'in_progress'
          : activeEntry.bout.status;
      await onPersistBoutState(activeEntry.bout.id, {
        akaScore,
        aoScore,
        akaPenalties,
        aoPenalties,
        akaSenshu,
        aoSenshu,
        akaIppons,
        aoIppons,
        tieBreakRound,
        durationSeconds,
        remainingSeconds,
        pointGap,
        atoshiBarakuSeconds,
        status: computedStatus,
        timeline: boutTimelineRef.current,
        officialSignOff,
      });
      setManualUpdatedRecently(true);
      if (manualUpdateTimerRef.current !== null) {
        window.clearTimeout(manualUpdateTimerRef.current);
      }
      manualUpdateTimerRef.current = window.setTimeout(() => {
        setManualUpdatedRecently(false);
        manualUpdateTimerRef.current = null;
      }, 2500);
    } finally {
      setManualUpdatingBout(false);
    }
  }

  const voiceSupported = isVoiceRecognitionSupported();

  function pushVoiceUndo(undoFn: () => Promise<void> | void) {
    voiceUndoStackRef.current = [...voiceUndoStackRef.current.slice(-11), undoFn];
    setVoiceUndoCount(voiceUndoStackRef.current.length);
  }

  function executeVoiceUndo() {
    const fn = voiceUndoStackRef.current[voiceUndoStackRef.current.length - 1];
    if (!fn) {
      playVoiceAckTone('error');
      return;
    }
    voiceUndoStackRef.current = voiceUndoStackRef.current.slice(0, -1);
    setVoiceUndoCount(voiceUndoStackRef.current.length);
    playVoiceAckTone('undo');
    void fn();
  }

  voiceCommandExecutorRef.current = (
    cmd: KarateVoiceCommand,
    meta: VoiceCommandExecutionMeta,
  ) => {
    if (!activeEntry || activeEntry.bracket.discipline !== 'kumite') return;

    if (cmd.type === 'undo_last') {
      executeVoiceUndo();
      setLastVoiceEvent({
        label: cmd.label,
        latencyMs: meta.latencyMs,
        source: meta.source,
        at: Date.now(),
      });
      return;
    }

    if (cmd.type === 'start_clock') {
      if (!timerRunning && !activeEntry.bout.winner && remainingSeconds > 0) {
        playVoiceAckTone('clock');
        const wasStarted = hasStartedOnce;
        clockExpiredRef.current = false;
        if (!wasStarted) {
          setHasStartedOnce(true);
        }
        setTimerRunning(true);
        speakRefereeCommand(wasStarted ? 'Tsuzukete Hajime' : 'Shobu Hajime', ttsEnabled);
        pushVoiceUndo(() => {
          setTimerRunning(false);
          if (!wasStarted) setHasStartedOnce(false);
        });
        setLastVoiceEvent({
          label: cmd.label,
          latencyMs: meta.latencyMs,
          source: meta.source,
          at: Date.now(),
        });
      }
      return;
    }

    if (cmd.type === 'pause_clock') {
      if (timerRunning) {
        playVoiceAckTone('clock');
        setTimerRunning(false);
        void onPersistBoutState(activeEntry.bout.id, {
          akaScore,
          aoScore,
          akaPenalties,
          aoPenalties,
          akaSenshu,
          aoSenshu,
          akaIppons,
          aoIppons,
          tieBreakRound,
          durationSeconds,
          remainingSeconds,
          pointGap,
          atoshiBarakuSeconds,
          status: 'in_progress',
        });
        pushVoiceUndo(() => {
          setTimerRunning(true);
        });
        setLastVoiceEvent({
          label: cmd.label,
          latencyMs: meta.latencyMs,
          source: meta.source,
          at: Date.now(),
        });
      }
      return;
    }

    if (cmd.type === 'reset_clock') {
      if (!isCompleted) {
        const prevRemaining = remainingSeconds;
        playVoiceAckTone('clock');
        clockExpiredRef.current = false;
        setTimerRunning(false);
        setHasStartedOnce(false);
        setRemainingSeconds(activeRoundClock);
        liveBoutStateRef.current.remainingSeconds = activeRoundClock;
        atoshiTriggeredRef.current = activeRoundClock <= atoshiBarakuSeconds;
        void onPersistBoutState(activeEntry.bout.id, {
          remainingSeconds: activeRoundClock,
        });
        pushVoiceUndo(() => {
          setRemainingSeconds(prevRemaining);
          void onPersistBoutState(activeEntry.bout.id, {
            remainingSeconds: prevRemaining,
          });
        });
        setLastVoiceEvent({
          label: cmd.label,
          latencyMs: meta.latencyMs,
          source: meta.source,
          at: Date.now(),
        });
      }
      return;
    }

    if (activeEntry.bout.winner || resolvingRef.current) return;

    if (cmd.type === 'score') {
      playVoiceAckTone(cmd.side);
      const side = cmd.side;
      const delta = cmd.delta;
      void handleScoreChange(side, delta);
      if (delta > 0) {
        pushVoiceUndo(() => handleScoreChange(side, -delta));
      } else {
        pushVoiceUndo(() => handleScoreChange(side, 1));
      }
      setLastVoiceEvent({
        label: cmd.label,
        latencyMs: meta.latencyMs,
        source: meta.source,
        side,
        at: Date.now(),
      });
      return;
    }

    if (cmd.type === 'penalty') {
      playVoiceAckTone(cmd.side);
      const side = cmd.side;
      const delta = cmd.delta;
      void handlePenaltyChange(side, delta);
      pushVoiceUndo(() => handlePenaltyChange(side, -delta));
      setLastVoiceEvent({
        label: cmd.label,
        latencyMs: meta.latencyMs,
        source: meta.source,
        side,
        at: Date.now(),
      });
      return;
    }

    if (cmd.type === 'senshu') {
      playVoiceAckTone(cmd.side);
      const side = cmd.side;
      const prevAka = akaSenshu;
      const prevAo = aoSenshu;
      void handleToggleSenshu(side);
      pushVoiceUndo(async () => {
        setAkaSenshu(prevAka);
        setAoSenshu(prevAo);
        if (activeEntry) {
          await onPersistBoutState(activeEntry.bout.id, {
            akaSenshu: prevAka,
            aoSenshu: prevAo,
          });
        }
      });
      setLastVoiceEvent({
        label: cmd.label,
        latencyMs: meta.latencyMs,
        source: meta.source,
        side,
        at: Date.now(),
      });
    }
  };

  useEffect(() => {
    if (!voiceControlOn) {
      voiceListenerRef.current?.stop();
      voiceListenerRef.current = null;
      setVoiceStatus('idle');
      setVoiceInterimText('');
      return;
    }

    warmUpAudioContext();
    setVoiceError(null);
    const handle = startLowLatencyVoiceControl({
      locale: appSettings.voiceControlLocale,
      echoGuardEnabled: true,
      onStatusChange: (status, detail) => {
        setVoiceStatus(status);
        if (detail) {
          setVoiceError(detail);
        } else if (status === 'listening') {
          setVoiceError(null);
        }
        if (status === 'permission-denied' || status === 'unsupported') {
          setVoiceControlOn(false);
        }
      },
      onInterimText: (txt) => {
        setVoiceInterimText(txt);
      },
      onCommand: (cmd, meta) => {
        voiceCommandExecutorRef.current(cmd, meta);
      },
    });
    voiceListenerRef.current = handle;

    return () => {
      handle.stop();
      if (voiceListenerRef.current === handle) {
        voiceListenerRef.current = null;
      }
    };
  }, [voiceControlOn]);

  useEffect(() => {
    if (voiceControlOn && voiceListenerRef.current) {
      voiceListenerRef.current.setLocale(appSettings.voiceControlLocale);
    }
  }, [voiceControlOn, appSettings.voiceControlLocale]);

  const mins = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
  const secs = String(remainingSeconds % 60).padStart(2, '0');

  const isInAtoshiBaraku =
    atoshiBarakuSeconds > 0 && remainingSeconds > 0 && remainingSeconds <= atoshiBarakuSeconds;
  const secondsUntilAtoshi = Math.max(0, remainingSeconds - atoshiBarakuSeconds);
  const abMins = String(Math.floor(secondsUntilAtoshi / 60)).padStart(2, '0');
  const abSecs = String(secondsUntilAtoshi % 60).padStart(2, '0');

  const isCompleted = Boolean(activeEntry?.bout.winner);
  const winnerId = activeEntry?.bout.winner?.id;
  const akaWon = Boolean(
    isCompleted &&
      activeEntry?.bout.aka &&
      (winnerId
        ? winnerId === activeEntry.bout.aka.id
        : activeEntry.bout.winner?.name === activeEntry.bout.aka.name),
  );
  const aoWon = Boolean(
    isCompleted &&
      activeEntry?.bout.ao &&
      (winnerId
        ? winnerId === activeEntry.bout.ao.id
        : activeEntry.bout.winner?.name === activeEntry.bout.ao.name),
  );
  const isKikenResult = Boolean(isCompleted && /kiken/i.test(activeEntry?.bout.winReason || ''));
  const isShikkakuResult = Boolean(isCompleted && /shikkaku/i.test(activeEntry?.bout.winReason || ''));

  scoreboardKeyHandlerRef.current = (e: KeyboardEvent) => {
    if (kumiteArenaOpen || kataArenaTarget !== null || replayModalOpen || suppressGlobalKeys) return;

    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === 'Escape') {
      if (showShortcutsModal) {
        e.preventDefault();
        setShowShortcutsModal(false);
        return;
      }
      if (showHanteiModal) {
        e.preventDefault();
        setShowHanteiModal(false);
        return;
      }
      return;
    }

    if (e.key === '?' || e.key === '/') {
      e.preventDefault();
      setShowShortcutsModal((v) => !v);
      return;
    }

    if (showShortcutsModal || showHanteiModal) return;

    if (!activeEntry || activeEntry.bracket.discipline !== 'kumite') return;

    const key = e.key.toLowerCase();

    if (key === 't') {
      e.preventDefault();
      setKumiteArenaOpen(true);
      return;
    }

    if (key === 'w' && appSettings.arenaWalkoutEnabled) {
      e.preventDefault();
      handleTriggerWalkout(true);
      return;
    }

    if (key === 'v' && appSettings.videoReplayEnabled) {
      e.preventDefault();
      handleOpenReplay(null);
      return;
    }

    if (key === 'h' && !isCompleted) {
      e.preventDefault();
      setHanteiVotes(Array(5).fill(null));
      setShowHanteiModal(true);
      return;
    }

    if (key === 'c' && !isCompleted) {
      e.preventDefault();
      void handleCompleteBout();
      return;
    }

    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      if (timerRunning) {
        void handlePauseTimer();
      } else {
        handleStartTimer();
      }
      return;
    }

    if (key === 'r') {
      e.preventDefault();
      if (isCompleted) return;
      clockExpiredRef.current = false;
      setTimerRunning(false);
      setHasStartedOnce(false);
      setRemainingSeconds(activeRoundClock);
      liveBoutStateRef.current.remainingSeconds = activeRoundClock;
      atoshiTriggeredRef.current = activeRoundClock <= atoshiBarakuSeconds;
      void onPersistBoutState(activeEntry.bout.id, {
        remainingSeconds: activeRoundClock,
      });
      return;
    }

    // AKA (Red - Left)
    if (e.key === '1') {
      e.preventDefault();
      void handleScoreChange('aka', 1);
    } else if (e.key === '2') {
      e.preventDefault();
      void handleScoreChange('aka', 2);
    } else if (e.key === '3') {
      e.preventDefault();
      void handleScoreChange('aka', 3);
    } else if (key === 'q') {
      e.preventDefault();
      void handleScoreChange('aka', -1);
    } else if (key === 'a') {
      e.preventDefault();
      void handlePenaltyChange('aka', 1);
    } else if (key === 'z') {
      e.preventDefault();
      void handlePenaltyChange('aka', -1);
    } else if (key === 's') {
      e.preventDefault();
      void handleToggleSenshu('aka');
    }

    // AO (Blue - Right)
    else if (e.key === '8') {
      e.preventDefault();
      void handleScoreChange('ao', 1);
    } else if (e.key === '9') {
      e.preventDefault();
      void handleScoreChange('ao', 2);
    } else if (e.key === '0') {
      e.preventDefault();
      void handleScoreChange('ao', 3);
    } else if (key === 'p') {
      e.preventDefault();
      void handleScoreChange('ao', -1);
    } else if (key === 'k') {
      e.preventDefault();
      void handlePenaltyChange('ao', 1);
    } else if (key === 'm') {
      e.preventDefault();
      void handlePenaltyChange('ao', -1);
    } else if (key === 'l') {
      e.preventDefault();
      void handleToggleSenshu('ao');
    }
  };

  useEffect(() => {
    const listener = (e: KeyboardEvent) => scoreboardKeyHandlerRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  function getPenaltyStyle(idx: number, currentCount: number, isRedSide: boolean): string {
    if (idx >= currentCount) {
      return isRedSide
        ? 'bg-slate-950/50 border-red-800/50 text-red-200/40 hover:border-amber-400/60'
        : 'bg-slate-950/50 border-blue-800/50 text-blue-200/40 hover:border-amber-400/60';
    }
    if (idx === 4) {
      return 'bg-red-600 border-red-300 text-white';
    }
    if (idx === 3) {
      return 'bg-orange-500 border-orange-300 text-slate-950';
    }
    return 'bg-amber-400 border-amber-300 text-slate-950';
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
            Digital Tatami Scoreboard
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Select any scheduled bout to run live Kumite scoring with TTS commands, Atoshi Baraku alerts, and custom point gap rules.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <a
            href={getArenaSpectatorHref()}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              openArenaSpectatorWindow();
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border bg-blue-950/50 border-blue-700/80 text-blue-200 hover:bg-blue-900/50 transition-colors whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            Open Spectator TV
          </a>

          {appSettings.coachQrEnabled && (
            <button
              type="button"
              onClick={() => onOpenCoachQr?.(activeEntry?.bracket.tatami ?? null)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border bg-emerald-950/50 border-emerald-700/80 text-emerald-200 hover:bg-emerald-900/50 transition-colors whitespace-nowrap shrink-0"
            >
              <QrCode className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              Coach QR
            </button>
          )}

          {appSettings.judgeKeypadsEnabled && (
            <button
              type="button"
              onClick={() => onOpenJudgeQr?.(activeEntry?.bracket.tatami ?? null)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border bg-violet-950/50 border-violet-700/80 text-violet-200 hover:bg-violet-900/50 transition-colors whitespace-nowrap shrink-0"
            >
              <Tablet className="w-3.5 h-3.5 text-violet-400" aria-hidden="true" />
              Judge QR
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowShortcutsModal((v) => !v)}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Keyboard className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            Keyboard Shortcuts (?)
          </button>

          <button
            type="button"
            disabled={!voiceSupported}
            onClick={() => {
              warmUpAudioContext();
              setVoiceError(null);
              setVoiceControlOn((v) => !v);
            }}
            title={
              voiceSupported
                ? 'Hands-free ultra-low-latency voice scoreboard commands'
                : 'Voice recognition is not supported in this browser'
            }
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
              voiceControlOn
                ? 'bg-emerald-950/60 border-emerald-500/80 text-emerald-200 hover:bg-emerald-900/60'
                : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
          >
            {voiceControlOn ? (
              <Mic className="w-3.5 h-3.5 text-emerald-400 animate-pulse" aria-hidden="true" />
            ) : (
              <MicOff className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {voiceControlOn ? 'Voice Mic Live' : 'Voice Control'}
          </button>

          <button
            type="button"
            onClick={() => setTtsEnabled((v) => !v)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              ttsEnabled
                ? 'bg-blue-950/50 border-blue-700 text-blue-200 hover:bg-blue-900/50'
                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            {ttsEnabled ? (
              <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {ttsEnabled ? 'Referee TTS On' : 'Referee TTS Muted'}
          </button>
        </div>
      </div>

      {voiceError && (
        <div className="rounded-lg bg-rose-950/50 border border-rose-700/70 px-4 py-2.5 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{voiceError}</span>
          <button
            type="button"
            onClick={() => setVoiceError(null)}
            className="text-rose-300 hover:text-white font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-6 items-start">
        {/* LEFT PANEL: BOUT SELECTOR */}
        <section className="rounded-xl bg-[#111827] border border-slate-800 p-5 lg:col-span-1">
          <div className="pb-3 border-b border-slate-800">
            <h2 className="text-base font-bold text-white">Select Bout</h2>
            <div className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg mt-3">
              {(
                [
                  { id: 'pending', label: 'Pending' },
                  { id: 'completed', label: 'Completed' },
                  { id: 'all', label: 'All' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative mt-3">
              <Search
                className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter bouts, athletes, divisions..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="mt-3 space-y-1.5 max-h-[540px] overflow-y-auto scrollbar-thin pr-1">
            {filteredList.length > 0 ? (
              filteredList.map(({ bout, bracket }) => {
                const selected = bout.id === activeBoutId;
                const isKataBout = bracket.discipline === 'kata';
                return (
                  <div
                    key={bout.id}
                    className={`w-full rounded-lg border transition-colors flex items-stretch ${
                      selected
                        ? 'bg-blue-950/50 border-blue-600'
                        : 'bg-slate-900/50 border-slate-800/80 hover:bg-slate-800/70'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectBout(bout.id)}
                      className="flex-1 min-w-0 text-left p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono-tabular font-bold text-slate-200">
                          Bout {bout.number}
                          {bout.isThirdPlace ? ' · 3rd/4th' : ''}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            isKataBout ? 'text-violet-400' : 'text-red-400'
                          }`}
                        >
                          {isKataBout ? 'Kata' : 'Kumite'}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-white mt-1 truncate">
                        {bout.aka?.name} vs {bout.ao?.name}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5 truncate flex items-center gap-1.5">
                        <span className="truncate">
                          {bracket.divisionName}
                          {bout.winner ? ` · Winner: ${bout.winner.name}` : ''}
                        </span>
                        {bout.winner && /kiken/i.test(bout.winReason || '') && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-400/20 border border-amber-400/60 text-amber-300 text-[9px] font-extrabold uppercase font-mono-tabular shrink-0">
                            KIKEN
                          </span>
                        )}
                        {bout.winner && /shikkaku/i.test(bout.winReason || '') && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-400/60 text-rose-300 text-[9px] font-extrabold uppercase font-mono-tabular shrink-0">
                            SHIKKAKU
                          </span>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      title="Call Out Players (Indian Voice)"
                      onClick={() =>
                        announceBoutMatchup(bout, bracket.divisionName, bracket.tatami)
                      }
                      className="px-2 border-l border-slate-800/80 text-amber-300 hover:text-amber-200 hover:bg-slate-800/70 transition-colors flex items-center justify-center shrink-0"
                      aria-label={`Call out Bout ${bout.number}`}
                    >
                      <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    {isKataBout && (
                      <button
                        type="button"
                        title="Open Kata Arena Display (TV)"
                        onClick={() => {
                          const label = getBoutRoundLabel(bout, bracket.rounds.length);
                          publishLiveArena(buildArenaSnapshotFromBout(bout, bracket));
                          setKataArenaTarget({
                            bout,
                            divisionName: bracket.divisionName,
                            roundLabel: label,
                          });
                        }}
                        className="px-2.5 border-l border-slate-800/80 text-slate-400 hover:text-blue-300 hover:bg-slate-800/70 rounded-r-lg transition-colors flex items-center justify-center shrink-0"
                        aria-label={`Open Arena Display for Kata Bout ${bout.number}`}
                      >
                        <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="py-10 text-center text-xs text-slate-500">
                {allPlayableOrDone.length === 0
                  ? 'Generate brackets first to schedule bouts.'
                  : 'No bouts match this filter.'}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT PANEL: LIVE TATAMI CONSOLE */}
        <section className="lg:col-span-2">
          {activeEntry && activeEntry.bracket.discipline === 'kumite' ? (
            <div className="rounded-xl bg-[#111827] border border-slate-800 p-6 space-y-5">
              {/* BOUT HEADER */}
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
                <div>
                  <div className="flex items-center gap-2 flex-wrap text-xs font-mono-tabular text-slate-400">
                    <span>
                      Bout {activeEntry.bout.number} · Kumite ·{' '}
                      {getBoutRoundLabel(activeEntry.bout, activeEntry.bracket.rounds.length)}
                    </span>
                    {tieBreakRound >= 2 && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/70 text-amber-300 text-[11px] font-extrabold uppercase">
                        Round {tieBreakRound} · Tie-Break
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg font-extrabold text-white mt-0.5">
                    {activeEntry.bracket.divisionName}
                  </h2>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <div className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg">
                    {[
                      { label: '1:30', sec: 90 },
                      { label: '2:00', sec: 120 },
                      { label: '3:00', sec: 180 },
                    ].map((preset) => (
                      <button
                        key={preset.sec}
                        type="button"
                        disabled={timerRunning || isCompleted}
                        onClick={() => handleDurationPreset(preset.sec)}
                        className={`px-2.5 py-1 text-xs font-mono-tabular font-semibold rounded transition-colors disabled:opacity-50 ${
                          durationSeconds === preset.sec
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  <form
                    onSubmit={handleApplyCustomTime}
                    className="flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1"
                  >
                    <input
                      type="number"
                      min={0}
                      max={59}
                      disabled={timerRunning || isCompleted}
                      aria-label="Custom minutes"
                      value={customMinutes}
                      onChange={(e) => setCustomMinutes(e.target.value)}
                      className="w-10 px-1 py-0.5 text-xs font-mono-tabular text-center bg-slate-950 border border-slate-700 rounded text-slate-100 focus:outline-none focus:border-blue-500 disabled:opacity-40"
                    />
                    <span className="text-xs font-mono-tabular text-slate-400">:</span>
                    <input
                      type="number"
                      min={0}
                      max={59}
                      disabled={timerRunning || isCompleted}
                      aria-label="Custom seconds"
                      value={customSeconds}
                      onChange={(e) => setCustomSeconds(e.target.value)}
                      className="w-10 px-1 py-0.5 text-xs font-mono-tabular text-center bg-slate-950 border border-slate-700 rounded text-slate-100 focus:outline-none focus:border-blue-500 disabled:opacity-40"
                    />
                    <button
                      type="submit"
                      disabled={timerRunning || isCompleted}
                      className="px-2 py-0.5 text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded transition-colors"
                    >
                      Set
                    </button>
                  </form>

                  <button
                    type="button"
                    onClick={() =>
                      announceBoutMatchup(
                        activeEntry.bout,
                        activeEntry.bracket.divisionName,
                        activeEntry.bracket.tatami,
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Call Out (IN)
                  </button>

                  {appSettings.arenaWalkoutEnabled && (
                    <button
                      type="button"
                      onClick={() => handleTriggerWalkout(true)}
                      title="Trigger 4.5s Fight Card Walkout on Arena TV (W)"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-amber-200 bg-amber-950/60 hover:bg-amber-900/60 border border-amber-700/70 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Clapperboard className="w-3.5 h-3.5" aria-hidden="true" />
                      Walkout (W)
                    </button>
                  )}

                  {appSettings.videoReplayEnabled && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          replayBuffer.cameraActive
                            ? replayBuffer.stopCamera()
                            : void replayBuffer.startCamera()
                        }
                        title={
                          replayBuffer.cameraActive
                            ? 'Stop Mat Camera Replay Buffer'
                            : 'Arm 15s Mat Camera Replay Buffer'
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                          replayBuffer.cameraActive
                            ? 'bg-emerald-950/60 border-emerald-700/80 text-emerald-200 hover:bg-emerald-900/60'
                            : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {replayBuffer.cameraActive ? (
                          <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <CameraOff className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        {replayBuffer.cameraActive
                          ? `Cam Armed (${replayBuffer.bufferSeconds.toFixed(1)}s)`
                          : 'Arm Cam'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenReplay(null)}
                        title="Open Instant Slow-Mo Replay Console (V)"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Video className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                        Replay (V)
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => setTimelineModalOpen(true)}
                    title="Optional match clock timeline & timestamp lock / signature"
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                      officialSignOff
                        ? 'bg-emerald-950/60 border-emerald-600/80 text-emerald-200 hover:bg-emerald-900/60'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    }`}
                  >
                    {officialSignOff ? (
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <FileSignature className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                    )}
                    {officialSignOff
                      ? officialSignOff.signatureDataUrl
                        ? `Signed ✓ (${boutTimeline.length})`
                        : `Locked ✓ (${boutTimeline.length})`
                      : `Timeline & Lock (Optional)${boutTimeline.length > 0 ? ` (${boutTimeline.length})` : ''}`}
                  </button>

                  <button
                    type="button"
                    disabled={manualUpdatingBout}
                    onClick={() => void handleManualBackupUpdate()}
                    title="Backup sync: scores update automatically, click to force-save bout state immediately"
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap disabled:opacity-50 ${
                      manualUpdatedRecently
                        ? 'bg-emerald-950/70 border-emerald-500/80 text-emerald-200'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    }`}
                  >
                    {manualUpdatedRecently ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <RefreshCw
                        className={`w-3.5 h-3.5 text-lime-400 ${manualUpdatingBout ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                    )}
                    {manualUpdatingBout
                      ? 'Updating...'
                      : manualUpdatedRecently
                        ? 'Updated ✓'
                        : 'Update Bout'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setKumiteArenaOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-200 bg-blue-950/70 hover:bg-blue-900/70 border border-blue-700/80 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                    Arena Display (TV)
                  </button>

                  <button
                    type="button"
                    onClick={handleResetClockAndScores}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    Reset Bout
                  </button>
                </div>
              </div>

              {/* HANDS-FREE LOW-LATENCY VOICE COMMAND HUD (ONLY WHEN MIC IS LIVE) */}
              {voiceControlOn && (
                <div className="rounded-xl bg-emerald-950/25 border border-emerald-700/60 px-4 py-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          voiceStatus === 'listening'
                            ? 'bg-emerald-400 animate-ping'
                            : 'bg-amber-400'
                        }`}
                      />
                      <span className="text-xs font-extrabold text-emerald-200 whitespace-nowrap">
                        {voiceStatus === 'listening'
                          ? 'Zero-Wait Mic Live'
                          : 'Warming Mic...'}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-950/80 border border-slate-800 text-[11px] font-mono-tabular text-amber-300 whitespace-nowrap">
                        <Zap className="w-3 h-3" aria-hidden="true" />
                        Interim Stream
                      </span>
                      {voiceInterimText && (
                        <span className="text-xs text-slate-300 truncate max-w-[260px]">
                          &ldquo;{voiceInterimText}&rdquo;
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {lastVoiceEvent && (
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono-tabular font-bold border ${
                            lastVoiceEvent.side === 'aka'
                              ? 'bg-red-950/70 border-red-600/70 text-red-200'
                              : lastVoiceEvent.side === 'ao'
                                ? 'bg-blue-950/70 border-blue-600/70 text-blue-200'
                                : 'bg-slate-900 border-slate-700 text-emerald-200'
                          }`}
                        >
                          {lastVoiceEvent.label} · {lastVoiceEvent.latencyMs}ms
                        </span>
                      )}

                      <button
                        type="button"
                        disabled={voiceUndoCount === 0}
                        onClick={executeVoiceUndo}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 disabled:opacity-40 transition-colors"
                      >
                        <Undo2 className="w-3 h-3" aria-hidden="true" />
                        Undo
                      </button>

                      <select
                        aria-label="Voice recognition accent"
                        value={appSettings.voiceControlLocale}
                        onChange={(e) => {
                          const nextLocale = e.target.value as VoiceControlLocale;
                          const nextSettings = { ...appSettings, voiceControlLocale: nextLocale };
                          setAppSettings(nextSettings);
                          saveAppSettings(nextSettings);
                        }}
                        className="px-2 py-1 text-[11px] font-mono-tabular bg-slate-950 border border-slate-700 rounded-md text-slate-200 focus:outline-none focus:border-emerald-500"
                      >
                        <option value="en-IN">EN-IN</option>
                        <option value="en-US">EN-US</option>
                        <option value="ja-JP">JA-JP</option>
                      </select>
                    </div>
                  </div>

                  <div className="text-[11px] text-slate-400 font-mono-tabular">
                    Say: <span className="text-slate-200">&ldquo;Hajime&rdquo;</span> ·{' '}
                    <span className="text-slate-200">&ldquo;Yame&rdquo;</span> ·{' '}
                    <span className="text-red-300">&ldquo;Aka Ippon / Waza / Yuko / Chui / Senshu&rdquo;</span> ·{' '}
                    <span className="text-blue-300">&ldquo;Ao Ippon / Waza / Yuko / Chui / Senshu&rdquo;</span> ·{' '}
                    <span className="text-amber-300">&ldquo;Undo&rdquo;</span>
                  </div>
                </div>
              )}

              {/* MATCH RULES CONFIGURATION STRIP: POINT GAP & ATOSHI BARAKU */}
              <div className="grid sm:grid-cols-2 gap-4 pb-4 border-b border-slate-800">
                {/* Point Gap Rule */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">Point Gap Rule</span>
                  <div className="flex items-center gap-1.5">
                    <div className="flex items-center gap-0.5 p-0.5 bg-slate-900 border border-slate-800 rounded-lg">
                      {[6, 8, 10, 0].map((val) => (
                        <button
                          key={val}
                          type="button"
                          disabled={isCompleted}
                          onClick={() => void handlePointGapUpdate(val)}
                          className={`px-2 py-1 text-xs font-mono-tabular font-semibold rounded transition-colors disabled:opacity-40 ${
                            pointGap === val
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {val === 0 ? 'Off' : `${val}`}
                        </button>
                      ))}
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={99}
                      disabled={isCompleted}
                      aria-label="Custom point gap"
                      value={customPointGapInput}
                      onChange={(e) => {
                        setCustomPointGapInput(e.target.value);
                        const parsed = parseInt(e.target.value, 10);
                        if (!Number.isNaN(parsed)) {
                          void handlePointGapUpdate(parsed);
                        }
                      }}
                      className="w-14 px-2 py-1 text-xs font-mono-tabular text-center bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500 disabled:opacity-40"
                    />
                  </div>
                </div>

                {/* Atoshi Baraku Threshold */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">Atoshi Baraku</span>
                  <div className="flex items-center gap-1.5">
                    <div className="flex items-center gap-0.5 p-0.5 bg-slate-900 border border-slate-800 rounded-lg">
                      {[10, 15, 20, 30, 0].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          disabled={isCompleted}
                          onClick={() => void handleAtoshiBarakuUpdate(sec)}
                          className={`px-2 py-1 text-xs font-mono-tabular font-semibold rounded transition-colors disabled:opacity-40 ${
                            atoshiBarakuSeconds === sec
                              ? 'bg-amber-500 text-slate-950'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {sec === 0 ? 'Off' : `${sec}s`}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        playAtoshiBarakuBeep();
                        speakRefereeCommand('Atoshi Baraku', ttsEnabled);
                      }}
                      title="Test Atoshi Baraku beep"
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 transition-colors"
                    >
                      <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>

              {tieBreakNotice && !isCompleted && (
                <div className="flex items-center justify-between gap-3 rounded-lg bg-amber-950/40 border border-amber-500/60 px-4 py-2.5 text-xs text-amber-200">
                  <span>{tieBreakNotice}</span>
                  <button
                    type="button"
                    onClick={() => setTieBreakNotice(null)}
                    className="text-amber-300 hover:text-white font-semibold shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              {/* INCOMING COACH PHONE REQUESTS ALERT BAR */}
              {(() => {
                const pendingCoachReqs = coachRequests.filter((r) => r.status === 'pending');
                if (pendingCoachReqs.length === 0) return null;
                return (
                  <div className="space-y-2">
                    {pendingCoachReqs.map((req) => {
                      const isAka = req.side === 'aka';
                      const typeLabel =
                        req.type === 'vr'
                          ? 'VIDEO REVIEW CHALLENGE'
                          : req.type === 'medical'
                            ? '3:00 MEDICAL REQUEST'
                            : req.type === 'kiken'
                              ? 'KIKEN (WITHDRAWAL) NOTICE'
                              : 'COACH TABLE NOTE';
                      return (
                        <div
                          key={req.id}
                          className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-lg ${
                            isAka
                              ? 'bg-red-950/60 border-red-500 text-red-100'
                              : 'bg-blue-950/60 border-blue-500 text-blue-100'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap text-xs">
                              <span
                                className={`px-2 py-0.5 rounded font-mono-tabular font-black uppercase ${
                                  isAka ? 'bg-red-600 text-white' : 'bg-blue-600 text-white'
                                }`}
                              >
                                {req.side.toUpperCase()} COACH
                              </span>
                              <span className="font-extrabold tracking-wide text-amber-300">
                                {typeLabel}
                              </span>
                              <span className="text-[11px] opacity-80">
                                · {req.tatami}
                                {req.dojo ? ` · ${req.dojo}` : ''}
                              </span>
                            </div>
                            <div className="text-xs opacity-90 mt-1">
                              {req.coachName}
                              {req.note ? ` — "${req.note}"` : ''}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => void handleRespondCoachRequest(req, 'accept')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold transition-colors"
                            >
                              {req.type === 'vr'
                                ? 'Open VR Replay'
                                : req.type === 'medical'
                                  ? 'Start 3:00 Medical'
                                  : req.type === 'kiken'
                                    ? 'Declare Kiken Win'
                                    : 'Acknowledge'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRespondCoachRequest(req, 'reject')}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-900/80 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors"
                            >
                              Decline
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {/* 5-TABLET CORNER JUDGE KEYPADS & 2-SECOND SYNC RULE STRIP */}
              {appSettings.judgeKeypadsEnabled && (
                <div className="rounded-xl bg-slate-950/80 border border-violet-700/50 px-4 py-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Tablet className="w-4 h-4 text-violet-400 shrink-0" aria-hidden="true" />
                      <span className="text-xs font-extrabold text-white">
                        5-Judge Corner Keypads
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-extrabold border ${
                          appSettings.twoSecondSyncRuleEnabled
                            ? 'bg-emerald-950/70 border-emerald-500/70 text-emerald-300'
                            : 'bg-slate-900 border-slate-700 text-slate-400'
                        }`}
                      >
                        <Zap className="w-3 h-3" aria-hidden="true" />
                        {appSettings.twoSecondSyncRuleEnabled
                          ? '2-Second Sync Rule ON'
                          : '2-Second Sync OFF (Display Only)'}
                      </span>
                      <span
                        className={`text-[10px] font-mono-tabular px-1.5 py-0.5 rounded ${
                          judgeWsConnected
                            ? 'bg-blue-950/70 text-blue-300'
                            : 'bg-amber-950/70 text-amber-300'
                        }`}
                      >
                        {judgeWsConnected ? 'WS Live' : 'Polling'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenJudgeQr?.(activeEntry.bracket.tatami ?? null)}
                        className="px-2.5 py-1 rounded bg-violet-950/70 hover:bg-violet-900/70 border border-violet-700/70 text-[11px] font-bold text-violet-200 transition-colors"
                      >
                        Pair Tablets (QR)
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void clearServerJudgeBoutInputs({ boutId: activeEntry.bout.id })
                        }
                        className="px-2.5 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-slate-300 transition-colors"
                      >
                        Clear Signals
                      </button>
                    </div>
                  </div>

                  {judgeConsensusBanner && (
                    <div className="rounded-lg bg-emerald-500/20 border border-emerald-400 px-3 py-1.5 text-xs font-extrabold text-emerald-200 flex items-center gap-2">
                      <Zap className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      <span>{judgeConsensusBanner}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-5 gap-2">
                    {([1, 2, 3, 4, 5] as const).map((slot) => {
                      const latestTap = judgeTaps.find(
                        (t) =>
                          t.judgeSlot === slot &&
                          (!t.boutId || t.boutId === activeEntry.bout.id) &&
                          Date.now() - t.createdAt < 5000,
                      );
                      return (
                        <div
                          key={slot}
                          className={`rounded-lg border px-2 py-1.5 text-center transition-colors ${
                            latestTap
                              ? latestTap.side === 'aka'
                                ? 'bg-red-950/70 border-red-500 text-red-100'
                                : 'bg-blue-950/70 border-blue-500 text-blue-100'
                              : 'bg-slate-900/60 border-slate-800 text-slate-400'
                          }`}
                        >
                          <div className="text-[10px] font-mono-tabular font-extrabold">
                            {slot === 5 ? 'Shushin (J5)' : `Judge ${slot}`}
                          </div>
                          <div className="text-[11px] font-black mt-0.5 font-mono-tabular truncate">
                            {latestTap
                              ? `${latestTap.side.toUpperCase()} +${latestTap.points}`
                              : 'Idle'}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {isCompleted && activeEntry.bout.winner && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-amber-950/30 border border-amber-500/40 px-4 py-3">
                  <div className="flex items-center gap-2.5 text-sm font-bold text-amber-300 flex-wrap">
                    <Trophy className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      Winner: {activeEntry.bout.winner.name} ({activeEntry.bout.winReason || 'Decision'})
                    </span>
                    {/kiken/i.test(activeEntry.bout.winReason || '') && (
                      <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[11px] font-extrabold uppercase font-mono-tabular">
                        KIKEN
                      </span>
                    )}
                    {/shikkaku/i.test(activeEntry.bout.winReason || '') && (
                      <span className="px-2 py-0.5 rounded bg-rose-500 text-white text-[11px] font-extrabold uppercase font-mono-tabular">
                        SHIKKAKU
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-xs font-mono-tabular text-amber-200/80">
                      Final {akaScore} - {aoScore}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTimelineModalOpen(true)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold border transition-colors ${
                        officialSignOff
                          ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400 text-white'
                          : 'bg-amber-400 hover:bg-amber-300 border-amber-300 text-slate-950'
                      }`}
                    >
                      {officialSignOff ? (
                        <ShieldCheck className="w-3.5 h-3.5" />
                      ) : (
                        <FileSignature className="w-3.5 h-3.5" />
                      )}
                      {officialSignOff
                        ? officialSignOff.signatureDataUrl
                          ? `Signed by ${officialSignOff.signedBy}`
                          : `Locked by ${officialSignOff.signedBy}`
                        : 'Timeline & Sign-Off (Optional)'}
                    </button>
                  </div>
                </div>
              )}

              {/* AKA vs AO PANELS */}
              <div className="grid sm:grid-cols-2 gap-5">
                {/* AKA PANEL */}
                <div
                  className={`rounded-xl bg-gradient-to-b from-red-900/90 to-red-950/95 border p-5 text-center transition-all ${
                    akaWon ? 'border-amber-400 ring-2 ring-amber-400/50' : 'border-red-800/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-red-200">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span>AKA · RED</span>
                      {akaWon && (
                        <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-extrabold uppercase font-mono-tabular">
                          {isKikenResult ? 'WINNER · KIKEN' : isShikkakuResult ? 'WINNER · SHIKKAKU' : 'WINNER'}
                        </span>
                      )}
                      {aoWon && isKikenResult && (
                        <span className="px-2 py-0.5 rounded bg-slate-950/80 border border-amber-400/70 text-amber-300 text-[10px] font-extrabold uppercase font-mono-tabular">
                          KIKEN · WITHDRAWN
                        </span>
                      )}
                      {aoWon && isShikkakuResult && (
                        <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-extrabold uppercase font-mono-tabular">
                          SHIKKAKU · DQ
                        </span>
                      )}
                    </div>
                    {akaSenshu && (
                      <span
                        title="Senshu (First Unopposed Point)"
                        className="px-2.5 py-0.5 rounded bg-amber-400 text-slate-950 font-mono-tabular font-extrabold"
                      >
                        S
                      </span>
                    )}
                  </div>
                  <div className="text-xl font-extrabold text-white mt-2 truncate">
                    {activeEntry.bout.aka?.name}
                  </div>
                  <div className="text-xs text-red-200/75 truncate">
                    {activeEntry.bout.aka?.dojo}
                  </div>

                  <div className="text-7xl font-extrabold text-white font-mono-tabular my-5 leading-none">
                    {akaScore}
                  </div>

                  {/* SCORE BUTTONS */}
                  <div className="flex items-center justify-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={isCompleted}
                      onClick={() => handleScoreChange('aka', 3)}
                      className="px-3 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white text-xs font-bold font-mono-tabular transition-colors"
                    >
                      +3 Ippon
                    </button>
                    <button
                      type="button"
                      disabled={isCompleted}
                      onClick={() => handleScoreChange('aka', 2)}
                      className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-bold font-mono-tabular transition-colors"
                    >
                      +2 Waza
                    </button>
                    <button
                      type="button"
                      disabled={isCompleted}
                      onClick={() => handleScoreChange('aka', 1)}
                      className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold font-mono-tabular transition-colors"
                    >
                      +1 Yuko
                    </button>
                    <button
                      type="button"
                      disabled={isCompleted || akaScore === 0}
                      onClick={() => handleScoreChange('aka', -1)}
                      title="Subtract 1 point"
                      className="px-2.5 py-2 rounded-lg bg-slate-900/70 hover:bg-slate-900 disabled:opacity-40 text-slate-200 text-xs font-bold font-mono-tabular border border-red-800/60 transition-colors"
                    >
                      -1
                    </button>
                  </div>

                  {/* PENALTIES: C1, C2, C3, HC, H */}
                  <div className="mt-5 pt-4 border-t border-red-800/50">
                    <div className="flex items-center justify-center gap-1.5 mb-3">
                      {PENALTY_LEVELS.map((label, idx) => (
                        <button
                          key={label}
                          type="button"
                          disabled={isCompleted}
                          title={`Set AKA penalty to ${label}`}
                          onClick={() =>
                            void handlePenaltyChange(
                              'aka',
                              idx + 1 === akaPenalties ? idx : idx + 1,
                              true,
                            )
                          }
                          className={`w-9 h-7 rounded flex items-center justify-center text-xs font-mono-tabular font-bold border transition-colors disabled:opacity-60 ${getPenaltyStyle(
                            idx,
                            akaPenalties,
                            true,
                          )}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center justify-center gap-2 flex-wrap">
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() => handleToggleSenshu('aka')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-40 ${
                          akaSenshu
                            ? 'bg-amber-400 text-slate-950 border-amber-300'
                            : 'bg-slate-950/60 text-slate-200 border-red-800/60 hover:border-amber-400'
                        }`}
                      >
                        Senshu
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() => void handlePenaltyChange('aka', 1)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-950/60 text-slate-200 border border-red-800/60 hover:border-amber-400 disabled:opacity-40 transition-colors"
                      >
                        + Penalty
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted || akaPenalties === 0}
                        onClick={() => void handlePenaltyChange('aka', -1)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-950/60 text-slate-300 border border-red-800/60 hover:border-slate-400 disabled:opacity-40 transition-colors"
                      >
                        Undo
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() =>
                          void handleManualWinner('ao', 'Kiken (AKA Withdrawal)')
                        }
                        title="AKA withdraws (Kiken) — AO automatically wins"
                        className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-amber-950/70 text-amber-200 border border-amber-600/60 hover:bg-amber-900/70 disabled:opacity-40 transition-colors"
                      >
                        Kiken
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() =>
                          void handleManualWinner('ao', 'Shikkaku (AKA Disqualified)')
                        }
                        title="Disqualify AKA (Shikkaku) — AO automatically wins"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-rose-950/70 text-rose-200 border border-rose-600/60 hover:bg-rose-900/70 disabled:opacity-40 transition-colors"
                      >
                        <ShieldX className="w-3 h-3" aria-hidden="true" />
                        Shikkaku
                      </button>
                      {appSettings.videoReplayEnabled &&
                        (akaVrCard ? (
                          <button
                            type="button"
                            disabled={isCompleted}
                            onClick={() => handleOpenReplay('aka')}
                            title="Request AKA Video Review & open slow-mo replay"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-950/70 text-emerald-200 border border-emerald-600/70 hover:bg-emerald-900/70 disabled:opacity-40 transition-colors"
                          >
                            <Video className="w-3 h-3" aria-hidden="true" />
                            VR Card
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isCompleted}
                            onClick={() => setAkaVrCard(true)}
                            title="AKA VR Card forfeited (click to restore)"
                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-950/80 text-slate-500 border border-slate-700 hover:text-slate-300 disabled:opacity-40 line-through transition-colors"
                          >
                            VR Used
                          </button>
                        ))}
                    </div>
                  </div>
                </div>

                {/* AO PANEL */}
                <div
                  className={`rounded-xl bg-gradient-to-b from-blue-900/90 to-blue-950/95 border p-5 text-center transition-all ${
                    aoWon ? 'border-amber-400 ring-2 ring-amber-400/50' : 'border-blue-800/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-blue-200">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span>AO · BLUE</span>
                      {aoWon && (
                        <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-extrabold uppercase font-mono-tabular">
                          {isKikenResult ? 'WINNER · KIKEN' : isShikkakuResult ? 'WINNER · SHIKKAKU' : 'WINNER'}
                        </span>
                      )}
                      {akaWon && isKikenResult && (
                        <span className="px-2 py-0.5 rounded bg-slate-950/80 border border-amber-400/70 text-amber-300 text-[10px] font-extrabold uppercase font-mono-tabular">
                          KIKEN · WITHDRAWN
                        </span>
                      )}
                      {akaWon && isShikkakuResult && (
                        <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-extrabold uppercase font-mono-tabular">
                          SHIKKAKU · DQ
                        </span>
                      )}
                    </div>
                    {aoSenshu && (
                      <span
                        title="Senshu (First Unopposed Point)"
                        className="px-2.5 py-0.5 rounded bg-amber-400 text-slate-950 font-mono-tabular font-extrabold"
                      >
                        S
                      </span>
                    )}
                  </div>
                  <div className="text-xl font-extrabold text-white mt-2 truncate">
                    {activeEntry.bout.ao?.name}
                  </div>
                  <div className="text-xs text-blue-200/75 truncate">
                    {activeEntry.bout.ao?.dojo}
                  </div>

                  <div className="text-7xl font-extrabold text-white font-mono-tabular my-5 leading-none">
                    {aoScore}
                  </div>

                  {/* SCORE BUTTONS */}
                  <div className="flex items-center justify-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={isCompleted}
                      onClick={() => handleScoreChange('ao', 3)}
                      className="px-3 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white text-xs font-bold font-mono-tabular transition-colors"
                    >
                      +3 Ippon
                    </button>
                    <button
                      type="button"
                      disabled={isCompleted}
                      onClick={() => handleScoreChange('ao', 2)}
                      className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-bold font-mono-tabular transition-colors"
                    >
                      +2 Waza
                    </button>
                    <button
                      type="button"
                      disabled={isCompleted}
                      onClick={() => handleScoreChange('ao', 1)}
                      className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold font-mono-tabular transition-colors"
                    >
                      +1 Yuko
                    </button>
                    <button
                      type="button"
                      disabled={isCompleted || aoScore === 0}
                      onClick={() => handleScoreChange('ao', -1)}
                      title="Subtract 1 point"
                      className="px-2.5 py-2 rounded-lg bg-slate-900/70 hover:bg-slate-900 disabled:opacity-40 text-slate-200 text-xs font-bold font-mono-tabular border border-blue-800/60 transition-colors"
                    >
                      -1
                    </button>
                  </div>

                  {/* PENALTIES: C1, C2, C3, HC, H */}
                  <div className="mt-5 pt-4 border-t border-blue-800/50">
                    <div className="flex items-center justify-center gap-1.5 mb-3">
                      {PENALTY_LEVELS.map((label, idx) => (
                        <button
                          key={label}
                          type="button"
                          disabled={isCompleted}
                          title={`Set AO penalty to ${label}`}
                          onClick={() =>
                            void handlePenaltyChange(
                              'ao',
                              idx + 1 === aoPenalties ? idx : idx + 1,
                              true,
                            )
                          }
                          className={`w-9 h-7 rounded flex items-center justify-center text-xs font-mono-tabular font-bold border transition-colors disabled:opacity-60 ${getPenaltyStyle(
                            idx,
                            aoPenalties,
                            false,
                          )}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center justify-center gap-2 flex-wrap">
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() => handleToggleSenshu('ao')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-40 ${
                          aoSenshu
                            ? 'bg-amber-400 text-slate-950 border-amber-300'
                            : 'bg-slate-950/60 text-slate-200 border-blue-800/60 hover:border-amber-400'
                        }`}
                      >
                        Senshu
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() => void handlePenaltyChange('ao', 1)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-950/60 text-slate-200 border border-blue-800/60 hover:border-amber-400 disabled:opacity-40 transition-colors"
                      >
                        + Penalty
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted || aoPenalties === 0}
                        onClick={() => void handlePenaltyChange('ao', -1)}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-950/60 text-slate-300 border border-blue-800/60 hover:border-slate-400 disabled:opacity-40 transition-colors"
                      >
                        Undo
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() =>
                          void handleManualWinner('aka', 'Kiken (AO Withdrawal)')
                        }
                        title="AO withdraws (Kiken) — AKA automatically wins"
                        className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-amber-950/70 text-amber-200 border border-amber-600/60 hover:bg-amber-900/70 disabled:opacity-40 transition-colors"
                      >
                        Kiken
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() =>
                          void handleManualWinner('aka', 'Shikkaku (AO Disqualified)')
                        }
                        title="Disqualify AO (Shikkaku) — AKA automatically wins"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-rose-950/70 text-rose-200 border border-rose-600/60 hover:bg-rose-900/70 disabled:opacity-40 transition-colors"
                      >
                        <ShieldX className="w-3 h-3" aria-hidden="true" />
                        Shikkaku
                      </button>
                      {appSettings.videoReplayEnabled &&
                        (aoVrCard ? (
                          <button
                            type="button"
                            disabled={isCompleted}
                            onClick={() => handleOpenReplay('ao')}
                            title="Request AO Video Review & open slow-mo replay"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-950/70 text-emerald-200 border border-emerald-600/70 hover:bg-emerald-900/70 disabled:opacity-40 transition-colors"
                          >
                            <Video className="w-3 h-3" aria-hidden="true" />
                            VR Card
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isCompleted}
                            onClick={() => setAoVrCard(true)}
                            title="AO VR Card forfeited (click to restore)"
                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-slate-950/80 text-slate-500 border border-slate-700 hover:text-slate-300 disabled:opacity-40 line-through transition-colors"
                          >
                            VR Used
                          </button>
                        ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* MATCH CLOCK, ATOSHI BARAKU TIMER & TTS COMMANDS */}
              <div className="pt-4 border-t border-slate-800 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-6 flex-wrap">
                    <div>
                      <div className="text-[11px] font-semibold text-slate-400">Match Clock</div>
                      <div
                        className={`text-4xl font-extrabold font-mono-tabular tracking-wider ${
                          isInAtoshiBaraku
                            ? 'text-amber-400'
                            : remainingSeconds === 0
                              ? 'text-red-400'
                              : 'text-white'
                        }`}
                      >
                        {mins}:{secs}
                      </div>
                    </div>

                    {atoshiBarakuSeconds > 0 && (
                      <div
                        className={`px-3.5 py-2 rounded-lg border ${
                          isInAtoshiBaraku
                            ? 'bg-amber-950/50 border-amber-500/70'
                            : 'bg-slate-900/70 border-slate-800'
                        }`}
                      >
                        <div className="text-[11px] font-semibold text-slate-400">
                          {isInAtoshiBaraku ? 'Atoshi Baraku Active' : 'Atoshi Baraku Timer'}
                        </div>
                        <div
                          className={`text-lg font-extrabold font-mono-tabular ${
                            isInAtoshiBaraku ? 'text-amber-300' : 'text-slate-200'
                          }`}
                        >
                          {isInAtoshiBaraku
                            ? `00:${secs}`
                            : remainingSeconds === 0
                              ? '00:00'
                              : `In ${abMins}:${abSecs}`}
                        </div>
                      </div>
                    )}

                    <div className="flex items-center gap-2 flex-wrap">
                      {!timerRunning ? (
                        <button
                          type="button"
                          disabled={isCompleted || remainingSeconds === 0}
                          onClick={handleStartTimer}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Play className="w-3.5 h-3.5" aria-hidden="true" />
                          {hasStartedOnce ? 'Resume (Tsuzukete Hajime)' : 'Start (Shobu Hajime)'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handlePauseTimer()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-500 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                          Stop (Yame)
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() => {
                          clockExpiredRef.current = false;
                          setTimerRunning(false);
                          setHasStartedOnce(false);
                          setRemainingSeconds(activeRoundClock);
                          liveBoutStateRef.current.remainingSeconds = activeRoundClock;
                          atoshiTriggeredRef.current = activeRoundClock <= atoshiBarakuSeconds;
                          void onPersistBoutState(activeEntry.bout.id, {
                            remainingSeconds: activeRoundClock,
                          });
                        }}
                        className="px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                      >
                        Reset Clock
                      </button>

                      {/* MEDICAL BUTTON NEAR HAJIME CONTROLS */}
                      {(() => {
                        const activeMedSec =
                          activeMedicalSide === 'aka' ? akaMedicalSeconds : aoMedicalSeconds;
                        const medM = String(Math.floor(activeMedSec / 60)).padStart(2, '0');
                        const medS = String(activeMedSec % 60).padStart(2, '0');
                        return (
                          <button
                            type="button"
                            disabled={isCompleted}
                            onClick={() => setMedicalMenuOpen((prev) => !prev)}
                            title="WKF 3-Minute Medical Timeout"
                            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap disabled:opacity-40 ${
                              medicalExpiredAlert
                                ? 'bg-rose-950/80 border-rose-500 text-rose-200'
                                : activeMedicalSide
                                  ? 'bg-amber-950/70 border-amber-400 text-amber-200'
                                  : medicalMenuOpen
                                    ? 'bg-slate-700 border-amber-400/70 text-amber-200'
                                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-amber-300'
                            }`}
                          >
                            <HeartPulse className="w-3.5 h-3.5" aria-hidden="true" />
                            {activeMedicalSide
                              ? `Med · ${activeMedicalSide.toUpperCase()} ${medM}:${medS}`
                              : 'Medical'}
                          </button>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {!isCompleted && akaScore === aoScore && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleStartKumiteRound2()}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          {tieBreakRound < 2 ? 'Round 2 (Tie-Break)' : `Round ${tieBreakRound + 1}`}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setHanteiVotes(Array(5).fill(null));
                            setShowHanteiModal(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-200 bg-amber-950/70 hover:bg-amber-900/80 border border-amber-500/60 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <Award className="w-3.5 h-3.5" aria-hidden="true" />
                          Hantei Panel
                        </button>
                      </>
                    )}
                    {!isCompleted && (
                      <button
                        type="button"
                        onClick={() => void handleCompleteBout()}
                        title="Complete bout immediately using current score/tie-breaker (or open Hantei if tied) [C]"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold text-slate-950 bg-[#C6F36A] hover:bg-[#d5f88d] rounded-lg transition-colors whitespace-nowrap shadow-sm"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {akaScore > aoScore
                          ? 'Complete Bout (AKA Wins)'
                          : aoScore > akaScore
                            ? 'Complete Bout (AO Wins)'
                            : akaSenshu
                              ? 'Complete Bout (AKA · S)'
                              : aoSenshu
                                ? 'Complete Bout (AO · S)'
                                : 'Complete Bout'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isCompleted}
                      onClick={() => handleManualWinner('aka', 'Referee Decision')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-600 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Award className="w-3.5 h-3.5" aria-hidden="true" />
                      AKA Wins
                    </button>
                    <button
                      type="button"
                      disabled={isCompleted}
                      onClick={() => handleManualWinner('ao', 'Referee Decision')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-600 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Award className="w-3.5 h-3.5" aria-hidden="true" />
                      AO Wins
                    </button>
                  </div>
                </div>

                {/* COMPACT MEDICAL POPOVER ROW (ONLY SHOWN WHEN MEDICAL BUTTON IS TOGGLED OR EXPIRED) */}
                {(medicalMenuOpen || medicalExpiredAlert) && !isCompleted && (
                  <div className="rounded-lg bg-slate-950/90 border border-amber-500/40 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
                    {medicalExpiredAlert ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 w-full text-xs text-rose-100">
                        <span className="font-bold">
                          {medicalExpiredAlert.toUpperCase()} 3:00 medical clock expired — declare opponent winner by Kiken?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void handleManualWinner(
                                medicalExpiredAlert === 'aka' ? 'ao' : 'aka',
                                `Kiken (${medicalExpiredAlert.toUpperCase()} 3:00 Medical Limit)`,
                              )
                            }
                            className="px-2.5 py-1 rounded bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold"
                          >
                            {medicalExpiredAlert === 'aka' ? 'AO' : 'AKA'} Wins (Kiken)
                          </button>
                          <button
                            type="button"
                            onClick={handleClearMedicalTimer}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold"
                          >
                            Dismiss
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center gap-4">
                          {(['aka', 'ao'] as const).map((side) => {
                            const isRed = side === 'aka';
                            const sec = isRed ? akaMedicalSeconds : aoMedicalSeconds;
                            const mStr = String(Math.floor(sec / 60)).padStart(2, '0');
                            const sStr = String(sec % 60).padStart(2, '0');
                            const isThisRunning = activeMedicalSide === side && medicalTimerRunning;
                            return (
                              <div key={side} className="flex items-center gap-2 text-xs">
                                <span
                                  className={`font-extrabold ${
                                    isRed ? 'text-red-300' : 'text-blue-300'
                                  }`}
                                >
                                  {side.toUpperCase()} {mStr}:{sStr}
                                </span>
                                {isThisRunning ? (
                                  <button
                                    type="button"
                                    onClick={handlePauseMedicalTimer}
                                    className="px-2 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-extrabold"
                                  >
                                    Pause
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={sec === 0}
                                    onClick={() => handleStartMedicalTimer(side)}
                                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-[11px] font-bold disabled:opacity-40"
                                  >
                                    {sec < 180 ? 'Resume' : 'Start 3:00'}
                                  </button>
                                )}
                                {sec < 180 && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetMedicalClock(side)}
                                    className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[11px]"
                                  >
                                    Reset
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-2">
                          {activeMedicalSide && (
                            <button
                              type="button"
                              onClick={handleClearMedicalTimer}
                              className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                            >
                              Cleared · Resume
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setMedicalMenuOpen(false)}
                            aria-label="Close medical controls"
                            className="p-1 text-slate-400 hover:text-white rounded"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* QUICK TTS REFEREE COMMANDS */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/70">
                  <span className="text-[11px] font-medium text-slate-400 mr-1">
                    Voice Commands (JP):
                  </span>
                  {[
                    { label: 'Shobu Hajime', spoken: 'Shobu Hajime' },
                    { label: 'Tsuzukete Hajime', spoken: 'Tsuzukete Hajime' },
                    { label: 'Hajime', spoken: 'Hajime' },
                    { label: 'Yame', spoken: 'Yame' },
                    { label: 'Atoshi Baraku', spoken: 'Atoshi Baraku' },
                    { label: 'Sore Made', spoken: 'Sore Made' },
                    { label: 'Hantei', spoken: 'Hantei' },
                    { label: 'Kiken', spoken: 'Kiken' },
                    { label: 'Aka no Kachi', spoken: 'Aka no Kachi' },
                    { label: 'Ao no Kachi', spoken: 'Ao no Kachi' },
                  ].map((cmd) => (
                    <button
                      key={cmd.label}
                      type="button"
                      onClick={() => speakRefereeCommand(cmd.spoken, ttsEnabled)}
                      className="px-2.5 py-1 text-[11px] font-semibold text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded transition-colors whitespace-nowrap"
                    >
                      {cmd.label}
                    </button>
                  ))}
                </div>

                {/* KEYBOARD SHORTCUTS CHEAT STRIP */}
                <div className="pt-3 border-t border-slate-800/70 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-tabular">
                    <span className="text-red-300 font-semibold">
                      AKA: [1/2/3] +1/+2/+3 · [Q] -1 · [A/Z] ±Pen · [S] Senshu
                    </span>
                    <span className="text-slate-600">|</span>
                    <span className="text-slate-300">
                      [Space] Start/Pause · [R] Reset · [C] Complete · [H] Hantei
                      {appSettings.arenaWalkoutEnabled ? ' · [W] Walkout' : ''}
                      {appSettings.videoReplayEnabled ? ' · [V] Replay' : ''} · [T] Arena TV
                    </span>
                    <span className="text-slate-600">|</span>
                    <span className="text-blue-300 font-semibold">
                      AO: [8/9/0] +1/+2/+3 · [P] -1 · [K/M] ±Pen · [L] Senshu
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowShortcutsModal(true)}
                    className="font-mono-tabular text-amber-300 hover:text-amber-200 font-semibold whitespace-nowrap"
                  >
                    [?] All Shortcuts
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-[#111827] border border-slate-800 p-16 text-center">
              <ShieldAlert className="w-10 h-10 text-slate-600 mx-auto mb-3" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-200">No Kumite bout loaded</h2>
              <p className="text-sm text-slate-400 mt-1 max-w-md mx-auto">
                Choose a Kumite bout from the selector on the left to operate the ringside scoreboard, or click any Kata bout to launch the 5-judge Kata panel.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* HANTEI (5-INPUT JUDGES + SHUSHIN DECISION) MODAL */}
      {showHanteiModal &&
        activeEntry &&
        (() => {
          const officialRoles = ['Judge 1', 'Judge 2', 'Judge 3', 'Judge 4', 'Shushin'] as const;
          const akaHanteiCount = hanteiVotes.filter((v) => v === 'aka').length;
          const aoHanteiCount = hanteiVotes.filter((v) => v === 'ao').length;
          const castCount = hanteiVotes.filter((v) => v !== null).length;
          const hanteiWinner: BoutSide | null =
            akaHanteiCount >= 3 ? 'aka' : aoHanteiCount >= 3 ? 'ao' : null;
          const allFiveCast = castCount === 5;

          return (
            <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4">
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="hantei-modal-title"
                className="w-full max-w-lg rounded-xl bg-[#111827] border border-slate-700 p-6 shadow-2xl max-h-[92vh] overflow-y-auto scrollbar-thin"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 id="hantei-modal-title" className="text-lg font-bold text-white">
                      Hantei Panel · 4 Judges + Shushin
                    </h2>
                    <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                      Bout {activeEntry.bout.number} ({akaScore} - {aoScore}). Enter each panel official&apos;s flag/vote; majority (3+ of 5) automatically decides the winner.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowHanteiModal(false)}
                    aria-label="Close Hantei panel"
                    className="p-1 text-slate-400 hover:text-white rounded"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {appSettings.judgeKeypadsEnabled && (
                  <div className="mt-3 rounded-lg bg-violet-950/35 border border-violet-700/60 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="text-violet-200 font-semibold">
                      Tablet Votes Received:{' '}
                      <strong className="font-mono-tabular text-white">
                        {
                          judgeHanteiVotes.filter(
                            (v) =>
                              (!v.boutId || v.boutId === activeEntry.bout.id) &&
                              (!activeEntry.bracket.tatami ||
                                v.tatami === activeEntry.bracket.tatami),
                          ).length
                        }
                        /5
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const synced: Array<BoutSide | null> = [null, null, null, null, null];
                        for (const v of judgeHanteiVotes) {
                          if (
                            (!v.boutId || v.boutId === activeEntry.bout.id) &&
                            (!activeEntry.bracket.tatami ||
                              v.tatami === activeEntry.bracket.tatami)
                          ) {
                            synced[v.judgeSlot - 1] = v.side;
                          }
                        }
                        setHanteiVotes(synced);
                      }}
                      className="px-2.5 py-1 rounded bg-violet-600 hover:bg-violet-500 text-white font-bold text-[11px] transition-colors"
                    >
                      Import Tablet Votes
                    </button>
                  </div>
                )}

                {/* Live Tally Banner */}
                <div className="grid grid-cols-2 gap-3 mt-4">
                  <div
                    className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between ${
                      hanteiWinner === 'aka'
                        ? 'bg-red-950/80 border-red-400 ring-1 ring-red-400/60'
                        : 'bg-red-950/40 border-red-900/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-extrabold text-red-300">AKA (Red)</div>
                      <div className="text-xs font-bold text-white truncate">
                        {activeEntry.bout.aka?.name}
                      </div>
                    </div>
                    <span className="text-2xl font-extrabold font-mono-tabular text-white pl-2">
                      {akaHanteiCount}
                    </span>
                  </div>

                  <div
                    className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between ${
                      hanteiWinner === 'ao'
                        ? 'bg-blue-950/80 border-blue-400 ring-1 ring-blue-400/60'
                        : 'bg-blue-950/40 border-blue-900/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-extrabold text-blue-300">AO (Blue)</div>
                      <div className="text-xs font-bold text-white truncate">
                        {activeEntry.bout.ao?.name}
                      </div>
                    </div>
                    <span className="text-2xl font-extrabold font-mono-tabular text-white pl-2">
                      {aoHanteiCount}
                    </span>
                  </div>
                </div>

                {/* 5 Official Inputs (4 Judges + Shushin) */}
                <div className="mt-4 space-y-2">
                  {officialRoles.map((roleLabel, idx) => {
                    const vote = hanteiVotes[idx];
                    const isShushin = idx === 4;
                    return (
                      <div
                        key={roleLabel}
                        className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg border ${
                          isShushin
                            ? 'bg-amber-950/25 border-amber-500/50'
                            : 'bg-slate-900/80 border-slate-800'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-extrabold font-mono-tabular ${
                              isShushin ? 'text-amber-300' : 'text-slate-200'
                            }`}
                          >
                            {roleLabel}
                          </span>
                          {isShushin && (
                            <span className="text-[10px] font-semibold text-amber-200/80">
                              (Center Referee)
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-2 w-40">
                          <button
                            type="button"
                            onClick={() =>
                              setHanteiVotes((prev) => {
                                const next = [...prev];
                                next[idx] = next[idx] === 'aka' ? null : 'aka';
                                return next;
                              })
                            }
                            className={`py-1.5 rounded text-xs font-bold transition-all ${
                              vote === 'aka'
                                ? 'bg-red-600 text-white ring-2 ring-red-400'
                                : 'bg-red-950/40 text-red-300/85 hover:bg-red-900/50 border border-red-900/50'
                            }`}
                          >
                            AKA
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setHanteiVotes((prev) => {
                                const next = [...prev];
                                next[idx] = next[idx] === 'ao' ? null : 'ao';
                                return next;
                              })
                            }
                            className={`py-1.5 rounded text-xs font-bold transition-all ${
                              vote === 'ao'
                                ? 'bg-blue-600 text-white ring-2 ring-blue-400'
                                : 'bg-blue-950/40 text-blue-300/85 hover:bg-blue-900/50 border border-blue-900/50'
                            }`}
                          >
                            AO
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Decision Status & Actions */}
                <div className="mt-4 rounded-lg bg-slate-900 border border-slate-800 px-3.5 py-2.5 flex items-center justify-between text-xs">
                  <span className="text-slate-300">
                    Votes Cast: <strong className="font-mono-tabular text-white">{castCount}/5</strong>
                  </span>
                  {hanteiWinner ? (
                    <span
                      className={`font-extrabold ${
                        hanteiWinner === 'aka' ? 'text-red-300' : 'text-blue-300'
                      }`}
                    >
                      Winner: {hanteiWinner.toUpperCase()} ({akaHanteiCount} - {aoHanteiCount})
                    </span>
                  ) : (
                    <span className="text-slate-400">Select all 5 votes (or 3+ majority)</span>
                  )}
                </div>

                <div className="flex items-center gap-2 mt-4">
                  <button
                    type="button"
                    disabled={!hanteiWinner}
                    onClick={() => {
                      if (!hanteiWinner) return;
                      const reason =
                        tieBreakRound >= 2
                          ? `R${tieBreakRound} Hantei (${akaHanteiCount}-${aoHanteiCount})`
                          : `Hantei (${akaHanteiCount}-${aoHanteiCount})`;
                      void handleManualWinner(hanteiWinner, reason);
                    }}
                    className={`flex-1 px-4 py-2.5 rounded-lg text-sm font-extrabold text-white transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                      hanteiWinner === 'aka'
                        ? 'bg-red-600 hover:bg-red-500'
                        : hanteiWinner === 'ao'
                          ? 'bg-blue-600 hover:bg-blue-500'
                          : 'bg-emerald-600'
                    }`}
                  >
                    {hanteiWinner
                      ? `Confirm ${hanteiWinner.toUpperCase()} Wins (${akaHanteiCount}-${aoHanteiCount})`
                      : allFiveCast
                        ? 'Select Majority Winner'
                        : 'Select 3+ Majority Hantei Votes'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setHanteiVotes(Array(5).fill(null))}
                    className="px-3 py-2.5 rounded-lg text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 border border-slate-700"
                  >
                    Clear
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void handleStartKumiteRound2()}
                  className="w-full mt-3 px-4 py-2 text-xs font-semibold text-amber-300 bg-amber-950/40 hover:bg-amber-900/50 border border-amber-700/60 rounded-lg transition-colors"
                >
                  Run Round {tieBreakRound + 1} (Tie-Break) Instead
                </button>

                <button
                  type="button"
                  onClick={() => setShowHanteiModal(false)}
                  className="w-full mt-2 px-4 py-2 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors"
                >
                  Cancel and return to console
                </button>
              </div>
            </div>
          );
        })()}

      {/* KUMITE ARENA DISPLAY (TV MODE WITH KEYBOARD SHORTCUTS) */}
      {activeEntry && activeEntry.bracket.discipline === 'kumite' && (
        <ArenaDisplayModal
          open={kumiteArenaOpen}
          mode="kumite"
          bout={{ ...activeEntry.bout, tieBreakRound }}
          divisionName={activeEntry.bracket.divisionName}
          roundLabel={getBoutRoundLabel(activeEntry.bout, activeEntry.bracket.rounds.length)}
          suppressKeys={replayModalOpen || timelineModalOpen || showHanteiModal || suppressGlobalKeys}
          kumite={{
            akaScore,
            aoScore,
            akaPenalties,
            aoPenalties,
            akaSenshu,
            aoSenshu,
            akaVrCard,
            aoVrCard,
            showVrBadges: appSettings.videoReplayEnabled,
            activeReview: appSettings.videoReplayEnabled ? activeReview : null,
            remainingSeconds,
            timerRunning,
            atoshiBarakuSeconds,
            pointGap,
            tieBreakRound,
            walkoutEnabled: appSettings.arenaWalkoutEnabled,
            replayEnabled: appSettings.videoReplayEnabled,
            medicalTimer: activeMedicalSide
              ? {
                  side: activeMedicalSide,
                  remainingSeconds:
                    activeMedicalSide === 'aka' ? akaMedicalSeconds : aoMedicalSeconds,
                  running: medicalTimerRunning,
                }
              : null,
            onScoreChange: handleScoreChange,
            onPenaltyChange: (side, delta) => handlePenaltyChange(side, delta),
            onToggleSenshu: handleToggleSenshu,
            onStartTimer: handleStartTimer,
            onPauseTimer: handlePauseTimer,
            onTriggerWalkout: () => handleTriggerWalkout(true),
            onOpenReplay: () => handleOpenReplay(null),
            onOpenHantei: !isCompleted
              ? () => {
                  setHanteiVotes(Array(5).fill(null));
                  setShowHanteiModal(true);
                }
              : undefined,
            onCompleteBout: !isCompleted ? () => void handleCompleteBout() : undefined,
            onResetClock: () => {
              if (isCompleted) return;
              clockExpiredRef.current = false;
              setTimerRunning(false);
              setHasStartedOnce(false);
              setRemainingSeconds(activeRoundClock);
              liveBoutStateRef.current.remainingSeconds = activeRoundClock;
              atoshiTriggeredRef.current = activeRoundClock <= atoshiBarakuSeconds;
              void onPersistBoutState(activeEntry.bout.id, {
                remainingSeconds: activeRoundClock,
              });
            },
          }}
          walkout={appSettings.arenaWalkoutEnabled ? walkoutOverlay : null}
          onDismissWalkout={() => setWalkoutOverlay(null)}
          onClose={() => setKumiteArenaOpen(false)}
        />
      )}

      {/* INSTANT 15S MAT CAMERA VIDEO REPLAY & WKF VR CONSOLE */}
      {appSettings.videoReplayEnabled &&
        activeEntry &&
        activeEntry.bracket.discipline === 'kumite' && (
          <VideoReplayModal
            open={replayModalOpen}
            boutNumber={activeEntry.bout.number}
            divisionName={activeEntry.bracket.divisionName}
            akaName={activeEntry.bout.aka?.name ?? 'AKA'}
            aoName={activeEntry.bout.ao?.name ?? 'AO'}
            reviewSide={replayReviewSide}
            cameraActive={replayBuffer.cameraActive}
            cameraError={replayBuffer.cameraError}
            bufferFrameCount={replayBuffer.frameCount}
            frames={replaySnapshotFrames}
            markers={replayBuffer.markers}
            devices={replayBuffer.devices}
            selectedDeviceId={replayBuffer.selectedDeviceId}
            onSelectDevice={replayBuffer.setSelectedDeviceId}
            onStartCamera={replayBuffer.startCamera}
            onStopCamera={replayBuffer.stopCamera}
            onRefreshFrames={() => setReplaySnapshotFrames(replayBuffer.getFramesSnapshot())}
            onResolveVr={handleResolveVr}
            onClose={() => {
              setReplayModalOpen(false);
              setReplayReviewSide(null);
              setActiveReview((prev) => (prev?.status === 'reviewing' ? null : prev));
            }}
          />
        )}

      {/* KEYBOARD SHORTCUTS REFERENCE MODAL */}
      {showShortcutsModal && (
        <div
          className="fixed inset-0 z-[55] flex items-center justify-center bg-black/75 p-4"
          onClick={() => setShowShortcutsModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Kumite Scoreboard Keyboard Shortcuts"
            className="w-full max-w-2xl rounded-xl bg-[#111827] border border-slate-700 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div>
                <h3 className="text-base font-bold text-white">
                  Kumite Scoreboard &amp; Arena Keyboard Shortcuts
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Works directly on this scoreboard console and inside Arena Display (TV Mode).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowShortcutsModal(false)}
                aria-label="Close shortcuts dialog"
                className="p-1 text-slate-400 hover:text-white rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-5 mt-4 text-xs">
              <div className="space-y-2">
                <div className="font-bold text-red-300">AKA (Red · Left)</div>
                <div className="flex justify-between border-b border-slate-800/80 py-1">
                  <span className="text-slate-300">Yuko (+1) / Waza (+2) / Ippon (+3)</span>
                  <span className="font-mono-tabular text-white font-semibold">1 / 2 / 3</span>
                </div>
                <div className="flex justify-between border-b border-slate-800/80 py-1">
                  <span className="text-slate-300">Subtract 1 Point</span>
                  <span className="font-mono-tabular text-white font-semibold">Q</span>
                </div>
                <div className="flex justify-between border-b border-slate-800/80 py-1">
                  <span className="text-slate-300">Add / Undo Penalty</span>
                  <span className="font-mono-tabular text-white font-semibold">A / Z</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-slate-300">Toggle Senshu</span>
                  <span className="font-mono-tabular text-white font-semibold">S</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-bold text-blue-300">AO (Blue · Right)</div>
                <div className="flex justify-between border-b border-slate-800/80 py-1">
                  <span className="text-slate-300">Yuko (+1) / Waza (+2) / Ippon (+3)</span>
                  <span className="font-mono-tabular text-white font-semibold">8 / 9 / 0</span>
                </div>
                <div className="flex justify-between border-b border-slate-800/80 py-1">
                  <span className="text-slate-300">Subtract 1 Point</span>
                  <span className="font-mono-tabular text-white font-semibold">P</span>
                </div>
                <div className="flex justify-between border-b border-slate-800/80 py-1">
                  <span className="text-slate-300">Add / Undo Penalty</span>
                  <span className="font-mono-tabular text-white font-semibold">K / M</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-slate-300">Toggle Senshu</span>
                  <span className="font-mono-tabular text-white font-semibold">L</span>
                </div>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-slate-800 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2">
                <div className="font-mono-tabular text-white font-bold">Space</div>
                <div className="text-slate-400 mt-0.5">Start / Pause</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2">
                <div className="font-mono-tabular text-white font-bold">R</div>
                <div className="text-slate-400 mt-0.5">Reset Clock</div>
              </div>
              {appSettings.arenaWalkoutEnabled && (
                <div className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2">
                  <div className="font-mono-tabular text-white font-bold">W</div>
                  <div className="text-slate-400 mt-0.5">Fight Card Walkout</div>
                </div>
              )}
              {appSettings.videoReplayEnabled && (
                <div className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2">
                  <div className="font-mono-tabular text-white font-bold">V</div>
                  <div className="text-slate-400 mt-0.5">Instant Replay</div>
                </div>
              )}
              <div className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2">
                <div className="font-mono-tabular text-emerald-300 font-bold">C</div>
                <div className="text-slate-400 mt-0.5">Complete Bout</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2">
                <div className="font-mono-tabular text-amber-300 font-bold">H</div>
                <div className="text-slate-400 mt-0.5">Hantei Panel</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2">
                <div className="font-mono-tabular text-white font-bold">T</div>
                <div className="text-slate-400 mt-0.5">Arena Display</div>
              </div>
              <div className="bg-slate-900 border border-slate-800 rounded-lg px-3 py-2">
                <div className="font-mono-tabular text-white font-bold">? / Esc</div>
                <div className="text-slate-400 mt-0.5">Toggle / Close</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* KATA ARENA DISPLAY (TV MODE) */}
      <ArenaDisplayModal
        open={kataArenaTarget !== null}
        mode="kata"
        bout={kataArenaTarget?.bout ?? null}
        divisionName={kataArenaTarget?.divisionName ?? ''}
        roundLabel={kataArenaTarget?.roundLabel}
        kata={
          kataArenaTarget
            ? {
                akaJudgeScores:
                  kataArenaTarget.bout.kataScores?.aka.judgeScores ?? Array(5).fill(null),
                aoJudgeScores:
                  kataArenaTarget.bout.kataScores?.ao.judgeScores ?? Array(5).fill(null),
                akaTotal: kataArenaTarget.bout.kataScores?.aka.totalScore ?? 0,
                aoTotal: kataArenaTarget.bout.kataScores?.ao.totalScore ?? 0,
                tieBreakRound: kataArenaTarget.bout.tieBreakRound ?? 1,
              }
            : undefined
        }
        onClose={() => setKataArenaTarget(null)}
      />

      {/* BOUT TIMELINE & OFFICIAL REFEREE SIGN-OFF MODAL */}
      {activeEntry && activeEntry.bracket.discipline === 'kumite' && (
        <BoutTimelineSignOffModal
          open={timelineModalOpen}
          bout={activeEntry.bout}
          bracket={activeEntry.bracket}
          timeline={boutTimeline}
          signOff={officialSignOff}
          liveAkaScore={akaScore}
          liveAoScore={aoScore}
          liveAkaSenshu={akaSenshu}
          liveAoSenshu={aoSenshu}
          onSaveSignOff={async (nextSignOff) => {
            setOfficialSignOff(nextSignOff);
            await onPersistBoutState(activeEntry.bout.id, {
              timeline: boutTimelineRef.current,
              officialSignOff: nextSignOff,
            });
          }}
          onClose={() => setTimelineModalOpen(false)}
        />
      )}
    </div>
  );
}
