import type { Bout, Bracket } from '../types';
import { getBoutRoundLabel } from './arenaSync';
import { computeBracketPodium } from './tournament';

export type ChampionshipStage = 'pools' | 'semis' | 'finals-gala';

export interface GalaQueueItem {
  boutId: string;
  bracketId: string;
  divisionName: string;
  discipline: 'kata' | 'kumite';
  roundLabel: string;
  order: number;
  featured?: boolean;
  scheduledTime?: string;
  notes?: string;
  walkoutTag?: string;
}

export interface GalaSponsor {
  id: string;
  name: string;
  tagline?: string;
  accentColor?: string;
  logoDataUrl?: string;
}

export interface GrandChampionshipConfig {
  title: string;
  subtitle: string;
  activeStage: ChampionshipStage;
  centerRingName: string;
  galaStartTime: string;
  avgBoutMinutes: number;
  queue: GalaQueueItem[];
  sponsors: GalaSponsor[];
  presentedBracketIds: string[];
}

const STORAGE_PREFIX = 'kaai_grand_championship_v1_';
const CHANGE_EVENT = 'kaai:grand-championship-changed';

export function getDefaultGrandChampionshipConfig(): GrandChampionshipConfig {
  return {
    title: 'Grand Championship Finals Gala',
    subtitle: 'Center Ring Championship Showcase & Podium Ceremony',
    activeStage: 'pools',
    centerRingName: 'Center Ring · Arena 1',
    galaStartTime: '17:00',
    avgBoutMinutes: 6,
    queue: [],
    sponsors: [],
    presentedBracketIds: [],
  };
}

function storageKey(tournamentId?: string | null): string {
  return `${STORAGE_PREFIX}${tournamentId || 'local'}`;
}

export function loadGrandChampionshipConfig(tournamentId?: string | null): GrandChampionshipConfig {
  const defaults = getDefaultGrandChampionshipConfig();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(storageKey(tournamentId));
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<GrandChampionshipConfig>;
    return {
      title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title : defaults.title,
      subtitle: typeof parsed.subtitle === 'string' ? parsed.subtitle : defaults.subtitle,
      activeStage:
        parsed.activeStage === 'semis' || parsed.activeStage === 'finals-gala'
          ? parsed.activeStage
          : 'pools',
      centerRingName:
        typeof parsed.centerRingName === 'string' && parsed.centerRingName.trim()
          ? parsed.centerRingName
          : defaults.centerRingName,
      galaStartTime:
        typeof parsed.galaStartTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.galaStartTime)
          ? parsed.galaStartTime
          : defaults.galaStartTime,
      avgBoutMinutes:
        typeof parsed.avgBoutMinutes === 'number' && parsed.avgBoutMinutes >= 2 && parsed.avgBoutMinutes <= 30
          ? parsed.avgBoutMinutes
          : defaults.avgBoutMinutes,
      queue: Array.isArray(parsed.queue) ? parsed.queue : [],
      sponsors: Array.isArray(parsed.sponsors) ? parsed.sponsors : [],
      presentedBracketIds: Array.isArray(parsed.presentedBracketIds) ? parsed.presentedBracketIds : [],
    };
  } catch {
    return defaults;
  }
}

export function saveGrandChampionshipConfig(
  config: GrandChampionshipConfig,
  tournamentId?: string | null,
): GrandChampionshipConfig {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKey(tournamentId), JSON.stringify(config));
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: config }));
    } catch {
      // ignore storage errors
    }
  }
  return config;
}

export function subscribeGrandChampionship(
  tournamentId: string | null | undefined,
  cb: (next: GrandChampionshipConfig) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const onEvent = () => cb(loadGrandChampionshipConfig(tournamentId));
  window.addEventListener(CHANGE_EVENT, onEvent);
  window.addEventListener('storage', onEvent);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onEvent);
    window.removeEventListener('storage', onEvent);
  };
}

