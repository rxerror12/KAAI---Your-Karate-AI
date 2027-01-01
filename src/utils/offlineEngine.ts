import type {
  Athlete,
  Bout,
  BoutSide,
  BoutSignOff,
  BoutStatus,
  BoutTimelineEntry,
  Bracket,
  BulkAthleteInput,
  Division,
  DivisionDiscipline,
  Gender,
  KataJudgingMode,
  KataPoolScoreEntry,
  ManualBoutEditPayload,
  PodiumSlots,
  TeamKumiteSeries,
  TournamentState,
} from '../types';
import { loadAppSettings } from './appSettings';
import {
  analyzeKataPoolStandings,
  assignKataDivision,
  assignKumiteDivision,
  buildDojoSeparatedRound1,
  buildRandomRound1,
  calcKataTotal,
  resolveKataOutcome,
  WKF_STANDARD_DIVISIONS,
} from './tournament';

function clientUid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return '_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  }
  return '_' + Math.random().toString(36).slice(2, 12);
}

function recalculateAthleteDivisions(
  state: TournamentState,
  cutoffOverride?: string,
): Athlete[] {
  const cutoffDate = cutoffOverride !== undefined ? cutoffOverride : state.ageCutoffDate;
  return state.athletes.map((a) => ({
    ...a,
    kataDivision:
      a.discipline === 'Kumite'
        ? '—'
        : assignKataDivision(a.gender, a.dob, state.kataDivisions, cutoffDate, Boolean(a.isTeam)),
    kumiteDivision:
      a.discipline === 'Kata'
        ? '—'
        : assignKumiteDivision(
            a.gender,
            a.dob,
            a.weight,
            state.kumiteDivisions,
            cutoffDate,
            Boolean(a.isTeam),
          ),
  }));
}

export function setAgeCutoffDateLocal(
  state: TournamentState,
  ageCutoffDate: string,
): TournamentState {
  const clean = (ageCutoffDate ?? '').trim();
  const next: TournamentState = {
    ...state,
    ageCutoffDate: clean,
  };
  return {
    ...next,
    athletes: recalculateAthleteDivisions(next, clean),
  };
}

export function createDivisionLocal(
  state: TournamentState,
  input: {
    discipline: DivisionDiscipline;
    name: string;
    gender: Gender;
    minAge: number;
    maxAge: number;
    maxWeight: number;
    isTeam?: boolean;
    teamSize?: number;
  },
): TournamentState {
  const newDiv: Division = {
    id: clientUid(),
    discipline: input.discipline,
    name: input.name.trim(),
    gender: input.gender,
    minAge: input.minAge,
    maxAge: input.maxAge,
    maxWeight: input.discipline === 'kumite' ? input.maxWeight : 0,
    ...(input.isTeam ? { isTeam: true, teamSize: input.teamSize ?? 3 } : {}),
    createdAt: new Date().toISOString(),
  };

  const next: TournamentState = {
    ...state,
    kataDivisions:
      input.discipline === 'kata' ? [...state.kataDivisions, newDiv] : state.kataDivisions,
    kumiteDivisions:
      input.discipline === 'kumite'
        ? [...state.kumiteDivisions, newDiv]
        : state.kumiteDivisions,
  };
  return { ...next, athletes: recalculateAthleteDivisions(next) };
}

export function updateDivisionLocal(
  state: TournamentState,
  id: string,
  input: {
    discipline: DivisionDiscipline;
    name: string;
    gender: Gender;
    minAge: number;
    maxAge: number;
    maxWeight: number;
    isTeam?: boolean;
    teamSize?: number;
  },
): TournamentState {
  const updateList = (list: Division[]) =>
    list.map((d) =>
      d.id === id
        ? {
            ...d,
            discipline: input.discipline,
            name: input.name.trim(),
            gender: input.gender,
            minAge: input.minAge,
            maxAge: input.maxAge,
            maxWeight: input.discipline === 'kumite' ? input.maxWeight : 0,
            isTeam: Boolean(input.isTeam),
            teamSize: input.isTeam ? input.teamSize ?? d.teamSize ?? 3 : undefined,
          }
        : d,
    );

  const next: TournamentState = {
    ...state,
    kataDivisions: updateList(state.kataDivisions),
    kumiteDivisions: updateList(state.kumiteDivisions),
  };
  return { ...next, athletes: recalculateAthleteDivisions(next) };
}

export function deleteDivisionLocal(state: TournamentState, id: string): TournamentState {
  const next: TournamentState = {
    ...state,
    kataDivisions: state.kataDivisions.filter((d) => d.id !== id),
    kumiteDivisions: state.kumiteDivisions.filter((d) => d.id !== id),
  };
  return { ...next, athletes: recalculateAthleteDivisions(next) };
}

