import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Clock,
  ExternalLink,
  LayoutGrid,
  MapPin,
  Medal,
  Minus,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Smartphone,
  Swords,
  Volume2,
  X,
} from 'lucide-react';
import type { Athlete, Bout, Bracket, TournamentState } from '../types';
import { getBoutRoundLabel } from '../utils/arenaSync';
import {
  announceBoutMatchup,
  announcePlayerName,
  getAvailableVoicesInfo,
  speakIndianCallout,
} from '../utils/audio';
import { loadLocalSnapshot } from '../utils/localDb';
import {
  clampTatamiCount,
  getActiveMatNames,
  loadTatamiConfig,
  MAX_TATAMI_COUNT,
  MIN_TATAMI_COUNT,
  saveTatamiConfig,
  type TatamiConfig,
} from '../utils/tatamiConfig';
import {
  calculateMatQueueEtas,
  loadTatamiScheduleConfig,
  subscribeTatamiSchedule,
  type TatamiScheduleConfig,
} from '../utils/tatamiScheduleEta';
import { SpectatorCompanionQrModal } from './SpectatorCompanionQrModal';
import { TatamiScheduleEtaModal } from './TatamiScheduleEtaModal';
import { loadAppSettings, subscribeAppSettings, type AppSettings } from '../utils/appSettings';
import { hasActiveBackendServer, resolveApiUrl } from '../utils/serverEndpoint';

export function isTatamiLobbyMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const search = new URLSearchParams(window.location.search);
    if (search.get('lobby') === '1') return true;
  } catch {
    // ignore
  }
  const hash = window.location.hash || '';
  if (hash.includes('lobby=1') || hash.includes('/lobby')) return true;
  if (window.name === 'KAAI_TATAMI_LOBBY') return true;
  return false;
}

export function openTatamiLobbyWindow(): Window | null {
  if (typeof window === 'undefined') return null;
  let href = '?lobby=1#lobby=1';
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('lobby', '1');
    url.hash = 'lobby=1';
    href = url.toString();
  } catch {
    // fallback relative
  }
  const width = Math.min(1920, Math.max(1024, Math.floor(window.screen.availWidth * 0.9)));
  const height = Math.min(1080, Math.max(680, Math.floor(window.screen.availHeight * 0.88)));
  const left = Math.floor((window.screen.availWidth - width) / 2);
  const top = Math.floor((window.screen.availHeight - height) / 2);
  const win = window.open(
    href,
    'KAAI_TATAMI_LOBBY',
    `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes`,
  );
  if (win) {
    try {
      win.focus();
    } catch {
      // ignore
    }
  }
  return win;
}

interface MatQueueItem {
  kind: 'bout' | 'kata-pool';
  bracket: Bracket;
  bout?: Bout;
  roundLabel?: string;
  poolPending?: Array<{ id: string; name: string; dojo: string }>;
  poolScoredCount?: number;
  poolTotalCount?: number;
}

