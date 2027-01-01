import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Award,
  Check,
  CheckCircle2,
  Copy,
  Crown,
  Megaphone,
  Monitor,
  Printer,
  Share2,
  Sparkles,
  Star,
  Swords,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import type { Bout, Bracket, TournamentState } from '../types';
import {
  buildGalaQueueFromBrackets,
  buildMcWalkoutScript,
  computeScheduledSlotTime,
  computeStageStats,
  findBoutInBrackets,
  loadGrandChampionshipConfig,
  saveGrandChampionshipConfig,
  subscribeGrandChampionship,
  type ChampionshipStage,
  type GalaQueueItem,
  type GrandChampionshipConfig,
} from '../utils/grandChampionship';
import { computeBracketPodium } from '../utils/tournament';
import type { SocialCardPreset } from '../utils/socialCardGenerator';
import { SponsorManagerPanel } from './SponsorManagerModal';

interface GrandChampionshipViewProps {
  state: TournamentState;
  tournamentId?: string | null;
  onOpenBout: (boutId: string) => void;
  onProjectBout: (bout: Bout, bracket: Bracket) => void;
  onOpenSocialCard: (preset: SocialCardPreset) => void;
  onOpenCertificateStudio: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

type GalaTab = 'overview' | 'queue' | 'podium' | 'sponsors';

const STAGES: Array<{ id: ChampionshipStage; label: string; desc: string }> = [
  { id: 'pools', label: 'Pools & Preliminaries', desc: 'Elimination rounds across all tatami mats.' },
  { id: 'semis', label: 'Semifinals Stage', desc: 'Top-4 contenders competing for finals berths.' },
  { id: 'finals-gala', label: 'Finals Gala', desc: 'Center Ring championship walkouts & podiums.' },
];

export function GrandChampionshipView({
  state,
  tournamentId,
  onOpenBout,
  onProjectBout,
  onOpenSocialCard,
  onOpenCertificateStudio,
  onNotify,
}: GrandChampionshipViewProps) {
  const [config, setConfig] = useState<GrandChampionshipConfig>(() =>
    loadGrandChampionshipConfig(tournamentId),
  );
  const [tab, setTab] = useState<GalaTab>('overview');
  const [mcModalItem, setMcModalItem] = useState<{ item: GalaQueueItem; script: string } | null>(null);
  const [copiedMc, setCopiedMc] = useState(false);

  const [activeSponsorIdx, setActiveSponsorIdx] = useState(0);

  useEffect(() => {
    setConfig(loadGrandChampionshipConfig(tournamentId));
    return subscribeGrandChampionship(tournamentId, setConfig);
  }, [tournamentId]);

  useEffect(() => {
    if (config.sponsors.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveSponsorIdx((idx) => (idx + 1) % config.sponsors.length);
    }, 3500);
    return () => window.clearInterval(timer);
  }, [config.sponsors.length]);

  function updateConfig(next: GrandChampionshipConfig) {
    setConfig(next);
    saveGrandChampionshipConfig(next, tournamentId);
  }

  const stats = useMemo(
    () => computeStageStats(state.brackets, config),
    [state.brackets, config],
  );

  const podiumRows = useMemo(() => {
    return state.brackets
      .map((br) => ({ bracket: br, podium: computeBracketPodium(br) }))
      .filter((row) => Boolean(row.podium.gold));
  }, [state.brackets]);

  function handleAutoPromote(mode: 'finals' | 'finals-bronze' | 'semis-finals') {
    if (state.brackets.length === 0) {
      onNotify('Generate tournament brackets first before promoting finals.', 'info');
      return;
    }
    const nextQueue = buildGalaQueueFromBrackets(state.brackets, mode, config.queue);
    updateConfig({
      ...config,
      activeStage: mode === 'semis-finals' ? 'semis' : 'finals-gala',
      queue: nextQueue,
    });
    setTab('queue');
    onNotify(`Promoted ${nextQueue.length} championship bouts into the Center Ring Gala Queue.`, 'success');
  }

  function handleMoveQueue(index: number, dir: -1 | 1) {
    const target = index + dir;
    if (target < 0 || target >= config.queue.length) return;
    const next = [...config.queue];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    updateConfig({
      ...config,
      queue: next.map((item, idx) => ({ ...item, order: idx + 1 })),
    });
  }

  function handleToggleFeatured(boutId: string) {
    updateConfig({
      ...config,
      queue: config.queue.map((item) =>
        item.boutId === boutId ? { ...item, featured: !item.featured } : item,
      ),
    });
  }