export function loadWkfDivisionsLocal(
  state: TournamentState,
  replace = false,
): TournamentState {
  const now = new Date().toISOString();
  const baseKata = replace ? [] : [...state.kataDivisions];
  const baseKumite = replace ? [] : [...state.kumiteDivisions];
  const existing = new Set([
    ...baseKata.map((d) => `kata|${d.name}`),
    ...baseKumite.map((d) => `kumite|${d.name}`),
  ]);

  for (const seed of WKF_STANDARD_DIVISIONS) {
    const key = `${seed.discipline}|${seed.name}`;
    if (!existing.has(key)) {
      const div: Division = {
        id: clientUid(),
        discipline: seed.discipline,
        name: seed.name,
        gender: seed.gender,
        minAge: seed.minAge,
        maxAge: seed.maxAge,
        maxWeight: seed.maxWeight,
        ...(seed.isTeam ? { isTeam: true, teamSize: seed.teamSize ?? 3 } : {}),
        createdAt: now,
      };
      if (seed.discipline === 'kata') baseKata.push(div);
      else baseKumite.push(div);
    }
  }

  const next: TournamentState = {
    ...state,
    kataDivisions: baseKata,
    kumiteDivisions: baseKumite,
  };
  return { ...next, athletes: recalculateAthleteDivisions(next) };
}

export function loadTeamWkfDivisionsLocal(state: TournamentState): TournamentState {
  const now = new Date().toISOString();
  const baseKata = [...state.kataDivisions];
  const baseKumite = [...state.kumiteDivisions];
  const existing = new Set([
    ...baseKata.map((d) => `kata|${d.name}`),
    ...baseKumite.map((d) => `kumite|${d.name}`),
  ]);

  for (const seed of WKF_STANDARD_DIVISIONS) {
    if (!seed.isTeam) continue;
    const key = `${seed.discipline}|${seed.name}`;
    if (!existing.has(key)) {
      const div: Division = {
        id: clientUid(),
        discipline: seed.discipline,
        name: seed.name,
        gender: seed.gender,
        minAge: seed.minAge,
        maxAge: seed.maxAge,
        maxWeight: seed.maxWeight,
        isTeam: true,
        teamSize: seed.teamSize ?? 3,
        createdAt: now,
      };
      if (seed.discipline === 'kata') baseKata.push(div);
      else baseKumite.push(div);
    }
  }

  const next: TournamentState = {
    ...state,
    kataDivisions: baseKata,
    kumiteDivisions: baseKumite,
  };
  return { ...next, athletes: recalculateAthleteDivisions(next) };
}

export function clearAllDivisionsLocal(state: TournamentState): TournamentState {
  const next: TournamentState = {
    ...state,
    kataDivisions: [],
    kumiteDivisions: [],
  };
  return { ...next, athletes: recalculateAthleteDivisions(next) };
}

export function createAthleteLocal(
  state: TournamentState,
  input: BulkAthleteInput,
): TournamentState {
  const cutoffDate = state.ageCutoffDate;
  const isTeam = Boolean(input.isTeam);
  const athlete: Athlete = {
    id: clientUid(),
    name: input.name.trim(),
    dob: input.dob,
    gender: input.gender,
    weight: input.weight,
    dojo: input.dojo.trim(),
    discipline: input.discipline,
    ...(isTeam ? { isTeam: true, teamMembers: (input.teamMembers ?? []).filter(Boolean) } : {}),
    kataDivision:
      input.discipline === 'Kumite'
        ? '—'
        : assignKataDivision(input.gender, input.dob, state.kataDivisions, cutoffDate, isTeam),
    kumiteDivision:
      input.discipline === 'Kata'
        ? '—'
        : assignKumiteDivision(
            input.gender,
            input.dob,
            input.weight,
            state.kumiteDivisions,
            cutoffDate,
            isTeam,
          ),
    checkedIn: false,
    checkedInAt: null,
    createdAt: new Date().toISOString(),
  };

  return { ...state, athletes: [...state.athletes, athlete] };
}

export function updateAthleteLocal(
  state: TournamentState,
  id: string,
  input: BulkAthleteInput,
): TournamentState {
  const cutoffDate = state.ageCutoffDate;
  const isTeam = Boolean(input.isTeam);
  return {
    ...state,
    athletes: state.athletes.map((a) =>
      a.id === id
        ? {
            ...a,
            name: input.name.trim(),
            dob: input.dob,
            gender: input.gender,
            weight: input.weight,
            dojo: input.dojo.trim(),
            discipline: input.discipline,
            isTeam,
            teamMembers: isTeam ? (input.teamMembers ?? []).filter(Boolean) : undefined,
            kataDivision:
              input.discipline === 'Kumite'
                ? '—'
                : assignKataDivision(
                    input.gender,
                    input.dob,
                    state.kataDivisions,
                    cutoffDate,
                    isTeam,
                  ),
            kumiteDivision:
              input.discipline === 'Kata'
                ? '—'
                : assignKumiteDivision(
                    input.gender,
                    input.dob,
                    input.weight,
                    state.kumiteDivisions,
                    cutoffDate,
                    isTeam,
                  ),
          }
        : a,
    ),
  };
}

