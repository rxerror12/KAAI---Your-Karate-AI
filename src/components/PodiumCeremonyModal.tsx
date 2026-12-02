import { useEffect, useState } from 'react';
import {
  Award,
  Download,
  Medal,
  Printer,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type { BoutCompetitor, TournamentState } from '../types';

interface PodiumCeremonyModalProps {
  open: boolean;
  state: TournamentState;
  onClose: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function PodiumCeremonyModal({
  open,
  state,
  onClose,
  onNotify,
}: PodiumCeremonyModalProps) {
  const [selectedId, setSelectedId] = useState<string>('');

  // Assemble division list prioritizing generated brackets
  const divisionOptions =
    state.brackets.length > 0
      ? state.brackets.map((b) => ({
          id: b.id,
          name: b.divisionName,
          discipline: b.discipline,
          bracket: b,
        }))
      : [
          ...state.kataDivisions.map((d) => ({
            id: d.id,
            name: `${d.name} (Kata)`,
            discipline: d.discipline,
            bracket: undefined,
          })),
          ...state.kumiteDivisions.map((d) => ({
            id: d.id,
            name: `${d.name} (Kumite)`,
            discipline: d.discipline,
            bracket: undefined,
          })),
        ];

  useEffect(() => {
    if (!open) return;
    if (divisionOptions.length > 0 && !selectedId) {
      setSelectedId(divisionOptions[0].id);
    }
  }, [open, divisionOptions, selectedId]);

  if (!open) return null;

  const currentOption = divisionOptions.find((d) => d.id === selectedId) || divisionOptions[0];
  const currentBracket =
    currentOption?.bracket ||
    state.brackets.find((b) => b.id === selectedId || b.divisionName === currentOption?.name);

  // Compute 1st, 2nd, and Dual 3rd medalists
  let gold: BoutCompetitor | null = currentBracket?.podiumOverrides?.gold || null;
  let silver: BoutCompetitor | null = currentBracket?.podiumOverrides?.silver || null;
  let bronze1: BoutCompetitor | null = currentBracket?.podiumOverrides?.bronze1 || null;
  let bronze2: BoutCompetitor | null = currentBracket?.podiumOverrides?.bronze2 || null;

  if (currentBracket && currentBracket.rounds && currentBracket.rounds.length > 0) {
    const lastRound = currentBracket.rounds[currentBracket.rounds.length - 1];
    const finalBout = lastRound?.find((b) => !b.isThirdPlace) || lastRound?.[0];
    const thirdPlaceBout = lastRound?.find((b) => b.isThirdPlace);

    if (finalBout?.status === 'completed' && finalBout.winner) {
      if (!gold) gold = finalBout.winner;
      if (!silver) {
        silver = finalBout.winner.id === finalBout.aka?.id ? finalBout.ao : finalBout.aka;
      }
    } else if (currentBracket.champion) {
      if (!gold) gold = currentBracket.champion;
    }

    if (thirdPlaceBout?.status === 'completed' && thirdPlaceBout.winner) {
      if (!bronze1) bronze1 = thirdPlaceBout.winner;
      if (!bronze2) {
        bronze2 = thirdPlaceBout.winner.id === thirdPlaceBout.aka?.id ? thirdPlaceBout.ao : thirdPlaceBout.aka;
      }
    } else if (currentBracket.rounds.length >= 2) {
      const semiRound = currentBracket.rounds[currentBracket.rounds.length - 2];
      const semiLosers = (semiRound || [])
        .filter((b) => b.status === 'completed' && b.winner)
        .map((b) => (b.winner?.id === b.aka?.id ? b.ao : b.aka))
        .filter((c): c is BoutCompetitor => Boolean(c && !c.isBye));

      if (!bronze1 && semiLosers[0]) bronze1 = semiLosers[0];
      if (!bronze2 && semiLosers[1]) bronze2 = semiLosers[1];
    }
  }

  function handlePrintPodium() {
    window.print();
    onNotify('Grand podium ceremony report sent to printer.', 'success');
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 overflow-y-auto"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="podium-ceremony-title"
        className="w-full max-w-5xl rounded-2xl bg-card-surface border border-graphite p-6 md:p-8 shadow-2xl relative my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* MODAL HEADER */}
        <div className="flex items-start justify-between gap-4 pb-5 border-b border-graphite">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-amber-500/20 to-amber-600/10 border border-amber-500/40 flex items-center justify-center shrink-0 shadow-lg">
              <Trophy className="w-6 h-6 text-amber-400" aria-hidden="true" />
            </div>
            <div>
              <div className="text-[10px] font-extrabold uppercase tracking-widest text-[#C6F36A]">
                Grand Podium Director · Ceremony Mode
              </div>
              <h2
                id="podium-ceremony-title"
                className="text-xl md:text-2xl font-extrabold text-primary-white font-display mt-0.5"
              >
                Championship Medal Ceremony
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handlePrintPodium}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs btn-primary-lime rounded-xl"
            >
              <Printer className="w-3.5 h-3.5 text-[#0B0D12]" />
              Print Podium Sheet
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-2 text-secondary-silver hover:text-primary-white rounded-lg bg-elevated-surface border border-graphite transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="mt-6 space-y-6 text-xs">
          {/* DIVISION SELECTOR BAR */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-elevated-surface/80 p-4 rounded-xl border border-graphite">
            <div className="flex items-center gap-3 flex-wrap">
              <label className="text-[11px] font-extrabold uppercase tracking-wider text-secondary-silver">
                Division:
              </label>
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                className="px-4 py-2 bg-graphite-main border border-graphite rounded-xl text-primary-white font-bold focus:outline-none focus:border-[#C6F36A]"
              >
                {divisionOptions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 text-amber-400 font-bold bg-amber-500/10 px-3.5 py-1.5 rounded-xl border border-amber-500/30 text-xs">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>Official WKF Dual-Bronze Presentation Protocol</span>
            </div>
          </div>

          {/* CINEMATIC 3D-STYLE PODIUM STAGE */}
          <div className="rounded-2xl bg-gradient-to-b from-[#111318] via-[#191D25] to-[#0B0D12] border border-graphite p-6 md:p-10 text-center relative overflow-hidden shadow-2xl">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-amber-500/10 via-transparent to-transparent pointer-events-none" />

            <div className="text-xs font-extrabold uppercase tracking-widest text-[#C6F36A] mb-1">
              Official Championship Podium
            </div>
            <div className="text-sm font-bold text-secondary-silver">
              {currentOption?.name || 'Tournament Division'}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-end mt-8 max-w-4xl mx-auto">
              {/* 2ND PLACE (SILVER) */}
              <div className="order-2 md:order-1 bg-elevated-surface/90 border border-slate-600/70 rounded-2xl p-5 shadow-xl relative transform md:-translate-y-4 hover:border-slate-400 transition-all">
                <div className="w-12 h-12 rounded-2xl bg-slate-400/20 border border-slate-300/40 text-slate-200 font-extrabold text-base flex items-center justify-center mx-auto mb-3 shadow-md">
                  2
                </div>
                <div className="text-[10px] font-extrabold uppercase tracking-widest text-slate-400 mb-1">
                  Silver Medalist
                </div>
                <div className="text-base md:text-lg font-extrabold text-primary-white truncate">
                  {silver ? silver.name : 'Awaiting Finalist'}
                </div>
                <div className="text-xs text-secondary-silver truncate mt-1">
                  {silver ? silver.dojo : '—'}
                </div>
                <div className="mt-4 pt-3 border-t border-graphite flex items-center justify-center gap-1.5 text-xs font-bold text-slate-300">
                  <Medal className="w-4 h-4 text-slate-300" />
                  <span>2nd Place · Silver</span>
                </div>
              </div>

              {/* 1ST PLACE (GOLD / CHAMPION) */}
              <div className="order-1 md:order-2 bg-gradient-to-b from-amber-950/40 via-card-surface to-card-surface border-2 border-amber-500/70 rounded-2xl p-6 shadow-2xl relative transform md:-translate-y-8">
                <div className="absolute -top-3.5 left-1/2 transform -translate-x-1/2 bg-gradient-to-r from-amber-500 to-amber-400 text-slate-950 text-[10px] font-extrabold uppercase tracking-wider px-3.5 py-1 rounded-full shadow-lg">
                  World Tour Champion
                </div>
                <div className="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-500/60 text-amber-300 font-black text-xl flex items-center justify-center mx-auto mb-3 shadow-lg">
                  1
                </div>
                <div className="text-[10px] font-extrabold uppercase tracking-widest text-amber-400 mb-1">
                  Gold Medalist · Champion
                </div>
                <div className="text-lg md:text-2xl font-black text-primary-white truncate">
                  {gold ? gold.name : 'Awaiting Champion'}
                </div>
                <div className="text-xs font-bold text-amber-200/90 truncate mt-1">
                  {gold ? gold.dojo : '—'}
                </div>
                <div className="mt-5 pt-3 border-t border-amber-500/30 flex items-center justify-center gap-1.5 text-xs font-black text-amber-300">
                  <Trophy className="w-4 h-4 text-amber-400" />
                  <span>1st Place · Gold Medal</span>
                </div>
              </div>

              {/* 3RD PLACE (DUAL BRONZE) */}
              <div className="order-3 md:order-3 bg-elevated-surface/90 border border-amber-900/60 rounded-2xl p-5 shadow-xl relative transform md:-translate-y-2 hover:border-amber-700/70 transition-all">
                <div className="w-12 h-12 rounded-2xl bg-amber-800/30 border border-amber-700/50 text-amber-500 font-extrabold text-base flex items-center justify-center mx-auto mb-3 shadow-md">
                  3
                </div>
                <div className="text-[10px] font-extrabold uppercase tracking-widest text-amber-500 mb-1">
                  Dual Bronze Medalists
                </div>

                <div className="space-y-2 mt-2">
                  <div className="bg-graphite-main/70 p-2 rounded-lg border border-graphite text-left">
                    <div className="text-xs font-bold text-primary-white truncate">
                      {bronze1 ? bronze1.name : 'Semifinalist A'}
                    </div>
                    <div className="text-[10px] text-secondary-silver truncate">
                      {bronze1 ? bronze1.dojo : '—'}
                    </div>
                  </div>

                  <div className="bg-graphite-main/70 p-2 rounded-lg border border-graphite text-left">
                    <div className="text-xs font-bold text-primary-white truncate">
                      {bronze2 ? bronze2.name : 'Semifinalist B'}
                    </div>
                    <div className="text-[10px] text-secondary-silver truncate">
                      {bronze2 ? bronze2.dojo : '—'}
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-graphite flex items-center justify-center gap-1.5 text-xs font-bold text-amber-500">
                  <Award className="w-4 h-4 text-amber-500" />
                  <span>3rd Place · Dual Bronze</span>
                </div>
              </div>
            </div>
          </div>

          {/* OFFICIAL WKF RESULTS SHEET SUMMARY */}
          <div className="bg-graphite-main rounded-2xl border border-graphite p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-graphite">
              <span className="text-xs font-extrabold uppercase tracking-wider text-secondary-silver">
                Official Medal Record &amp; Protocol Log
              </span>
              <span className="text-xs font-mono-tabular text-secondary-silver">
                KAAI PRO · WKF Rules Art. 12
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-graphite text-secondary-silver">
                    <th className="pb-2 font-bold uppercase tracking-wider">Placement</th>
                    <th className="pb-2 font-bold uppercase tracking-wider">Medal</th>
                    <th className="pb-2 font-bold uppercase tracking-wider">Competitor</th>
                    <th className="pb-2 font-bold uppercase tracking-wider">Dojo / Club</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-graphite">
                  <tr>
                    <td className="py-2.5 font-bold text-amber-400">1st Place</td>
                    <td className="py-2.5 font-extrabold text-amber-300">GOLD</td>
                    <td className="py-2.5 font-bold text-primary-white">{gold?.name || 'TBD'}</td>
                    <td className="py-2.5 text-secondary-silver">{gold?.dojo || '—'}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 font-bold text-slate-300">2nd Place</td>
                    <td className="py-2.5 font-extrabold text-slate-300">SILVER</td>
                    <td className="py-2.5 font-bold text-primary-white">{silver?.name || 'TBD'}</td>
                    <td className="py-2.5 text-secondary-silver">{silver?.dojo || '—'}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 font-bold text-amber-500">3rd Place (A)</td>
                    <td className="py-2.5 font-extrabold text-amber-500">BRONZE</td>
                    <td className="py-2.5 font-bold text-primary-white">{bronze1?.name || 'TBD'}</td>
                    <td className="py-2.5 text-secondary-silver">{bronze1?.dojo || '—'}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 font-bold text-amber-500">3rd Place (B)</td>
                    <td className="py-2.5 font-extrabold text-amber-500">BRONZE</td>
                    <td className="py-2.5 font-bold text-primary-white">{bronze2?.name || 'TBD'}</td>
                    <td className="py-2.5 text-secondary-silver">{bronze2?.dojo || '—'}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-graphite text-[11px] text-secondary-silver">
              <div>
                <span>Chief Referee Sign-off: </span>
                <span className="font-bold text-primary-white underline decoration-slate-600">
                  Certified WKF Tatami Commission
                </span>
              </div>
              <div className="font-mono-tabular">
                Date: {new Date().toLocaleDateString()}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
