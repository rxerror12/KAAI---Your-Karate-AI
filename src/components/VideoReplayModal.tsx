import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  FlipHorizontal2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import type { BoutSide } from '../types';

export interface ReplayFrame {
  ts: number;
  url: string;
  clockLabel: string;
}

export interface ReplayMarker {
  id: string;
  ts: number;
  label: string;
  side: BoutSide | 'neutral';
  clockLabel: string;
}

const MAX_BUFFER_FRAMES = 185; // ~15 seconds at ~12.5 fps
const CAPTURE_INTERVAL_MS = 80;

export function useReplayCameraBuffer(options: {
  clockLabel: string;
  pausedForReview: boolean;
}) {
  const { clockLabel, pausedForReview } = options;
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [frameCount, setFrameCount] = useState(0);
  const [bufferSeconds, setBufferSeconds] = useState(0);
  const [markers, setMarkers] = useState<ReplayMarker[]>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const framesRef = useRef<ReplayFrame[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const clockLabelRef = useRef(clockLabel);
  clockLabelRef.current = clockLabel;

  const pausedRef = useRef(pausedForReview);
  pausedRef.current = pausedForReview;

  const clearBuffer = useCallback(() => {
    for (const f of framesRef.current) {
      URL.revokeObjectURL(f.url);
    }
    framesRef.current = [];
    setFrameCount(0);
    setBufferSeconds(0);
    setMarkers([]);
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    clearBuffer();
  }, [clearBuffer]);

  const startCamera = useCallback(
    async (deviceIdOverride?: string) => {
      setCameraError(null);
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera API unavailable in this browser/window.');
        return;
      }

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }

      const targetDevice = deviceIdOverride ?? selectedDeviceId;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            deviceId: targetDevice ? { exact: targetDevice } : undefined,
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;

        if (!videoRef.current) {
          const vid = document.createElement('video');
          vid.muted = true;
          vid.playsInline = true;
          videoRef.current = vid;
        }
        videoRef.current.srcObject = stream;
        await videoRef.current.play();

        if (navigator.mediaDevices.enumerateDevices) {
          const all = await navigator.mediaDevices.enumerateDevices();
          setDevices(all.filter((d) => d.kind === 'videoinput'));
        }

        clearBuffer();
        setCameraActive(true);
      } catch (err) {
        setCameraActive(false);
        setCameraError(
          err instanceof Error
            ? err.message
            : 'Unable to access mat camera. Check browser permissions.',
        );
      }
    },
    [clearBuffer, selectedDeviceId],
  );

  useEffect(() => {
    if (!cameraActive) return;
    if (!canvasRef.current) {
      canvasRef.current = document.createElement('canvas');
      canvasRef.current.width = 640;
      canvasRef.current.height = 360;
    }

    let inFlight = false;
    const timer = window.setInterval(() => {
      if (pausedRef.current || inFlight) return;
      const vid = videoRef.current;
      const canvas = canvasRef.current;
      if (!vid || !canvas || vid.readyState < 2 || vid.videoWidth === 0) return;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const ratio = vid.videoWidth / vid.videoHeight;
      const targetW = 640;
      const targetH = Math.max(240, Math.round(targetW / (ratio || 16 / 9)));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      inFlight = true;
      ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
      const captureTs = Date.now();
      const captureClock = clockLabelRef.current;

      canvas.toBlob(
        (blob) => {
          inFlight = false;
          if (!blob || pausedRef.current) return;
          const url = URL.createObjectURL(blob);
          const next = [...framesRef.current, { ts: captureTs, url, clockLabel: captureClock }];
          while (next.length > MAX_BUFFER_FRAMES) {
            const removed = next.shift();
            if (removed) URL.revokeObjectURL(removed.url);
          }
          framesRef.current = next;
          setFrameCount(next.length);
          if (next.length >= 2) {
            setBufferSeconds(
              Math.round(((next[next.length - 1].ts - next[0].ts) / 1000) * 10) / 10,
            );
          }
        },
        'image/jpeg',
        0.78,
      );
    }, CAPTURE_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [cameraActive]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const addMarker = useCallback(
    (label: string, side: BoutSide | 'neutral', currentClock: string) => {
      if (!cameraActive) return;
      const now = Date.now();
      const minTs = now - 16000;
      setMarkers((prev) => [
        ...prev.filter((m) => m.ts >= minTs),
        {
          id: `${now}-${Math.random().toString(36).slice(2, 6)}`,
          ts: now,
          label,
          side,
          clockLabel: currentClock,
        },
      ]);
    },
    [cameraActive],
  );

  const getFramesSnapshot = useCallback((): ReplayFrame[] => {
    return [...framesRef.current];
  }, []);

  return {
    cameraActive,
    cameraError,
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    frameCount,
    bufferSeconds,
    markers,
    videoElementRef: videoRef,
    startCamera,
    stopCamera,
    addMarker,
    getFramesSnapshot,
    clearBuffer,
  };
}

interface VideoReplayModalProps {
  open: boolean;
  boutNumber: number;
  divisionName: string;
  akaName: string;
  aoName: string;
  reviewSide: BoutSide | null;
  cameraActive: boolean;
  cameraError: string | null;
  bufferFrameCount?: number;
  frames: ReplayFrame[];
  markers: ReplayMarker[];
  devices: MediaDeviceInfo[];
  selectedDeviceId: string;
  onSelectDevice: (deviceId: string) => void;
  onStartCamera: (deviceId?: string) => Promise<void>;
  onStopCamera: () => void;
  onRefreshFrames?: () => void;
  onResolveVr?: (side: BoutSide, decision: 'upheld' | 'rejected') => void;
  onClose: () => void;
}

export function VideoReplayModal({
  open,
  boutNumber,
  divisionName,
  akaName,
  aoName,
  reviewSide,
  cameraActive,
  cameraError,
  bufferFrameCount = 0,
  frames,
  markers,
  devices,
  selectedDeviceId,
  onSelectDevice,
  onStartCamera,
  onStopCamera,
  onRefreshFrames,
  onResolveVr,
  onClose,
}: VideoReplayModalProps) {
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.25 | 0.5 | 1>(0.5);
  const [mirrored, setMirrored] = useState(false);

  // When modal opens, start near the latest action (-3 seconds from end if buffer is long)
  useEffect(() => {
    if (!open) {
      setPlaying(false);
      return;
    }
    if (frames.length > 0) {
      const approx3SecFrames = Math.round(3000 / CAPTURE_INTERVAL_MS);
      setFrameIndex(Math.max(0, frames.length - 1 - approx3SecFrames));
      setPlaying(false);
    } else {
      setFrameIndex(0);
    }
  }, [open, frames.length]);

  useEffect(() => {
    if (!open || !playing || frames.length <= 1) return;
    const stepMs = Math.round(CAPTURE_INTERVAL_MS / speed);
    const id = window.setInterval(() => {
      setFrameIndex((prev) => {
        if (prev >= frames.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, stepMs);
    return () => window.clearInterval(id);
  }, [open, playing, speed, frames.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlaying(false);
        setFrameIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPlaying(false);
        setFrameIndex((i) => Math.min(Math.max(0, frames.length - 1), i + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, frames.length, onClose]);

  const currentFrame = frames[frameIndex] ?? null;
  const endTs = frames.length > 0 ? frames[frames.length - 1].ts : 0;
  const startTs = frames.length > 0 ? frames[0].ts : 0;
  const relSeconds =
    currentFrame && endTs > 0
      ? ((currentFrame.ts - endTs) / 1000).toFixed(1)
      : '0.0';

  const mappedMarkers = useMemo(() => {
    if (frames.length < 2 || endTs <= startTs) return [];
    return markers
      .filter((m) => m.ts >= startTs - 1000 && m.ts <= endTs + 500)
      .map((m) => {
        let closestIdx = 0;
        let bestDiff = Infinity;
        for (let i = 0; i < frames.length; i++) {
          const diff = Math.abs(frames[i].ts - m.ts);
          if (diff < bestDiff) {
            bestDiff = diff;
            closestIdx = i;
          }
        }
        const pct = Math.max(0, Math.min(100, (closestIdx / (frames.length - 1)) * 100));
        return { ...m, frameIdx: closestIdx, pct };
      });
  }, [frames, markers, startTs, endTs]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#27251F]/45 dark:bg-black/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="video-replay-title"
        className="w-full max-w-4xl rounded-[20px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-5 md:p-6 shadow-[0_24px_64px_rgba(39,37,31,0.18)] max-h-[94vh] overflow-y-auto scrollbar-thin"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Video className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
              <h2 id="video-replay-title" className="text-base md:text-lg font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                Instant Video Replay &amp; VR Review · Bout #{boutNumber}
              </h2>
              {reviewSide && (
                <span
                  className={`px-2 py-0.5 rounded-[8px] text-[11px] font-extrabold uppercase ${
                    reviewSide === 'aka'
                      ? 'bg-[#C83E35] text-white'
                      : 'bg-[#2861CE] text-white'
                  }`}
                >
                  {reviewSide === 'aka' ? `AKA VR Challenge (${akaName})` : `AO VR Challenge (${aoName})`}
                </span>
              )}
            </div>
            <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
              {divisionName} · Rolling 15-second mat camera buffer with frame-by-frame slow motion
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {devices.length > 1 && (
              <select
                value={selectedDeviceId}
                onChange={(e) => {
                  onSelectDevice(e.target.value);
                  void onStartCamera(e.target.value);
                }}
                className="px-2.5 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
              >
                {devices.map((d, idx) => (
                  <option key={d.deviceId || idx} value={d.deviceId}>
                    {d.label || `Mat Camera ${idx + 1}`}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setMirrored((m) => !m)}
              title="Mirror Video Horizontally"
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-[10px] border transition-colors ${
                mirrored
                  ? 'bg-[#4776AD] border-[#4776AD] text-white'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916]'
              }`}
            >
              <FlipHorizontal2 className="w-3.5 h-3.5" aria-hidden="true" />
              Mirror
            </button>

            {cameraActive ? (
              <button
                type="button"
                onClick={onStopCamera}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-[10px] bg-[#C83E35]/10 border border-[#C83E35]/30 text-[#C83E35] dark:text-[#F26B61] hover:bg-[#C83E35]/18 transition-colors"
              >
                <CameraOff className="w-3.5 h-3.5" aria-hidden="true" />
                Stop Cam
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void onStartCamera()}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-[10px] bg-[#32835C] hover:bg-[#296E4D] text-white transition-colors"
              >
                <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                Enable Mat Camera
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close replay modal"
              className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] rounded-[8px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] transition-colors"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* REPLAY STAGE */}
        <div className="mt-4 space-y-4">
          {cameraError && (
            <div className="rounded-[10px] bg-[#C83E35]/10 border border-[#C83E35]/30 px-3.5 py-2.5 text-xs text-[#C83E35] dark:text-[#F26B61] font-medium">
              {cameraError}
            </div>
          )}

          <div className="relative rounded-[16px] overflow-hidden bg-[#1D1B17] border border-[#D8D0C2] dark:border-[#302D28] aspect-video flex items-center justify-center">
            {currentFrame ? (
              <>
                <img
                  src={currentFrame.url}
                  alt={`Replay frame ${frameIndex + 1}`}
                  className={`w-full h-full object-contain ${mirrored ? '-scale-x-100' : ''}`}
                />
                <div className="absolute top-3 left-3 px-2.5 py-1 rounded-[8px] bg-[#27251F]/80 border border-white/15 text-xs font-mono-tabular text-white flex items-center gap-2">
                  <span className="text-[#EDE5D2] font-bold">REPLAY {speed}x</span>
                  <span className="text-white/50">·</span>
                  <span>{relSeconds}s</span>
                  <span className="text-white/50">·</span>
                  <span>Clock {currentFrame.clockLabel}</span>
                </div>
                <div className="absolute top-3 right-3 px-2.5 py-1 rounded-[8px] bg-[#27251F]/80 border border-white/15 text-[11px] font-mono-tabular text-white/90">
                  Frame {frameIndex + 1} / {frames.length}
                </div>
              </>
            ) : (
              <div className="text-center px-6 space-y-3">
                <Camera className="w-10 h-10 text-[#A09A90] dark:text-[#787268] mx-auto" aria-hidden="true" />
                <div className="text-sm font-bold text-white">
                  {cameraActive
                    ? `Mat Camera Armed · ${bufferFrameCount} frames buffered`
                    : 'Mat Camera Replay Buffer is Off'}
                </div>
                <p className="text-xs text-[#D8D0C2] dark:text-[#3A372F] max-w-md mx-auto">
                  {cameraActive
                    ? 'Keep the mat camera armed while the bout runs, or load the frames captured so far into the slow-motion scrubber.'
                    : 'Click Enable Mat Camera above to record a rolling 15-second slow-motion buffer from your webcam or capture card.'}
                </p>
                {!cameraActive ? (
                  <button
                    type="button"
                    onClick={() => void onStartCamera()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                    Arm Mat Camera Now
                  </button>
                ) : (
                  onRefreshFrames &&
                  bufferFrameCount > 0 && (
                    <button
                      type="button"
                      onClick={onRefreshFrames}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      Load Buffered Frames ({bufferFrameCount})
                    </button>
                  )
                )}
              </div>
            )}
          </div>

          {/* SCRUBBER & SCORE EVENT MARKERS */}
          {frames.length > 0 && (
            <div className="rounded-[16px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3">
              <div className="relative pt-1">
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, frames.length - 1)}
                  value={frameIndex}
                  onChange={(e) => {
                    setPlaying(false);
                    setFrameIndex(Number(e.target.value));
                  }}
                  aria-label="Scrub replay timeline"
                  className="w-full accent-[#B9954D] cursor-pointer"
                />

                {mappedMarkers.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    <span className="text-[11px] text-[#716D65] dark:text-[#A8A298] mr-1">Jump to Event:</span>
                    {mappedMarkers.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setPlaying(false);
                          // Jump ~1.2s before the event so referee sees the technique launch!
                          const leadFrames = Math.round(1200 / CAPTURE_INTERVAL_MS);
                          setFrameIndex(Math.max(0, m.frameIdx - leadFrames));
                        }}
                        className={`px-2 py-0.5 rounded-[8px] text-[11px] font-semibold font-mono-tabular border transition-colors ${
                          m.side === 'aka'
                            ? 'bg-[#C83E35]/10 border-[#C83E35]/30 text-[#C83E35] dark:text-[#F26B61] hover:bg-[#C83E35]/18'
                            : m.side === 'ao'
                              ? 'bg-[#2861CE]/10 border-[#2861CE]/30 text-[#2861CE] dark:text-[#6CA2FF] hover:bg-[#2861CE]/18'
                              : 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#D8D0C2] dark:border-[#302D28] text-[#A7833D] dark:text-[#D4AF63] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416]'
                        }`}
                      >
                        {m.clockLabel} · {m.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* PLAYBACK CONTROLS */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setFrameIndex((i) => Math.max(0, i - Math.round(3000 / CAPTURE_INTERVAL_MS)));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    -3s
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setFrameIndex((i) => Math.max(0, i - 1));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px]"
                  >
                    <SkipBack className="w-3.5 h-3.5" aria-hidden="true" />
                    -1 Fr
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (!playing && frameIndex >= frames.length - 1) {
                        setFrameIndex(0);
                      }
                      setPlaying((p) => !p);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-extrabold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors"
                  >
                    {playing ? (
                      <>
                        <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        Play {speed}x
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setFrameIndex((i) => Math.min(frames.length - 1, i + 1));
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px]"
                  >
                    +1 Fr
                    <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                {/* SPEED BUTTONS */}
                <div className="inline-flex items-center p-0.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] text-xs font-mono-tabular">
                  {([0.25, 0.5, 1] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSpeed(s)}
                      className={`px-2.5 py-1 rounded-[8px] font-semibold transition-colors ${
                        speed === s
                          ? 'bg-[#B9954D] text-white'
                          : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                      }`}
                    >
                      {s}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* OFFICIAL WKF VR RULING FOOTER */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
            {reviewSide && onResolveVr ? (
              <>
                <div className="text-xs text-[#716D65] dark:text-[#A8A298]">
                  Official Ruling for{' '}
                  <strong className={reviewSide === 'aka' ? 'text-[#C83E35] dark:text-[#F26B61]' : 'text-[#2861CE] dark:text-[#6CA2FF]'}>
                    {reviewSide === 'aka' ? 'AKA (Red)' : 'AO (Blue)'} VR Challenge
                  </strong>
                  :
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      onResolveVr(reviewSide, 'upheld');
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#32835C] hover:bg-[#296E4D] rounded-[10px] transition-colors"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    VR Upheld (Keep Card)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onResolveVr(reviewSide, 'rejected');
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-[#C83E35] hover:bg-[#B0342C] rounded-[10px] transition-colors"
                  >
                    <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                    VR Rejected (Forfeit Card)
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="text-xs text-[#716D65] dark:text-[#A8A298]">
                  Tip: Use Left / Right arrow keys to step frame-by-frame.
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] hover:bg-[#3A372F] dark:hover:bg-[#C9A45A] rounded-[10px] transition-colors"
                >
                  Return to Live Match
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
