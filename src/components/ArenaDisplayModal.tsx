import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Flame,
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
  onScoreChange?: (side: BoutSide, delta: number) => void | Promise<void>;
  onPenaltyChange?: (side: BoutSide, delta: number) => void | Promise<void>;
  onToggleSenshu?: (side: BoutSide) => void | Promise<void>;
  onStartTimer?: () => void;
  onPauseTimer?: () => void | Promise<void>;
  onResetClock?: () => void;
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
  walkout?: LiveArenaWalkoutOverlay | null;
  onDismissWalkout?: () => void;
  onClose?: () => void;
}

function penaltyBadgeClass(idx: number, count: number, isRed: boolean): string {
  if (idx >= count) {
    return isRed
      ? 'bg-red-950/40 border-red-900/50 text-red-200/30'
      : 'bg-blue-950/40 border-blue-900/50 text-blue-200/30';
  }
  if (idx === 4) return 'bg-red-600 border-red-300 text-white';
  if (idx === 3) return 'bg-orange-500 border-orange-300 text-slate-950';
  return 'bg-amber-400 border-amber-300 text-slate-950';
}

function SpectatorArenaCanvas({
  mode,
  bout,
  divisionName,
  roundLabel,
  kumite,
  kata,
  walkout,
  onDismissWalkout,
  onClose,
}: SpectatorArenaCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const walkoutVideoRef = useRef<HTMLVideoElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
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

  // AI Cam Live Commentary Poll
  useEffect(() => {
    if (!appSettings.aiCamCommentaryEnabled || !bout?.id || mode === 'idle') return;

    const interval = window.setInterval(async () => {
      try {
        let imageBase64: string | undefined = undefined;
        if (walkoutVideoRef.current && cameraActive) {
          const canvas = document.createElement('canvas');
          canvas.width = 480;
          canvas.height = 270;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(walkoutVideoRef.current, 0, 0, canvas.width, canvas.height);
            imageBase64 = canvas.toDataURL('image/jpeg', 0.6);
          }
        }

        const res = await fetch('/api/ai/live-commentary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            boutContext: {
              division: divisionName,
              akaName: bout.aka?.name,
              akaScore: kumite?.akaScore ?? 0,
              akaPenalties: kumite ? `${kumite.akaPenalties} fouls` : '0',
              aoName: bout.ao?.name,
              aoScore: kumite?.aoScore ?? 0,
              aoPenalties: kumite ? `${kumite.aoPenalties} fouls` : '0',
              timeRemaining: `${kumite?.remainingSeconds ?? 0}s`,
              recentAction: `Live match action. Current score: AKA ${kumite?.akaScore ?? 0} - AO ${kumite?.aoScore ?? 0}`,
            },
            imageBase64,
          }),
        });

        if (res.ok) {
          const data = await res.json();
          if (data.commentary) {
            setAiCommentary(data.commentary);
          }
        }
      } catch {
        // ignore
      }
    }, 10000);

    return () => window.clearInterval(interval);
  }, [appSettings.aiCamCommentaryEnabled, bout?.id, mode, divisionName, kumite, cameraActive]);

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
        className="min-h-screen w-full bg-[#04070E] text-white flex flex-col justify-between p-6 md:p-10 select-none"
      >
        <div className="flex items-center justify-between gap-4">
          <div className="text-sm font-extrabold tracking-tight text-slate-300">
            KAAI · Tatami Arena Display
          </div>
          <div className="flex items-center gap-2 opacity-40 hover:opacity-100 focus-within:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title="Toggle fullscreen (F)"
              aria-label="Toggle fullscreen"
              className="p-2 text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors"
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
                className="p-2 text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 flex flex-col items-center justify-center text-center px-4">
          <div className="w-16 h-16 rounded-2xl bg-blue-950/60 border border-blue-800/70 flex items-center justify-center mb-5">
            <Tv className="w-8 h-8 text-blue-400" aria-hidden="true" />
          </div>
          <h1 className="text-2xl md:text-4xl font-extrabold tracking-tight text-white">
            Tatami Arena Connected
          </h1>
          <p className="text-sm md:text-base text-slate-400 mt-2 max-w-md">
            Waiting for the table operator to select a Kumite or Kata bout from Brackets or Scoreboard.
          </p>
        </div>

        <div className="text-center text-xs text-slate-600 font-mono-tabular">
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

  return (
    <div
      ref={containerRef}
      className="relative min-h-screen w-full bg-[#04070E] text-white flex flex-col justify-between p-5 md:p-8 select-none overflow-y-auto"
    >
      {/* BROADCAST FIGHT CARD WALKOUT OVERLAY (OVER LIVE CAM FEED) */}
      {showWalkout && walkout && (
        <div className="fixed inset-0 z-40 bg-[#04070E] flex flex-col justify-between p-6 md:p-12 overflow-hidden">
          {/* BACKGROUND LIVE CAM FEED (OR DEEP GRADIENT) */}
          {cameraActive && (
            <div className="absolute inset-0 z-0 overflow-hidden pointer-events-none">
              <video
                ref={walkoutVideoRef}
                autoPlay
                muted
                playsInline
                className="w-full h-full object-cover filter brightness-70 contrast-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#04070E] via-[#04070E]/50 to-[#04070E]/70" />
            </div>
          )}

          <div className="relative z-10 flex items-center justify-between gap-4 border-b border-slate-700/80 pb-4">
            <div className="flex items-center gap-3">
              {cameraActive ? (
                <span className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-600/85 text-white text-[11px] font-extrabold uppercase tracking-wider animate-pulse border border-red-400 shadow-md">
                  <span className="w-2 h-2 rounded-full bg-white"></span>
                  Live Mat Camera
                </span>
              ) : (
                <div className="text-xs md:text-sm font-extrabold uppercase tracking-[0.2em] text-[#C6F36A]">
                  KAAI Championship Broadcast · {walkout.tatami || 'Tatami Arena'}
                </div>
              )}
              <div className="text-lg md:text-2xl font-extrabold text-white font-display">
                {divisionName} · {displayRoundLabel} · Bout #{bout.number}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setDismissedWalkoutAt(walkout.triggeredAt);
                onDismissWalkout?.();
              }}
              className="px-3.5 py-1.5 text-xs font-bold text-slate-300 bg-slate-900/90 hover:bg-slate-800 border border-slate-700 rounded-xl transition-colors shadow-lg"
            >
              Skip Intro
            </button>
          </div>

          <div className="relative z-10 flex-1 grid grid-cols-1 md:grid-cols-11 gap-6 items-center my-6">
            {/* AKA FIGHT CARD (TRANSITION FROM LEFT) */}
            <div
              className={`md:col-span-5 rounded-3xl bg-gradient-to-br from-red-950/95 via-red-900/90 to-[#090d16]/95 border-2 border-red-500/80 p-7 md:p-10 text-left shadow-2xl backdrop-blur-md transform transition-all duration-700 ease-out ${
                walkoutTransitionStage === 'active'
                  ? 'translate-x-0 opacity-100 scale-100'
                  : '-translate-x-12 opacity-0 scale-95'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs md:text-sm font-extrabold uppercase tracking-[0.18em] text-red-300 flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-red-500 shadow"></span>
                  AKA · Red Corner
                </span>
                <span className="px-3 py-1 rounded-lg bg-black/50 border border-red-700/60 text-xs font-mono-tabular font-bold text-red-200">
                  {walkout.akaRecord || '0W - 0L'}
                </span>
              </div>
              <div className="text-3xl md:text-6xl font-extrabold text-white tracking-tight mt-5 leading-tight break-words font-display drop-shadow">
                {bout.aka?.name ?? 'TBD'}
              </div>
              <div className="text-base md:text-2xl font-bold text-red-200/90 mt-2 truncate">
                {bout.aka?.dojo || 'Independent Athlete'}
              </div>
            </div>

            {/* CENTER VS CREST (PULSE/SCALE IN) */}
            <div
              className={`md:col-span-1 flex flex-col items-center justify-center gap-2 py-2 transform transition-all duration-500 delay-150 ease-out ${
                walkoutTransitionStage === 'active'
                  ? 'scale-100 opacity-100'
                  : 'scale-50 opacity-0'
              }`}
            >
              <div className="w-16 h-16 md:w-20 md:h-20 rounded-full bg-gradient-to-br from-[#C6F36A] to-amber-400 text-slate-950 flex flex-col items-center justify-center shadow-2xl border-4 border-[#04070E]">
                <Swords className="w-5 h-5 md:w-6 md:h-6" aria-hidden="true" />
                <span className="text-xs md:text-sm font-extrabold tracking-widest leading-none mt-0.5">
                  VS
                </span>
              </div>
            </div>

            {/* AO FIGHT CARD (TRANSITION FROM RIGHT) */}
            <div
              className={`md:col-span-5 rounded-3xl bg-gradient-to-bl from-blue-950/95 via-blue-900/90 to-[#090d16]/95 border-2 border-blue-500/80 p-7 md:p-10 text-right shadow-2xl backdrop-blur-md transform transition-all duration-700 ease-out ${
                walkoutTransitionStage === 'active'
                  ? 'translate-x-0 opacity-100 scale-100'
                  : 'translate-x-12 opacity-0 scale-95'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="px-3 py-1 rounded-lg bg-black/50 border border-blue-700/60 text-xs font-mono-tabular font-bold text-blue-200">
                  {walkout.aoRecord || '0W - 0L'}
                </span>
                <span className="text-xs md:text-sm font-extrabold uppercase tracking-[0.18em] text-blue-300 flex items-center gap-2">
                  AO · Blue Corner
                  <span className="w-3 h-3 rounded-full bg-blue-500 shadow"></span>
                </span>
              </div>
              <div className="text-3xl md:text-6xl font-extrabold text-white tracking-tight mt-5 leading-tight break-words font-display drop-shadow">
                {bout.ao?.name ?? 'TBD'}
              </div>
              <div className="text-base md:text-2xl font-bold text-blue-200/90 mt-2 truncate">
                {bout.ao?.dojo || 'Independent Athlete'}
              </div>
            </div>
          </div>

          {/* CROWD HYPE VOTING BAR IN WALKOUT */}
          {crowdHype && crowdHype.totalVotes > 0 && (
            <div className="relative z-10 rounded-2xl bg-black/60 border border-slate-700/80 p-3.5 max-w-xl mx-auto w-full space-y-1.5 shadow-2xl">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-red-400 flex items-center gap-1 font-mono-tabular">
                  <Flame className="w-4 h-4 text-red-500 animate-pulse" />
                  AKA {crowdHype.akaPercent}%
                </span>
                <span className="text-amber-300 font-extrabold uppercase tracking-widest text-[11px] flex items-center gap-1">
                  Crowd Hype ({crowdHype.totalVotes} fan votes)
                </span>
                <span className="text-blue-400 flex items-center gap-1 font-mono-tabular">
                  AO {crowdHype.aoPercent}%
                  <Zap className="w-4 h-4 text-blue-500 animate-pulse" />
                </span>
              </div>
              <div className="h-3.5 rounded-full overflow-hidden flex bg-slate-800 p-0.5 border border-slate-700">
                <div
                  style={{ width: `${crowdHype.akaPercent}%` }}
                  className="bg-gradient-to-r from-red-600 to-red-500 rounded-l-full transition-all duration-300"
                />
                <div
                  style={{ width: `${crowdHype.aoPercent}%` }}
                  className="bg-gradient-to-r from-blue-500 to-blue-600 rounded-r-full transition-all duration-300"
                />
              </div>
            </div>
          )}

          <div className="relative z-10 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono-tabular text-slate-400">
              <span>Competitors Entering Mat · {mode === 'kumite' ? 'Kumite' : 'Kata'}</span>
              <span>Transitioning to Live Scoreboard</span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
              <div
                className="h-full bg-[#C6F36A] transition-[width] duration-75 ease-linear"
                style={{ width: `${walkoutProgressPct}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* CLEAN SPECTATOR HEADER */}
      <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs md:text-sm font-mono-tabular text-slate-400 flex-wrap">
            <span>
              Bout {bout.number} · {mode === 'kumite' ? 'Kumite' : 'Kata'} · {displayRoundLabel}
            </span>
            {activeTieBreakRound >= 2 && (
              <span className="px-2.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/70 text-amber-300 text-[11px] font-extrabold uppercase tracking-wide">
                Round {activeTieBreakRound} · Tie-Break
              </span>
            )}
            {bout.isThirdPlace && (
              <span className="px-2 py-0.5 rounded bg-orange-500/20 border border-orange-400/50 text-orange-300 text-[11px] font-bold">
                Bronze Match
              </span>
            )}
            {mode === 'kumite' && kumite && kumite.pointGap > 0 && (
              <span>· {kumite.pointGap}-Point Gap</span>
            )}
          </div>
          <h2 className="text-xl md:text-3xl font-extrabold tracking-tight text-white truncate mt-0.5">
            {divisionName}
          </h2>
        </div>

        <div className="flex items-center gap-2 shrink-0 opacity-30 hover:opacity-100 focus-within:opacity-100 transition-opacity">
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            title="Toggle fullscreen (F)"
            aria-label="Toggle fullscreen"
            className="p-2 text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors"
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
              className="p-2 text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg transition-colors"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* VIDEO REVIEW (VR) BROADCAST BANNER */}
      {mode === 'kumite' && activeReview && (
        <div
          className={`my-3 rounded-xl border px-6 py-3 flex items-center justify-center gap-3 text-center ${
            activeReview.status === 'reviewing'
              ? 'bg-amber-950/60 border-amber-400 text-amber-200 animate-pulse'
              : activeReview.status === 'upheld'
                ? 'bg-emerald-950/60 border-emerald-400 text-emerald-200'
                : 'bg-rose-950/60 border-rose-400 text-rose-200'
          }`}
        >
          {activeReview.status === 'reviewing' ? (
            <Video className="w-6 h-6 text-amber-300 shrink-0" aria-hidden="true" />
          ) : activeReview.status === 'upheld' ? (
            <CheckCircle2 className="w-6 h-6 text-emerald-300 shrink-0" aria-hidden="true" />
          ) : (
            <XCircle className="w-6 h-6 text-rose-300 shrink-0" aria-hidden="true" />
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
        <div className="my-3 rounded-xl border border-amber-400 bg-amber-950/80 px-6 py-3 flex items-center justify-center gap-4 text-center">
          <span className="px-2.5 py-0.5 rounded bg-amber-400 text-slate-950 text-xs font-extrabold uppercase tracking-wider">
            Medical Timeout
          </span>
          <span className="text-base md:text-xl font-extrabold text-white">
            {kumite.medicalTimer.side === 'aka' ? 'AKA (Red)' : 'AO (Blue)'} Injury Clock
          </span>
          <span className="text-2xl md:text-3xl font-black font-mono-tabular text-amber-300">
            {String(Math.floor(kumite.medicalTimer.remainingSeconds / 60)).padStart(2, '0')}:
            {String(kumite.medicalTimer.remainingSeconds % 60).padStart(2, '0')}
          </span>
        </div>
      )}

      {/* WINNER ANNOUNCEMENT BANNER */}
      {isCompleted && bout.winner && (
        <div className="my-4 rounded-xl bg-amber-950/40 border border-amber-400/70 px-6 py-3 flex flex-wrap items-center justify-center gap-3 text-center">
          <Trophy className="w-6 h-6 text-amber-400 shrink-0" aria-hidden="true" />
          <span className="text-lg md:text-2xl font-extrabold text-amber-300 tracking-tight">
            Winner: {bout.winner.name} ({bout.winner.dojo}) · {bout.winReason || 'Decision'}
          </span>
          {/kiken/i.test(bout.winReason || '') && (
            <span className="px-3 py-1 rounded bg-amber-400 text-slate-950 text-xs md:text-sm font-extrabold uppercase font-mono-tabular">
              KIKEN
            </span>
          )}
          {/shikkaku/i.test(bout.winReason || '') && (
            <span className="px-3 py-1 rounded bg-rose-500 text-white text-xs md:text-sm font-extrabold uppercase font-mono-tabular">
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
              className={`rounded-2xl bg-gradient-to-b from-red-900/95 to-red-950 border-2 p-6 md:p-8 flex flex-col justify-between text-center transition-colors ${
                akaWon ? 'border-amber-400 ring-2 ring-amber-400/60' : 'border-red-700/80'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm md:text-base font-extrabold tracking-wide text-red-200">
                    AKA · RED
                  </span>
                  {akaWon && (
                    <span className="px-2.5 py-0.5 rounded bg-amber-400 text-slate-950 text-xs font-extrabold uppercase font-mono-tabular">
                      {isKikenResult ? 'WINNER · KIKEN' : isShikkakuResult ? 'WINNER · SHIKKAKU' : 'WINNER'}
                    </span>
                  )}
                  {aoWon && isKikenResult && (
                    <span className="px-2.5 py-0.5 rounded bg-slate-950/80 border border-amber-400/70 text-amber-300 text-xs font-extrabold uppercase font-mono-tabular">
                      KIKEN · WITHDRAWN
                    </span>
                  )}
                  {aoWon && isShikkakuResult && (
                    <span className="px-2.5 py-0.5 rounded bg-rose-600 text-white text-xs font-extrabold uppercase font-mono-tabular">
                      SHIKKAKU · DQ
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {showVrBadges && (
                    <span
                      className={`px-2.5 py-1 rounded border text-xs font-extrabold font-mono-tabular ${
                        akaVrAvailable
                          ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                          : 'bg-slate-950/70 border-slate-700 text-slate-500 line-through'
                      }`}
                    >
                      {akaVrAvailable ? 'VR' : 'VR USED'}
                    </span>
                  )}
                  {kumite.akaSenshu && (
                    <span
                      title="Senshu (First Unopposed Point)"
                      className="px-3 py-1 rounded bg-amber-400 text-slate-950 text-xs md:text-sm font-extrabold font-mono-tabular"
                    >
                      S
                    </span>
                  )}
                </div>
              </div>

              <div className="my-4">
                <div className="text-2xl md:text-5xl font-extrabold text-white tracking-tight truncate">
                  {bout.aka?.name ?? 'TBD'}
                </div>
                <div className="text-sm md:text-xl text-red-200/80 truncate mt-1">
                  {bout.aka?.dojo ?? ''}
                </div>
              </div>

              <div className="text-[7.5rem] md:text-[11rem] leading-none font-extrabold font-mono-tabular text-white my-2">
                {kumite.akaScore}
              </div>

              <div className="flex items-center justify-center gap-2.5 pt-4 border-t border-red-800/60">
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
              className={`rounded-2xl bg-gradient-to-b from-blue-900/95 to-blue-950 border-2 p-6 md:p-8 flex flex-col justify-between text-center transition-colors ${
                aoWon ? 'border-amber-400 ring-2 ring-amber-400/60' : 'border-blue-700/80'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm md:text-base font-extrabold tracking-wide text-blue-200">
                    AO · BLUE
                  </span>
                  {aoWon && (
                    <span className="px-2.5 py-0.5 rounded bg-amber-400 text-slate-950 text-xs font-extrabold uppercase font-mono-tabular">
                      {isKikenResult ? 'WINNER · KIKEN' : isShikkakuResult ? 'WINNER · SHIKKAKU' : 'WINNER'}
                    </span>
                  )}
                  {akaWon && isKikenResult && (
                    <span className="px-2.5 py-0.5 rounded bg-slate-950/80 border border-amber-400/70 text-amber-300 text-xs font-extrabold uppercase font-mono-tabular">
                      KIKEN · WITHDRAWN
                    </span>
                  )}
                  {akaWon && isShikkakuResult && (
                    <span className="px-2.5 py-0.5 rounded bg-rose-600 text-white text-xs font-extrabold uppercase font-mono-tabular">
                      SHIKKAKU · DQ
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {showVrBadges && (
                    <span
                      className={`px-2.5 py-1 rounded border text-xs font-extrabold font-mono-tabular ${
                        aoVrAvailable
                          ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200'
                          : 'bg-slate-950/70 border-slate-700 text-slate-500 line-through'
                      }`}
                    >
                      {aoVrAvailable ? 'VR' : 'VR USED'}
                    </span>
                  )}
                  {kumite.aoSenshu && (
                    <span
                      title="Senshu (First Unopposed Point)"
                      className="px-3 py-1 rounded bg-amber-400 text-slate-950 text-xs md:text-sm font-extrabold font-mono-tabular"
                    >
                      S
                    </span>
                  )}
                </div>
              </div>

              <div className="my-4">
                <div className="text-2xl md:text-5xl font-extrabold text-white tracking-tight truncate">
                  {bout.ao?.name ?? 'TBD'}
                </div>
                <div className="text-sm md:text-xl text-blue-200/80 truncate mt-1">
                  {bout.ao?.dojo ?? ''}
                </div>
              </div>

              <div className="text-[7.5rem] md:text-[11rem] leading-none font-extrabold font-mono-tabular text-white my-2">
                {kumite.aoScore}
              </div>

              <div className="flex items-center justify-center gap-2.5 pt-4 border-t border-blue-800/60">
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
          <div className="rounded-2xl bg-[#0B1220] border border-slate-800 px-8 py-5 flex flex-wrap items-center justify-center gap-8">
            <div className="text-center">
              <div className="text-xs font-semibold text-slate-400">Match Clock</div>
              <div
                className={`text-6xl md:text-8xl font-extrabold font-mono-tabular tracking-wider leading-none mt-1 ${
                  isAtoshi
                    ? 'text-amber-400'
                    : kumite.remainingSeconds === 0
                      ? 'text-red-400'
                      : 'text-white'
                }`}
              >
                {mins}:{secs}
              </div>
            </div>

            {isAtoshi && (
              <div className="px-5 py-3 rounded-xl bg-amber-500/15 border border-amber-400 text-amber-300 text-lg md:text-2xl font-extrabold tracking-wide">
                ATOSHI BARAKU
              </div>
            )}

            {!isAtoshi && kumite.remainingSeconds > 0 && (
              <div className="text-sm md:text-base font-semibold text-slate-400">
                {kumite.timerRunning ? 'Match Active (Hajime)' : 'Clock Paused (Yame)'}
              </div>
            )}
          </div>
        </div>
      ) : mode === 'kata' && kata ? (
        <div className="flex-1 flex flex-col justify-center gap-6 my-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch">
            {/* AKA KATA ARENA PANEL */}
            <div
              className={`rounded-2xl bg-gradient-to-b from-red-900/95 to-red-950 border-2 p-6 md:p-8 flex flex-col justify-between text-center ${
                akaWon ? 'border-amber-400 ring-2 ring-amber-400/60' : 'border-red-700/80'
              }`}
            >
              <div className="text-sm md:text-base font-extrabold text-red-200">AKA · RED</div>
              <div className="my-4">
                <div className="text-2xl md:text-5xl font-extrabold text-white truncate">
                  {bout.aka?.name ?? 'TBD'}
                </div>
                <div className="text-sm md:text-xl text-red-200/80 truncate mt-1">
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
                          ? 'bg-red-600/40 border-red-500 shadow-md shadow-red-950/40'
                          : 'bg-slate-950/75 border-red-800/70'
                      }`}
                    >
                      <div className="text-xs font-mono-tabular text-red-200/70">J{idx + 1}</div>
                      <div className="text-xl md:text-3xl font-extrabold font-mono-tabular text-white mt-1">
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

              <div className="pt-4 border-t border-red-800/60">
                <div className="text-xs md:text-sm font-semibold text-red-200/80">
                  {kata.judgingSystem === 'flags' ? 'Flags Awarded' : 'Trimmed Total'}
                </div>
                <div className="text-6xl md:text-8xl font-extrabold font-mono-tabular text-white leading-none mt-1">
                  {kata.judgingSystem === 'flags'
                    ? (kata.flagScores?.aka ?? Math.round(kata.akaTotal))
                    : kata.akaTotal.toFixed(1)}
                </div>
              </div>
            </div>

            {/* AO KATA ARENA PANEL */}
            <div
              className={`rounded-2xl bg-gradient-to-b from-blue-900/95 to-blue-950 border-2 p-6 md:p-8 flex flex-col justify-between text-center ${
                aoWon ? 'border-amber-400 ring-2 ring-amber-400/60' : 'border-blue-700/80'
              }`}
            >
              <div className="text-sm md:text-base font-extrabold text-blue-200">AO · BLUE</div>
              <div className="my-4">
                <div className="text-2xl md:text-5xl font-extrabold text-white truncate">
                  {bout.ao?.name ?? 'TBD'}
                </div>
                <div className="text-sm md:text-xl text-blue-200/80 truncate mt-1">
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
                          ? 'bg-blue-600/40 border-blue-500 shadow-md shadow-blue-950/40'
                          : 'bg-slate-950/75 border-blue-800/70'
                      }`}
                    >
                      <div className="text-xs font-mono-tabular text-blue-200/70">J{idx + 1}</div>
                      <div className="text-xl md:text-3xl font-extrabold font-mono-tabular text-white mt-1">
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

              <div className="pt-4 border-t border-blue-800/60">
                <div className="text-xs md:text-sm font-semibold text-blue-200/80">
                  {kata.judgingSystem === 'flags' ? 'Flags Awarded' : 'Trimmed Total'}
                </div>
                <div className="text-6xl md:text-8xl font-extrabold font-mono-tabular text-white leading-none mt-1">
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
        <div className="my-2 bg-[#0B1220]/90 border border-cyan-500/50 backdrop-blur-md rounded-xl p-3 shadow-2xl flex items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-bold uppercase tracking-wider shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            <span>AI Vision Cast</span>
          </div>
          <div className="text-slate-200 font-medium truncate flex-1">
            &ldquo;{aiCommentary}&rdquo;
          </div>
          {cameraActive && (
            <span className="flex items-center gap-1 text-[10px] text-red-400 font-bold uppercase shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse"></span>
              Live Cam Feed
            </span>
          )}
        </div>
      )}

      {/* ARENA SHORTCUT NOTES FOOTER */}
      <div className="pt-4 mt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-[11px] md:text-xs font-mono-tabular text-slate-400">
        {mode === 'kumite' ? (
          <>
            <span className="text-red-300 font-semibold">
              AKA: [1/2/3] +1/+2/+3 · [Q] -1 · [A/Z] ±Pen · [S] Senshu
            </span>
            <span className="text-slate-300">
              [Space] Start/Pause · [R] Reset Clock · [F] Fullscreen{onClose ? ' · [Esc] Exit' : ''}
            </span>
            <span className="text-blue-300 font-semibold">
              AO: [8/9/0] +1/+2/+3 · [P] -1 · [K/M] ±Pen · [L] Senshu
            </span>
          </>
        ) : (
          <>
            <span className="text-slate-400">
              {kata?.judgingSystem === 'flags'
                ? 'WKF Flag System: Majority vote decides winner'
                : 'Live Spectator Feed · Auto-Synced 5-Judge Kata Panel'}
            </span>
            <span className="text-slate-300">
              [F] Fullscreen{onClose ? ' · [Esc] Exit' : ''}
            </span>
          </>
        )}
      </div>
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
  walkout?: LiveArenaWalkoutOverlay | null;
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
  walkout,
  onDismissWalkout,
  onClose,
}: ArenaDisplayModalProps) {
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});

  keyHandlerRef.current = (e: KeyboardEvent) => {
    if (!open) return;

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
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
      onClose();
      return;
    }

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
      className="fixed inset-0 z-50 bg-[#04070E]"
    >
      <SpectatorArenaCanvas
        mode={mode}
        bout={bout}
        divisionName={divisionName}
        roundLabel={roundLabel}
        kumite={kumite}
        kata={kata}
        walkout={walkout}
        onDismissWalkout={onDismissWalkout}
        onClose={onClose}
      />
    </div>
  );
}

export function SpectatorArenaPage() {
  const [snapshot, setSnapshot] = useState<LiveArenaSnapshot | null>(null);

  useEffect(() => {
    return subscribeLiveArena((next) => {
      setSnapshot(next);
    }, true);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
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
  }, []);

  return (
    <SpectatorArenaCanvas
      mode={snapshot?.mode ?? 'idle'}
      bout={snapshot?.bout ?? null}
      divisionName={snapshot?.divisionName ?? ''}
      roundLabel={snapshot?.roundLabel}
      kumite={snapshot?.kumite}
      kata={snapshot?.kata}
      walkout={snapshot?.walkout}
    />
  );
}
