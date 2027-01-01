import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  ChevronRight,
  FileDown,
  Filter,
  Flag,
  GitBranch,
  Layers,
  Printer,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import type { Bout, Bracket } from '../types';
import { downloadBoutSheetsPdf } from '../utils/pdfBoutSheets';

export interface PrintableBoutItem {
  bout: Bout;
  bracket: Bracket;
  roundLabel: string;
}

export interface BoutPrintOptions {
  items: PrintableBoutItem[];
  brackets: Bracket[];
  perPage: 1 | 2 | 4;
  tatamiLabel: string;
  kataJudgingSystem: 'scoring' | 'flags';
  flagJudgeCount: 3 | 5;
  includeFlowcharts: boolean;
  flowchartsOnly: boolean;
  selectedCategoryId: string;
}

interface BoutSheetsModalProps {
  open: boolean;
  brackets: Bracket[];
  activeFilter: 'all' | 'kata' | 'kumite' | 'teams';
  onClose: () => void;
  onTriggerPrint: (options: BoutPrintOptions) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function getRoundLabel(rIdx: number, totalRounds: number): string {
  const remaining = totalRounds - rIdx;
  if (remaining === 1) return 'Final';
  if (remaining === 2) return 'Semifinals';
  if (remaining === 3) return 'Quarterfinals';
  return `Round ${rIdx + 1}`;
}

/**
 * Category-wise tournament elimination flowchart card.
 * Displays all bouts in a visual connected bracket flow for this category.
 */
export function CategoryFlowchartCard({
  bracket,
  tatamiLabel = '',
  kataJudgingSystem = 'scoring',
  flagJudgeCount = 5,
}: {
  bracket: Bracket;
  tatamiLabel?: string;
  kataJudgingSystem?: 'scoring' | 'flags';
  flagJudgeCount?: 3 | 5;
}) {
  const isKata = bracket.discipline === 'kata';
  const isFlags = isKata && kataJudgingSystem === 'flags';
  const rounds = bracket.rounds;

  return (
    <article className="category-flowchart-card rounded-2xl border border-[#D8D0C2] dark:border-[#302D28] bg-[#FFFDF9] dark:bg-[#111111] text-[#27251F] dark:text-[#F5F2EB] p-5 shadow-[0_1px_3px_rgba(39,37,31,0.04)] print:border-slate-800 print:bg-white print:text-slate-900 print:shadow-none mb-6">
      {/* HEADER */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17] print:border-slate-800">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDF3FC] dark:bg-[#0E1A2E] border border-[#2861CE]/30 text-[#2861CE] dark:text-[#6CA2FF] text-[11px] font-extrabold uppercase tracking-wide print:border-slate-800 print:bg-slate-100 print:text-slate-800">
              <GitBranch className="w-3 h-3" />
              Tournament Flowchart
            </span>
            <span
              className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase ${
                isKata
                  ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/40 text-[#8A692B] dark:text-[#DFBE76] print:border-slate-800 print:bg-slate-100 print:text-slate-800'
                  : 'bg-[#EBF5F0] dark:bg-[#0E2118] border border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197] print:border-slate-800 print:bg-slate-100 print:text-slate-800'
              }`}
            >
              {isKata
                ? isFlags
                  ? `Kata · WKF Flags (${flagJudgeCount} Judges)`
                  : 'Kata · Points'
                : 'Kumite'}
            </span>
            {tatamiLabel.trim() && (
              <span className="text-xs text-[#716D65] dark:text-[#A8A298] print:text-slate-600 font-semibold">
                · {tatamiLabel.trim()}
              </span>
            )}
          </div>
          <h3 className="text-lg font-extrabold text-[#27251F] dark:text-[#F5F2EB] print:text-slate-950 mt-1">
            {bracket.divisionName}
          </h3>
        </div>

        {bracket.champion && (
          <div className="text-right">
            <div className="text-[11px] font-bold text-[#8A692B] dark:text-[#DFBE76] print:text-slate-800 flex items-center justify-end gap-1">
              <Trophy className="w-3.5 h-3.5 text-[#8A692B] dark:text-[#DFBE76] print:text-slate-800" />
              Champion
            </div>
            <div className="text-sm font-extrabold text-[#27251F] dark:text-[#F5F2EB] print:text-slate-950">
              {bracket.champion.name}
            </div>
            <div className="text-xs text-[#716D65] dark:text-[#A8A298] print:text-slate-600">
              {bracket.champion.dojo}
            </div>
          </div>
        )}
      </div>

      {/* ROUND COLUMNS FLOWCHART */}
      <div className="mt-4 grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-4 overflow-x-auto pb-2">
        {rounds.map((roundBouts, rIdx) => {
          const roundTitle = getRoundLabel(rIdx, rounds.length);
          const nonThirdBouts = roundBouts.filter((b) => !b.isThirdPlace);
          const thirdPlaceBout = roundBouts.find((b) => b.isThirdPlace);

          return (
            <div key={rIdx} className="space-y-3 min-w-[200px]">
              <div className="px-2.5 py-1 rounded-lg bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] text-center text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] uppercase tracking-wider print:bg-slate-100 print:border-slate-400 print:text-slate-800">
                {roundTitle}
              </div>

              <div className="space-y-2.5">
                {nonThirdBouts.map((b) => (
                  <FlowchartBoutNode
                    key={b.id}
                    bout={b}
                    isKata={isKata}
                    isFlags={isFlags}
                    flagJudgeCount={flagJudgeCount}
                  />
                ))}
              </div>

              {/* 3rd Place Match in the Final Round Column */}
              {thirdPlaceBout && (
                <div className="mt-4 pt-3 border-t border-dashed border-[#B9954D]/50 print:border-slate-400">
                  <div className="mb-1.5 px-2 py-0.5 rounded bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/40 text-center text-[10px] font-extrabold text-[#8A692B] dark:text-[#DFBE76] print:bg-slate-100 print:border-slate-400 print:text-slate-800 uppercase tracking-wider">
                    🥉 Bronze Match (3rd/4th)
                  </div>
                  <FlowchartBoutNode
                    bout={thirdPlaceBout}
                    isKata={isKata}
                    isFlags={isFlags}
                    flagJudgeCount={flagJudgeCount}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-4 pt-2.5 border-t border-[#EEE9E0] dark:border-[#1B1A17] print:border-slate-300 flex flex-wrap items-center justify-between text-[11px] text-[#716D65] dark:text-[#A8A298] print:text-slate-600">
        <span>
          {isFlags
            ? 'WKF Flag Rules: Majority vote (3/5 or 2/3) decides winner without ties.'
            : isKata
              ? 'WKF Kata Points: Highest & lowest dropped, trimmed total decides.'
              : 'WKF Kumite Rules: 8-point gap or highest score on time expiration.'}
        </span>
        <span className="font-mono-tabular">Category Sheet · Tatami Ringside Copy</span>
      </div>
    </article>
  );
}

function FlowchartBoutNode({
  bout,
  isKata,
  isFlags,
  flagJudgeCount,
}: {
  bout: Bout;
  isKata: boolean;
  isFlags: boolean;
  flagJudgeCount: 3 | 5;
}) {
  const isCompleted = bout.status === 'completed';
  const akaWon = Boolean(
    isCompleted &&
      bout.winner &&
      bout.aka &&
      (bout.winner.id ? bout.winner.id === bout.aka.id : bout.winner.name === bout.aka.name),
  );
  const aoWon = Boolean(
    isCompleted &&
      bout.winner &&
      bout.ao &&
      (bout.winner.id ? bout.winner.id === bout.ao.id : bout.winner.name === bout.ao.name),
  );
  const winnerSideLabel = akaWon ? 'AKA' : aoWon ? 'AO' : bout.winner?.name;

  return (
    <div
      className={`rounded-lg border p-2.5 text-xs transition-colors print:bg-white print:border-slate-400 ${
        isCompleted
          ? 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28]'
          : 'bg-[#F7F4ED] dark:bg-[#000000] border-[#E8E2D8] dark:border-[#22201D]'
      }`}
    >
      <div className="flex items-center justify-between text-[10px] text-[#716D65] dark:text-[#A8A298] print:text-slate-600 font-mono-tabular mb-1.5">
        <span className="font-bold text-[#27251F] dark:text-[#F5F2EB] print:text-slate-800">Bout #{bout.number}</span>
        {isCompleted && bout.winner ? (
          <span className="font-extrabold text-[#296D4C] dark:text-[#5AD197] print:text-emerald-700">
            Winner: {winnerSideLabel}
            {/kiken/i.test(bout.winReason || '') ? ' (KIKEN)' : ''}
          </span>
        ) : (
          <span className="text-[#A09A90] dark:text-[#787268]">Pending</span>
        )}
      </div>

      {/* AKA Row */}
      <div
        className={`flex items-center justify-between px-1.5 py-1 rounded mb-1 ${
          akaWon
            ? 'bg-[#FCEEEC] dark:bg-[#241010] border border-[#C83E35]/40 font-bold text-[#C83E35] dark:text-[#F26B61] print:bg-red-50 print:border-red-300 print:text-red-900'
            : 'text-[#27251F] dark:text-[#F5F2EB] print:text-slate-800'
        }`}
      >
        <div className="flex items-center gap-1.5 truncate">
          <span className="w-2 h-2 rounded-full bg-[#C83E35] shrink-0" />
          <span className="truncate">{bout.aka ? bout.aka.name : bout.isBye ? 'BYE' : 'TBD'}</span>
        </div>
        <div className="font-mono-tabular shrink-0 pl-1 font-bold">
          {isCompleted ? (
            isFlags ? (
              <span className="text-[#C83E35] dark:text-[#F26B61] print:text-red-700">
                {bout.kataScores?.aka.totalScore ?? (akaWon ? flagJudgeCount : 0)} Flags
              </span>
            ) : isKata ? (
              bout.kataScores?.aka.totalScore.toFixed(1) ?? '-'
            ) : (
              bout.akaScore ?? 0
            )
          ) : isFlags ? (
            '[ ] 🔴'
          ) : (
            '—'
          )}
        </div>
      </div>

      {/* AO Row */}
      <div
        className={`flex items-center justify-between px-1.5 py-1 rounded ${
          aoWon
            ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border border-[#2861CE]/40 font-bold text-[#2861CE] dark:text-[#6CA2FF] print:bg-blue-50 print:border-blue-300 print:text-blue-900'
            : 'text-[#27251F] dark:text-[#F5F2EB] print:text-slate-800'
        }`}
      >
        <div className="flex items-center gap-1.5 truncate">
          <span className="w-2 h-2 rounded-full bg-[#2861CE] shrink-0" />
          <span className="truncate">{bout.ao ? bout.ao.name : bout.isBye ? 'BYE' : 'TBD'}</span>
        </div>
        <div className="font-mono-tabular shrink-0 pl-1 font-bold">
          {isCompleted ? (
            isFlags ? (
              <span className="text-[#2861CE] dark:text-[#6CA2FF] print:text-blue-700">
                {bout.kataScores?.ao.totalScore ?? (aoWon ? flagJudgeCount : 0)} Flags
              </span>
            ) : isKata ? (
              bout.kataScores?.ao.totalScore.toFixed(1) ?? '-'
            ) : (
              bout.aoScore ?? 0
            )
          ) : isFlags ? (
            '[ ] 🔵'
          ) : (
            '—'
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Printable bout sheet card (A4 compatible, with 1, 2, or 4 sheets per page options).
 */
export function BoutSheetCard({
  item,
  tatamiLabel,
  compact = false,
  kataJudgingSystem = 'scoring',
  flagJudgeCount = 5,
}: {
  item: PrintableBoutItem;
  tatamiLabel: string;
  compact?: boolean;
  kataJudgingSystem?: 'scoring' | 'flags';
  flagJudgeCount?: 3 | 5;
}) {
  const { bout, bracket, roundLabel } = item;
  const isKata = bracket.discipline === 'kata';
  const isFlags = isKata && kataJudgingSystem === 'flags';
  const durationMin = Math.floor((bout.durationSeconds || 120) / 60);
  const durationSec = String((bout.durationSeconds || 120) % 60).padStart(2, '0');
  const majorityNeeded = Math.ceil(flagJudgeCount / 2);

  return (
    <article
      className={`bout-sheet-card rounded-lg border border-slate-300 bg-white text-slate-900 ${
        compact ? 'p-3 text-xs' : 'p-5'
      }`}
    >
      {/* HEADER */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b-2 border-slate-800">
        <div>
          <div className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">
            {isKata
              ? isFlags
                ? `Kata [WKF Flags ${flagJudgeCount}J]`
                : 'Kata [Points]'
              : 'Kumite'}{' '}
            · {roundLabel}
            {!isKata ? ` · ${durationMin}:${durationSec}` : ''}
            {tatamiLabel.trim() ? ` · ${tatamiLabel.trim()}` : ''}
          </div>
          <h3 className={`${compact ? 'text-sm' : 'text-base'} font-extrabold text-slate-950 mt-0.5`}>
            {bracket.divisionName}
          </h3>
        </div>
        <div className="text-right">
          <div className="text-[10px] text-slate-500">Bout Number</div>
          <div
            className={`${
              compact ? 'text-xl' : 'text-2xl'
            } font-extrabold font-mono-tabular text-slate-950 leading-none`}
          >
            #{bout.number}
          </div>
        </div>
      </div>

      {/* COMPETITORS */}
      <div className="grid grid-cols-2 gap-3 mt-2.5">
        {/* AKA (RED) */}
        <div className="rounded border-2 border-red-700 p-2.5">
          <div className="flex items-center justify-between text-[11px] font-extrabold text-red-800">
            <span>AKA (RED)</span>
            {!isKata && (
              <span title="Senshu" className="font-mono-tabular">
                {bout.akaSenshu ? '[X] S' : '[ ] S'}
              </span>
            )}
          </div>
          <div className={`${compact ? 'text-xs' : 'text-sm'} font-extrabold text-slate-950 mt-0.5 truncate`}>
            {bout.aka ? bout.aka.name : 'TBD'}
          </div>
          <div className="text-[10px] text-slate-600 truncate">
            {bout.aka?.dojo || 'Dojo: ___________________'}
          </div>

          {isKata ? (
            isFlags ? (
              /* WKF Flag Ballot */
              <div className="mt-2.5 pt-2 border-t border-red-200">
                <div className="text-[10px] font-bold text-red-900 mb-1">Judge Red Flags:</div>
                <div
                  className={`grid ${
                    flagJudgeCount === 5 ? 'grid-cols-5' : 'grid-cols-3'
                  } gap-1 text-center text-[10px] font-mono-tabular`}
                >
                  {Array.from({ length: flagJudgeCount }).map((_, i) => (
                    <div key={i} className="border border-red-400 rounded py-0.5 bg-red-50/50">
                      <div className="text-[9px] text-red-700 font-semibold">J{i + 1}</div>
                      <div className="font-bold text-red-900">
                        {bout.kataScores?.aka.judgeScores[i] === 1 ? '🔴' : '[  ]'}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-700">Flags Awarded:</span>
                  <span className="font-mono-tabular text-red-800">
                    {bout.kataScores && Number.isInteger(bout.kataScores.aka.totalScore)
                      ? `${bout.kataScores.aka.totalScore} / ${flagJudgeCount}`
                      : `____ / ${flagJudgeCount}`}
                  </span>
                </div>
              </div>
            ) : (
              /* Point Scoring System */
              <div className="mt-2.5 pt-2 border-t border-red-200">
                <div className="grid grid-cols-5 gap-1 text-center text-[10px] font-mono-tabular">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <div key={i} className="border border-slate-400 rounded py-0.5">
                      <div className="text-[9px] text-slate-500">J{i + 1}</div>
                      <div className="font-bold text-slate-900">
                        {bout.kataScores?.aka.judgeScores[i] ?? '___'}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between text-xs font-bold">
                  <span>Trimmed Total:</span>
                  <span className="font-mono-tabular">
                    {bout.kataScores ? bout.kataScores.aka.totalScore.toFixed(1) : '______'}
                  </span>
                </div>
              </div>
            )
          ) : (
            /* Kumite Score Sheet */
            <div className="mt-2.5 pt-2 border-t border-red-200 space-y-1 text-[10px]">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Points:</span>
                <span className="font-mono-tabular text-slate-700">1s: ___ 2s: ___ 3s: ___</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Penalties:</span>
                <div className="flex gap-0.5 font-mono-tabular">
                  {['C1', 'C2', 'C3', 'HC', 'H'].map((p, idx) => (
                    <span
                      key={p}
                      className={`px-1 border rounded text-[9px] ${
                        idx < bout.akaPenalties
                          ? 'border-slate-900 bg-slate-900 text-white font-bold'
                          : 'border-slate-400 text-slate-700'
                      }`}
                    >
                      {p}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between font-bold text-xs pt-0.5">
                <span>Final Score:</span>
                <span className="font-mono-tabular">
                  {bout.status === 'completed' ? bout.akaScore : '______'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* AO (BLUE) */}
        <div className="rounded border-2 border-blue-700 p-2.5">
          <div className="flex items-center justify-between text-[11px] font-extrabold text-blue-800">
            <span>AO (BLUE)</span>
            {!isKata && (
              <span title="Senshu" className="font-mono-tabular">
                {bout.aoSenshu ? '[X] S' : '[ ] S'}
              </span>
            )}
          </div>
          <div className={`${compact ? 'text-xs' : 'text-sm'} font-extrabold text-slate-950 mt-0.5 truncate`}>
            {bout.ao ? bout.ao.name : 'TBD'}
          </div>
          <div className="text-[10px] text-slate-600 truncate">
            {bout.ao?.dojo || 'Dojo: ___________________'}
          </div>

          {isKata ? (
            isFlags ? (
              /* WKF Flag Ballot */
              <div className="mt-2.5 pt-2 border-t border-blue-200">
                <div className="text-[10px] font-bold text-blue-900 mb-1">Judge Blue Flags:</div>
                <div
                  className={`grid ${
                    flagJudgeCount === 5 ? 'grid-cols-5' : 'grid-cols-3'
                  } gap-1 text-center text-[10px] font-mono-tabular`}
                >
                  {Array.from({ length: flagJudgeCount }).map((_, i) => (
                    <div key={i} className="border border-blue-400 rounded py-0.5 bg-blue-50/50">
                      <div className="text-[9px] text-blue-700 font-semibold">J{i + 1}</div>
                      <div className="font-bold text-blue-900">
                        {bout.kataScores?.ao.judgeScores[i] === 1 ? '🔵' : '[  ]'}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-700">Flags Awarded:</span>
                  <span className="font-mono-tabular text-blue-800">
                    {bout.kataScores && Number.isInteger(bout.kataScores.ao.totalScore)
                      ? `${bout.kataScores.ao.totalScore} / ${flagJudgeCount}`
                      : `____ / ${flagJudgeCount}`}
                  </span>
                </div>
              </div>
            ) : (
              /* Point Scoring System */
              <div className="mt-2.5 pt-2 border-t border-blue-200">
                <div className="grid grid-cols-5 gap-1 text-center text-[10px] font-mono-tabular">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <div key={i} className="border border-slate-400 rounded py-0.5">
                      <div className="text-[9px] text-slate-500">J{i + 1}</div>
                      <div className="font-bold text-slate-900">
                        {bout.kataScores?.ao.judgeScores[i] ?? '___'}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex items-center justify-between text-xs font-bold">
                  <span>Trimmed Total:</span>
                  <span className="font-mono-tabular">
                    {bout.kataScores ? bout.kataScores.ao.totalScore.toFixed(1) : '______'}
                  </span>
                </div>
              </div>
            )
          ) : (
            /* Kumite Score Sheet */
            <div className="mt-2.5 pt-2 border-t border-blue-200 space-y-1 text-[10px]">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Points:</span>
                <span className="font-mono-tabular text-slate-700">1s: ___ 2s: ___ 3s: ___</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">Penalties:</span>
                <div className="flex gap-0.5 font-mono-tabular">
                  {['C1', 'C2', 'C3', 'HC', 'H'].map((p, idx) => (
                    <span
                      key={p}
                      className={`px-1 border rounded text-[9px] ${
                        idx < bout.aoPenalties
                          ? 'border-slate-900 bg-slate-900 text-white font-bold'
                          : 'border-slate-400 text-slate-700'
                      }`}
                    >
                      {p}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex items-center justify-between font-bold text-xs pt-0.5">
                <span>Final Score:</span>
                <span className="font-mono-tabular">
                  {bout.status === 'completed' ? bout.aoScore : '______'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* FOOTER SIGN-OFF */}
      <div className="mt-2.5 pt-2 border-t border-slate-300 grid grid-cols-2 gap-2 items-center text-[10px] text-slate-700">
        <div>
          <span className="font-bold text-slate-900">Winner:</span>{' '}
          {bout.winner ? (
            <span className="font-bold text-slate-950">
              {bout.winner.name} ({bout.winReason || 'Decision'})
              {/kiken/i.test(bout.winReason || '') && (
                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-200 border border-amber-500 text-amber-950 text-[9px] font-extrabold uppercase">
                  KIKEN
                </span>
              )}
            </span>
          ) : isFlags ? (
            `[  ] AKA   [  ] AO   (Majority: ${majorityNeeded}+)`
          ) : (
            '[  ] AKA   [  ] AO   Method: ________'
          )}
          {bout.timeline && bout.timeline.length > 0 && (
            <div className="text-[9px] text-slate-500 mt-0.5 font-mono-tabular">
              Timeline: {bout.timeline.length} logged event(s)
            </div>
          )}
        </div>
        <div className="text-right flex items-center justify-end gap-2">
          {bout.officialSignOff ? (
            <div className="inline-flex items-center gap-1.5">
              <span className="text-[9px] font-semibold text-slate-700">
                Signed: <strong className="text-slate-950">{bout.officialSignOff.signedBy}</strong> ({bout.officialSignOff.role})
              </span>
              <img
                src={bout.officialSignOff.signatureDataUrl}
                alt={`Signed by ${bout.officialSignOff.signedBy}`}
                className="h-6 w-16 object-contain rounded bg-slate-900 px-0.5"
              />
            </div>
          ) : (
            <span>Ref: ______________ · Table: ______________</span>
          )}
        </div>
      </div>
    </article>
  );
}

export function BoutSheetsModal({
  open,
  brackets,
  activeFilter,
  onClose,
  onTriggerPrint,
  onNotify,
}: BoutSheetsModalProps) {
  // Category / Division filter
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [statusScope, setStatusScope] = useState<'all' | 'ready' | 'completed'>('all');

  // Space-saving options: 2 per page default, 4 per page compact, 1 per page
  const [perPage, setPerPage] = useState<1 | 2 | 4>(2);
  const [tatamiLabel, setTatamiLabel] = useState('');

  // Kata system selection: Point Scoring (Default) vs WKF Flag System
  const [kataJudgingSystem, setKataJudgingSystem] = useState<'scoring' | 'flags'>('scoring');
  const [flagJudgeCount, setFlagJudgeCount] = useState<3 | 5>(5);

  // Content selection: Both (Default), Flowcharts Only, Sheets Only
  const [contentMode, setContentMode] = useState<'both' | 'flowcharts' | 'sheets'>('both');

  const [previewTab, setPreviewTab] = useState<'packets' | 'flowcharts' | 'sheets'>('packets');
  const [exportingPdf, setExportingPdf] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Filter brackets according to active category or active discipline filter
  const targetBrackets = useMemo(() => {
    return brackets.filter((br) => {
      if (selectedCategoryId !== 'all' && br.id !== selectedCategoryId) return false;
      if (selectedCategoryId === 'all' && activeFilter !== 'all') {
        if (activeFilter === 'teams') {
          if (!br.isTeam && !/\bteam\b/i.test(br.divisionName)) return false;
        } else if (br.discipline !== activeFilter) {
          return false;
        }
      }
      return true;
    });
  }, [brackets, selectedCategoryId, activeFilter]);

  // Build category-organized printable items
  const { printableBouts, categoryPackets } = useMemo(() => {
    const items: PrintableBoutItem[] = [];
    const packets: Array<{ bracket: Bracket; bouts: PrintableBoutItem[] }> = [];

    for (const br of targetBrackets) {
      const catItems: PrintableBoutItem[] = [];
      br.rounds.forEach((round, rIdx) => {
        const defaultLabel = getRoundLabel(rIdx, br.rounds.length);
        for (const bout of round) {
          if (bout.isBye) continue;
          if (statusScope === 'ready' && (bout.winner || !bout.aka || !bout.ao)) continue;
          if (statusScope === 'completed' && !bout.winner) continue;
          const roundLabel = bout.isThirdPlace ? '3rd / 4th Place' : defaultLabel;
          const printable = { bout, bracket: br, roundLabel };
          items.push(printable);
          catItems.push(printable);
        }
      });
      packets.push({ bracket: br, bouts: catItems.sort((a, b) => a.bout.number - b.bout.number) });
    }

    return {
      printableBouts: items.sort((a, b) => a.bout.number - b.bout.number),
      categoryPackets: packets,
    };
  }, [targetBrackets, statusScope]);

  if (!open) return null;

  function handleTriggerPrintAction() {
    onTriggerPrint({
      items: printableBouts,
      brackets: targetBrackets,
      perPage,
      tatamiLabel,
      kataJudgingSystem,
      flagJudgeCount,
      includeFlowcharts: contentMode !== 'sheets',
      flowchartsOnly: contentMode === 'flowcharts',
      selectedCategoryId,
    });
  }

  function handleDownloadPdf() {
    setExportingPdf(true);
    try {
      downloadBoutSheetsPdf(printableBouts, {
        perPage,
        tatamiLabel,
        kataJudgingSystem,
        flagJudgeCount,
        includeFlowcharts: contentMode !== 'sheets',
        flowchartsOnly: contentMode === 'flowcharts',
      });
      onNotify(
        `Downloaded PDF for ${targetBrackets.length} categories (${printableBouts.length} bouts).`,
        'success',
      );
      onClose();
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to generate PDF packet.',
        'error',
      );
    } finally {
      setExportingPdf(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-3 sm:p-4 no-print"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bout-sheets-modal-title"
        className="w-full max-w-5xl rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-5 sm:p-6 shadow-[0_24px_60px_rgba(39,37,31,0.16)] max-h-[94vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* MODAL HEADER */}
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 id="bout-sheets-modal-title" className="text-lg font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Export &amp; Print Bout Sheets &amp; Flowcharts
              </h2>
              <span className="px-2 py-0.5 rounded bg-[#EBF5F0] dark:bg-[#0E2118] border border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197] text-[11px] font-extrabold uppercase font-mono-tabular">
                Category-Wise Organized
              </span>
            </div>
            <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
              Generate category-organized tournament trees, WKF flag or point scorecards, and
              space-saving multi-sheet layouts for direct printing or A4 PDF.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] rounded-lg hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* SETTINGS CONTROLS GRID */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 py-3 border-b border-[#EEE9E0] dark:border-[#1B1A17] text-xs">
          {/* Category Filter */}
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
              Category / Division Filter
            </label>
            <select
              value={selectedCategoryId}
              onChange={(e) => setSelectedCategoryId(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D] text-xs"
            >
              <option value="all">
                All Categories ({brackets.length} Total · Category-Wise)
              </option>
              {brackets.map((br) => (
                <option key={br.id} value={br.id}>
                  {br.divisionName} ({br.discipline.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          {/* Content Mode */}
          <div>
            <label className="block text-[11px] font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
              Print Content
            </label>
            <select
              value={contentMode}
              onChange={(e) =>
                setContentMode(e.target.value as 'both' | 'flowcharts' | 'sheets')
              }
              className="w-full px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D] text-xs"
            >
              <option value="both">Sheets + Flowcharts (Default)</option>
              <option value="flowcharts">Flowcharts Only</option>
              <option value="sheets">Bout Sheets Only</option>
            </select>
          </div>

          {/* Space-Saving Layout */}
          <div>
            <label className="block text-[11px] font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
              Space-Saving Layout
            </label>
            <select
              value={perPage}
              onChange={(e) => setPerPage(Number(e.target.value) as 1 | 2 | 4)}
              className="w-full px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D] text-xs"
            >
              <option value={2}>2 Sheets / Page (Standard)</option>
              <option value={4}>4 Sheets / Page (50% Paper Saved)</option>
              <option value={1}>1 Sheet / Page (Large Single)</option>
            </select>
          </div>

          {/* Kata System */}
          <div>
            <label className="block text-[11px] font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
              Kata Judging System
            </label>
            <select
              value={kataJudgingSystem}
              onChange={(e) =>
                setKataJudgingSystem(e.target.value as 'scoring' | 'flags')
              }
              className="w-full px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D] text-xs"
            >
              <option value="scoring">Point Scoring (Default)</option>
              <option value="flags">WKF Flag System (Red/Blue)</option>
            </select>
          </div>

          {/* Flag Judge Count or Tatami */}
          {kataJudgingSystem === 'flags' ? (
            <div>
              <label className="block text-[11px] font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
                WKF Flag Judges
              </label>
              <select
                value={flagJudgeCount}
                onChange={(e) => setFlagJudgeCount(Number(e.target.value) as 3 | 5)}
                className="w-full px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D] text-xs"
              >
                <option value={5}>5 Judges (WKF Standard)</option>
                <option value={3}>3 Judges</option>
              </select>
            </div>
          ) : (
            <div>
              <label className="block text-[11px] font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
                Tatami / Ring Label
              </label>
              <input
                type="text"
                value={tatamiLabel}
                onChange={(e) => setTatamiLabel(e.target.value)}
                placeholder="e.g. Tatami 1"
                className="w-full px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D] text-xs"
              />
            </div>
          )}
        </div>

        {/* PREVIEW SUB-NAV / TABS */}
        <div className="flex items-center justify-between gap-3 pt-3 pb-2">
          <div className="inline-flex p-1 rounded-[10px] bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] text-xs font-semibold">
            <button
              type="button"
              onClick={() => setPreviewTab('packets')}
              className={`px-3 py-1 rounded-lg transition-all ${
                previewTab === 'packets'
                  ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] shadow-sm border border-[#E8E2D8] dark:border-[#22201D]'
                  : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
              }`}
            >
              Category Packets ({categoryPackets.length})
            </button>
            <button
              type="button"
              onClick={() => setPreviewTab('flowcharts')}
              className={`px-3 py-1 rounded-lg transition-all ${
                previewTab === 'flowcharts'
                  ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] shadow-sm border border-[#E8E2D8] dark:border-[#22201D]'
                  : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
              }`}
            >
              Flowcharts Only ({categoryPackets.length})
            </button>
            <button
              type="button"
              onClick={() => setPreviewTab('sheets')}
              className={`px-3 py-1 rounded-lg transition-all ${
                previewTab === 'sheets'
                  ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] shadow-sm border border-[#E8E2D8] dark:border-[#22201D]'
                  : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
              }`}
            >
              Bout Sheets Only ({printableBouts.length})
            </button>
          </div>

          <div className="text-xs text-[#716D65] dark:text-[#A8A298] font-mono-tabular hidden sm:block">
            {perPage === 4 ? (
              <span className="text-[#296D4C] dark:text-[#5AD197] font-semibold">
                Compact 4-Up Grid (Saves 50% Paper)
              </span>
            ) : (
              <span>{perPage} sheet(s) per page</span>
            )}
          </div>
        </div>

        {/* SCROLLABLE PREVIEW AREA */}
        <div className="flex-1 overflow-y-auto scrollbar-thin py-3 space-y-6">
          {categoryPackets.length === 0 ? (
            <div className="py-16 text-center text-sm text-[#716D65] dark:text-[#A8A298]">
              No brackets or bouts match your selected category/discipline filter.
            </div>
          ) : previewTab === 'flowcharts' ? (
            categoryPackets.map(({ bracket }) => (
              <CategoryFlowchartCard
                key={bracket.id}
                bracket={bracket}
                tatamiLabel={tatamiLabel}
                kataJudgingSystem={kataJudgingSystem}
                flagJudgeCount={flagJudgeCount}
              />
            ))
          ) : previewTab === 'sheets' ? (
            <div
              className={`grid ${
                perPage === 4 ? 'grid-cols-1 sm:grid-cols-2 gap-3' : 'grid-cols-1 gap-4'
              }`}
            >
              {printableBouts.map((item) => (
                <BoutSheetCard
                  key={item.bout.id}
                  item={item}
                  tatamiLabel={tatamiLabel}
                  compact={perPage === 4 || perPage === 2}
                  kataJudgingSystem={kataJudgingSystem}
                  flagJudgeCount={flagJudgeCount}
                />
              ))}
            </div>
          ) : (
            /* Category Packets: Flowchart + Category Bouts */
            categoryPackets.map(({ bracket, bouts }) => (
              <div
                key={bracket.id}
                className="p-4 rounded-2xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] space-y-4"
              >
                <div className="flex items-center justify-between pb-2 border-b border-[#E8E2D8] dark:border-[#22201D]">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold px-2 py-0.5 rounded bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]">
                      Category Packet
                    </span>
                    <span className="text-sm font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                      {bracket.divisionName}
                    </span>
                  </div>
                  <span className="text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                    {bouts.length} {bouts.length === 1 ? 'bout' : 'bouts'}
                  </span>
                </div>

                {contentMode !== 'sheets' && (
                  <CategoryFlowchartCard
                    bracket={bracket}
                    tatamiLabel={tatamiLabel}
                    kataJudgingSystem={kataJudgingSystem}
                    flagJudgeCount={flagJudgeCount}
                  />
                )}

                {contentMode !== 'flowcharts' && bouts.length > 0 && (
                  <div
                    className={`grid ${
                      perPage === 4 ? 'grid-cols-1 sm:grid-cols-2 gap-3' : 'grid-cols-1 gap-4'
                    }`}
                  >
                    {bouts.map((item) => (
                      <BoutSheetCard
                        key={item.bout.id}
                        item={item}
                        tatamiLabel={tatamiLabel}
                        compact={perPage === 4 || perPage === 2}
                        kataJudgingSystem={kataJudgingSystem}
                        flagJudgeCount={flagJudgeCount}
                      />
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* ACTIONS FOOTER */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
          <div className="text-xs text-[#716D65] dark:text-[#A8A298] font-mono-tabular">
            Ready to print:{' '}
            <span className="text-[#27251F] dark:text-[#F5F2EB] font-bold">{targetBrackets.length} categories</span> ·{' '}
            <span className="text-[#27251F] dark:text-[#F5F2EB] font-bold">{printableBouts.length} bouts</span>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-[#716D65] dark:text-[#A8A298] bg-[#F7F4ED] dark:bg-[#000000] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={printableBouts.length === 0 && targetBrackets.length === 0}
              onClick={handleTriggerPrintAction}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border border-[#D8D0C2] dark:border-[#302D28] disabled:opacity-40 rounded-[10px] transition-colors"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              Direct Print
            </button>
            <button
              type="button"
              disabled={
                exportingPdf || (printableBouts.length === 0 && targetBrackets.length === 0)
              }
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-[#B9954D] hover:bg-[#A7833D] disabled:opacity-40 rounded-[10px] transition-colors"
            >
              <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
              {exportingPdf ? 'Generating PDF...' : 'Download PDF Packet'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