export function bulkCreateAthletesLocal(
  state: TournamentState,
  items: BulkAthleteInput[],
): { addedCount: number; state: TournamentState } {
  const cutoffDate = state.ageCutoffDate;
  const now = new Date().toISOString();
  const created: Athlete[] = items.map((item) => {
    const isTeam = Boolean(item.isTeam);
    return {
      id: clientUid(),
      name: item.name.trim(),
      dob: item.dob,
      gender: item.gender,
      weight: item.weight,
      dojo: item.dojo.trim(),
      discipline: item.discipline,
      ...(isTeam ? { isTeam: true, teamMembers: (item.teamMembers ?? []).filter(Boolean) } : {}),
      kataDivision:
        item.discipline === 'Kumite'
          ? '—'
          : assignKataDivision(item.gender, item.dob, state.kataDivisions, cutoffDate, isTeam),
      kumiteDivision:
        item.discipline === 'Kata'
          ? '—'
          : assignKumiteDivision(
              item.gender,
              item.dob,
              item.weight,
              state.kumiteDivisions,
              cutoffDate,
              isTeam,
            ),
      checkedIn: false,
      checkedInAt: null,
      createdAt: now,
    };
  });

  return {
    addedCount: created.length,
    state: { ...state, athletes: [...state.athletes, ...created] },
  };
}

export function deleteAthleteLocal(state: TournamentState, id: string): TournamentState {
  return {
    ...state,
    athletes: state.athletes.filter((a) => a.id !== id),
  };
}

export function clearAllAthletesLocal(state: TournamentState): TournamentState {
  return {
    ...state,
    athletes: [],
    brackets: [],
  };
}



