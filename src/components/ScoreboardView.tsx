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
  SlidersHorizontal,
  Tablet,
  Trophy,
  Tv,
  Undo2,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
  Zap,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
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
  TeamKumiteSeries,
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
  isTtsEchoWindowActive,
  playAtoshiBarakuBeep,
  playTimeUpBuzzer,
  playTone,
  playVoiceAckTone,
  playWalkoutStinger,
  playWkfConsensusYameBeep,
  speakRefereeCommand,
  warmUpAudioContext,
} from '../utils/audio';
import {
  fetchCoachState,
  resolveCoachRequest,
  subscribeCoachChannel,
} from '../utils/coachSync';
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import {
  clearFirestoreJudgeScoresForMat,
  computeTwoSecondConsensus,
  type FirestoreJudgeScoreDoc,
  isJudgeInputActive,
  JUDGE_INPUT_EXPIRY_MS,
  judgeDocsToHanteiVotes,
  judgeDocsToTaps,
  normalizeMatNumber,
  publishActiveMatClockTick,
  publishActiveMatSession,
  subscribeFirestoreJudgeScores,
} from '../utils/judgeSync';
import { recordJudgeAnalyticsEvent } from '../utils/judgeAnalytics';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';
import {
  type AppSettings,
  loadAppSettings,
  saveAppSettings,
  subscribeAppSettings,
  type VoiceEngineMode,
} from '../utils/appSettings';
import {
  isMediaDevicesSupported,
  type MicMonitorHandle,
  startMicMonitor,
} from '../utils/audioDevices';
import {
  startVoskVoiceClient,
  type VoskVoiceClientHandle,
} from '../utils/voskVoiceClient';
import {
  type LocalMicDspHandle,
  type LocalVoiceCommandId,
  startLocalMicDspMatcher,
} from '../utils/localVoiceTrainer';
import {
  isVoiceRecognitionSupported,
  type KarateVoiceCommand,
  startLowLatencyVoiceControl,
  type VoiceCommandExecutionMeta,
  type VoiceControlLocale,
  type VoiceEngineStatus,
  type VoiceListenerHandle,
} from '../utils/voiceCommands';
import { VoiceMicSetupPanel } from './VoiceMicSetupPanel';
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
  teamSeries?: TeamKumiteSeries | null;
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
  onOpenBroadcastOverlay?: (defaultTatami?: string | null) => void;
  onNotify?: (message: string, type: 'success' | 'error' | 'info') => void;
  suppressGlobalKeys?: boolean;
  assignedTatami?: string | null;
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
  onOpenBroadcastOverlay,
  onNotify,
  suppressGlobalKeys = false,
  assignedTatami = null,
}: ScoreboardViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'pending' | 'completed' | 'all'>('pending');
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [appSettings, setAppSettings] = useState<AppSettings>(() => loadAppSettings());

  const allPlayableOrDone = useMemo<IndexedBout[]>(() => {
    const targetMat = assignedTatami ? assignedTatami.trim().toLowerCase() : null;
    const list: IndexedBout[] = [];
    for (const br of brackets) {
      if (targetMat && (br.tatami ?? '').trim().toLowerCase() !== targetMat) {
        continue;
      }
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
  }, [brackets, assignedTatami]);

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
  const [utilityTab, setUtilityTab] = useState<'calls' | 'rules' | 'tts' | 'tools' | null>(null);
  const [showBoutSidebar, setShowBoutSidebar] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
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
  const [voiceLastMatched, setVoiceLastMatched] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micActiveLabel, setMicActiveLabel] = useState('');
  const [micFellBack, setMicFellBack] = useState(false);
  const [micSetupOpen, setMicSetupOpen] = useState(false);
  const [localVadSpeaking, setLocalVadSpeaking] = useState(false);
  const [trainingCommandId, setTrainingCommandId] = useState<LocalVoiceCommandId | null>(null);
  const [trainingNotice, setTrainingNotice] = useState<string | null>(null);
  const [lastVoiceEvent, setLastVoiceEvent] = useState<{
    label: string;
    latencyMs: number;
    source: 'interim' | 'final' | 'local';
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
  const [rawJudgeDocs, setRawJudgeDocs] = useState<FirestoreJudgeScoreDoc[]>([]);
  const [judgeClockMs, setJudgeClockMs] = useState<number>(() => Date.now());
  const [dismissedJudgeCallKeys, setDismissedJudgeCallKeys] = useState<Set<string>>(() => new Set());
  const [pendingConsensusProposals, setPendingConsensusProposals] = useState<
    Array<{
      key: string;
      boutId: string | null;
      side: BoutSide;
      points: 1 | 2 | 3;
      callLabel: string;
      judgeSlots: JudgeSlot[];
      breakdownText?: string;
      triggeredAt: number;
    }>
  >([]);
  const [judgeHanteiVotes, setJudgeHanteiVotes] = useState<JudgeHanteiVote[]>([]);
  const [judgeConsensusBanner, setJudgeConsensusBanner] = useState<string | null>(null);
  const [judgeWsConnected, setJudgeWsConnected] = useState(false);
  const [boutTimeline, setBoutTimeline] = useState<BoutTimelineEntry[]>([]);
  const [officialSignOff, setOfficialSignOff] = useState<BoutSignOff | null>(null);
  const [teamSeries, setTeamSeries] = useState<TeamKumiteSeries | null>(null);
  const [timelineModalOpen, setTimelineModalOpen] = useState(false);
  const [manualUpdatingBout, setManualUpdatingBout] = useState(false);
  const [manualUpdatedRecently, setManualUpdatedRecently] = useState(false);
  const boutTimelineRef = useRef<BoutTimelineEntry[]>([]);
  const manualUpdateTimerRef = useRef<number | null>(null);

  const seenCoachReqIdsRef = useRef<Set<string>>(new Set());
  const coachHydratedRef = useRef(false);
  const processedConsensusIdsRef = useRef<Set<string>>(new Set());
  const consumedJudgeInputKeysRef = useRef<Set<string>>(new Set());
  const lastConsensusClusterRef = useRef<Map<string, number>>(new Map());
  const judgeSessionFloorMsRef = useRef<number>(0);
  const pausedJudgeTapIdsRef = useRef<Set<string>>(new Set());
  const judgeHydratedRef = useRef(false);
  const judgeTapsHydratedRef = useRef(false);
  const prevSyncedBoutIdRef = useRef<string | null>(null);
  const lastCloudMatSyncRef = useRef<{
    signature: string;
    remainingSeconds: number;
    isRunning: boolean;
    at: number;
  } | null>(null);
  const timerRunningRef = useRef(timerRunning);
  timerRunningRef.current = timerRunning;
  const ttsEnabledRef = useRef(ttsEnabled);
  ttsEnabledRef.current = ttsEnabled;
  const twoSecondSyncRuleEnabledRef = useRef(appSettings.twoSecondSyncRuleEnabled);
  twoSecondSyncRuleEnabledRef.current = appSettings.twoSecondSyncRuleEnabled;
  const handleScoreChangeRef = useRef<
    (
      side: BoutSide,
      delta: number,
      meta?: { sourceLabel?: string; judgeSlots?: JudgeSlot[] },
    ) => Promise<void>
  >(async () => {});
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
  const voskVoiceRef = useRef<VoskVoiceClientHandle | null>(null);
  const liveAudioNodesRef = useRef<{ ctx: AudioContext; analyser: AnalyserNode } | null>(null);
  const micMonitorRef = useRef<MicMonitorHandle | null>(null);
  const localDspRef = useRef<LocalMicDspHandle | null>(null);
  const lastVoiceDispatchRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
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
    if (!appSettings.videoReplayEnabled) {
      stopReplayCamera();
      setReplayModalOpen(false);
      setReplayReviewSide(null);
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
      setTeamSeries(bout.teamSeries ?? null);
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
      matNumber: normalizeMatNumber(activeEntry.bracket.tatami),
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

  // Sync active Kumite bout to instant local OBS bus (every update) and Firestore activeMatSessions (only on meaningful changes to protect daily quota)
  useEffect(() => {
    if (!activeEntry || activeEntry.bracket.discipline !== 'kumite') return;
    const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
    const tournamentId = getActiveCloudTournamentId();

    const matNum = normalizeMatNumber(activeEntry.bracket.tatami);
    const nextBoutId = activeEntry.bout.id;
    const prevBoutId = prevSyncedBoutIdRef.current;

    if (prevBoutId && prevBoutId !== nextBoutId) {
      judgeSessionFloorMsRef.current = Date.now();
      setDismissedJudgeCallKeys(new Set());
      setPendingConsensusProposals([]);
      setRawJudgeDocs([]);
      setJudgeTaps([]);
      setJudgeHanteiVotes([]);
      setJudgeConsensusBanner(null);
      pausedJudgeTapIdsRef.current.clear();
      processedConsensusIdsRef.current.clear();
      consumedJudgeInputKeysRef.current.clear();
      lastConsensusClusterRef.current.clear();
      if (ownerUid && tournamentId) {
        void clearFirestoreJudgeScoresForMat(ownerUid, tournamentId, matNum);
      }
    }
    prevSyncedBoutIdRef.current = nextBoutId;

    const akaName = activeEntry.bout.aka?.name ?? 'TBD';
    const aoName = activeEntry.bout.ao?.name ?? 'TBD';
    const roundLabel = getBoutRoundLabel(activeEntry.bout, activeEntry.bracket.rounds.length);
    const winnerSide: BoutSide | null = activeEntry.bout.winner
      ? activeEntry.bout.winner.id && activeEntry.bout.aka?.id && activeEntry.bout.winner.id === activeEntry.bout.aka.id
        ? 'aka'
        : activeEntry.bout.winner.id && activeEntry.bout.ao?.id && activeEntry.bout.winner.id === activeEntry.bout.ao.id
          ? 'ao'
          : null
      : null;
    const signature = JSON.stringify({
      matNum,
      nextBoutId,
      divisionId: activeEntry.bracket.id,
      akaName,
      aoName,
      akaDojo: activeEntry.bout.aka?.dojo ?? '',
      aoDojo: activeEntry.bout.ao?.dojo ?? '',
      akaRecord,
      aoRecord,
      roundLabel,
      akaScore,
      aoScore,
      akaPenalties,
      aoPenalties,
      akaSenshu,
      aoSenshu,
      durationSeconds,
      atoshiBarakuSeconds,
      pointGap,
      timerRunning,
      winnerSide,
      winnerName: activeEntry.bout.winner?.name ?? '',
      winReason: activeEntry.bout.winReason ?? '',
      tieBreakRound,
      walkout: walkoutOverlay,
      videoReview: activeReview,
      twoSecondSyncRuleEnabled: appSettings.twoSecondSyncRuleEnabled,
    });

    const now = Date.now();
    const prevCloud = lastCloudMatSyncRef.current;
    let shouldWriteCloud = Boolean(ownerUid && tournamentId);
    if (shouldWriteCloud && prevCloud && prevCloud.signature === signature) {
      if (timerRunning && prevCloud.isRunning) {
        const expectedSec = prevCloud.remainingSeconds - Math.floor((now - prevCloud.at) / 1000);
        // Skip cloud writes for ordinary 1-second ticks; refresh every 10s as a heartbeat.
        if (Math.abs(remainingSeconds - expectedSec) <= 2 && now - prevCloud.at < 10_000) {
          shouldWriteCloud = false;
        }
      } else if (prevCloud.remainingSeconds === remainingSeconds) {
        shouldWriteCloud = false;
      }
    }

    if (shouldWriteCloud) {
      lastCloudMatSyncRef.current = {
        signature,
        remainingSeconds,
        isRunning: timerRunning,
        at: now,
      };
    }

    void publishActiveMatSession(
      ownerUid,
      tournamentId,
      matNum,
      {
        discipline: 'kumite',
        mode: 'kumite',
        divisionId: activeEntry.bracket.id,
        divisionName: activeEntry.bracket.divisionName,
        boutId: nextBoutId,
        competitorId: null,
        competitorName: `${akaName} vs ${aoName}`,
        dojo: '',
        akaName,
        aoName,
        akaDojo: activeEntry.bout.aka?.dojo ?? '',
        aoDojo: activeEntry.bout.ao?.dojo ?? '',
        akaRecord,
        aoRecord,
        roundLabel,
        akaScore,
        aoScore,
        akaPenalties,
        aoPenalties,
        akaSenshu,
        aoSenshu,
        remainingSeconds,
        durationSeconds,
        clockEndsAt: timerRunning && remainingSeconds > 0 ? now + remainingSeconds * 1000 : null,
        atoshiBarakuSeconds,
        pointGap,
        isRunning: timerRunning,
        winnerSide,
        winnerName: activeEntry.bout.winner?.name ?? '',
        winReason: activeEntry.bout.winReason ?? '',
        round: tieBreakRound,
        status: activeEntry.bout.winner ? 'locked' : 'scoring',
        taleOfTheTape: null,
        walkout: walkoutOverlay
          ? {
              ...walkoutOverlay,
              tatami: walkoutOverlay.tatami ?? undefined,
            }
          : null,
        videoReview: activeReview,
        twoSecondSyncRuleEnabled: appSettings.twoSecondSyncRuleEnabled,
      },
      { localOnly: !shouldWriteCloud },
    );
  }, [
    activeEntry?.bout.id,
    activeEntry?.bout.round,
    activeEntry?.bout.aka?.id,
    activeEntry?.bout.aka?.name,
    activeEntry?.bout.aka?.dojo,
    activeEntry?.bout.ao?.id,
    activeEntry?.bout.ao?.name,
    activeEntry?.bout.ao?.dojo,
    activeEntry?.bout.winner,
    activeEntry?.bout.winReason,
    activeEntry?.bracket.id,
    activeEntry?.bracket.discipline,
    activeEntry?.bracket.divisionName,
    activeEntry?.bracket.tatami,
    activeEntry?.bracket.rounds.length,
    brackets,
    akaRecord,
    aoRecord,
    walkoutOverlay,
    activeReview,
    akaScore,
    aoScore,
    akaPenalties,
    aoPenalties,
    akaSenshu,
    aoSenshu,
    remainingSeconds,
    durationSeconds,
    atoshiBarakuSeconds,
    pointGap,
    timerRunning,
    tieBreakRound,
    appSettings.twoSecondSyncRuleEnabled,
  ]);

  // Fast 2-second expiry clock so unmatched Kumite judge inputs automatically disappear
  useEffect(() => {
    const hasActiveKumite = rawJudgeDocs.some(
      (d) =>
        d.discipline === 'kumite' &&
        d.mode === 'kumite' &&
        isJudgeInputActive(d.submittedAt, Date.now(), JUDGE_INPUT_EXPIRY_MS),
    );
    if (!hasActiveKumite) return;
    const interval = window.setInterval(() => {
      setJudgeClockMs(Date.now());
    }, 150);
    return () => window.clearInterval(interval);
  }, [rawJudgeDocs]);

  // Real-Time 5-Tablet Corner Judge Keypads (Strict 2-second expiry & WKF 2-judge auto-score when enabled)
  useEffect(() => {
    let cancelled = false;
    const activeBoutIdVal = activeEntry?.bout.id ?? null;
    const activeMatNum = normalizeMatNumber(activeEntry?.bracket.tatami);
    const isCompletedBout = Boolean(activeEntry?.bout.winner);

    const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
    const tournamentId = getActiveCloudTournamentId();
    if (!ownerUid || !tournamentId) {
      setJudgeWsConnected(false);
      setRawJudgeDocs([]);
      setJudgeTaps([]);
      setJudgeHanteiVotes([]);
      return;
    }

    const showJudgeBanner = (msg: string) => {
      setJudgeConsensusBanner(msg);
      if (judgeConsensusBannerTimerRef.current !== null) {
        window.clearTimeout(judgeConsensusBannerTimerRef.current);
      }
      judgeConsensusBannerTimerRef.current = window.setTimeout(() => {
        setJudgeConsensusBanner(null);
      }, 5200);
    };

    const unsub = subscribeFirestoreJudgeScores(
      ownerUid,
      tournamentId,
      (docs) => {
        if (cancelled) return;
        const now = Date.now();
        setJudgeWsConnected(true);
        setJudgeClockMs(now);

        const matDocs = docs.filter((d) => normalizeMatNumber(d.matNumber) === activeMatNum);

        // On initial snapshot hydration, ignore any pre-existing docs so refreshing never causes phantom beeps
        if (!judgeHydratedRef.current) {
          judgeHydratedRef.current = true;
          matDocs.forEach((d) => consumedJudgeInputKeysRef.current.add(`${d.docId}_${d.submittedAt}`));
          setRawJudgeDocs([]);
          setJudgeTaps([]);
          setJudgeHanteiVotes(judgeDocsToHanteiVotes(matDocs));
          return;
        }

        // Strict 2-second expiry filter: expired or pre-resume inputs are immediately ignored and never contribute to consensus
        const activeMatDocs = matDocs.filter((d) => {
          const inputKey = `${d.docId}_${d.submittedAt}`;
          if (consumedJudgeInputKeysRef.current.has(inputKey)) return false;
          if (d.discipline === 'kumite' && d.mode === 'kumite') {
            if (d.submittedAt < judgeSessionFloorMsRef.current) return false;
            return isJudgeInputActive(d.submittedAt, now, JUDGE_INPUT_EXPIRY_MS);
          }
          return true;
        });

        const hanteiVotes = judgeDocsToHanteiVotes(matDocs);
        setJudgeHanteiVotes(hanteiVotes);

        const activeTaps = judgeDocsToTaps(activeMatDocs).filter(
          (t) =>
            !activeBoutIdVal ||
            !t.boutId ||
            t.boutId.startsWith('mat_') ||
            t.boutId === activeBoutIdVal,
        );

        // Normalize boutId for matching active mat-level and bout-level taps together
        const normalizedTaps = activeTaps.map((t) => ({
          ...t,
          boutId: activeBoutIdVal ?? t.boutId,
        }));

        const consensuses = computeTwoSecondConsensus(
          normalizedTaps,
          JUDGE_INPUT_EXPIRY_MS,
          now,
        );

        let triggeredConsensus = false;

        if (activeBoutIdVal && !isCompletedBout) {
          for (const c of consensuses) {
            if (processedConsensusIdsRef.current.has(c.id)) continue;

            const clusterKey = `${activeBoutIdVal}|${c.side}`;
            const lastAt = lastConsensusClusterRef.current.get(clusterKey) ?? 0;

            const matchedTaps = normalizedTaps.filter(
              (t) =>
                t.side === c.side &&
                isJudgeInputActive(t.createdAt, now, JUDGE_INPUT_EXPIRY_MS) &&
                Math.abs(t.createdAt - c.triggeredAt) <= JUDGE_INPUT_EXPIRY_MS,
            );
            // Keep the most recent tap per distinct judge slot (prefer higher points on timestamp tie)
            const latestBySlot = new Map<JudgeSlot, JudgePointTap>();
            for (const tap of matchedTaps) {
              const prev = latestBySlot.get(tap.judgeSlot);
              if (
                !prev ||
                tap.createdAt > prev.createdAt ||
                (tap.createdAt === prev.createdAt && tap.points > prev.points)
              ) {
                latestBySlot.set(tap.judgeSlot, tap);
              }
            }
            const dedupedTaps = Array.from(latestBySlot.values()).sort(
              (a, b) => a.judgeSlot - b.judgeSlot,
            );
            const distinctSlots = dedupedTaps.map((t) => t.judgeSlot);

            if (distinctSlots.length < 2) continue;

            const highestPoints = Math.max(
              c.points,
              ...dedupedTaps.map((t) => t.points),
            ) as 1 | 2 | 3;
            const breakdownText = dedupedTaps
              .map((t) => `J${t.judgeSlot}: +${t.points}`)
              .join(', ');
            const ptName =
              highestPoints === 3 ? 'Ippon' : highestPoints === 2 ? 'Waza-ari' : 'Yuko';
            const callLabel = `+${highestPoints} ${ptName}`;

            // If still inside cooldown for this side, silently upgrade an open proposal if higher points/more judges arrive
            if (now - lastAt < JUDGE_INPUT_EXPIRY_MS) {
              processedConsensusIdsRef.current.add(c.id);
              setPendingConsensusProposals((prev) =>
                prev.map((p) => {
                  if (p.boutId !== activeBoutIdVal || p.side !== c.side) return p;
                  if (
                    highestPoints > p.points ||
                    distinctSlots.length > p.judgeSlots.length ||
                    breakdownText !== p.breakdownText
                  ) {
                    return {
                      ...p,
                      points: Math.max(p.points, highestPoints) as 1 | 2 | 3,
                      callLabel:
                        highestPoints >= p.points ? callLabel : p.callLabel,
                      judgeSlots: distinctSlots,
                      breakdownText,
                    };
                  }
                  return p;
                }),
              );
              continue;
            }

            // Mark consensus cluster processed immediately to prevent duplicate triggers/buzzers
            // while keeping individual judge flag taps visible in the live 5-judge signal strip
            processedConsensusIdsRef.current.add(c.id);
            lastConsensusClusterRef.current.set(clusterKey, now);

            // 1. Immediately pause/stop the match timer (isRunning = false until manually resumed)
            const wasRunning = timerRunningRef.current;
            if (wasRunning) {
              timerRunningRef.current = false;
              setTimerRunning(false);
              clockExpiredRef.current = false;
              void handlePauseTimerRef.current(true);
            }

            // 2. Play crisp 880Hz–1000Hz double-tone electronic WKF Yame buzzer (no external MP3)
            playWkfConsensusYameBeep();

            // 3. Highlight consensus call banner with one-click Confirm (+1/+2/+3) and Dismiss (NEVER auto-adds points)
            const proposalKey = `consensus_${c.id}_${now}`;
            setPendingConsensusProposals((prev) => {
              const existingIdx = prev.findIndex(
                (p) => p.boutId === activeBoutIdVal && p.side === c.side,
              );
              if (existingIdx !== -1) {
                const existing = prev[existingIdx];
                const nextPoints = Math.max(existing.points, highestPoints) as 1 | 2 | 3;
                const nextPtName =
                  nextPoints === 3 ? 'Ippon' : nextPoints === 2 ? 'Waza-ari' : 'Yuko';
                const next = [...prev];
                next[existingIdx] = {
                  ...existing,
                  points: nextPoints,
                  callLabel: `+${nextPoints} ${nextPtName}`,
                  judgeSlots: distinctSlots,
                  breakdownText,
                  triggeredAt: now,
                };
                return next;
              }
              return [
                {
                  key: proposalKey,
                  boutId: activeBoutIdVal,
                  side: c.side,
                  points: highestPoints,
                  callLabel,
                  judgeSlots: distinctSlots,
                  breakdownText,
                  triggeredAt: now,
                },
                ...prev,
              ];
            });

            showJudgeBanner(
              `WKF Yame Consensus: ${c.side.toUpperCase()} ${callLabel} (${breakdownText})${wasRunning ? ' · Clock Paused' : ''} — Confirm or Dismiss`,
            );

            // 3b. Record Judge Calibration & Consistency telemetry (reaction lag + consensus spread)
            const earliestTapTs = Math.min(...dedupedTaps.map((t) => t.createdAt));
            const latestTapTs = Math.max(...dedupedTaps.map((t) => t.createdAt));
            const reactionLagMsByJudge: Partial<Record<JudgeSlot, number>> = {};
            for (const t of dedupedTaps) {
              const lag = Math.max(0, t.createdAt - earliestTapTs);
              const existingLag = reactionLagMsByJudge[t.judgeSlot];
              if (existingLag === undefined || lag < existingLag) {
                reactionLagMsByJudge[t.judgeSlot] = lag;
              }
            }
            void recordJudgeAnalyticsEvent(
              {
                kind: 'kumite_consensus',
                matNumber: activeMatNum,
                divisionName: activeEntry?.bracket.divisionName ?? '',
                boutId: activeBoutIdVal,
                competitorLabel: `${activeEntry?.bout.aka?.name ?? 'AKA'} vs ${activeEntry?.bout.ao?.name ?? 'AO'}`,
                side: c.side,
                points: highestPoints,
                outcome: 'consensus',
                judgeSlots: distinctSlots,
                reactionLagMsByJudge,
                consensusSpreadMs: Math.max(0, latestTapTs - earliestTapTs),
              },
              { ownerUid, tournamentId },
            );

            triggeredConsensus = true;
            break;
          }
        }

        // Keep individual judge flag taps visible in the live signal strip even when consensus fires
        void triggeredConsensus;
        setRawJudgeDocs(activeMatDocs);
        setJudgeTaps(activeTaps);
      },
      () => {
        if (!cancelled) setJudgeWsConnected(false);
      },
    );

    return () => {
      cancelled = true;
      unsub();
      if (judgeConsensusBannerTimerRef.current !== null) {
        window.clearTimeout(judgeConsensusBannerTimerRef.current);
        judgeConsensusBannerTimerRef.current = null;
      }
    };
  }, [
    activeEntry?.bout.id,
    activeEntry?.bout.winner,
    activeEntry?.bracket.tatami,
  ]);

  const pendingJudgeCalls = useMemo(() => {
    const activeBoutId = activeEntry?.bout.id ?? null;
    const eligible = rawJudgeDocs
      .filter((d) => {
        if (d.discipline !== 'kumite' || d.mode !== 'kumite') return false;
        if (d.side !== 'aka' && d.side !== 'ao') return false;
        // Strict 2-second expiry: expired inputs are automatically removed from scoreboard
        if (!isJudgeInputActive(d.submittedAt, judgeClockMs, JUDGE_INPUT_EXPIRY_MS)) return false;
        const isPenalty = d.callType === 'penalty' || (d.call ?? '').toLowerCase() === 'chui';
        const isPoints = d.callType === 'points' && (d.points === 1 || d.points === 2 || d.points === 3);
        const isLegacyPoints = !d.callType && (d.points === 1 || d.points === 2 || d.points === 3);
        if (!isPenalty && !isPoints && !isLegacyPoints) return false;
        if (
          activeBoutId &&
          d.boutOrDivisionId &&
          !d.boutOrDivisionId.startsWith('mat_') &&
          d.boutOrDivisionId !== activeBoutId
        ) {
          return false;
        }
        const key = `${d.docId}_${d.submittedAt}`;
        return !dismissedJudgeCallKeys.has(key) && !consumedJudgeInputKeysRef.current.has(key);
      })
      .map((d) => {
        const isPenalty = d.callType === 'penalty' || (d.call ?? '').toLowerCase() === 'chui';
        const side = d.side as BoutSide;
        const points = !isPenalty && (d.points === 1 || d.points === 2 || d.points === 3) ? d.points : null;
        const callLabel = isPenalty
          ? 'Chui'
          : points === 3
            ? '+3 Ippon'
            : points === 2
              ? '+2 Waza-ari'
              : '+1 Yuko';
        const key = `${d.docId}_${d.submittedAt}`;
        return {
          key,
          docId: d.docId,
          judgeId: d.judgeId,
          side,
          isPenalty,
          points,
          callLabel,
          submittedAt: d.submittedAt,
          consensusSlots: [d.judgeId] as JudgeSlot[],
        };
      });

    for (const item of eligible) {
      const agreeing = eligible.filter(
        (other) =>
          other.side === item.side &&
          other.isPenalty === item.isPenalty &&
          Math.abs(other.submittedAt - item.submittedAt) <= JUDGE_INPUT_EXPIRY_MS,
      );
      item.consensusSlots = Array.from(new Set<JudgeSlot>(agreeing.map((a) => a.judgeId))).sort(
        (a, b) => a - b,
      );
    }

    return eligible.sort((a, b) => b.submittedAt - a.submittedAt);
  }, [rawJudgeDocs, dismissedJudgeCallKeys, activeEntry?.bout.id, judgeClockMs]);

  function dismissJudgeCall(callKey: string) {
    const target = pendingJudgeCalls.find((c) => c.key === callKey);
    if (target && activeEntry) {
      void recordJudgeAnalyticsEvent(
        {
          kind: 'kumite_call',
          matNumber: normalizeMatNumber(activeEntry.bracket.tatami),
          divisionName: activeEntry.bracket.divisionName,
          boutId: activeEntry.bout.id,
          competitorLabel: `${activeEntry.bout.aka?.name ?? 'AKA'} vs ${activeEntry.bout.ao?.name ?? 'AO'}`,
          side: target.side,
          points: target.points,
          isPenalty: target.isPenalty,
          outcome: 'rejected',
          judgeSlots: [target.judgeId],
        },
        { ownerUid: resolveWorkspaceUid(auth.currentUser?.uid) || undefined, tournamentId: getActiveCloudTournamentId() },
      );
    }
    consumedJudgeInputKeysRef.current.add(callKey);
    setDismissedJudgeCallKeys((prev) => {
      const next = new Set(prev);
      next.add(callKey);
      return next;
    });
  }

  function clearPendingMatSignalsOnResolve() {
    const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
    const mat = activeEntry?.bracket.tatami;
    if (ownerUid && mat) {
      rawJudgeDocs.forEach((d) => consumedJudgeInputKeysRef.current.add(`${d.docId}_${d.submittedAt}`));
      void clearFirestoreJudgeScoresForMat(
        ownerUid,
        getActiveCloudTournamentId(),
        mat,
        rawJudgeDocs,
      );
    }
    setJudgeConsensusBanner(null);
  }

  function dismissConsensusProposal(proposalKey: string) {
    setPendingConsensusProposals((prev) => prev.filter((p) => p.key !== proposalKey));
    clearPendingMatSignalsOnResolve();
  }

  async function confirmConsensusProposal(proposal: {
    key: string;
    side: BoutSide;
    points: 1 | 2 | 3;
    judgeSlots?: JudgeSlot[];
  }) {
    if (!activeEntry || activeEntry.bout.winner || resolvingRef.current) return;
    if (timerRunningRef.current) return;
    setPendingConsensusProposals((prev) => prev.filter((p) => p.key !== proposal.key));
    clearPendingMatSignalsOnResolve();
    const label =
      proposal.judgeSlots && proposal.judgeSlots.length > 0
        ? `WKF Consensus Confirmed (J${proposal.judgeSlots.join(' + J')})`
        : 'WKF Consensus Confirmed';
    await handleScoreChange(proposal.side, proposal.points, {
      sourceLabel: label,
      judgeSlots: proposal.judgeSlots,
    });
  }

  async function confirmApplyJudgeCall(call: {
    key: string;
    side: BoutSide;
    isPenalty: boolean;
    points: 1 | 2 | 3 | null;
  }) {
    if (!activeEntry || activeEntry.bout.winner || resolvingRef.current) return;
    if (!call.isPenalty && timerRunningRef.current) return;
    const matched = pendingJudgeCalls.find((c) => c.key === call.key);
    if (matched) {
      void recordJudgeAnalyticsEvent(
        {
          kind: 'kumite_call',
          matNumber: normalizeMatNumber(activeEntry.bracket.tatami),
          divisionName: activeEntry.bracket.divisionName,
          boutId: activeEntry.bout.id,
          competitorLabel: `${activeEntry.bout.aka?.name ?? 'AKA'} vs ${activeEntry.bout.ao?.name ?? 'AO'}`,
          side: call.side,
          points: call.points,
          isPenalty: call.isPenalty,
          outcome: 'confirmed',
          judgeSlots: [matched.judgeId],
        },
        { ownerUid: resolveWorkspaceUid(auth.currentUser?.uid) || undefined, tournamentId: getActiveCloudTournamentId() },
      );
    }
    consumedJudgeInputKeysRef.current.add(call.key);
    setDismissedJudgeCallKeys((prev) => {
      const next = new Set(prev);
      next.add(call.key);
      return next;
    });
    if (call.isPenalty) {
      await handlePenaltyChange(call.side, 1, false);
    } else if (call.points) {
      await handleScoreChange(call.side, call.points);
    }
  }

  // Countdown timer tick (pure updater; stop & expiry handled in separate effect)
  useEffect(() => {
    if (!timerRunning || !activeEntry || activeEntry.bout.winner) return;
    const interval = window.setInterval(() => {
      setRemainingSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => window.clearInterval(interval);
  }, [timerRunning, activeEntry]);

  // Publish live 1-second timer ticks to local OBS bus & Firestore while running
  useEffect(() => {
    if (!timerRunning || !activeEntry || activeEntry.bracket.discipline !== 'kumite' || activeEntry.bout.winner) {
      return;
    }
    const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
    const tournamentId = getActiveCloudTournamentId();
    const matNum = normalizeMatNumber(activeEntry.bracket.tatami);
    void publishActiveMatClockTick(ownerUid, tournamentId, matNum, remainingSeconds, true);
  }, [timerRunning, remainingSeconds, activeEntry?.bout.id, activeEntry?.bracket.discipline, activeEntry?.bracket.tatami, activeEntry?.bout.winner]);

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

  async function handleScoreChange(
    side: BoutSide,
    delta: number,
    meta?: { sourceLabel?: string; judgeSlots?: JudgeSlot[] },
  ) {
    if (!activeEntry || activeEntry.bout.winner || resolvingRef.current) return;
    // Manual scoreboard scoring is only allowed when the timer is stopped
    if (timerRunningRef.current) return;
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
        detail: meta?.sourceLabel
          ? `${meta.sourceLabel} · Score ${nextAka} - ${nextAo}`
          : `Score ${nextAka} - ${nextAo}`,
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

    // Clear stale judge inputs and closed consensus state whenever the timer resumes
    judgeSessionFloorMsRef.current = Date.now();
    setDismissedJudgeCallKeys(new Set());
    setPendingConsensusProposals([]);
    setRawJudgeDocs([]);
    setJudgeTaps([]);
    setJudgeConsensusBanner(null);
    pausedJudgeTapIdsRef.current.clear();
    processedConsensusIdsRef.current.clear();
    consumedJudgeInputKeysRef.current.clear();
    lastConsensusClusterRef.current.clear();
    const wsUid = resolveWorkspaceUid(auth.currentUser?.uid);
    if (wsUid) {
      void clearFirestoreJudgeScoresForMat(
        wsUid,
        getActiveCloudTournamentId(),
        activeEntry.bracket.tatami,
        rawJudgeDocs,
      );
    }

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
    timerRunningRef.current = true;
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
    setTeamSeries(null);
    judgeSessionFloorMsRef.current = Date.now();
    setDismissedJudgeCallKeys(new Set());
    setPendingConsensusProposals([]);
    setRawJudgeDocs([]);
    setJudgeTaps([]);
    setJudgeHanteiVotes([]);
    setJudgeConsensusBanner(null);
    pausedJudgeTapIdsRef.current.clear();
    processedConsensusIdsRef.current.clear();
    consumedJudgeInputKeysRef.current.clear();
    lastConsensusClusterRef.current.clear();
    const wsUid = resolveWorkspaceUid(auth.currentUser?.uid);
    if (wsUid) {
      void clearFirestoreJudgeScoresForMat(
        wsUid,
        getActiveCloudTournamentId(),
        activeEntry.bracket.tatami,
        rawJudgeDocs,
      );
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
    if (!activeEntry) return;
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

  function handleStartBroadcastVr(side: BoutSide) {
    if (!activeEntry) return;
    if (reviewTimerRef.current !== null) {
      window.clearTimeout(reviewTimerRef.current);
      reviewTimerRef.current = null;
    }
    if (timerRunning) {
      void handlePauseTimer();
    }
    setActiveReview({
      side,
      status: 'reviewing',
      requestedAt: Date.now(),
    });
    if (appSettings.videoReplayEnabled) {
      replayBuffer.addMarker(`VR Challenge (${side.toUpperCase()})`, side, currentClockLabel);
      setReplaySnapshotFrames(replayBuffer.getFramesSnapshot());
      setReplayReviewSide(side);
      setReplayModalOpen(true);
    }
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

    // Shared cross-engine dedupe (Speech + Local Hybrid never double-fire the same command)
    const dispatchKey = `${cmd.type}:${'side' in cmd ? cmd.side : ''}:${'delta' in cmd ? cmd.delta : ''}`;
    const nowDispatch = Date.now();
    if (
      dispatchKey === lastVoiceDispatchRef.current.key &&
      nowDispatch - lastVoiceDispatchRef.current.at < 650
    ) {
      return;
    }
    lastVoiceDispatchRef.current = { key: dispatchKey, at: nowDispatch };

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
      if (!timerRunningRef.current && !activeEntry.bout.winner && remainingSeconds > 0) {
        playVoiceAckTone('clock');
        const wasStarted = hasStartedOnce;
        clockExpiredRef.current = false;
        if (!wasStarted) {
          setHasStartedOnce(true);
        }
        timerRunningRef.current = true;
        setTimerRunning(true);
        pushVoiceUndo(() => {
          timerRunningRef.current = false;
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
      if (timerRunningRef.current) {
        playVoiceAckTone('clock');
        timerRunningRef.current = false;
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
          timerRunningRef.current = true;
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
        timerRunningRef.current = false;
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
      // In WKF flow, calling a Japanese score command implies Yame — stop the clock so the score is never dropped
      if (timerRunningRef.current) {
        timerRunningRef.current = false;
        setTimerRunning(false);
      }
      playVoiceAckTone(cmd.side);
      const side = cmd.side;
      const delta = cmd.delta;
      void handleScoreChange(side, delta, { sourceLabel: `Voice (${cmd.matchedText})` });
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

  const needSpeechMonitor = (appSettings.voiceEngineMode ?? 'offline') === 'speech' && micSetupOpen;

  useEffect(() => {
    if (!appSettings.voiceCommandsEnabled || !voiceControlOn) {
      voiceListenerRef.current?.stop();
      voiceListenerRef.current = null;
      voskVoiceRef.current?.stop();
      voskVoiceRef.current = null;
      liveAudioNodesRef.current = null;
      localDspRef.current?.stop();
      localDspRef.current = null;
      micMonitorRef.current?.stop();
      micMonitorRef.current = null;
      setVoiceStatus('idle');
      setVoiceInterimText('');
      setVoiceLastMatched(false);
      setMicLevel(0);
      setMicFellBack(false);
      setLocalVadSpeaking(false);
      setTrainingCommandId(null);
      if (!appSettings.voiceCommandsEnabled && voiceControlOn) {
        setVoiceControlOn(false);
        setVoiceError(null);
      }
      return;
    }

    warmUpAudioContext();
    setVoiceError(null);
    setTrainingNotice(null);

    const engineMode: VoiceEngineMode = appSettings.voiceEngineMode ?? 'offline';
    const wantOfflineVosk = engineMode === 'offline' || engineMode === 'hybrid';
    const wantSpeechOnly = engineMode === 'speech';
    const wantLocalDsp = engineMode === 'local' || engineMode === 'hybrid';

    const attachLocalDsp = (ctx: AudioContext, analyser: AnalyserNode) => {
      localDspRef.current?.stop();
      const dsp = startLocalMicDspMatcher({
        analyser,
        sampleRate: ctx.sampleRate,
        minConfidence: engineMode === 'hybrid' ? 0.58 : 0.52,
        shouldIgnore: () => isTtsEchoWindowActive(),
        onVadState: (sp) => setLocalVadSpeaking(sp),
        onCommandMatch: (m) => {
          if (!wantLocalDsp) return;
          setVoiceInterimText(m.spec.label);
          setVoiceLastMatched(true);
          voiceCommandExecutorRef.current(m.spec.buildCommand(), {
            matchedText: m.spec.label,
            source: 'local',
            latencyMs: m.latencyMs,
          });
        },
        onTrainingComplete: (cmdId, templates) => {
          setTrainingCommandId(null);
          const count = templates.filter((t) => t.commandId === cmdId).length;
          setTrainingNotice(`Saved sample #${count} for "${cmdId.replace(/_/g, ' ')}".`);
        },
        onTrainingError: (msg) => {
          setTrainingCommandId(null);
          setTrainingNotice(msg);
        },
      });
      localDspRef.current = dsp;
    };

    let fallbackSpeech: VoiceListenerHandle | null = null;
    const startBrowserSpeechFallback = (notice?: string) => {
      if (fallbackSpeech) return;
      if (notice) setVoiceError(notice);
      fallbackSpeech = startLowLatencyVoiceControl({
        locale: appSettings.voiceControlLocale,
        echoGuardEnabled: true,
        onStatusChange: (status, detail) => {
          setVoiceStatus(status);
          if (detail) {
            setVoiceError(detail);
          } else if (status === 'listening' && !notice) {
            setVoiceError(null);
          }
          if (status === 'permission-denied' || (status === 'unsupported' && !wantLocalDsp)) {
            setVoiceControlOn(false);
          }
        },
        onInterimText: (txt, matched) => {
          setVoiceInterimText(txt);
          setVoiceLastMatched(Boolean(matched));
        },
        onCommand: (cmd, meta) => {
          voiceCommandExecutorRef.current(cmd, meta);
        },
      });
      voiceListenerRef.current = fallbackSpeech;
    };

    let voskClient: VoskVoiceClientHandle | null = null;
    let monitor: MicMonitorHandle | null = null;

    if (wantOfflineVosk) {
      // Single external-mic capture powers BOTH free offline Vosk WASM AND local DTW (in Hybrid mode)
      voskClient = startVoskVoiceClient({
        deviceId: appSettings.selectedMicId || '',
        locale: appSettings.voiceControlLocale,
        echoGuardEnabled: true,
        onStatusChange: (status, detail) => {
          setVoiceStatus(status);
          if (detail) {
            setVoiceError(detail);
          } else if (status === 'listening') {
            setVoiceError(null);
          }
          if (status === 'permission-denied') {
            setVoiceControlOn(false);
          }
        },
        onUnavailable: (reason) => {
          voskClient?.stop();
          voskVoiceRef.current = null;
          startBrowserSpeechFallback(`${reason} Using Browser Speech instead.`);
        },
        onLevel: (lvl) => setMicLevel(lvl),
        onActiveDevice: (_id, label, fellBack) => {
          setMicActiveLabel(label);
          setMicFellBack(fellBack);
        },
        onAudioReady: (_stream, ctx, analyser) => {
          liveAudioNodesRef.current = { ctx, analyser };
          if (wantLocalDsp) {
            attachLocalDsp(ctx, analyser);
          }
        },
        onInterimText: (txt, matched) => {
          setVoiceInterimText(txt);
          setVoiceLastMatched(Boolean(matched));
        },
        onCommand: (cmd, meta) => {
          voiceCommandExecutorRef.current(cmd, meta);
        },
      });
      voskVoiceRef.current = voskClient;
    } else if (engineMode === 'local' || (wantSpeechOnly && needSpeechMonitor)) {
      monitor = startMicMonitor({
        deviceId: appSettings.selectedMicId || '',
        onLevel: (lvl) => setMicLevel(lvl),
        onActiveDevice: (_id, label, fellBack) => {
          setMicActiveLabel(label);
          setMicFellBack(fellBack);
          if (engineMode === 'local') setVoiceStatus('listening');
        },
        onReady: (_stream, ctx, analyser) => {
          attachLocalDsp(ctx, analyser);
        },
        onError: (msg) => {
          if (engineMode === 'local') {
            setVoiceError(msg);
            setVoiceStatus('error');
          }
        },
      });
      micMonitorRef.current = monitor;
    } else {
      setMicLevel(0);
      setMicActiveLabel('');
      setMicFellBack(false);
    }

    if (wantSpeechOnly) {
      startBrowserSpeechFallback();
    } else if (engineMode === 'local') {
      setVoiceStatus('starting');
    }

    return () => {
      voskClient?.stop();
      if (voskVoiceRef.current === voskClient) {
        voskVoiceRef.current = null;
        liveAudioNodesRef.current = null;
      }
      fallbackSpeech?.stop();
      if (voiceListenerRef.current === fallbackSpeech) {
        voiceListenerRef.current = null;
      }
      localDspRef.current?.stop();
      localDspRef.current = null;
      monitor?.stop();
      if (monitor && micMonitorRef.current === monitor) {
        micMonitorRef.current = null;
      }
    };
  }, [
    voiceControlOn,
    appSettings.voiceCommandsEnabled,
    appSettings.selectedMicId,
    appSettings.voiceEngineMode,
    appSettings.voiceControlLocale,
    needSpeechMonitor,
  ]);

  useEffect(() => {
    if (appSettings.voiceCommandsEnabled && voiceControlOn && voiceListenerRef.current) {
      voiceListenerRef.current.setLocale(appSettings.voiceControlLocale);
    }
  }, [voiceControlOn, appSettings.voiceControlLocale, appSettings.voiceCommandsEnabled]);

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

  const isTeamBout = Boolean(
    activeEntry?.bracket.isTeam ||
      /\bteam\b/i.test(activeEntry?.bracket.divisionName ?? '') ||
      activeEntry?.bout.aka?.isTeam ||
      activeEntry?.bout.ao?.isTeam,
  );
  const isTeamKumiteSeries = Boolean(isTeamBout && activeEntry?.bracket.discipline === 'kumite');

  const resolvedTeamSeries: TeamKumiteSeries | null = useMemo(() => {
    if (!activeEntry || !isTeamKumiteSeries) return null;
    if (teamSeries) return teamSeries;
    const defaultBestOf: 3 | 5 = (activeEntry.bracket.teamSize ?? 3) >= 5 ? 5 : 3;
    return {
      bestOf: defaultBestOf,
      akaTeamWins: 0,
      aoTeamWins: 0,
      currentBoutIndex: 1,
      akaActiveFighter: activeEntry.bout.aka?.teamMembers?.[0] || '',
      aoActiveFighter: activeEntry.bout.ao?.teamMembers?.[0] || '',
      subBouts: [],
    };
  }, [activeEntry, isTeamKumiteSeries, teamSeries]);

  async function handleUpdateTeamSeriesConfig(
    patch: Partial<Pick<TeamKumiteSeries, 'bestOf' | 'akaActiveFighter' | 'aoActiveFighter'>>,
  ) {
    if (!activeEntry || !resolvedTeamSeries || activeEntry.bout.winner) return;
    const nextSeries: TeamKumiteSeries = {
      ...resolvedTeamSeries,
      ...patch,
    };
    setTeamSeries(nextSeries);
    try {
      await onPersistBoutState(activeEntry.bout.id, {
        teamSeries: nextSeries,
        status: 'in_progress',
      });
    } catch {
      // non-fatal background sync
    }
  }

  async function handleRecordTeamSubBout(winnerSide: BoutSide | 'draw') {
    if (!activeEntry || !resolvedTeamSeries || activeEntry.bout.winner || resolvingRef.current) return;
    warmUpAudioContext();
    clockExpiredRef.current = false;
    setTimerRunning(false);
    setHasStartedOnce(false);
    atoshiTriggeredRef.current = durationSeconds <= atoshiBarakuSeconds;
    senshuLostInAtoshiRef.current = { aka: false, ao: false };

    const boutNum = resolvedTeamSeries.currentBoutIndex;
    const subEntry = {
      index: boutNum,
      akaFighter: resolvedTeamSeries.akaActiveFighter || undefined,
      aoFighter: resolvedTeamSeries.aoActiveFighter || undefined,
      akaScore,
      aoScore,
      winnerSide,
      reason:
        winnerSide === 'draw'
          ? 'Hikiwake (Draw)'
          : akaScore !== aoScore
            ? `${akaScore}-${aoScore}`
            : akaSenshu || aoSenshu
              ? 'Senshu'
              : 'Decision',
    };

    const nextSubBouts = [...resolvedTeamSeries.subBouts, subEntry];
    const nextAkaWins = resolvedTeamSeries.akaTeamWins + (winnerSide === 'aka' ? 1 : 0);
    const nextAoWins = resolvedTeamSeries.aoTeamWins + (winnerSide === 'ao' ? 1 : 0);
    const nextIndex = nextSubBouts.length + 1;
    const akaMembers = activeEntry.bout.aka?.teamMembers ?? [];
    const aoMembers = activeEntry.bout.ao?.teamMembers ?? [];

    const nextSeries: TeamKumiteSeries = {
      bestOf: resolvedTeamSeries.bestOf,
      akaTeamWins: nextAkaWins,
      aoTeamWins: nextAoWins,
      currentBoutIndex: nextIndex,
      akaActiveFighter: akaMembers[nextIndex - 1] ?? resolvedTeamSeries.akaActiveFighter,
      aoActiveFighter: aoMembers[nextIndex - 1] ?? resolvedTeamSeries.aoActiveFighter,
      subBouts: nextSubBouts,
    };

    setTeamSeries(nextSeries);
    setAkaScore(0);
    setAoScore(0);
    setAkaPenalties(0);
    setAoPenalties(0);
    setAkaSenshu(false);
    setAoSenshu(false);
    setAkaIppons(0);
    setAoIppons(0);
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

    const nextTimeline = recordTimelineEvents([
      {
        action:
          winnerSide === 'draw'
            ? `Team Sub-Bout #${boutNum}: Hikiwake (${akaScore}-${aoScore})`
            : `Team Sub-Bout #${boutNum}: ${winnerSide.toUpperCase()} Win (${akaScore}-${aoScore})`,
        side: winnerSide === 'draw' ? undefined : winnerSide,
        detail: `Series ${nextAkaWins} - ${nextAoWins} (Best of ${nextSeries.bestOf})`,
      },
    ]);

    try {
      await onPersistBoutState(activeEntry.bout.id, {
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
        status: 'in_progress',
        timeline: nextTimeline,
        teamSeries: nextSeries,
      });
      onNotify?.(
        `Sub-bout #${boutNum} saved (${nextAkaWins}-${nextAoWins}). Clock reset for next team bout.`,
        'info',
      );
    } catch {
      // non-fatal background sync
    }
  }

  async function handleUndoLastTeamSubBout() {
    if (!activeEntry || !resolvedTeamSeries || activeEntry.bout.winner || resolvedTeamSeries.subBouts.length === 0) {
      return;
    }
    const prevSubBouts = resolvedTeamSeries.subBouts.slice(0, -1);
    const removed = resolvedTeamSeries.subBouts[resolvedTeamSeries.subBouts.length - 1];
    const nextAkaWins = Math.max(0, resolvedTeamSeries.akaTeamWins - (removed.winnerSide === 'aka' ? 1 : 0));
    const nextAoWins = Math.max(0, resolvedTeamSeries.aoTeamWins - (removed.winnerSide === 'ao' ? 1 : 0));
    const nextSeries: TeamKumiteSeries = {
      bestOf: resolvedTeamSeries.bestOf,
      akaTeamWins: nextAkaWins,
      aoTeamWins: nextAoWins,
      currentBoutIndex: prevSubBouts.length + 1,
      akaActiveFighter: removed.akaFighter ?? resolvedTeamSeries.akaActiveFighter,
      aoActiveFighter: removed.aoFighter ?? resolvedTeamSeries.aoActiveFighter,
      subBouts: prevSubBouts,
    };
    setTeamSeries(nextSeries);
    try {
      await onPersistBoutState(activeEntry.bout.id, {
        teamSeries: nextSeries,
        status: prevSubBouts.length > 0 ? 'in_progress' : 'pending',
      });
      onNotify?.(`Undid sub-bout #${removed.index}. Series reverted to ${nextAkaWins}-${nextAoWins}.`, 'info');
    } catch {
      // non-fatal background sync
    }
  }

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

    if (key === 'w') {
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
        ? 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#A09A90] dark:text-[#787268] hover:border-[#C83E35]/60'
        : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#A09A90] dark:text-[#787268] hover:border-[#2861CE]/60';
    }
    if (idx === 4) {
      return 'bg-[#C83E35] border-[#C83E35] text-white';
    }
    if (idx === 3) {
      return 'bg-[#C28A35] border-[#C28A35] text-white';
    }
    return 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] text-[#8A692B] dark:text-[#DFBE76]';
  }

  return (
    <div className={focusMode ? 'fixed inset-0 z-50 overflow-y-auto bg-[#F7F4ED] dark:bg-[#0A0A0A] p-4 sm:p-6 space-y-4' : 'space-y-4'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl md:text-2xl font-extrabold tracking-tight text-[#27251F] dark:text-[#F5F2EB] leading-tight">
            Kumite Scoreboard
          </h1>
          <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5 truncate">
            {activeEntry && activeEntry.bracket.discipline === 'kumite'
              ? `Bout ${activeEntry.bout.number} · ${activeEntry.bracket.divisionName} · ${getBoutRoundLabel(activeEntry.bout, activeEntry.bracket.rounds.length)}`
              : 'Select a scheduled bout to run live scoring.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {!focusMode && (
            <button
              type="button"
              onClick={() => setShowBoutSidebar((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] transition-colors whitespace-nowrap shrink-0"
              title={showBoutSidebar ? 'Hide bout list' : 'Show bout list'}
            >
              {showBoutSidebar ? (
                <PanelLeftClose className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" aria-hidden="true" />
              ) : (
                <PanelLeftOpen className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" aria-hidden="true" />
              )}
              {showBoutSidebar ? 'Hide List' : 'Bouts'}
            </button>
          )}

          {appSettings.voiceCommandsEnabled && (
            <>
              <button
                type="button"
                disabled={!voiceSupported && !isMediaDevicesSupported()}
                onClick={() => {
                  warmUpAudioContext();
                  setVoiceError(null);
                  setVoiceControlOn((v) => !v);
                }}
                title={
                  voiceSupported || isMediaDevicesSupported()
                    ? 'Hands-free WKF voice control (supports external USB/Bluetooth microphones)'
                    : 'Microphone capture is not supported in this browser'
                }
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                  voiceControlOn
                    ? 'bg-[#32835C] border-[#32835C] text-white hover:bg-[#296D4C]'
                    : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18]'
                }`}
              >
                {voiceControlOn ? (
                  <Mic className="w-3.5 h-3.5 text-white animate-pulse" aria-hidden="true" />
                ) : (
                  <MicOff className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" aria-hidden="true" />
                )}
                {voiceControlOn
                  ? appSettings.voiceEngineMode === 'offline'
                    ? 'Offline Mic'
                    : appSettings.voiceEngineMode === 'local'
                      ? 'Trained Mic'
                      : appSettings.voiceEngineMode === 'hybrid'
                        ? 'Hybrid Mic'
                        : 'Mic Live'
                  : 'Voice Mic'}
              </button>

              <button
                type="button"
                onClick={() => setTtsEnabled((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border transition-colors whitespace-nowrap shrink-0 ${
                  ttsEnabled
                    ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]/45 text-[#8A692B] dark:text-[#DFBE76] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416]'
                    : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                }`}
                title="Toggle fast Japanese referee TTS announcements"
              >
                {ttsEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {ttsEnabled ? 'TTS On' : 'TTS Off'}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setUtilityTab((t) => (t === 'tools' ? null : 'tools'))}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border transition-colors whitespace-nowrap shrink-0 ${
              utilityTab === 'tools'
                ? 'bg-[#B9954D] border-[#B9954D] text-[#0A0A0A]'
                : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#B9954D]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            Tools
          </button>

          <button
            type="button"
            onClick={() => setFocusMode((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] transition-colors whitespace-nowrap shrink-0"
            title={focusMode ? 'Exit full-screen scoreboard' : 'Full-screen focus mode'}
          >
            {focusMode ? (
              <Minimize2 className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" aria-hidden="true" />
            )}
            {focusMode ? 'Exit' : 'Focus'}
          </button>
        </div>
      </div>

      {appSettings.voiceCommandsEnabled && voiceError && (
        <div
          className={`rounded-[12px] px-4 py-2.5 text-xs flex items-center justify-between gap-3 border ${
            voiceStatus === 'starting'
              ? 'bg-[#32835C]/10 border-[#32835C]/30 text-[#296D4C] dark:text-[#5AD197]'
              : 'bg-[#C83E35]/10 border-[#C83E35]/35 text-[#C83E35] dark:text-[#F26B61]'
          }`}
        >
          <span>{voiceError}</span>
          {voiceStatus !== 'starting' && (
            <button
              type="button"
              onClick={() => setVoiceError(null)}
              className="hover:underline font-semibold"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      <div className={`grid gap-5 items-start ${!focusMode && showBoutSidebar ? 'lg:grid-cols-[290px_1fr]' : 'grid-cols-1'}`}>
        {/* LEFT PANEL: BOUT SELECTOR */}
        {!focusMode && showBoutSidebar && (
        <section className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-4 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">Select Bout</h2>
              {assignedTatami && (
                <span className="px-2 py-0.5 rounded-[7px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/40 text-[10px] font-bold text-[#8A692B] dark:text-[#DFBE76]">
                  {assignedTatami}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] mt-3">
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
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-[8px] transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] shadow-sm'
                      : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative mt-3">
              <Search
                className="w-3.5 h-3.5 text-[#A09A90] dark:text-[#787268] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter bouts, athletes, divisions..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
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
                    className={`w-full rounded-[12px] border transition-colors flex items-stretch ${
                      selected
                        ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]'
                        : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] hover:border-[#D8D0C2]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectBout(bout.id)}
                      className="flex-1 min-w-0 text-left p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono-tabular font-bold text-[#27251F] dark:text-[#F5F2EB]">
                          Bout {bout.number}
                          {bout.isThirdPlace ? ' · 3rd/4th' : ''}
                        </span>
                        <span
                          className={`text-[11px] font-semibold ${
                            isKataBout ? 'text-[#8A692B] dark:text-[#DFBE76]' : 'text-[#C83E35] dark:text-[#F26B61]'
                          }`}
                        >
                          {isKataBout ? 'Kata' : 'Kumite'}
                        </span>
                      </div>
                      <div className="text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] mt-1 truncate">
                        {bout.aka?.name} vs {bout.ao?.name}
                      </div>
                      <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] mt-0.5 truncate flex items-center gap-1.5">
                        <span className="truncate">
                          {bracket.divisionName}
                          {bout.winner ? ` · Winner: ${bout.winner.name}` : ''}
                        </span>
                        {bout.winner && /kiken/i.test(bout.winReason || '') && (
                          <span className="px-1.5 py-0.5 rounded-[6px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/40 text-[#9C6C22] dark:text-[#EAB354] text-[9px] font-extrabold uppercase font-mono-tabular shrink-0">
                            KIKEN
                          </span>
                        )}
                        {bout.winner && /shikkaku/i.test(bout.winReason || '') && (
                          <span className="px-1.5 py-0.5 rounded-[6px] bg-[#C83E35]/10 border border-[#C83E35]/35 text-[#C83E35] dark:text-[#F26B61] text-[9px] font-extrabold uppercase font-mono-tabular shrink-0">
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
                      className="px-2 border-l border-[#EEE9E0] dark:border-[#1B1A17] text-[#8A692B] dark:text-[#DFBE76] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] transition-colors flex items-center justify-center shrink-0"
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
                        className="px-2.5 border-l border-[#EEE9E0] dark:border-[#1B1A17] text-[#716D65] dark:text-[#A8A298] hover:text-[#4776AD] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] rounded-r-[12px] transition-colors flex items-center justify-center shrink-0"
                        aria-label={`Open Arena Display for Kata Bout ${bout.number}`}
                      >
                        <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="py-10 text-center text-xs text-[#A09A90] dark:text-[#787268]">
                {allPlayableOrDone.length === 0
                  ? assignedTatami
                    ? `No bouts assigned to ${assignedTatami} yet.`
                    : 'Generate brackets first to schedule bouts.'
                  : 'No bouts match this filter.'}
              </div>
            )}
          </div>
        </section>
        )}

        {/* RIGHT PANEL: LIVE TATAMI CONSOLE */}
        <section className="min-w-0">
          {activeEntry && activeEntry.bracket.discipline === 'kumite' ? (
            <div className="rounded-[18px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-5 sm:p-6 space-y-5 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
              {/* COMPACT BOUT HEADER */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298] truncate">
                    <span>
                      Bout {activeEntry.bout.number}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{isTeamBout ? `Team ${resolvedTeamSeries ? `${resolvedTeamSeries.bestOf}v${resolvedTeamSeries.bestOf}` : 'Kumite'}` : 'Kumite'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{getBoutRoundLabel(activeEntry.bout, activeEntry.bracket.rounds.length)}</span>
                    {tieBreakRound >= 2 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#8A692B] dark:text-[#DFBE76] font-semibold">Round {tieBreakRound}</span>
                      </>
                    )}
                  </div>
                  <h2 className="text-lg font-extrabold text-[#27251F] dark:text-[#F5F2EB] mt-0.5 truncate">
                    {activeEntry.bracket.divisionName}
                  </h2>
                </div>

                <div className="text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298] shrink-0">
                  {activeEntry.bracket.tatami || 'Tatami 1'}
                  {pointGap > 0 ? ` · ${pointGap}pt Gap` : ''}
                  {atoshiBarakuSeconds > 0 ? ` · Atoshi ${atoshiBarakuSeconds}s` : ''}
                </div>
              </div>

              {/* HANDS-FREE LOW-LATENCY WKF VOICE COMMAND HUD (ONLY WHEN MIC IS LIVE) */}
              {appSettings.voiceCommandsEnabled && voiceControlOn && (
                <div className="rounded-[12px] bg-[#32835C]/8 border border-[#32835C]/30 px-4 py-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          trainingCommandId
                            ? 'bg-[#C83E35] animate-ping'
                            : localVadSpeaking || micLevel > 18
                              ? 'bg-[#4BC489] animate-pulse'
                              : voiceStatus === 'listening'
                                ? 'bg-[#32835C]'
                                : 'bg-[#C28A35]'
                        }`}
                      />
                      <span className="text-xs font-bold text-[#32835C] dark:text-[#4BC489] whitespace-nowrap">
                        {trainingCommandId
                          ? 'Recording Sample...'
                          : voiceStatus === 'listening'
                            ? appSettings.voiceEngineMode === 'offline'
                              ? 'Offline Mic Live'
                              : appSettings.voiceEngineMode === 'local'
                                ? 'Trained Mic Live'
                                : appSettings.voiceEngineMode === 'hybrid'
                                  ? 'Hybrid Mic Live'
                                  : 'WKF Mic Live'
                            : 'Loading Mic...'}
                      </span>

                      {/* Compact live mic level bar (shown when monitoring stream is active to avoid Speech API contention) */}
                      {(appSettings.voiceEngineMode !== 'speech' || micSetupOpen) && (
                        <div
                          className="h-2 w-14 rounded-full bg-[#D8D0C2]/70 dark:bg-[#242320] overflow-hidden shrink-0"
                          title={micActiveLabel ? `Active mic: ${micActiveLabel}` : 'Live mic level'}
                        >
                          <div
                            className={`h-full transition-all duration-75 ${
                              micLevel > 75
                                ? 'bg-[#C83E35]'
                                : micLevel > 14
                                  ? 'bg-[#32835C]'
                                  : 'bg-[#8C887E]'
                            }`}
                            style={{ width: `${Math.max(4, Math.min(100, micLevel))}%` }}
                          />
                        </div>
                      )}

                      {voiceInterimText && (
                        <span
                          className={`text-xs truncate max-w-[240px] ${
                            voiceLastMatched
                              ? 'text-[#32835C] dark:text-[#4BC489] font-semibold'
                              : 'text-[#27251F] dark:text-[#F5F2EB]'
                          }`}
                        >
                          &ldquo;{voiceInterimText}&rdquo;
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {lastVoiceEvent && (
                        <span
                          className={`text-xs font-mono-tabular font-bold ${
                            lastVoiceEvent.side === 'aka'
                              ? 'text-[#C83E35] dark:text-[#F26B61]'
                              : lastVoiceEvent.side === 'ao'
                                ? 'text-[#2861CE] dark:text-[#6CA2FF]'
                                : 'text-[#32835C] dark:text-[#4BC489]'
                          }`}
                        >
                          {lastVoiceEvent.label} · {lastVoiceEvent.latencyMs}ms
                          {lastVoiceEvent.source === 'local' ? ' (Local)' : ''}
                        </span>
                      )}

                      <button
                        type="button"
                        disabled={voiceUndoCount === 0}
                        onClick={executeVoiceUndo}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] disabled:opacity-40 transition-colors"
                      >
                        <Undo2 className="w-3 h-3" aria-hidden="true" />
                        Torimasen
                      </button>

                      <button
                        type="button"
                        onClick={() => setMicSetupOpen((v) => !v)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-[8px] border transition-colors ${
                          micSetupOpen
                            ? 'bg-[#32835C] text-white border-[#32835C]'
                            : 'bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB]'
                        }`}
                      >
                        {micSetupOpen ? 'Hide Mic Setup' : 'Mic Setup'}
                      </button>
                    </div>
                  </div>

                  {micSetupOpen && (
                    <VoiceMicSetupPanel
                      compact
                      selectedMicId={appSettings.selectedMicId}
                      locale={appSettings.voiceControlLocale}
                      engineMode={appSettings.voiceEngineMode}
                      micLevel={micLevel}
                      micActiveLabel={micActiveLabel}
                      micFellBack={micFellBack}
                      isListening={voiceStatus === 'listening'}
                      trainingCommandId={trainingCommandId}
                      trainingNotice={trainingNotice}
                      onSelectMic={(deviceId) => {
                        const nextSettings = { ...appSettings, selectedMicId: deviceId };
                        setAppSettings(nextSettings);
                        saveAppSettings(nextSettings);
                      }}
                      onSelectLocale={(nextLocale) => {
                        const nextSettings = { ...appSettings, voiceControlLocale: nextLocale };
                        setAppSettings(nextSettings);
                        saveAppSettings(nextSettings);
                      }}
                      onSelectEngineMode={(nextMode) => {
                        const nextSettings = { ...appSettings, voiceEngineMode: nextMode };
                        setAppSettings(nextSettings);
                        saveAppSettings(nextSettings);
                      }}
                      onStartTraining={(cmdId) => {
                        setTrainingNotice(null);
                        setTrainingCommandId(cmdId);
                        localDspRef.current?.startTraining(cmdId);
                      }}
                      onCancelTraining={() => {
                        setTrainingCommandId(null);
                        localDspRef.current?.cancelTraining();
                      }}
                      onTemplatesChanged={() => {
                        localDspRef.current?.reloadTemplates();
                      }}
                    />
                  )}

                  <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] font-mono-tabular">
                    WKF Commands: Hajime · Tsuzukete Hajime · Yame · Sore Made · Aka/Ao Ippon · Waza-ari · Yuko · Chui · Mubobi · Jogai · Senshu · Torimasen
                  </div>
                </div>
              )}

              {tieBreakNotice && !isCompleted && (
                <div className="flex items-center justify-between gap-3 rounded-[12px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/45 px-4 py-2.5 text-xs text-[#9C6C22] dark:text-[#EAB354]">
                  <span>{tieBreakNotice}</span>
                  <button
                    type="button"
                    onClick={() => setTieBreakNotice(null)}
                    className="text-[#8A692B] dark:text-[#DFBE76] hover:underline font-semibold shrink-0"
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
                          className={`rounded-[12px] border p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-sm bg-[#FFFFFF] dark:bg-[#161616] ${
                            isAka ? 'border-[#C83E35]' : 'border-[#2861CE]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap text-xs">
                              <span
                                className={`px-2 py-0.5 rounded-[6px] font-mono-tabular font-black uppercase text-white ${
                                  isAka ? 'bg-[#C83E35]' : 'bg-[#2861CE]'
                                }`}
                              >
                                {req.side.toUpperCase()} COACH
                              </span>
                              <span className="font-extrabold tracking-wide text-[#9C6C22] dark:text-[#EAB354]">
                                {typeLabel}
                              </span>
                              <span className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
                                · {req.tatami}
                                {req.dojo ? ` · ${req.dojo}` : ''}
                              </span>
                            </div>
                            <div className="text-xs text-[#27251F] dark:text-[#F5F2EB] mt-1">
                              {req.coachName}
                              {req.note ? ` — "${req.note}"` : ''}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => void handleRespondCoachRequest(req, 'accept')}
                              className="px-3 py-1.5 rounded-[8px] bg-[#32835C] hover:bg-[#296D4C] text-white text-xs font-extrabold transition-colors"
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
                              className="px-2.5 py-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] text-xs font-semibold text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] transition-colors"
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

              {/* 5-TABLET CORNER JUDGE KEYPADS & LIVE SIGNAL STRIP */}
              {(() => {
                const activeMatHanteiVotes = judgeHanteiVotes.filter(
                  (v) =>
                    (!v.boutId || v.boutId.startsWith('mat_') || v.boutId === activeEntry.bout.id) &&
                    (!activeEntry.bracket.tatami ||
                      normalizeMatNumber(v.tatami) === normalizeMatNumber(activeEntry.bracket.tatami)),
                );
                const hanteiAkaCount = activeMatHanteiVotes.filter((v) => v.side === 'aka').length;
                const hanteiAoCount = activeMatHanteiVotes.filter((v) => v.side === 'ao').length;
                const showJudgePanel =
                  appSettings.judgeKeypadsEnabled ||
                  pendingConsensusProposals.length > 0 ||
                  pendingJudgeCalls.length > 0 ||
                  activeMatHanteiVotes.length > 0;
                if (!showJudgePanel) return null;
                return (
                <div className="rounded-[12px] bg-[#0C0D10] border border-[#D4AF37]/25 px-4 py-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <Tablet className="w-4 h-4 text-[#D4AF37] shrink-0" aria-hidden="true" />
                      <span className="text-xs font-extrabold text-[#F5F2EB]">
                        5-Judge Corner Keypads
                      </span>
                      {appSettings.twoSecondSyncRuleEnabled ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[10px] font-extrabold border bg-[#1C1810] border-[#D4AF37]/50 text-[#D4AF37]">
                          <Zap className="w-3 h-3" aria-hidden="true" />
                          WKF Yame Pause + Beep (2s)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[10px] font-extrabold border bg-[#14161B] border-[#D4AF37]/40 text-[#D4AF37]">
                          <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                          Operator Confirm Required
                        </span>
                      )}
                      <span
                        className={`text-[10px] font-mono-tabular px-1.5 py-0.5 rounded-[6px] font-semibold ${
                          judgeWsConnected
                            ? 'bg-[#0E2118] text-[#5AD197] border border-[#32835C]/30'
                            : 'bg-[#1C1810] text-[#EAB354] border border-[#D4AF37]/25'
                        }`}
                      >
                        {judgeWsConnected ? 'Cloud Live' : 'Offline'}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenJudgeQr?.(activeEntry.bracket.tatami ?? null)}
                        className="px-2.5 py-1 rounded-[8px] bg-[#14161B] hover:bg-[#1E2028] border border-[#D4AF37]/45 text-[11px] font-bold text-[#D4AF37] transition-colors"
                      >
                        Pair Tablets (QR)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const wsUid = resolveWorkspaceUid(auth.currentUser?.uid);
                          if (!wsUid) return;
                          judgeSessionFloorMsRef.current = Date.now();
                          pausedJudgeTapIdsRef.current.clear();
                          processedConsensusIdsRef.current.clear();
                          consumedJudgeInputKeysRef.current.clear();
                          lastConsensusClusterRef.current.clear();
                          setDismissedJudgeCallKeys(new Set());
                          setPendingConsensusProposals([]);
                          setRawJudgeDocs([]);
                          setJudgeTaps([]);
                          setJudgeHanteiVotes([]);
                          setJudgeConsensusBanner(null);
                          void clearFirestoreJudgeScoresForMat(
                            wsUid,
                            getActiveCloudTournamentId(),
                            activeEntry.bracket.tatami,
                            rawJudgeDocs,
                          );
                        }}
                        className="px-2.5 py-1 rounded-[8px] bg-[#14161B] hover:bg-[#1E2028] border border-[#2C2E36] text-[11px] font-semibold text-[#A8A298] hover:text-[#F5F2EB] transition-colors"
                      >
                        Clear Signals
                      </button>
                    </div>
                  </div>

                  {judgeConsensusBanner && (
                    <div className="rounded-[8px] bg-[#D4AF37]/12 border border-[#D4AF37]/45 px-3 py-1.5 text-xs font-extrabold text-[#D4AF37] flex items-center gap-2">
                      <Zap className="w-3.5 h-3.5 text-[#D4AF37] shrink-0" />
                      <span>{judgeConsensusBanner}</span>
                    </div>
                  )}

                  {/* Pending Judge Calls & Consensus awaiting explicit Operator Confirmation */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#A8A298]">
                      <span>
                        Pending Judge Calls (
                        {pendingConsensusProposals.length + pendingJudgeCalls.length})
                      </span>
                      {(pendingConsensusProposals.length > 0 || pendingJudgeCalls.length > 0) &&
                        !isCompleted && (
                          <button
                            type="button"
                            onClick={() => {
                              setPendingConsensusProposals([]);
                              setDismissedJudgeCallKeys((prev) => {
                                const next = new Set(prev);
                                pendingJudgeCalls.forEach((c) => {
                                  consumedJudgeInputKeysRef.current.add(c.key);
                                  next.add(c.key);
                                });
                                return next;
                              });
                            }}
                            className="text-[10px] font-semibold text-[#A8A298] hover:text-[#F5F2EB] underline underline-offset-2"
                          >
                            Dismiss All
                          </button>
                        )}
                    </div>

                    {pendingConsensusProposals.length === 0 && pendingJudgeCalls.length === 0 ? (
                      <div className="rounded-[8px] bg-[#14161B] border border-[#23262F] px-3 py-2 text-[11px] text-[#7D7870]">
                        {appSettings.twoSecondSyncRuleEnabled
                          ? 'No pending judge calls. 2+ same-side Kumite taps pause the clock, sound the Yame buzzer, and propose the higher point value for confirmation — points are never added automatically.'
                          : 'No pending remote judge calls. 2+ same-side judges stop the clock and prompt confirmation with the higher point value.'}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {pendingConsensusProposals.map((proposal) => {
                          const isAka = proposal.side === 'aka';
                          return (
                            <div
                              key={proposal.key}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[#1C1810] border-2 border-[#D4AF37] px-3 py-2.5 shadow-[0_0_20px_rgba(212,175,55,0.2)]"
                            >
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] bg-[#D4AF37]/20 border border-[#D4AF37]/60 text-[10px] font-extrabold text-[#D4AF37]">
                                  <Zap className="w-2.5 h-2.5" aria-hidden="true" />
                                  Yame Consensus
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-[5px] text-[10px] font-extrabold uppercase tracking-wide text-white ${
                                    isAka ? 'bg-[#DC2626]' : 'bg-[#2563EB]'
                                  }`}
                                >
                                  {isAka ? 'AKA' : 'AO'}
                                </span>
                                <span className="text-xs font-black text-[#F5F2EB] font-mono-tabular">
                                  {isAka ? 'AKA' : 'AO'} {proposal.callLabel}
                                  {proposal.breakdownText ? ` (${proposal.breakdownText})` : ''}
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isCompleted || timerRunning}
                                  onClick={() => void confirmConsensusProposal(proposal)}
                                  className="px-3 py-1.5 rounded-[7px] bg-[#D4AF37] hover:bg-[#E2C153] disabled:opacity-40 text-[11px] font-black text-[#0C0D10] transition-colors"
                                >
                                  Confirm (+{proposal.points})
                                </button>
                                <button
                                  type="button"
                                  onClick={() => dismissConsensusProposal(proposal.key)}
                                  className="px-2.5 py-1.5 rounded-[7px] bg-[#0C0D10] hover:bg-[#1E212B] border border-[#303340] text-[11px] font-semibold text-[#A8A298] hover:text-[#F5F2EB] transition-colors"
                                >
                                  Dismiss
                                </button>
                              </div>
                            </div>
                          );
                        })}

                        {pendingJudgeCalls.map((call) => {
                          const isAka = call.side === 'aka';
                          const hasConsensus = call.consensusSlots.length >= 2;
                          return (
                            <div
                              key={call.key}
                              className={`flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[#14161B] border px-3 py-2 ${
                                hasConsensus ? 'border-[#D4AF37]/70' : 'border-[#272A34]'
                              }`}
                            >
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="px-1.5 py-0.5 rounded-[5px] bg-[#0C0D10] border border-[#2E313C] text-[10px] font-mono-tabular font-extrabold text-[#F5F2EB]">
                                  J{call.judgeId}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-[5px] text-[10px] font-extrabold uppercase tracking-wide text-white ${
                                    isAka ? 'bg-[#DC2626]' : 'bg-[#2563EB]'
                                  }`}
                                >
                                  {isAka ? 'AKA' : 'AO'}
                                </span>
                                <span className="text-xs font-black text-[#F5F2EB] font-mono-tabular">
                                  {call.callLabel}
                                </span>
                                {hasConsensus && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] bg-[#D4AF37]/15 border border-[#D4AF37]/45 text-[10px] font-extrabold text-[#D4AF37]">
                                    <Zap className="w-2.5 h-2.5" aria-hidden="true" />
                                    2+ Agree (J{call.consensusSlots.join('+J')})
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isCompleted || (!call.isPenalty && timerRunning)}
                                  onClick={() => void confirmApplyJudgeCall(call)}
                                  className="px-2.5 py-1 rounded-[7px] bg-[#D4AF37] hover:bg-[#E2C153] disabled:opacity-40 text-[11px] font-black text-[#0C0D10] transition-colors"
                                >
                                  Confirm / Apply
                                </button>
                                <button
                                  type="button"
                                  onClick={() => dismissJudgeCall(call.key)}
                                  className="px-2.5 py-1 rounded-[7px] bg-[#0C0D10] hover:bg-[#1E212B] border border-[#303340] text-[11px] font-semibold text-[#A8A298] hover:text-[#F5F2EB] transition-colors"
                                >
                                  Dismiss
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {activeMatHanteiVotes.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] bg-[#14161B] border border-[#D4AF37]/40 px-3 py-1.5 text-[11px]">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-[#D4AF37] uppercase tracking-wider text-[10px]">
                          Hantei Votes ({activeMatHanteiVotes.length}/5)
                        </span>
                        <span className="font-mono-tabular font-black text-[#FCA5A5]">
                          AKA {hanteiAkaCount}
                        </span>
                        <span className="text-[#4B5563]">·</span>
                        <span className="font-mono-tabular font-black text-[#93C5FD]">
                          AO {hanteiAoCount}
                        </span>
                      </div>
                      {!isCompleted && (
                        <button
                          type="button"
                          onClick={() => setShowHanteiModal(true)}
                          className="px-2.5 py-0.5 rounded-[6px] bg-[#D4AF37] hover:bg-[#E2C153] text-[#0C0D10] font-black text-[10px] transition-colors"
                        >
                          Review Hantei
                        </button>
                      )}
                    </div>
                  )}

                  {/* Live 5-Judge Slot Status Row (Strict 2-second expiry for points; Hantei shown until cleared) */}
                  <div className="grid grid-cols-5 gap-2">
                    {([1, 2, 3, 4, 5] as const).map((slot) => {
                      const latestCall = pendingJudgeCalls.find((c) => c.judgeId === slot);
                      const fallbackTap = !latestCall
                        ? judgeTaps.find(
                            (t) =>
                              t.judgeSlot === slot &&
                              (!t.boutId || t.boutId.startsWith('mat_') || t.boutId === activeEntry.bout.id) &&
                              isJudgeInputActive(t.createdAt, judgeClockMs, JUDGE_INPUT_EXPIRY_MS),
                          )
                        : null;
                      const hanteiVote =
                        !latestCall && !fallbackTap
                          ? activeMatHanteiVotes.find((v) => v.judgeSlot === slot)
                          : null;
                      const side = latestCall?.side ?? fallbackTap?.side ?? hanteiVote?.side ?? null;
                      const label = latestCall
                        ? `${latestCall.side.toUpperCase()} ${latestCall.callLabel}`
                        : fallbackTap
                          ? `${fallbackTap.side.toUpperCase()} +${fallbackTap.points}`
                          : hanteiVote
                            ? `Hantei ${hanteiVote.side.toUpperCase()}`
                            : 'Idle';
                      return (
                        <div
                          key={slot}
                          className={`rounded-[8px] border px-2 py-1.5 text-center transition-colors ${
                            side === 'aka'
                              ? 'bg-[#DC2626]/20 border-[#DC2626]/70 text-[#FCA5A5]'
                              : side === 'ao'
                                ? 'bg-[#2563EB]/20 border-[#2563EB]/70 text-[#93C5FD]'
                                : 'bg-[#14161B] border-[#23262F] text-[#7D7870]'
                          }`}
                        >
                          <div className="text-[10px] font-mono-tabular font-extrabold">
                            {slot === 5 ? 'Shushin (J5)' : `Judge ${slot}`}
                          </div>
                          <div className="text-[10px] font-black mt-0.5 font-mono-tabular truncate">
                            {label}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                );
              })()}

              {isCompleted && activeEntry.bout.winner && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/45 px-4 py-3">
                  <div className="flex items-center gap-2.5 text-sm font-bold text-[#8A692B] dark:text-[#DFBE76] flex-wrap">
                    <Trophy className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E] shrink-0" aria-hidden="true" />
                    <span>
                      Winner: {activeEntry.bout.winner.name} ({activeEntry.bout.winReason || 'Decision'})
                    </span>
                    {/kiken/i.test(activeEntry.bout.winReason || '') && (
                      <span className="px-2 py-0.5 rounded-[6px] bg-[#C28A35] text-white text-[11px] font-extrabold uppercase font-mono-tabular">
                        KIKEN
                      </span>
                    )}
                    {/shikkaku/i.test(activeEntry.bout.winReason || '') && (
                      <span className="px-2 py-0.5 rounded-[6px] bg-[#C83E35] text-white text-[11px] font-extrabold uppercase font-mono-tabular">
                        SHIKKAKU
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                      Final {akaScore} - {aoScore}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTimelineModalOpen(true)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-xs font-extrabold border transition-colors ${
                        officialSignOff
                          ? 'bg-[#32835C] hover:bg-[#296D4C] border-[#32835C] text-white'
                          : 'bg-[#B9954D] hover:bg-[#A7833D] border-[#B9954D] text-white'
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

              {/* TEAM KUMITE BEST-OF SERIES CONSOLE */}
              {isTeamKumiteSeries && resolvedTeamSeries && (() => {
                const clinchTarget = Math.ceil(resolvedTeamSeries.bestOf / 2);
                const clinchedSide: BoutSide | null =
                  resolvedTeamSeries.akaTeamWins >= clinchTarget
                    ? 'aka'
                    : resolvedTeamSeries.aoTeamWins >= clinchTarget
                      ? 'ao'
                      : null;
                const akaRoster = activeEntry.bout.aka?.teamMembers ?? [];
                const aoRoster = activeEntry.bout.ao?.teamMembers ?? [];
                const akaTotalPoints = resolvedTeamSeries.subBouts.reduce((sum, sb) => sum + (sb.akaScore ?? 0), 0);
                const aoTotalPoints = resolvedTeamSeries.subBouts.reduce((sum, sb) => sum + (sb.aoScore ?? 0), 0);
                const seriesCompleteTied =
                  resolvedTeamSeries.subBouts.length >= resolvedTeamSeries.bestOf &&
                  resolvedTeamSeries.akaTeamWins === resolvedTeamSeries.aoTeamWins;
                const tiebreakLeader: BoutSide | null =
                  seriesCompleteTied && akaTotalPoints !== aoTotalPoints
                    ? akaTotalPoints > aoTotalPoints
                      ? 'aka'
                      : 'ao'
                    : null;

                return (
                  <div className="rounded-[14px] bg-[#F7F4ED] dark:bg-[#14161B] border border-[#D4AF37]/45 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#8A692B] dark:text-[#D4AF37]">
                          <Users className="w-3.5 h-3.5" aria-hidden="true" />
                          Team Kumite Series
                        </span>
                        <div className="inline-flex items-center gap-1 rounded-[8px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] p-0.5">
                          {([3, 5] as const).map((bo) => (
                            <button
                              key={bo}
                              type="button"
                              disabled={isCompleted || resolvedTeamSeries.subBouts.length > 0}
                              onClick={() => void handleUpdateTeamSeriesConfig({ bestOf: bo })}
                              className={`px-2 py-0.5 rounded-[6px] text-[11px] font-bold transition-colors disabled:opacity-50 ${
                                resolvedTeamSeries.bestOf === bo
                                  ? 'bg-[#D4AF37] text-[#0C0D10]'
                                  : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                              }`}
                            >
                              Best of {bo}
                            </button>
                          ))}
                        </div>
                        <span className="text-xs font-mono-tabular font-bold text-[#27251F] dark:text-[#F5F2EB]">
                          Sub-Bout #{resolvedTeamSeries.currentBoutIndex}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 font-mono-tabular text-sm font-black">
                        <span className="px-2.5 py-1 rounded-[8px] bg-[#C83E35]/15 border border-[#C83E35]/40 text-[#C83E35] dark:text-[#FCA5A5]">
                          AKA {resolvedTeamSeries.akaTeamWins}
                        </span>
                        <span className="text-[#716D65] dark:text-[#9CA3AF] text-xs">-</span>
                        <span className="px-2.5 py-1 rounded-[8px] bg-[#2861CE]/15 border border-[#2861CE]/40 text-[#2861CE] dark:text-[#93C5FD]">
                          {resolvedTeamSeries.aoTeamWins} AO
                        </span>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-[#C83E35] dark:text-[#F26B61] mb-1">
                          Active AKA Fighter
                        </label>
                        {akaRoster.length > 0 ? (
                          <select
                            disabled={isCompleted}
                            value={resolvedTeamSeries.akaActiveFighter ?? ''}
                            onChange={(e) =>
                              void handleUpdateTeamSeriesConfig({ akaActiveFighter: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB]"
                          >
                            <option value="">Select AKA Fighter</option>
                            {akaRoster.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            disabled={isCompleted}
                            value={resolvedTeamSeries.akaActiveFighter ?? ''}
                            onChange={(e) =>
                              void handleUpdateTeamSeriesConfig({ akaActiveFighter: e.target.value })
                            }
                            placeholder="Optional: AKA fighter name"
                            className="w-full px-2.5 py-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-xs text-[#27251F] dark:text-[#F5F2EB]"
                          />
                        )}
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-[#2861CE] dark:text-[#6CA2FF] mb-1">
                          Active AO Fighter
                        </label>
                        {aoRoster.length > 0 ? (
                          <select
                            disabled={isCompleted}
                            value={resolvedTeamSeries.aoActiveFighter ?? ''}
                            onChange={(e) =>
                              void handleUpdateTeamSeriesConfig({ aoActiveFighter: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB]"
                          >
                            <option value="">Select AO Fighter</option>
                            {aoRoster.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            disabled={isCompleted}
                            value={resolvedTeamSeries.aoActiveFighter ?? ''}
                            onChange={(e) =>
                              void handleUpdateTeamSeriesConfig({ aoActiveFighter: e.target.value })
                            }
                            placeholder="Optional: AO fighter name"
                            className="w-full px-2.5 py-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-xs text-[#27251F] dark:text-[#F5F2EB]"
                          />
                        )}
                      </div>
                    </div>

                    {resolvedTeamSeries.subBouts.length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {resolvedTeamSeries.subBouts.map((sb) => (
                            <span
                              key={sb.index}
                              title={`${sb.akaFighter || 'AKA'} vs ${sb.aoFighter || 'AO'} · ${sb.reason || ''}`}
                              className={`px-2 py-1 rounded-[7px] text-[10px] font-mono-tabular font-bold border ${
                                sb.winnerSide === 'aka'
                                  ? 'bg-[#C83E35]/15 border-[#C83E35]/40 text-[#C83E35] dark:text-[#FCA5A5]'
                                  : sb.winnerSide === 'ao'
                                    ? 'bg-[#2861CE]/15 border-[#2861CE]/40 text-[#2861CE] dark:text-[#93C5FD]'
                                    : 'bg-[#FFFFFF] dark:bg-[#0C0D10] border-[#D8D0C2] dark:border-[#262A33] text-[#716D65] dark:text-[#A8A298]'
                              }`}
                            >
                              #{sb.index}:{' '}
                              {sb.winnerSide === 'draw'
                                ? `Draw (${sb.akaScore}-${sb.aoScore})`
                                : `${sb.winnerSide?.toUpperCase()} (${sb.akaScore}-${sb.aoScore})`}
                            </span>
                          ))}
                          <span className="text-[10px] font-mono-tabular text-[#716D65] dark:text-[#9CA3AF] ml-1">
                            Total Pts: {akaTotalPoints} - {aoTotalPoints}
                          </span>
                        </div>

                        {!isCompleted && (
                          <button
                            type="button"
                            onClick={() => void handleUndoLastTeamSubBout()}
                            className="px-2 py-1 rounded-[7px] text-[10px] font-semibold text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35] dark:hover:text-[#F26B61] border border-[#D8D0C2] dark:border-[#262A33] bg-[#FFFFFF] dark:bg-[#0C0D10] transition-colors whitespace-nowrap"
                          >
                            Undo Last
                          </button>
                        )}
                      </div>
                    )}

                    {seriesCompleteTied && !isCompleted && (
                      <div className="rounded-[9px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D4AF37]/50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-[#6E531F] dark:text-[#DFBE76]">
                          Series Tied ({resolvedTeamSeries.akaTeamWins}-{resolvedTeamSeries.aoTeamWins}) · Cumulative Points: AKA {akaTotalPoints} – AO {aoTotalPoints}
                          {tiebreakLeader
                            ? ` (${tiebreakLeader.toUpperCase()} leads on points tiebreaker)`
                            : ' (Points tied — play a sudden-death extra bout!)'}
                        </span>
                        {tiebreakLeader && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleManualWinner(
                                tiebreakLeader,
                                `Team Kumite Tiebreaker (${akaTotalPoints}-${aoTotalPoints} pts)`,
                              )
                            }
                            className="px-2.5 py-1 rounded-[7px] bg-[#D4AF37] text-[#0C0D10] text-[11px] font-extrabold whitespace-nowrap"
                          >
                            Award {tiebreakLeader.toUpperCase()} (Pts Tiebreak)
                          </button>
                        )}
                      </div>
                    )}

                    {!isCompleted && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => void handleRecordTeamSubBout('aka')}
                            className="px-2.5 py-1.5 rounded-[8px] bg-[#C83E35] hover:bg-[#B0342C] text-white text-[11px] font-bold transition-colors"
                          >
                            {resolvedTeamSeries.akaActiveFighter
                              ? `AKA Win (${resolvedTeamSeries.akaActiveFighter.split(' ')[0]})`
                              : 'Record AKA Sub-Bout Win'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRecordTeamSubBout('draw')}
                            className="px-2.5 py-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#0C0D10] hover:bg-[#F1EDE4] dark:hover:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] text-[11px] font-semibold transition-colors"
                          >
                            Hikiwake (Draw)
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRecordTeamSubBout('ao')}
                            className="px-2.5 py-1.5 rounded-[8px] bg-[#2861CE] hover:bg-[#1F50B0] text-white text-[11px] font-bold transition-colors"
                          >
                            {resolvedTeamSeries.aoActiveFighter
                              ? `AO Win (${resolvedTeamSeries.aoActiveFighter.split(' ')[0]})`
                              : 'Record AO Sub-Bout Win'}
                          </button>
                        </div>

                        {clinchedSide && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleManualWinner(
                                clinchedSide,
                                `Team Kumite (${resolvedTeamSeries.akaTeamWins}-${resolvedTeamSeries.aoTeamWins})`,
                              )
                            }
                            className="px-3 py-1.5 rounded-[8px] bg-[#D4AF37] hover:bg-[#E2C153] text-[#0C0D10] text-xs font-extrabold transition-colors"
                          >
                            Declare {clinchedSide.toUpperCase()} Team Winner ({resolvedTeamSeries.akaTeamWins}-{resolvedTeamSeries.aoTeamWins})
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* HERO 3-COLUMN SCOREBOARD: AKA | CLOCK | AO */}
              <div className="grid md:grid-cols-[1fr_210px_1fr] gap-4 items-stretch">
                {/* AKA (RED) CARD */}
                <div
                  className={`rounded-2xl bg-[#FFFFFF] dark:bg-[#161616] border p-5 flex flex-col justify-between text-center transition-all ${
                    akaWon
                      ? 'border-[#B9954D] ring-2 ring-[#B9954D]/35'
                      : 'border-[#C83E35]/35'
                  }`}
                >
                  <div>
                    <div className="h-1.5 -mx-5 -mt-5 mb-4 rounded-t-2xl bg-[#C83E35]" />
                    <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#C83E35] dark:text-[#F26B61]">
                      <div className="flex items-center gap-2">
                        <span>AKA</span>
                        {akaWon && (
                          <span className="text-[11px] font-extrabold text-[#8A692B] dark:text-[#DFBE76]">
                            {isKikenResult ? 'WINNER · KIKEN' : isShikkakuResult ? 'WINNER · SHIKKAKU' : 'WINNER'}
                          </span>
                        )}
                        {aoWon && isKikenResult && (
                          <span className="text-[11px] font-bold text-[#9C6C22] dark:text-[#EAB354]">KIKEN</span>
                        )}
                        {aoWon && isShikkakuResult && (
                          <span className="text-[11px] font-bold text-[#C83E35] dark:text-[#F26B61]">DQ</span>
                        )}
                      </div>
                      {akaSenshu && (
                        <span
                          title="Senshu (First Unopposed Point)"
                          className="px-2 py-0.5 rounded bg-[#B9954D] text-white font-mono-tabular font-extrabold text-[11px]"
                        >
                          S
                        </span>
                      )}
                    </div>
                    <div className="text-xl lg:text-2xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] mt-2 truncate">
                      {activeEntry.bout.aka?.name}
                    </div>
                    <div className="text-xs text-[#716D65] dark:text-[#A8A298] truncate">
                      {activeEntry.bout.aka?.dojo}
                    </div>
                    {activeEntry.bout.aka?.teamMembers && activeEntry.bout.aka.teamMembers.length > 0 && (
                      <div className="mt-1 text-[11px] text-[#8A692B] dark:text-[#DFBE76] font-medium truncate">
                        {activeEntry.bout.aka.teamMembers.join(', ')}
                      </div>
                    )}

                    <div className="text-7xl lg:text-8xl font-black text-[#C83E35] dark:text-[#F26B61] font-mono-tabular my-5 leading-none">
                      {akaScore}
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="grid grid-cols-4 gap-1.5">
                      <button
                        type="button"
                        disabled={isCompleted || timerRunning}
                        onClick={() => handleScoreChange('aka', 3)}
                        className="py-2.5 rounded-[10px] bg-[#DC2626] hover:bg-[#B91C1C] disabled:opacity-40 text-white text-xs font-extrabold font-mono-tabular transition-colors"
                      >
                        +3
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted || timerRunning}
                        onClick={() => handleScoreChange('aka', 2)}
                        className="py-2.5 rounded-[10px] bg-[#DC2626]/20 hover:bg-[#DC2626]/30 border border-[#DC2626]/40 disabled:opacity-40 text-[#991B1B] dark:text-[#FCA5A5] text-xs font-extrabold font-mono-tabular transition-colors"
                      >
                        +2
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted || timerRunning}
                        onClick={() => handleScoreChange('aka', 1)}
                        className="py-2.5 rounded-[10px] bg-[#DC2626]/10 hover:bg-[#DC2626]/20 border border-[#DC2626]/30 disabled:opacity-40 text-[#991B1B] dark:text-[#FECACA] text-xs font-extrabold font-mono-tabular transition-colors"
                      >
                        +1
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted || timerRunning || akaScore === 0}
                        onClick={() => handleScoreChange('aka', -1)}
                        title="Subtract 1 point"
                        className="py-2.5 rounded-[10px] bg-[#F1EDE4] dark:bg-[#1C1F26] hover:bg-[#E8E2D8] dark:hover:bg-[#242933] disabled:opacity-40 text-[#27251F] dark:text-[#E5E7EB] text-xs font-bold font-mono-tabular border border-[#D8D0C2] dark:border-[#262A33] transition-colors"
                      >
                        -1
                      </button>
                    </div>

                    <div className="flex items-center justify-center gap-1 pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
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
                          className={`w-8 h-7 rounded-md flex items-center justify-center text-[11px] font-mono-tabular font-bold border transition-colors disabled:opacity-50 ${getPenaltyStyle(
                            idx,
                            akaPenalties,
                            true,
                          )}`}
                        >
                          {label}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() => handleToggleSenshu('aka')}
                        title="Toggle AKA Senshu"
                        className={`ml-1 px-2 h-7 rounded-md text-[11px] font-bold border transition-colors disabled:opacity-40 ${
                          akaSenshu
                            ? 'bg-[#B9954D] text-white border-[#A7833D]'
                            : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#716D65] dark:text-[#A8A298] border-[#D8D0C2] dark:border-[#302D28] hover:border-[#B9954D]'
                        }`}
                      >
                        S
                      </button>
                    </div>

                    {activeReview?.status === 'reviewing' && activeReview.side === 'aka' && (
                      <div className="flex items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleResolveVr('aka', 'upheld')}
                          className="px-2.5 py-1.5 rounded-[8px] text-xs font-bold bg-[#32835C] text-white hover:bg-[#296D4C]"
                        >
                          Confirm VR
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolveVr('aka', 'rejected')}
                          className="px-2.5 py-1.5 rounded-[8px] text-xs font-bold bg-[#C83E35] text-white hover:bg-[#A6322A]"
                        >
                          Overturn
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* CENTER CLOCK COLUMN */}
                <div className="rounded-2xl bg-[#F7F4ED] dark:bg-[#0B0C0E] border border-[#E8E2D8] dark:border-[#22201D] p-4 flex flex-col items-center justify-center text-center gap-4">
                  <div>
                    <div className="text-[11px] font-semibold text-[#716D65] dark:text-[#A8A298]">
                      Match Clock
                    </div>
                    <div
                      className={`text-5xl lg:text-6xl font-black font-mono-tabular tracking-tight leading-none mt-1.5 ${
                        isInAtoshiBaraku
                          ? 'text-[#9C6C22] dark:text-[#EAB354]'
                          : remainingSeconds === 0
                            ? 'text-[#C83E35] dark:text-[#F26B61]'
                            : 'text-[#27251F] dark:text-[#F5F2EB]'
                      }`}
                    >
                      {mins}:{secs}
                    </div>
                    {atoshiBarakuSeconds > 0 && (
                      <div
                        className={`text-xs font-mono-tabular mt-1.5 ${
                          isInAtoshiBaraku
                            ? 'text-[#9C6C22] dark:text-[#EAB354] font-bold'
                            : 'text-[#716D65] dark:text-[#A8A298]'
                        }`}
                      >
                        {isInAtoshiBaraku
                          ? 'Atoshi Baraku'
                          : remainingSeconds === 0
                            ? 'Sore Made'
                            : `Atoshi in ${abMins}:${abSecs}`}
                      </div>
                    )}
                  </div>

                  <div className="w-full space-y-2">
                    {!timerRunning ? (
                      <button
                        type="button"
                        disabled={isCompleted || remainingSeconds === 0}
                        onClick={handleStartTimer}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-3 text-sm font-extrabold text-white bg-[#32835C] hover:bg-[#296D4C] disabled:opacity-40 rounded-[12px] transition-colors whitespace-nowrap"
                      >
                        <Play className="w-4 h-4" aria-hidden="true" />
                        {hasStartedOnce ? 'Tsuzukete' : 'Hajime'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handlePauseTimer()}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-3 text-sm font-extrabold text-white bg-[#C83E35] hover:bg-[#B2332B] rounded-[12px] transition-colors whitespace-nowrap"
                      >
                        <Pause className="w-4 h-4" aria-hidden="true" />
                        Yame
                      </button>
                    )}

                    <div className="grid grid-cols-2 gap-1.5">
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
                        className="px-2.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] disabled:opacity-40 border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap"
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() => setMedicalMenuOpen((prev) => !prev)}
                        title="WKF 3-Minute Medical Timeout"
                        className={`inline-flex items-center justify-center gap-1 px-2.5 py-2 text-xs font-semibold rounded-[10px] border transition-colors whitespace-nowrap disabled:opacity-40 ${
                          medicalExpiredAlert
                            ? 'bg-[#FCEEEC] dark:bg-[#241010] border-[#C83E35] text-[#C83E35] dark:text-[#F26B61]'
                            : activeMedicalSide || medicalMenuOpen
                              ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] text-[#8A692B] dark:text-[#DFBE76]'
                              : 'bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border-[#D8D0C2] dark:border-[#302D28] text-[#9C6C22] dark:text-[#EAB354]'
                        }`}
                      >
                        <HeartPulse className="w-3.5 h-3.5" aria-hidden="true" />
                        {activeMedicalSide
                          ? (() => {
                              const sec = activeMedicalSide === 'aka' ? akaMedicalSeconds : aoMedicalSeconds;
                              return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
                            })()
                          : 'Med'}
                      </button>
                    </div>

                    {!isCompleted && (
                      <button
                        type="button"
                        onClick={() => void handleCompleteBout()}
                        title="Complete bout using current score/tie-breaker (or open Hantei if tied) [C]"
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-extrabold text-[#0A0A0A] bg-[#B9954D] hover:bg-[#C9A45A] rounded-[10px] transition-colors whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        {akaScore > aoScore
                          ? 'Finish · AKA'
                          : aoScore > akaScore
                            ? 'Finish · AO'
                            : akaSenshu
                              ? 'Finish · AKA (S)'
                              : aoSenshu
                                ? 'Finish · AO (S)'
                                : 'Complete Bout'}
                      </button>
                    )}
                  </div>
                </div>

                {/* AO (BLUE) CARD */}
                <div
                  className={`rounded-2xl bg-[#FFFFFF] dark:bg-[#161616] border p-5 flex flex-col justify-between text-center transition-all ${
                    aoWon
                      ? 'border-[#B9954D] ring-2 ring-[#B9954D]/35'
                      : 'border-[#2861CE]/35'
                  }`}
                >
                  <div>
                    <div className="h-1.5 -mx-5 -mt-5 mb-4 rounded-t-2xl bg-[#2861CE]" />
                    <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#2861CE] dark:text-[#6CA2FF]">
                      <div className="flex items-center gap-2">
                        <span>AO</span>
                        {aoWon && (
                          <span className="text-[11px] font-extrabold text-[#8A692B] dark:text-[#DFBE76]">
                            {isKikenResult ? 'WINNER · KIKEN' : isShikkakuResult ? 'WINNER · SHIKKAKU' : 'WINNER'}
                          </span>
                        )}
                        {akaWon && isKikenResult && (
                          <span className="text-[11px] font-bold text-[#9C6C22] dark:text-[#EAB354]">KIKEN</span>
                        )}
                        {akaWon && isShikkakuResult && (
                          <span className="text-[11px] font-bold text-[#C83E35] dark:text-[#F26B61]">DQ</span>
                        )}
                      </div>
                      {aoSenshu && (
                        <span
                          title="Senshu (First Unopposed Point)"
                          className="px-2 py-0.5 rounded bg-[#B9954D] text-white font-mono-tabular font-extrabold text-[11px]"
                        >
                          S
                        </span>
                      )}
                    </div>
                    <div className="text-xl lg:text-2xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] mt-2 truncate">
                      {activeEntry.bout.ao?.name}
                    </div>
                    <div className="text-xs text-[#716D65] dark:text-[#A8A298] truncate">
                      {activeEntry.bout.ao?.dojo}
                    </div>
                    {activeEntry.bout.ao?.teamMembers && activeEntry.bout.ao.teamMembers.length > 0 && (
                      <div className="mt-1 text-[11px] text-[#4776AD] dark:text-[#93C5FD] font-medium truncate">
                        {activeEntry.bout.ao.teamMembers.join(', ')}
                      </div>
                    )}

                    <div className="text-7xl lg:text-8xl font-black text-[#2861CE] dark:text-[#6CA2FF] font-mono-tabular my-5 leading-none">
                      {aoScore}
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="grid grid-cols-4 gap-1.5">
                      <button
                        type="button"
                        disabled={isCompleted || timerRunning}
                        onClick={() => handleScoreChange('ao', 3)}
                        className="py-2.5 rounded-[10px] bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-40 text-white text-xs font-extrabold font-mono-tabular transition-colors"
                      >
                        +3
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted || timerRunning}
                        onClick={() => handleScoreChange('ao', 2)}
                        className="py-2.5 rounded-[10px] bg-[#2563EB]/20 hover:bg-[#2563EB]/30 border border-[#2563EB]/40 disabled:opacity-40 text-[#1E40AF] dark:text-[#93C5FD] text-xs font-extrabold font-mono-tabular transition-colors"
                      >
                        +2
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted || timerRunning}
                        onClick={() => handleScoreChange('ao', 1)}
                        className="py-2.5 rounded-[10px] bg-[#2563EB]/10 hover:bg-[#2563EB]/20 border border-[#2563EB]/30 disabled:opacity-40 text-[#1E40AF] dark:text-[#BFDBFE] text-xs font-extrabold font-mono-tabular transition-colors"
                      >
                        +1
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted || timerRunning || aoScore === 0}
                        onClick={() => handleScoreChange('ao', -1)}
                        title="Subtract 1 point"
                        className="py-2.5 rounded-[10px] bg-[#F1EDE4] dark:bg-[#1C1F26] hover:bg-[#E8E2D8] dark:hover:bg-[#242933] disabled:opacity-40 text-[#27251F] dark:text-[#E5E7EB] text-xs font-bold font-mono-tabular border border-[#D8D0C2] dark:border-[#262A33] transition-colors"
                      >
                        -1
                      </button>
                    </div>

                    <div className="flex items-center justify-center gap-1 pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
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
                          className={`w-8 h-7 rounded-md flex items-center justify-center text-[11px] font-mono-tabular font-bold border transition-colors disabled:opacity-50 ${getPenaltyStyle(
                            idx,
                            aoPenalties,
                            false,
                          )}`}
                        >
                          {label}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() => handleToggleSenshu('ao')}
                        title="Toggle AO Senshu"
                        className={`ml-1 px-2 h-7 rounded-md text-[11px] font-bold border transition-colors disabled:opacity-40 ${
                          aoSenshu
                            ? 'bg-[#B9954D] text-white border-[#A7833D]'
                            : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#716D65] dark:text-[#A8A298] border-[#D8D0C2] dark:border-[#302D28] hover:border-[#B9954D]'
                        }`}
                      >
                        S
                      </button>
                    </div>

                    {activeReview?.status === 'reviewing' && activeReview.side === 'ao' && (
                      <div className="flex items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleResolveVr('ao', 'upheld')}
                          className="px-2.5 py-1.5 rounded-[8px] text-xs font-bold bg-[#32835C] text-white hover:bg-[#296D4C]"
                        >
                          Confirm VR
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResolveVr('ao', 'rejected')}
                          className="px-2.5 py-1.5 rounded-[8px] text-xs font-bold bg-[#C83E35] text-white hover:bg-[#A6322A]"
                        >
                          Overturn
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* COMPACT MEDICAL POPOVER ROW (ONLY SHOWN WHEN MEDICAL BUTTON IS TOGGLED OR EXPIRED) */}
              {(medicalMenuOpen || medicalExpiredAlert) && !isCompleted && (
                <div className="rounded-xl bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/45 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
                  {medicalExpiredAlert ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 w-full text-xs text-[#C83E35] dark:text-[#F26B61]">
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
                          className="px-2.5 py-1 rounded-lg bg-[#B9954D] hover:bg-[#A7833D] text-white font-extrabold"
                        >
                          {medicalExpiredAlert === 'aka' ? 'AO' : 'AKA'} Wins (Kiken)
                        </button>
                        <button
                          type="button"
                          onClick={handleClearMedicalTimer}
                          className="px-2 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298] font-semibold"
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
                                  isRed ? 'text-[#C83E35] dark:text-[#F26B61]' : 'text-[#2861CE] dark:text-[#6CA2FF]'
                                }`}
                              >
                                {side.toUpperCase()} {mStr}:{sStr}
                              </span>
                              {isThisRunning ? (
                                <button
                                  type="button"
                                  onClick={handlePauseMedicalTimer}
                                  className="px-2 py-1 rounded-lg bg-[#C28A35] hover:bg-[#A87528] text-white text-[11px] font-extrabold"
                                >
                                  Pause
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={sec === 0}
                                  onClick={() => handleStartMedicalTimer(side)}
                                  className="px-2 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] border border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] text-[11px] font-bold disabled:opacity-40"
                                >
                                  {sec < 180 ? 'Resume' : 'Start 3:00'}
                                </button>
                              )}
                              {sec < 180 && (
                                <button
                                  type="button"
                                  onClick={() => handleResetMedicalClock(side)}
                                  className="px-2 py-1 rounded-lg bg-[#F7F4ED] dark:bg-[#000000] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298] text-[11px]"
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
                            className="px-2.5 py-1 rounded-lg bg-[#32835C] hover:bg-[#296D4C] text-white text-[11px] font-bold"
                          >
                            Cleared · Resume
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setMedicalMenuOpen(false)}
                          aria-label="Close medical controls"
                          className="p-1 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] rounded"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* SEPARATE COLLAPSIBLE PANELS FOR SECONDARY CONTROLS */}
              <div className="pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 p-1 bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] flex-wrap">
                    {(
                      [
                        { id: 'calls', label: 'Decisions & Penalties' },
                        { id: 'rules', label: 'Clock & Rules' },
                        ...(appSettings.voiceCommandsEnabled ? [{ id: 'tts' as const, label: 'JP Calls' }] : []),
                        { id: 'tools', label: 'Broadcast & Tools' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setUtilityTab((cur) => (cur === tab.id ? null : tab.id))}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-[8px] transition-colors whitespace-nowrap ${
                          utilityTab === tab.id
                            ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] shadow-sm'
                            : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  {utilityTab && (
                    <button
                      type="button"
                      onClick={() => setUtilityTab(null)}
                      className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
                    >
                      Hide Panel
                    </button>
                  )}
                </div>

                {/* PANEL 1: DECISIONS, KIKEN, SHIKKAKU, VR CARDS, HANTEI */}
                {utilityTab === 'calls' && (
                  <div className="rounded-[12px] bg-[#F7F4ED] dark:bg-[#0B0C0E] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() => handleManualWinner('aka', 'Referee Decision')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#C83E35] hover:bg-[#B2332B] disabled:opacity-40 rounded-[10px] transition-colors whitespace-nowrap"
                      >
                        <Award className="w-3.5 h-3.5" aria-hidden="true" />
                        AKA Wins
                      </button>
                      <button
                        type="button"
                        disabled={isCompleted}
                        onClick={() => handleManualWinner('ao', 'Referee Decision')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#2861CE] hover:bg-[#2050AE] disabled:opacity-40 rounded-[10px] transition-colors whitespace-nowrap"
                      >
                        <Award className="w-3.5 h-3.5" aria-hidden="true" />
                        AO Wins
                      </button>
                      {!isCompleted && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleStartKumiteRound2()}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] hover:bg-[#3A372F] dark:hover:bg-[#C9A45A] rounded-[10px] transition-colors whitespace-nowrap"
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
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#8A692B] dark:text-[#DFBE76] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#B9954D]/45 rounded-[10px] transition-colors whitespace-nowrap"
                          >
                            <Award className="w-3.5 h-3.5" aria-hidden="true" />
                            Hantei Panel
                          </button>
                        </>
                      )}
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3 pt-3 border-t border-[#E8E2D8] dark:border-[#1B1A17]">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[#C83E35] dark:text-[#F26B61] w-9">AKA</span>
                        <button
                          type="button"
                          disabled={isCompleted}
                          onClick={() => void handleManualWinner('ao', 'Kiken (AKA Withdrawal)')}
                          className="px-2.5 py-1.5 rounded-[8px] text-xs font-bold bg-[#F5F0E5] dark:bg-[#1C1810] text-[#9C6C22] dark:text-[#EAB354] border border-[#C28A35]/40 disabled:opacity-40"
                        >
                          Kiken
                        </button>
                        <button
                          type="button"
                          disabled={isCompleted}
                          onClick={() => void handleManualWinner('ao', 'Shikkaku (AKA Disqualified)')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] text-xs font-bold bg-[#FCEEEC] dark:bg-[#241010] text-[#C83E35] dark:text-[#F26B61] border border-[#C83E35]/35 disabled:opacity-40"
                        >
                          <ShieldX className="w-3 h-3" aria-hidden="true" />
                          Shikkaku
                        </button>
                        {akaVrCard ? (
                          <button
                            type="button"
                            disabled={isCompleted}
                            onClick={() => handleStartBroadcastVr('aka')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] text-xs font-bold bg-[#EBF5F0] dark:bg-[#0E2118] text-[#296D4C] dark:text-[#5AD197] border border-[#32835C]/35 disabled:opacity-40"
                          >
                            <Video className="w-3 h-3" aria-hidden="true" />
                            VR Review
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isCompleted}
                            onClick={() => setAkaVrCard(true)}
                            className="px-2.5 py-1.5 rounded-[8px] text-xs font-semibold bg-[#FFFFFF] dark:bg-[#161616] text-[#A09A90] border border-[#E8E2D8] dark:border-[#22201D] line-through disabled:opacity-40"
                          >
                            VR Used
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-[#2861CE] dark:text-[#6CA2FF] w-9">AO</span>
                        <button
                          type="button"
                          disabled={isCompleted}
                          onClick={() => void handleManualWinner('aka', 'Kiken (AO Withdrawal)')}
                          className="px-2.5 py-1.5 rounded-[8px] text-xs font-bold bg-[#F5F0E5] dark:bg-[#1C1810] text-[#9C6C22] dark:text-[#EAB354] border border-[#C28A35]/40 disabled:opacity-40"
                        >
                          Kiken
                        </button>
                        <button
                          type="button"
                          disabled={isCompleted}
                          onClick={() => void handleManualWinner('aka', 'Shikkaku (AO Disqualified)')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] text-xs font-bold bg-[#FCEEEC] dark:bg-[#241010] text-[#C83E35] dark:text-[#F26B61] border border-[#C83E35]/35 disabled:opacity-40"
                        >
                          <ShieldX className="w-3 h-3" aria-hidden="true" />
                          Shikkaku
                        </button>
                        {aoVrCard ? (
                          <button
                            type="button"
                            disabled={isCompleted}
                            onClick={() => handleStartBroadcastVr('ao')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] text-xs font-bold bg-[#EBF5F0] dark:bg-[#0E2118] text-[#296D4C] dark:text-[#5AD197] border border-[#32835C]/35 disabled:opacity-40"
                          >
                            <Video className="w-3 h-3" aria-hidden="true" />
                            VR Review
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isCompleted}
                            onClick={() => setAoVrCard(true)}
                            className="px-2.5 py-1.5 rounded-[8px] text-xs font-semibold bg-[#FFFFFF] dark:bg-[#161616] text-[#A09A90] border border-[#E8E2D8] dark:border-[#22201D] line-through disabled:opacity-40"
                          >
                            VR Used
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* PANEL 2: CLOCK DURATION, POINT GAP, ATOSHI BARAKU & RESET BOUT */}
                {utilityTab === 'rules' && (
                  <div className="rounded-[12px] bg-[#F7F4ED] dark:bg-[#0B0C0E] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298]">Bout Duration</span>
                      <div className="flex items-center gap-2 flex-wrap">
                        <div className="flex items-center gap-0.5 p-0.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px]">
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
                              className={`px-2.5 py-1 text-xs font-mono-tabular font-semibold rounded-[8px] transition-colors disabled:opacity-50 ${
                                durationSeconds === preset.sec
                                  ? 'bg-[#B9954D] text-[#0A0A0A]'
                                  : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                        <form
                          onSubmit={handleApplyCustomTime}
                          className="flex items-center gap-1 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] px-2 py-1"
                        >
                          <input
                            type="number"
                            min={0}
                            max={59}
                            disabled={timerRunning || isCompleted}
                            aria-label="Custom minutes"
                            value={customMinutes}
                            onChange={(e) => setCustomMinutes(e.target.value)}
                            className="w-9 px-1 py-0.5 text-xs font-mono-tabular text-center bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] rounded-[6px] text-[#27251F] dark:text-[#F5F2EB] disabled:opacity-40"
                          />
                          <span className="text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298]">:</span>
                          <input
                            type="number"
                            min={0}
                            max={59}
                            disabled={timerRunning || isCompleted}
                            aria-label="Custom seconds"
                            value={customSeconds}
                            onChange={(e) => setCustomSeconds(e.target.value)}
                            className="w-9 px-1 py-0.5 text-xs font-mono-tabular text-center bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] rounded-[6px] text-[#27251F] dark:text-[#F5F2EB] disabled:opacity-40"
                          />
                          <button
                            type="submit"
                            disabled={timerRunning || isCompleted}
                            className="px-2 py-0.5 text-[11px] font-semibold text-white bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] disabled:opacity-40 rounded-[6px]"
                          >
                            Set
                          </button>
                        </form>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4 pt-3 border-t border-[#E8E2D8] dark:border-[#1B1A17]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298]">Point Gap</span>
                        <div className="flex items-center gap-1.5">
                          <div className="flex items-center gap-0.5 p-0.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px]">
                            {[6, 8, 10, 0].map((val) => (
                              <button
                                key={val}
                                type="button"
                                disabled={isCompleted}
                                onClick={() => void handlePointGapUpdate(val)}
                                className={`px-2 py-1 text-xs font-mono-tabular font-semibold rounded-[8px] transition-colors disabled:opacity-40 ${
                                  pointGap === val
                                    ? 'bg-[#2861CE] text-white'
                                    : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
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
                              if (!Number.isNaN(parsed)) void handlePointGapUpdate(parsed);
                            }}
                            className="w-12 px-1.5 py-1 text-xs font-mono-tabular text-center bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB] disabled:opacity-40"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298]">Atoshi Baraku</span>
                        <div className="flex items-center gap-1.5">
                          <div className="flex items-center gap-0.5 p-0.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px]">
                            {[10, 15, 20, 30, 0].map((sec) => (
                              <button
                                key={sec}
                                type="button"
                                disabled={isCompleted}
                                onClick={() => void handleAtoshiBarakuUpdate(sec)}
                                className={`px-2 py-1 text-xs font-mono-tabular font-semibold rounded-[8px] transition-colors disabled:opacity-40 ${
                                  atoshiBarakuSeconds === sec
                                    ? 'bg-[#B9954D] text-[#0A0A0A]'
                                    : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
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
                            className="p-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
                          >
                            <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-[#E8E2D8] dark:border-[#1B1A17] flex justify-end">
                      <button
                        type="button"
                        onClick={handleResetClockAndScores}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#C83E35] dark:text-[#F26B61] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#FCEEEC] dark:hover:bg-[#241010] border border-[#C83E35]/35 rounded-[10px] transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                        Reset Clock & Scores
                      </button>
                    </div>
                  </div>
                )}

                {/* PANEL 3: FAST JAPANESE WKF TTS SOUNDBOARD & MIC SETUP */}
                {utilityTab === 'tts' && appSettings.voiceCommandsEnabled && (
                  <div className="rounded-[12px] bg-[#F7F4ED] dark:bg-[#0B0C0E] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3">
                    <VoiceMicSetupPanel
                      compact
                      selectedMicId={appSettings.selectedMicId}
                      locale={appSettings.voiceControlLocale}
                      engineMode={appSettings.voiceEngineMode}
                      micLevel={micLevel}
                      micActiveLabel={micActiveLabel}
                      micFellBack={micFellBack}
                      isListening={voiceStatus === 'listening'}
                      trainingCommandId={trainingCommandId}
                      trainingNotice={trainingNotice}
                      onSelectMic={(deviceId) => {
                        const nextSettings = { ...appSettings, selectedMicId: deviceId };
                        setAppSettings(nextSettings);
                        saveAppSettings(nextSettings);
                      }}
                      onSelectLocale={(nextLocale) => {
                        const nextSettings = { ...appSettings, voiceControlLocale: nextLocale };
                        setAppSettings(nextSettings);
                        saveAppSettings(nextSettings);
                      }}
                      onSelectEngineMode={(nextMode) => {
                        const nextSettings = { ...appSettings, voiceEngineMode: nextMode };
                        setAppSettings(nextSettings);
                        saveAppSettings(nextSettings);
                      }}
                      onStartTraining={
                        voiceControlOn
                          ? (cmdId) => {
                              setTrainingNotice(null);
                              setTrainingCommandId(cmdId);
                              localDspRef.current?.startTraining(cmdId);
                            }
                          : undefined
                      }
                      onCancelTraining={() => {
                        setTrainingCommandId(null);
                        localDspRef.current?.cancelTraining();
                      }}
                      onTemplatesChanged={() => {
                        localDspRef.current?.reloadTemplates();
                      }}
                    />
                    <div className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298] pt-1">
                      Fast WKF Japanese Referee Calls
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {[
                        'Shobu Hajime',
                        'Tsuzukete Hajime',
                        'Hajime',
                        'Yame',
                        'Atoshi Baraku',
                        'Sore Made',
                        'Aka Ippon',
                        'Ao Ippon',
                        'Aka Waza-ari',
                        'Ao Waza-ari',
                        'Aka Yuko',
                        'Ao Yuko',
                        'Senshu',
                        'Torimasen',
                        'Hantei',
                        'Kiken',
                        'Aka no Kachi',
                        'Ao no Kachi',
                      ].map((cmd) => (
                        <button
                          key={cmd}
                          type="button"
                          onClick={() => speakRefereeCommand(cmd, ttsEnabled)}
                          className="px-3 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] transition-colors whitespace-nowrap"
                        >
                          {cmd}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* PANEL 4: BROADCAST, QR, REPLAY, TIMELINE, SHORTCUTS (NON-ESSENTIAL DURING MATCH) */}
                {utilityTab === 'tools' && (
                  <div className="rounded-[12px] bg-[#F7F4ED] dark:bg-[#0B0C0E] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setKumiteArenaOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#4776AD] dark:text-[#75ACE8] bg-[#FFFFFF] dark:bg-[#161616] border border-[#4776AD]/40 rounded-[10px] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] whitespace-nowrap"
                      >
                        <Monitor className="w-3.5 h-3.5" aria-hidden="true" />
                        Arena Display (TV)
                      </button>

                      <a
                        href={getArenaSpectatorHref()}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          e.preventDefault();
                          openArenaSpectatorWindow();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] whitespace-nowrap"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                        Spectator TV
                      </a>

                      <button
                        type="button"
                        onClick={() => onOpenBroadcastOverlay?.(activeEntry?.bracket.tatami ?? null)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D4AF37] whitespace-nowrap"
                      >
                        <Tv className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D4AF37]" aria-hidden="true" />
                        OBS Overlay
                      </button>

                      {appSettings.coachQrEnabled && (
                        <button
                          type="button"
                          onClick={() => onOpenCoachQr?.(activeEntry?.bracket.tatami ?? null)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] whitespace-nowrap"
                        >
                          <QrCode className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                          Coach QR
                        </button>
                      )}

                      {appSettings.judgeKeypadsEnabled && (
                        <button
                          type="button"
                          onClick={() => onOpenJudgeQr?.(activeEntry?.bracket.tatami ?? null)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] whitespace-nowrap"
                        >
                          <Tablet className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                          Judge QR
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          announceBoutMatchup(
                            activeEntry.bout,
                            activeEntry.bracket.divisionName,
                            activeEntry.bracket.tatami,
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/45 rounded-[10px] whitespace-nowrap"
                      >
                        <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Call Out (IN)
                      </button>

                      <button
                        type="button"
                        onClick={() => handleTriggerWalkout(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#8A692B] dark:text-[#DFBE76] bg-[#FFFFFF] dark:bg-[#161616] border border-[#B9954D]/45 rounded-[10px] whitespace-nowrap"
                      >
                        <Clapperboard className="w-3.5 h-3.5" aria-hidden="true" />
                        Match Intro (W)
                      </button>

                      {appSettings.videoReplayEnabled && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              replayBuffer.cameraActive
                                ? replayBuffer.stopCamera()
                                : void replayBuffer.startCamera()
                            }
                            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border whitespace-nowrap ${
                              replayBuffer.cameraActive
                                ? 'bg-[#32835C]/12 border-[#32835C]/40 text-[#32835C] dark:text-[#4BC489]'
                                : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
                            }`}
                          >
                            {replayBuffer.cameraActive ? (
                              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <CameraOff className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            {replayBuffer.cameraActive
                              ? `Cam (${replayBuffer.bufferSeconds.toFixed(1)}s)`
                              : 'Arm Cam'}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenReplay(null)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] whitespace-nowrap"
                          >
                            <Video className="w-3.5 h-3.5 text-[#B9954D]" aria-hidden="true" />
                            Replay (V)
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => setTimelineModalOpen(true)}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border whitespace-nowrap ${
                          officialSignOff
                            ? 'bg-[#32835C]/12 border-[#32835C]/40 text-[#32835C] dark:text-[#4BC489]'
                            : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB]'
                        }`}
                      >
                        {officialSignOff ? (
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <FileSignature className="w-3.5 h-3.5 text-[#4776AD]" aria-hidden="true" />
                        )}
                        {officialSignOff
                          ? officialSignOff.signatureDataUrl
                            ? `Signed (${boutTimeline.length})`
                            : `Locked (${boutTimeline.length})`
                          : `Timeline${boutTimeline.length > 0 ? ` (${boutTimeline.length})` : ''}`}
                      </button>

                      <button
                        type="button"
                        disabled={manualUpdatingBout}
                        onClick={() => void handleManualBackupUpdate()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 text-[#32835C] ${manualUpdatingBout ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        {manualUpdatingBout ? 'Saving...' : manualUpdatedRecently ? 'Saved' : 'Sync Bout'}
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowShortcutsModal(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] border bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] whitespace-nowrap"
                      >
                        <Keyboard className="w-3.5 h-3.5 text-[#B9954D]" aria-hidden="true" />
                        Shortcuts (?)
                      </button>
                    </div>

                    <div className="pt-2.5 border-t border-[#E8E2D8] dark:border-[#1B1A17] text-[11px] text-[#716D65] dark:text-[#A8A298] font-mono-tabular flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="text-[#C83E35] dark:text-[#F26B61]">
                        AKA: [1/2/3] +1/+2/+3 · [Q] -1 · [A/Z] Pen · [S] Senshu
                      </span>
                      <span>[Space] Hajime/Yame · [R] Reset · [C] Complete · [H] Hantei</span>
                      <span className="text-[#2861CE] dark:text-[#6CA2FF]">
                        AO: [8/9/0] +1/+2/+3 · [P] -1 · [K/M] Pen · [L] Senshu
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-16 text-center shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
              <ShieldAlert className="w-10 h-10 text-[#A09A90] dark:text-[#787268] mx-auto mb-3" aria-hidden="true" />
              <h2 className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">No Kumite bout loaded</h2>
              <p className="text-sm text-[#716D65] dark:text-[#A8A298] mt-1 max-w-md mx-auto">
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
            <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4">
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="hantei-modal-title"
                className="w-full max-w-lg rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_24px_60px_rgba(39,37,31,0.16)] max-h-[92vh] overflow-y-auto scrollbar-thin"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 id="hantei-modal-title" className="text-lg font-bold text-[#27251F] dark:text-[#F5F2EB]">
                      Hantei Panel · 4 Judges + Shushin
                    </h2>
                    <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-1 leading-relaxed">
                      Bout {activeEntry.bout.number} ({akaScore} - {aoScore}). Enter each panel official&apos;s flag/vote; majority (3+ of 5) automatically decides the winner.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowHanteiModal(false)}
                    aria-label="Close Hantei panel"
                    className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] rounded-lg transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {(appSettings.judgeKeypadsEnabled || judgeHanteiVotes.length > 0) && (
                  <div className="mt-3 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/45 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#8A692B] dark:text-[#DFBE76] font-semibold">
                      Tablet Votes Received:{' '}
                      <strong className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB]">
                        {
                          judgeHanteiVotes.filter(
                            (v) =>
                              (!v.boutId ||
                                v.boutId.startsWith('mat_') ||
                                v.boutId === activeEntry.bout.id) &&
                              (!activeEntry.bracket.tatami ||
                                normalizeMatNumber(v.tatami) ===
                                  normalizeMatNumber(activeEntry.bracket.tatami)),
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
                            (!v.boutId ||
                              v.boutId.startsWith('mat_') ||
                              v.boutId === activeEntry.bout.id) &&
                            (!activeEntry.bracket.tatami ||
                              normalizeMatNumber(v.tatami) ===
                                normalizeMatNumber(activeEntry.bracket.tatami))
                          ) {
                            synced[v.judgeSlot - 1] = v.side;
                          }
                        }
                        setHanteiVotes(synced);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] hover:bg-[#3A372F] dark:hover:bg-[#C9A45A] text-white font-bold text-[11px] transition-colors"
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
                        ? 'bg-[#FCEEEC] dark:bg-[#241010] border-[#C83E35] ring-1 ring-[#C83E35]/40'
                        : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#C83E35]/35'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-extrabold text-[#C83E35] dark:text-[#F26B61]">AKA (Red)</div>
                      <div className="text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] truncate">
                        {activeEntry.bout.aka?.name}
                      </div>
                    </div>
                    <span className="text-2xl font-extrabold font-mono-tabular text-[#C83E35] dark:text-[#F26B61] pl-2">
                      {akaHanteiCount}
                    </span>
                  </div>

                  <div
                    className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between ${
                      hanteiWinner === 'ao'
                        ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#2861CE] ring-1 ring-[#2861CE]/40'
                        : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#2861CE]/35'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-extrabold text-[#2861CE] dark:text-[#6CA2FF]">AO (Blue)</div>
                      <div className="text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] truncate">
                        {activeEntry.bout.ao?.name}
                      </div>
                    </div>
                    <span className="text-2xl font-extrabold font-mono-tabular text-[#2861CE] dark:text-[#6CA2FF] pl-2">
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
                        className={`flex items-center justify-between gap-3 px-3 py-2 rounded-[10px] border ${
                          isShushin
                            ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]/50'
                            : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#E8E2D8] dark:border-[#22201D]'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xs font-extrabold font-mono-tabular ${
                              isShushin ? 'text-[#8A692B] dark:text-[#DFBE76]' : 'text-[#27251F] dark:text-[#F5F2EB]'
                            }`}
                          >
                            {roleLabel}
                          </span>
                          {isShushin && (
                            <span className="text-[10px] font-semibold text-[#9C6C22] dark:text-[#EAB354]">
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
                            className={`py-1.5 rounded-lg text-xs font-bold transition-all ${
                              vote === 'aka'
                                ? 'bg-[#C83E35] text-white ring-2 ring-[#C83E35]/40'
                                : 'bg-[#FCEEEC] dark:bg-[#241010] text-[#C83E35] dark:text-[#F26B61] hover:bg-[#F9DDD9] dark:hover:bg-[#331616] border border-[#C83E35]/30'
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
                            className={`py-1.5 rounded-lg text-xs font-bold transition-all ${
                              vote === 'ao'
                                ? 'bg-[#2861CE] text-white ring-2 ring-[#2861CE]/40'
                                : 'bg-[#EDF3FC] dark:bg-[#0E1A2E] text-[#2861CE] dark:text-[#6CA2FF] hover:bg-[#DCE7F9] dark:hover:bg-[#152542] border border-[#2861CE]/30'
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
                <div className="mt-4 rounded-[10px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] px-3.5 py-2.5 flex items-center justify-between text-xs">
                  <span className="text-[#716D65] dark:text-[#A8A298]">
                    Votes Cast: <strong className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB]">{castCount}/5</strong>
                  </span>
                  {hanteiWinner ? (
                    <span
                      className={`font-extrabold ${
                        hanteiWinner === 'aka' ? 'text-[#C83E35] dark:text-[#F26B61]' : 'text-[#2861CE] dark:text-[#6CA2FF]'
                      }`}
                    >
                      Winner: {hanteiWinner.toUpperCase()} ({akaHanteiCount} - {aoHanteiCount})
                    </span>
                  ) : (
                    <span className="text-[#716D65] dark:text-[#A8A298]">Select all 5 votes (or 3+ majority)</span>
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
                    className={`flex-1 px-4 py-2.5 rounded-[10px] text-sm font-extrabold text-white transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                      hanteiWinner === 'aka'
                        ? 'bg-[#C83E35] hover:bg-[#B2332B]'
                        : hanteiWinner === 'ao'
                          ? 'bg-[#2861CE] hover:bg-[#2050AE]'
                          : 'bg-[#32835C]'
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
                    className="px-3 py-2.5 rounded-[10px] text-xs font-semibold text-[#716D65] dark:text-[#A8A298] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28]"
                  >
                    Clear
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void handleStartKumiteRound2()}
                  className="w-full mt-3 px-4 py-2 text-xs font-semibold text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#B9954D]/45 rounded-[10px] transition-colors"
                >
                  Run Round {tieBreakRound + 1} (Tie-Break) Instead
                </button>

                <button
                  type="button"
                  onClick={() => setShowHanteiModal(false)}
                  className="w-full mt-2 px-4 py-2 text-xs font-medium text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] transition-colors"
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
          className="fixed inset-0 z-[55] flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
          onClick={() => setShowShortcutsModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Kumite Scoreboard Keyboard Shortcuts"
            className="w-full max-w-2xl rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_24px_60px_rgba(39,37,31,0.16)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
              <div>
                <h3 className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">
                  Kumite Scoreboard &amp; Arena Keyboard Shortcuts
                </h3>
                <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
                  Works directly on this scoreboard console and inside Arena Display (TV Mode).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowShortcutsModal(false)}
                aria-label="Close shortcuts dialog"
                className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] rounded-lg transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-5 mt-4 text-xs">
              <div className="space-y-2">
                <div className="font-bold text-[#C83E35] dark:text-[#F26B61]">AKA (Red · Left)</div>
                <div className="flex justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Yuko (+1) / Waza (+2) / Ippon (+3)</span>
                  <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">1 / 2 / 3</span>
                </div>
                <div className="flex justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Subtract 1 Point</span>
                  <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">Q</span>
                </div>
                <div className="flex justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Add / Undo Penalty</span>
                  <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">A / Z</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Toggle Senshu</span>
                  <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">S</span>
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-bold text-[#2861CE] dark:text-[#6CA2FF]">AO (Blue · Right)</div>
                <div className="flex justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Yuko (+1) / Waza (+2) / Ippon (+3)</span>
                  <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">8 / 9 / 0</span>
                </div>
                <div className="flex justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Subtract 1 Point</span>
                  <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">P</span>
                </div>
                <div className="flex justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Add / Undo Penalty</span>
                  <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">K / M</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Toggle Senshu</span>
                  <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">L</span>
                </div>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-[#EEE9E0] dark:border-[#1B1A17] grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div className="bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2">
                <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">Space</div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Start / Pause</div>
              </div>
              <div className="bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2">
                <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">R</div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Reset Clock</div>
              </div>
              {appSettings.arenaWalkoutEnabled && (
                <div className="bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2">
                  <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">W</div>
                  <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Fight Card Walkout</div>
                </div>
              )}
              {appSettings.videoReplayEnabled && (
                <div className="bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2">
                  <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">V</div>
                  <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Instant Replay</div>
                </div>
              )}
              <div className="bg-[#EBF5F0] dark:bg-[#0E2118] border border-[#32835C]/30 rounded-[10px] px-3 py-2">
                <div className="font-mono-tabular text-[#296D4C] dark:text-[#5AD197] font-bold">C</div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Complete Bout</div>
              </div>
              <div className="bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/40 rounded-[10px] px-3 py-2">
                <div className="font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] font-bold">H</div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Hantei Panel</div>
              </div>
              <div className="bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2">
                <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">T</div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Arena Display</div>
              </div>
              <div className="bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2">
                <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">? / Esc</div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Toggle / Close</div>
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
