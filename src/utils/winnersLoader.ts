import type { Athlete, Bout, BoutCompetitor, Bracket, Division, KataPoolScoreEntry } from '../types';
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import { loadTournamentFromCloud } from '../lib/firestoreSync';
import { getBoutLoser, rankKataPoolEntries } from './tournament';
import { resolveWorkspaceUid } from './workspaceRoles';

export interface NormalizedWinnerEntry {
  id: string;
  athleteId: string;
  name: string;
  dojo: string;
  district: string;
  stateName: string;
  isTeam: boolean;
  divisionId: string;
  divisionName: string;
  discipline: 'kata' | 'kumite';
  medal: 'gold' | 'silver' | 'bronze' | 'fourth';
  label: 'Gold' | 'Silver' | 'Bronze' | '4th';
  order: number;
  tatami: string | null;
}

export interface NormalizedDivisionPodium {
  divisionId: string;
  divisionName: string;
  discipline: 'kata' | 'kumite';
  tatami: string | null;
  gold: NormalizedWinnerEntry | null;
  silver: NormalizedWinnerEntry | null;
  bronze1: NormalizedWinnerEntry | null;
  bronze2: NormalizedWinnerEntry | null;
  fourth: NormalizedWinnerEntry | null;
  source: 'explicit' | 'kata_pool' | 'repechage' | 'knockout' | 'empty';
}

export interface NormalizedTallyRow {
  key: string;
  gold: number;
  silver: number;
  bronze: number;
  total: number;
}

export interface FreshWinnersPayload {
  ownerUid: string;
  tournamentId: string;
  tournamentName: string;
  repechageEnabled: boolean;
  isFrozen: boolean;
  frozenAt: string | null;
  divisions: Division[];
  athletes: Athlete[];
  brackets: Bracket[];
  rawDivisionPodiums: Map<string, Record<string, unknown>>;
  rawBracketPodiums: Map<string, Record<string, unknown>>;
  fetchedAt: string;
}

/**
 * Resolve ownerUid and tournamentId from URL query params (public mode) or current signed-in user.
 */
export function resolveWinnersCloudTarget(): {
  ownerUid: string;
  tournamentId: string;
  isPublicMode: boolean;
} {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const ownerParam = params.get('owner')?.trim() || '';
    const tournamentParam = params.get('tournament')?.trim() || '';
    const isPublic =
      params.get('publicResults') === '1' ||
      params.get('results') === '1' ||
      params.get('view') === 'public-results';

    if (ownerParam) {
      return {
        ownerUid: ownerParam,
        tournamentId: tournamentParam || getActiveCloudTournamentId(),
        isPublicMode: isPublic || !auth.currentUser,
      };
    }
  }

  return {
    ownerUid: resolveWorkspaceUid(auth.currentUser?.uid),
    tournamentId: getActiveCloudTournamentId(),
    isPublicMode: false,
  };
}

/**
 * Fetch fresh tournament winners data directly from the MySQL PHP API (`load_tournament`).
 */
export async function fetchFreshWinnersFromFirestore(
  ownerUidRaw?: string,
  tournamentIdRaw?: string,
): Promise<FreshWinnersPayload> {
  const target = resolveWinnersCloudTarget();
  const ownerUid = (ownerUidRaw?.trim() || target.ownerUid).trim();
  const tournamentId = (tournamentIdRaw?.trim() || target.tournamentId || 'default').trim();

  if (!ownerUid) {
    throw new Error('No tournament owner found. Sign in or open a valid ?publicResults=1&owner=<uid>&tournament=<id> link.');
  }

  const loaded = await loadTournamentFromCloud(ownerUid, tournamentId);
  const divisions: Division[] = [
    ...loaded.state.kataDivisions,
    ...loaded.state.kumiteDivisions,
  ];
  const athletes: Athlete[] = loaded.state.athletes;
  const brackets: Bracket[] = loaded.state.brackets;

  const rawDivisionPodiums = new Map<string, Record<string, unknown>>();
  for (const d of divisions) {
    const raw = d as unknown as Record<string, unknown>;
    if (raw.podium && typeof raw.podium === 'object') {
      rawDivisionPodiums.set(d.id, raw.podium as Record<string, unknown>);
      const divName = String(d.name ?? '').trim().toLowerCase();
      if (divName) {
        rawDivisionPodiums.set(divName, raw.podium as Record<string, unknown>);
      }
    }
  }

  const rawBracketPodiums = new Map<string, Record<string, unknown>>();
  for (const br of brackets) {
    const raw = br as unknown as Record<string, unknown>;
    if (raw.podium && typeof raw.podium === 'object') {
      rawBracketPodiums.set(br.id, raw.podium as Record<string, unknown>);
    } else if (br.podiumOverrides && typeof br.podiumOverrides === 'object') {
      rawBracketPodiums.set(br.id, br.podiumOverrides as unknown as Record<string, unknown>);
    }
  }

  return {
    ownerUid,
    tournamentId: loaded.id,
    tournamentName: loaded.name,
    repechageEnabled: loaded.repechageEnabled,
    isFrozen: loaded.isFrozen,
    frozenAt: loaded.frozenAt,
    divisions,
    athletes,
    brackets,
    rawDivisionPodiums,
    rawBracketPodiums,
    fetchedAt: new Date().toISOString(),
  };
}