export function generateBracketsLocal(state: TournamentState): {
  bracketCount: number;
  totalBouts: number;
  state: TournamentState;
} {
  const athletes = recalculateAthleteDivisions(state);
  const grouped: Record<string, Athlete[]> = {};

  for (const a of athletes) {
    if (a.discipline === 'Kata' || a.discipline === 'Both') {
      if (a.kataDivision !== 'No Division' && a.kataDivision !== 'Unknown' && a.kataDivision !== '—') {
        (grouped[`kata|${a.kataDivision}`] ??= []).push(a);
      }
    }
    if (a.discipline === 'Kumite' || a.discipline === 'Both') {
      if (
        a.kumiteDivision !== 'No Division' &&
        a.kumiteDivision !== 'Unknown' &&
        a.kumiteDivision !== '—'
      ) {
        (grouped[`kumite|${a.kumiteDivision}`] ??= []).push(a);
      }
    }
  }

  let boutCounter = 1;
  let totalBouts = 0;
  const now = new Date().toISOString();
  const brackets: Bracket[] = [];

  const defaults = loadAppSettings();
  const defaultDur = defaults.defaultKumiteDurationSec || 120;
  const defaultGap = defaults.defaultKumitePointGap || 8;
  const defaultKataMode = defaults.defaultKataMode || 'pool';
  const defaultRepechage = defaults.repechageEnabled !== false;
  const useSameDojoSeparation = Boolean(defaults.sameDojoSeparationEnabled);

  for (const key of Object.keys(grouped).sort()) {
    const divAthletes = grouped[key];
    if (divAthletes.length < 2) continue;

    const [discipline, divisionName] = key.split('|') as [DivisionDiscipline, string];
    const bracketId = clientUid();
    const bracketSize = Math.pow(2, Math.ceil(Math.log2(divAthletes.length)));
    const separatedSlots = useSameDojoSeparation
      ? buildDojoSeparatedRound1(divAthletes)
      : buildRandomRound1(divAthletes);

    const rounds: Bout[][] = [];
    const round1: Bout[] = [];
    let bracketBoutCount = 0;

    const toCompetitor = (a: Athlete) => ({
      id: a.id,
      name: a.name,
      dojo: a.dojo,
      ...(a.isTeam ? { isTeam: true, teamMembers: a.teamMembers } : {}),
    });

    for (let i = 0; i < separatedSlots.length; i++) {
      const slot = separatedSlots[i];
      if (slot.isBye || !slot.ao) {
        const akaComp = toCompetitor(slot.aka);
        round1.push({
          id: clientUid(),
          bracketId,
          round: 1,
          slotIndex: i,
          number: boutCounter++,
          aka: akaComp,
          ao: { id: 'BYE', name: 'BYE', dojo: '', isBye: true },
          winner: akaComp,
          winReason: 'BYE',
          isBye: true,
          akaScore: 0,
          aoScore: 0,
          akaPenalties: 0,
          aoPenalties: 0,
          akaSenshu: false,
          aoSenshu: false,
          durationSeconds: defaultDur,
          remainingSeconds: defaultDur,
          pointGap: defaultGap,
          atoshiBarakuSeconds: 15,
          status: 'completed',
        });
      } else {
        round1.push({
          id: clientUid(),
          bracketId,
          round: 1,
          slotIndex: i,
          number: boutCounter++,
          aka: toCompetitor(slot.aka),
          ao: toCompetitor(slot.ao),
          winner: null,
          winReason: null,
          isBye: false,
          akaScore: 0,
          aoScore: 0,
          akaPenalties: 0,
          aoPenalties: 0,
          akaSenshu: false,
          aoSenshu: false,
          durationSeconds: defaultDur,
          remainingSeconds: defaultDur,
          pointGap: defaultGap,
          atoshiBarakuSeconds: 15,
          status: 'pending',
          pool: separatedSlots.length >= 2 ? (i < separatedSlots.length / 2 ? 'A' : 'B') : undefined,
        });
        bracketBoutCount++;
      }
    }
    rounds.push(round1);

    let lastRoundSize = bracketSize / 2;
    while (lastRoundSize > 1) {
      const nextRoundSize = lastRoundSize / 2;
      const roundNum = rounds.length + 1;
      const nextRound: Bout[] = [];
      if (nextRoundSize === 1 && divAthletes.length >= 4) {
        const bronzeNumber = boutCounter++;
        const finalNumber = boutCounter++;
        nextRound.push({
          id: clientUid(),
          bracketId,
          round: roundNum,
          slotIndex: 0,
          number: finalNumber,
          aka: null,
          ao: null,
          winner: null,
          winReason: null,
          isBye: false,
          akaScore: 0,
          aoScore: 0,
          akaPenalties: 0,
          aoPenalties: 0,
          akaSenshu: false,
          aoSenshu: false,
          durationSeconds: defaultDur,
          remainingSeconds: defaultDur,
          pointGap: defaultGap,
          atoshiBarakuSeconds: 15,
          status: 'pending',
          isThirdPlace: false,
        });
        nextRound.push({
          id: clientUid(),
          bracketId,
          round: roundNum,
          slotIndex: 1,
          number: bronzeNumber,
          aka: null,
          ao: null,
          winner: null,
          winReason: null,
          isBye: false,
          akaScore: 0,
          aoScore: 0,
          akaPenalties: 0,
          aoPenalties: 0,
          akaSenshu: false,
          aoSenshu: false,
          durationSeconds: defaultDur,
          remainingSeconds: defaultDur,
          pointGap: defaultGap,
          atoshiBarakuSeconds: 15,
          status: 'pending',
          isThirdPlace: true,
        });
        bracketBoutCount += 2;
      } else {
        for (let i = 0; i < nextRoundSize; i++) {
          nextRound.push({
            id: clientUid(),
            bracketId,
            round: roundNum,
            slotIndex: i,
            number: boutCounter++,
            aka: null,
            ao: null,
            winner: null,
            winReason: null,
            isBye: false,
            akaScore: 0,
            aoScore: 0,
            akaPenalties: 0,
            aoPenalties: 0,
            akaSenshu: false,
            aoSenshu: false,
            durationSeconds: defaultDur,
            remainingSeconds: defaultDur,
            pointGap: defaultGap,
            atoshiBarakuSeconds: 15,
            status: 'pending',
            isThirdPlace: false,
          });
          bracketBoutCount++;
        }
      }
      rounds.push(nextRound);
      lastRoundSize = nextRoundSize;
    }

    if (rounds.length > 1) {
      round1.forEach((bout, idx) => {
        if (!bout.isBye || !bout.winner) return;
        const nextBout = rounds[1][Math.floor(idx / 2)];
        if (idx % 2 === 0) nextBout.aka = bout.winner;
        else nextBout.ao = bout.winner;
      });
    }

    const effectiveKataMode =
      discipline === 'kata'
        ? (defaults.categoryKataModeOverrides?.[divisionName] ?? defaultKataMode)
        : undefined;
    const effectiveRepechage =
      typeof defaults.categoryRepechageOverrides?.[divisionName] === 'boolean'
        ? defaults.categoryRepechageOverrides[divisionName]
        : defaultRepechage;

    const divPool = discipline === 'kata' ? state.kataDivisions : state.kumiteDivisions;
    const matchedDiv = divPool.find((d) => d.name === divisionName);
    const bracketIsTeam = Boolean(
      matchedDiv?.isTeam || divAthletes.some((a) => Boolean(a.isTeam)) || /\bteam\b/i.test(divisionName),
    );

    totalBouts += bracketBoutCount;
    brackets.push({
      id: bracketId,
      discipline,
      divisionName,
      athleteCount: divAthletes.length,
      boutCount: bracketBoutCount,
      champion: null,
      kataMode: effectiveKataMode,
      repechageEnabled: effectiveRepechage,
      ...(bracketIsTeam ? { isTeam: true, teamSize: matchedDiv?.teamSize ?? 3 } : {}),
      rounds,
      createdAt: now,
    });
  }

  return {
    bracketCount: brackets.length,
    totalBouts,
    state: { ...state, athletes, brackets },
  };
}

export function clearBracketsLocal(state: TournamentState): TournamentState {
  return { ...state, brackets: [] };
}

