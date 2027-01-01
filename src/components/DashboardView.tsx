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
import { KaaiEmblem } from './KaaiLogo';

export type ViewId =
  | 'dashboard'
  | 'divisions'
  | 'athletes'
  | 'staff'
  | 'brackets'
  | 'tatami'
  | 'scoreboard'
  | 'highlights'
  | 'grand-championship'
  | 'judge-analytics'
  | 'metrics-latency'
  | 'metrics-bias'
  | 'id-studio'
  | 'certificate-studio'
  | 'social-studio'
  | 'team-access'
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
        <div className="flex items-center gap-3.5">
          <KaaiEmblem className="w-12 h-12 rounded-[12px] shadow-[0_1px_3px_rgba(39,37,31,0.06)] hidden sm:block" />
          <div>
            <h1 className="text-[26px] md:text-[30px] font-bold tracking-tight text-[#27251F] dark:text-[#F5F2EB]">
              Tournament Overview
            </h1>
            <p className="text-[13px] md:text-[14px] text-[#716D65] dark:text-[#A8A298] mt-1">
              Live status across divisions, athletes, tatami mats, and championship brackets.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={onOpenPodium}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-all shadow-[0_1px_2px_rgba(39,37,31,0.04)] whitespace-nowrap shrink-0"
          >
            <Trophy className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
            Grand Podium
          </button>
          <button
            type="button"
            onClick={onOpenIdCards}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#2861CE] dark:text-[#6CA2FF] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-all shadow-[0_1px_2px_rgba(39,37,31,0.04)] whitespace-nowrap shrink-0"
          >
            <UserCheck className="w-3.5 h-3.5 text-[#2861CE] dark:text-[#6CA2FF]" aria-hidden="true" />
            ID Studio
          </button>
          {appSettings.qrCheckInEnabled && (
            <button
              type="button"
              onClick={onOpenCheckInDesk}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#FFFFFF] bg-[#32835C] hover:bg-[#296E4D] border border-[#32835C] rounded-[10px] transition-all shadow-[0_1px_2px_rgba(39,37,31,0.06)] whitespace-nowrap shrink-0"
            >
              <QrCode className="w-3.5 h-3.5 text-[#FFFFFF]" aria-hidden="true" />
              Check-In Desk
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-all shadow-[0_1px_2px_rgba(39,37,31,0.04)] whitespace-nowrap shrink-0"
          >
            <Sliders className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" aria-hidden="true" />
            Defaults &amp; Settings
          </button>
        </div>
      </div>

      {/* 4-COLUMN KPI STRIP */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-5 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="text-[12px] font-medium text-[#716D65] dark:text-[#A8A298]">Total Athletes</div>
          <div className="text-3xl font-bold text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular mt-2">
            {totalAthletes}
          </div>
          <div className="text-[12px] text-[#A09A90] dark:text-[#787268] mt-1.5 font-mono-tabular">
            {appSettings.qrCheckInEnabled
              ? `${checkedInCount} checked in · ${state.kataDivisions.length + state.kumiteDivisions.length} divisions`
              : `${state.kataDivisions.length + state.kumiteDivisions.length} active divisions`}
          </div>
        </div>

        <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-5 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="text-[12px] font-medium text-[#716D65] dark:text-[#A8A298]">Participating Dojos</div>
          <div className="text-3xl font-bold text-[#2861CE] dark:text-[#6CA2FF] font-mono-tabular mt-2">
            {uniqueDojos}
          </div>
          <div className="text-[12px] text-[#A09A90] dark:text-[#787268] mt-1.5">
            Separated in Round 1 seeding
          </div>
        </div>

        <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-5 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="text-[12px] font-medium text-[#716D65] dark:text-[#A8A298]">Scheduled Bouts</div>
          <div className="text-3xl font-bold text-[#32835C] dark:text-[#4BC489] font-mono-tabular mt-2">
            {totalBouts}
          </div>
          <div className="text-[12px] text-[#A09A90] dark:text-[#787268] mt-1.5 font-mono-tabular">
            {completedBouts} completed · {Math.max(0, totalBouts - completedBouts)} remaining
          </div>
        </div>

        <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-5 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="text-[12px] font-medium text-[#716D65] dark:text-[#A8A298]">Brackets &amp; Tatamis</div>
          <div className="text-3xl font-bold text-[#B9954D] dark:text-[#D9B76E] font-mono-tabular mt-2">
            {state.brackets.length}
          </div>
          <div className="text-[12px] text-[#A09A90] dark:text-[#787268] mt-1.5 font-mono-tabular">
            {kataBrackets.length} Kata · {kumiteBrackets.length} Kumite · {activeMatsCount} active mats
          </div>
        </div>
      </div>

      {/* QUICK LAUNCH WORKSPACES */}
      <div className="grid md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('tatami')}
          className="text-left rounded-[16px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#FFFDF9] dark:hover:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] hover:border-[#B9954D] p-5 flex items-center justify-between gap-4 transition-all shadow-[0_1px_3px_rgba(39,37,31,0.04)] group"
        >
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-[#4776AD] dark:text-[#75ACE8] flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              {activeMatsCount} Active Mats
            </div>
            <div className="text-[15px] font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1">Multi-Tatami Mat Manager</div>
            <div className="text-[13px] text-[#716D65] dark:text-[#A8A298] mt-1">
              Assign rings, call out players, and open Lobby TV.
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-[#A09A90] dark:text-[#787268] group-hover:text-[#B9954D] transition-colors shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('highlights')}
          className="text-left rounded-[16px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#FFFDF9] dark:hover:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] hover:border-[#B9954D] p-5 flex items-center justify-between gap-4 transition-all shadow-[0_1px_3px_rgba(39,37,31,0.04)] group"
        >
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-[#B9954D] dark:text-[#D9B76E] flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5" aria-hidden="true" />
              Records &amp; PDFs
            </div>
            <div className="text-[15px] font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1">Highlights &amp; Certificates</div>
            <div className="text-[13px] text-[#716D65] dark:text-[#A8A298] mt-1">
              Top Kata scores, podiums, and custom certificates.
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-[#A09A90] dark:text-[#787268] group-hover:text-[#B9954D] transition-colors shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('settings')}
          className="text-left rounded-[16px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#FFFDF9] dark:hover:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] hover:border-[#B9954D] p-5 flex items-center justify-between gap-4 transition-all shadow-[0_1px_3px_rgba(39,37,31,0.04)] group"
        >
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-[#716D65] dark:text-[#A8A298] flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-[#32835C] dark:text-[#4BC489]" aria-hidden="true" />
              {securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured
                ? 'Bout Lock Active'
                : 'Configure Defaults'}
            </div>
            <div className="text-[15px] font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1">Settings, Security &amp; Backup</div>
            <div className="text-[13px] text-[#716D65] dark:text-[#A8A298] mt-1">
              QR Check-In switch, bout timers, voice &amp; exports.
            </div>
          </div>
          <ArrowRight className="w-4 h-4 text-[#A09A90] dark:text-[#787268] group-hover:text-[#B9954D] transition-colors shrink-0" />
        </button>
      </div>

      {/* ACTIVE KATA & KUMITE DIVISIONS */}
      <div className="grid md:grid-cols-2 gap-6 items-stretch">
        <section className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 flex flex-col shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="flex items-center justify-between pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
            <div>
              <h2 className="text-[18px] font-bold text-[#27251F] dark:text-[#F5F2EB]">Kata Divisions</h2>
              <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
                {state.kataDivisions.length} configured categories
              </p>
            </div>
            {kataBrackets.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenBracketsForDiscipline('kata')}
                className="text-xs font-semibold text-[#B9954D] dark:text-[#D9B76E] hover:text-[#A7833D] flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                View Brackets <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {kataBrackets.length > 0 ? (
            <div className="divide-y divide-[#EEE9E0] dark:divide-[#1B1A17] mt-2">
              {kataBrackets.map((br) => (
                <div
                  key={br.id}
                  className="py-3 flex items-center justify-between gap-4 text-[13px]"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB] truncate">{br.divisionName}</div>
                    <div className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5 truncate">
                      {br.champion
                        ? `Champion: ${br.champion.name}`
                        : br.tatami || 'Unassigned mat'}
                    </div>
                  </div>
                  <div className="text-[12px] text-[#716D65] dark:text-[#A8A298] font-mono-tabular whitespace-nowrap shrink-0">
                    {br.athleteCount} athletes
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-10 text-center my-auto">
              <p className="text-sm text-[#716D65] dark:text-[#A8A298]">No Kata brackets generated yet.</p>
              <button
                type="button"
                onClick={() => onNavigate(totalAthletes < 2 ? 'athletes' : 'brackets')}
                className="mt-3 px-4 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#F1EDE4] dark:bg-[#0A0A0A] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap"
              >
                {totalAthletes < 2 ? 'Register Athletes' : 'Go to Brackets'}
              </button>
            </div>
          )}
        </section>

        <section className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 flex flex-col shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="flex items-center justify-between pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
            <div>
              <h2 className="text-[18px] font-bold text-[#27251F] dark:text-[#F5F2EB]">Kumite Divisions</h2>
              <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
                {state.kumiteDivisions.length} configured weight classes
              </p>
            </div>
            {kumiteBrackets.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenBracketsForDiscipline('kumite')}
                className="text-xs font-semibold text-[#C83E35] dark:text-[#F26B61] hover:text-[#A9322A] flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                View Brackets <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          {kumiteBrackets.length > 0 ? (
            <div className="divide-y divide-[#EEE9E0] dark:divide-[#1B1A17] mt-2">
              {kumiteBrackets.map((br) => (
                <div
                  key={br.id}
                  className="py-3 flex items-center justify-between gap-4 text-[13px]"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB] truncate">{br.divisionName}</div>
                    <div className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5 truncate">
                      {br.champion
                        ? `Champion: ${br.champion.name}`
                        : br.tatami || 'Unassigned mat'}
                    </div>
                  </div>
                  <div className="text-[12px] text-[#716D65] dark:text-[#A8A298] font-mono-tabular whitespace-nowrap shrink-0">
                    {br.athleteCount} athletes · {br.boutCount} bouts
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-10 text-center my-auto">
              <p className="text-sm text-[#716D65] dark:text-[#A8A298]">No Kumite brackets generated yet.</p>
              <button
                type="button"
                onClick={() => onNavigate(totalAthletes < 2 ? 'athletes' : 'brackets')}
                className="mt-3 px-4 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#F1EDE4] dark:bg-[#0A0A0A] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap"
              >
                {totalAthletes < 2 ? 'Register Athletes' : 'Go to Brackets'}
              </button>
            </div>
          )}
        </section>
      </div>

      {/* 4-STEP TOURNAMENT WORKFLOW */}
      <section className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
        <div className="pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <h2 className="text-[18px] font-bold text-[#27251F] dark:text-[#F5F2EB]">Tournament Workflow</h2>
          <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
            Run divisions from intake through live tatami scoring and podium certificates.
          </p>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-5">
          <button
            type="button"
            onClick={() => onNavigate('divisions')}
            className="text-left group p-3 -m-2 rounded-[12px] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] transition-colors"
          >
            <div className="text-xs font-mono-tabular font-bold text-[#2861CE] dark:text-[#6CA2FF]">01. Divisions</div>
            <div className="text-[14px] font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1 group-hover:text-[#B9954D] transition-colors">
              Configure Categories
            </div>
            <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-1.5 leading-relaxed">
              Customize WKF age and weight categories for Kata and Kumite.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('athletes')}
            className="text-left group p-3 -m-2 rounded-[12px] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] transition-colors"
          >
            <div className="text-xs font-mono-tabular font-bold text-[#4776AD] dark:text-[#75ACE8]">02. Athletes</div>
            <div className="text-[14px] font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1 group-hover:text-[#B9954D] transition-colors">
              Intake &amp; Check-In
            </div>
            <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-1.5 leading-relaxed">
              Register rosters via Excel/CSV, issue QR passes, and check in athletes.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('brackets')}
            className="text-left group p-3 -m-2 rounded-[12px] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] transition-colors"
          >
            <div className="text-xs font-mono-tabular font-bold text-[#32835C] dark:text-[#4BC489]">03. Brackets</div>
            <div className="text-[14px] font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1 group-hover:text-[#B9954D] transition-colors">
              Generate Match Trees
            </div>
            <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-1.5 leading-relaxed">
              Build Kata Top-4 pools and Kumite brackets with Round 1 dojo separation.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('scoreboard')}
            className="text-left group p-3 -m-2 rounded-[12px] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] transition-colors"
          >
            <div className="text-xs font-mono-tabular font-bold text-[#B9954D] dark:text-[#D9B76E]">04. Ringside</div>
            <div className="text-[14px] font-bold text-[#27251F] dark:text-[#F5F2EB] mt-1 group-hover:text-[#B9954D] transition-colors">
              Scoreboard &amp; Certificates
            </div>
            <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-1.5 leading-relaxed">
              Run live scoring, project Arena TV, and export printable winner certificates.
            </p>
          </button>
        </div>
      </section>
    </div>
  );
}
