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
import { loadAppSettings, subscribeAppSettings } from '../utils/appSettings';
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
  const [directCheckInEnabled, setDirectCheckInEnabled] = useState<boolean>(
    () => loadAppSettings().directCheckInEnabled,
  );

  useEffect(() => {
    return subscribeAppSettings((next) => {
      setDirectCheckInEnabled(next.directCheckInEnabled);
    });
  }, []);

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
      const cfg = loadAppSettings();
      if (nextState && !cfg.directCheckInEnabled) {
        setSelectedWeighInId(athlete.id);
        setScaleWeightInput(String(athlete.weight));
      }
      try {
        await onToggleCheckIn(athlete.id, nextState);
        if (nextState) {
          setLastCheckedIn({ ...athlete, checkedIn: true });
          if (cfg.announceOnCheckIn && cfg.voiceCalloutsEnabled) {
            speakIndianCallout(`${athlete.name} checked in`, { playChime: true });
          }
          onNotify(`Checked In: ${athlete.name} (${getAthletePassCode(athlete.id)})`, 'success');
          if (cfg.directCheckInEnabled) {
            inputRef.current?.focus();
          }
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
                        const cfg = loadAppSettings();
                        if (!cfg.directCheckInEnabled) {
                          setSelectedWeighInId(matched.id);
                          setScaleWeightInput(String(matched.weight));
                          onNotify(`${matched.name} is already checked in — loaded into Weigh-In Station.`, 'info');
                        } else {
                          onNotify(`${matched.name} is already checked in.`, 'info');
                        }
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkin-desk-title"
        className="w-full max-w-5xl max-h-[90vh] rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] shadow-[0_24px_60px_rgba(39,37,31,0.16)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className="px-6 py-4 bg-[#FFFDF9] dark:bg-[#111111] border-b border-[#E8E2D8] dark:border-[#22201D] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#EBF5F0] dark:bg-[#0E2118] border border-[#32835C]/35 flex items-center justify-center">
              <QrCode className="w-5 h-5 text-[#32835C] dark:text-[#4BC489]" />
            </div>
            <div>
              <h2 id="checkin-desk-title" className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                Athlete Check-In Desk (QR &amp; Laptop Express)
              </h2>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298]">
                <span className="font-mono-tabular text-[#296D4C] dark:text-[#5AD197] font-bold">
                  {checkedInCount} Checked In
                </span>{' '}
                ·{' '}
                <span className="font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] font-bold">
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
            className="p-2 rounded-lg text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] bg-[#FFFDF9] dark:bg-[#111111] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* LAST CHECKED IN CONFIRMATION BANNER */}
        {lastCheckedIn && (
          <div className="px-6 py-2.5 bg-[#EBF5F0] dark:bg-[#0E2118] border-b border-[#32835C]/30 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-[#296D4C] dark:text-[#5AD197] font-semibold">
              <CheckCircle2 className="w-4 h-4 text-[#32835C] dark:text-[#4BC489] shrink-0" />
              <span>
                <strong className="text-[#27251F] dark:text-[#F5F2EB]">{lastCheckedIn.name}</strong> ({lastCheckedIn.dojo}) ·{' '}
                <span className="font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] font-bold">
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
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] text-[#296D4C] dark:text-[#5AD197] border border-[#32835C]/35 font-semibold"
              >
                <Volume2 className="w-3 h-3" />
                Announce
              </button>
              <button
                type="button"
                onClick={() => void markAthleteCheckIn(lastCheckedIn, false)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] text-[#27251F] dark:text-[#F5F2EB] border border-[#D8D0C2] dark:border-[#302D28] font-semibold"
              >
                <Undo2 className="w-3 h-3" />
                Undo
              </button>
            </div>
          </div>
        )}

        {/* BODY: LEFT CAMERA/SCANNER + RIGHT LAPTOP EXPRESS LIST */}
        <div className="flex-1 overflow-y-auto p-5 md:p-6 grid lg:grid-cols-12 gap-6 bg-[#F7F4ED]/50 dark:bg-[#0A0A0A]">
          {/* LEFT: WEBCAM SCANNER + LAPTOP TIPS */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
                  <Camera className="w-4 h-4 text-[#2861CE] dark:text-[#6CA2FF]" />
                  Laptop Webcam QR Scanner
                </div>
                <button
                  type="button"
                  onClick={() => setCameraActive((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] text-xs font-bold transition-colors ${
                    cameraActive
                      ? 'bg-[#C83E35] hover:bg-[#B2332B] text-white'
                      : 'bg-[#2861CE] hover:bg-[#2050AE] text-white'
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

              <div className="relative aspect-[4/3] w-full rounded-xl overflow-hidden bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] flex items-center justify-center">
                {cameraActive ? (
                  <>
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                    <div className="pointer-events-none absolute inset-6 border-2 border-[#32835C] rounded-xl" />
                  </>
                ) : (
                  <div className="text-center p-5 space-y-2">
                    <QrCode className="w-10 h-10 text-[#A09A90] dark:text-[#787268] mx-auto" />
                    <div className="text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                      Hold an athlete&apos;s QR Pass up to your laptop webcam
                    </div>
                    <p className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
                      Works completely offline — decodes both Smart URL QRs and 0-Internet Text QRs.
                    </p>
                  </div>
                )}
                <canvas ref={canvasRef} className="hidden" />
              </div>

              {cameraError && (
                <div className="rounded-lg bg-[#FDF5E7] dark:bg-[#241A0C] border border-[#C28A35]/40 px-3 py-2 text-[11px] text-[#9C6C22] dark:text-[#EAB354]">
                  {cameraError}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-2 text-xs shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
              <div className="font-extrabold text-[#8A692B] dark:text-[#DFBE76] flex items-center gap-1.5">
                <Keyboard className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E]" />
                Fast Laptop Shortcuts (No Camera Needed)
              </div>
              <ul className="space-y-1.5 text-[11px] text-[#716D65] dark:text-[#A8A298] list-disc pl-4">
                <li>
                  Type the <strong className="text-[#27251F] dark:text-[#F5F2EB]">4-digit Pass Code</strong> shown on the athlete&apos;s badge (e.g. <span className="font-mono-tabular font-bold text-[#8A692B] dark:text-[#DFBE76]">4829</span>) and press <strong className="text-[#27251F] dark:text-[#F5F2EB]">Enter</strong>.
                </li>
                <li>
                  Type an athlete&apos;s <strong className="text-[#27251F] dark:text-[#F5F2EB]">Name</strong> or filter by <strong className="text-[#27251F] dark:text-[#F5F2EB]">Dojo</strong> and click <strong className="text-[#296D4C] dark:text-[#5AD197]">Check In</strong>.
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
                <Search className="w-4 h-4 text-[#A09A90] dark:text-[#787268] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Scan QR / type 4-digit Pass Code (e.g. 4829) or Athlete Name..."
                  className="w-full pl-10 pr-4 py-2.5 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#32835C]"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2.5 rounded-[10px] bg-[#32835C] hover:bg-[#296D4C] text-white text-xs font-extrabold whitespace-nowrap shrink-0"
              >
                Check In (Enter)
              </button>
            </form>

            {/* LIVE WEIGH-IN RE-ALLOCATION STATION */}
            {(!directCheckInEnabled || selectedWeighInAthlete) && (
            <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-3.5 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
              {selectedWeighInAthlete ? (
                <form onSubmit={(e) => void handleSaveWeighIn(e)} className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <Scale className="w-4 h-4 text-[#4776AD] dark:text-[#75ACE8] shrink-0" />
                      <span className="font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                        Live Weigh-In Station · {selectedWeighInAthlete.name}
                      </span>
                      <span className="text-[#716D65] dark:text-[#A8A298]">
                        ({selectedWeighInAthlete.gender} · Age{' '}
                        {calcAge(selectedWeighInAthlete.dob, ageCutoffDate) ?? '—'} ·{' '}
                        {selectedWeighInAthlete.dojo})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedWeighInId(null)}
                      className="text-[11px] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
                    >
                      Close
                    </button>
                  </div>

                  <div className="flex flex-wrap items-end gap-3">
                    <div className="w-36">
                      <label
                        htmlFor="live-scale-weight"
                        className="block text-[10px] font-bold uppercase tracking-wider text-[#716D65] dark:text-[#A8A298] mb-1"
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
                        className="w-full px-3 py-1.5 text-sm font-mono-tabular font-bold bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                      />
                    </div>

                    <div className="flex-1 min-w-[200px] text-xs">
                      {weighInPreview?.isKataOnly ? (
                        <div className="px-3 py-2 rounded-lg bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298]">
                          Kata-only athlete — weight recorded for profile; no Kumite weight bracket needed.
                        </div>
                      ) : weighInPreview?.changed ? (
                        <div className="px-3 py-2 rounded-lg bg-[#FDF5E7] dark:bg-[#241A0C] border border-[#C28A35]/50 text-[#9C6C22] dark:text-[#EAB354]">
                          <div className="font-extrabold flex items-center gap-1.5 text-[#9C6C22] dark:text-[#EAB354]">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            Weight Limit Missed — Auto Re-Allocation Ready
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 flex-wrap font-mono-tabular text-[11px]">
                            <span className="line-through text-[#716D65] dark:text-[#A8A298]">
                              {selectedWeighInAthlete.kumiteDivision}
                            </span>
                            <ArrowRight className="w-3 h-3 text-[#C28A35] dark:text-[#E5AC4E]" />
                            <span className="font-bold text-[#27251F] dark:text-[#F5F2EB]">
                              {weighInPreview.targetKumiteDiv}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="px-3 py-2 rounded-lg bg-[#EBF5F0] dark:bg-[#0E2118] border border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]">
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
                      className={`px-3.5 py-2 rounded-[10px] text-xs font-bold whitespace-nowrap shrink-0 disabled:opacity-40 transition-colors ${
                        weighInPreview?.changed
                          ? 'bg-[#C28A35] hover:bg-[#A77428] text-white'
                          : 'bg-[#B9954D] hover:bg-[#A7833D] text-white'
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
                    <div className="text-[11px] text-[#9C6C22] dark:text-[#EAB354]">
                      Note: Brackets are already generated — regenerate brackets after weigh-in moves to reflect updated weight divisions.
                    </div>
                  )}
                </form>
              ) : (
                <div className="flex items-center justify-between gap-2 text-xs text-[#716D65] dark:text-[#A8A298]">
                  <div className="flex items-center gap-2">
                    <Scale className="w-4 h-4 text-[#8A692B] dark:text-[#DFBE76] shrink-0" />
                    <span>
                      <strong className="text-[#27251F] dark:text-[#F5F2EB]">Live Weigh-In Station:</strong> Scan a badge or click <strong className="text-[#8A692B] dark:text-[#DFBE76]">Weigh-In</strong> on any athlete below to enter official scale weight &amp; auto-move divisions.
                    </span>
                  </div>
                </div>
              )}
            </div>
            )}

            {/* FILTERS BAR */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px]">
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
                    className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors ${
                      tab === item.id
                        ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] shadow-sm border border-[#E8E2D8] dark:border-[#22201D]'
                        : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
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
                  className="px-3 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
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
                      className="px-3 py-1.5 rounded-[10px] bg-[#32835C] hover:bg-[#296D4C] text-white text-xs font-bold whitespace-nowrap transition-colors"
                    >
                      Check In Entire Dojo
                    </button>
                  )}
              </div>
            </div>

            {/* ATHLETE QUEUE LIST */}
            <div className="flex-1 min-h-[260px] max-h-[420px] overflow-y-auto scrollbar-thin rounded-xl bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] divide-y divide-[#EEE9E0] dark:divide-[#1B1A17]">
              {filteredList.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#716D65] dark:text-[#A8A298]">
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
                        isSelected ? 'bg-[#F5F0E5] dark:bg-[#1C1810]' : 'hover:bg-[#FFFDF9] dark:hover:bg-[#161616]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono-tabular font-extrabold text-[#8A692B] dark:text-[#DFBE76]">
                            {passCode}
                          </span>
                          <span className="text-[#D8D0C2] dark:text-[#3A372F]">·</span>
                          <span className="font-bold text-[#27251F] dark:text-[#F5F2EB] truncate">{a.name}</span>
                        </div>
                        <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] truncate mt-0.5">
                          {a.dojo} · {a.discipline} · <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB]">{a.weight} kg</span>
                          {a.discipline !== 'Kata' && a.kumiteDivision !== '—' && (
                            <> · <span className="text-[#4776AD] dark:text-[#75ACE8] font-semibold">{a.kumiteDivision}</span></>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => selectAthleteForWeighIn(a)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[10px] text-xs font-bold border transition-colors ${
                            isSelected
                              ? 'bg-[#B9954D] border-[#B9954D] text-white'
                              : 'bg-[#FFFDF9] dark:bg-[#111111] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border-[#D8D0C2] dark:border-[#302D28] text-[#8A692B] dark:text-[#DFBE76]'
                          }`}
                        >
                          <Scale className="w-3 h-3" />
                          Weigh-In
                        </button>
                        <button
                          type="button"
                          disabled={busyId === a.id}
                          onClick={() => void markAthleteCheckIn(a, !a.checkedIn)}
                          className={`px-3 py-1.5 rounded-[10px] text-xs font-bold whitespace-nowrap transition-colors ${
                            a.checkedIn
                              ? 'bg-[#EBF5F0] dark:bg-[#0E2118] hover:bg-[#DCEEE4] text-[#296D4C] dark:text-[#5AD197] border border-[#32835C]/40'
                              : 'bg-[#32835C] hover:bg-[#296D4C] text-white'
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