export function updateBoutStateLocal(
  state: TournamentState,
  boutId: string,
  patch: {
    akaScore?: number;
    aoScore?: number;
    akaPenalties?: number;
    aoPenalties?: number;
    akaSenshu?: boolean;
    aoSenshu?: boolean;
    durationSeconds?: number;
    remainingSeconds?: number;
    pointGap?: number;
    atoshiBarakuSeconds?: number;
    tieBreakRound?: number;
    akaIppons?: number;
    aoIppons?: number;
    status?: BoutStatus;
    timeline?: BoutTimelineEntry[];
    officialSignOff?: BoutSignOff | null;
    teamSeries?: TeamKumiteSeries | null;
  },
): TournamentState {
  return {
    ...state,
    brackets: state.brackets.map((br) => ({
      ...br,
      rounds: br.rounds.map((round) =>
        round.map((b) => (b.id === boutId ? { ...b, ...patch } : b)),
      ),
    })),
  };
}

export function declareBoutWinnerLocal(
  state: TournamentState,
  boutId: string,
  winnerColor: BoutSide,
  reason: string,
): { ok: boolean; championName?: string; divisionName?: string; state: TournamentState } {
  let championName: string | undefined;
  let divisionName: string | undefined;
  let found = false;

  const brackets = state.brackets.map((br) => {
    let bracketModified = false;
    const rounds = br.rounds.map((r) => r.map((b) => ({ ...b })));
    let nextChampion = br.champion;

    for (let rIdx = 0; rIdx < rounds.length; rIdx++) {
      for (let bIdx = 0; bIdx < rounds[rIdx].length; bIdx++) {
        const bout = rounds[rIdx][bIdx];
        if (bout.id === boutId) {
          const winner = winnerColor === 'aka' ? bout.aka : bout.ao;
          const loser = winnerColor === 'aka' ? bout.ao : bout.aka;
          if (!winner) return br;
          found = true;
          bracketModified = true;
          divisionName = br.divisionName;
          bout.winner = winner;
          bout.winReason = reason;
          bout.status = 'completed';

          if (rIdx === rounds.length - 1) {
            if (!bout.isThirdPlace) {
              nextChampion = winner;
              championName = winner.name;
            }
          } else {
            const nextBout =
              rounds[rIdx + 1]?.find((b) => !b.isThirdPlace && b.slotIndex === Math.floor(bIdx / 2)) ??
              rounds[rIdx + 1]?.[Math.floor(bIdx / 2)];
            if (nextBout) {
              if (bIdx % 2 === 0) nextBout.aka = winner;
              else nextBout.ao = winner;
            }
            if (rIdx === rounds.length - 2 && loser && !loser.isBye) {
              const thirdPlaceBout = rounds[rIdx + 1]?.find((b) => Boolean(b.isThirdPlace));
              if (thirdPlaceBout && thirdPlaceBout.status !== 'completed') {
                if (bIdx % 2 === 0) thirdPlaceBout.aka = loser;
                else thirdPlaceBout.ao = loser;
              }
            }
          }
          break;
        }
      }
      if (bracketModified) break;
    }

    return bracketModified ? { ...br, rounds, champion: nextChampion } : br;
  });

  return {
    ok: found,
    championName,
    divisionName,
    state: { ...state, brackets },
  };
}