function resolveCompetitorValue(
  val: unknown,
  athleteById: Map<string, Athlete>,
): BoutCompetitor | null {
  if (!val) return null;

  // String athlete ID saved in podium object
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const found = athleteById.get(trimmed);
    if (found) {
      return { id: found.id, name: found.name, dojo: found.dojo || 'Independent' };
    }
    return { id: trimmed, name: trimmed, dojo: 'Independent' };
  }

  // Object saved in podium ({ id / athleteId, name, dojo, isBye })
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (obj.isBye) return null;
    const id = String(obj.id ?? obj.athleteId ?? '').trim();
    const matched = id ? athleteById.get(id) : undefined;
    const name = matched?.name || String(obj.name ?? id ?? '').trim();
    if (!name) return null;
    const dojo = matched?.dojo || String(obj.dojo ?? '').trim() || 'Independent';
    return {
      id: id || name,
      name,
      dojo,
    };
  }

  return null;
}

function enrichEntry(
  comp: BoutCompetitor | null,
  athleteById: Map<string, Athlete>,
  divisionId: string,
  divisionName: string,
  discipline: 'kata' | 'kumite',
  tatami: string | null,
  medal: 'gold' | 'silver' | 'bronze' | 'fourth',
  slotKey: string,
): NormalizedWinnerEntry | null {
  if (!comp || comp.isBye) return null;
  const matched = athleteById.get(comp.id);
  const name = (matched?.name || comp.name || '').trim();
  if (!name) return null;

  const dojo = (matched?.dojo || comp.dojo || '').trim() || 'Independent';
  const district = matched?.district?.trim() || 'Unspecified';
  const stateName = matched?.state?.trim() || 'Unspecified';
  const isTeam = Boolean(matched?.isTeam || /team/i.test(divisionName));
  const label =
    medal === 'gold'
      ? 'Gold'
      : medal === 'silver'
        ? 'Silver'
        : medal === 'bronze'
          ? 'Bronze'
          : '4th';
  const order = medal === 'gold' ? 1 : medal === 'silver' ? 2 : medal === 'bronze' ? 3 : 4;

  return {
    id: `${divisionId}-${slotKey}-${comp.id || name}`,
    athleteId: comp.id,
    name,
    dojo,
    district,
    stateName,
    isTeam,
    divisionId,
    divisionName,
    discipline,
    medal,
    label,
    order,
    tatami,
  };
}

function findRepechageWinner(bouts: Bout[] | undefined): BoutCompetitor | null {
  if (!Array.isArray(bouts) || bouts.length === 0) return null;
  // Prefer the final/highest-round bout in the repechage pool
  const sorted = [...bouts].sort(
    (a, b) => (b.round ?? 0) - (a.round ?? 0) || (b.slotIndex ?? 0) - (a.slotIndex ?? 0),
  );
  const decided = sorted.find((b) => !b.isBye && b.winner && !b.winner.isBye);
  return decided?.winner ?? null;
}

function extractFromExplicitPodium(
  podiumObj: Record<string, unknown>,
  athleteById: Map<string, Athlete>,
): {
  gold: BoutCompetitor | null;
  silver: BoutCompetitor | null;
  bronze1: BoutCompetitor | null;
  bronze2: BoutCompetitor | null;
  fourth: BoutCompetitor | null;
} {
  const gold = resolveCompetitorValue(podiumObj.gold ?? podiumObj.first, athleteById);
  const silver = resolveCompetitorValue(podiumObj.silver ?? podiumObj.second, athleteById);
  const bronze1 = resolveCompetitorValue(
    podiumObj.bronze1 ?? podiumObj.bronzeA ?? podiumObj.bronze ?? podiumObj.third,
    athleteById,
  );
  const bronze2 = resolveCompetitorValue(
    podiumObj.bronze2 ?? podiumObj.bronzeB,
    athleteById,
  );
  const fourth = resolveCompetitorValue(podiumObj.fourth, athleteById);
  return { gold, silver, bronze1, bronze2, fourth };
}

