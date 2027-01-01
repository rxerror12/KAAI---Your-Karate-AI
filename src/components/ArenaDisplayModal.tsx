import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Flame,
  Keyboard,
  Maximize2,
  Minimize2,
  Sparkles,
  Swords,
  Trophy,
  Tv,
  Video,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type { Bout, BoutSide } from '../types';
import { loadAppSettings, subscribeAppSettings, type AppSettings } from '../utils/appSettings';
import {
  type LiveArenaKataPoolState,
  type LiveArenaSnapshot,
  type LiveArenaVideoReview,
  type LiveArenaWalkoutOverlay,
  subscribeLiveArena,
} from '../utils/arenaSync';
import {
  getBoutCrowdHype,
  subscribeCrowdHype,
  type BoutCrowdHype,
} from '../utils/crowdHype';
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import {
  type ActiveMatSessionDoc,
  normalizeMatNumber,
  subscribeActiveMatSession,
} from '../utils/judgeSync';
import { KaaiEmblem } from './KaaiLogo';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';

const PENALTY_LEVELS = ['C1', 'C2', 'C3', 'HC', 'H'] as const;

export interface KumiteArenaState {
  akaScore: number;
  aoScore: number;
  akaPenalties: number;
  aoPenalties: number;
  akaSenshu: boolean;
  aoSenshu: boolean;
  akaVrCard?: boolean;
  aoVrCard?: boolean;
  showVrBadges?: boolean;
  activeReview?: LiveArenaVideoReview | null;
  remainingSeconds: number;
  timerRunning: boolean;
  atoshiBarakuSeconds: number;
  pointGap: number;
  tieBreakRound?: number;
  medicalTimer?: {
    side: BoutSide;
    remainingSeconds: number;
    running: boolean;
  } | null;
  walkoutEnabled?: boolean;
  replayEnabled?: boolean;
  onScoreChange?: (side: BoutSide, delta: number) => void | Promise<void>;
  onPenaltyChange?: (side: BoutSide, delta: number) => void | Promise<void>;
  onToggleSenshu?: (side: BoutSide) => void | Promise<void>;
  onStartTimer?: () => void;
  onPauseTimer?: () => void | Promise<void>;
  onResetClock?: () => void;
  onTriggerWalkout?: () => void;
  onOpenReplay?: () => void;
  onOpenHantei?: () => void;
  onCompleteBout?: () => void;
}

export interface KataArenaState {
  akaJudgeScores: Array<number | null>;
  aoJudgeScores: Array<number | null>;
  akaTotal: number;
  aoTotal: number;
  tieBreakRound?: number;
  judgingSystem?: 'scoring' | 'flags';
  flagScores?: { aka: number; ao: number };
}

interface SpectatorArenaCanvasProps {
  mode: 'kumite' | 'kata' | 'idle';
  bout: Bout | null;
  divisionName: string;
  roundLabel?: string;
  kumite?: KumiteArenaState;
  kata?: KataArenaState;
  kataPool?: LiveArenaKataPoolState;
  walkout?: LiveArenaWalkoutOverlay | null;
  shortcutsOpen?: boolean;
  onToggleShortcuts?: () => void;
  onDismissWalkout?: () => void;
  onClose?: () => void;
}

function penaltyBadgeClass(idx: number, count: number, isRed: boolean): string {
  if (idx >= count) {
    return isRed
      ? 'bg-[#FCEEEC]/60 dark:bg-[#2A1412] border-[#C83E35]/25 dark:border-[#C83E35]/40 text-[#C83E35]/40 dark:text-[#F26B61]/70'
      : 'bg-[#EDF3FC]/60 dark:bg-[#101C30] border-[#2861CE]/25 dark:border-[#2861CE]/40 text-[#2861CE]/40 dark:text-[#6CA2FF]/70';
  }
  if (idx === 4) return 'bg-[#C83E35] border-[#A73129] text-white';
  if (idx === 3) return 'bg-[#C28A35] border-[#9C6C22] text-white';
  return 'bg-[#B9954D] border-[#8A692B] text-white';
}

function getDroppedJudgeIndices(scores: Array<number | null>): Set<number> {
  const valid = scores
    .map((val, idx) => ({ val, idx }))
    .filter((p): p is { val: number; idx: number } => typeof p.val === 'number' && !Number.isNaN(p.val));
  if (valid.length < 5) return new Set<number>();
  let minIdx = valid[0].idx;
  let maxIdx = valid[0].idx;
  let minVal = valid[0].val;
  let maxVal = valid[0].val;
  for (const p of valid) {
    if (p.val < minVal) {
      minVal = p.val;
      minIdx = p.idx;
    }
    if (p.val > maxVal) {
      maxVal = p.val;
      maxIdx = p.idx;
    }
  }
  if (minIdx === maxIdx) return new Set<number>([0, 4]);
  return new Set<number>([minIdx, maxIdx]);
}

