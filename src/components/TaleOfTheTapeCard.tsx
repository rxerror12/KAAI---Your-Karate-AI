import { Award, Swords, X } from 'lucide-react';
import type { TaleOfTheTapeDoc } from '../utils/taleOfTheTape';

interface TaleOfTheTapeCardProps {
  data: TaleOfTheTapeDoc;
  variant?: 'modal' | 'overlay';
  onClose?: () => void;
}

function CompareRow({
  label,
  akaValue,
  aoValue,
  akaDisplay,
  aoDisplay,
  higherIsBetter = true,
}: {
  label: string;
  akaValue: number;
  aoValue: number;
  akaDisplay: string;
  aoDisplay: string;
  higherIsBetter?: boolean;
}) {
  const sum = Math.max(1, akaValue + aoValue);
  const akaPct = akaValue === aoValue ? 50 : Math.max(14, Math.min(86, Math.round((akaValue / sum) * 100)));
  const aoPct = 100 - akaPct;
  const akaLeads =
    akaValue !== aoValue && (higherIsBetter ? akaValue > aoValue : akaValue < aoValue);
  const aoLeads =
    akaValue !== aoValue && (higherIsBetter ? aoValue > akaValue : aoValue < akaValue);

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <span
          className={`font-mono-tabular text-sm sm:text-base font-black ${
            akaLeads ? 'text-[#FCA5A5]' : 'text-[#E5E7EB]'
          }`}
        >
          {akaDisplay}
        </span>
        <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#D4AF37] whitespace-nowrap">
          {label}
        </span>
        <span
          className={`font-mono-tabular text-sm sm:text-base font-black text-right ${
            aoLeads ? 'text-[#93C5FD]' : 'text-[#E5E7EB]'
          }`}
        >
          {aoDisplay}
        </span>
      </div>
      <div className="h-1.5 rounded-full overflow-hidden flex bg-white/10 gap-0.5">
        <div
          className={`h-full transition-all duration-500 ${
            akaLeads ? 'bg-[#EF4444]' : 'bg-[#B91C1C]/45'
          }`}
          style={{ width: `${akaPct}%` }}
        />
        <div
          className={`h-full transition-all duration-500 ${
            aoLeads ? 'bg-[#3B82F6]' : 'bg-[#1D4ED8]/45'
          }`}
          style={{ width: `${aoPct}%` }}
        />
      </div>
    </div>
  );
}