/**
 * Normalize podium extraction across every saved Firestore result format:
 * 1. Explicit bracket.podium / bracket.podiumOverrides / division.podium
 * 2. Kata Pool (pool_top4) sorted by totalScore desc with tie-breakers
 * 3. Kumite / 1v1 Final + Repechage A/B bronze matches (or losing semifinalists when repechage is OFF)
 */
export function buildNormalizedDivisionPodiums(
  payload: FreshWinnersPayload,
): NormalizedDivisionPodium[] {
  const athleteById = new Map<string, Athlete>();
  for (const a of payload.athletes) {
    athleteById.set(a.id, a);
  }

  const results: NormalizedDivisionPodium[] = [];
  const coveredDivisionIds = new Set<string>();
  const coveredDivisionNames = new Set<string>();

  for (const br of payload.brackets) {
    coveredDivisionIds.add(br.id);
    coveredDivisionNames.add(br.divisionName.trim().toLowerCase());

    const explicitBracketPodium = payload.rawBracketPodiums.get(br.id);
    const explicitDivisionPodium =
      payload.rawDivisionPodiums.get(br.id) ??
      payload.rawDivisionPodiums.get(br.divisionName.trim().toLowerCase());

    const explicitSource = explicitBracketPodium ?? explicitDivisionPodium;
    const explicitSlots = explicitSource
      ? extractFromExplicitPodium(explicitSource, athleteById)
      : { gold: null, silver: null, bronze1: null, bronze2: null, fourth: null };

    let gold: BoutCompetitor | null = explicitSlots.gold ?? br.champion ?? null;
    let silver: BoutCompetitor | null = explicitSlots.silver;
    let bronze1: BoutCompetitor | null = explicitSlots.bronze1;
    let bronze2: BoutCompetitor | null = explicitSlots.bronze2;
    let fourth: BoutCompetitor | null = explicitSlots.fourth;
    let source: NormalizedDivisionPodium['source'] =
      explicitSlots.gold || explicitSlots.silver || explicitSlots.bronze1 || explicitSlots.bronze2
        ? 'explicit'
        : 'empty';

    const poolEntries: KataPoolScoreEntry[] = Object.values(br.kataPoolScores ?? {}).filter(
      (e) => e && typeof e.totalScore === 'number' && e.totalScore > 0,
    );
    const hasKataPoolScores = poolEntries.length > 0;
    const isKataPool =
      br.discipline === 'kata' && ((br.kataMode ?? 'pool') === 'pool' || hasKataPoolScores);

    const divRepechageOn =
      typeof br.repechageEnabled === 'boolean'
        ? br.repechageEnabled
        : payload.repechageEnabled;

    if (isKataPool && hasKataPoolScores) {
      const ranked = rankKataPoolEntries(poolEntries);
      const toComp = (e?: KataPoolScoreEntry): BoutCompetitor | null =>
        e ? { id: e.athleteId, name: e.name, dojo: e.dojo } : null;
      if (!gold) gold = toComp(ranked[0]);
      if (!silver) silver = toComp(ranked[1]);
      if (!bronze1) bronze1 = toComp(ranked[2]);
      if (divRepechageOn) {
        if (!bronze2) bronze2 = toComp(ranked[3]);
      } else {
        if (!fourth) fourth = toComp(ranked[3]);
      }
      if (source === 'empty') source = 'kata_pool';
    } else if (br.rounds.length > 0) {
      const finalRound = br.rounds[br.rounds.length - 1] ?? [];
      const finalBout = finalRound.find((b) => !b.isThirdPlace) ?? finalRound[0];
      const thirdPlaceBout = finalRound.find((b) => Boolean(b.isThirdPlace)) ?? null;

      if (finalBout?.winner && !finalBout.winner.isBye) {
        if (!gold) gold = finalBout.winner;
        if (!silver) silver = getBoutLoser(finalBout.aka, finalBout.ao, finalBout.winner);
      }

      const hasRepechageBouts =
        (Array.isArray(br.repechageA) && br.repechageA.length > 0) ||
        (Array.isArray(br.repechageB) && br.repechageB.length > 0);

      if (divRepechageOn) {
        const repAWinner = findRepechageWinner(br.repechageA);
        const repBWinner = findRepechageWinner(br.repechageB);
        if (repAWinner || repBWinner) {
          if (!bronze1 && repAWinner) bronze1 = repAWinner;
          if (!bronze2 && repBWinner) bronze2 = repBWinner;
          if (source === 'empty') source = 'repechage';
        }
      }

      if (!bronze1 && !bronze2 && thirdPlaceBout?.winner) {
        bronze1 = thirdPlaceBout.winner;
        if (!fourth) {
          fourth = getBoutLoser(thirdPlaceBout.aka, thirdPlaceBout.ao, thirdPlaceBout.winner);
        }
      }

      // When Repechage is OFF (or no repechage bouts exist yet), read both losing semifinalists as shared Bronzes
      const allowSemiFallback = !divRepechageOn || !hasRepechageBouts;
      if (allowSemiFallback && br.rounds.length >= 2 && (!bronze1 || !bronze2)) {
        const semiRound = br.rounds[br.rounds.length - 2] ?? [];
        const semiLosers = semiRound
          .filter((b) => !b.isBye && b.winner && !b.winner.isBye)
          .map((b) => getBoutLoser(b.aka, b.ao, b.winner))
          .filter((c): c is BoutCompetitor => Boolean(c && !c.isBye));

        if (!bronze1 && semiLosers[0]) bronze1 = semiLosers[0];
        if (!bronze2 && semiLosers[1] && semiLosers[1].id !== bronze1?.id) {
          bronze2 = semiLosers[1];
        }
      }

      if (source === 'empty' && (gold || silver || bronze1 || bronze2)) {
        source = divRepechageOn ? 'repechage' : 'knockout';
      }
    }

    const tatami = br.tatami ?? null;
    results.push({
      divisionId: br.id,
      divisionName: br.divisionName,
      discipline: br.discipline,
      tatami,
      gold: enrichEntry(gold, athleteById, br.id, br.divisionName, br.discipline, tatami, 'gold', 'gold'),
      silver: enrichEntry(silver, athleteById, br.id, br.divisionName, br.discipline, tatami, 'silver', 'silver'),
      bronze1: enrichEntry(bronze1, athleteById, br.id, br.divisionName, br.discipline, tatami, 'bronze', 'bronze1'),
      bronze2: enrichEntry(bronze2, athleteById, br.id, br.divisionName, br.discipline, tatami, 'bronze', 'bronze2'),
      fourth: enrichEntry(fourth, athleteById, br.id, br.divisionName, br.discipline, tatami, 'fourth', 'fourth'),
      source,
    });
  }

  // Also check standalone divisions that have an explicit saved division.podium without a matching bracket doc
  for (const div of payload.divisions) {
    const keyName = div.name.trim().toLowerCase();
    if (coveredDivisionIds.has(div.id) || coveredDivisionNames.has(keyName)) continue;
    const rawPodium =
      payload.rawDivisionPodiums.get(div.id) ?? payload.rawDivisionPodiums.get(keyName);
    if (!rawPodium) continue;

    const slots = extractFromExplicitPodium(rawPodium, athleteById);
    if (!slots.gold && !slots.silver && !slots.bronze1 && !slots.bronze2) continue;

    results.push({
      divisionId: div.id,
      divisionName: div.name,
      discipline: div.discipline,
      tatami: null,
      gold: enrichEntry(slots.gold, athleteById, div.id, div.name, div.discipline, null, 'gold', 'gold'),
      silver: enrichEntry(slots.silver, athleteById, div.id, div.name, div.discipline, null, 'silver', 'silver'),
      bronze1: enrichEntry(slots.bronze1, athleteById, div.id, div.name, div.discipline, null, 'bronze', 'bronze1'),
      bronze2: enrichEntry(slots.bronze2, athleteById, div.id, div.name, div.discipline, null, 'bronze', 'bronze2'),
      fourth: enrichEntry(slots.fourth, athleteById, div.id, div.name, div.discipline, null, 'fourth', 'fourth'),
      source: 'explicit',
    });
  }

  return results;
}