  function handleRemoveFromQueue(boutId: string) {
    const next = config.queue
      .filter((item) => item.boutId !== boutId)
      .map((item, idx) => ({ ...item, order: idx + 1 }));
    updateConfig({ ...config, queue: next });
  }

  function handleTogglePresented(bracketId: string) {
    const exists = config.presentedBracketIds.includes(bracketId);
    updateConfig({
      ...config,
      presentedBracketIds: exists
        ? config.presentedBracketIds.filter((id) => id !== bracketId)
        : [...config.presentedBracketIds, bracketId],
    });
  }

  const activeSponsor = config.sponsors[activeSponsorIdx % Math.max(1, config.sponsors.length)];

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#8A692B] dark:text-[#D4AF37]">
            <Crown className="w-3.5 h-3.5" />
            Championship Finals Arena
          </div>
          <h1 className="text-[26px] md:text-[30px] font-bold tracking-tight text-[#27251F] dark:text-[#F5F2EB] mt-0.5">
            {config.title}
          </h1>
          <p className="text-[13px] text-[#716D65] dark:text-[#A8A298] mt-1">
            {config.subtitle} · {config.centerRingName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={() => onOpenSocialCard({ template: 'dojo-tally' })}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] hover:border-[#D4AF37] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] transition-colors"
          >
            <Share2 className="w-3.5 h-3.5 text-[#8A692B] dark:text-[#D4AF37]" />
            Social &amp; Press Cards
          </button>
          <button
            type="button"
            onClick={onOpenCertificateStudio}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] hover:opacity-90 text-white dark:text-[#0C0D10] text-xs font-bold transition-opacity"
          >
            <Award className="w-3.5 h-3.5" />
            Certificate Studio
          </button>
        </div>
      </div>

      {/* KPI STRIP */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4">
          <div className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298]">Total Progress</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] mt-1">
            {stats.progressPct}%
          </div>
          <div className="text-[11px] text-[#A09A90] dark:text-[#787268] mt-1 font-mono-tabular">
            {stats.completedBouts}/{stats.totalBouts} bouts complete
          </div>
        </div>
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4">
          <div className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298]">Finals Completed</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-[#8A692B] dark:text-[#D4AF37] mt-1">
            {stats.finalsDone}/{stats.finalsTotal}
          </div>
          <div className="text-[11px] text-[#A09A90] dark:text-[#787268] mt-1">
            Gold &amp; medal deciding matches
          </div>
        </div>
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4">
          <div className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298]">Gala Walkout Queue</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-[#2861CE] dark:text-[#6CA2FF] mt-1">
            {stats.queueCount}
          </div>
          <div className="text-[11px] text-[#A09A90] dark:text-[#787268] mt-1 font-mono-tabular">
            Starts {config.galaStartTime} · {config.avgBoutMinutes}m/bout
          </div>
        </div>
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4">
          <div className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298]">Podiums Presented</div>
          <div className="text-2xl font-extrabold font-mono-tabular text-[#32835C] dark:text-[#4BC489] mt-1">
            {stats.presentedCount}/{stats.readyPodiums}
          </div>
          <div className="text-[11px] text-[#A09A90] dark:text-[#787268] mt-1">
            Divisions ready for ceremony
          </div>
        </div>
      </div>

      {/* TAB BAR */}
      <div className="inline-flex flex-wrap gap-1 p-1 rounded-xl bg-[#F1EDE4] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] no-print">
        {(
          [
            { id: 'overview', label: 'Overview & Stages', icon: Crown },
            { id: 'queue', label: `Finals Gala Queue (${config.queue.length})`, icon: Swords },
            { id: 'podium', label: `Podium Call Sheet (${podiumRows.length})`, icon: Trophy },
            { id: 'sponsors', label: `Sponsors (${config.sponsors.length})`, icon: Sparkles },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[9px] text-xs font-bold transition-colors ${
                active
                  ? 'bg-[#27251F] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10]'
                  : 'text-[#716D65] dark:text-[#9CA3AF] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW & STAGES */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
                  Championship Stage Progression
                </h2>
                <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
                  Switch active tournament stage and promote qualifying bouts into Center Ring with one click.
                </p>
              </div>
              <div className="text-xs font-mono-tabular font-bold text-[#8A692B] dark:text-[#D4AF37]">
                Prelims {stats.prelimDone}/{stats.prelimTotal} · Finals {stats.finalsDone}/{stats.finalsTotal}
              </div>
            </div>

            <div className="grid md:grid-cols-3 gap-3">
              {STAGES.map((st, idx) => {
                const isActive = config.activeStage === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => updateConfig({ ...config, activeStage: st.id })}
                    className={`text-left rounded-xl border p-4 transition-all ${
                      isActive
                        ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] dark:border-[#D4AF37]'
                        : 'bg-[#FFFFFF] dark:bg-[#1C1F26] border-[#E8E2D8] dark:border-[#262A33] hover:border-[#D8D0C2]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-extrabold font-mono-tabular text-[#8A692B] dark:text-[#D4AF37]">
                        STAGE 0{idx + 1}
                      </span>
                      {isActive && (
                        <span className="px-2 py-0.5 rounded bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] text-[10px] font-extrabold">
                          ACTIVE
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1.5">
                      {st.label}
                    </div>
                    <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-1">{st.desc}</p>
                  </button>
                );
              })}
            </div>

            <div className="pt-3 border-t border-[#EEE9E0] dark:border-[#262A33] flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-bold text-[#716D65] dark:text-[#A8A298] mr-1">
                1-Click Auto-Promote:
              </span>
              <button
                type="button"
                onClick={() => handleAutoPromote('finals')}
                className="px-3.5 py-2 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] text-xs font-bold hover:opacity-90 transition-opacity"
              >
                Promote All Finals
              </button>
              <button
                type="button"
                onClick={() => handleAutoPromote('finals-bronze')}
                className="px-3.5 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] hover:border-[#D4AF37] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB]"
              >
                Finals + Bronze Matches
              </button>
              <button
                type="button"
                onClick={() => handleAutoPromote('semis-finals')}
                className="px-3.5 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] hover:border-[#D4AF37] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB]"
              >
                Semis + Finals
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-4">
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
              Gala Arena &amp; Schedule Configuration
            </h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
                  Gala Title
                </label>
                <input
                  type="text"
                  value={config.title}
                  onChange={(e) => updateConfig({ ...config, title: e.target.value })}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
                  Center Ring Name
                </label>
                <input
                  type="text"
                  value={config.centerRingName}
                  onChange={(e) => updateConfig({ ...config, centerRingName: e.target.value })}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
                  Subtitle / Showcase Note
                </label>
                <input
                  type="text"
                  value={config.subtitle}
                  onChange={(e) => updateConfig({ ...config, subtitle: e.target.value })}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
                  Gala Start Time
                </label>
                <input
                  type="time"
                  value={config.galaStartTime}
                  onChange={(e) => updateConfig({ ...config, galaStartTime: e.target.value })}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
                  Avg Minutes / Bout
                </label>
                <input
                  type="number"
                  min={2}
                  max={30}
                  value={config.avgBoutMinutes}
                  onChange={(e) =>
                    updateConfig({
                      ...config,
                      avgBoutMinutes: Math.max(2, Math.min(30, Number(e.target.value) || 6)),
                    })
                  }
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: FINALS GALA QUEUE */}
      {tab === 'queue' && (
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#EEE9E0] dark:border-[#262A33] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
                Center Ring Walkout Order
              </h2>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
                Auto-paced Kata to Kumite, Bronze to Gold Finals, Cadet to Senior.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleAutoPromote('finals-bronze')}
              className="px-3 py-1.5 rounded-[9px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] hover:border-[#D4AF37] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB]"
            >
              Sync From Brackets
            </button>
          </div>

          {config.queue.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <Crown className="w-10 h-10 mx-auto text-[#D4AF37]/60" />
              <p className="text-sm text-[#716D65] dark:text-[#A8A298]">
                No bouts in the Grand Championship queue yet.
              </p>
              <button
                type="button"
                onClick={() => handleAutoPromote('finals')}
                className="px-4 py-2 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] text-xs font-bold"
              >
                Promote All Finals Now
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#EEE9E0] dark:divide-[#262A33]">
              {config.queue.map((item, idx) => {
                const resolved = findBoutInBrackets(state.brackets, item.boutId);
                const slotTime = computeScheduledSlotTime(
                  config.galaStartTime,
                  idx,
                  config.avgBoutMinutes,
                );
                const completed = resolved?.bout.status === 'completed';

                return (
                  <div
                    key={item.boutId}
                    className={`p-4 flex flex-wrap items-center justify-between gap-4 ${
                      item.featured ? 'bg-[#FBF6EA] dark:bg-[#1A160E]' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3.5 min-w-0 flex-1">
                      <div className="w-12 shrink-0 text-center rounded-xl bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] py-1.5">
                        <div className="text-[10px] font-bold text-[#8A692B] dark:text-[#D4AF37] font-mono-tabular">
                          #{idx + 1}
                        </div>
                        <div className="text-xs font-extrabold font-mono-tabular text-[#27251F] dark:text-[#F5F2EB]">
                          {slotTime}
                        </div>
                      </div>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                            {item.divisionName}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#F1EDE4] dark:bg-[#242833] text-[10px] font-bold uppercase text-[#716D65] dark:text-[#CBD5E1]">
                            {item.discipline} · {item.roundLabel}
                          </span>
                          {completed && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-[#32835C] dark:text-[#4BC489]">
                              <CheckCircle2 className="w-3 h-3" />
                              COMPLETE
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#716D65] dark:text-[#A8A298] mt-1">
                          <span className="font-bold text-[#C83E35] dark:text-[#F26B61]">
                            {resolved?.bout.aka?.name ?? 'TBD'}
                          </span>
                          <span className="mx-2 text-[#A09A90]">vs</span>
                          <span className="font-bold text-[#2861CE] dark:text-[#6CA2FF]">
                            {resolved?.bout.ao?.name ?? 'TBD'}
                          </span>
                          {resolved?.bout.winner && (
                            <span className="ml-2 text-[#8A692B] dark:text-[#D4AF37] font-bold">
                              · Winner: {resolved.bout.winner.name}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 no-print">
                      <button
                        type="button"
                        onClick={() => handleToggleFeatured(item.boutId)}
                        title="Toggle Featured Bout"
                        className={`p-1.5 rounded-lg border transition-colors ${
                          item.featured
                            ? 'bg-[#D4AF37]/20 border-[#D4AF37] text-[#8A692B] dark:text-[#D4AF37]'
                            : 'bg-[#FFFFFF] dark:bg-[#1C1F26] border-[#E8E2D8] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF]'
                        }`}
                      >
                        <Star className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveQueue(idx, -1)}
                        className="p-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33] disabled:opacity-30 text-[#716D65] dark:text-[#9CA3AF]"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === config.queue.length - 1}
                        onClick={() => handleMoveQueue(idx, 1)}
                        className="p-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33] disabled:opacity-30 text-[#716D65] dark:text-[#9CA3AF]"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>

                      {resolved && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setMcModalItem({
                                item,
                                script: buildMcWalkoutScript(item, resolved.bout, config.centerRingName),
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33] hover:border-[#D4AF37] text-[11px] font-semibold"
                            title="MC Walkout Intro Script"
                          >
                            <Megaphone className="w-3 h-3" />
                            MC Script
                          </button>
                          <button
                            type="button"
                            onClick={() => onProjectBout(resolved.bout, resolved.bracket)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33] hover:border-[#D4AF37] text-[11px] font-semibold"
                          >
                            <Monitor className="w-3 h-3" />
                            TV
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenSocialCard({
                                template: completed ? 'match-result' : 'fight-poster',
                                bracketId: resolved.bracket.id,
                                boutId: resolved.bout.id,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33] hover:border-[#D4AF37] text-[11px] font-semibold"
                          >
                            <Share2 className="w-3 h-3" />
                            Card
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenBout(resolved.bout.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] text-[11px] font-bold"
                          >
                            <Swords className="w-3 h-3" />
                            Score
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => handleRemoveFromQueue(item.boutId)}
                        className="p-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33] text-[#716D65] hover:text-[#C83E35]"
                        title="Remove from Queue"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PODIUM CALL SHEET */}
      {tab === 'podium' && (
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] overflow-hidden">
          <div className="px-5 py-4 border-b border-[#EEE9E0] dark:border-[#262A33] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
                Podium Ceremony Call Sheet
              </h2>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
                Track completed divisions as medals are awarded on stage.
              </p>
            </div>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold no-print"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Call Sheet
            </button>
          </div>

          {podiumRows.length === 0 ? (
            <div className="p-10 text-center text-sm text-[#716D65] dark:text-[#A8A298]">
              Complete division finals to populate the podium ceremony call sheet.
            </div>
          ) : (
            <div className="divide-y divide-[#EEE9E0] dark:divide-[#262A33]">
              {podiumRows.map(({ bracket, podium }) => {
                const presented = config.presentedBracketIds.includes(bracket.id);
                return (
                  <div
                    key={bracket.id}
                    className={`p-4 flex flex-wrap items-center justify-between gap-4 ${
                      presented ? 'opacity-70 bg-[#F7F4ED]/60 dark:bg-[#0C0D10]/60' : ''
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                          <input
                            type="checkbox"
                            checked={presented}
                            onChange={() => handleTogglePresented(bracket.id)}
                            className="accent-[#32835C]"
                          />
                          {bracket.divisionName}
                        </label>
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-[#F1EDE4] dark:bg-[#242833] text-[#716D65] dark:text-[#CBD5E1]">
                          {bracket.discipline}
                        </span>
                        {presented && (
                          <span className="text-[10px] font-extrabold text-[#32835C] dark:text-[#4BC489]">
                            PRESENTED
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs pl-6">
                        <span className="text-[#8A692B] dark:text-[#F5D77F] font-semibold">
                          1st: {podium.gold?.name ?? '—'}
                        </span>
                        <span className="text-[#475569] dark:text-[#CBD5E1] font-semibold">
                          2nd: {podium.silver?.name ?? '—'}
                        </span>
                        <span className="text-[#92400E] dark:text-[#FDBA74] font-semibold">
                          3rd: {[podium.bronze1?.name, podium.bronze2?.name].filter(Boolean).join(' / ') || '—'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 no-print">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenSocialCard({
                            template: 'champion-podium',
                            bracketId: bracket.id,
                            place: 'gold',
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33] hover:border-[#D4AF37] text-[11px] font-semibold"
                      >
                        <Share2 className="w-3 h-3" />
                        Podium Card
                      </button>
                      <button
                        type="button"
                        onClick={onOpenCertificateStudio}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] text-[11px] font-bold"
                      >
                        <Award className="w-3 h-3" />
                        Certificates
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: SPONSORS & PRESENTATION */}
      {tab === 'sponsors' && (
        <div className="space-y-5">
          {/* LIVE ROTATING BANNER PREVIEW */}
          <div className="rounded-2xl bg-[#0F1115] border border-[#D4AF37]/40 p-5 flex items-center justify-between gap-4 text-[#F5F2EB]">
            <div className="flex items-center gap-3.5 min-w-0">
              {activeSponsor?.logoDataUrl ? (
                <img
                  src={activeSponsor.logoDataUrl}
                  alt={activeSponsor.name}
                  className="w-12 h-12 rounded-xl bg-white p-1 object-contain shrink-0"
                />
              ) : (
                <div
                  className="w-12 h-12 rounded-xl flex items-center justify-center font-extrabold text-sm text-[#0C0D10] shrink-0"
                  style={{ backgroundColor: activeSponsor?.accentColor || '#D4AF37' }}
                >
                  <Crown className="w-6 h-6" />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[#D4AF37]">
                  Live Rotating Sponsor Banner Preview
                </div>
                <div className="text-lg font-extrabold truncate">
                  {activeSponsor ? activeSponsor.name : 'Your Event Partners Appear Here'}
                </div>
                <div className="text-xs text-[#A8A298] truncate">
                  {activeSponsor?.tagline || config.centerRingName}
                </div>
              </div>
            </div>
            {config.sponsors.length > 1 && (
              <div className="text-[11px] font-mono-tabular text-[#D4AF37] shrink-0">
                {(activeSponsorIdx % config.sponsors.length) + 1}/{config.sponsors.length}
              </div>
            )}
          </div>

          <SponsorManagerPanel
            config={config}
            tournamentId={tournamentId}
            onConfigChange={setConfig}
            onNotify={onNotify}
          />
        </div>
      )}

      {/* MC WALKOUT SCRIPT MODAL */}
      {mcModalItem && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                <Megaphone className="w-4 h-4 text-[#8A692B] dark:text-[#D4AF37]" />
                MC Walkout Introduction Script
              </div>
              <button
                type="button"
                onClick={() => setMcModalItem(null)}
                className="p-1 rounded-lg text-[#716D65] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-4 text-sm leading-relaxed text-[#27251F] dark:text-[#F5F2EB]">
              {mcModalItem.script}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(mcModalItem.script).then(() => {
                    setCopiedMc(true);
                    setTimeout(() => setCopiedMc(false), 1800);
                    onNotify('Copied MC walkout script to clipboard.', 'success');
                  });
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] text-xs font-bold"
              >
                {copiedMc ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedMc ? 'Copied' : 'Copy Script'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
