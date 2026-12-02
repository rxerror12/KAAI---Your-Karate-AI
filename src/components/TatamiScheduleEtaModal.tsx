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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-3xl rounded-2xl bg-[#0B1120] border border-slate-700/80 shadow-2xl overflow-hidden my-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className="px-6 py-5 bg-[#0F172A] border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-400/15 border border-amber-400/30 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h2 id="eta-modal-title" className="text-lg font-extrabold text-white">
                Tatami Schedule Pacing &amp; ETA Controls
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Set bout pacing, match delays, breaks, or explicit start times — updates live on Spectator TV, Tatami Lobby, and Phone Companion.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 p-0.5 bg-slate-900 border border-slate-800 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setRole('official')}
                className={`px-2.5 py-1 rounded font-semibold transition-colors ${
                  role === 'official'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Official
              </button>
              <button
                type="button"
                onClick={() => setRole('manager')}
                className={`px-2.5 py-1 rounded font-semibold transition-colors ${
                  role === 'manager'
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Tatami Manager
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg transition-colors"
              aria-label="Close schedule settings"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6 text-xs max-h-[80vh] overflow-y-auto">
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
                  className={`px-4 py-2 rounded-xl font-bold flex items-center gap-2 whitespace-nowrap transition-all border ${
                    selectedMat === m
                      ? 'bg-amber-400 border-amber-300 text-slate-950 shadow-lg shadow-amber-400/20'
                      : 'bg-slate-900/80 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>{m}</span>
                  {(hasDelay || hasBreak) && (
                    <span
                      className={`w-2 h-2 rounded-full ${
                        hasBreak ? 'bg-rose-500' : 'bg-amber-500'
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
            <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-extrabold text-sm text-white">Bout Pacing (Minutes)</div>
                  <div className="text-[11px] text-slate-400">
                    Average time per bout including walking, bow-in &amp; review.
                  </div>
                </div>
                <span className="text-base font-extrabold font-mono-tabular text-amber-300">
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
                        ? 'bg-blue-600 border-blue-500 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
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
                  className="w-full accent-amber-400"
                />
              </div>
            </div>

            {/* SCHEDULE DELAY / BUFFER */}
            <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-extrabold text-sm text-white">Schedule Offset / Delay</div>
                  <div className="text-[11px] text-slate-400">
                    Shift all remaining bouts forward or back in time.
                  </div>
                </div>
                <span
                  className={`text-base font-extrabold font-mono-tabular ${
                    currentDelay > 0
                      ? 'text-rose-400'
                      : currentDelay < 0
                        ? 'text-emerald-400'
                        : 'text-slate-300'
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
                    className="py-1.5 rounded-lg border bg-slate-950 border-slate-800 font-mono-tabular font-bold text-slate-200 hover:border-slate-700 transition-colors"
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleDelayChange(-5)}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-[11px]"
                >
                  -5 min
                </button>
                <button
                  type="button"
                  onClick={() => handleDelayChange(5)}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-[11px]"
                >
                  +5 min
                </button>
                <button
                  type="button"
                  onClick={() => handleDelayChange(0, true)}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white font-semibold text-[11px] ml-auto"
                >
                  Reset Offset
                </button>
              </div>
            </div>
          </div>

          {/* MAT HOLD / BREAK NOTICE */}
          <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-extrabold text-sm text-white">Mat Hold / Break Announcement</div>
                <div className="text-[11px] text-slate-400">
                  Broadcasts a prominent banner across Lobby TV and Spectator Phone Companion.
                </div>
              </div>
              {currentBreak && (
                <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/50 text-rose-300 font-bold text-[10px] uppercase">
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
                  className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 hover:border-slate-700 text-[11px] text-slate-300"
                >
                  {text}
                </button>
              ))}
              {currentBreak && (
                <button
                  type="button"
                  onClick={() => handleBreakNoticeChange('')}
                  className="px-2.5 py-1 rounded-lg bg-rose-950/60 border border-rose-800 text-rose-200 text-[11px] font-bold"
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
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-400"
            />
          </div>

          {/* UPCOMING BOUTS ETA PREVIEW & CUSTOM TIME OVERRIDES */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-extrabold text-sm text-white">
                  Live Queue &amp; Start Time Projections ({upcomingBoutsForMat.length} Bouts)
                </div>
                <div className="text-[11px] text-slate-400">
                  Each bout adjusts dynamically in real time. Officials can type a specific target time to lock a bout.
                </div>
              </div>

              <button
                type="button"
                onClick={handleResetAllForMat}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 hover:text-white"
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
                          ? 'bg-emerald-950/30 border-emerald-500/50'
                          : isDeck
                            ? 'bg-amber-950/20 border-amber-500/40'
                            : 'bg-slate-900/50 border-slate-800'
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-mono-tabular font-extrabold ${
                            isNow
                              ? 'bg-emerald-500 text-slate-950'
                              : isDeck
                                ? 'bg-amber-400 text-slate-950'
                                : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {eta?.queueBadge ?? `Queued #${idx + 1}`}
                        </span>

                        <div>
                          <div className="font-bold text-white text-xs truncate">
                            Bout #{bout.number} · {bout.aka?.name ?? 'AKA'} vs {bout.ao?.name ?? 'AO'}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {bracket.divisionName}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <div className="text-xs font-mono-tabular font-extrabold text-amber-300">
                            {eta?.estimatedStartTimeStr ?? '--:--'}
                          </div>
                          <div className="text-[10px] text-slate-400">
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
                            className="w-28 px-2 py-1 text-[11px] bg-slate-950 border border-slate-700 rounded text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-400"
                          />
                          {scheduleConfig.customBoutEtas[bout.id] && (
                            <button
                              type="button"
                              onClick={() => handleBoutCustomEta(bout.id, '')}
                              title="Clear manual ETA override"
                              className="p-1 text-slate-400 hover:text-white"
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
              <div className="py-8 text-center text-slate-500 bg-slate-950/40 rounded-xl border border-slate-800/80">
                No active or queued 1v1 bouts currently assigned to {selectedMat}.
              </div>
            )}
          </div>
        </div>

        {/* FOOTER */}
        <div className="px-6 py-4 bg-[#0F172A] border-t border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>Changes save instantly to live displays &amp; spectators.</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
