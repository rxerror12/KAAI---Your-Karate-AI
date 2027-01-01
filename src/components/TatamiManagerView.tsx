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
  Tv,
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
import { KaaiEmblem } from './KaaiLogo';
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
import { buildDirectorUrl } from './DirectorSwitcherPage';
import { SpectatorCompanionQrModal } from './SpectatorCompanionQrModal';
import { TatamiScheduleEtaModal } from './TatamiScheduleEtaModal';
import { loadAppSettings, subscribeAppSettings, type AppSettings } from '../utils/appSettings';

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
  assignedTatami?: string | null;
  canManageMatLayout?: boolean;
  onSetAgeCutoffDate?: (cutoffDate: string) => Promise<void>;
  onSetBracketTatami: (bracketId: string, tatami: string | null) => Promise<void>;
  onOpenBout: (boutId: string) => void;
  onOpenKataPool: (bracketId: string, athleteId?: string) => void;
  onOpenObsOverlay?: (tatami?: string) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function TatamiManagerView({
  brackets,
  athletes,
  ageCutoffDate,
  assignedTatami = null,
  canManageMatLayout = true,
  onSetAgeCutoffDate,
  onSetBracketTatami,
  onOpenBout,
  onOpenKataPool,
  onOpenObsOverlay,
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

  const allMats = useMemo(() => getActiveMatNames(tatamiConfig), [tatamiConfig]);
  const mats = useMemo(() => {
    if (!assignedTatami) return allMats;
    const match = allMats.find((m) => m.toLowerCase() === assignedTatami.toLowerCase());
    return [match ?? assignedTatami];
  }, [allMats, assignedTatami]);
  const canEditLayout = canManageMatLayout && !assignedTatami;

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
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-[#27251F] dark:text-[#F5F2EB] font-display">
            Multi-Tatami Mat Manager
          </h1>
          <p className="text-sm text-[#716D65] dark:text-[#A8A298] mt-1">
            Assign Kata and Kumite divisions to competition mats, track Now On Mat &amp; On Deck queues, and announce athletes with Indian pronunciation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="px-3 py-1.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] text-[11px] text-[#716D65] dark:text-[#A8A298] flex items-center gap-1.5 shadow-[0_1px_2px_rgba(39,37,31,0.03)]">
            <Volume2 className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
            Voice: <span className="font-bold text-[#27251F] dark:text-[#F5F2EB]">{voiceInfo.voiceLabel}</span>
          </div>

          {canEditLayout && brackets.length > 0 && (
            <button
              type="button"
              onClick={() => void handleAutoDistribute()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
            >
              <LayoutGrid className="w-3.5 h-3.5 text-[#32835C] dark:text-[#4BC489]" />
              Auto-Distribute Brackets
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setSelectedScheduleMat(mats[0] || 'Tatami 1');
              setScheduleModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
          >
            <Clock className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
            Schedule &amp; ETA Controls
          </button>

          {appSettings.athleteQrEnabled && (
            <button
              type="button"
              onClick={() => setCompanionQrOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#B9954D]/45 rounded-[10px] transition-colors"
            >
              <Smartphone className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
              Athlete Companion QR
            </button>
          )}

          {onOpenObsOverlay && (
            <button
              type="button"
              onClick={() => onOpenObsOverlay(mats[0])}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#8A692B] dark:text-[#DFBE76] bg-[#FFFDF9] dark:bg-[#161616] hover:bg-[#F5F0E5] dark:hover:bg-[#1E1C18] border border-[#B9954D]/45 rounded-[10px] transition-colors"
            >
              <Tv className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
              OBS Overlay
            </button>
          )}

          <a
            href={buildDirectorUrl()}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#F5B800] bg-[#0B0E14] hover:bg-[#161B26] border border-[#D4AF37]/60 rounded-[10px] transition-colors"
          >
            <Tv className="w-3.5 h-3.5" />
            OBS Director Wall
            <ExternalLink className="w-3 h-3" />
          </a>

          <button
            type="button"
            onClick={() => openTatamiLobbyWindow()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F5F0E5] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors"
          >
            <Monitor className="w-3.5 h-3.5" />
            Open Lobby TV Board
            <ExternalLink className="w-3 h-3" />
          </button>
        </div>
      </div>

      {assignedTatami && (
        <div className="rounded-[12px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/40 px-4 py-2.5 flex items-center justify-between gap-2 text-xs text-[#8A692B] dark:text-[#F5DE8C]">
          <span>
            Mat Lock Active: Showing only <strong>{mats[0]}</strong> assigned to your login.
          </span>
        </div>
      )}

      {/* ACTIVE TATAMI COUNT & CUSTOM MAT CONFIGURATION */}
      {canEditLayout && (
      <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-5 space-y-4 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
                Active Tatamis
              </div>
              <div className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
                Choose how many numbered competition mats are running ({MIN_TATAMI_COUNT}–{MAX_TATAMI_COUNT})
              </div>
            </div>

            <div className="flex items-center gap-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] p-1">
              <button
                type="button"
                aria-label="Decrease active tatamis"
                disabled={tatamiConfig.activeCount <= MIN_TATAMI_COUNT}
                onClick={() => handleSetActiveTatamiCount(tatamiConfig.activeCount - 1)}
                className="w-7 h-7 rounded-lg flex items-center justify-center bg-[#F1EDE4] dark:bg-[#0A0A0A] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] disabled:opacity-40 text-[#27251F] dark:text-[#F5F2EB]"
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
                className="w-12 text-center text-sm font-extrabold font-mono-tabular bg-transparent text-[#8A692B] dark:text-[#DFBE76] focus:outline-none"
              />
              <button
                type="button"
                aria-label="Increase active tatamis"
                disabled={tatamiConfig.activeCount >= MAX_TATAMI_COUNT}
                onClick={() => handleSetActiveTatamiCount(tatamiConfig.activeCount + 1)}
                className="w-7 h-7 rounded-lg flex items-center justify-center bg-[#F1EDE4] dark:bg-[#0A0A0A] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] disabled:opacity-40 text-[#27251F] dark:text-[#F5F2EB]"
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
                  className={`w-7 h-7 rounded-lg text-xs font-extrabold font-mono-tabular border transition-colors ${
                    tatamiConfig.activeCount === n
                      ? 'bg-[#B9954D] border-[#B9954D] text-white'
                      : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298] hover:border-[#B9954D] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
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
              className="px-3 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F5F0E5] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Custom Mat
            </button>
          </form>
        </div>

        <div className="pt-3 border-t border-[#EEE9E0] dark:border-[#1B1A17] flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
                Tournament Age Cut-Off Date (Mandatory · Synced with Divisions)
              </div>
              {savingCutoff && (
                <span className="text-[11px] font-semibold text-[#8A692B] dark:text-[#DFBE76]">
                  Recalculating divisions...
                </span>
              )}
            </div>
            <div className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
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
              className="px-3 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#8A692B] dark:text-[#DFBE76] font-mono-tabular font-bold focus:outline-none focus:border-[#B9954D]"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap text-xs pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
          <span className="font-bold text-[#716D65] dark:text-[#A8A298]">Running Now ({mats.length}):</span>
          {mats.map((m) => {
            const isCustom = tatamiConfig.customMats.includes(m);
            return (
              <span
                key={m}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/35 font-bold text-[#8A692B] dark:text-[#DFBE76]"
              >
                {m}
                {isCustom && (
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomMat(m)}
                    title={`Remove ${m}`}
                    className="text-[#A09A90] dark:text-[#787268] hover:text-[#C83E35]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            );
          })}
        </div>
      </div>
      )}

      {/* TATAMI CARDS GRID */}
      <div className={`grid gap-6 ${mats.length === 1 ? 'grid-cols-1' : 'lg:grid-cols-2'}`}>
        {mats.map((matName) => {
          const { assignedBrackets, nowOnMat, onDeck, upcomingBouts } = buildMatQueues(
            brackets,
            athletes,
            matName,
          );

          return (
            <section
              key={matName}
              className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] overflow-hidden flex flex-col shadow-[0_1px_3px_rgba(39,37,31,0.04)]"
            >
              {/* MAT HEADER */}
              <div className="px-5 py-4 bg-[#F1EDE4] dark:bg-[#0A0A0A] border-b border-[#E8E2D8] dark:border-[#22201D] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/40 flex items-center justify-center">
                    <MapPin className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E]" />
                  </div>
                  <div>
                    <h2 className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB]">{matName}</h2>
                    <p className="text-[11px] text-[#716D65] dark:text-[#A8A298] font-mono-tabular">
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
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border border-[#D8D0C2] dark:border-[#302D28] text-xs font-semibold text-[#8A692B] dark:text-[#DFBE76] transition-colors"
                  >
                    <Clock className="w-3 h-3" />
                    Pacing &amp; ETA
                  </button>
                </div>
              </div>

              {scheduleConfig.tatamiBreakNotice[matName]?.trim() && (
                <div className="px-5 py-2 bg-[#FCEEEC] dark:bg-[#241010] border-b border-[#C83E35]/30 flex items-center gap-2 text-xs text-[#C83E35] dark:text-[#F26B61]">
                  <AlertCircle className="w-3.5 h-3.5 text-[#C83E35] dark:text-[#F26B61] shrink-0" />
                  <span className="font-bold">{scheduleConfig.tatamiBreakNotice[matName]}</span>
                </div>
              )}

              <div className="p-5 space-y-4 flex-1">
                {/* NOW ON MAT */}
                <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#161616] border border-[#32835C]/35 p-4 space-y-3 shadow-[0_1px_2px_rgba(39,37,31,0.03)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-lg bg-[#EBF5F0] dark:bg-[#0E2118] border border-[#32835C]/35 text-[#296D4C] dark:text-[#5AD197] text-[10px] font-extrabold uppercase tracking-wider">
                      Now On Mat
                    </span>
                    {nowOnMat && (
                      <span className="text-[11px] font-semibold text-[#716D65] dark:text-[#A8A298] truncate">
                        {nowOnMat.bracket.divisionName}
                      </span>
                    )}
                  </div>

                  {nowOnMat ? (
                    nowOnMat.kind === 'bout' && nowOnMat.bout ? (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-sm font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                            Bout #{nowOnMat.bout.number}{' '}
                            <span className="text-xs font-normal text-[#716D65] dark:text-[#A8A298]">
                              · {nowOnMat.roundLabel}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div className="rounded-lg bg-[#FCEEEC] dark:bg-[#241010] border border-[#C83E35]/35 px-3 py-2">
                            <div className="text-[10px] font-bold text-[#C83E35] dark:text-[#F26B61]">AKA · RED</div>
                            <div className="font-extrabold text-[#27251F] dark:text-[#F5F2EB] truncate mt-0.5">
                              {nowOnMat.bout.aka?.name}
                            </div>
                            <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] truncate">
                              {nowOnMat.bout.aka?.dojo}
                            </div>
                          </div>
                          <div className="rounded-lg bg-[#EDF3FC] dark:bg-[#0E1A2E] border border-[#2861CE]/35 px-3 py-2">
                            <div className="text-[10px] font-bold text-[#2861CE] dark:text-[#6CA2FF]">AO · BLUE</div>
                            <div className="font-extrabold text-[#27251F] dark:text-[#F5F2EB] truncate mt-0.5">
                              {nowOnMat.bout.ao?.name}
                            </div>
                            <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] truncate">
                              {nowOnMat.bout.ao?.dojo}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => handleCallOutMatItem(matName, nowOnMat)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-[10px] bg-[#B9954D] hover:bg-[#A7833D] text-white text-xs font-bold transition-colors"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            Call Out Players (IN)
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenBout(nowOnMat.bout!.id)}
                            className="inline-flex items-center justify-center gap-1.5 py-2 px-3.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F5F0E5] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] text-xs font-semibold transition-colors"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Launch Scorer
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-extrabold text-[#8A692B] dark:text-[#DFBE76] flex items-center gap-1.5">
                            <Medal className="w-4 h-4" />
                            Kata Pool · Next Competitor
                          </span>
                          <span className="font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                            {nowOnMat.poolScoredCount}/{nowOnMat.poolTotalCount} scored
                          </span>
                        </div>
                        <div className="rounded-lg bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] px-3 py-2.5">
                          <div className="text-sm font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                            {nowOnMat.poolPending?.[0]?.name}
                          </div>
                          <div className="text-xs text-[#716D65] dark:text-[#A8A298]">
                            {nowOnMat.poolPending?.[0]?.dojo || 'Independent'}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleCallOutMatItem(matName, nowOnMat)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-[10px] bg-[#B9954D] hover:bg-[#A7833D] text-white text-xs font-bold transition-colors"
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
                            className="inline-flex items-center justify-center gap-1.5 py-2 px-3.5 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] text-[#8A692B] dark:text-[#DFBE76] text-xs font-bold transition-colors"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Score Pool
                          </button>
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="py-5 text-center text-xs text-[#A09A90] dark:text-[#787268]">
                      No active bouts or pending Kata pool competitors assigned to {matName}.
                    </div>
                  )}
                </div>

                {/* ON DECK (NEXT UP) */}
                {onDeck && (
                  <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] px-4 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[10px] font-extrabold uppercase text-[#8A692B] dark:text-[#DFBE76]">
                        On Deck (Next)
                      </div>
                      <div className="text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] truncate mt-0.5">
                        {onDeck.kind === 'bout' && onDeck.bout
                          ? `Bout #${onDeck.bout.number}: ${onDeck.bout.aka?.name} vs ${onDeck.bout.ao?.name}`
                          : `${onDeck.poolPending?.[0]?.name} · ${onDeck.bracket.divisionName}`}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCallOutMatItem(matName, onDeck, 'On Deck')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border border-[#D8D0C2] dark:border-[#302D28] text-xs font-bold text-[#8A692B] dark:text-[#DFBE76] shrink-0 transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      Call Next
                    </button>
                  </div>
                )}

                {/* ASSIGNED DIVISIONS ON THIS MAT */}
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#716D65] dark:text-[#A8A298]">
                    Assigned Divisions ({assignedBrackets.length})
                  </div>
                  {assignedBrackets.length === 0 ? (
                    <p className="text-xs text-[#A09A90] dark:text-[#787268]">
                      Assign divisions below to schedule them on {matName}.
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-44 overflow-y-auto scrollbar-thin pr-1">
                      {assignedBrackets.map((br) => (
                        <div
                          key={br.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] text-xs"
                        >
                          <div className="min-w-0">
                            <span
                              className={`text-[10px] font-extrabold uppercase mr-1.5 ${
                                br.discipline === 'kata' ? 'text-[#8A692B] dark:text-[#DFBE76]' : 'text-[#C83E35] dark:text-[#F26B61]'
                              }`}
                            >
                              {br.discipline}
                            </span>
                            <span className="font-semibold text-[#27251F] dark:text-[#F5F2EB] truncate">
                              {br.divisionName}
                            </span>
                          </div>
                          {canEditLayout && (
                          <select
                            aria-label={`Move ${br.divisionName} to another mat`}
                            disabled={busyBracketId === br.id}
                            value={br.tatami ?? ''}
                            onChange={(e) =>
                              void handleAssignMat(br.id, e.target.value || null)
                            }
                            className="px-2 py-1 text-[11px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                          >
                            <option value="">Unassigned</option>
                            {allMats.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                          )}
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
      {canEditLayout && (
      <section className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div>
            <h2 className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-2">
              <Swords className="w-4 h-4 text-[#2861CE] dark:text-[#6CA2FF]" />
              Unassigned Brackets ({unassignedBrackets.length})
            </h2>
            <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
              Pick a Tatami mat for each division to route bouts to the correct ring.
            </p>
          </div>
        </div>

        {brackets.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#716D65] dark:text-[#A8A298]">
            Generate brackets first to assign divisions to Tatami mats.
          </div>
        ) : unassignedBrackets.length === 0 ? (
          <div className="py-6 text-center text-xs text-[#296D4C] dark:text-[#5AD197] font-semibold">
            All {brackets.length} divisions are assigned to Tatami mats!
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 mt-4">
            {unassignedBrackets.map((br) => (
              <div
                key={br.id}
                className="rounded-xl bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-3.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div
                    className={`text-[10px] font-extrabold uppercase ${
                      br.discipline === 'kata' ? 'text-[#8A692B] dark:text-[#DFBE76]' : 'text-[#C83E35] dark:text-[#F26B61]'
                    }`}
                  >
                    {br.discipline} · {br.athleteCount} athletes
                  </div>
                  <div className="text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] truncate mt-0.5">
                    {br.divisionName}
                  </div>
                  {br.tatami && !activeMatSet.has(br.tatami) && (
                    <div className="text-[10px] font-semibold text-[#9C6C22] dark:text-[#EAB354] mt-0.5">
                      Previously on {br.tatami} (inactive)
                    </div>
                  )}
                </div>

                <select
                  aria-label={`Assign Tatami for ${br.divisionName}`}
                  disabled={busyBracketId === br.id}
                  value=""
                  onChange={(e) => void handleAssignMat(br.id, e.target.value || null)}
                  className="px-2.5 py-1.5 text-xs font-semibold bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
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
      )}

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
    <div className="min-h-screen bg-[#F7F4ED] dark:bg-[#000000] text-[#27251F] dark:text-[#F5F2EB] p-6 md:p-8 flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E8E2D8] dark:border-[#22201D]">
        <div className="flex items-center gap-3.5">
          <KaaiEmblem className="w-11 h-11 rounded-[10px]" />
          <div>
            <div className="text-xs font-extrabold uppercase tracking-widest text-[#8A692B] dark:text-[#DFBE76]">
              KAAI Karate Championship · Athlete Staging Board
            </div>
            <h1 className="text-2xl md:text-4xl font-extrabold tracking-tight mt-0.5 text-[#27251F] dark:text-[#F5F2EB] font-display">
              Live Tatami Lobby &amp; Mat Schedule ({mats.length} Active)
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {appSettings.athleteQrEnabled && (
            <button
              type="button"
              onClick={() => setLobbyCompanionQrOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[#B9954D] hover:bg-[#A7833D] text-white text-xs font-bold transition-colors"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Scan Athlete Companion QR
            </button>
          )}
          {lastUpdated && (
            <span className="text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
              Updated {lastUpdated}
            </span>
          )}
          <button
            type="button"
            onClick={() => void refreshLobbyState()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] transition-colors"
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
              className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-5 flex flex-col gap-4 overflow-hidden shadow-[0_1px_3px_rgba(39,37,31,0.04)]"
            >
              <div className="flex items-center justify-between pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
                <h2 className="text-xl font-extrabold text-[#8A692B] dark:text-[#DFBE76] font-display">{matName}</h2>
                <span className="text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                  {upcomingBouts.length} queued
                </span>
              </div>

              {breakNotice && (
                <div className="p-3 bg-[#FCEEEC] dark:bg-[#241010] border border-[#C83E35]/40 rounded-xl flex items-center gap-2 text-xs text-[#C83E35] dark:text-[#F26B61] font-bold">
                  <AlertCircle className="w-4 h-4 text-[#C83E35] dark:text-[#F26B61] shrink-0" />
                  <span>{breakNotice}</span>
                </div>
              )}

              <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#161616] border border-[#32835C]/45 p-4">
                <div className="flex items-center justify-between">
                  <div className="text-[11px] font-extrabold uppercase text-[#296D4C] dark:text-[#5AD197]">
                    Now On Mat
                  </div>
                  {nowOnMat?.bout && (
                    <span className="text-[10px] font-mono-tabular font-bold text-[#716D65] dark:text-[#A8A298]">
                      Bout #{nowOnMat.bout.number}
                    </span>
                  )}
                </div>
                {nowOnMat ? (
                  nowOnMat.kind === 'bout' && nowOnMat.bout ? (
                    <div className="mt-2 space-y-2">
                      <div className="text-xs text-[#716D65] dark:text-[#A8A298] truncate">
                        {nowOnMat.bracket.divisionName} · {nowOnMat.roundLabel}
                      </div>
                      <div className="text-base font-extrabold text-[#C83E35] dark:text-[#F26B61] truncate">
                        AKA: {nowOnMat.bout.aka?.name} ({nowOnMat.bout.aka?.dojo || 'Independent'})
                      </div>
                      <div className="text-base font-extrabold text-[#2861CE] dark:text-[#6CA2FF] truncate">
                        AO: {nowOnMat.bout.ao?.name} ({nowOnMat.bout.ao?.dojo || 'Independent'})
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2">
                      <div className="text-xs text-[#716D65] dark:text-[#A8A298] truncate">
                        {nowOnMat.bracket.divisionName}
                      </div>
                      <div className="text-lg font-extrabold text-[#27251F] dark:text-[#F5F2EB] mt-1 truncate">
                        {nowOnMat.poolPending?.[0]?.name}
                      </div>
                    </div>
                  )
                ) : (
                  <div className="text-sm text-[#A09A90] dark:text-[#787268] mt-2">Mat Standby</div>
                )}
              </div>

              <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4">
                <div className="flex items-center justify-between">
                  <div className="text-[11px] font-extrabold uppercase text-[#8A692B] dark:text-[#DFBE76]">
                    On Deck (Report Soon)
                  </div>
                  {onDeckEta && (
                    <span className="text-[11px] font-mono-tabular font-extrabold text-[#8A692B] dark:text-[#DFBE76]">
                      Est: {onDeckEta.estimatedStartTimeStr}
                    </span>
                  )}
                </div>
                {onDeck ? (
                  <div className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1.5">
                    {onDeck.kind === 'bout' && onDeck.bout
                      ? `Bout #${onDeck.bout.number}: ${onDeck.bout.aka?.name} vs ${onDeck.bout.ao?.name}`
                      : `${onDeck.poolPending?.[0]?.name} (${onDeck.bracket.divisionName})`}
                  </div>
                ) : (
                  <div className="text-xs text-[#A09A90] dark:text-[#787268] mt-1">None queued</div>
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