export function flattenNormalizedWinners(
  podiums: NormalizedDivisionPodium[],
): NormalizedWinnerEntry[] {
  const list: NormalizedWinnerEntry[] = [];
  for (const p of podiums) {
    if (p.gold) list.push(p.gold);
    if (p.silver) list.push(p.silver);
    if (p.bronze1) list.push(p.bronze1);
    if (p.bronze2) list.push(p.bronze2);
    if (p.fourth) list.push(p.fourth);
  }
  return list.sort((a, b) => a.divisionName.localeCompare(b.divisionName) || a.order - b.order);
}

export function computeNormalizedStandings(
  winners: NormalizedWinnerEntry[],
  groupBy: 'dojo' | 'district' | 'state',
): NormalizedTallyRow[] {
  const map = new Map<string, NormalizedTallyRow>();
  for (const w of winners) {
    if (w.medal === 'fourth') continue;
    const key = groupBy === 'dojo' ? w.dojo : groupBy === 'district' ? w.district : w.stateName;
    const row = map.get(key) ?? { key, gold: 0, silver: 0, bronze: 0, total: 0 };
    row[w.medal] += 1;
    row.total += 1;
    map.set(key, row);
  }
  return Array.from(map.values()).sort(
    (a, b) =>
      b.gold - a.gold ||
      b.silver - a.silver ||
      b.bronze - a.bronze ||
      a.key.localeCompare(b.key),
  );
}