function SpectatorArenaCanvas({
  mode,
  bout,
  divisionName,
  roundLabel,
  kumite,
  kata,
  kataPool,
  walkout,
  shortcutsOpen,
  onToggleShortcuts,
  onDismissWalkout,
  onClose,
}: SpectatorArenaCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const walkoutVideoRef = useRef<HTMLVideoElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [internalShortcutsOpen, setInternalShortcutsOpen] = useState(false);
  const isShortcutsOpen = shortcutsOpen ?? internalShortcutsOpen;
  const toggleShortcutsModal = onToggleShortcuts ?? (() => setInternalShortcutsOpen((v) => !v));
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [dismissedWalkoutAt, setDismissedWalkoutAt] = useState<number | null>(null);
  const [appSettings, setAppSettings] = useState<AppSettings>(() => loadAppSettings());
  const [cameraActive, setCameraActive] = useState(false);
  const [walkoutTransitionStage, setWalkoutTransitionStage] = useState<'enter' | 'active'>('enter');
  const [aiCommentary, setAiCommentary] = useState<string>(
    'Live match underway. Commentators tracking technical timing and ring distance.',
  );
  const [crowdHype, setCrowdHype] = useState<BoutCrowdHype | null>(() =>
    bout?.id ? getBoutCrowdHype(bout.id) : null,
  );

  useEffect(() => {
    return subscribeAppSettings(setAppSettings);
  }, []);

  useEffect(() => {
    if (!bout?.id) {
      setCrowdHype(null);
      return;
    }
    setCrowdHype(getBoutCrowdHype(bout.id));
    return subscribeCrowdHype((updated) => {
      if (updated.boutId === bout.id) {
        setCrowdHype(updated);
      }
    });
  }, [bout?.id]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const walkoutEndAt = walkout?.active ? walkout.triggeredAt + walkout.durationMs : 0;
  const showWalkout = Boolean(
    appSettings.arenaWalkoutEnabled &&
      walkout?.active &&
      walkout.triggeredAt !== dismissedWalkoutAt &&
      nowMs < walkoutEndAt,
  );

  useEffect(() => {
    if (showWalkout) {
      setWalkoutTransitionStage('enter');
      const timer = window.setTimeout(() => setWalkoutTransitionStage('active'), 80);
      return () => window.clearTimeout(timer);
    }
  }, [showWalkout]);

  // Manage live camera stream for Walkout background and AI Commentary
  useEffect(() => {
    const needsCamera = Boolean(showWalkout || appSettings.aiCamCommentaryEnabled);
    if (!needsCamera) {
      setCameraActive(false);
      return;
    }

    let isMounted = true;
    let localStream: MediaStream | null = null;
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      const constraints: MediaStreamConstraints = {
        video: {
          deviceId: appSettings.selectedCameraId ? { exact: appSettings.selectedCameraId } : undefined,
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      };

      navigator.mediaDevices.getUserMedia(constraints)
        .then((stream) => {
          if (!isMounted) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          localStream = stream;
          setCameraActive(true);
          if (walkoutVideoRef.current) {
            walkoutVideoRef.current.srcObject = stream;
            walkoutVideoRef.current.play().catch(() => {});
          }
        })
        .catch(() => {
          if (isMounted) setCameraActive(false);
        });
    }

    return () => {
      isMounted = false;
      if (localStream) {
        localStream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [showWalkout, appSettings.aiCamCommentaryEnabled, appSettings.selectedCameraId]);

  // AI Cam Live Commentary requires a server proxy; disabled on static Firebase Hosting.

  useEffect(() => {
    if (!walkout?.active) return;
    const endAt = walkout.triggeredAt + walkout.durationMs;
    const immediate = Date.now();
    setNowMs(immediate);
    if (immediate >= endAt) return;
    const interval = window.setInterval(() => {
      const t = Date.now();
      setNowMs(t);
      if (t >= endAt) {
        window.clearInterval(interval);
      }
    }, 80);
    return () => window.clearInterval(interval);
  }, [walkout?.active, walkout?.triggeredAt, walkout?.durationMs]);

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        const target = containerRef.current ?? document.documentElement;
        await target.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial inside restricted iframes
    }
  }

  function handleExit() {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    onClose?.();
  }

  if (!bout || mode === 'idle') {
    return (
      <div
        ref={containerRef}
        className="min-h-screen w-full bg-[#F7F4ED] dark:bg-[#000000] text-[#27251F] dark:text-[#F5F2EB] flex flex-col justify-between p-6 md:p-10 select-none"
      >
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-sm font-extrabold tracking-tight text-[#8A692B] dark:text-[#DFBE76]">
            <KaaiEmblem className="w-8 h-8 rounded-[8px]" />
            <span>KAAI · Tatami Arena Display</span>
          </div>
          <div className="flex items-center gap-2 opacity-60 hover:opacity-100 focus-within:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title="Toggle fullscreen (F)"
              aria-label="Toggle fullscreen"
              className="p-2 text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg transition-colors"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Maximize2 className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
            {onClose && (
              <button
                type="button"
                onClick={handleExit}
                title="Exit Arena Display (Esc)"
                aria-label="Exit Arena Display"
                className="p-2 text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 flex flex-col items-center justify-center text-center px-4">
          <div className="w-16 h-16 rounded-2xl bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/45 flex items-center justify-center mb-5">
            <Tv className="w-8 h-8 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
          </div>
          <h1 className="text-2xl md:text-4xl font-extrabold tracking-tight text-[#27251F] dark:text-[#F5F2EB]">
            Tatami Arena Connected
          </h1>
          <p className="text-sm md:text-base text-[#716D65] dark:text-[#A8A298] mt-2 max-w-md">
            Waiting for the table operator to select a Kumite or Kata bout from Brackets or Scoreboard.
          </p>
        </div>

        <div className="text-center text-xs text-[#A09A90] dark:text-[#787268] font-mono-tabular">
          Live Spectator Feed · Auto-synced
        </div>
      </div>
    );
  }

  const isCompleted = Boolean(bout.winner);
  const winnerId = bout.winner?.id;
  const akaWon = Boolean(
    isCompleted &&
      bout.aka &&
      (winnerId ? winnerId === bout.aka.id : bout.winner?.name === bout.aka.name),
  );
  const aoWon = Boolean(
    isCompleted &&
      bout.ao &&
      (winnerId ? winnerId === bout.ao.id : bout.winner?.name === bout.ao.name),
  );
  const isKikenResult = Boolean(isCompleted && /kiken/i.test(bout.winReason || ''));
  const isShikkakuResult = Boolean(isCompleted && /shikkaku/i.test(bout.winReason || ''));

  const mins = kumite ? String(Math.floor(kumite.remainingSeconds / 60)).padStart(2, '0') : '00';
  const secs = kumite ? String(kumite.remainingSeconds % 60).padStart(2, '0') : '00';
  const isAtoshi =
    Boolean(kumite) &&
    kumite!.atoshiBarakuSeconds > 0 &&
    kumite!.remainingSeconds > 0 &&
    kumite!.remainingSeconds <= kumite!.atoshiBarakuSeconds;

  const displayRoundLabel =
    roundLabel || (bout.isThirdPlace ? '3rd / 4th Place' : `Round ${bout.round}`);
  const activeTieBreakRound =
    mode === 'kumite'
      ? (kumite?.tieBreakRound ?? bout.tieBreakRound ?? 1)
      : (kata?.tieBreakRound ?? bout.tieBreakRound ?? 1);

  const walkoutProgressPct =
    showWalkout && walkout
      ? Math.max(0, Math.min(100, ((walkoutEndAt - nowMs) / Math.max(1, walkout.durationMs)) * 100))
      : 0;

  const showVrBadges = Boolean(kumite?.showVrBadges);
  const akaVrAvailable = kumite?.akaVrCard ?? true;
  const aoVrAvailable = kumite?.aoVrCard ?? true;
  const activeReview = showVrBadges ? (kumite?.activeReview ?? null) : null;
  const isKataPool = mode === 'kata' && Boolean(kataPool);
  const isKataPoolFinal = Boolean(
    isKataPool &&
      kataPool &&
      kataPool.allScored &&
      !kataPool.hasUnresolvedTies &&
      kataPool.standings.length > 0,
  );

  return (
    <div
      ref={containerRef}
      className="relative min-h-screen w-full bg-[#F7F4ED] dark:bg-[#000000] text-[#27251F] dark:text-[#F5F2EB] flex flex-col justify-between p-5 md:p-8 select-none overflow-y-auto"
    >
      {/* BROADCAST FIGHT CARD WALKOUT OVERLAY (OVER LIVE CAM FEED) */}
      {showWalkout && walkout && (
        <div className="fixed inset-0 z-40 bg-[#F7F4ED] dark:bg-[#000000] flex flex-col justify-between p-6 md:p-12 overflow-hidden">
          {/* BACKGROUND LIVE CAM FEED (OR WARM IVORY WASH) */}
          {cameraActive && (
            <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
              <video
                ref={walkoutVideoRef}
                autoPlay
                muted
                playsInline
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#F7F4ED]/95 dark:from-[#000000]/95 via-[#F7F4ED]/75 dark:via-[#000000]/80 to-[#F7F4ED]/90 dark:to-[#000000]/90" />
            </div>
          )}

          <div className="relative z-10 flex items-center justify-between gap-4 border-b border-[#E8E2D8] dark:border-[#22201D] pb-4">
            <div className="flex items-center gap-3">
              {cameraActive ? (
                <span className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#C83E35] text-white text-[11px] font-extrabold uppercase tracking-wider shadow-sm">
                  <span className="w-2 h-2 rounded-full bg-white"></span>
                  Live Mat Camera
                </span>
              ) : (
                <div className="flex items-center gap-2 text-xs md:text-sm font-extrabold uppercase tracking-[0.2em] text-[#8A692B] dark:text-[#DFBE76]">
                  <KaaiEmblem className="w-7 h-7 rounded-[6px]" />
                  <span>KAAI Championship Broadcast · {walkout.tatami || 'Tatami Arena'}</span>
                </div>
              )}
              <div className="text-lg md:text-2xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] font-display">
                {divisionName} · {displayRoundLabel} · Bout #{bout.number}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setDismissedWalkoutAt(walkout.triggeredAt);
                onDismissWalkout?.();
              }}
              className="px-3.5 py-1.5 text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors shadow-sm"
            >
              Skip Intro
            </button>
          </div>

          <div className="relative z-10 flex-1 grid grid-cols-1 md:grid-cols-11 gap-6 items-center my-6">
            {/* AKA FIGHT CARD (TRANSITION FROM LEFT) */}
            <div
              className={`md:col-span-5 rounded-3xl bg-[#FFFFFF]/95 dark:bg-[#161616]/95 border-2 border-[#C83E35] p-7 md:p-10 text-left shadow-[0_16px_40px_rgba(39,37,31,0.10)] backdrop-blur-md transform transition-all duration-700 ease-out ${
                walkoutTransitionStage === 'active'
                  ? 'translate-x-0 opacity-100 scale-100'
                  : '-translate-x-12 opacity-0 scale-95'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs md:text-sm font-extrabold uppercase tracking-[0.18em] text-[#C83E35] dark:text-[#F26B61] flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-[#C83E35]"></span>
                  AKA · Red Corner
                </span>
                <span className="px-3 py-1 rounded-lg bg-[#FCEEEC] dark:bg-[#241010] border border-[#C83E35]/30 text-xs font-mono-tabular font-bold text-[#C83E35] dark:text-[#F26B61]">
                  {walkout.akaRecord || '0W - 0L'}
                </span>
              </div>
              <div className="text-3xl md:text-6xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] tracking-tight mt-5 leading-tight break-words font-display">
                {bout.aka?.name ?? 'TBD'}
              </div>
              <div className="text-base md:text-2xl font-bold text-[#716D65] dark:text-[#A8A298] mt-2 truncate">
                {bout.aka?.dojo || 'Independent Athlete'}
              </div>
            </div>

            {/* CENTER VS CREST */}
            <div
              className={`md:col-span-1 flex flex-col items-center justify-center gap-2 py-2 transform transition-all duration-500 delay-150 ease-out ${
                walkoutTransitionStage === 'active'
                  ? 'scale-100 opacity-100'
                  : 'scale-50 opacity-0'
              }`}
            >
              <div className="w-16 h-16 md:w-20 md:h-20 rounded-full bg-[#B9954D] text-white flex flex-col items-center justify-center shadow-[0_12px_30px_rgba(39,37,31,0.16)] border-4 border-[#FFFFFF]">
                <Swords className="w-5 h-5 md:w-6 md:h-6" aria-hidden="true" />
                <span className="text-xs md:text-sm font-extrabold tracking-widest leading-none mt-0.5">
                  VS
                </span>
              </div>
            </div>

            {/* AO FIGHT CARD (TRANSITION FROM RIGHT) */}
            <div
              className={`md:col-span-5 rounded-3xl bg-[#FFFFFF]/95 dark:bg-[#161616]/95 border-2 border-[#2861CE] p-7 md:p-10 text-right shadow-[0_16px_40px_rgba(39,37,31,0.10)] backdrop-blur-md transform transition-all duration-700 ease-out ${
                walkoutTransitionStage === 'active'
                  ? 'translate-x-0 opacity-100 scale-100'
                  : 'translate-x-12 opacity-0 scale-95'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="px-3 py-1 rounded-lg bg-[#EDF3FC] dark:bg-[#0E1A2E] border border-[#2861CE]/30 text-xs font-mono-tabular font-bold text-[#2861CE] dark:text-[#6CA2FF]">
                  {walkout.aoRecord || '0W - 0L'}
                </span>
                <span className="text-xs md:text-sm font-extrabold uppercase tracking-[0.18em] text-[#2861CE] dark:text-[#6CA2FF] flex items-center gap-2">
                  AO · Blue Corner
                  <span className="w-3 h-3 rounded-full bg-[#2861CE]"></span>
                </span>
              </div>
              <div className="text-3xl md:text-6xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] tracking-tight mt-5 leading-tight break-words font-display">
                {bout.ao?.name ?? 'TBD'}
              </div>
              <div className="text-base md:text-2xl font-bold text-[#716D65] dark:text-[#A8A298] mt-2 truncate">
                {bout.ao?.dojo || 'Independent Athlete'}
              </div>
            </div>
          </div>

          {/* CROWD HYPE VOTING BAR IN WALKOUT */}
          {crowdHype && crowdHype.totalVotes > 0 && (
            <div className="relative z-10 rounded-2xl bg-[#FFFFFF]/95 dark:bg-[#161616]/95 border border-[#E8E2D8] dark:border-[#22201D] p-3.5 max-w-xl mx-auto w-full space-y-1.5 shadow-[0_8px_24px_rgba(39,37,31,0.08)]">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-[#C83E35] dark:text-[#F26B61] flex items-center gap-1 font-mono-tabular">
                  <Flame className="w-4 h-4 text-[#C83E35] dark:text-[#F26B61]" />
                  AKA {crowdHype.akaPercent}%
                </span>
                <span className="text-[#8A692B] dark:text-[#DFBE76] font-extrabold uppercase tracking-widest text-[11px] flex items-center gap-1">
                  Crowd Hype ({crowdHype.totalVotes} fan votes)
                </span>
                <span className="text-[#2861CE] dark:text-[#6CA2FF] flex items-center gap-1 font-mono-tabular">
                  AO {crowdHype.aoPercent}%
                  <Zap className="w-4 h-4 text-[#2861CE] dark:text-[#6CA2FF]" />
                </span>
              </div>
              <div className="h-3.5 rounded-full overflow-hidden flex bg-[#E8E2D8] dark:bg-[#1F1D1A] p-0.5">
                <div
                  style={{ width: `${crowdHype.akaPercent}%` }}
                  className="bg-[#C83E35] rounded-l-full transition-all duration-300"
                />
                <div
                  style={{ width: `${crowdHype.aoPercent}%` }}
                  className="bg-[#2861CE] rounded-r-full transition-all duration-300"
                />
              </div>
            </div>
          )}

          <div className="relative z-10 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
              <span>Competitors Entering Mat · {mode === 'kumite' ? 'Kumite' : 'Kata'}</span>
              <span>Transitioning to Live Scoreboard</span>
            </div>
            <div className="w-full h-2 rounded-full bg-[#E8E2D8] dark:bg-[#1F1D1A] overflow-hidden">
              <div
                className="h-full bg-[#B9954D] transition-[width] duration-75 ease-linear"
                style={{ width: `${walkoutProgressPct}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* CLEAN SPECTATOR HEADER */}
      <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#E8E2D8] dark:border-[#22201D]">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs md:text-sm font-mono-tabular text-[#716D65] dark:text-[#A8A298] flex-wrap">
            {isKataPool && kataPool ? (
              <>
                <span>
                  Kata Category Pool · {kataPool.scoredCount} / {kataPool.totalCompetitors} Scored
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold uppercase tracking-wide border ${
                    isKataPoolFinal
                      ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                      : 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]/45 text-[#8A692B] dark:text-[#DFBE76]'
                  }`}
                >
                  {isKataPoolFinal
                    ? 'Official Top 4 Podium'
                    : `Performer #${kataPool.activeOrder} of ${kataPool.totalCompetitors}`}
                </span>
                {kataPool.hasUnresolvedTies && (
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#FDF5E7] dark:bg-[#241A0C] border border-[#C28A35]/45 text-[#9C6C22] dark:text-[#EAB354] text-[11px] font-extrabold uppercase tracking-wide">
                    Tie-Break Round 2 Active
                  </span>
                )}
              </>
            ) : (
              <>
                <span>
                  Bout {bout.number} · {mode === 'kumite' ? 'Kumite' : 'Kata'} · {displayRoundLabel}
                </span>
                {activeTieBreakRound >= 2 && (
                  <span className="px-2.5 py-0.5 rounded-lg bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/45 text-[#8A692B] dark:text-[#DFBE76] text-[11px] font-extrabold uppercase tracking-wide">
                    Round {activeTieBreakRound} · Tie-Break
                  </span>
                )}
                {bout.isThirdPlace && (
                  <span className="px-2 py-0.5 rounded-lg bg-[#FDF5E7] dark:bg-[#241A0C] border border-[#C28A35]/45 text-[#9C6C22] dark:text-[#EAB354] text-[11px] font-bold">
                    Bronze Match
                  </span>
                )}
                {mode === 'kumite' && kumite && kumite.pointGap > 0 && (
                  <span>· {kumite.pointGap}-Point Gap</span>
                )}
              </>
            )}
          </div>
          <h2 className="text-xl md:text-3xl font-extrabold tracking-tight text-[#27251F] dark:text-[#F5F2EB] truncate mt-0.5 font-display">
            {divisionName}
          </h2>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {mode === 'kumite' && (
            <button
              type="button"
              onClick={toggleShortcutsModal}
              title="Kumite Keyboard Shortcuts (?)"
              aria-label="Kumite Keyboard Shortcuts"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#B9954D]/45 rounded-lg transition-colors shadow-sm"
            >
              <Keyboard className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
              <span>Shortcuts (?)</span>
            </button>
          )}
          <div className="flex items-center gap-2 opacity-80 hover:opacity-100 focus-within:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title="Toggle fullscreen (F)"
              aria-label="Toggle fullscreen"
              className="p-2 text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg transition-colors"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Maximize2 className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
            {onClose && (
              <button
                type="button"
                onClick={handleExit}
                title="Exit Arena Display (Esc)"
                aria-label="Exit Arena Display"
                className="p-2 text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* VIDEO REVIEW (VR) BROADCAST BANNER */}
      {mode === 'kumite' && activeReview && (
        <div
          className={`my-3 rounded-xl border px-6 py-3 flex items-center justify-center gap-3 text-center shadow-[0_1px_3px_rgba(39,37,31,0.04)] ${
            activeReview.status === 'reviewing'
              ? 'bg-[#FDF5E7] dark:bg-[#241A0C] border-[#C28A35] text-[#9C6C22] dark:text-[#EAB354]'
              : activeReview.status === 'upheld'
                ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C] text-[#296D4C] dark:text-[#5AD197]'
                : 'bg-[#FCEEEC] dark:bg-[#241010] border-[#C83E35] text-[#C83E35] dark:text-[#F26B61]'
          }`}
        >
          {activeReview.status === 'reviewing' ? (
            <Video className="w-6 h-6 text-[#C28A35] dark:text-[#E5AC4E] shrink-0" aria-hidden="true" />
          ) : activeReview.status === 'upheld' ? (
            <CheckCircle2 className="w-6 h-6 text-[#32835C] dark:text-[#4BC489] shrink-0" aria-hidden="true" />
          ) : (
            <XCircle className="w-6 h-6 text-[#C83E35] dark:text-[#F26B61] shrink-0" aria-hidden="true" />
          )}
          <span className="text-base md:text-xl font-extrabold uppercase tracking-wide">
            {activeReview.status === 'reviewing'
              ? `Official Video Review Requested — ${activeReview.side === 'aka' ? 'AKA (Red)' : 'AO (Blue)'} Challenge`
              : activeReview.status === 'upheld'
                ? `Video Review Upheld — ${activeReview.side === 'aka' ? 'AKA (Red)' : 'AO (Blue)'} Keeps VR Card`
                : `Video Review Rejected — ${activeReview.side === 'aka' ? 'AKA (Red)' : 'AO (Blue)'} Forfeits VR Card`}
          </span>
        </div>
      )}

      {/* MEDICAL 3-MINUTE TIMEOUT BANNER */}
      {mode === 'kumite' && kumite?.medicalTimer && (
        <div className="my-3 rounded-xl border border-[#C28A35] bg-[#FDF5E7] dark:bg-[#241A0C] px-6 py-3 flex items-center justify-center gap-4 text-center shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <span className="px-2.5 py-0.5 rounded-lg bg-[#C28A35] text-white text-xs font-extrabold uppercase tracking-wider">
            Medical Timeout
          </span>
          <span className="text-base md:text-xl font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
            {kumite.medicalTimer.side === 'aka' ? 'AKA (Red)' : 'AO (Blue)'} Injury Clock
          </span>
          <span className="text-2xl md:text-3xl font-black font-mono-tabular text-[#9C6C22] dark:text-[#EAB354]">
            {String(Math.floor(kumite.medicalTimer.remainingSeconds / 60)).padStart(2, '0')}:
            {String(kumite.medicalTimer.remainingSeconds % 60).padStart(2, '0')}
          </span>
        </div>
      )}

      {/* WINNER ANNOUNCEMENT BANNER */}
      {isCompleted && bout.winner && !isKataPool && (
        <div className="my-4 rounded-xl bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/60 px-6 py-3 flex flex-wrap items-center justify-center gap-3 text-center shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <Trophy className="w-6 h-6 text-[#B9954D] dark:text-[#D9B76E] shrink-0" aria-hidden="true" />
          <span className="text-lg md:text-2xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] tracking-tight font-display">
            Winner: {bout.winner.name} ({bout.winner.dojo}) · {bout.winReason || 'Decision'}
          </span>
          {/kiken/i.test(bout.winReason || '') && (
            <span className="px-3 py-1 rounded-lg bg-[#C28A35] text-white text-xs md:text-sm font-extrabold uppercase font-mono-tabular">
              KIKEN
            </span>
          )}
          {/shikkaku/i.test(bout.winReason || '') && (
            <span className="px-3 py-1 rounded-lg bg-[#C83E35] text-white text-xs md:text-sm font-extrabold uppercase font-mono-tabular">
              SHIKKAKU
            </span>
          )}
        </div>
      )}

      {/* MAIN SCOREBOARD BODY */}
      {mode === 'kumite' && kumite ? (
        <div className="flex-1 flex flex-col justify-center gap-6 my-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
            {/* AKA (RED) ARENA PANEL */}
            <div
              className={`rounded-2xl bg-gradient-to-b from-[#FCEEEC]/60 dark:from-[#261110]/70 via-[#FFFFFF] dark:via-[#111111] to-[#FFFFFF] dark:to-[#111111] border-2 p-6 md:p-8 flex flex-col justify-between text-center transition-colors shadow-[0_4px_20px_rgba(39,37,31,0.06)] ${
                akaWon ? 'border-[#B9954D] ring-2 ring-[#B9954D]/45' : 'border-[#C83E35]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm md:text-base font-extrabold tracking-wide text-[#C83E35] dark:text-[#F26B61]">
                    AKA · RED
                  </span>
                  {akaWon && (
                    <span className="px-2.5 py-0.5 rounded-lg bg-[#B9954D] text-white text-xs font-extrabold uppercase font-mono-tabular">
                      {isKikenResult ? 'WINNER · KIKEN' : isShikkakuResult ? 'WINNER · SHIKKAKU' : 'WINNER'}
                    </span>
                  )}
                  {aoWon && isKikenResult && (
                    <span className="px-2.5 py-0.5 rounded-lg bg-[#FDF5E7] dark:bg-[#241A0C] border border-[#C28A35]/60 text-[#9C6C22] dark:text-[#EAB354] text-xs font-extrabold uppercase font-mono-tabular">
                      KIKEN · WITHDRAWN
                    </span>
                  )}
                  {aoWon && isShikkakuResult && (
                    <span className="px-2.5 py-0.5 rounded-lg bg-[#C83E35] text-white text-xs font-extrabold uppercase font-mono-tabular">
                      SHIKKAKU · DQ
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {showVrBadges && (
                    <span
                      className={`px-2.5 py-1 rounded-lg border text-xs font-extrabold font-mono-tabular ${
                        akaVrAvailable
                          ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/45 text-[#296D4C] dark:text-[#5AD197]'
                          : 'bg-[#F1EDE4] dark:bg-[#0A0A0A] border-[#D8D0C2] dark:border-[#302D28] text-[#A09A90] dark:text-[#787268] line-through'
                      }`}
                    >
                      {akaVrAvailable ? 'VR' : 'VR USED'}
                    </span>
                  )}
                  {kumite.akaSenshu && (
                    <span
                      title="Senshu (First Unopposed Point)"
                      className="px-3 py-1 rounded-lg bg-[#B9954D] text-white text-xs md:text-sm font-extrabold font-mono-tabular"
                    >
                      S
                    </span>
                  )}
                </div>
              </div>

              <div className="my-4">
                <div className="text-2xl md:text-5xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] tracking-tight truncate font-display">
                  {bout.aka?.name ?? 'TBD'}
                </div>
                <div className="text-sm md:text-xl text-[#716D65] dark:text-[#A8A298] truncate mt-1">
                  {bout.aka?.dojo ?? ''}
                </div>
              </div>

              <div className="text-[7.5rem] md:text-[11rem] leading-none font-extrabold font-mono-tabular text-[#C83E35] dark:text-[#F26B61] my-2">
                {kumite.akaScore}
              </div>

              <div className="flex items-center justify-center gap-2.5 pt-4 border-t border-[#E8E2D8] dark:border-[#22201D]">
                {PENALTY_LEVELS.map((label, idx) => (
                  <div
                    key={label}
                    className={`w-12 h-9 md:w-14 md:h-10 rounded-lg border flex items-center justify-center text-sm md:text-base font-extrabold font-mono-tabular ${penaltyBadgeClass(
                      idx,
                      kumite.akaPenalties,
                      true,
                    )}`}
                  >
                    {label}
                  </div>
                ))}
              </div>
            </div>

            {/* AO (BLUE) ARENA PANEL */}
            <div
              className={`rounded-2xl bg-gradient-to-b from-[#EDF3FC]/60 dark:from-[#0E1A2E]/70 via-[#FFFFFF] dark:via-[#111111] to-[#FFFFFF] dark:to-[#111111] border-2 p-6 md:p-8 flex flex-col justify-between text-center transition-colors shadow-[0_4px_20px_rgba(39,37,31,0.06)] ${
                aoWon ? 'border-[#B9954D] ring-2 ring-[#B9954D]/45' : 'border-[#2861CE]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm md:text-base font-extrabold tracking-wide text-[#2861CE] dark:text-[#6CA2FF]">
                    AO · BLUE
                  </span>
                  {aoWon && (
                    <span className="px-2.5 py-0.5 rounded-lg bg-[#B9954D] text-white text-xs font-extrabold uppercase font-mono-tabular">
                      {isKikenResult ? 'WINNER · KIKEN' : isShikkakuResult ? 'WINNER · SHIKKAKU' : 'WINNER'}
                    </span>
                  )}
                  {akaWon && isKikenResult && (
                    <span className="px-2.5 py-0.5 rounded-lg bg-[#FDF5E7] dark:bg-[#241A0C] border border-[#C28A35]/60 text-[#9C6C22] dark:text-[#EAB354] text-xs font-extrabold uppercase font-mono-tabular">
                      KIKEN · WITHDRAWN
                    </span>
                  )}
                  {akaWon && isShikkakuResult && (
                    <span className="px-2.5 py-0.5 rounded-lg bg-[#C83E35] text-white text-xs font-extrabold uppercase font-mono-tabular">
                      SHIKKAKU · DQ
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {showVrBadges && (
                    <span
                      className={`px-2.5 py-1 rounded-lg border text-xs font-extrabold font-mono-tabular ${
                        aoVrAvailable
                          ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/45 text-[#296D4C] dark:text-[#5AD197]'
                          : 'bg-[#F1EDE4] dark:bg-[#0A0A0A] border-[#D8D0C2] dark:border-[#302D28] text-[#A09A90] dark:text-[#787268] line-through'
                      }`}
                    >
                      {aoVrAvailable ? 'VR' : 'VR USED'}
                    </span>
                  )}
                  {kumite.aoSenshu && (
                    <span
                      title="Senshu (First Unopposed Point)"
                      className="px-3 py-1 rounded-lg bg-[#B9954D] text-white text-xs md:text-sm font-extrabold font-mono-tabular"
                    >
                      S
                    </span>
                  )}
                </div>
              </div>

              <div className="my-4">
                <div className="text-2xl md:text-5xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] tracking-tight truncate font-display">
                  {bout.ao?.name ?? 'TBD'}
                </div>
                <div className="text-sm md:text-xl text-[#716D65] dark:text-[#A8A298] truncate mt-1">
                  {bout.ao?.dojo ?? ''}
                </div>
              </div>

              <div className="text-[7.5rem] md:text-[11rem] leading-none font-extrabold font-mono-tabular text-[#2861CE] dark:text-[#6CA2FF] my-2">
                {kumite.aoScore}
              </div>

              <div className="flex items-center justify-center gap-2.5 pt-4 border-t border-[#E8E2D8] dark:border-[#22201D]">
                {PENALTY_LEVELS.map((label, idx) => (
                  <div
                    key={label}
                    className={`w-12 h-9 md:w-14 md:h-10 rounded-lg border flex items-center justify-center text-sm md:text-base font-extrabold font-mono-tabular ${penaltyBadgeClass(
                      idx,
                      kumite.aoPenalties,
                      false,
                    )}`}
                  >
                    {label}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* GIANT MATCH CLOCK STRIP */}
          <div className="rounded-2xl bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] px-8 py-5 flex flex-wrap items-center justify-center gap-8 shadow-[0_2px_10px_rgba(39,37,31,0.05)]">
            <div className="text-center">
              <div className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298] uppercase tracking-wider">Match Clock</div>
              <div
                className={`text-6xl md:text-8xl font-extrabold font-mono-tabular tracking-wider leading-none mt-1 ${
                  isAtoshi
                    ? 'text-[#9C6C22] dark:text-[#EAB354]'
                    : kumite.remainingSeconds === 0
                      ? 'text-[#C83E35] dark:text-[#F26B61]'
                      : 'text-[#27251F] dark:text-[#F5F2EB]'
                }`}
              >
                {mins}:{secs}
              </div>
            </div>

            {isAtoshi && (
              <div className="px-5 py-3 rounded-xl bg-[#FDF5E7] dark:bg-[#241A0C] border border-[#C28A35] text-[#9C6C22] dark:text-[#EAB354] text-lg md:text-2xl font-extrabold tracking-wide">
                ATOSHI BARAKU
              </div>
            )}

            {!isAtoshi && kumite.remainingSeconds > 0 && (
              <div className="text-sm md:text-base font-semibold text-[#716D65] dark:text-[#A8A298]">
                {kumite.timerRunning ? 'Match Active (Hajime)' : 'Clock Paused (Yame)'}
              </div>
            )}
          </div>
        </div>
      ) : mode === 'kata' && kataPool ? (
        (() => {
          const top4 = kataPool.standings.slice(0, 4);
          const droppedR1 = getDroppedJudgeIndices(kataPool.activeJudgeScores);
          const droppedR2 = getDroppedJudgeIndices(kataPool.activeRound2JudgeScores ?? []);
          const showR2Box = Boolean(
            kataPool.showRound2 || (kataPool.activeRound2Total && kataPool.activeRound2Total > 0),
          );
          const progressPct =
            kataPool.totalCompetitors > 0
              ? Math.round((kataPool.scoredCount / kataPool.totalCompetitors) * 100)
              : 0;

          if (isKataPoolFinal) {
            const podiumMeta = [
              {
                label: '1st Place · Gold',
                badgeBg: 'bg-[#B9954D] text-white',
                cardCls:
                  'bg-gradient-to-b from-[#F5F0E5] dark:from-[#1F1A10] via-[#FFFDF9] dark:via-[#111111] to-[#FFFFFF] dark:to-[#111111] border-2 border-[#B9954D] ring-2 ring-[#B9954D]/25 shadow-[0_1px_3px_rgba(39,37,31,0.06)]',
                scoreCls: 'text-[#8A692B] dark:text-[#DFBE76]',
              },
              {
                label: '2nd Place · Silver',
                badgeBg: 'bg-[#E8E2D8] dark:bg-[#1F1D1A] text-[#27251F] dark:text-[#F5F2EB]',
                cardCls:
                  'bg-gradient-to-b from-[#F7F4ED] dark:from-[#0A0A0A] to-[#FFFFFF] dark:to-[#111111] border-2 border-[#D8D0C2] dark:border-[#302D28] shadow-[0_1px_3px_rgba(39,37,31,0.04)]',
                scoreCls: 'text-[#27251F] dark:text-[#F5F2EB]',
              },
              {
                label: '3rd Place · Bronze',
                badgeBg: 'bg-[#C28A35] text-white',
                cardCls:
                  'bg-gradient-to-b from-[#FDF5E7] dark:from-[#241A0C] to-[#FFFFFF] dark:to-[#111111] border-2 border-[#C28A35]/70 shadow-[0_1px_3px_rgba(39,37,31,0.04)]',
                scoreCls: 'text-[#9C6C22] dark:text-[#EAB354]',
              },
              {
                label: '4th Place',
                badgeBg: 'bg-[#F1EDE4] dark:bg-[#0A0A0A] text-[#716D65] dark:text-[#A8A298] border border-[#D8D0C2] dark:border-[#302D28]',
                cardCls:
                  'bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] shadow-[0_1px_3px_rgba(39,37,31,0.04)]',
                scoreCls: 'text-[#27251F] dark:text-[#F5F2EB]',
              },
            ];

            return (
              <div className="flex-1 flex flex-col justify-center gap-6 my-4">
                <div className="rounded-2xl bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/60 px-6 py-4 flex flex-wrap items-center justify-center gap-3 text-center shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
                  <Trophy className="w-7 h-7 text-[#8A692B] dark:text-[#DFBE76] shrink-0" aria-hidden="true" />
                  <span className="text-xl md:text-3xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] tracking-tight font-display">
                    Category Champion: {top4[0].name}
                    {top4[0].dojo ? ` (${top4[0].dojo})` : ''} · {top4[0].totalScore.toFixed(1)} pts
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 items-stretch">
                  {[0, 1, 2, 3].map((slotIdx) => {
                    const entry = top4[slotIdx];
                    const style = podiumMeta[slotIdx];
                    return (
                      <div
                        key={style.label}
                        className={`rounded-2xl p-6 flex flex-col justify-between text-center ${style.cardCls}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`px-3 py-1 rounded-lg text-xs font-extrabold uppercase tracking-wider font-mono-tabular ${style.badgeBg}`}
                          >
                            {style.label}
                          </span>
                          <span className="text-xl font-black font-mono-tabular text-[#A09A90] dark:text-[#787268]">
                            #{entry ? entry.rank : slotIdx + 1}
                          </span>
                        </div>

                        {entry ? (
                          <>
                            <div className="my-5">
                              <div className="text-2xl md:text-3xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] tracking-tight break-words font-display">
                                {entry.name}
                              </div>
                              <div className="text-sm md:text-base text-[#716D65] dark:text-[#A8A298] mt-1 truncate">
                                {entry.dojo || 'Independent'}
                              </div>
                            </div>

                            <div className="space-y-3 pt-4 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
                              <div
                                className={`text-5xl md:text-6xl font-extrabold font-mono-tabular leading-none ${style.scoreCls}`}
                              >
                                {entry.totalScore.toFixed(1)}
                              </div>

                              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                {entry.judgeScores.slice(0, 5).map((s, jIdx) => (
                                  <span
                                    key={jIdx}
                                    className="px-2 py-0.5 rounded bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] text-xs font-mono-tabular text-[#27251F] dark:text-[#F5F2EB]"
                                  >
                                    {typeof s === 'number' ? s.toFixed(1) : '—'}
                                  </span>
                                ))}
                              </div>

                              {(entry.hasRound2 || entry.tieBreakReason) && (
                                <div className="text-xs font-bold font-mono-tabular text-[#8A692B] dark:text-[#DFBE76]">
                                  {entry.hasRound2 && typeof entry.round2TotalScore === 'number'
                                    ? `R2 Tie-Break: ${entry.round2TotalScore.toFixed(1)}`
                                    : entry.tieBreakReason
                                      ? `Tie-Break: ${entry.tieBreakReason}`
                                      : ''}
                                </div>
                              )}
                            </div>
                          </>
                        ) : (
                          <div className="my-10 text-sm font-semibold text-[#A09A90] dark:text-[#787268]">
                            No Competitor
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          }

          return (
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch my-4">
              {/* LEFT: CURRENT PERFORMER LIVE STAGE (7 cols) */}
              <div className="lg:col-span-7 rounded-2xl bg-[#FFFFFF] dark:bg-[#161616] border-2 border-[#B9954D] p-6 md:p-8 flex flex-col justify-between shadow-[0_1px_3px_rgba(39,37,31,0.05)]">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <span className="px-3 py-1 rounded-lg bg-[#B9954D] text-white text-xs md:text-sm font-extrabold uppercase tracking-wider font-mono-tabular">
                    Now Performing · #{kataPool.activeOrder} of {kataPool.totalCompetitors}
                  </span>
                  <span className="px-3 py-1 rounded-lg bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D8D0C2] dark:border-[#302D28] text-xs md:text-sm font-bold text-[#8A692B] dark:text-[#DFBE76] font-mono-tabular">
                    {showR2Box ? 'Round 2 Tie-Break Evaluation' : 'Round 1 Evaluation'}
                  </span>
                </div>

                <div className="my-5 text-center">
                  <div className="text-3xl md:text-6xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] tracking-tight break-words font-display">
                    {kataPool.activeName}
                  </div>
                  <div className="text-base md:text-2xl text-[#8A692B] dark:text-[#DFBE76] font-semibold mt-1.5 truncate">
                    {kataPool.activeDojo || 'Independent'}
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="grid grid-cols-5 gap-2.5">
                    {Array.from({ length: 5 }, (_, idx) => {
                      const val = kataPool.activeJudgeScores[idx];
                      const isDrop = droppedR1.has(idx);
                      return (
                        <div
                          key={idx}
                          className={`rounded-xl border py-3 px-2 text-center ${
                            isDrop
                              ? 'bg-[#F7F4ED] dark:bg-[#000000] border-[#E8E2D8] dark:border-[#22201D] opacity-60'
                              : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#B9954D]/60'
                          }`}
                        >
                          <div className="text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                            J{idx + 1}
                            {isDrop ? ' · Drop' : ''}
                          </div>
                          <div
                            className={`text-2xl md:text-4xl font-extrabold font-mono-tabular mt-1 ${
                              isDrop ? 'text-[#A09A90] dark:text-[#787268] line-through' : 'text-[#27251F] dark:text-[#F5F2EB]'
                            }`}
                          >
                            {val !== null && val !== undefined ? val.toFixed(1) : '—'}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="rounded-2xl bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/50 px-6 py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-xs md:text-sm font-bold uppercase tracking-wider text-[#8A692B] dark:text-[#DFBE76]">
                        Round 1 Trimmed Total
                      </div>
                      <div className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
                        5-Judge WKF Pool Scoring (High &amp; Low Dropped)
                      </div>
                    </div>
                    <div className="text-5xl md:text-7xl font-extrabold font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] leading-none">
                      {kataPool.activeTotal > 0 ? kataPool.activeTotal.toFixed(1) : '0.0'}
                    </div>
                  </div>

                  {showR2Box && (
                    <div className="rounded-2xl bg-[#FDF5E7] dark:bg-[#241A0C] border border-[#C28A35]/50 p-4 space-y-2.5">
                      <div className="flex items-center justify-between text-xs font-extrabold uppercase tracking-wider text-[#9C6C22] dark:text-[#EAB354]">
                        <span>Round 2 Tie-Break Scores</span>
                        <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB]">
                          R2 Total: {(kataPool.activeRound2Total ?? 0).toFixed(1)}
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-2">
                        {Array.from({ length: 5 }, (_, idx) => {
                          const val = kataPool.activeRound2JudgeScores?.[idx] ?? null;
                          const isDrop = droppedR2.has(idx);
                          return (
                            <div
                              key={idx}
                              className={`rounded-lg border py-2 px-1 text-center ${
                                isDrop
                                  ? 'bg-[#F7F4ED] dark:bg-[#000000] border-[#E8E2D8] dark:border-[#22201D] opacity-60'
                                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#C28A35]/50'
                              }`}
                            >
                              <div className="text-[10px] font-mono-tabular text-[#9C6C22] dark:text-[#EAB354]">
                                R2 J{idx + 1}
                              </div>
                              <div
                                className={`text-lg md:text-2xl font-extrabold font-mono-tabular ${
                                  isDrop ? 'text-[#A09A90] dark:text-[#787268] line-through' : 'text-[#27251F] dark:text-[#F5F2EB]'
                                }`}
                              >
                                {val !== null && val !== undefined ? val.toFixed(1) : '—'}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* RIGHT: LIVE TOP 4 LEADERBOARD (5 cols) */}
              <div className="lg:col-span-5 rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 flex flex-col justify-between gap-4 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
                  <div className="flex items-center gap-2">
                    <Trophy className="w-5 h-5 text-[#8A692B] dark:text-[#DFBE76]" aria-hidden="true" />
                    <h3 className="text-base md:text-xl font-extrabold uppercase tracking-wide text-[#27251F] dark:text-[#F5F2EB]">
                      Live Top 4 Leaders
                    </h3>
                  </div>
                  <span className="text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                    {kataPool.scoredCount} / {kataPool.totalCompetitors} Scored
                  </span>
                </div>

                <div className="flex-1 flex flex-col justify-center gap-3">
                  {[0, 1, 2, 3].map((slotIdx) => {
                    const entry = top4[slotIdx];
                    const isCurrentActive =
                      Boolean(entry) && entry!.athleteId === kataPool.activeAthleteId;
                    const rankBadges = [
                      'bg-[#B9954D] text-white',
                      'bg-[#E8E2D8] dark:bg-[#1F1D1A] text-[#27251F] dark:text-[#F5F2EB]',
                      'bg-[#C28A35] text-white',
                      'bg-[#F1EDE4] dark:bg-[#0A0A0A] text-[#716D65] dark:text-[#A8A298]',
                    ];
                    const rankLabels = ['1st · Gold', '2nd · Silver', '3rd · Bronze', '4th Place'];

                    return (
                      <div
                        key={slotIdx}
                        className={`rounded-xl border px-4 py-3.5 flex items-center justify-between gap-3 transition-all ${
                          isCurrentActive
                            ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] ring-1 ring-[#B9954D]/40'
                            : entry?.isUnresolvedTie
                              ? 'bg-[#FDF5E7] dark:bg-[#241A0C] border-[#C28A35]/60'
                              : entry
                                ? 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D]'
                                : 'bg-[#F7F4ED] dark:bg-[#000000] border-[#E8E2D8] dark:border-[#22201D] opacity-65'
                        }`}
                      >
                        <div className="min-w-0 flex items-center gap-3">
                          <span
                            className={`w-9 h-9 rounded-lg flex items-center justify-center text-base font-black font-mono-tabular shrink-0 ${rankBadges[slotIdx]}`}
                          >
                            {entry ? entry.rank : slotIdx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="text-[11px] font-bold uppercase tracking-wider text-[#716D65] dark:text-[#A8A298]">
                              {rankLabels[slotIdx]}
                            </div>
                            <div className="text-base md:text-lg font-extrabold text-[#27251F] dark:text-[#F5F2EB] truncate">
                              {entry ? entry.name : 'Awaiting Competitor'}
                            </div>
                            <div className="text-xs text-[#716D65] dark:text-[#A8A298] truncate">
                              {entry ? entry.dojo || 'Independent' : '—'}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-2xl md:text-3xl font-extrabold font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] leading-none">
                            {entry ? entry.totalScore.toFixed(1) : '—'}
                          </div>
                          {entry?.isUnresolvedTie ? (
                            <div className="text-[10px] font-extrabold text-[#9C6C22] dark:text-[#EAB354] mt-1 uppercase">
                              {entry.hasRound2 ? 'R2 Saved · Wait' : 'TIED · R2 Needed'}
                            </div>
                          ) : entry?.hasRound2 && typeof entry.round2TotalScore === 'number' ? (
                            <div className="text-[10px] font-bold font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] mt-1">
                              R2: {entry.round2TotalScore.toFixed(1)}
                            </div>
                          ) : entry?.tieBreakReason ? (
                            <div className="text-[10px] font-bold text-[#296D4C] dark:text-[#5AD197] mt-1">
                              TB: {entry.tieBreakReason}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-[#EEE9E0] dark:border-[#1B1A17] space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-[#716D65] dark:text-[#A8A298] font-mono-tabular">
                    <span>Category Progress</span>
                    <span>{progressPct}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#F1EDE4] dark:bg-[#0A0A0A] overflow-hidden border border-[#E8E2D8] dark:border-[#22201D]">
                    <div
                      className="h-full bg-[#B9954D] transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          );
        })()
      ) : mode === 'kata' && kata ? (
        <div className="flex-1 flex flex-col justify-center gap-6 my-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
            {/* AKA KATA ARENA PANEL */}
            <div
              className={`rounded-2xl bg-gradient-to-b from-[#FCEEEC] dark:from-[#261110] to-[#FFFFFF] dark:to-[#111111] border-2 p-6 md:p-8 flex flex-col justify-between text-center shadow-[0_1px_3px_rgba(39,37,31,0.05)] ${
                akaWon ? 'border-[#B9954D] ring-2 ring-[#B9954D]/40' : 'border-[#C83E35]/50'
              }`}
            >
              <div className="text-sm md:text-base font-extrabold text-[#C83E35] dark:text-[#F26B61]">AKA · RED</div>
              <div className="my-4">
                <div className="text-2xl md:text-5xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] truncate font-display">
                  {bout.aka?.name ?? 'TBD'}
                </div>
                <div className="text-sm md:text-xl text-[#716D65] dark:text-[#A8A298] truncate mt-1">
                  {bout.aka?.dojo ?? ''}
                </div>
              </div>

              <div className="grid grid-cols-5 gap-2.5 my-4">
                {Array.from({ length: 5 }, (_, idx) => {
                  const val = kata.akaJudgeScores[idx];
                  const isFlagMode = kata.judgingSystem === 'flags';
                  const hasFlag = isFlagMode && val === 1;
                  return (
                    <div
                      key={idx}
                      className={`rounded-xl border py-3 px-2 ${
                        hasFlag
                          ? 'bg-[#C83E35] border-[#B2332B] text-white shadow-sm'
                          : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#C83E35]/30 text-[#27251F] dark:text-[#F5F2EB]'
                      }`}
                    >
                      <div
                        className={`text-xs font-mono-tabular ${
                          hasFlag ? 'text-white/85' : 'text-[#C83E35] dark:text-[#F26B61]'
                        }`}
                      >
                        J{idx + 1}
                      </div>
                      <div
                        className={`text-xl md:text-3xl font-extrabold font-mono-tabular mt-1 ${
                          hasFlag ? 'text-white' : 'text-[#27251F] dark:text-[#F5F2EB]'
                        }`}
                      >
                        {isFlagMode
                          ? hasFlag
                            ? '🔴'
                            : '—'
                          : val !== null && val !== undefined
                            ? val.toFixed(1)
                            : '—'}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-4 border-t border-[#C83E35]/20">
                <div className="text-xs md:text-sm font-semibold text-[#716D65] dark:text-[#A8A298]">
                  {kata.judgingSystem === 'flags' ? 'Flags Awarded' : 'Trimmed Total'}
                </div>
                <div className="text-6xl md:text-8xl font-extrabold font-mono-tabular text-[#C83E35] dark:text-[#F26B61] leading-none mt-1">
                  {kata.judgingSystem === 'flags'
                    ? (kata.flagScores?.aka ?? Math.round(kata.akaTotal))
                    : kata.akaTotal.toFixed(1)}
                </div>
              </div>
            </div>

            {/* AO KATA ARENA PANEL */}
            <div
              className={`rounded-2xl bg-gradient-to-b from-[#EDF3FC] dark:from-[#0E1A2E] to-[#FFFFFF] dark:to-[#111111] border-2 p-6 md:p-8 flex flex-col justify-between text-center shadow-[0_1px_3px_rgba(39,37,31,0.05)] ${
                aoWon ? 'border-[#B9954D] ring-2 ring-[#B9954D]/40' : 'border-[#2861CE]/50'
              }`}
            >
              <div className="text-sm md:text-base font-extrabold text-[#2861CE] dark:text-[#6CA2FF]">AO · BLUE</div>
              <div className="my-4">
                <div className="text-2xl md:text-5xl font-extrabold text-[#27251F] dark:text-[#F5F2EB] truncate font-display">
                  {bout.ao?.name ?? 'TBD'}
                </div>
                <div className="text-sm md:text-xl text-[#716D65] dark:text-[#A8A298] truncate mt-1">
                  {bout.ao?.dojo ?? ''}
                </div>
              </div>

              <div className="grid grid-cols-5 gap-2.5 my-4">
                {Array.from({ length: 5 }, (_, idx) => {
                  const val = kata.aoJudgeScores[idx];
                  const isFlagMode = kata.judgingSystem === 'flags';
                  const hasFlag = isFlagMode && val === 1;
                  return (
                    <div
                      key={idx}
                      className={`rounded-xl border py-3 px-2 ${
                        hasFlag
                          ? 'bg-[#2861CE] border-[#2050AE] text-white shadow-sm'
                          : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#2861CE]/30 text-[#27251F] dark:text-[#F5F2EB]'
                      }`}
                    >
                      <div
                        className={`text-xs font-mono-tabular ${
                          hasFlag ? 'text-white/85' : 'text-[#2861CE] dark:text-[#6CA2FF]'
                        }`}
                      >
                        J{idx + 1}
                      </div>
                      <div
                        className={`text-xl md:text-3xl font-extrabold font-mono-tabular mt-1 ${
                          hasFlag ? 'text-white' : 'text-[#27251F] dark:text-[#F5F2EB]'
                        }`}
                      >
                        {isFlagMode
                          ? hasFlag
                            ? '🔵'
                            : '—'
                          : val !== null && val !== undefined
                            ? val.toFixed(1)
                            : '—'}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-4 border-t border-[#2861CE]/20">
                <div className="text-xs md:text-sm font-semibold text-[#716D65] dark:text-[#A8A298]">
                  {kata.judgingSystem === 'flags' ? 'Flags Awarded' : 'Trimmed Total'}
                </div>
                <div className="text-6xl md:text-8xl font-extrabold font-mono-tabular text-[#2861CE] dark:text-[#6CA2FF] leading-none mt-1">
                  {kata.judgingSystem === 'flags'
                    ? (kata.flagScores?.ao ?? Math.round(kata.aoTotal))
                    : kata.aoTotal.toFixed(1)}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* AI VISION CAST COMMENTARY TICKER */}
      {appSettings.aiCamCommentaryEnabled && (
        <div className="my-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#4776AD]/40 rounded-xl p-3 shadow-[0_1px_3px_rgba(39,37,31,0.05)] flex items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#4776AD]/10 text-[#4776AD] dark:text-[#75ACE8] border border-[#4776AD]/30 font-bold uppercase tracking-wider shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-[#4776AD] dark:text-[#75ACE8]" />
            <span>AI Vision Cast</span>
          </div>
          <div className="text-[#27251F] dark:text-[#F5F2EB] font-medium truncate flex-1">
            &ldquo;{aiCommentary}&rdquo;
          </div>
          {cameraActive && (
            <span className="flex items-center gap-1 text-[10px] text-[#C83E35] dark:text-[#F26B61] font-bold uppercase shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#C83E35]"></span>
              Live Cam Feed
            </span>
          )}
        </div>
      )}

      {/* ARENA SHORTCUT NOTES FOOTER */}
      <div className="pt-4 mt-2 border-t border-[#E8E2D8] dark:border-[#22201D] flex flex-wrap items-center justify-between gap-3 text-[11px] md:text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
        {mode === 'kumite' ? (
          <>
            <span className="text-[#C83E35] dark:text-[#F26B61] font-semibold">
              AKA: [1/2/3] +1/+2/+3 · [Q] -1 · [A/Z] ±Pen · [S] Senshu
            </span>
            <span className="text-[#27251F] dark:text-[#F5F2EB]">
              [Space] Start/Pause · [R] Reset
              {kumite?.walkoutEnabled ? ' · [W] Walkout' : ''}
              {kumite?.replayEnabled ? ' · [V] Replay' : ''}
              {kumite?.onOpenHantei ? ' · [H] Hantei' : ''}
              {kumite?.onCompleteBout ? ' · [C] Complete' : ''} · [F] Fullscreen
              {onClose ? ' · [T/Esc] Exit' : ''}
            </span>
            <div className="flex items-center gap-3">
              <span className="text-[#2861CE] dark:text-[#6CA2FF] font-semibold">
                AO: [8/9/0] +1/+2/+3 · [P] -1 · [K/M] ±Pen · [L] Senshu
              </span>
              <button
                type="button"
                onClick={toggleShortcutsModal}
                className="px-2.5 py-1 rounded-lg bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] text-[#8A692B] dark:text-[#DFBE76] font-semibold whitespace-nowrap transition-colors"
              >
                [?] Shortcuts
              </button>
            </div>
          </>
        ) : (
          <>
            <span className="text-[#716D65] dark:text-[#A8A298]">
              {isKataPool
                ? 'Live Kata Category Pool · Auto-Synced Performer & Top 4 Podium'
                : kata?.judgingSystem === 'flags'
                  ? 'WKF Flag System: Majority vote decides winner'
                  : 'Live Spectator Feed · Auto-Synced 5-Judge Kata Panel'}
            </span>
            <span className="text-[#27251F] dark:text-[#F5F2EB]">
              [F] Fullscreen{onClose ? ' · [Esc] Exit' : ''}
            </span>
          </>
        )}
      </div>

      {/* KUMITE ARENA KEYBOARD SHORTCUTS OVERLAY */}
      {mode === 'kumite' && isShortcutsOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
          onClick={toggleShortcutsModal}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Kumite Arena Display Shortcuts"
            className="w-full max-w-2xl rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_24px_60px_rgba(39,37,31,0.16)] text-xs max-h-[90vh] overflow-y-auto scrollbar-thin"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
              <div>
                <h3 className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">
                  Kumite Arena Display Shortcuts &amp; Quick Controls
                </h3>
                <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
                  Press any shortcut key directly on Arena Display, or click any control below.
                </p>
              </div>
              <button
                type="button"
                onClick={toggleShortcutsModal}
                aria-label="Close shortcuts dialog"
                className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] rounded-lg bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-5 mt-4">
              <div className="space-y-2">
                <div className="font-bold text-[#C83E35] dark:text-[#F26B61]">AKA (Red · Left)</div>
                <div className="flex items-center justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1.5 gap-2">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Yuko / Waza / Ippon</span>
                  <div className="flex items-center gap-1">
                    {([
                      { key: '1', delta: 1, label: '+1' },
                      { key: '2', delta: 2, label: '+2' },
                      { key: '3', delta: 3, label: '+3' },
                    ] as const).map((item) =>
                      kumite?.onScoreChange ? (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => void kumite.onScoreChange?.('aka', item.delta)}
                          className="px-2 py-0.5 rounded bg-[#FCEEEC] dark:bg-[#241010] hover:bg-[#C83E35] hover:text-white border border-[#C83E35]/40 text-[#C83E35] dark:text-[#F26B61] font-mono-tabular font-semibold transition-colors"
                        >
                          {item.key} ({item.label})
                        </button>
                      ) : (
                        <span key={item.key} className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">
                          {item.key}
                        </span>
                      ),
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1.5 gap-2">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Subtract 1 Point</span>
                  {kumite?.onScoreChange ? (
                    <button
                      type="button"
                      onClick={() => void kumite.onScoreChange?.('aka', -1)}
                      className="px-2 py-0.5 rounded bg-[#F7F4ED] dark:bg-[#000000] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold"
                    >
                      Q (-1)
                    </button>
                  ) : (
                    <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">Q</span>
                  )}
                </div>
                <div className="flex items-center justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1.5 gap-2">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Add / Undo Penalty</span>
                  <div className="flex items-center gap-1">
                    {kumite?.onPenaltyChange ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void kumite.onPenaltyChange?.('aka', 1)}
                          className="px-2 py-0.5 rounded bg-[#F7F4ED] dark:bg-[#000000] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold"
                        >
                          A (+Pen)
                        </button>
                        <button
                          type="button"
                          onClick={() => void kumite.onPenaltyChange?.('aka', -1)}
                          className="px-2 py-0.5 rounded bg-[#F7F4ED] dark:bg-[#000000] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold"
                        >
                          Z (-Pen)
                        </button>
                      </>
                    ) : (
                      <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">A / Z</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between py-1.5 gap-2">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Toggle Senshu</span>
                  {kumite?.onToggleSenshu ? (
                    <button
                      type="button"
                      onClick={() => void kumite.onToggleSenshu?.('aka')}
                      className="px-2 py-0.5 rounded bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#B9954D]/60 font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] font-semibold"
                    >
                      S (Senshu)
                    </button>
                  ) : (
                    <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">S</span>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <div className="font-bold text-[#2861CE] dark:text-[#6CA2FF]">AO (Blue · Right)</div>
                <div className="flex items-center justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1.5 gap-2">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Yuko / Waza / Ippon</span>
                  <div className="flex items-center gap-1">
                    {([
                      { key: '8', delta: 1, label: '+1' },
                      { key: '9', delta: 2, label: '+2' },
                      { key: '0', delta: 3, label: '+3' },
                    ] as const).map((item) =>
                      kumite?.onScoreChange ? (
                        <button
                          key={item.key}
                          type="button"
                          onClick={() => void kumite.onScoreChange?.('ao', item.delta)}
                          className="px-2 py-0.5 rounded bg-[#EDF3FC] dark:bg-[#0E1A2E] hover:bg-[#2861CE] hover:text-white border border-[#2861CE]/40 text-[#2861CE] dark:text-[#6CA2FF] font-mono-tabular font-semibold transition-colors"
                        >
                          {item.key} ({item.label})
                        </button>
                      ) : (
                        <span key={item.key} className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">
                          {item.key}
                        </span>
                      ),
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1.5 gap-2">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Subtract 1 Point</span>
                  {kumite?.onScoreChange ? (
                    <button
                      type="button"
                      onClick={() => void kumite.onScoreChange?.('ao', -1)}
                      className="px-2 py-0.5 rounded bg-[#F7F4ED] dark:bg-[#000000] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold"
                    >
                      P (-1)
                    </button>
                  ) : (
                    <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">P</span>
                  )}
                </div>
                <div className="flex items-center justify-between border-b border-[#EEE9E0] dark:border-[#1B1A17] py-1.5 gap-2">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Add / Undo Penalty</span>
                  <div className="flex items-center gap-1">
                    {kumite?.onPenaltyChange ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void kumite.onPenaltyChange?.('ao', 1)}
                          className="px-2 py-0.5 rounded bg-[#F7F4ED] dark:bg-[#000000] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold"
                        >
                          K (+Pen)
                        </button>
                        <button
                          type="button"
                          onClick={() => void kumite.onPenaltyChange?.('ao', -1)}
                          className="px-2 py-0.5 rounded bg-[#F7F4ED] dark:bg-[#000000] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold"
                        >
                          M (-Pen)
                        </button>
                      </>
                    ) : (
                      <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">K / M</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between py-1.5 gap-2">
                  <span className="text-[#716D65] dark:text-[#A8A298]">Toggle Senshu</span>
                  {kumite?.onToggleSenshu ? (
                    <button
                      type="button"
                      onClick={() => void kumite.onToggleSenshu?.('ao')}
                      className="px-2 py-0.5 rounded bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#B9954D]/60 font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] font-semibold"
                    >
                      L (Senshu)
                    </button>
                  ) : (
                    <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-semibold">L</span>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-5 pt-4 border-t border-[#EEE9E0] dark:border-[#1B1A17] grid grid-cols-2 sm:grid-cols-3 gap-3">
              <button
                type="button"
                disabled={!kumite?.onStartTimer && !kumite?.onPauseTimer}
                onClick={() => {
                  if (kumite?.timerRunning) {
                    void kumite.onPauseTimer?.();
                  } else {
                    kumite?.onStartTimer?.();
                  }
                }}
                className="text-left bg-[#FFFDF9] dark:bg-[#111111] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] disabled:hover:bg-[#FFFDF9] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2 transition-colors"
              >
                <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">Space</div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">
                  {kumite?.timerRunning ? 'Pause Clock (Yame)' : 'Start / Resume Clock'}
                </div>
              </button>
              <button
                type="button"
                disabled={!kumite?.onResetClock}
                onClick={() => kumite?.onResetClock?.()}
                className="text-left bg-[#FFFDF9] dark:bg-[#111111] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] disabled:hover:bg-[#FFFDF9] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2 transition-colors"
              >
                <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">R</div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Reset Clock</div>
              </button>
              {kumite?.onCompleteBout && (
                <button
                  type="button"
                  onClick={() => {
                    toggleShortcutsModal();
                    kumite.onCompleteBout?.();
                  }}
                  className="text-left bg-[#EBF5F0] dark:bg-[#0E2118] hover:bg-[#DCEEE4] border border-[#32835C]/45 rounded-[10px] px-3 py-2 transition-colors"
                >
                  <div className="font-mono-tabular text-[#296D4C] dark:text-[#5AD197] font-bold">C</div>
                  <div className="text-[#27251F] dark:text-[#F5F2EB] mt-0.5">Complete Bout</div>
                </button>
              )}
              {kumite?.onOpenHantei && (
                <button
                  type="button"
                  onClick={() => {
                    toggleShortcutsModal();
                    kumite.onOpenHantei?.();
                  }}
                  className="text-left bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#B9954D]/50 rounded-[10px] px-3 py-2 transition-colors"
                >
                  <div className="font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] font-bold">H</div>
                  <div className="text-[#27251F] dark:text-[#F5F2EB] mt-0.5">Hantei Panel</div>
                </button>
              )}
              {kumite?.walkoutEnabled && (
                <button
                  type="button"
                  disabled={!kumite.onTriggerWalkout}
                  onClick={() => {
                    toggleShortcutsModal();
                    kumite.onTriggerWalkout?.();
                  }}
                  className="text-left bg-[#FFFDF9] dark:bg-[#111111] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] disabled:hover:bg-[#FFFDF9] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2 transition-colors"
                >
                  <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">W</div>
                  <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Fight Card Walkout</div>
                </button>
              )}
              {kumite?.replayEnabled && (
                <button
                  type="button"
                  disabled={!kumite.onOpenReplay}
                  onClick={() => {
                    toggleShortcutsModal();
                    kumite.onOpenReplay?.();
                  }}
                  className="text-left bg-[#FFFDF9] dark:bg-[#111111] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] disabled:hover:bg-[#FFFDF9] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2 transition-colors"
                >
                  <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">V</div>
                  <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Video Replay (VR)</div>
                </button>
              )}
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="text-left bg-[#FFFDF9] dark:bg-[#111111] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2 transition-colors"
              >
                <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">F</div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Fullscreen</div>
              </button>
              {onClose && (
                <button
                  type="button"
                  onClick={handleExit}
                  className="text-left bg-[#FFFDF9] dark:bg-[#111111] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2 transition-colors"
                >
                  <div className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold">T / Esc</div>
                  <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Exit TV Mode</div>
                </button>
              )}
              <button
                type="button"
                onClick={toggleShortcutsModal}
                className="text-left bg-[#FFFDF9] dark:bg-[#111111] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] px-3 py-2 transition-colors"
              >
                <div className="font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] font-bold">?</div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">Close Shortcuts</div>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface ArenaDisplayModalProps {
  open: boolean;
  mode: 'kumite' | 'kata';
  bout: Bout | null;
  divisionName: string;
  roundLabel?: string;
  kumite?: KumiteArenaState;
  kata?: KataArenaState;
  kataPool?: LiveArenaKataPoolState;
  walkout?: LiveArenaWalkoutOverlay | null;
  suppressKeys?: boolean;
  onDismissWalkout?: () => void;
  onClose: () => void;
}

export function ArenaDisplayModal({
  open,
  mode,
  bout,
  divisionName,
  roundLabel,
  kumite,
  kata,
  kataPool,
  walkout,
  suppressKeys = false,
  onDismissWalkout,
  onClose,
}: ArenaDisplayModalProps) {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});

  useEffect(() => {
    if (!open) setShortcutsOpen(false);
  }, [open]);

  keyHandlerRef.current = (e: KeyboardEvent) => {
    if (!open || suppressKeys) return;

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
      e.preventDefault();
      if (shortcutsOpen) {
        setShortcutsOpen(false);
        return;
      }
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
      onClose();
      return;
    }

    if ((e.key === '?' || e.key === '/') && mode === 'kumite') {
      e.preventDefault();
      setShortcutsOpen((v) => !v);
      return;
    }

    if (shortcutsOpen) return;

    const key = e.key.toLowerCase();

    if (key === 'f') {
      e.preventDefault();
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen().catch(() => {});
      } else {
        void document.exitFullscreen().catch(() => {});
      }
      return;
    }

    if (mode !== 'kumite' || !kumite) return;

    if (key === 't') {
      e.preventDefault();
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
      onClose();
      return;
    }

    if (key === 'w' && kumite.walkoutEnabled && kumite.onTriggerWalkout) {
      e.preventDefault();
      kumite.onTriggerWalkout();
      return;
    }

    if (key === 'v' && kumite.replayEnabled && kumite.onOpenReplay) {
      e.preventDefault();
      kumite.onOpenReplay();
      return;
    }

    if (key === 'h' && kumite.onOpenHantei) {
      e.preventDefault();
      kumite.onOpenHantei();
      return;
    }

    if (key === 'c' && kumite.onCompleteBout) {
      e.preventDefault();
      kumite.onCompleteBout();
      return;
    }

    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      if (kumite.timerRunning) {
        void kumite.onPauseTimer?.();
      } else {
        kumite.onStartTimer?.();
      }
      return;
    }

    if (key === 'r') {
      e.preventDefault();
      kumite.onResetClock?.();
      return;
    }

    // Silent Kumite scoring shortcuts while Arena Display is open
    if (e.key === '1') {
      e.preventDefault();
      void kumite.onScoreChange?.('aka', 1);
    } else if (e.key === '2') {
      e.preventDefault();
      void kumite.onScoreChange?.('aka', 2);
    } else if (e.key === '3') {
      e.preventDefault();
      void kumite.onScoreChange?.('aka', 3);
    } else if (key === 'q') {
      e.preventDefault();
      void kumite.onScoreChange?.('aka', -1);
    } else if (key === 'a') {
      e.preventDefault();
      void kumite.onPenaltyChange?.('aka', 1);
    } else if (key === 'z') {
      e.preventDefault();
      void kumite.onPenaltyChange?.('aka', -1);
    } else if (key === 's') {
      e.preventDefault();
      void kumite.onToggleSenshu?.('aka');
    } else if (e.key === '8') {
      e.preventDefault();
      void kumite.onScoreChange?.('ao', 1);
    } else if (e.key === '9') {
      e.preventDefault();
      void kumite.onScoreChange?.('ao', 2);
    } else if (e.key === '0') {
      e.preventDefault();
      void kumite.onScoreChange?.('ao', 3);
    } else if (key === 'p') {
      e.preventDefault();
      void kumite.onScoreChange?.('ao', -1);
    } else if (key === 'k') {
      e.preventDefault();
      void kumite.onPenaltyChange?.('ao', 1);
    } else if (key === 'm') {
      e.preventDefault();
      void kumite.onPenaltyChange?.('ao', -1);
    } else if (key === 'l') {
      e.preventDefault();
      void kumite.onToggleSenshu?.('ao');
    }
  };

  useEffect(() => {
    if (!open) return;
    const listener = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [open]);

  if (!open || !bout) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Arena Spectator Display"
      className="fixed inset-0 z-50 bg-[#F7F4ED] dark:bg-[#000000]"
    >
      <SpectatorArenaCanvas
        mode={mode}
        bout={bout}
        divisionName={divisionName}
        roundLabel={roundLabel}
        kumite={kumite}
        kata={kata}
        kataPool={kataPool}
        walkout={walkout}
        shortcutsOpen={shortcutsOpen}
        onToggleShortcuts={() => setShortcutsOpen((v) => !v)}
        onDismissWalkout={onDismissWalkout}
        onClose={onClose}
      />
    </div>
  );
}

function activeMatSessionToArenaSnapshot(
  session: ActiveMatSessionDoc,
  prev: LiveArenaSnapshot | null,
): LiveArenaSnapshot {
  const isKumite = session.discipline === 'kumite' || session.mode === 'kumite';
  const boutId = session.boutId ?? `live-${session.matNumber}`;
  const existingBout = prev?.bout && prev.bout.id === boutId ? prev.bout : null;
  const roundNum =
    typeof session.round === 'number'
      ? session.round
      : existingBout?.round ?? 1;
  const durationSeconds = session.durationSeconds ?? existingBout?.durationSeconds ?? 120;
  const remainingSeconds =
    typeof session.remainingSeconds === 'number'
      ? session.remainingSeconds
      : existingBout?.remainingSeconds ?? durationSeconds;

  const akaName = session.akaName || session.competitorName || existingBout?.aka?.name || 'AKA';
  const aoName = session.aoName || existingBout?.ao?.name || 'AO';
  const akaDojo = session.akaDojo ?? session.dojo ?? existingBout?.aka?.dojo ?? '';
  const aoDojo = session.aoDojo ?? existingBout?.ao?.dojo ?? '';

  const mappedBout: Bout = {
    id: boutId,
    bracketId: session.divisionId || existingBout?.bracketId || 'live',
    round: roundNum,
    slotIndex: existingBout?.slotIndex ?? 0,
    number: existingBout?.number ?? 0,
    aka: {
      id: existingBout?.aka?.id ?? session.competitorId ?? 'aka',
      name: akaName,
      dojo: akaDojo,
    },
    ao: {
      id: existingBout?.ao?.id ?? 'ao',
      name: aoName,
      dojo: aoDojo,
    },
    winner:
      session.winnerSide && session.winnerName
        ? {
            id: session.winnerSide === 'aka' ? existingBout?.aka?.id ?? 'aka' : existingBout?.ao?.id ?? 'ao',
            name: session.winnerName,
            dojo: session.winnerSide === 'aka' ? akaDojo : aoDojo,
          }
        : existingBout?.winner ?? null,
    winReason: session.winReason ?? existingBout?.winReason ?? null,
    isBye: false,
    akaScore: session.akaScore ?? existingBout?.akaScore ?? 0,
    aoScore: session.aoScore ?? existingBout?.aoScore ?? 0,
    akaPenalties: session.akaPenalties ?? existingBout?.akaPenalties ?? 0,
    aoPenalties: session.aoPenalties ?? existingBout?.aoPenalties ?? 0,
    akaSenshu: Boolean(session.akaSenshu ?? existingBout?.akaSenshu),
    aoSenshu: Boolean(session.aoSenshu ?? existingBout?.aoSenshu),
    durationSeconds,
    remainingSeconds,
    pointGap: session.pointGap ?? existingBout?.pointGap ?? 8,
    atoshiBarakuSeconds: session.atoshiBarakuSeconds ?? existingBout?.atoshiBarakuSeconds ?? 15,
    status: session.winnerSide ? 'completed' : session.status === 'locked' ? 'pending' : 'in_progress',
    tieBreakRound: existingBout?.tieBreakRound ?? 1,
  };

  if (isKumite) {
    return {
      updatedAt: session.updatedAt,
      mode: 'kumite',
      matNumber: normalizeMatNumber(session.matNumber),
      bout: mappedBout,
      divisionName: session.divisionName || prev?.divisionName || '',
      roundLabel: session.roundLabel || prev?.roundLabel || `Round ${roundNum}`,
      kumite: {
        akaScore: mappedBout.akaScore,
        aoScore: mappedBout.aoScore,
        akaPenalties: mappedBout.akaPenalties,
        aoPenalties: mappedBout.aoPenalties,
        akaSenshu: mappedBout.akaSenshu,
        aoSenshu: mappedBout.aoSenshu,
        remainingSeconds: mappedBout.remainingSeconds,
        timerRunning: Boolean(session.isRunning),
        atoshiBarakuSeconds: mappedBout.atoshiBarakuSeconds,
        pointGap: mappedBout.pointGap,
        tieBreakRound: mappedBout.tieBreakRound,
        activeReview: session.videoReview ?? prev?.kumite?.activeReview ?? null,
      },
      walkout: session.walkout
        ? {
            active: session.walkout.active,
            triggeredAt: session.walkout.triggeredAt,
            durationMs: session.walkout.durationMs,
            tatami: session.matNumber,
            akaRecord: session.akaRecord,
            aoRecord: session.aoRecord,
          }
        : prev?.walkout ?? null,
    };
  }

  const isFlags = session.mode === '1v1_flags';
  return {
    updatedAt: session.updatedAt,
    mode: 'kata',
    matNumber: normalizeMatNumber(session.matNumber),
    bout: mappedBout,
    divisionName: session.divisionName || prev?.divisionName || '',
    roundLabel: session.roundLabel || prev?.roundLabel || `Round ${roundNum}`,
    kata: {
      akaJudgeScores:
        session.akaKataScores ?? session.kataJudgeScores ?? prev?.kata?.akaJudgeScores ?? Array(5).fill(null),
      aoJudgeScores:
        session.aoKataScores ?? prev?.kata?.aoJudgeScores ?? Array(5).fill(null),
      akaTotal: session.akaKataTotal ?? session.kataTotal ?? session.akaFlags ?? prev?.kata?.akaTotal ?? 0,
      aoTotal: session.aoKataTotal ?? session.aoFlags ?? prev?.kata?.aoTotal ?? 0,
      judgingSystem: isFlags ? 'flags' : 'scoring',
      flagScores: isFlags
        ? { aka: session.akaFlags ?? 0, ao: session.aoFlags ?? 0 }
        : undefined,
    },
    ...(prev?.kataPool && session.mode === 'pool_top4' ? { kataPool: prev.kataPool } : {}),
  };
}

export function SpectatorArenaPage() {
  const [snapshot, setSnapshot] = useState<LiveArenaSnapshot | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const latestUpdatedAtRef = useRef<number>(0);
  const snapshotRef = useRef<LiveArenaSnapshot | null>(null);
  snapshotRef.current = snapshot;

  useEffect(() => {
    const search =
      typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const matParam = search?.get('mat') ?? null;
    const ownerParam = search?.get('owner') ?? (resolveWorkspaceUid(auth.currentUser?.uid) || null);
    const tournamentParam = search?.get('tournament') ?? getActiveCloudTournamentId();
    const matForCloud = matParam ? normalizeMatNumber(matParam) : null;

    const applyIfNewer = (next: LiveArenaSnapshot | null | undefined) => {
      if (!next || typeof next.updatedAt !== 'number') return;
      if (next.updatedAt >= latestUpdatedAtRef.current) {
        latestUpdatedAtRef.current = next.updatedAt;
        setSnapshot(next);
      }
    };

    // 1. Zero-quota same-device sync: BroadcastChannel("kaai_tatami_live") + storage + postMessage + 200ms poll
    const unsubLocal = subscribeLiveArena(
      (next) => {
        applyIfNewer(next);
      },
      false,
      { matNumber: matParam },
    );

    // 2. Cloud Firestore onSnapshot sync (when owner & tournament context are known)
    let unsubCloud: (() => void) | null = null;
    if (ownerParam && tournamentParam && matForCloud) {
      unsubCloud = subscribeActiveMatSession(
        ownerParam,
        tournamentParam,
        matForCloud,
        (session) => {
          if (!session || typeof session.updatedAt !== 'number') return;
          if (session.updatedAt > latestUpdatedAtRef.current) {
            const mapped = activeMatSessionToArenaSnapshot(session, snapshotRef.current);
            applyIfNewer(mapped);
          }
        },
      );
    }

    return () => {
      unsubLocal();
      unsubCloud?.();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape' && shortcutsOpen) {
        e.preventDefault();
        setShortcutsOpen(false);
        return;
      }
      if ((e.key === '?' || e.key === '/') && snapshot?.mode === 'kumite') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (!document.fullscreenElement) {
          void document.documentElement.requestFullscreen().catch(() => {});
        } else {
          void document.exitFullscreen().catch(() => {});
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcutsOpen, snapshot?.mode]);

  return (
    <SpectatorArenaCanvas
      mode={snapshot?.mode ?? 'idle'}
      bout={snapshot?.bout ?? null}
      divisionName={snapshot?.divisionName ?? ''}
      roundLabel={snapshot?.roundLabel}
      kumite={snapshot?.kumite}
      kata={snapshot?.kata}
      kataPool={snapshot?.kataPool}
      walkout={snapshot?.walkout}
      shortcutsOpen={shortcutsOpen}
      onToggleShortcuts={() => setShortcutsOpen((v) => !v)}
    />
  );
}
