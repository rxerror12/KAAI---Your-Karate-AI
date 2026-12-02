import { useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Crown,
  Download,
  Flame,
  Medal,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Volume2,
} from 'lucide-react';
import type { TournamentState } from '../types';
import {
  computeTournamentHighlights,
  type CompletedDivisionHighlight,
} from '../utils/athleteStats';
import { announcePlayerName, speakIndianCallout } from '../utils/audio';
import {
  downloadCertificatesPdf,
  loadCertificateSettings,
  saveCertificateSettings,
  type CertificateRecipient,
  type CertificateSettings,
} from '../utils/pdfPassesAndCerts';
import { CertificateStudioPanel } from './CertificateStudioPanel';

interface HighlightsViewProps {
  state: TournamentState;
  onOpenAthleteProfile?: (athleteId: string) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function HighlightsView({
  state,
  onOpenAthleteProfile,
  onNotify,
}: HighlightsViewProps) {
  const highlights = useMemo(() => computeTournamentHighlights(state), [state]);
  const [certSettings, setCertSettings] = useState<CertificateSettings>(() =>
    loadCertificateSettings(),
  );
  const [showCertEditor, setShowCertEditor] = useState(false);

  function handleCertSettingsChange(next: CertificateSettings) {
    setCertSettings(next);
    saveCertificateSettings(next);
  }

  function buildRecipientsForDivision(div: CompletedDivisionHighlight): CertificateRecipient[] {
    const list: CertificateRecipient[] = [];
    if (div.gold) {
      list.push({
        athleteName: div.gold.name,
        dojo: div.gold.dojo,
        divisionName: div.divisionName,
        discipline: div.discipline,
        placeKey: 'gold',
        placeLabel: '1st Place (Gold Medal)',
        tatami: div.tatami,
      });
    }
    if (div.silver) {
      list.push({
        athleteName: div.silver.name,
        dojo: div.silver.dojo,
        divisionName: div.divisionName,
        discipline: div.discipline,
        placeKey: 'silver',
        placeLabel: '2nd Place (Silver Medal)',
        tatami: div.tatami,
      });
    }
    if (div.bronze1) {
      list.push({
        athleteName: div.bronze1.name,
        dojo: div.bronze1.dojo,
        divisionName: div.divisionName,
        discipline: div.discipline,
        placeKey: 'bronze',
        placeLabel: '3rd Place (Bronze Medal)',
        tatami: div.tatami,
      });
    }
    if (div.bronze2) {
      list.push({
        athleteName: div.bronze2.name,
        dojo: div.bronze2.dojo,
        divisionName: div.divisionName,
        discipline: div.discipline,
        placeKey: 'bronze',
        placeLabel: '3rd Place (Bronze Medal)',
        tatami: div.tatami,
      });
    }
    if (div.fourth) {
      list.push({
        athleteName: div.fourth.name,
        dojo: div.fourth.dojo,
        divisionName: div.divisionName,
        discipline: div.discipline,
        placeKey: 'fourth',
        placeLabel: '4th Place (Merit)',
        tatami: div.tatami,
      });
    }
    return list;
  }

  function handleDownloadAllTournamentCertificates() {
    const allRecipients = highlights.completedDivisions.flatMap(buildRecipientsForDivision);
    if (allRecipients.length === 0) {
      onNotify('Complete at least one division podium before exporting certificates.', 'info');
      return;
    }
    downloadCertificatesPdf(allRecipients, certSettings, 'all-podium-winners');
    onNotify(`Downloaded ${allRecipients.length} official certificates (PDF).`, 'success');
  }

  const bestKata = highlights.topKataPerformances[0] ?? null;

  return (
    <div className="space-y-8">
      {/* HEADER */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
            Tournament Highlights &amp; Certificates
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Live championship records, top Kata &amp; Kumite performances, leading Dojos, and printable A4 PDF winner certificates.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowCertEditor((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
            {showCertEditor ? 'Hide Certificate Studio' : 'Certificate Studio & Template'}
          </button>

          <button
            type="button"
            onClick={handleDownloadAllTournamentCertificates}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Download All Certificates (PDF)
          </button>
        </div>
      </div>

      {/* CERTIFICATE STUDIO (PRO DESIGNER OR ATTACHED TEMPLATE + BLANK SIGNATURES) */}
      {showCertEditor && (
        <CertificateStudioPanel
          settings={certSettings}
          onChange={handleCertSettingsChange}
          onNotify={onNotify}
        />
      )}

      {/* KPI STRIP */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#111827] border border-slate-800 p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            Check-In Attendance
          </div>
          <div className="text-2xl font-extrabold font-mono-tabular text-white mt-1.5">
            {highlights.summary.checkedInCount} / {highlights.summary.totalAthletes}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {highlights.summary.totalDojos} participating Dojos
          </div>
        </div>

        <div className="rounded-xl bg-[#111827] border border-slate-800 p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-red-400" />
            Bout Completion
          </div>
          <div className="text-2xl font-extrabold font-mono-tabular text-white mt-1.5">
            {highlights.summary.completedBouts} / {highlights.summary.totalBouts}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Across {highlights.summary.totalDivisions} brackets
          </div>
        </div>

        <div className="rounded-xl bg-[#111827] border border-slate-800 p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Medal className="w-3.5 h-3.5 text-amber-400" />
            Medals Awarded
          </div>
          <div className="text-2xl font-extrabold font-mono-tabular text-amber-300 mt-1.5">
            {highlights.summary.totalMedalsAwarded}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            {highlights.completedDivisions.length} active podiums
          </div>
        </div>

        <div className="rounded-xl bg-[#111827] border border-slate-800 p-4">
          <div className="text-xs text-slate-400 flex items-center gap-1.5">
            <Crown className="w-3.5 h-3.5 text-amber-400" />
            Leading Dojo
          </div>
          <div className="text-lg font-extrabold text-white truncate mt-1.5">
            {highlights.topDojo ? highlights.topDojo.dojo : 'Pending'}
          </div>
          <div className="text-[11px] text-amber-300 font-mono-tabular mt-0.5">
            {highlights.topDojo
              ? `${highlights.topDojo.gold}G · ${highlights.topDojo.silver}S · ${highlights.topDojo.bronze}B`
              : 'No medals finalized yet'}
          </div>
        </div>
      </div>

      {/* SPOTLIGHT AWARDS ROW */}
      <div className="grid md:grid-cols-3 gap-5">
        <div className="rounded-2xl bg-gradient-to-br from-[#1C1630] to-[#111827] border border-violet-700/50 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4" />
              Highest Kata Score
            </span>
            {bestKata && (
              <button
                type="button"
                onClick={() =>
                  speakIndianCallout(
                    `Tournament highest Kata score goes to ${bestKata.name} from ${bestKata.dojo} with ${bestKata.score.toFixed(1)} points.`,
                    { playChime: true },
                  )
                }
                title="Announce Kata Leader"
                className="p-1.5 rounded-lg bg-violet-950/70 hover:bg-violet-900 text-violet-200"
              >
                <Volume2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {bestKata ? (
            <div className="mt-3">
              <div className="text-3xl font-extrabold font-mono-tabular text-amber-300">
                {bestKata.score.toFixed(1)} pts
              </div>
              <div className="text-base font-extrabold text-white mt-1 truncate">
                {bestKata.name}
              </div>
              <div className="text-xs text-slate-400 truncate">
                {bestKata.dojo} · {bestKata.divisionName}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400 mt-4">
              Record Kata scores to reveal the highest Kata performance.
            </p>
          )}
        </div>

        <div className="rounded-2xl bg-gradient-to-br from-[#2B1218] to-[#111827] border border-red-800/50 p-5">
          <div className="text-xs font-extrabold uppercase tracking-wider text-red-300 flex items-center gap-1.5">
            <Flame className="w-4 h-4" />
            Highest Scoring Kumite Bout
          </div>
          {highlights.highestScoringKumiteBout ? (
            <div className="mt-3">
              <div className="text-3xl font-extrabold font-mono-tabular text-white">
                {highlights.highestScoringKumiteBout.winnerScore} -{' '}
                {highlights.highestScoringKumiteBout.loserScore}{' '}
                <span className="text-xs font-normal text-red-300">
                  ({highlights.highestScoringKumiteBout.combinedScore} total pts)
                </span>
              </div>
              <div className="text-sm font-extrabold text-white mt-1 truncate">
                {highlights.highestScoringKumiteBout.winnerName} def.{' '}
                {highlights.highestScoringKumiteBout.loserName}
              </div>
              <div className="text-xs text-slate-400 truncate">
                Bout #{highlights.highestScoringKumiteBout.boutNumber} ·{' '}
                {highlights.highestScoringKumiteBout.divisionName}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400 mt-4">
              Complete Kumite bouts to highlight the highest-scoring match.
            </p>
          )}
        </div>

        <div className="rounded-2xl bg-gradient-to-br from-[#241B0E] to-[#111827] border border-amber-700/50 p-5">
          <div className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
            <Trophy className="w-4 h-4" />
            Dominant Kumite Victory
          </div>
          {highlights.biggestMarginKumiteBout ? (
            <div className="mt-3">
              <div className="text-3xl font-extrabold font-mono-tabular text-amber-300">
                +{highlights.biggestMarginKumiteBout.margin} pts
              </div>
              <div className="text-sm font-extrabold text-white mt-1 truncate">
                {highlights.biggestMarginKumiteBout.winnerName} (
                {highlights.biggestMarginKumiteBout.winnerScore}-
                {highlights.biggestMarginKumiteBout.loserScore})
              </div>
              <div className="text-xs text-slate-400 truncate">
                {highlights.biggestMarginKumiteBout.winReason} ·{' '}
                {highlights.biggestMarginKumiteBout.divisionName}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400 mt-4">
              Complete Kumite bouts to track biggest margin wins.
            </p>
          )}
        </div>
      </div>

      {/* TOP 5 KATA & STAR ATHLETES */}
      <div className="grid lg:grid-cols-2 gap-6">
        <section className="rounded-xl bg-[#111827] border border-slate-800 p-5">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-violet-300 pb-3 border-b border-slate-800">
            Top 5 Kata Performances (Overall)
          </h2>
          {highlights.topKataPerformances.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              No Kata scores entered yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-800/70 mt-2">
              {highlights.topKataPerformances.map((entry, idx) => (
                <div
                  key={`${entry.athleteId}-${entry.divisionName}`}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className={`w-6 h-6 rounded-md flex items-center justify-center text-xs font-extrabold font-mono-tabular shrink-0 ${
                        idx === 0
                          ? 'bg-amber-400 text-slate-950'
                          : 'bg-slate-800 text-slate-200'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenAthleteProfile?.(entry.athleteId)}
                        className="text-xs font-extrabold text-white hover:text-amber-300 truncate block text-left"
                      >
                        {entry.name}
                      </button>
                      <div className="text-[11px] text-slate-400 truncate">
                        {entry.dojo} · {entry.divisionName}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base font-extrabold font-mono-tabular text-amber-300">
                      {entry.score.toFixed(1)}
                    </div>
                    <div className="text-[10px] text-slate-500">{entry.source}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl bg-[#111827] border border-slate-800 p-5">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-amber-300 pb-3 border-b border-slate-800">
            Podium Leaders &amp; Multi-Medalists
          </h2>
          {highlights.multiMedalists.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              Finish divisions to highlight medal leaders.
            </p>
          ) : (
            <div className="divide-y divide-slate-800/70 mt-2">
              {highlights.multiMedalists.slice(0, 6).map((row) => (
                <div
                  key={row.athleteId}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenAthleteProfile?.(row.athleteId)}
                      className="text-xs font-extrabold text-white hover:text-amber-300 truncate block text-left"
                    >
                      {row.name}
                    </button>
                    <div className="text-[11px] text-slate-400 truncate">
                      {row.dojo} · {row.divisions.join(', ')}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 text-xs font-mono-tabular font-bold shrink-0">
                    {row.gold > 0 && (
                      <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950">
                        {row.gold}G
                      </span>
                    )}
                    {row.silver > 0 && (
                      <span className="px-2 py-0.5 rounded bg-slate-300 text-slate-950">
                        {row.silver}S
                      </span>
                    )}
                    {row.bronze > 0 && (
                      <span className="px-2 py-0.5 rounded bg-orange-400 text-slate-950">
                        {row.bronze}B
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => announcePlayerName(row.name, row.dojo)}
                      title={`Call out ${row.name}`}
                      className="p-1 text-slate-400 hover:text-amber-300"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* COMPLETED PODIUMS & PRINTABLE CERTIFICATES */}
      <section className="rounded-xl bg-[#111827] border border-slate-800 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Award className="w-5 h-5 text-amber-400" />
              Division Podium Wall &amp; Certificate Printing
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Download an individual winner&apos;s certificate or print a single PDF packet for the entire division podium.
            </p>
          </div>
        </div>

        {highlights.completedDivisions.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-400">
            Score Kata Pools or finish Bracket finals to unlock printable certificates.
          </div>
        ) : (
          <div className="space-y-4">
            {highlights.completedDivisions.map((div) => {
              const recipients = buildRecipientsForDivision(div);
              return (
                <div
                  key={div.bracketId}
                  className="rounded-xl bg-slate-950/75 border border-slate-800 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span
                        className={`text-[10px] font-extrabold uppercase mr-2 ${
                          div.discipline === 'kata' ? 'text-amber-400' : 'text-red-400'
                        }`}
                      >
                        {div.discipline}
                        {div.tatami ? ` · ${div.tatami}` : ''}
                      </span>
                      <span className="text-sm font-extrabold text-white">
                        {div.divisionName}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        downloadCertificatesPdf(recipients, certSettings, div.divisionName);
                        onNotify(
                          `Exported ${recipients.length} certificates for ${div.divisionName}.`,
                          'success',
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Division Certificates ({recipients.length})
                    </button>
                  </div>

                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {recipients.map((rec, idx) => (
                      <div
                        key={`${rec.athleteName}-${idx}`}
                        className="rounded-lg bg-slate-900 border border-slate-800 p-3 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-[10px] font-extrabold uppercase text-amber-300">
                            {rec.placeLabel}
                          </div>
                          <div className="text-xs font-bold text-white truncate mt-0.5">
                            {rec.athleteName}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">
                            {rec.dojo}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            downloadCertificatesPdf(
                              [rec],
                              certSettings,
                              `${rec.athleteName}-${div.divisionName}`,
                            )
                          }
                          title={`Download Certificate for ${rec.athleteName}`}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-amber-400 hover:text-slate-950 text-slate-200 transition-colors shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