export function saveKataScoresLocal(
  state: TournamentState,
  boutId: string,
  akaScores: Array<number | null>,
  aoScores: Array<number | null>,
  options?: {
    tieBreakRound?: number;
    hanteiWinner?: BoutSide;
    judgingSystem?: 'scoring' | 'flags';
    flagScores?: { aka: number; ao: number };
    winReason?: string;
  },
): { ok: boolean; championName?: string; divisionName?: string; state: TournamentState } {
  const roundNum = options?.tieBreakRound && options.tieBreakRound >= 2 ? options.tieBreakRound : 1;
  const roundPrefix = roundNum >= 2 ? `R${roundNum} ` : '';

  if (options?.judgingSystem === 'flags') {
    const akaFlags =
      options.flagScores?.aka ?? akaScores.filter((s) => s === 1).length;
    const aoFlags =
      options.flagScores?.ao ?? aoScores.filter((s) => s === 1).length;

    if (akaFlags === 0 && aoFlags === 0) {
      throw new Error('Select the flags awarded by the judges.');
    }
    if (akaFlags === aoFlags) {
      throw new Error(
        'In WKF Flag Kata, an odd number of judges (3 or 5) must decide a majority winner without a tie.',
      );
    }

    const winnerSide: BoutSide = akaFlags > aoFlags ? 'aka' : 'ao';
    const winReason =
      options.winReason || `${roundPrefix}Kata Flags ${akaFlags} - ${aoFlags}`;

    const normalizedAka = Array.from({ length: 5 }, (_, i) => akaScores[i] ?? null);
    const normalizedAo = Array.from({ length: 5 }, (_, i) => aoScores[i] ?? null);

    const withScores: TournamentState = {
      ...state,
      brackets: state.brackets.map((br) => ({
        ...br,
        rounds: br.rounds.map((round) =>
          round.map((b) =>
            b.id === boutId
              ? {
                  ...b,
                  tieBreakRound: roundNum,
                  kataScores: {
                    aka: { judgeScores: normalizedAka, totalScore: akaFlags },
                    ao: { judgeScores: normalizedAo, totalScore: aoFlags },
                  },
                }
              : b,
          ),
        ),
      })),
    };

    return declareBoutWinnerLocal(withScores, boutId, winnerSide, winReason);
  }

  const normalizedAka = Array.from({ length: 5 }, (_, i) => akaScores[i] ?? null);
  const normalizedAo = Array.from({ length: 5 }, (_, i) => aoScores[i] ?? null);
  const resolution = resolveKataOutcome(normalizedAka, normalizedAo);
  if (resolution.akaTotal === 0 && resolution.aoTotal === 0) {
    throw new Error('Enter at least 3 judge scores per athlete.');
  }

  let winnerSide: BoutSide | null = resolution.winnerSide;
  let winReason = `Kata ${resolution.akaTotal.toFixed(1)} - ${resolution.aoTotal.toFixed(1)}`;

  if (resolution.requiresRound2) {
    if (options?.hanteiWinner === 'aka' || options?.hanteiWinner === 'ao') {
      winnerSide = options.hanteiWinner;
      winReason = `${roundPrefix}${winReason} · Hantei`;
    } else {
      throw new Error(
        'All automatic tie-breakers are also tied. Run Round 2 (Tie-Break Kata) or decide by Hantei.',
      );
    }
  } else {
    winReason = resolution.tieBreakMethod
      ? `${roundPrefix}${winReason} (${resolution.tieBreakMethod})`
      : `${roundPrefix}${winReason}`;
  }

  if (!winnerSide) {
    throw new Error('Unable to determine Kata bout winner.');
  }

  const withScores: TournamentState = {
    ...state,
    brackets: state.brackets.map((br) => ({
      ...br,
      rounds: br.rounds.map((round) =>
        round.map((b) =>
          b.id === boutId
            ? {
                ...b,
                tieBreakRound: roundNum,
                kataScores: {
                  aka: { judgeScores: normalizedAka, totalScore: resolution.akaTotal },
                  ao: { judgeScores: normalizedAo, totalScore: resolution.aoTotal },
                },
              }
            : b,
        ),
      ),
    })),
  };

  return declareBoutWinnerLocal(withScores, boutId, winnerSide, winReason);
}

export function resetBoutLocal(state: TournamentState, boutId: string): TournamentState {
  return {
    ...state,
    brackets: state.brackets.map((br) => {
      const rounds = br.rounds.map((r) => r.map((b) => ({ ...b })));
      let nextChampion = br.champion;

      for (let rIdx = 0; rIdx < rounds.length; rIdx++) {
        for (let bIdx = 0; bIdx < rounds[rIdx].length; bIdx++) {
          const bout = rounds[rIdx][bIdx];
          if (bout.id === boutId && !bout.isBye) {
            bout.winner = null;
            bout.winReason = null;
            bout.akaScore = 0;
            bout.aoScore = 0;
            bout.akaPenalties = 0;
            bout.aoPenalties = 0;
            bout.akaSenshu = false;
            bout.aoSenshu = false;
            bout.akaIppons = 0;
            bout.aoIppons = 0;
            bout.tieBreakRound = 1;
            bout.remainingSeconds = bout.durationSeconds || 120;
            bout.status = 'pending';
            bout.kataScores = undefined;
            bout.timeline = undefined;
            bout.officialSignOff = null;

            if (rIdx === rounds.length - 1) {
              if (!bout.isThirdPlace) {
                nextChampion = null;
              }
            } else {
              const nextBout =
                rounds[rIdx + 1]?.find((b) => !b.isThirdPlace && b.slotIndex === Math.floor(bIdx / 2)) ??
                rounds[rIdx + 1]?.[Math.floor(bIdx / 2)];
              if (nextBout && nextBout.status !== 'completed') {
                if (bIdx % 2 === 0) nextBout.aka = null;
                else nextBout.ao = null;
              }
              if (rIdx === rounds.length - 2) {
                const thirdPlaceBout = rounds[rIdx + 1]?.find((b) => Boolean(b.isThirdPlace));
                if (thirdPlaceBout && thirdPlaceBout.status !== 'completed') {
                  if (bIdx % 2 === 0) thirdPlaceBout.aka = null;
                  else thirdPlaceBout.ao = null;
                }
              }
            }
          }
        }
      }

      return { ...br, rounds, champion: nextChampion };
    }),
  };
}