export function findBoutInBrackets(
  brackets: Bracket[],
  boutId: string,
): { bracket: Bracket; bout: Bout; roundLabel: string } | null {
  for (const br of brackets) {
    const totalRounds = br.rounds.length;
    for (let r = 0; r < br.rounds.length; r++) {
      for (const bout of br.rounds[r]) {
        if (bout.id === boutId) {
          return {
            bracket: br,
            bout,
            roundLabel: getBoutRoundLabel(bout, totalRounds),
          };
        }
      }
    }
    for (const bout of [...(br.repechageA ?? []), ...(br.repechageB ?? [])]) {
      if (bout.id === boutId) {
        return {
          bracket: br,
          bout,
          roundLabel: bout.isRepechageBronze ? 'Bronze Medal Match' : 'Repechage',
        };
      }
    }
  }
  return null;
}

function getAgeSortWeight(divisionName: string): number {
  const lower = divisionName.toLowerCase();
  if (/sub[\s-]?junior|kids|u-?8|u-?10|8-9|6-7/.test(lower)) return 1;
  if (/youth|u-?12|10-11|12-13/.test(lower)) return 2;
  if (/cadet|14-15/.test(lower)) return 3;
  if (/junior|16-17/.test(lower)) return 4;
  if (/u-?21|18-20/.test(lower)) return 5;
  if (/senior|open|18\+|veteran|master/.test(lower)) return 6;
  return 4;
}

export function buildGalaQueueFromBrackets(
  brackets: Bracket[],
  mode: 'finals' | 'finals-bronze' | 'semis-finals',
  existingQueue: GalaQueueItem[] = [],
): GalaQueueItem[] {
  const existingMap = new Map(existingQueue.map((item) => [item.boutId, item]));
  const collected: GalaQueueItem[] = [];

  for (const br of brackets) {
    const totalRounds = br.rounds.length;
    if (totalRounds === 0) continue;

    // 1. Repechage bronze matches
    if (mode === 'finals-bronze' || mode === 'semis-finals') {
      for (const bout of [...(br.repechageA ?? []), ...(br.repechageB ?? [])]) {
        if (!bout.isBye && bout.isRepechageBronze) {
          const prev = existingMap.get(bout.id);
          collected.push({
            boutId: bout.id,
            bracketId: br.id,
            divisionName: br.divisionName,
            discipline: br.discipline,
            roundLabel: 'Bronze Medal Match',
            order: 0,
            featured: prev?.featured ?? false,
            notes: prev?.notes,
            walkoutTag: prev?.walkoutTag,
          });
        }
      }
    }

    // 2. Main bracket rounds
    for (let r = 0; r < totalRounds; r++) {
      const roundBouts = br.rounds[r];
      const isFinalRound = r === totalRounds - 1;
      const isSemiRound = totalRounds >= 2 && r === totalRounds - 2;

      for (const bout of roundBouts) {
        if (bout.isBye) continue;
        const isBronze = Boolean(bout.isThirdPlace);
        const isGoldFinal = isFinalRound && !isBronze;

        const include =
          (mode === 'finals' && isGoldFinal) ||
          (mode === 'finals-bronze' && (isGoldFinal || isBronze)) ||
          (mode === 'semis-finals' && (isGoldFinal || isBronze || isSemiRound));

        if (!include) continue;
        const prev = existingMap.get(bout.id);
        collected.push({
          boutId: bout.id,
          bracketId: br.id,
          divisionName: br.divisionName,
          discipline: br.discipline,
          roundLabel: getBoutRoundLabel(bout, totalRounds),
          order: 0,
          featured: prev?.featured ?? isGoldFinal,
          notes: prev?.notes,
          walkoutTag: prev?.walkoutTag,
        });
      }
    }
  }

  // Sort for dramatic gala pacing: Bronze -> Finals, Kata before Kumite, Cadet -> Senior
  collected.sort((a, b) => {
    const aFinal = /finals?$/i.test(a.roundLabel) && !/semi|quarter/i.test(a.roundLabel) ? 2 : /bronze|3rd/i.test(a.roundLabel) ? 1 : 0;
    const bFinal = /finals?$/i.test(b.roundLabel) && !/semi|quarter/i.test(b.roundLabel) ? 2 : /bronze|3rd/i.test(b.roundLabel) ? 1 : 0;
    if (aFinal !== bFinal) return aFinal - bFinal;
    const aDisc = a.discipline === 'kata' ? 0 : 1;
    const bDisc = b.discipline === 'kata' ? 0 : 1;
    if (aDisc !== bDisc) return aDisc - bDisc;
    const aAge = getAgeSortWeight(a.divisionName);
    const bAge = getAgeSortWeight(b.divisionName);
    if (aAge !== bAge) return aAge - bAge;
    return a.divisionName.localeCompare(b.divisionName);
  });

  return collected.map((item, idx) => ({ ...item, order: idx + 1 }));
}

