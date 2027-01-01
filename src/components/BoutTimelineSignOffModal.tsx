import { useEffect, useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  CheckCircle2,
  Clock,
  Eraser,
  FileDown,
  FileSignature,
  Lock,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import type { Bout, BoutSignOff, BoutTimelineEntry, Bracket } from '../types';
import { getBoutRoundLabel } from '../utils/arenaSync';

interface BoutTimelineSignOffModalProps {
  open: boolean;
  bout: Bout;
  bracket: Bracket;
  timeline: BoutTimelineEntry[];
  signOff: BoutSignOff | null;
  liveAkaScore: number;
  liveAoScore: number;
  liveAkaSenshu: boolean;
  liveAoSenshu: boolean;
  onSaveSignOff: (signOff: BoutSignOff | null) => Promise<void>;
  onClose: () => void;
}

const SIGNER_ROLES = [
  'Tatami Chief',
  'Shushin (Center Referee)',
  'Table Official / Scorer',
  'Tournament Director',
] as const;

function safeFormatTime(dateVal?: string | number | null): string {
  if (!dateVal) return new Date().toLocaleTimeString();
  const d = new Date(dateVal);
  return Number.isNaN(d.getTime())
    ? new Date().toLocaleTimeString()
    : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function safeFormatDateTime(dateVal?: string | number | null): string {
  if (!dateVal) return new Date().toLocaleString();
  const d = new Date(dateVal);
  return Number.isNaN(d.getTime()) ? new Date().toLocaleString() : d.toLocaleString();
}

export function BoutTimelineSignOffModal({
  open,
  bout,
  bracket,
  timeline,
  signOff,
  liveAkaScore,
  liveAoScore,
  liveAkaSenshu,
  liveAoSenshu,
  onSaveSignOff,
  onClose,
}: BoutTimelineSignOffModalProps) {
  const [signedBy, setSignedBy] = useState(signOff?.signedBy ?? '');
  const [role, setRole] = useState<string>(signOff?.role ?? SIGNER_ROLES[0]);
  const [hasInk, setHasInk] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editingLocked, setEditingLocked] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setSignedBy(signOff?.signedBy ?? '');
    setRole(signOff?.role ?? SIGNER_ROLES[0]);
    setHasInk(false);
    setErrorMsg(null);
    setEditingLocked(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, signOff, onClose]);

  const showPad = !signOff || editingLocked;

  useEffect(() => {
    if (!open || !showPad) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#090E1A';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // Subtle baseline guide
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(24, canvas.height - 34);
    ctx.lineTo(canvas.width - 24, canvas.height - 34);
    ctx.stroke();
    setHasInk(false);
  }, [open, showPad]);

  if (!open) return null;

  const roundLabel = getBoutRoundLabel(bout, bracket.rounds.length);

  function getCanvasCoords(e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCanvasCoords(e);
    lastPointRef.current = pt;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    setHasInk(true);
    setErrorMsg(null);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !lastPointRef.current) return;
    const pt = getCanvasCoords(e);
    ctx.strokeStyle = '#F8FAFC';
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPointRef.current = pt;
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPointRef.current = null;
    try {
      canvasRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer already released
    }
  }

  function clearSignaturePad() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#090E1A';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(24, canvas.height - 34);
    ctx.lineTo(canvas.width - 24, canvas.height - 34);
    ctx.stroke();
    setHasInk(false);
  }

  async function handleConfirmSignOff(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = signedBy.trim() || role;

    setSaving(true);
    setErrorMsg(null);
    try {
      const dataUrl =
        hasInk && canvasRef.current ? canvasRef.current.toDataURL('image/png') : undefined;
      const nextSignOff: BoutSignOff = {
        signedBy: cleanName,
        role,
        ...(dataUrl ? { signatureDataUrl: dataUrl } : {}),
        signedAt: new Date().toISOString(),
      };
      await onSaveSignOff(nextSignOff);
      setEditingLocked(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save official lock.');
    } finally {
      setSaving(false);
    }
  }

  async function handleUnlockReSign() {
    setEditingLocked(true);
  }

  async function handleClearSavedSignOff() {
    setSaving(true);
    try {
      await onSaveSignOff(null);
      setEditingLocked(false);
      setHasInk(false);
    } finally {
      setSaving(false);
    }
  }

  function handleExportOfficialPdf() {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    let y = 44;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text('OFFICIAL TATAMI BOUT REPORT', 40, y);
    y += 18;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(
      `Division: ${bracket.divisionName}   |   Bout #${bout.number} (${roundLabel})${bracket.tatami ? `   |   ${bracket.tatami}` : ''}`,
      40,
      y,
    );
    y += 20;

    // Competitors & Score Box
    doc.setDrawColor(180);
    doc.rect(40, y, pageWidth - 80, 58);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(`AKA (RED): ${bout.aka?.name ?? 'TBD'} (${bout.aka?.dojo ?? ''})`, 52, y + 18);
    doc.text(
      `Score: ${liveAkaScore}${liveAkaSenshu ? ' [S]' : ''}`,
      pageWidth - 135,
      y + 18,
    );
    doc.text(`AO (BLUE): ${bout.ao?.name ?? 'TBD'} (${bout.ao?.dojo ?? ''})`, 52, y + 36);
    doc.text(
      `Score: ${liveAoScore}${liveAoSenshu ? ' [S]' : ''}`,
      pageWidth - 135,
      y + 36,
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.text(
      `Official Result: ${bout.winner ? `${bout.winner.name} (${bout.winReason || 'Decision'})` : 'Pending / In Progress'}`,
      52,
      y + 51,
    );
    y += 76;

    // Timeline Section
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(`Timestamped Bout Timeline (${timeline.length} events)`, 40, y);
    y += 14;
    doc.setDrawColor(210);
    doc.line(40, y, pageWidth - 40, y);
    y += 14;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    if (timeline.length === 0) {
      doc.text('No scoring or penalty events recorded yet.', 40, y);
      y += 18;
    } else {
      for (const entry of timeline) {
        if (y > 690) {
          doc.addPage();
          y = 44;
        }
        const wallTime = safeFormatTime(entry.recordedAt);
        const sideTag = entry.side ? `[${entry.side.toUpperCase()}] ` : '';
        const detail = entry.detail ? ` — ${entry.detail}` : '';
        doc.text(
          `${entry.matchClock} (${wallTime})  ${sideTag}${entry.action}${detail}`,
          44,
          y,
        );
        y += 14;
      }
    }

    y += 16;
    if (y > 670) {
      doc.addPage();
      y = 44;
    }

    // Official Sign-Off Box
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Official Tatami Sign-Off', 40, y);
    y += 10;
    doc.setDrawColor(160);
    doc.rect(40, y, pageWidth - 80, 96);

    if (signOff) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.text(`Verified By: ${signOff.signedBy} (${signOff.role})`, 52, y + 20);
      doc.text(
        `Locked At: ${safeFormatDateTime(signOff.signedAt)}`,
        52,
        y + 36,
      );
      if (signOff.signatureDataUrl) {
        try {
          doc.setFillColor(15, 23, 42);
          doc.rect(pageWidth - 230, y + 10, 175, 72, 'F');
          doc.addImage(signOff.signatureDataUrl, 'PNG', pageWidth - 226, y + 12, 167, 68);
        } catch {
          // Skip image embed if signature encoding fails
        }
      } else {
        doc.setFontSize(9);
        doc.text('Signature: Omitted (Optional)', pageWidth - 210, y + 48);
      }
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.text('Status: Unlocked (Optional Sign-Off)', 52, y + 24);
    }

    doc.save(`Bout_${bout.number}_Official_Report.pdf`);
  }

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-[#27251F]/45 dark:bg-black/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bout-timeline-signoff-title"
        className="w-full max-w-4xl max-h-[92vh] rounded-[20px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] shadow-[0_24px_64px_rgba(39,37,31,0.18)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className="px-6 py-4 bg-[#FFFDF9] dark:bg-[#111111] border-b border-[#EEE9E0] dark:border-[#1B1A17] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D8D0C2] dark:border-[#302D28] flex items-center justify-center">
              <FileSignature className="w-5 h-5 text-[#B9954D] dark:text-[#D9B76E]" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 id="bout-timeline-signoff-title" className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                  Bout #{bout.number} Timeline &amp; Optional Sign-Off
                </h2>
                {signOff ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] bg-[#32835C]/12 border border-[#32835C]/30 text-[#32835C] dark:text-[#4BC489] text-[10px] font-extrabold uppercase">
                    <ShieldCheck className="w-3 h-3" />
                    {signOff.signatureDataUrl ? 'Signed & Locked' : 'Timestamp Locked'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298] text-[10px] font-bold uppercase">
                    Optional
                  </span>
                )}
              </div>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298]">
                {bracket.divisionName} · {roundLabel}
                {bracket.tatami ? ` · ${bracket.tatami}` : ''} · AKA {liveAkaScore}
                {liveAkaSenshu ? ' (S)' : ''} vs AO {liveAoScore}
                {liveAoSenshu ? ' (S)' : ''}
                {bout.winner ? ` · Winner: ${bout.winner.name} (${bout.winReason || 'Decision'})` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportOfficialPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] border border-[#D8D0C2] dark:border-[#302D28] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] transition-colors"
            >
              <FileDown className="w-3.5 h-3.5 text-[#4776AD] dark:text-[#75ACE8]" />
              Export PDF Report
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close timeline and sign-off dialog"
              className="p-2 rounded-[10px] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* BODY */}
        <div className="flex-1 overflow-y-auto p-5 md:p-6 grid lg:grid-cols-12 gap-6 bg-[#FFFDF9] dark:bg-[#111111]">
          {/* LEFT: TIMESTAMPED TIMELINE */}
          <div className="lg:col-span-6 flex flex-col min-h-0">
            <div className="flex items-center justify-between mb-3">
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E]" />
                Match Clock Event Log ({timeline.length})
              </div>
              <span className="text-[11px] text-[#716D65] dark:text-[#A8A298]">Chronological audit trail</span>
            </div>

            <div className="flex-1 min-h-[260px] max-h-[420px] overflow-y-auto scrollbar-thin rounded-[16px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3 space-y-2">
              {timeline.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#A09A90] dark:text-[#787268]">
                  No match events logged yet. Score points, penalties, Senshu, or start the clock to record timestamps automatically.
                </div>
              ) : (
                timeline.map((ev) => {
                  const wall = safeFormatTime(ev.recordedAt);
                  return (
                    <div
                      key={ev.id}
                      className="flex items-start gap-2.5 px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] text-xs"
                    >
                      <span className="px-2 py-0.5 rounded-[8px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D8D0C2] dark:border-[#302D28] font-mono-tabular font-extrabold text-[#A7833D] dark:text-[#D4AF63] shrink-0">
                        {ev.matchClock}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {ev.side && (
                            <span
                              className={`px-1.5 py-0.2 rounded-[6px] text-[10px] font-extrabold uppercase ${
                                ev.side === 'aka'
                                  ? 'bg-[#C83E35]/10 text-[#C83E35] dark:text-[#F26B61] border border-[#C83E35]/25'
                                  : 'bg-[#2861CE]/10 text-[#2861CE] dark:text-[#6CA2FF] border border-[#2861CE]/25'
                              }`}
                            >
                              {ev.side}
                            </span>
                          )}
                          <span className="font-bold text-[#27251F] dark:text-[#F5F2EB]">{ev.action}</span>
                        </div>
                        {ev.detail && (
                          <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] mt-0.5">{ev.detail}</div>
                        )}
                      </div>
                      <span className="text-[10px] font-mono-tabular text-[#A09A90] dark:text-[#787268] shrink-0">
                        {wall}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* RIGHT: OPTIONAL OFFICIAL TIMESTAMP LOCK & SIGNATURE PAD */}
          <div className="lg:col-span-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
                <FileSignature className="w-4 h-4 text-[#32835C] dark:text-[#4BC489]" />
                Official Timestamp &amp; Sign-Off (Optional)
              </div>
              <span className="text-[11px] text-[#716D65] dark:text-[#A8A298]">Not required to complete bout</span>
            </div>

            {signOff && !editingLocked ? (
              <div className="rounded-[16px] bg-[#32835C]/6 border border-[#32835C]/25 p-4 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 text-[#32835C] dark:text-[#4BC489] font-bold text-sm">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    {signOff.signatureDataUrl
                      ? 'Official Report Signed & Locked'
                      : 'Timestamp Locked (Signature Omitted)'}
                  </div>
                  <Lock className="w-4 h-4 text-[#32835C] dark:text-[#4BC489] shrink-0" />
                </div>

                {signOff.signatureDataUrl ? (
                  <div className="rounded-[10px] bg-[#090E1A] border border-[#D8D0C2] dark:border-[#302D28] p-2 flex items-center justify-center">
                    <img
                      src={signOff.signatureDataUrl}
                      alt={`Signature of ${signOff.signedBy}`}
                      className="max-h-40 w-auto object-contain"
                    />
                  </div>
                ) : (
                  <div className="rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] border border-dashed border-[#D8D0C2] dark:border-[#302D28] px-3 py-5 text-center text-xs text-[#716D65] dark:text-[#A8A298]">
                    Locked without handwritten signature (signature is optional).
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] px-3 py-2">
                    <div className="text-[10px] text-[#716D65] dark:text-[#A8A298]">Official Name</div>
                    <div className="font-bold text-[#27251F] dark:text-[#F5F2EB] mt-0.5">{signOff.signedBy}</div>
                  </div>
                  <div className="rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] px-3 py-2">
                    <div className="text-[10px] text-[#716D65] dark:text-[#A8A298]">Role</div>
                    <div className="font-bold text-[#27251F] dark:text-[#F5F2EB] mt-0.5">{signOff.role}</div>
                  </div>
                </div>

                <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] font-mono-tabular">
                  Locked At: {safeFormatDateTime(signOff.signedAt)}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#32835C]/20">
                  <button
                    type="button"
                    onClick={() => void handleUnlockReSign()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] border border-[#D8D0C2] dark:border-[#302D28] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB]"
                  >
                    <Unlock className="w-3.5 h-3.5" />
                    Update / Re-Sign
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleClearSavedSignOff()}
                    className="px-3 py-2 rounded-[10px] bg-[#C83E35]/10 hover:bg-[#C83E35]/18 border border-[#C83E35]/30 text-xs font-semibold text-[#C83E35] dark:text-[#F26B61]"
                  >
                    Unlock / Clear
                  </button>
                </div>
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleConfirmSignOff(e)}
                className="rounded-[16px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3"
              >
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="signoff-name"
                      className="block text-[11px] font-semibold text-[#27251F] dark:text-[#F5F2EB] mb-1"
                    >
                      Official Name (Optional)
                    </label>
                    <input
                      id="signoff-name"
                      type="text"
                      value={signedBy}
                      onChange={(e) => setSignedBy(e.target.value)}
                      placeholder="Optional — defaults to role"
                      className="w-full px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="signoff-role"
                      className="block text-[11px] font-semibold text-[#27251F] dark:text-[#F5F2EB] mb-1"
                    >
                      Official Role
                    </label>
                    <select
                      id="signoff-role"
                      value={role}
                      onChange={(e) => setRole(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                    >
                      {SIGNER_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                      Touchscreen / Mouse Signature Pad (Optional)
                    </span>
                    <button
                      type="button"
                      onClick={clearSignaturePad}
                      className="inline-flex items-center gap-1 text-[11px] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
                    >
                      <Eraser className="w-3 h-3" />
                      Clear Pad
                    </button>
                  </div>

                  <div className="rounded-[12px] overflow-hidden border-2 border-dashed border-[#D8D0C2] dark:border-[#302D28] bg-[#090E1A]">
                    <canvas
                      ref={canvasRef}
                      width={520}
                      height={180}
                      onPointerDown={handlePointerDown}
                      onPointerMove={handlePointerMove}
                      onPointerUp={handlePointerUp}
                      onPointerCancel={handlePointerUp}
                      className="w-full h-40 touch-none cursor-crosshair block"
                    />
                  </div>
                  <p className="text-[10px] text-[#716D65] dark:text-[#A8A298] mt-1">
                    Optional: draw signature above line, or lock timestamp directly without signing.
                  </p>
                </div>

                {errorMsg && (
                  <div className="rounded-[10px] bg-[#C83E35]/10 border border-[#C83E35]/30 px-3 py-2 text-xs text-[#C83E35] dark:text-[#F26B61] font-medium">
                    {errorMsg}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  {editingLocked && (
                    <button
                      type="button"
                      onClick={() => setEditingLocked(false)}
                      className="px-3 py-2 rounded-[10px] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28]"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={saving}
                    className="ml-auto inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#32835C] hover:bg-[#296E4D] disabled:opacity-40 text-white text-xs font-extrabold transition-colors"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    {saving
                      ? 'Saving...'
                      : hasInk
                        ? 'Sign & Lock Report'
                        : 'Lock Timestamp (No Signature)'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