export function TaleOfTheTapeCard({
  data,
  variant = 'modal',
  onClose,
}: TaleOfTheTapeCardProps) {
  const akaSenshuRate =
    data.aka.senshuCount > 0 ? Math.round((data.aka.senshuWins / data.aka.senshuCount) * 100) : 0;
  const aoSenshuRate =
    data.ao.senshuCount > 0 ? Math.round((data.ao.senshuWins / data.ao.senshuCount) * 100) : 0;

  const isOverlay = variant === 'overlay';

  return (
    <div
      className={`w-full max-w-[820px] rounded-[22px] border border-[#D4AF37]/55 bg-[#090A0E]/95 text-[#F5F2EB] shadow-[0_24px_80px_rgba(0,0,0,0.85)] overflow-hidden backdrop-blur-md ${
        isOverlay ? '' : 'relative'
      }`}
    >
      {/* Top Broadcast Ribbon */}
      <div className="px-5 py-2.5 bg-gradient-to-r from-[#8F1D19]/75 via-[#14161B] to-[#154273]/75 border-b border-[#D4AF37]/35 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Swords className="w-4 h-4 text-[#D4AF37] shrink-0" />
          <span className="text-[10px] font-black uppercase tracking-[0.22em] text-[#F5DE8C] whitespace-nowrap">
            Tale of the Tape
          </span>
          <span className="text-[11px] text-white/70 truncate">
            · Tatami {data.matNumber} · {data.divisionName}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="px-2 py-0.5 rounded-full bg-black/50 border border-[#D4AF37]/40 text-[10px] font-bold uppercase tracking-wider text-[#F5DE8C]">
            {data.roundLabel}
          </span>
          {onClose && !isOverlay && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Tale of the Tape"
              className="p-1 rounded-lg text-white/70 hover:text-white hover:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Fighters Hero Header */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center px-5 sm:px-7 py-5 gap-4 bg-[radial-gradient(circle_at_top,rgba(212,175,55,0.12),transparent_65%)] border-b border-white/10">
        <div className="min-w-0">
          <span className="inline-block text-[10px] font-black uppercase tracking-[0.2em] text-[#FCA5A5] mb-1">
            AKA · Red Corner
          </span>
          <h2 className="font-display text-xl sm:text-3xl font-black tracking-tight text-white truncate">
            {data.aka.name}
          </h2>
          <p className="text-xs font-medium text-[#D4AF37] truncate mt-0.5">{data.aka.dojo}</p>
        </div>

        <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-[#14161B] border border-[#D4AF37]/60 flex items-center justify-center shadow-[0_0_24px_rgba(212,175,55,0.25)] shrink-0">
          <span className="font-display text-sm sm:text-base font-black text-[#F5DE8C]">VS</span>
        </div>

        <div className="min-w-0 text-right">
          <span className="inline-block text-[10px] font-black uppercase tracking-[0.2em] text-[#93C5FD] mb-1">
            AO · Blue Corner
          </span>
          <h2 className="font-display text-xl sm:text-3xl font-black tracking-tight text-white truncate">
            {data.ao.name}
          </h2>
          <p className="text-xs font-medium text-[#D4AF37] truncate mt-0.5">{data.ao.dojo}</p>
        </div>
      </div>

      {/* Comparative Stat Bars */}
      <div className="px-5 sm:px-7 py-5 space-y-3.5">
        <CompareRow
          label="Tournament Record"
          akaValue={data.aka.wins}
          aoValue={data.ao.wins}
          akaDisplay={`${data.aka.wins}W - ${data.aka.losses}L`}
          aoDisplay={`${data.ao.wins}W - ${data.ao.losses}L`}
        />
        <CompareRow
          label="Points Scored"
          akaValue={data.aka.pointsScored}
          aoValue={data.ao.pointsScored}
          akaDisplay={String(data.aka.pointsScored)}
          aoDisplay={String(data.ao.pointsScored)}
        />
        <CompareRow
          label="Points Conceded"
          akaValue={data.aka.pointsConceded}
          aoValue={data.ao.pointsConceded}
          akaDisplay={String(data.aka.pointsConceded)}
          aoDisplay={String(data.ao.pointsConceded)}
          higherIsBetter={false}
        />
        <CompareRow
          label="Ippons Landed"
          akaValue={data.aka.ippons}
          aoValue={data.ao.ippons}
          akaDisplay={String(data.aka.ippons)}
          aoDisplay={String(data.ao.ippons)}
        />
        <CompareRow
          label="Senshu Conversion"
          akaValue={akaSenshuRate}
          aoValue={aoSenshuRate}
          akaDisplay={data.aka.senshuCount > 0 ? `${akaSenshuRate}%` : '—'}
          aoDisplay={data.ao.senshuCount > 0 ? `${aoSenshuRate}%` : '—'}
        />
        <CompareRow
          label="Fastest Win"
          akaValue={data.aka.fastestWinSec ?? 999}
          aoValue={data.ao.fastestWinSec ?? 999}
          akaDisplay={data.aka.fastestWinSec !== null ? `${data.aka.fastestWinSec}s` : '—'}
          aoDisplay={data.ao.fastestWinSec !== null ? `${data.ao.fastestWinSec}s` : '—'}
          higherIsBetter={false}
        />
      </div>

      {/* Footer: Dojo Medal Tally */}
      <div className="px-5 sm:px-7 py-3 bg-black/45 border-t border-white/10 flex items-center justify-between gap-4 text-[11px]">
        <div className="flex items-center gap-2 font-mono-tabular">
          <Award className="w-3.5 h-3.5 text-[#D4AF37]" />
          <span className="text-[#FDE047] font-bold">{data.aka.dojoMedals.gold}G</span>
          <span className="text-[#E5E7EB] font-bold">{data.aka.dojoMedals.silver}S</span>
          <span className="text-[#FDBA74] font-bold">{data.aka.dojoMedals.bronze}B</span>
        </div>
        <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#9CA3AF]">
          Dojo Medal Tally
        </span>
        <div className="flex items-center gap-2 font-mono-tabular">
          <span className="text-[#FDE047] font-bold">{data.ao.dojoMedals.gold}G</span>
          <span className="text-[#E5E7EB] font-bold">{data.ao.dojoMedals.silver}S</span>
          <span className="text-[#FDBA74] font-bold">{data.ao.dojoMedals.bronze}B</span>
          <Award className="w-3.5 h-3.5 text-[#D4AF37]" />
        </div>
      </div>
    </div>
  );
}
