import {
  ArrowRight,
  Award,
  MapPin,
  QrCode,
  Sliders,
  Trophy,
  UserCheck,
} from 'lucide-react';
import type { SecurityStatus, TournamentState } from '../types';
import type { AppSettings } from '../utils/appSettings';
import { getActiveMatNames } from '../utils/tatamiConfig';

export type ViewId =
  | 'dashboard'
  | 'divisions'
  | 'athletes'
  | 'brackets'
  | 'tatami'
  | 'scoreboard'
  | 'highlights'
  | 'id-studio'
  | 'certificate-studio'
  | 'settings';

interface DashboardViewProps {
  state: TournamentState;
  appSettings: AppSettings;
  securityStatus: SecurityStatus;
  onNavigate: (view: ViewId) => void;
  onOpenBracketsForDiscipline: (discipline: 'kata' | 'kumite') => void;
  onOpenCheckInDesk: () => void;
  onOpenPodium: () => void;
  onOpenIdCards: () => void;
}

export function DashboardView({
  state,
  appSettings,
  securityStatus,
  onNavigate,
  onOpenBracketsForDiscipline,
  onOpenCheckInDesk,
  onOpenPodium,
  onOpenIdCards,
}: DashboardViewProps) {
  const totalAthletes = state.athletes.length;
  const checkedInCount = state.athletes.filter((a) => Boolean(a.checkedIn)).length;
  const uniqueDojos = new Set(state.athletes.map((a) => a.dojo.trim().toLowerCase())).size;
  const activeMatsCount = getActiveMatNames().length;

  let totalBouts = 0;
  let completedBouts = 0;
  for (const br of state.brackets) {
    for (const round of br.rounds) {
      for (const bout of round) {
        if (!bout.isBye) {
          totalBouts++;
          if (bout.winner) completedBouts++;
        }
      }
    }
  }

  const kataBrackets = state.brackets.filter((b) => b.discipline === 'kata');
  const kumiteBrackets = state.brackets.filter((b) => b.discipline === 'kumite');

  return (
    <div className="space-y-8">
      {/* HEADER */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
            Tournament Overview
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Live status across divisions, athletes, tatami mats, and championship brackets.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={onOpenPodium}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold text-amber-200 bg-amber-950/60 hover:bg-amber-900/70 border border-amber-700/60 rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0"
          >
            <Trophy className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
            Grand Podium
          </button>
          <button
            type="button"
            onClick={onOpenIdCards}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold text-blue-200 bg-blue-950/60 hover:bg-blue-900/70 border border-blue-700/60 rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0"
          >
            <UserCheck className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
            ID Studio
          </button>
          {appSettings.qrCheckInEnabled && (
            <button
              type="button"
              onClick={onOpenCheckInDesk}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold text-emerald-200 bg-emerald-950/60 hover:bg-emerald-900/70 border border-emerald-700/60 rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0"
            >
              <QrCode className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              Check-In Desk
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold text-slate-200 btn-secondary-graphite rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0"
          >
            <Sliders className="w-3.5 h-3.5 text-titanium" aria-hidden="true" />
            Defaults &amp; Settings
          </button>
        </div>
      </div>

      {/* 4-COLUMN KPI STRIP */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#0F1624] border border-slate-800/90 p-5">
          <div className="text-xs font-medium text-slate-400">Total Athletes</div>
          <div className="text-3xl font-extrabold text-white font-mono-tabular mt-2">
            {totalAthletes}
          </div>
          <div className="text-xs text-slate-500 mt-1.5 font-mono-tabular">
            {appSettings.qrCheckInEnabled
              ? `${checkedInCount} checked in · ${state.kataDivisions.length + state.kumiteDivisions.length} divisions`
              : `${state.kataDivisions.length + state.kumiteDivisions.length} active divisions`}
          </div>
        </div>

        <div className="rounded-xl bg-[#0F1624] border border-slate-800/90 p-5">
          <div className="text-xs font-medium text-slate-400">Participating Dojos</div>
          <div className="text-3xl font-extrabold text-blue-400 font-mono-tabular mt-2">
            {uniqueDojos}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            Separated in Round 1 seeding
          </div>
        </div>

        <div className="rounded-xl bg-[#0F1624] border border-slate-800/90 p-5">
          <div className="text-xs font-medium text-slate-400">Scheduled Bouts</div>
          <div className="text-3xl font-extrabold text-emerald-400 font-mono-tabular mt-2">
            {totalBouts}
          </div>
          <div className="text-xs text-slate-500 mt-1.5 font-mono-tabular">
            {completedBouts} completed · {Math.max(0, totalBouts - completedBouts)} remaining
          </div>
        </div>

        <div className="rounded-xl bg-[#0F1624] border border-slate-800/90 p-5">
          <div className="text-xs font-medium text-slate-400">Brackets &amp; Tatamis</div>
          <div className="text-3xl font-extrabold text-amber-400 font-mono-tabular mt-2">
            {state.brackets.length}
          </div>
          <div className="text-xs text-slate-500 mt-1.5 font-mono-tabular">
            {kataBrackets.length} Kata · {kumiteBrackets.length} Kumite · {activeMatsCount} active mats
          </div>
        </div>
      </div>

      {/* QUICK LAUNCH WORKSPACES */}
      <div className="grid md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('tatami')}
          className="text-left rounded-xl bg-[#0F1624] hover:bg-[#141D2E] border border-slate-800/90 hover:border-blue-500/50 p-5 flex items-center justify-between gap-4 transition-colors"
        >
          <div className="min-w-0">
            <div className="text-xs font-semibold text-blue-400 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              {activeMatsCount} Active Mats
            </div>
            <div className="text-sm font-bold text-white mt-1">Multi-Tatami Mat Manager</div>
            <div className="text-xs text-slate-400 mt-1">
              Assign rings, call out players, and open Lobby TV.
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('highlights')}
          className="text-left rounded-xl bg-[#0F1624] hover:bg-[#141D2E] border border-slate-800/90 hover:border-amber-500/50 p-5 flex items-center justify-between gap-4 transition-colors"
        >
          <div className="min-w-0">
            <div className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5" aria-hidden="true" />
              Records &amp; PDFs
            </div>
            <div className="text-sm font-bold text-white mt-1">Highlights &amp; Certificates</div>
            <div className="text-xs text-slate-400 mt-1">
              Top Kata scores, podiums, and custom certificates.
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('settings')}
          className="text-left rounded-xl bg-[#0F1624] hover:bg-[#141D2E] border border-slate-800/90 hover:border-slate-600 p-5 flex items-center justify-between gap-4 transition-colors"
        >
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-400 flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              {securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured
                ? 'Bout Lock Active'
                : 'Configure Defaults'}
            </div>
            <div className="text-sm font-bold text-white mt-1">Settings, Security &amp; Backup</div>
            <div className="text-xs text-slate-400 mt-1">
              QR Check-In switch, bout timers, voice &amp; exports.
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-slate-500 shrink-0" />
        </button>
      </div>

      {/* ACTIVE KATA & KUMITE DIVISIONS */}
      <div className="grid md:grid-cols-2 gap-6 items-stretch">
        <section className="rounded-xl bg-[#0F1624] border border-slate-800/90 p-6 flex flex-col">
          <div className="flex items-center justify-between pb-4 border-b border-slate-800">
            <div>
              <h2 className="text-base font-bold text-white">Kata Divisions</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {state.kataDivisions.length} configured categories
              </p>
            </div>
            {kataBrackets.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenBracketsForDiscipline('kata')}
                className="text-xs font-semibold text-violet-400 hover:text-violet-300 flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                View Brackets <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {kataBrackets.length > 0 ? (
            <div className="divide-y divide-slate-800/70 mt-2">
              {kataBrackets.map((br) => (
                <div
                  key={br.id}
                  className="py-3 flex items-center justify-between gap-4 text-sm"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-200 truncate">{br.divisionName}</div>
                    <div className="text-xs text-slate-400 mt-0.5 truncate">
                      {br.champion
                        ? `Champion: ${br.champion.name}`
                        : br.tatami || 'Unassigned mat'}
                    </div>
                  </div>
                  <div className="text-xs text-slate-400 font-mono-tabular whitespace-nowrap shrink-0">
                    {br.athleteCount} athletes
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-10 text-center my-auto">
              <p className="text-sm text-slate-400">No Kata brackets generated yet.</p>
              <button
                type="button"
                onClick={() => onNavigate(totalAthletes < 2 ? 'athletes' : 'brackets')}
                className="mt-3 px-4 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
              >
                {totalAthletes < 2 ? 'Register Athletes' : 'Go to Brackets'}
              </button>
            </div>
          )}
        </section>

        <section className="rounded-xl bg-[#0F1624] border border-slate-800/90 p-6 flex flex-col">
          <div className="flex items-center justify-between pb-4 border-b border-slate-800">
            <div>
              <h2 className="text-base font-bold text-white">Kumite Divisions</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {state.kumiteDivisions.length} configured weight classes
              </p>
            </div>
            {kumiteBrackets.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenBracketsForDiscipline('kumite')}
                className="text-xs font-semibold text-red-400 hover:text-red-300 flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                View Brackets <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {kumiteBrackets.length > 0 ? (
            <div className="divide-y divide-slate-800/70 mt-2">
              {kumiteBrackets.map((br) => (
                <div
                  key={br.id}
                  className="py-3 flex items-center justify-between gap-4 text-sm"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-200 truncate">{br.divisionName}</div>
                    <div className="text-xs text-slate-400 mt-0.5 truncate">
                      {br.champion
                        ? `Champion: ${br.champion.name}`
                        : br.tatami || 'Unassigned mat'}
                    </div>
                  </div>
                  <div className="text-xs text-slate-400 font-mono-tabular whitespace-nowrap shrink-0">
                    {br.athleteCount} athletes · {br.boutCount} bouts
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-10 text-center my-auto">
              <p className="text-sm text-slate-400">No Kumite brackets generated yet.</p>
              <button
                type="button"
                onClick={() => onNavigate(totalAthletes < 2 ? 'athletes' : 'brackets')}
                className="mt-3 px-4 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
              >
                {totalAthletes < 2 ? 'Register Athletes' : 'Go to Brackets'}
              </button>
            </div>
          )}
        </section>
      </div>

      {/* 4-STEP TOURNAMENT WORKFLOW */}
      <section className="rounded-xl bg-[#0F1624] border border-slate-800/90 p-6">
        <div className="pb-4 border-b border-slate-800">
          <h2 className="text-base font-bold text-white">Tournament Workflow</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Run divisions from intake through live tatami scoring and podium certificates.
          </p>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-5">
          <button
            type="button"
            onClick={() => onNavigate('divisions')}
            className="text-left group"
          >
            <div className="text-xs font-mono-tabular font-bold text-blue-400">01. Divisions</div>
            <div className="text-sm font-bold text-slate-100 mt-1 group-hover:text-blue-300 transition-colors">
              Configure Categories
            </div>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              Customize WKF age and weight categories for Kata and Kumite.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('athletes')}
            className="text-left group"
          >
            <div className="text-xs font-mono-tabular font-bold text-violet-400">02. Athletes</div>
            <div className="text-sm font-bold text-slate-100 mt-1 group-hover:text-violet-300 transition-colors">
              Intake &amp; Check-In
            </div>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              Register rosters via Excel/CSV, issue QR passes, and check in athletes.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('brackets')}
            className="text-left group"
          >
            <div className="text-xs font-mono-tabular font-bold text-emerald-400">03. Brackets</div>
            <div className="text-sm font-bold text-slate-100 mt-1 group-hover:text-emerald-300 transition-colors">
              Generate Match Trees
            </div>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              Build Kata Top-4 pools and Kumite brackets with Round 1 dojo separation.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('scoreboard')}
            className="text-left group"
          >
            <div className="text-xs font-mono-tabular font-bold text-amber-400">04. Ringside</div>
            <div className="text-sm font-bold text-slate-100 mt-1 group-hover:text-amber-300 transition-colors">
              Scoreboard &amp; Certificates
            </div>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              Run live scoring, project Arena TV, and export printable winner certificates.
            </p>
          </button>
        </div>
      </section>
    </div>
  );
}
