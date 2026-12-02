import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CameraOff,
  CheckCircle2,
  Keyboard,
  QrCode,
  Scale,
  Search,
  Undo2,
  Volume2,
  X,
} from 'lucide-react';
import type { Athlete, BulkAthleteInput, Division } from '../types';
import { loadAppSettings } from '../utils/appSettings';
import { getAthletePassCode, parseCheckInScanInput } from '../utils/athleteStats';
import { speakIndianCallout } from '../utils/audio';
import { assignKumiteDivision, calcAge } from '../utils/tournament';

interface QrCheckInDeskModalProps {
  open: boolean;
  athletes: Athlete[];
  kumiteDivisions: Division[];
  ageCutoffDate?: string;
  hasBrackets?: boolean;
  onClose: () => void;
  onToggleCheckIn: (athleteId: string, checkedIn: boolean) => Promise<void>;
  onUpdateAthlete: (id: string, payload: BulkAthleteInput) => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function QrCheckInDeskModal({
  open,
  athletes,
  kumiteDivisions,
  ageCutoffDate,
  hasBrackets = false,
  onClose,
  onToggleCheckIn,
  onUpdateAthlete,
  onNotify,
}: QrCheckInDeskModalProps) {
  const [query, setQuery] = useState('');
  const [dojoFilter, setDojoFilter] = useState('all');
  const [tab, setTab] = useState<'pending' | 'checked-in' | 'all'>('pending');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [lastCheckedIn, setLastCheckedIn] = useState<Athlete | null>(null);
  const [selectedWeighInId, setSelectedWeighInId] = useState<string | null>(null);
  const [scaleWeightInput, setScaleWeightInput] = useState('');
  const [savingWeighIn, setSavingWeighIn] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastScanStampRef = useRef<{ id: string; at: number }>({ id: '', at: 0 });

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    if (!open) {
      stopCamera();
      setQuery('');
      setCameraError(null);
      setSelectedWeighInId(null);
      setScaleWeightInput('');
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 80);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      stopCamera();
    };
  }, [open, onClose, stopCamera]);

  const selectedWeighInAthlete = useMemo(
    () => athletes.find((a) => a.id === selectedWeighInId) ?? null,
    [athletes, selectedWeighInId],
  );

  function selectAthleteForWeighIn(athlete: Athlete) {
    setSelectedWeighInId(athlete.id);
    setScaleWeightInput(String(athlete.weight));
  }

  const parsedScaleWeight = parseFloat(scaleWeightInput);
  const validScaleWeight = Number.isFinite(parsedScaleWeight) && parsedScaleWeight > 0;
  const weighInPreview = useMemo(() => {
    if (!selectedWeighInAthlete || !validScaleWeight) return null;
    if (selectedWeighInAthlete.discipline === 'Kata') {
      return {
        targetKumiteDiv: '—',
        changed: false,
        isKataOnly: true,
      };
    }
    const targetKumiteDiv = assignKumiteDivision(
      selectedWeighInAthlete.gender,
      selectedWeighInAthlete.dob,
      parsedScaleWeight,
      kumiteDivisions,
      ageCutoffDate,
    );
    return {
      targetKumiteDiv,
      changed: targetKumiteDiv !== selectedWeighInAthlete.kumiteDivision,
      isKataOnly: false,
    };
  }, [
    selectedWeighInAthlete,
    validScaleWeight,
    parsedScaleWeight,
    kumiteDivisions,
    ageCutoffDate,
  ]);

  async function handleSaveWeighIn(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedWeighInAthlete || !validScaleWeight) {
      onNotify('Enter a valid positive scale weight in kg.', 'error');
      return;
    }
    setSavingWeighIn(true);
    try {
      const weightChanged = Math.abs(selectedWeighInAthlete.weight - parsedScaleWeight) > 0.001;
      if (weightChanged) {
        await onUpdateAthlete(selectedWeighInAthlete.id, {
          name: selectedWeighInAthlete.name,
          dob: selectedWeighInAthlete.dob,
          gender: selectedWeighInAthlete.gender,
          weight: parsedScaleWeight,
          dojo: selectedWeighInAthlete.dojo,
          discipline: selectedWeighInAthlete.discipline,
        });
      }
      if (!selectedWeighInAthlete.checkedIn) {
        await onToggleCheckIn(selectedWeighInAthlete.id, true);
      }

      const nextDiv = weighInPreview?.targetKumiteDiv ?? selectedWeighInAthlete.kumiteDivision;
      const moved = Boolean(weighInPreview?.changed);
      setLastCheckedIn({
        ...selectedWeighInAthlete,
        weight: parsedScaleWeight,
        kumiteDivision: nextDiv,
        checkedIn: true,
      });

      const cfg = loadAppSettings();
      if (cfg.announceOnCheckIn && cfg.voiceCalloutsEnabled) {
        speakIndianCallout(`${selectedWeighInAthlete.name} weighed in at ${parsedScaleWeight} kilograms`, {
          playChime: true,
        });
      }

      if (moved) {
        onNotify(
          `${selectedWeighInAthlete.name} (${parsedScaleWeight} kg) re-allocated to ${nextDiv} & Checked In.`,
          'success',
        );
      } else {
        onNotify(
          `${selectedWeighInAthlete.name} weighed in (${parsedScaleWeight} kg) & Checked In.`,
          'success',
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not save scale weight.',
        'error',
      );
    } finally {
      setSavingWeighIn(false);
    }
  }

  const markAthleteCheckIn = useCallback(
    async (athlete: Athlete, nextState = true) => {
      setBusyId(athlete.id);
      if (nextState) {
        setSelectedWeighInId(athlete.id);
        setScaleWeightInput(String(athlete.weight));
      }
      try {
        await onToggleCheckIn(athlete.id, nextState);
        if (nextState) {
          setLastCheckedIn({ ...athlete, checkedIn: true });
          const cfg = loadAppSettings();
          if (cfg.announceOnCheckIn && cfg.voiceCalloutsEnabled) {
            speakIndianCallout(`${athlete.name} checked in`, { playChime: true });
          }
          onNotify(`Checked In: ${athlete.name} (${getAthletePassCode(athlete.id)})`, 'success');
        } else {
          if (lastCheckedIn?.id === athlete.id) setLastCheckedIn(null);
          onNotify(`Marked ${athlete.name} as pending check-in.`, 'info');
        }
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Could not update check-in status.',
          'error',
        );
      } finally {
        setBusyId(null);
      }
    },
    [lastCheckedIn?.id, onNotify, onToggleCheckIn],
  );

  // Real-time Laptop Webcam QR Decoding Loop using jsQR
  useEffect(() => {
    if (!open || !cameraActive) return;

    let cancelled = false;
    let rafId = 0;
    let lastDecodeTime = 0;

    async function startStream() {
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'Camera access is unavailable in this browser/context. Use Pass Code or USB scanner on the right.',
        );
        setCameraActive(false);
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        const scanFrame = (now: number) => {
          if (cancelled) return;
          if (now - lastDecodeTime >= 150) {
            lastDecodeTime = now;
            const video = videoRef.current;
            const canvas = canvasRef.current;
            if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                  inversionAttempts: 'dontInvert',
                });
                if (decoded?.data) {
                  const matched = parseCheckInScanInput(decoded.data, athletes);
                  if (matched) {
                    const prev = lastScanStampRef.current;
                    if (prev.id !== matched.id || Date.now() - prev.at > 3000) {
                      lastScanStampRef.current = { id: matched.id, at: Date.now() };
                      if (!matched.checkedIn) {
                        void markAthleteCheckIn(matched, true);
                      } else {
                        setLastCheckedIn(matched);
                        setSelectedWeighInId(matched.id);
                        setScaleWeightInput(String(matched.weight));
                        onNotify(`${matched.name} is already checked in — loaded into Weigh-In Station.`, 'info');
                      }
                    }
                  }
                }
              }
            }
          }
          rafId = window.requestAnimationFrame(scanFrame);
        };
        rafId = window.requestAnimationFrame(scanFrame);
      } catch {
        if (!cancelled) {
          setCameraError(
            'Camera permission denied or no webcam found. You can still check athletes in instantly using Pass Codes or Name search.',
          );
          setCameraActive(false);
        }
      }
    }

    void startStream();

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      stopCamera();
    };
  }, [open, cameraActive, athletes, markAthleteCheckIn, onNotify, stopCamera]);

  const dojos = useMemo(() => {
    const set = new Set<string>();
    for (const a of athletes) {
      if (a.dojo.trim()) set.add(a.dojo.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [athletes]);

  const filteredList = useMemo(() => {
    const q = query.trim().toLowerCase();
    return athletes
      .filter((a) => {
        if (tab === 'pending' && a.checkedIn) return false;
        if (tab === 'checked-in' && !a.checkedIn) return false;
        if (dojoFilter !== 'all' && a.dojo.trim() !== dojoFilter) return false;
        if (!q) return true;
        const passCode = getAthletePassCode(a.id).toLowerCase();
        return (
          a.name.toLowerCase().includes(q) ||
          a.dojo.toLowerCase().includes(q) ||
          passCode.includes(q) ||
          passCode.replace('ka-', '').includes(q) ||
          a.id.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(Boolean(a.checkedIn)) - Number(Boolean(b.checkedIn)) || a.name.localeCompare(b.name));
  }, [athletes, tab, dojoFilter, query]);

  const checkedInCount = useMemo(
    () => athletes.filter((a) => Boolean(a.checkedIn)).length,
    [athletes],
  );
  const pendingCount = athletes.length - checkedInCount;

  async function handleLaptopInputSubmit(e: React.FormEvent) {
    e.preventDefault();
    const raw = query.trim();
    if (!raw) return;

    const exact = parseCheckInScanInput(raw, athletes);
    if (exact) {
      await markAthleteCheckIn(exact, true);
      setQuery('');
      inputRef.current?.focus();
      return;
    }

    if (filteredList.length === 1) {
      await markAthleteCheckIn(filteredList[0], true);
      setQuery('');
      inputRef.current?.focus();
      return;
    }

    if (filteredList.length > 1) {
      const firstPending = filteredList.find((a) => !a.checkedIn) ?? filteredList[0];
      await markAthleteCheckIn(firstPending, true);
      setQuery('');
      inputRef.current?.focus();
      return;
    }

    onNotify('No athlete matched that Pass Code, QR payload, or name.', 'info');
  }

  async function handleCheckInFilteredPending() {
    const toCheckIn = filteredList.filter((a) => !a.checkedIn);
    if (toCheckIn.length === 0) return;
    for (const ath of toCheckIn) {
      await onToggleCheckIn(ath.id, true);
    }
    onNotify(`Checked in ${toCheckIn.length} athletes.`, 'success');
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkin-desk-title"
        className="w-full max-w-5xl max-h-[90vh] rounded-2xl bg-[#0F172A] border border-slate-700/80 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className="px-6 py-4 bg-[#0B1120] border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center">
              <QrCode className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h2 id="checkin-desk-title" className="text-base font-extrabold text-white">
                Athlete Check-In Desk (QR &amp; Laptop Express)
              </h2>
              <p className="text-xs text-slate-400">
                <span className="font-mono-tabular text-emerald-400 font-bold">
                  {checkedInCount} Checked In
                </span>{' '}
                ·{' '}
                <span className="font-mono-tabular text-amber-300 font-bold">
                  {pendingCount} Pending
                </span>{' '}
                · Scan QR with laptop webcam, USB scanner, or type 4-digit Pass Code
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close check-in desk"
            className="p-2 rounded-lg text-slate-400 hover:text-white bg-slate-900 border border-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* LAST CHECKED IN CONFIRMATION BANNER */}
        {lastCheckedIn && (
          <div className="px-6 py-2.5 bg-emerald-950/70 border-b border-emerald-700/60 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-emerald-200 font-semibold">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                <strong className="text-white">{lastCheckedIn.name}</strong> ({lastCheckedIn.dojo}) ·{' '}
                <span className="font-mono-tabular text-amber-300">
                  {getAthletePassCode(lastCheckedIn.id)}
                </span>{' '}
                is now Checked In
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  speakIndianCallout(`${lastCheckedIn.name} checked in`, { playChime: false })
                }
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-emerald-900/70 hover:bg-emerald-800 text-emerald-200 font-semibold"
              >
                <Volume2 className="w-3 h-3" />
                Announce
              </button>
              <button
                type="button"
                onClick={() => void markAthleteCheckIn(lastCheckedIn, false)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 font-semibold"
              >
                <Undo2 className="w-3 h-3" />
                Undo
              </button>
            </div>
          </div>
        )}

        {/* BODY: LEFT CAMERA/SCANNER + RIGHT LAPTOP EXPRESS LIST */}
        <div className="flex-1 overflow-y-auto p-5 md:p-6 grid lg:grid-cols-12 gap-6">
          {/* LEFT: WEBCAM SCANNER + LAPTOP TIPS */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
                  <Camera className="w-4 h-4 text-blue-400" />
                  Laptop Webcam QR Scanner
                </div>
                <button
                  type="button"
                  onClick={() => setCameraActive((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    cameraActive
                      ? 'bg-rose-600 hover:bg-rose-500 text-white'
                      : 'bg-blue-600 hover:bg-blue-500 text-white'
                  }`}
                >
                  {cameraActive ? (
                    <>
                      <CameraOff className="w-3.5 h-3.5" />
                      Stop Camera
                    </>
                  ) : (
                    <>
                      <Camera className="w-3.5 h-3.5" />
                      Start Camera
                    </>
                  )}
                </button>
              </div>

              <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-[#070B14] border border-slate-800 flex items-center justify-center">
                {cameraActive ? (
                  <>
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                    <div className="pointer-events-none absolute inset-6 border-2 border-emerald-400/70 rounded-xl" />
                  </>
                ) : (
                  <div className="text-center p-5 space-y-2">
                    <QrCode className="w-10 h-10 text-slate-600 mx-auto" />
                    <div className="text-xs font-semibold text-slate-300">
                      Hold an athlete&apos;s QR Pass up to your laptop webcam
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Works completely offline — decodes both Smart URL QRs and 0-Internet Text QRs.
                    </p>
                  </div>
                )}
                <canvas ref={canvasRef} className="hidden" />
              </div>

              {cameraError && (
                <div className="rounded-lg bg-amber-950/50 border border-amber-700/60 px-3 py-2 text-[11px] text-amber-200">
                  {cameraError}
                </div>
              )}
            </div>

            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 space-y-2 text-xs">
              <div className="font-extrabold text-amber-300 flex items-center gap-1.5">
                <Keyboard className="w-4 h-4" />
                Fast Laptop Shortcuts (No Camera Needed)
              </div>
              <ul className="space-y-1.5 text-[11px] text-slate-400 list-disc pl-4">
                <li>
                  Type the <strong className="text-slate-200">4-digit Pass Code</strong> shown on the athlete&apos;s badge (e.g. <span className="font-mono-tabular text-amber-300">4829</span>) and press <strong className="text-slate-200">Enter</strong>.
                </li>
                <li>
                  Type an athlete&apos;s <strong className="text-slate-200">Name</strong> or filter by <strong className="text-slate-200">Dojo</strong> and click <strong className="text-emerald-300">Check In</strong>.
                </li>
                <li>
                  Plug in any USB 2D Barcode/QR scanner — keep the search box focused and scan away.
                </li>
              </ul>
            </div>
          </div>

          {/* RIGHT: INSTANT PASS CODE / USB SCANNER / DOJO QUEUE */}
          <div className="lg:col-span-7 flex flex-col gap-4 min-h-0">
            <form onSubmit={(e) => void handleLaptopInputSubmit(e)} className="flex gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Scan QR / type 4-digit Pass Code (e.g. 4829) or Athlete Name..."
                  className="w-full pl-10 pr-4 py-2.5 text-sm bg-slate-950 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold whitespace-nowrap shrink-0"
              >
                Check In (Enter)
              </button>
            </form>

            {/* LIVE WEIGH-IN RE-ALLOCATION STATION */}
            <div className="rounded-xl bg-slate-950 border border-slate-800 p-3.5">
              {selectedWeighInAthlete ? (
                <form onSubmit={(e) => void handleSaveWeighIn(e)} className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <Scale className="w-4 h-4 text-cyan-400 shrink-0" />
                      <span className="font-extrabold text-white">
                        Live Weigh-In Station · {selectedWeighInAthlete.name}
                      </span>
                      <span className="text-slate-400">
                        ({selectedWeighInAthlete.gender} · Age{' '}
                        {calcAge(selectedWeighInAthlete.dob, ageCutoffDate) ?? '—'} ·{' '}
                        {selectedWeighInAthlete.dojo})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedWeighInId(null)}
                      className="text-[11px] text-slate-400 hover:text-white"
                    >
                      Close
                    </button>
                  </div>

                  <div className="flex flex-wrap items-end gap-3">
                    <div className="w-36">
                      <label
                        htmlFor="live-scale-weight"
                        className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                      >
                        Scale Weight (kg)
                      </label>
                      <input
                        id="live-scale-weight"
                        type="number"
                        step="0.1"
                        min="1"
                        value={scaleWeightInput}
                        onChange={(e) => setScaleWeightInput(e.target.value)}
                        className="w-full px-3 py-1.5 text-sm font-mono-tabular font-bold bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>

                    <div className="flex-1 min-w-[200px] text-xs">
                      {weighInPreview?.isKataOnly ? (
                        <div className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
                          Kata-only athlete — weight recorded for profile; no Kumite weight bracket needed.
                        </div>
                      ) : weighInPreview?.changed ? (
                        <div className="px-3 py-2 rounded-lg bg-amber-950/60 border border-amber-500/70 text-amber-200">
                          <div className="font-extrabold flex items-center gap-1.5 text-amber-300">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            Weight Limit Missed — Auto Re-Allocation Ready
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 flex-wrap font-mono-tabular text-[11px]">
                            <span className="line-through text-slate-400">
                              {selectedWeighInAthlete.kumiteDivision}
                            </span>
                            <ArrowRight className="w-3 h-3 text-amber-400" />
                            <span className="font-bold text-white">
                              {weighInPreview.targetKumiteDiv}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="px-3 py-2 rounded-lg bg-emerald-950/40 border border-emerald-700/60 text-emerald-200">
                          <span className="font-bold">On Weight:</span>{' '}
                          <span className="font-mono-tabular">
                            {weighInPreview?.targetKumiteDiv ?? selectedWeighInAthlete.kumiteDivision}
                          </span>
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={savingWeighIn || !validScaleWeight}
                      className={`px-3.5 py-2 rounded-lg text-xs font-extrabold whitespace-nowrap shrink-0 disabled:opacity-40 transition-colors ${
                        weighInPreview?.changed
                          ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                          : 'bg-cyan-600 hover:bg-cyan-500 text-white'
                      }`}
                    >
                      {savingWeighIn
                        ? 'Saving...'
                        : weighInPreview?.changed
                          ? 'Move Division & Check In'
                          : 'Save Weight & Check In'}
                    </button>
                  </div>

                  {hasBrackets && weighInPreview?.changed && (
                    <div className="text-[11px] text-amber-300/90">
                      Note: Brackets are already generated — regenerate brackets after weigh-in moves to reflect updated weight divisions.
                    </div>
                  )}
                </form>
              ) : (
                <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                  <div className="flex items-center gap-2">
                    <Scale className="w-4 h-4 text-cyan-400 shrink-0" />
                    <span>
                      <strong className="text-slate-200">Live Weigh-In Station:</strong> Scan a badge or click <strong className="text-cyan-300">Weigh-In</strong> on any athlete below to enter official scale weight &amp; auto-move divisions.
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* FILTERS BAR */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
                {(
                  [
                    { id: 'pending', label: `Pending (${pendingCount})` },
                    { id: 'checked-in', label: `In (${checkedInCount})` },
                    { id: 'all', label: `All (${athletes.length})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`px-3 py-1 rounded-md text-xs font-bold transition-colors ${
                      tab === item.id
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <select
                  aria-label="Filter by Dojo"
                  value={dojoFilter}
                  onChange={(e) => setDojoFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-200"
                >
                  <option value="all">All Dojos</option>
                  {dojos.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>

                {dojoFilter !== 'all' &&
                  filteredList.some((a) => !a.checkedIn) && (
                    <button
                      type="button"
                      onClick={() => void handleCheckInFilteredPending()}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold whitespace-nowrap"
                    >
                      Check In Entire Dojo
                    </button>
                  )}
              </div>
            </div>

            {/* ATHLETE QUEUE LIST */}
            <div className="flex-1 min-h-[260px] max-h-[420px] overflow-y-auto scrollbar-thin rounded-xl bg-slate-950 border border-slate-800 divide-y divide-slate-800/70">
              {filteredList.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  {athletes.length === 0
                    ? 'No athletes registered yet.'
                    : tab === 'pending' && pendingCount === 0
                      ? 'All athletes are checked in!'
                      : 'No matching athletes found.'}
                </div>
              ) : (
                filteredList.map((a) => {
                  const passCode = getAthletePassCode(a.id);
                  const isSelected = selectedWeighInId === a.id;
                  return (
                    <div
                      key={a.id}
                      className={`px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                        isSelected ? 'bg-cyan-950/30' : 'hover:bg-slate-900/50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono-tabular font-extrabold text-amber-300">
                            {passCode}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className="font-bold text-white truncate">{a.name}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 truncate mt-0.5">
                          {a.dojo} · {a.discipline} · <span className="font-mono-tabular text-slate-200">{a.weight} kg</span>
                          {a.discipline !== 'Kata' && a.kumiteDivision !== '—' && (
                            <> · <span className="text-cyan-300">{a.kumiteDivision}</span></>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => selectAthleteForWeighIn(a)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                            isSelected
                              ? 'bg-cyan-600 border-cyan-500 text-white'
                              : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-cyan-300'
                          }`}
                        >
                          <Scale className="w-3 h-3" />
                          Weigh-In
                        </button>
                        <button
                          type="button"
                          disabled={busyId === a.id}
                          onClick={() => void markAthleteCheckIn(a, !a.checkedIn)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors ${
                            a.checkedIn
                              ? 'bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-700/50'
                              : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                          }`}
                        >
                          {busyId === a.id
                            ? 'Saving...'
                            : a.checkedIn
                              ? 'Checked In ✓'
                              : 'Check In'}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
