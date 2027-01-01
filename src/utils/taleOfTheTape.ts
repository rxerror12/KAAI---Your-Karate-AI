import type { Bout, Bracket } from '../types';
import { computeBracketPodium } from './tournament';

export interface FighterTapeStats {
  name: string;
  dojo: string;
  wins: number;
  losses: number;
  pointsScored: number;
  pointsConceded: number;
  ippons: number;
  senshuCount: number;
  senshuWins: number;
  penaltiesTaken: number;
  fastestWinSec: number | null;
  dojoMedals: {
    gold: number;
    silver: number;
    bronze: number;
    total: number;
  };
}

export interface TaleOfTheTapeDoc {
  active: boolean;
  boutId: string;
  divisionName: string;
  roundLabel: string;
  discipline: 'kata' | 'kumite';
  matNumber: string;
  aka: FighterTapeStats;
  ao: FighterTapeStats;
  updatedAt: number;
}

function norm(val: string | null | undefined): string {
  return String(val ?? '').trim().toLowerCase();
}

function computeDojoMedals(
  brackets: Bracket[],
  dojoRaw: string,
): FighterTapeStats['dojoMedals'] {
  const target = norm(dojoRaw);
  if (!target) return { gold: 0, silver: 0, bronze: 0, total: 0 };

  let gold = 0;
  let silver = 0;
  let bronze = 0;

  for (const br of brackets) {
    const podium = computeBracketPodium(br);
    if (norm(podium.gold?.dojo) === target) gold += 1;
    if (norm(podium.silver?.dojo) === target) silver += 1;
    if (norm(podium.bronze1?.dojo) === target) bronze += 1;
    if (norm(podium.bronze2?.dojo) === target) bronze += 1;
  }

  return { gold, silver, bronze, total: gold + silver + bronze };
}

export function computeFighterTournamentStats(
  brackets: Bracket[],
  competitorId: string | null | undefined,
  fallbackName: string,
  fallbackDojo: string,
): FighterTapeStats {
  const targetId = competitorId ? String(competitorId).trim() : '';
  const targetName = norm(fallbackName);

  let wins = 0;
  let losses = 0;
  let pointsScored = 0;
  let pointsConceded = 0;
  let ippons = 0;
  let senshuCount = 0;
  let senshuWins = 0;
  let penaltiesTaken = 0;
  let fastestWinSec: number | null = null;

  const isMatch = (comp: Bout['aka']) => {
    if (!comp) return false;
    if (targetId && comp.id && comp.id === targetId) return true;
    return !targetId && targetName.length > 0 && norm(comp.name) === targetName;
  };

  for (const br of brackets) {
    const allBouts: Bout[] = [
      ...br.rounds.flat(),
      ...(br.repechageA ?? []),
      ...(br.repechageB ?? []),
    ];

    for (const bout of allBouts) {
      if (bout.isBye || !bout.winner) continue;
      const inAka = isMatch(bout.aka);
      const inAo = isMatch(bout.ao);
      if (!inAka && !inAo) continue;

      const won =
        (targetId && bout.winner.id === targetId) ||
        (!targetId && norm(bout.winner.name) === targetName);

      if (won) wins += 1;
      else losses += 1;

      const myScore = inAka ? bout.akaScore ?? 0 : bout.aoScore ?? 0;
      const oppScore = inAka ? bout.aoScore ?? 0 : bout.akaScore ?? 0;
      const myIppons = inAka ? bout.akaIppons ?? 0 : bout.aoIppons ?? 0;
      const myPenalties = inAka ? bout.akaPenalties ?? 0 : bout.aoPenalties ?? 0;
      const hadSenshu = inAka ? Boolean(bout.akaSenshu) : Boolean(bout.aoSenshu);

      pointsScored += myScore;
      pointsConceded += oppScore;
      ippons += myIppons;
      penaltiesTaken += myPenalties;
      if (hadSenshu) {
        senshuCount += 1;
        if (won) senshuWins += 1;
      }

      if (
        won &&
        typeof bout.durationSeconds === 'number' &&
        typeof bout.remainingSeconds === 'number' &&
        bout.durationSeconds > 0
      ) {
        const elapsed = Math.max(1, bout.durationSeconds - bout.remainingSeconds);
        if (elapsed < bout.durationSeconds) {
          fastestWinSec = fastestWinSec === null ? elapsed : Math.min(fastestWinSec, elapsed);
        }
      }
    }
  }

  return {
    name: fallbackName || 'TBD',
    dojo: fallbackDojo || 'Independent',
    wins,
    losses,
    pointsScored,
    pointsConceded,
    ippons,
    senshuCount,
    senshuWins,
    penaltiesTaken,
    fastestWinSec,
    dojoMedals: computeDojoMedals(brackets, fallbackDojo),
  };
}

export function buildTaleOfTheTapePayload(
  bracket: Bracket,
  bout: Bout,
  brackets: Bracket[],
  roundLabel: string,
  matNumber: string,
): TaleOfTheTapeDoc {
  const aka = computeFighterTournamentStats(
    brackets,
    bout.aka?.id,
    bout.aka?.name ?? 'TBD',
    bout.aka?.dojo ?? 'Independent',
  );
  const ao = computeFighterTournamentStats(
    brackets,
    bout.ao?.id,
    bout.ao?.name ?? 'TBD',
    bout.ao?.dojo ?? 'Independent',
  );

  return {
    active: true,
    boutId: bout.id,
    divisionName: bracket.divisionName,
    roundLabel,
    discipline: bracket.discipline,
    matNumber,
    aka,
    ao,
    updatedAt: Date.now(),
  };
}