function buildMatQueues(
  brackets: Bracket[],
  athletes: Athlete[],
  matName: string,
): {
  assignedBrackets: Bracket[];
  nowOnMat: MatQueueItem | null;
  onDeck: MatQueueItem | null;
  upcomingBouts: Array<{ bout: Bout; bracket: Bracket; roundLabel: string }>;
} {
  const assignedBrackets = brackets.filter((b) => (b.tatami ?? '') === matName);

  const upcomingBouts: Array<{ bout: Bout; bracket: Bracket; roundLabel: string }> = [];
  const poolItems: MatQueueItem[] = [];

  for (const br of assignedBrackets) {
    const isKataPool = br.discipline === 'kata' && (br.kataMode ?? 'pool') === 'pool';
    if (isKataPool) {
      const divisionAthletes = athletes.filter(
        (a) =>
          (a.discipline === 'Kata' || a.discipline === 'Both') &&
          a.kataDivision === br.divisionName,
      );
      const roster =
        divisionAthletes.length > 0
          ? divisionAthletes.map((a) => ({ id: a.id, name: a.name, dojo: a.dojo }))
          : [];
      const poolMap = br.kataPoolScores ?? {};
      const pending = roster.filter((c) => !poolMap[c.id]);
      if (pending.length > 0) {
        poolItems.push({
          kind: 'kata-pool',
          bracket: br,
          poolPending: pending,
          poolScoredCount: Object.keys(poolMap).length,
          poolTotalCount: roster.length || br.athleteCount,
        });
      }
      continue;
    }

    for (const round of br.rounds) {
      for (const bout of round) {
        if (!bout.isBye && !bout.winner && bout.aka && bout.ao) {
          upcomingBouts.push({
            bout,
            bracket: br,
            roundLabel: getBoutRoundLabel(bout, br.rounds.length),
          });
        }
      }
    }
  }

  upcomingBouts.sort((a, b) => {
    const aActive = a.bout.status === 'in_progress' ? 0 : 1;
    const bActive = b.bout.status === 'in_progress' ? 0 : 1;
    return aActive - bActive || a.bout.number - b.bout.number;
  });

  const combinedQueue: MatQueueItem[] = [
    ...upcomingBouts.map((u) => ({
      kind: 'bout' as const,
      bracket: u.bracket,
      bout: u.bout,
      roundLabel: u.roundLabel,
    })),
    ...poolItems,
  ];

  return {
    assignedBrackets,
    nowOnMat: combinedQueue[0] ?? null,
    onDeck: combinedQueue[1] ?? null,
    upcomingBouts,
  };
}

interface TatamiManagerViewProps {
  brackets: Bracket[];
  athletes: Athlete[];
  ageCutoffDate?: string;
  onSetAgeCutoffDate?: (cutoffDate: string) => Promise<void>;
  onSetBracketTatami: (bracketId: string, tatami: string | null) => Promise<void>;
  onOpenBout: (boutId: string) => void;
  onOpenKataPool: (bracketId: string, athleteId?: string) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function TatamiManagerView({
  brackets,
  athletes,
  ageCutoffDate,
  onSetAgeCutoffDate,
  onSetBracketTatami,
  onOpenBout,
  onOpenKataPool,
  onNotify,
}: TatamiManagerViewProps) {
  const [tatamiConfig, setTatamiConfig] = useState<TatamiConfig>(() => loadTatamiConfig());
  const [scheduleConfig, setScheduleConfig] = useState<TatamiScheduleConfig>(() =>
    loadTatamiScheduleConfig(),
  );
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [selectedScheduleMat, setSelectedScheduleMat] = useState<string>('Tatami 1');
  const [companionQrOpen, setCompanionQrOpen] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings>(() => loadAppSettings());
  const [newMatName, setNewMatName] = useState('');
  const [busyBracketId, setBusyBracketId] = useState<string | null>(null);
  const [savingCutoff, setSavingCutoff] = useState(false);
  const voiceInfo = useMemo(() => getAvailableVoicesInfo(), []);

  useEffect(() => {
    return subscribeTatamiSchedule(setScheduleConfig);
  }, []);

  useEffect(() => {
    return subscribeAppSettings(setAppSettings);
  }, []);

  useEffect(() => {
    if (typeof ageCutoffDate === 'string' && ageCutoffDate !== (tatamiConfig.ageCutoffDate ?? '')) {
      const updated = saveTatamiConfig({ ...tatamiConfig, ageCutoffDate });
      setTatamiConfig(updated);
    }
  }, [ageCutoffDate]); // eslint-disable-line react-hooks/exhaustive-deps

  const mats = useMemo(() => getActiveMatNames(tatamiConfig), [tatamiConfig]);

  function handleSetActiveTatamiCount(nextCount: number) {
    const clamped = clampTatamiCount(nextCount);
    const updated = saveTatamiConfig({ ...tatamiConfig, activeCount: clamped });
    setTatamiConfig(updated);
  }

  function handleAddCustomMat(e: React.FormEvent) {
    e.preventDefault();
    const clean = newMatName.trim();
    if (!clean) return;
    if (mats.some((m) => m.toLowerCase() === clean.toLowerCase())) {
      onNotify(`${clean} already exists.`, 'info');
      return;
    }
    const updated = saveTatamiConfig({
      ...tatamiConfig,
      customMats: [...tatamiConfig.customMats, clean],
    });
    setTatamiConfig(updated);
    setNewMatName('');
    onNotify(`Added ${clean}.`, 'success');
  }

  function handleRemoveCustomMat(matName: string) {
    const updated = saveTatamiConfig({
      ...tatamiConfig,
      customMats: tatamiConfig.customMats.filter((m) => m !== matName),
    });
    setTatamiConfig(updated);
    onNotify(`Removed custom mat ${matName}.`, 'info');
  }

  async function handleAssignMat(bracketId: string, tatami: string | null) {
    setBusyBracketId(bracketId);
    try {
      await onSetBracketTatami(bracketId, tatami);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to assign Tatami mat.',
        'error',
      );
    } finally {
      setBusyBracketId(null);
    }
  }