export function manualEditBoutLocal(
  state: TournamentState,
  boutId: string,
  payload: Omit<ManualBoutEditPayload, 'tatamiManagerPassword' | 'officialPassword'>,
): TournamentState {
  const brackets = state.brackets.map((br) => {
    const rounds = br.rounds.map((r) => r.map((b) => ({ ...b })));
    let modified = false;
    let nextChampion = br.champion;

    for (let rIdx = 0; rIdx < rounds.length; rIdx++) {
      for (let bIdx = 0; bIdx < rounds[rIdx].length; bIdx++) {
        const bout = rounds[rIdx][bIdx];
        if (bout.id !== boutId) continue;

        const nextAka = payload.aka && !payload.aka.isBye ? payload.aka : null;
        const nextAo = payload.ao && !payload.ao.isBye ? payload.ao : null;
        const winner =
          payload.winnerSide === 'aka'
            ? nextAka
            : payload.winnerSide === 'ao'
              ? nextAo
              : null;

        if (payload.winnerSide === 'aka' && !nextAka) {
          throw new Error('Cannot set AKA as winner when AKA slot is empty.');
        }
        if (payload.winnerSide === 'ao' && !nextAo) {
          throw new Error('Cannot set AO as winner when AO slot is empty.');
        }

        modified = true;
        bout.aka = nextAka;
        bout.ao = nextAo;
        bout.winner = winner;
        bout.winReason = winner ? payload.winReason.trim() || 'Manual Official Edit' : null;
        bout.isBye = Boolean(
          bout.isBye &&
            nextAka &&
            !nextAo &&
            winner?.id === nextAka.id &&
            bout.winReason === 'BYE',
        );
        bout.status = winner ? 'completed' : 'pending';
        bout.akaScore = Math.max(0, Math.round(Number(payload.akaScore) || 0));
        bout.aoScore = Math.max(0, Math.round(Number(payload.aoScore) || 0));
        bout.akaPenalties = Math.max(0, Math.min(5, Math.round(Number(payload.akaPenalties) || 0)));
        bout.aoPenalties = Math.max(0, Math.min(5, Math.round(Number(payload.aoPenalties) || 0)));
        bout.akaSenshu = Boolean(payload.akaSenshu);
        bout.aoSenshu = Boolean(payload.aoSenshu);

        if (br.discipline === 'kata' && payload.akaKataScores && payload.aoKataScores) {
          const normAka = Array.from({ length: 5 }, (_, i) => payload.akaKataScores?.[i] ?? null);
          const normAo = Array.from({ length: 5 }, (_, i) => payload.aoKataScores?.[i] ?? null);
          bout.kataScores = {
            aka: { judgeScores: normAka, totalScore: calcKataTotal(normAka) },
            ao: { judgeScores: normAo, totalScore: calcKataTotal(normAo) },
          };
        }

        const loser = winner
          ? winner.id === nextAka?.id
            ? nextAo
            : nextAka
          : null;

        if (rIdx === rounds.length - 1) {
          if (!bout.isThirdPlace) {
            nextChampion = winner;
          }
        } else {
          const nextBout =
            rounds[rIdx + 1]?.find((b) => !b.isThirdPlace && b.slotIndex === Math.floor(bIdx / 2)) ??
            rounds[rIdx + 1]?.[Math.floor(bIdx / 2)];
          if (nextBout && nextBout.status !== 'completed') {
            if (bIdx % 2 === 0) nextBout.aka = winner;
            else nextBout.ao = winner;
          }
          if (rIdx === rounds.length - 2) {
            const thirdPlaceBout = rounds[rIdx + 1]?.find((b) => Boolean(b.isThirdPlace));
            if (thirdPlaceBout && thirdPlaceBout.status !== 'completed') {
              if (bIdx % 2 === 0) thirdPlaceBout.aka = loser;
              else thirdPlaceBout.ao = loser;
            }
          }
        }
        break;
      }
      if (modified) break;
    }

    return modified ? { ...br, rounds, champion: nextChampion } : br;
  });

  return { ...state, brackets };
}

export function updateBracketPodiumOverridesLocal(
  state: TournamentState,
  bracketId: string,
  podiumOverrides: PodiumSlots | null,
): TournamentState {
  return {
    ...state,
    brackets: state.brackets.map((br) =>
      br.id === bracketId
        ? { ...br, podiumOverrides: podiumOverrides ?? undefined }
        : br,
    ),
  };
}

