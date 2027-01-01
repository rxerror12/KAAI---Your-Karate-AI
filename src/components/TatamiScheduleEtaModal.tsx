import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FastForward,
  MapPin,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import type { Bout, Bracket } from '../types';
import {
  calculateMatQueueEtas,
  loadTatamiScheduleConfig,
  saveTatamiScheduleConfig,
  type TatamiScheduleConfig,
} from '../utils/tatamiScheduleEta';

interface TatamiScheduleEtaModalProps {
  open: boolean;
  mats: string[];
  initialMat?: string;
  brackets: Bracket[];
  onClose: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function TatamiScheduleEtaModal({
  open,
  mats,
  initialMat,
  brackets,
  onClose,
  onNotify,
}: TatamiScheduleEtaModalProps) {
  const [selectedMat, setSelectedMat] = useState<string>(() => initialMat || mats[0] || 'Tatami 1');
  const [scheduleConfig, setScheduleConfig] = useState<TatamiScheduleConfig>(() =>
    loadTatamiScheduleConfig(),
  );
  const [role, setRole] = useState<'official' | 'manager'>('official');

  // Queued bouts for the active mat
  const upcomingBoutsForMat = useMemo(() => {
    const assigned = brackets.filter((b) => (b.tatami ?? '') === selectedMat);
    const list: Array<{ bout: Bout; bracket: Bracket }> = [];
    for (const br of assigned) {
      if (br.discipline === 'kata' && (br.kataMode ?? 'pool') === 'pool') continue;
      for (const round of br.rounds) {
        for (const bout of round) {
          if (!bout.isBye && !bout.winner && bout.aka && bout.ao) {
            list.push({ bout, bracket: br });
          }
        }
      }
    }
    return list.sort((a, b) => {
      const aActive = a.bout.status === 'in_progress' ? 0 : 1;
      const bActive = b.bout.status === 'in_progress' ? 0 : 1;
      return aActive - bActive || a.bout.number - b.bout.number;
    });
  }, [brackets, selectedMat]);

  // Real-time calculated ETAs
  const calculatedEtas = useMemo(
    () => calculateMatQueueEtas(upcomingBoutsForMat, selectedMat, scheduleConfig),
    [upcomingBoutsForMat, selectedMat, scheduleConfig],
  );

  if (!open) return null;

  const currentPacing =
    scheduleConfig.tatamiPacingMinutes[selectedMat] ?? scheduleConfig.defaultMinutesPerBout ?? 4.5;
  const currentDelay = scheduleConfig.tatamiDelayMinutes[selectedMat] ?? 0;
  const currentBreak = scheduleConfig.tatamiBreakNotice[selectedMat] ?? '';

  function handlePacingChange(val: number) {
    const clean = Math.max(1, Math.min(30, val));
    const next: TatamiScheduleConfig = {
      ...scheduleConfig,
      tatamiPacingMinutes: {
        ...scheduleConfig.tatamiPacingMinutes,
        [selectedMat]: clean,
      },
    };
    setScheduleConfig(next);
    saveTatamiScheduleConfig(next, role);
  }

  function handleDelayChange(minutesDeltaOrAbsolute: number, isAbsolute = false) {
    const nextVal = isAbsolute ? minutesDeltaOrAbsolute : currentDelay + minutesDeltaOrAbsolute;
    const clean = Math.max(-60, Math.min(240, nextVal));
    const next: TatamiScheduleConfig = {
      ...scheduleConfig,
      tatamiDelayMinutes: {
        ...scheduleConfig.tatamiDelayMinutes,
        [selectedMat]: clean,
      },
    };
    setScheduleConfig(next);
    saveTatamiScheduleConfig(next, role);
    onNotify(
      clean === 0
        ? `${selectedMat} set to On-Time (0 min delay).`
        : `${selectedMat} schedule adjusted by ${clean > 0 ? `+${clean}` : clean} minutes.`,
      'info',
    );
  }

  function handleBreakNoticeChange(notice: string) {
    const clean = notice.trim();
    const nextBreaks = { ...scheduleConfig.tatamiBreakNotice };
    if (clean) {
      nextBreaks[selectedMat] = clean;
    } else {
      delete nextBreaks[selectedMat];
    }
    const next: TatamiScheduleConfig = {
      ...scheduleConfig,
      tatamiBreakNotice: nextBreaks,
    };
    setScheduleConfig(next);
    saveTatamiScheduleConfig(next, role);
  }

  function handleBoutCustomEta(boutId: string, timeStr: string) {
    const clean = timeStr.trim();
    const nextCustom = { ...scheduleConfig.customBoutEtas };
    if (clean) {
      nextCustom[boutId] = clean;
    } else {
      delete nextCustom[boutId];
    }
    const next: TatamiScheduleConfig = {
      ...scheduleConfig,
      customBoutEtas: nextCustom,
    };
    setScheduleConfig(next);
    saveTatamiScheduleConfig(next, role);
  }

  function handleResetAllForMat() {
    const nextPacing = { ...scheduleConfig.tatamiPacingMinutes };
    delete nextPacing[selectedMat];
    const nextDelay = { ...scheduleConfig.tatamiDelayMinutes };
    delete nextDelay[selectedMat];
    const nextBreak = { ...scheduleConfig.tatamiBreakNotice };
    delete nextBreak[selectedMat];
    const nextCustom = { ...scheduleConfig.customBoutEtas };
    for (const item of upcomingBoutsForMat) {
      delete nextCustom[item.bout.id];
    }
    const next: TatamiScheduleConfig = {
      ...scheduleConfig,
      tatamiPacingMinutes: nextPacing,
      tatamiDelayMinutes: nextDelay,
      tatamiBreakNotice: nextBreak,
      customBoutEtas: nextCustom,
    };
    setScheduleConfig(next);
    saveTatamiScheduleConfig(next, role);
    onNotify(`Reset schedule defaults for ${selectedMat}.`, 'info');
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="eta-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-3xl rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] shadow-[0_24px_60px_rgba(39,37,31,0.16)] overflow-hidden my-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className="px-6 py-5 bg-[#FFFDF9] dark:bg-[#111111] border-b border-[#E8E2D8] dark:border-[#22201D] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/40 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5 text-[#B9954D] dark:text-[#D9B76E]" />
            </div>
            <div>
              <h2 id="eta-modal-title" className="text-lg font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                Tatami Schedule Pacing &amp; ETA Controls
              </h2>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
                Set bout pacing, match delays, breaks, or explicit start times — updates live on Spectator TV, Tatami Lobby, and Phone Companion.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 p-0.5 bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] text-xs">
              <button
                type="button"
                onClick={() => setRole('official')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                  role === 'official'
                    ? 'bg-[#2861CE] text-white shadow-sm'
                    : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                }`}
              >
                Official
              </button>
              <button
                type="button"
                onClick={() => setRole('manager')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition-colors ${
                  role === 'manager'
                    ? 'bg-[#B9954D] text-white font-bold shadow-sm'
                    : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                }`}
              >
                Tatami Manager
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] rounded-lg transition-colors"
              aria-label="Close schedule settings"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6 text-xs max-h-[80vh] overflow-y-auto bg-[#F7F4ED]/50 dark:bg-[#0A0A0A]">
          {/* MAT SELECTOR TABS */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-thin">
            {mats.map((m) => {
              const hasDelay = (scheduleConfig.tatamiDelayMinutes[m] ?? 0) !== 0;
              const hasBreak = Boolean(scheduleConfig.tatamiBreakNotice[m]?.trim());
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSelectedMat(m)}
                  className={`px-4 py-2 rounded-[10px] font-bold flex items-center gap-2 whitespace-nowrap transition-all border ${
                    selectedMat === m
                      ? 'bg-[#B9954D] border-[#B9954D] text-white shadow-sm'
                      : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298] hover:border-[#D8D0C2] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{m}</span>
                  {(hasDelay || hasBreak) && (
                    <span
                      className={`w-2 h-2 rounded-full ${
                        hasBreak ? 'bg-[#C83E35]' : 'bg-[#C28A35]'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* TOP CONTROLS: PACING & BUFFER/DELAY */}
          <div className="grid md:grid-cols-2 gap-5">
            {/* BOUT PACING */}
            <div className="rounded-2xl bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-extrabold text-sm text-[#27251F] dark:text-[#F5F2EB]">Bout Pacing (Minutes)</div>
                  <div className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
                    Average time per bout including walking, bow-in &amp; review.
                  </div>
                </div>
                <span className="text-base font-extrabold font-mono-tabular text-[#8A692B] dark:text-[#DFBE76]">
                  {currentPacing.toFixed(1)}m
                </span>
              </div>

              <div className="grid grid-cols-4 gap-2 pt-1">
                {[
                  { label: '3.0m', val: 3.0 },
                  { label: '4.0m', val: 4.0 },
                  { label: '5.0m', val: 5.0 },
                  { label: '6.0m', val: 6.0 },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => handlePacingChange(item.val)}
                    className={`py-1.5 rounded-lg border font-mono-tabular font-bold transition-colors ${
                      currentPacing === item.val
                        ? 'bg-[#2861CE] border-[#2861CE] text-white'
                        : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298] hover:border-[#B9954D] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="range"
                  min={1.5}
                  max={12}
                  step={0.5}
                  value={currentPacing}
                  onChange={(e) => handlePacingChange(Number(e.target.value))}
                  className="w-full accent-[#B9954D]"
                />
              </div>
            </div>

            {/* SCHEDULE DELAY / BUFFER */}
            <div className="rounded-2xl bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-extrabold text-sm text-[#27251F] dark:text-[#F5F2EB]">Schedule Offset / Delay</div>
                  <div className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
                    Shift all remaining bouts forward or back in time.
                  </div>
                </div>
                <span
                  className={`text-base font-extrabold font-mono-tabular ${
                    currentDelay > 0
                      ? 'text-[#C83E35] dark:text-[#F26B61]'
                      : currentDelay < 0
                        ? 'text-[#32835C] dark:text-[#4BC489]'
                        : 'text-[#716D65] dark:text-[#A8A298]'
                  }`}
                >
                  {currentDelay > 0 ? `+${currentDelay}m` : `${currentDelay}m`}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-2 pt-1">
                {[
                  { label: '+5m', val: 5 },
                  { label: '+10m', val: 10 },
                  { label: '+15m', val: 15 },
                  { label: 'On-Time', val: 0, isAbs: true },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => handleDelayChange(item.val, item.isAbs)}
                    className="py-1.5 rounded-lg border bg-[#FFFDF9] dark:bg-[#111111] border-[#D8D0C2] dark:border-[#302D28] font-mono-tabular font-bold text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] hover:border-[#B9954D] transition-colors"
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleDelayChange(-5)}
                  className="px-2.5 py-1 rounded-lg bg-[#F1EDE4] dark:bg-[#0A0A0A] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] text-[#27251F] dark:text-[#F5F2EB] font-semibold text-[11px]"
                >
                  -5 min
                </button>
                <button
                  type="button"
                  onClick={() => handleDelayChange(5)}
                  className="px-2.5 py-1 rounded-lg bg-[#F1EDE4] dark:bg-[#0A0A0A] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] text-[#27251F] dark:text-[#F5F2EB] font-semibold text-[11px]"
                >
                  +5 min
                </button>
                <button
                  type="button"
                  onClick={() => handleDelayChange(0, true)}
                  className="px-2.5 py-1 rounded-lg bg-[#F1EDE4] dark:bg-[#0A0A0A] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] font-semibold text-[11px] ml-auto"
                >
                  Reset Offset
                </button>
              </div>
            </div>
          </div>

          {/* MAT HOLD / BREAK NOTICE */}
          <div className="rounded-2xl bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-extrabold text-sm text-[#27251F] dark:text-[#F5F2EB]">Mat Hold / Break Announcement</div>
                <div className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
                  Broadcasts a prominent banner across Lobby TV and Spectator Phone Companion.
                </div>
              </div>
              {currentBreak && (
                <span className="px-2 py-0.5 rounded-lg bg-[#FCEEEC] dark:bg-[#241010] border border-[#C83E35]/35 text-[#C83E35] dark:text-[#F26B61] font-bold text-[10px] uppercase">
                  Active Notice
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {[
                'Lunch Break until 1:30 PM',
                'Medical Hold (10 mins)',
                'Medal Ceremony in progress',
                'Referee Briefing',
              ].map((text) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => handleBreakNoticeChange(text)}
                  className="px-2.5 py-1 rounded-lg bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] hover:border-[#B9954D] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] text-[11px] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] transition-colors"
                >
                  {text}
                </button>
              ))}
              {currentBreak && (
                <button
                  type="button"
                  onClick={() => handleBreakNoticeChange('')}
                  className="px-2.5 py-1 rounded-lg bg-[#FCEEEC] dark:bg-[#241010] border border-[#C83E35]/40 text-[#C83E35] dark:text-[#F26B61] text-[11px] font-bold hover:bg-[#FADFD9]"
                >
                  Clear Notice
                </button>
              )}
            </div>

            <input
              type="text"
              value={currentBreak}
              onChange={(e) => handleBreakNoticeChange(e.target.value)}
              placeholder="Or type custom announcement for this mat..."
              className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
            />
          </div>

          {/* UPCOMING BOUTS ETA PREVIEW & CUSTOM TIME OVERRIDES */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-extrabold text-sm text-[#27251F] dark:text-[#F5F2EB]">
                  Live Queue &amp; Start Time Projections ({upcomingBoutsForMat.length} Bouts)
                </div>
                <div className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
                  Each bout adjusts dynamically in real time. Officials can type a specific target time to lock a bout.
                </div>
              </div>

              <button
                type="button"
                onClick={handleResetAllForMat}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
              >
                <RotateCcw className="w-3 h-3" />
                Reset {selectedMat} Overrides
              </button>
            </div>

            {upcomingBoutsForMat.length > 0 ? (
              <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                {upcomingBoutsForMat.map(({ bout, bracket }, idx) => {
                  const eta = calculatedEtas.get(bout.id);
                  const isNow = idx === 0;
                  const isDeck = idx === 1;

                  return (
                    <div
                      key={bout.id}
                      className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                        isNow
                          ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/45'
                          : isDeck
                            ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]/45'
                            : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D]'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-3">
                        <span
                          className={`px-2 py-0.5 rounded-lg text-[10px] font-mono-tabular font-extrabold ${
                            isNow
                              ? 'bg-[#32835C] text-white'
                              : isDeck
                                ? 'bg-[#B9954D] text-white'
                                : 'bg-[#F1EDE4] dark:bg-[#0A0A0A] text-[#716D65] dark:text-[#A8A298]'
                          }`}
                        >
                          {eta?.queueBadge ?? `Queued #${idx + 1}`}
                        </span>

                        <div>
                          <div className="font-bold text-[#27251F] dark:text-[#F5F2EB] text-xs truncate">
                            Bout #{bout.number} · {bout.aka?.name ?? 'AKA'} vs {bout.ao?.name ?? 'AO'}
                          </div>
                          <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] truncate">
                            {bracket.divisionName}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <div className="text-xs font-mono-tabular font-extrabold text-[#8A692B] dark:text-[#DFBE76]">
                            {eta?.estimatedStartTimeStr ?? '--:--'}
                          </div>
                          <div className="text-[10px] text-[#716D65] dark:text-[#A8A298]">
                            {isNow
                              ? 'Running'
                              : eta?.minutesAway
                                ? `in ~${eta.minutesAway} mins`
                                : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            placeholder="Set ETA (e.g. 2:15 PM)"
                            value={scheduleConfig.customBoutEtas[bout.id] ?? ''}
                            onChange={(e) => handleBoutCustomEta(bout.id, e.target.value)}
                            className="w-28 px-2 py-1 text-[11px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
                          />
                          {scheduleConfig.customBoutEtas[bout.id] && (
                            <button
                              type="button"
                              onClick={() => handleBoutCustomEta(bout.id, '')}
                              title="Clear manual ETA override"
                              className="p-1 text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35]"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-8 text-center text-[#716D65] dark:text-[#A8A298] bg-[#FFFFFF] dark:bg-[#161616] rounded-xl border border-[#E8E2D8] dark:border-[#22201D]">
                No active or queued 1v1 bouts currently assigned to {selectedMat}.
              </div>
            )}
          </div>
        </div>

        {/* FOOTER */}
        <div className="px-6 py-4 bg-[#FFFDF9] dark:bg-[#111111] border-t border-[#E8E2D8] dark:border-[#22201D] flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-[#716D65] dark:text-[#A8A298]">
            <CheckCircle2 className="w-4 h-4 text-[#32835C] dark:text-[#4BC489]" />
            <span>Changes save instantly to live displays &amp; spectators.</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-[10px] bg-[#B9954D] hover:bg-[#A7833D] text-white text-xs font-extrabold transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