export function computeScheduledSlotTime(
  galaStartTime: string,
  indexZeroBased: number,
  avgBoutMinutes: number,
): string {
  const [hStr, mStr] = galaStartTime.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  const baseMins = (Number.isFinite(h) ? h : 17) * 60 + (Number.isFinite(m) ? m : 0);
  const total = (baseMins + indexZeroBased * avgBoutMinutes) % (24 * 60);
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function computeStageStats(brackets: Bracket[], config: GrandChampionshipConfig) {
  let totalBouts = 0;
  let completedBouts = 0;
  let prelimTotal = 0;
  let prelimDone = 0;
  let finalsTotal = 0;
  let finalsDone = 0;
  let readyPodiums = 0;

  for (const br of brackets) {
    const podium = computeBracketPodium(br);
    if (podium.gold) readyPodiums++;

    const totalRounds = br.rounds.length;
    for (let r = 0; r < totalRounds; r++) {
      const isFinal = r === totalRounds - 1;
      for (const bout of br.rounds[r]) {
        if (bout.isBye) continue;
        totalBouts++;
        if (bout.status === 'completed') completedBouts++;
        if (isFinal) {
          finalsTotal++;
          if (bout.status === 'completed') finalsDone++;
        } else {
          prelimTotal++;
          if (bout.status === 'completed') prelimDone++;
        }
      }
    }
    for (const bout of [...(br.repechageA ?? []), ...(br.repechageB ?? [])]) {
      if (bout.isBye) continue;
      totalBouts++;
      prelimTotal++;
      if (bout.status === 'completed') {
        completedBouts++;
        prelimDone++;
      }
    }
  }

  return {
    totalBouts,
    completedBouts,
    prelimTotal,
    prelimDone,
    finalsTotal,
    finalsDone,
    readyPodiums,
    presentedCount: config.presentedBracketIds.filter((id) =>
      brackets.some((br) => br.id === id),
    ).length,
    queueCount: config.queue.length,
    progressPct: totalBouts > 0 ? Math.round((completedBouts / totalBouts) * 100) : 0,
  };
}

export function buildMcWalkoutScript(
  item: GalaQueueItem,
  bout: Bout,
  centerRingName: string,
): string {
  const aka = bout.aka?.name ?? 'Red Corner';
  const akaDojo = bout.aka?.dojo ? ` from ${bout.aka.dojo}` : '';
  const ao = bout.ao?.name ?? 'Blue Corner';
  const aoDojo = bout.ao?.dojo ? ` from ${bout.ao.dojo}` : '';
  return `Ladies and gentlemen, welcome to ${centerRingName} for the ${item.divisionName} — ${item.roundLabel}! In the Red Corner, AKA: ${aka}${akaDojo}. And in the Blue Corner, AO: ${ao}${aoDojo}. Officials, please take your positions!`;
}