export function saveKataPoolEntryLocal(
  state: TournamentState,
  bracketId: string,
  entry: {
    athleteId: string;
    name: string;
    dojo: string;
    judgeScores: Array<number | null>;
    round2JudgeScores?: Array<number | null>;
  },
): TournamentState {
  const normalizedScores = Array.from({ length: 5 }, (_, i) => {
    const val = entry.judgeScores?.[i];
    if (typeof val !== 'number' || Number.isNaN(val)) return null;
    return Math.round(Math.max(0, Math.min(10, val)) * 10) / 10;
  });
  const validCount = normalizedScores.filter((v) => v !== null).length;
  const totalScore = calcKataTotal(normalizedScores);
  if (validCount < 3 || totalScore <= 0) {
    throw new Error('Enter at least 3 judge scores (0.1–10.0).');
  }

  let normalizedRound2Scores: Array<number | null> | undefined;
  let round2TotalScore: number | undefined;
  if (Array.isArray(entry.round2JudgeScores)) {
    const candidateR2 = Array.from({ length: 5 }, (_, i) => {
      const val = entry.round2JudgeScores?.[i];
      if (typeof val !== 'number' || Number.isNaN(val)) return null;
      return Math.round(Math.max(0, Math.min(10, val)) * 10) / 10;
    });
    const r2ValidCount = candidateR2.filter((v) => v !== null).length;
    const r2Total = calcKataTotal(candidateR2);
    if (r2ValidCount >= 3 && r2Total > 0) {
      normalizedRound2Scores = candidateR2;
      round2TotalScore = r2Total;
    }
  }

  return {
    ...state,
    brackets: state.brackets.map((br) => {
      if (br.id !== bracketId) return br;
      const existingEntry = br.kataPoolScores?.[entry.athleteId];
      const preserveR2 =
        entry.round2JudgeScores === undefined && existingEntry?.round2JudgeScores;
      const nextPool: Record<string, KataPoolScoreEntry> = {
        ...(br.kataPoolScores ?? {}),
        [entry.athleteId]: {
          athleteId: entry.athleteId,
          name: entry.name,
          dojo: entry.dojo,
          judgeScores: normalizedScores,
          totalScore,
          ...(normalizedRound2Scores
            ? { round2JudgeScores: normalizedRound2Scores, round2TotalScore }
            : preserveR2
              ? {
                  round2JudgeScores: existingEntry.round2JudgeScores,
                  round2TotalScore: existingEntry.round2TotalScore,
                }
              : {}),
          updatedAt: new Date().toISOString(),
        },
      };
      const analysis = analyzeKataPoolStandings(Object.values(nextPool));
      const candidateTop = analysis.rankedEntries[0];
      const topOne =
        candidateTop && !analysis.byAthleteId[candidateTop.athleteId]?.isUnresolvedTie
          ? candidateTop
          : null;
      return {
        ...br,
        kataMode: br.kataMode ?? 'pool',
        kataPoolScores: nextPool,
        champion: topOne
          ? { id: topOne.athleteId, name: topOne.name, dojo: topOne.dojo }
          : null,
      };
    }),
  };
}

export function deleteKataPoolEntryLocal(
  state: TournamentState,
  bracketId: string,
  athleteId: string,
): TournamentState {
  return {
    ...state,
    brackets: state.brackets.map((br) => {
      if (br.id !== bracketId) return br;
      const nextPool: Record<string, KataPoolScoreEntry> = { ...(br.kataPoolScores ?? {}) };
      delete nextPool[athleteId];
      const analysis = analyzeKataPoolStandings(Object.values(nextPool));
      const candidateTop = analysis.rankedEntries[0];
      const topOne =
        candidateTop && !analysis.byAthleteId[candidateTop.athleteId]?.isUnresolvedTie
          ? candidateTop
          : null;
      return {
        ...br,
        kataPoolScores: Object.keys(nextPool).length > 0 ? nextPool : undefined,
        champion: topOne
          ? { id: topOne.athleteId, name: topOne.name, dojo: topOne.dojo }
          : null,
      };
    }),
  };
}

export function setBracketKataModeLocal(
  state: TournamentState,
  bracketId: string,
  kataMode: KataJudgingMode,
): TournamentState {
  return {
    ...state,
    brackets: state.brackets.map((br) => {
      if (br.id !== bracketId) return br;
      let nextChampion = br.champion;
      if (kataMode === 'pool') {
        const analysis = analyzeKataPoolStandings(Object.values(br.kataPoolScores ?? {}));
        const candidateTop = analysis.rankedEntries[0];
        nextChampion =
          candidateTop && !analysis.byAthleteId[candidateTop.athleteId]?.isUnresolvedTie
            ? { id: candidateTop.athleteId, name: candidateTop.name, dojo: candidateTop.dojo }
            : null;
      } else {
        const finalRound = br.rounds[br.rounds.length - 1] ?? [];
        const finalBout = finalRound.find((b) => !b.isThirdPlace) ?? finalRound[0];
        nextChampion = finalBout?.winner ?? null;
      }
      return {
        ...br,
        kataMode,
        champion: nextChampion,
      };
    }),
  };
}

export function toggleAthleteCheckInLocal(
  state: TournamentState,
  athleteId: string,
  checkedIn: boolean,
): TournamentState {
  const now = checkedIn ? new Date().toISOString() : null;
  return {
    ...state,
    athletes: state.athletes.map((a) =>
      a.id === athleteId ? { ...a, checkedIn, checkedInAt: now } : a,
    ),
  };
}

export function setBracketTatamiLocal(
  state: TournamentState,
  bracketId: string,
  tatami: string | null,
): TournamentState {
  const clean = tatami?.trim() ? tatami.trim() : null;
  return {
    ...state,
    brackets: state.brackets.map((br) =>
      br.id === bracketId ? { ...br, tatami: clean } : br,
    ),
  };
}