  async function handleAutoDistribute() {
    if (brackets.length === 0 || mats.length === 0) return;
    try {
      for (let i = 0; i < brackets.length; i++) {
        const targetMat = mats[i % mats.length];
        if (brackets[i].tatami !== targetMat) {
          await onSetBracketTatami(brackets[i].id, targetMat);
        }
      }
      onNotify(`Distributed ${brackets.length} divisions across ${mats.length} Tatami mats.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to distribute divisions.',
        'error',
      );
    }
  }

  function handleCallOutMatItem(matName: string, item: MatQueueItem, prefix = '') {
    if (item.kind === 'bout' && item.bout) {
      if (prefix) {
        const aka = item.bout.aka?.name ?? 'Red';
        const ao = item.bout.ao?.name ?? 'Blue';
        speakIndianCallout(
          `${prefix} on ${matName}. Bout ${item.bout.number}, ${item.bracket.divisionName}. ${aka} versus ${ao}.`,
          { playChime: true, rate: 0.91 },
        );
      } else {
        announceBoutMatchup(item.bout, item.bracket.divisionName, matName);
      }
      onNotify(`Called out Bout #${item.bout.number} on ${matName}.`, 'info');
    } else if (item.kind === 'kata-pool' && item.poolPending?.[0]) {
      const first = item.poolPending[0];
      announcePlayerName(first.name, first.dojo, matName);
      onNotify(`Called out ${first.name} to ${matName}.`, 'info');
    }
  }

  const activeMatSet = useMemo(() => new Set(mats), [mats]);
  const unassignedBrackets = brackets.filter(
    (b) => !b.tatami || !activeMatSet.has(b.tatami),
  );

  return (
    <div className="space-y-8">
      {/* HEADER */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
            Multi-Tatami Mat Manager
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Assign Kata and Kumite divisions to competition mats, track Now On Mat &amp; On Deck queues, and announce athletes with Indian pronunciation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-[11px] text-slate-300 flex items-center gap-1.5">
            <Volume2 className="w-3.5 h-3.5 text-amber-400" />
            Voice: <span className="font-bold text-white">{voiceInfo.voiceLabel}</span>
          </div>

          {brackets.length > 0 && (
            <button
              type="button"
              onClick={() => void handleAutoDistribute()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
            >
              <LayoutGrid className="w-3.5 h-3.5 text-emerald-400" />
              Auto-Distribute Brackets
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSelectedScheduleMat(mats[0] || 'Tatami 1');
              setScheduleModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
          >
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            Schedule &amp; ETA Controls
          </button>

          {appSettings.athleteQrEnabled && (
            <button
              type="button"
              onClick={() => setCompanionQrOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-200 bg-amber-950/50 hover:bg-amber-900/50 border border-amber-700/60 rounded-lg transition-colors"
            >
              <Smartphone className="w-3.5 h-3.5 text-amber-400" />
              Athlete Companion QR
            </button>
          )}

          <button
            type="button"
            onClick={() => openTatamiLobbyWindow()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
          >
            <Monitor className="w-3.5 h-3.5" />
            Open Lobby TV Board
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* ACTIVE TATAMI COUNT & CUSTOM MAT CONFIGURATION */}
      <div className="rounded-xl bg-[#111827] border border-slate-800 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
                Active Tatamis
              </div>
              <div className="text-[11px] text-slate-400">
                Choose how many numbered competition mats are running ({MIN_TATAMI_COUNT}–{MAX_TATAMI_COUNT})
              </div>
            </div>

            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-700 rounded-lg p-1">
              <button
                type="button"
                aria-label="Decrease active tatamis"
                disabled={tatamiConfig.activeCount <= MIN_TATAMI_COUNT}
                onClick={() => handleSetActiveTatamiCount(tatamiConfig.activeCount - 1)}
                className="w-7 h-7 rounded flex items-center justify-center bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-slate-200"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <input
                type="number"
                aria-label="Number of active tatamis"
                min={MIN_TATAMI_COUNT}
                max={MAX_TATAMI_COUNT}
                value={tatamiConfig.activeCount}
                onChange={(e) => handleSetActiveTatamiCount(Number(e.target.value))}
                className="w-12 text-center text-sm font-extrabold font-mono-tabular bg-transparent text-amber-300 focus:outline-none"
              />
              <button
                type="button"
                aria-label="Increase active tatamis"
                disabled={tatamiConfig.activeCount >= MAX_TATAMI_COUNT}
                onClick={() => handleSetActiveTatamiCount(tatamiConfig.activeCount + 1)}
                className="w-7 h-7 rounded flex items-center justify-center bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-slate-200"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5, 6, 8].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => handleSetActiveTatamiCount(n)}
                  className={`w-7 h-7 rounded-md text-xs font-extrabold font-mono-tabular border transition-colors ${
                    tatamiConfig.activeCount === n
                      ? 'bg-amber-400 border-amber-400 text-slate-950'
                      : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleAddCustomMat} className="flex items-center gap-2">
            <input
              type="text"
              value={newMatName}
              onChange={(e) => setNewMatName(e.target.value)}
              placeholder="Custom mat (e.g. Center Ring)"
              className="px-3 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Custom Mat
            </button>
          </form>
        </div>

        <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <div className="text-xs font-extrabold uppercase tracking-wider text-slate-300">
                Tournament Age Cut-Off Date (Mandatory · Synced with Divisions)
              </div>
              {savingCutoff && (
                <span className="text-[11px] font-semibold text-amber-300">
                  Recalculating divisions...
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-400">
              Athletes&apos; ages for registration &amp; category allocation are calculated as of this date
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="date"
              required
              aria-label="Tournament Age Cut-off Date"
              value={ageCutoffDate !== undefined ? ageCutoffDate : (tatamiConfig.ageCutoffDate || '')}
              onChange={async (e) => {
                const nextVal = e.target.value.trim();
                if (!nextVal) {
                  onNotify('Age cut-off date is mandatory.', 'error');
                  return;
                }
                if (!/^\d{4}-\d{2}-\d{2}$/.test(nextVal)) return;
                const year = Number(nextVal.slice(0, 4));
                if (year < 1900 || year > 2100) return;
                const updated = saveTatamiConfig({ ...tatamiConfig, ageCutoffDate: nextVal });
                setTatamiConfig(updated);
                if (onSetAgeCutoffDate) {
                  setSavingCutoff(true);
                  try {
                    await onSetAgeCutoffDate(nextVal);
                  } catch (err) {
                    onNotify(
                      err instanceof Error ? err.message : 'Failed to save age cut-off date.',
                      'error',
                    );
                  } finally {
                    setSavingCutoff(false);
                  }
                } else {
                  onNotify(`Age cut-off date set to ${nextVal}.`, 'info');
                }
              }}
              className="px-3 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded-lg text-amber-300 font-mono-tabular font-bold focus:outline-none focus:border-amber-400"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap text-xs pt-2 border-t border-slate-800/80">
          <span className="font-bold text-slate-400">Running Now ({mats.length}):</span>
          {mats.map((m) => {
            const isCustom = tatamiConfig.customMats.includes(m);
            return (
              <span
                key={m}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900 border border-slate-700 font-bold text-amber-300"
              >
                {m}
                {isCustom && (
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomMat(m)}
                    title={`Remove ${m}`}
                    className="text-slate-400 hover:text-rose-400"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            );
          })}
        </div>
      </div>

      {/* TATAMI CARDS GRID */}
      <div className="grid lg:grid-cols-2 gap-6">
        {mats.map((matName) => {
          const { assignedBrackets, nowOnMat, onDeck, upcomingBouts } = buildMatQueues(
            brackets,
            athletes,
            matName,
          );

          return (
            <section
              key={matName}
              className="rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden flex flex-col"
            >
              {/* MAT HEADER */}
              <div className="px-5 py-4 bg-[#0F172A] border-b border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-amber-400/15 border border-amber-400/40 flex items-center justify-center">
                    <MapPin className="w-4 h-4 text-amber-400" />
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold text-white">{matName}</h2>
                    <p className="text-[11px] text-slate-400 font-mono-tabular">
                      {assignedBrackets.length} divisions · {upcomingBouts.length} pending 1v1 bouts
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedScheduleMat(matName);
                      setScheduleModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-amber-300 transition-colors"
                  >
                    <Clock className="w-3 h-3" />
                    Pacing &amp; ETA
                  </button>
                </div>
              </div>

              {scheduleConfig.tatamiBreakNotice[matName]?.trim() && (
                <div className="px-5 py-2 bg-rose-950/60 border-b border-rose-800 flex items-center gap-2 text-xs text-rose-200">
                  <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span className="font-bold">{scheduleConfig.tatamiBreakNotice[matName]}</span>
                </div>
              )}

              <div className="p-5 space-y-4 flex-1">
                {/* NOW ON MAT */}
                <div className="rounded-xl bg-slate-950/90 border border-emerald-700/50 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 text-[10px] font-extrabold uppercase tracking-wider">
                      Now On Mat
                    </span>
                    {nowOnMat && (
                      <span className="text-[11px] font-semibold text-slate-400 truncate">
                        {nowOnMat.bracket.divisionName}
                      </span>
                    )}
                  </div>

                  {nowOnMat ? (
                    nowOnMat.kind === 'bout' && nowOnMat.bout ? (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-sm font-extrabold text-white">
                            Bout #{nowOnMat.bout.number}{' '}
                            <span className="text-xs font-normal text-slate-400">
                              · {nowOnMat.roundLabel}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="rounded-lg bg-red-950/50 border border-red-800/60 px-3 py-2">
                            <div className="text-[10px] font-bold text-red-300">AKA · RED</div>
                            <div className="font-extrabold text-white truncate mt-0.5">
                              {nowOnMat.bout.aka?.name}
                            </div>
                            <div className="text-[11px] text-red-200/70 truncate">
                              {nowOnMat.bout.aka?.dojo}
                            </div>
                          </div>
                          <div className="rounded-lg bg-blue-950/50 border border-blue-800/60 px-3 py-2">
                            <div className="text-[10px] font-bold text-blue-300">AO · BLUE</div>
                            <div className="font-extrabold text-white truncate mt-0.5">
                              {nowOnMat.bout.ao?.name}
                            </div>
                            <div className="text-[11px] text-blue-200/70 truncate">
                              {nowOnMat.bout.ao?.dojo}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => handleCallOutMatItem(matName, nowOnMat)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold transition-colors"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            Call Out Players (IN)
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenBout(nowOnMat.bout!.id)}
                            className="inline-flex items-center justify-center gap-1.5 py-2 px-3.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition-colors"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Launch Scorer
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-extrabold text-amber-300 flex items-center gap-1.5">
                            <Medal className="w-4 h-4" />
                            Kata Pool · Next Competitor
                          </span>
                          <span className="font-mono-tabular text-slate-400">
                            {nowOnMat.poolScoredCount}/{nowOnMat.poolTotalCount} scored
                          </span>
                        </div>
                        <div className="rounded-lg bg-slate-900 border border-slate-800 px-3 py-2.5">
                          <div className="text-sm font-extrabold text-white">
                            {nowOnMat.poolPending?.[0]?.name}
                          </div>
                          <div className="text-xs text-slate-400">
                            {nowOnMat.poolPending?.[0]?.dojo || 'Independent'}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleCallOutMatItem(matName, nowOnMat)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold transition-colors"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            Call Out Player (IN)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenKataPool(
                                nowOnMat.bracket.id,
                                nowOnMat.poolPending?.[0]?.id,
                              )
                            }
                            className="inline-flex items-center justify-center gap-1.5 py-2 px-3.5 rounded-lg bg-amber-950/60 hover:bg-amber-900/60 border border-amber-600/70 text-amber-200 text-xs font-bold transition-colors"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Score Pool
                          </button>
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="py-5 text-center text-xs text-slate-500">
                      No active bouts or pending Kata pool competitors assigned to {matName}.
                    </div>
                  )}
                </div>

                {/* ON DECK (NEXT UP) */}
                {onDeck && (
                  <div className="rounded-xl bg-slate-900/60 border border-slate-800 px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[10px] font-extrabold uppercase text-amber-300">
                        On Deck (Next)
                      </div>
                      <div className="text-xs font-bold text-white truncate mt-0.5">
                        {onDeck.kind === 'bout' && onDeck.bout
                          ? `Bout #${onDeck.bout.number}: ${onDeck.bout.aka?.name} vs ${onDeck.bout.ao?.name}`
                          : `${onDeck.poolPending?.[0]?.name} · ${onDeck.bracket.divisionName}`}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCallOutMatItem(matName, onDeck, 'On Deck')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-amber-300 shrink-0"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      Call Next
                    </button>
                  </div>
                )}

                {/* ASSIGNED DIVISIONS ON THIS MAT */}
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Assigned Divisions ({assignedBrackets.length})
                  </div>
                  {assignedBrackets.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Assign divisions below to schedule them on {matName}.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-44 overflow-y-auto scrollbar-thin pr-1">
                      {assignedBrackets.map((br) => (
                        <div
                          key={br.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950/70 border border-slate-800/80 text-xs"
                        >
                          <div className="min-w-0">
                            <span
                              className={`text-[10px] font-extrabold uppercase mr-1.5 ${
                                br.discipline === 'kata' ? 'text-amber-400' : 'text-red-400'
                              }`}
                            >
                              {br.discipline}
                            </span>
                            <span className="font-semibold text-slate-200 truncate">
                              {br.divisionName}
                            </span>
                          </div>
                          <select
                            aria-label={`Move ${br.divisionName} to another mat`}
                            disabled={busyBracketId === br.id}
                            value={br.tatami ?? ''}
                            onChange={(e) =>
                              void handleAssignMat(br.id, e.target.value || null)
                            }
                            className="px-2 py-1 text-[11px] bg-slate-900 border border-slate-700 rounded text-slate-200"
                          >
                            <option value="">Unassigned</option>
                            {mats.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {/* UNASSIGNED DIVISIONS POOL */}
      <section className="rounded-xl bg-[#111827] border border-slate-800 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Swords className="w-4 h-4 text-blue-400" />
              Unassigned Brackets ({unassignedBrackets.length})
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Pick a Tatami mat for each division to route bouts to the correct ring.
            </p>
          </div>
        </div>

        {brackets.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-400">
            Generate brackets first to assign divisions to Tatami mats.
          </div>
        ) : unassignedBrackets.length === 0 ? (
          <div className="py-6 text-center text-xs text-emerald-400 font-semibold">
            All {brackets.length} divisions are assigned to Tatami mats!
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
            {unassignedBrackets.map((br) => (
              <div
                key={br.id}
                className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div
                    className={`text-[10px] font-extrabold uppercase ${
                      br.discipline === 'kata' ? 'text-amber-400' : 'text-red-400'
                    }`}
                  >
                    {br.discipline} · {br.athleteCount} athletes
                  </div>
                  <div className="text-xs font-bold text-white truncate mt-0.5">
                    {br.divisionName}
                  </div>
                  {br.tatami && !activeMatSet.has(br.tatami) && (
                    <div className="text-[10px] font-semibold text-amber-400 mt-0.5">
                      Previously on {br.tatami} (inactive)
                    </div>
                  )}
                </div>

                <select
                  aria-label={`Assign Tatami for ${br.divisionName}`}
                  disabled={busyBracketId === br.id}
                  value=""
                  onChange={(e) => void handleAssignMat(br.id, e.target.value || null)}
                  className="px-2.5 py-1.5 text-xs font-semibold bg-slate-900 border border-slate-700 rounded-lg text-slate-200 focus:outline-none focus:border-blue-500"
                >
                  <option value="">Assign Mat...</option>
                  {mats.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* SCHEDULE & ETA MODAL */}
      <TatamiScheduleEtaModal
        open={scheduleModalOpen}
        mats={mats}
        initialMat={selectedScheduleMat}
        brackets={brackets}
        onClose={() => setScheduleModalOpen(false)}
        onNotify={onNotify}
      />

      {/* SPECTATOR PHONE COMPANION QR MODAL */}
      <SpectatorCompanionQrModal
        open={companionQrOpen}
        onClose={() => setCompanionQrOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}

// ==================== STANDALONE TATAMI LOBBY TV DISPLAY ====================
export function TatamiLobbyPage() {
  const [state, setState] = useState<TournamentState>({
    kataDivisions: [],
    kumiteDivisions: [],
    athletes: [],
    brackets: [],
  });
  const [lastUpdated, setLastUpdated] = useState<string>('');

  const [tatamiConfig, setTatamiConfig] = useState<TatamiConfig>(() => loadTatamiConfig());

  async function refreshLobbyState() {
    setTatamiConfig(loadTatamiConfig());
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (isOnline && hasActiveBackendServer()) {
      try {
        const res = await fetch(resolveApiUrl('/api/state'), { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as TournamentState;
          setState(data);
          setLastUpdated(new Date().toLocaleTimeString());
          return;
        }
      } catch {
        // fallback below
      }
    }
    const localSnap = await loadLocalSnapshot();
    if (localSnap) {
      setState(localSnap.state);
      setLastUpdated(new Date().toLocaleTimeString());
    }
  }

  useEffect(() => {
    void refreshLobbyState();
    const timer = window.setInterval(() => {
      void refreshLobbyState();
    }, 3500);
    const onStorage = () => {
      setTatamiConfig(loadTatamiConfig());
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const mats = useMemo(() => getActiveMatNames(tatamiConfig), [tatamiConfig]);
  const lobbyGridClass =
    mats.length === 1
      ? 'grid-cols-1 max-w-3xl mx-auto w-full'
      : mats.length === 2
        ? 'md:grid-cols-2'
        : mats.length === 3
          ? 'md:grid-cols-3'
          : 'md:grid-cols-2 xl:grid-cols-4';

  const [lobbyScheduleConfig, setLobbyScheduleConfig] = useState<TatamiScheduleConfig>(() =>
    loadTatamiScheduleConfig(),
  );
  const [lobbyCompanionQrOpen, setLobbyCompanionQrOpen] = useState(false);
  const [appSettings, setAppSettings] = useState<AppSettings>(() => loadAppSettings());

  useEffect(() => {
    return subscribeTatamiSchedule(setLobbyScheduleConfig);
  }, []);

  useEffect(() => {
    return subscribeAppSettings(setAppSettings);
  }, []);

  return (
    <div className="min-h-screen bg-[#060913] text-white p-6 md:p-8 flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="text-xs font-extrabold uppercase tracking-widest text-amber-400">
            KAAI Karate Championship · Athlete Staging Board
          </div>
          <h1 className="text-2xl md:text-4xl font-extrabold tracking-tight mt-0.5">
            Live Tatami Lobby &amp; Mat Schedule ({mats.length} Active)
          </h1>
        </div>

        <div className="flex items-center gap-3">
          {appSettings.athleteQrEnabled && (
            <button
              type="button"
              onClick={() => setLobbyCompanionQrOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Scan Athlete Companion QR
            </button>
          )}
          {lastUpdated && (
            <span className="text-xs font-mono-tabular text-slate-400">
              Updated {lastUpdated}
            </span>
          )}
          <button
            type="button"
            onClick={() => void refreshLobbyState()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </header>

      <div className={`grid ${lobbyGridClass} gap-5 flex-1`}>
        {mats.map((matName) => {
          const { nowOnMat, onDeck, upcomingBouts } = buildMatQueues(
            state.brackets,
            state.athletes,
            matName,
          );
          const queueEtas = calculateMatQueueEtas(upcomingBouts, matName, lobbyScheduleConfig);
          const breakNotice = lobbyScheduleConfig.tatamiBreakNotice[matName]?.trim();
          const onDeckEta = onDeck?.bout ? queueEtas.get(onDeck.bout.id) : undefined;

          return (
            <div
              key={matName}
              className="rounded-2xl bg-[#0F172A] border border-slate-700/80 p-5 flex flex-col gap-4 overflow-hidden"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <h2 className="text-xl font-extrabold text-amber-400">{matName}</h2>
                <span className="text-xs font-mono-tabular text-slate-400">
                  {upcomingBouts.length} queued
                </span>
              </div>

              {breakNotice && (
                <div className="p-3 bg-rose-950/70 border border-rose-700 rounded-xl flex items-center gap-2 text-xs text-rose-200 font-bold">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{breakNotice}</span>
                </div>
              )}

              <div className="rounded-xl bg-slate-950 border border-emerald-600/50 p-4">
                <div className="flex items-center justify-between">
                  <div className="text-[11px] font-extrabold uppercase text-emerald-400">
                    Now On Mat
                  </div>
                  {nowOnMat?.bout && (
                    <span className="text-[10px] font-mono-tabular font-bold text-slate-400">
                      Bout #{nowOnMat.bout.number}
                    </span>
                  )}
                </div>
                {nowOnMat ? (
                  nowOnMat.kind === 'bout' && nowOnMat.bout ? (
                    <div className="mt-2 space-y-2">
                      <div className="text-xs text-slate-400 truncate">
                        {nowOnMat.bracket.divisionName} · {nowOnMat.roundLabel}
                      </div>
                      <div className="text-base font-extrabold text-red-300 truncate">
                        AKA: {nowOnMat.bout.aka?.name} ({nowOnMat.bout.aka?.dojo || 'Independent'})
                      </div>
                      <div className="text-base font-extrabold text-blue-300 truncate">
                        AO: {nowOnMat.bout.ao?.name} ({nowOnMat.bout.ao?.dojo || 'Independent'})
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2">
                      <div className="text-xs text-slate-400 truncate">
                        {nowOnMat.bracket.divisionName}
                      </div>
                      <div className="text-lg font-extrabold text-white mt-1 truncate">
                        {nowOnMat.poolPending?.[0]?.name}
                      </div>
                    </div>
                  )
                ) : (
                  <div className="text-sm text-slate-500 mt-2">Mat Standby</div>
                )}
              </div>

              <div className="rounded-xl bg-slate-900/70 border border-slate-800 p-4">
                <div className="flex items-center justify-between">
                  <div className="text-[11px] font-extrabold uppercase text-amber-300">
                    On Deck (Report Soon)
                  </div>
                  {onDeckEta && (
                    <span className="text-[11px] font-mono-tabular font-extrabold text-amber-400">
                      Est: {onDeckEta.estimatedStartTimeStr}
                    </span>
                  )}
                </div>
                {onDeck ? (
                  <div className="text-sm font-bold text-white mt-1.5">
                    {onDeck.kind === 'bout' && onDeck.bout
                      ? `Bout #${onDeck.bout.number}: ${onDeck.bout.aka?.name} vs ${onDeck.bout.ao?.name}`
                      : `${onDeck.poolPending?.[0]?.name} (${onDeck.bracket.divisionName})`}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500 mt-1">None queued</div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <SpectatorCompanionQrModal
        open={lobbyCompanionQrOpen}
        onClose={() => setLobbyCompanionQrOpen(false)}
        onNotify={() => {}}
      />
    </div>
  );
}
