import { openSqliteDatabase } from './sqliteAdapter.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  Athlete,
  AthleteDiscipline,
  Bout,
  BoutCompetitor,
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
  KataSideScore,
  ManualBoutEditPayload,
  PodiumSlots,
  SecurityStatus,
  TournamentState,
} from '../src/types.ts';
import {
  analyzeKataPoolStandings,
  assignKataDivision,
  assignKumiteDivision,
  buildDojoSeparatedRound1,
  buildRandomRound1,
  calcKataTotal,
  resolveKataOutcome,
  WKF_STANDARD_DIVISIONS,
} from '../src/utils/tournament.ts';

const DATA_DIR = process.env.KAAI_DATA_DIR
  ? path.resolve(process.env.KAAI_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'tournament.db');
const db = openSqliteDatabase(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function getServerStats(): { athletes: number; brackets: number; divisions: number } {
  const a = db.prepare('SELECT COUNT(*) as cnt FROM athletes').get() as { cnt: number };
  const br = db.prepare('SELECT COUNT(*) as cnt FROM brackets').get() as { cnt: number };
  const d = db.prepare('SELECT COUNT(*) as cnt FROM divisions').get() as { cnt: number };
  return {
    athletes: Number(a?.cnt ?? 0),
    brackets: Number(br?.cnt ?? 0),
    divisions: Number(d?.cnt ?? 0),
  };
}

function uid(): string {
  return '_' + crypto.randomBytes(6).toString('hex');
}

function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS divisions (
      id TEXT PRIMARY KEY,
      discipline TEXT NOT NULL CHECK (discipline IN ('kata', 'kumite')),
      name TEXT NOT NULL,
      gender TEXT NOT NULL CHECK (gender IN ('Male', 'Female')),
      min_age INTEGER NOT NULL,
      max_age INTEGER NOT NULL,
      max_weight REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS athletes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      dob TEXT NOT NULL,
      gender TEXT NOT NULL CHECK (gender IN ('Male', 'Female')),
      weight REAL NOT NULL,
      dojo TEXT NOT NULL,
      discipline TEXT NOT NULL CHECK (discipline IN ('Kata', 'Kumite', 'Both')),
      kata_division TEXT NOT NULL,
      kumite_division TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS brackets (
      id TEXT PRIMARY KEY,
      discipline TEXT NOT NULL CHECK (discipline IN ('kata', 'kumite')),
      division_name TEXT NOT NULL,
      athlete_count INTEGER NOT NULL,
      bout_count INTEGER NOT NULL,
      champion_id TEXT,
      champion_name TEXT,
      champion_dojo TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bouts (
      id TEXT PRIMARY KEY,
      bracket_id TEXT NOT NULL REFERENCES brackets(id) ON DELETE CASCADE,
      round INTEGER NOT NULL,
      slot_index INTEGER NOT NULL,
      bout_number INTEGER NOT NULL,
      aka_id TEXT,
      aka_name TEXT,
      aka_dojo TEXT,
      ao_id TEXT,
      ao_name TEXT,
      ao_dojo TEXT,
      winner_id TEXT,
      winner_name TEXT,
      winner_dojo TEXT,
      win_reason TEXT,
      is_bye INTEGER NOT NULL DEFAULT 0,
      aka_score INTEGER NOT NULL DEFAULT 0,
      ao_score INTEGER NOT NULL DEFAULT 0,
      aka_penalties INTEGER NOT NULL DEFAULT 0,
      ao_penalties INTEGER NOT NULL DEFAULT 0,
      aka_senshu INTEGER NOT NULL DEFAULT 0,
      ao_senshu INTEGER NOT NULL DEFAULT 0,
      duration_seconds INTEGER NOT NULL DEFAULT 120,
      remaining_seconds INTEGER NOT NULL DEFAULT 120,
      point_gap INTEGER NOT NULL DEFAULT 8,
      atoshi_baraku_seconds INTEGER NOT NULL DEFAULT 15,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
      is_third_place INTEGER NOT NULL DEFAULT 0,
      tie_break_round INTEGER NOT NULL DEFAULT 1,
      aka_ippons INTEGER NOT NULL DEFAULT 0,
      ao_ippons INTEGER NOT NULL DEFAULT 0,
      timeline_json TEXT,
      official_signoff_json TEXT
    );

    CREATE TABLE IF NOT EXISTS kata_scores (
      id TEXT PRIMARY KEY,
      bout_id TEXT NOT NULL REFERENCES bouts(id) ON DELETE CASCADE,
      side TEXT NOT NULL CHECK (side IN ('aka', 'ao')),
      judge_scores TEXT NOT NULL,
      total_score REAL NOT NULL DEFAULT 0,
      UNIQUE(bout_id, side)
    );
  `);

  const boutCols = db.prepare('PRAGMA table_info(bouts)').all() as Array<{ name: string }>;
  const colNames = new Set(boutCols.map((c) => c.name));
  if (!colNames.has('point_gap')) {
    db.exec('ALTER TABLE bouts ADD COLUMN point_gap INTEGER NOT NULL DEFAULT 8');
  }
  if (!colNames.has('atoshi_baraku_seconds')) {
    db.exec('ALTER TABLE bouts ADD COLUMN atoshi_baraku_seconds INTEGER NOT NULL DEFAULT 15');
  }
  if (!colNames.has('is_third_place')) {
    db.exec('ALTER TABLE bouts ADD COLUMN is_third_place INTEGER NOT NULL DEFAULT 0');
  }
  if (!colNames.has('tie_break_round')) {
    db.exec('ALTER TABLE bouts ADD COLUMN tie_break_round INTEGER NOT NULL DEFAULT 1');
  }
  if (!colNames.has('aka_ippons')) {
    db.exec('ALTER TABLE bouts ADD COLUMN aka_ippons INTEGER NOT NULL DEFAULT 0');
  }
  if (!colNames.has('ao_ippons')) {
    db.exec('ALTER TABLE bouts ADD COLUMN ao_ippons INTEGER NOT NULL DEFAULT 0');
  }
  if (!colNames.has('timeline_json')) {
    db.exec('ALTER TABLE bouts ADD COLUMN timeline_json TEXT');
  }
  if (!colNames.has('official_signoff_json')) {
    db.exec('ALTER TABLE bouts ADD COLUMN official_signoff_json TEXT');
  }

  const bracketCols = db.prepare('PRAGMA table_info(brackets)').all() as Array<{ name: string }>;
  const bracketColNames = new Set(bracketCols.map((c) => c.name));
  if (!bracketColNames.has('podium_overrides')) {
    db.exec('ALTER TABLE brackets ADD COLUMN podium_overrides TEXT');
  }
  if (!bracketColNames.has('kata_pool_scores')) {
    db.exec('ALTER TABLE brackets ADD COLUMN kata_pool_scores TEXT');
  }
  if (!bracketColNames.has('kata_mode')) {
    db.exec('ALTER TABLE brackets ADD COLUMN kata_mode TEXT');
  }
  if (!bracketColNames.has('tatami')) {
    db.exec('ALTER TABLE brackets ADD COLUMN tatami TEXT');
  }

  const athleteCols = db.prepare('PRAGMA table_info(athletes)').all() as Array<{ name: string }>;
  const athleteColNames = new Set(athleteCols.map((c) => c.name));
  if (!athleteColNames.has('checked_in')) {
    db.exec('ALTER TABLE athletes ADD COLUMN checked_in INTEGER NOT NULL DEFAULT 0');
  }
  if (!athleteColNames.has('checked_in_at')) {
    db.exec('ALTER TABLE athletes ADD COLUMN checked_in_at TEXT');
  }

  const seededRow = db.prepare('SELECT value FROM meta WHERE key = ?').get('initial_wkf_seeded') as
    | { value: string }
    | undefined;
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM divisions').get() as { cnt: number };

  if (!seededRow && countRow.cnt === 0) {
    loadWkfDivisionsInternal(false);
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('initial_wkf_seeded', '1');
  }
}

function mapDivisionRow(row: Record<string, unknown>): Division {
  return {
    id: String(row.id),
    discipline: row.discipline as DivisionDiscipline,
    name: String(row.name),
    gender: row.gender as Gender,
    minAge: Number(row.min_age),
    maxAge: Number(row.max_age),
    maxWeight: Number(row.max_weight),
    createdAt: String(row.created_at),
  };
}

function mapAthleteRow(row: Record<string, unknown>): Athlete {
  return {
    id: String(row.id),
    name: String(row.name),
    dob: String(row.dob),
    gender: row.gender as Gender,
    weight: Number(row.weight),
    dojo: String(row.dojo),
    discipline: row.discipline as AthleteDiscipline,
    kataDivision: String(row.kata_division),
    kumiteDivision: String(row.kumite_division),
    checkedIn: Number(row.checked_in ?? 0) === 1,
    checkedInAt: row.checked_in_at ? String(row.checked_in_at) : null,
    createdAt: String(row.created_at),
  };
}

function getAllDivisions(): { kataDivisions: Division[]; kumiteDivisions: Division[] } {
  const rows = db
    .prepare('SELECT * FROM divisions ORDER BY min_age ASC, gender ASC, max_weight ASC, name ASC')
    .all() as Record<string, unknown>[];
  const all = rows.map(mapDivisionRow);
  return {
    kataDivisions: all.filter((d) => d.discipline === 'kata'),
    kumiteDivisions: all.filter((d) => d.discipline === 'kumite'),
  };
}

const META_AGE_CUTOFF_DATE = 'age_cutoff_date';

export function getAgeCutoffDate(): string {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_AGE_CUTOFF_DATE) as
    | { value: string }
    | undefined;
  return row?.value ? String(row.value) : '';
}

export function setAgeCutoffDate(cutoffDate: string): string {
  const clean = (cutoffDate ?? '').trim();
  if (clean) {
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(
      META_AGE_CUTOFF_DATE,
      clean,
    );
  } else {
    db.prepare('DELETE FROM meta WHERE key = ?').run(META_AGE_CUTOFF_DATE);
  }
  recalculateAllAthleteDivisions();
  return clean;
}

function recalculateAllAthleteDivisions(): void {
  const { kataDivisions, kumiteDivisions } = getAllDivisions();
  const cutoffDate = getAgeCutoffDate();
  const athletes = db.prepare('SELECT * FROM athletes').all() as Record<string, unknown>[];
  const updateStmt = db.prepare(
    'UPDATE athletes SET kata_division = ?, kumite_division = ? WHERE id = ?',
  );

  const tx = db.transaction(() => {
    for (const row of athletes) {
      const a = mapAthleteRow(row);
      const kataDiv =
        a.discipline === 'Kumite'
          ? '—'
          : assignKataDivision(a.gender, a.dob, kataDivisions, cutoffDate);
      const kumiteDiv =
        a.discipline === 'Kata'
          ? '—'
          : assignKumiteDivision(a.gender, a.dob, a.weight, kumiteDivisions, cutoffDate);
      updateStmt.run(kataDiv, kumiteDiv, a.id);
    }
  });
  tx();
}

function loadWkfDivisionsInternal(clearExisting: boolean): void {
  const now = new Date().toISOString();
  const insertStmt = db.prepare(`
    INSERT INTO divisions (id, discipline, name, gender, min_age, max_age, max_weight, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    if (clearExisting) {
      db.prepare('DELETE FROM divisions').run();
    }
    const existing = db.prepare('SELECT discipline, name FROM divisions').all() as Array<{
      discipline: string;
      name: string;
    }>;
    const existingSet = new Set(existing.map((e) => `${e.discipline}|${e.name}`));

    for (const seed of WKF_STANDARD_DIVISIONS) {
      if (!existingSet.has(`${seed.discipline}|${seed.name}`)) {
        insertStmt.run(
          uid(),
          seed.discipline,
          seed.name,
          seed.gender,
          seed.minAge,
          seed.maxAge,
          seed.maxWeight,
          now,
        );
      }
    }
  });

  tx();
  recalculateAllAthleteDivisions();
}

export function getFullState(): TournamentState {
  const { kataDivisions, kumiteDivisions } = getAllDivisions();
  const athleteRows = db
    .prepare('SELECT * FROM athletes ORDER BY created_at ASC, name ASC')
    .all() as Record<string, unknown>[];
  const athletes = athleteRows.map(mapAthleteRow);

  const bracketRows = db
    .prepare('SELECT * FROM brackets ORDER BY discipline ASC, division_name ASC')
    .all() as Record<string, unknown>[];
  const boutRows = db
    .prepare('SELECT * FROM bouts ORDER BY round ASC, slot_index ASC')
    .all() as Record<string, unknown>[];
  const kataScoreRows = db.prepare('SELECT * FROM kata_scores').all() as Record<string, unknown>[];

  const kataByBout = new Map<string, { aka?: KataSideScore; ao?: KataSideScore }>();
  for (const ks of kataScoreRows) {
    const boutId = String(ks.bout_id);
    const side = String(ks.side) as BoutSide;
    const entry = kataByBout.get(boutId) ?? {};
    let parsedScores: Array<number | null> = Array(5).fill(null);
    try {
      const raw = JSON.parse(String(ks.judge_scores)) as Array<number | null>;
      parsedScores = Array.from({ length: 5 }, (_, i) => raw[i] ?? null);
    } catch {
      parsedScores = Array(5).fill(null);
    }
    entry[side] = {
      judgeScores: parsedScores,
      totalScore: Number(ks.total_score),
    };
    kataByBout.set(boutId, entry);
  }

  const boutsByBracket = new Map<string, Bout[]>();
  for (const row of boutRows) {
    const boutId = String(row.id);
    const bracketId = String(row.bracket_id);
    const ksEntry = kataByBout.get(boutId);

    const aka: BoutCompetitor | null = row.aka_name
      ? {
          id: String(row.aka_id ?? ''),
          name: String(row.aka_name),
          dojo: String(row.aka_dojo ?? ''),
        }
      : null;

    const isBye = Number(row.is_bye) === 1;
    const ao: BoutCompetitor | null = isBye
      ? { id: 'BYE', name: 'BYE', dojo: '', isBye: true }
      : row.ao_name
        ? {
            id: String(row.ao_id ?? ''),
            name: String(row.ao_name),
            dojo: String(row.ao_dojo ?? ''),
          }
        : null;

    const winner: BoutCompetitor | null = row.winner_name
      ? {
          id: String(row.winner_id ?? ''),
          name: String(row.winner_name),
          dojo: String(row.winner_dojo ?? ''),
        }
      : null;

    let parsedTimeline: BoutTimelineEntry[] | undefined;
    if (row.timeline_json) {
      try {
        const raw = JSON.parse(String(row.timeline_json));
        if (Array.isArray(raw)) parsedTimeline = raw as BoutTimelineEntry[];
      } catch {
        parsedTimeline = undefined;
      }
    }

    let parsedSignOff: BoutSignOff | null = null;
    if (row.official_signoff_json) {
      try {
        parsedSignOff = JSON.parse(String(row.official_signoff_json)) as BoutSignOff;
      } catch {
        parsedSignOff = null;
      }
    }

    const bout: Bout = {
      id: boutId,
      bracketId,
      round: Number(row.round),
      slotIndex: Number(row.slot_index),
      number: Number(row.bout_number),
      aka,
      ao,
      winner,
      winReason: row.win_reason ? String(row.win_reason) : null,
      isBye,
      akaScore: Number(row.aka_score),
      aoScore: Number(row.ao_score),
      akaPenalties: Number(row.aka_penalties),
      aoPenalties: Number(row.ao_penalties),
      akaSenshu: Number(row.aka_senshu) === 1,
      aoSenshu: Number(row.ao_senshu) === 1,
      durationSeconds: Number(row.duration_seconds),
      remainingSeconds: Number(row.remaining_seconds),
      pointGap: row.point_gap !== undefined ? Number(row.point_gap) : 8,
      atoshiBarakuSeconds:
        row.atoshi_baraku_seconds !== undefined ? Number(row.atoshi_baraku_seconds) : 15,
      status: String(row.status) as BoutStatus,
      isThirdPlace: Number(row.is_third_place ?? 0) === 1,
      tieBreakRound: row.tie_break_round !== undefined ? Number(row.tie_break_round) : 1,
      akaIppons: row.aka_ippons !== undefined ? Number(row.aka_ippons) : 0,
      aoIppons: row.ao_ippons !== undefined ? Number(row.ao_ippons) : 0,
      kataScores: ksEntry
        ? {
            aka: ksEntry.aka ?? { judgeScores: Array(5).fill(null), totalScore: 0 },
            ao: ksEntry.ao ?? { judgeScores: Array(5).fill(null), totalScore: 0 },
          }
        : undefined,
      timeline: parsedTimeline,
      officialSignOff: parsedSignOff,
    };

    const list = boutsByBracket.get(bracketId) ?? [];
    list.push(bout);
    boutsByBracket.set(bracketId, list);
  }

  const brackets: Bracket[] = bracketRows.map((br) => {
    const bracketId = String(br.id);
    const flatBouts = boutsByBracket.get(bracketId) ?? [];
    const roundsMap = new Map<number, Bout[]>();
    for (const bout of flatBouts) {
      const rList = roundsMap.get(bout.round) ?? [];
      rList.push(bout);
      roundsMap.set(bout.round, rList);
    }
    const rounds = Array.from(roundsMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, list]) => list.sort((x, y) => x.slotIndex - y.slotIndex));

    const champion: BoutCompetitor | null = br.champion_name
      ? {
          id: String(br.champion_id ?? ''),
          name: String(br.champion_name),
          dojo: String(br.champion_dojo ?? ''),
        }
      : null;

    let podiumOverrides: PodiumSlots | undefined;
    if (br.podium_overrides) {
      try {
        podiumOverrides = JSON.parse(String(br.podium_overrides)) as PodiumSlots;
      } catch {
        podiumOverrides = undefined;
      }
    }

    let kataPoolScores: Record<string, KataPoolScoreEntry> | undefined;
    if (br.kata_pool_scores) {
      try {
        kataPoolScores = JSON.parse(String(br.kata_pool_scores)) as Record<
          string,
          KataPoolScoreEntry
        >;
      } catch {
        kataPoolScores = undefined;
      }
    }

    const rawMode = br.kata_mode ? String(br.kata_mode) : null;
    const kataMode: KataJudgingMode | undefined =
      br.discipline === 'kata'
        ? rawMode === 'points' || rawMode === 'flags' || rawMode === 'pool'
          ? rawMode
          : 'pool'
        : undefined;

    return {
      id: bracketId,
      discipline: br.discipline as DivisionDiscipline,
      divisionName: String(br.division_name),
      athleteCount: Number(br.athlete_count),
      boutCount: Number(br.bout_count),
      champion,
      podiumOverrides,
      kataPoolScores,
      kataMode,
      tatami: br.tatami ? String(br.tatami) : null,
      rounds,
      createdAt: String(br.created_at),
    };
  });

  return {
    kataDivisions,
    kumiteDivisions,
    athletes,
    brackets,
    ageCutoffDate: getAgeCutoffDate(),
  };
}

export function createDivision(input: {
  discipline: DivisionDiscipline;
  name: string;
  gender: Gender;
  minAge: number;
  maxAge: number;
  maxWeight: number;
}): Division {
  const id = uid();
  const now = new Date().toISOString();
  const maxWeight = input.discipline === 'kumite' ? input.maxWeight : 0;
  db.prepare(
    `INSERT INTO divisions (id, discipline, name, gender, min_age, max_age, max_weight, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, input.discipline, input.name.trim(), input.gender, input.minAge, input.maxAge, maxWeight, now);

  recalculateAllAthleteDivisions();
  const row = db.prepare('SELECT * FROM divisions WHERE id = ?').get(id) as Record<string, unknown>;
  return mapDivisionRow(row);
}

export function updateDivision(
  id: string,
  input: {
    discipline: DivisionDiscipline;
    name: string;
    gender: Gender;
    minAge: number;
    maxAge: number;
    maxWeight: number;
  },
): Division | null {
  const existing = db.prepare('SELECT * FROM divisions WHERE id = ?').get(id);
  if (!existing) return null;

  const maxWeight = input.discipline === 'kumite' ? input.maxWeight : 0;
  db.prepare(
    `UPDATE divisions SET discipline = ?, name = ?, gender = ?, min_age = ?, max_age = ?, max_weight = ? WHERE id = ?`,
  ).run(input.discipline, input.name.trim(), input.gender, input.minAge, input.maxAge, maxWeight, id);

  recalculateAllAthleteDivisions();
  const row = db.prepare('SELECT * FROM divisions WHERE id = ?').get(id) as Record<string, unknown>;
  return mapDivisionRow(row);
}

export function deleteDivision(id: string): boolean {
  const info = db.prepare('DELETE FROM divisions WHERE id = ?').run(id);
  if (info.changes > 0) {
    recalculateAllAthleteDivisions();
    return true;
  }
  return false;
}

export function loadWkfDivisions(replaceExisting = false): void {
  loadWkfDivisionsInternal(replaceExisting);
}

export function clearAllDivisions(): void {
  db.prepare('DELETE FROM divisions').run();
  recalculateAllAthleteDivisions();
}

export function createAthlete(input: BulkAthleteInput): Athlete {
  const { kataDivisions, kumiteDivisions } = getAllDivisions();
  const cutoffDate = getAgeCutoffDate();
  const id = uid();
  const now = new Date().toISOString();
  const kataDiv =
    input.discipline === 'Kumite'
      ? '—'
      : assignKataDivision(input.gender, input.dob, kataDivisions, cutoffDate);
  const kumiteDiv =
    input.discipline === 'Kata'
      ? '—'
      : assignKumiteDivision(input.gender, input.dob, input.weight, kumiteDivisions, cutoffDate);

  db.prepare(
    `INSERT INTO athletes (id, name, dob, gender, weight, dojo, discipline, kata_division, kumite_division, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.name.trim(),
    input.dob,
    input.gender,
    input.weight,
    input.dojo.trim(),
    input.discipline,
    kataDiv,
    kumiteDiv,
    now,
  );

  const row = db.prepare('SELECT * FROM athletes WHERE id = ?').get(id) as Record<string, unknown>;
  return mapAthleteRow(row);
}

export function updateAthlete(id: string, input: BulkAthleteInput): Athlete | null {
  const existing = db.prepare('SELECT * FROM athletes WHERE id = ?').get(id);
  if (!existing) return null;

  const { kataDivisions, kumiteDivisions } = getAllDivisions();
  const cutoffDate = getAgeCutoffDate();
  const kataDiv =
    input.discipline === 'Kumite'
      ? '—'
      : assignKataDivision(input.gender, input.dob, kataDivisions, cutoffDate);
  const kumiteDiv =
    input.discipline === 'Kata'
      ? '—'
      : assignKumiteDivision(input.gender, input.dob, input.weight, kumiteDivisions, cutoffDate);

  db.prepare(
    `UPDATE athletes
     SET name = ?, dob = ?, gender = ?, weight = ?, dojo = ?, discipline = ?, kata_division = ?, kumite_division = ?
     WHERE id = ?`,
  ).run(
    input.name.trim(),
    input.dob,
    input.gender,
    input.weight,
    input.dojo.trim(),
    input.discipline,
    kataDiv,
    kumiteDiv,
    id,
  );

  const row = db.prepare('SELECT * FROM athletes WHERE id = ?').get(id) as Record<string, unknown>;
  return mapAthleteRow(row);
}

export function bulkCreateAthletes(items: BulkAthleteInput[]): Athlete[] {
  const { kataDivisions, kumiteDivisions } = getAllDivisions();
  const cutoffDate = getAgeCutoffDate();
  const now = new Date().toISOString();
  const insertStmt = db.prepare(
    `INSERT INTO athletes (id, name, dob, gender, weight, dojo, discipline, kata_division, kumite_division, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  const created: Athlete[] = [];
  const tx = db.transaction(() => {
    for (const item of items) {
      const id = uid();
      const kataDiv =
        item.discipline === 'Kumite'
          ? '—'
          : assignKataDivision(item.gender, item.dob, kataDivisions, cutoffDate);
      const kumiteDiv =
        item.discipline === 'Kata'
          ? '—'
          : assignKumiteDivision(item.gender, item.dob, item.weight, kumiteDivisions, cutoffDate);

      insertStmt.run(
        id,
        item.name.trim(),
        item.dob,
        item.gender,
        item.weight,
        item.dojo.trim(),
        item.discipline,
        kataDiv,
        kumiteDiv,
        now,
      );

      created.push({
        id,
        name: item.name.trim(),
        dob: item.dob,
        gender: item.gender,
        weight: item.weight,
        dojo: item.dojo.trim(),
        discipline: item.discipline,
        kataDivision: kataDiv,
        kumiteDivision: kumiteDiv,
        createdAt: now,
      });
    }
  });
  tx();
  return created;
}

export function deleteAthlete(id: string): boolean {
  const info = db.prepare('DELETE FROM athletes WHERE id = ?').run(id);
  return info.changes > 0;
}

export function clearAllAthletes(): void {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM kata_scores').run();
    db.prepare('DELETE FROM bouts').run();
    db.prepare('DELETE FROM brackets').run();
    db.prepare('DELETE FROM athletes').run();
  });
  tx();
}



export function generateBrackets(options?: {
  defaultKataMode?: KataJudgingMode;
  defaultKumiteDurationSec?: number;
  defaultKumitePointGap?: number;
  sameDojoSeparationEnabled?: boolean;
  repechageEnabled?: boolean;
  categoryRepechageOverrides?: Record<string, boolean>;
  categoryKataModeOverrides?: Record<string, KataJudgingMode>;
}): { bracketCount: number; totalBouts: number } {
  const defaultKataMode: KataJudgingMode =
    options?.defaultKataMode === 'points' || options?.defaultKataMode === 'flags'
      ? options.defaultKataMode
      : 'pool';
  const defaultDur =
    typeof options?.defaultKumiteDurationSec === 'number' &&
    options.defaultKumiteDurationSec >= 30 &&
    options.defaultKumiteDurationSec <= 600
      ? Math.round(options.defaultKumiteDurationSec)
      : 120;
  const defaultGap =
    typeof options?.defaultKumitePointGap === 'number' &&
    options.defaultKumitePointGap >= 4 &&
    options.defaultKumitePointGap <= 20
      ? Math.round(options.defaultKumitePointGap)
      : 8;
  const useSameDojoSeparation = Boolean(options?.sameDojoSeparationEnabled);

  recalculateAllAthleteDivisions();
  const athleteRows = db.prepare('SELECT * FROM athletes').all() as Record<string, unknown>[];
  const athletes = athleteRows.map(mapAthleteRow);

  const grouped: Record<string, Athlete[]> = {};
  for (const a of athletes) {
    if (a.discipline === 'Kata' || a.discipline === 'Both') {
      if (a.kataDivision !== 'No Division' && a.kataDivision !== 'Unknown' && a.kataDivision !== '—') {
        const key = `kata|${a.kataDivision}`;
        (grouped[key] ??= []).push(a);
      }
    }
    if (a.discipline === 'Kumite' || a.discipline === 'Both') {
      if (
        a.kumiteDivision !== 'No Division' &&
        a.kumiteDivision !== 'Unknown' &&
        a.kumiteDivision !== '—'
      ) {
        const key = `kumite|${a.kumiteDivision}`;
        (grouped[key] ??= []).push(a);
      }
    }
  }

  let boutCounter = 1;
  let bracketCount = 0;
  let totalBouts = 0;
  const now = new Date().toISOString();

  const insertBracket = db.prepare(`
    INSERT INTO brackets (id, discipline, division_name, athlete_count, bout_count, champion_id, champion_name, champion_dojo, kata_mode, created_at)
    VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)
  `);

  const insertBout = db.prepare(`
    INSERT INTO bouts (
      id, bracket_id, round, slot_index, bout_number,
      aka_id, aka_name, aka_dojo,
      ao_id, ao_name, ao_dojo,
      winner_id, winner_name, winner_dojo, win_reason,
      is_bye, aka_score, ao_score, aka_penalties, ao_penalties,
      aka_senshu, ao_senshu, duration_seconds, remaining_seconds, point_gap, status, is_third_place
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, ?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM kata_scores').run();
    db.prepare('DELETE FROM bouts').run();
    db.prepare('DELETE FROM brackets').run();

    const keys = Object.keys(grouped).sort();
    for (const key of keys) {
      const divAthletes = grouped[key];
      if (divAthletes.length < 2) continue;

      const [discipline, divisionName] = key.split('|') as [DivisionDiscipline, string];
      const bracketSize = Math.pow(2, Math.ceil(Math.log2(divAthletes.length)));
      const separatedSlots = useSameDojoSeparation
        ? buildDojoSeparatedRound1(divAthletes)
        : buildRandomRound1(divAthletes);

      const bracketId = uid();

      type DraftBout = {
        id: string;
        round: number;
        slotIndex: number;
        boutNumber: number;
        aka: Athlete | null;
        ao: Athlete | null;
        winner: Athlete | null;
        winReason: string | null;
        isBye: boolean;
        status: BoutStatus;
        isThirdPlace: boolean;
      };

      const rounds: DraftBout[][] = [];
      const round1: DraftBout[] = [];
      let bracketBoutCount = 0;

      for (let i = 0; i < separatedSlots.length; i++) {
        const slot = separatedSlots[i];
        if (slot.isBye || !slot.ao) {
          round1.push({
            id: uid(),
            round: 1,
            slotIndex: i,
            boutNumber: boutCounter++,
            aka: slot.aka,
            ao: null,
            winner: slot.aka,
            winReason: 'BYE',
            isBye: true,
            status: 'completed',
            isThirdPlace: false,
          });
        } else {
          round1.push({
            id: uid(),
            round: 1,
            slotIndex: i,
            boutNumber: boutCounter++,
            aka: slot.aka,
            ao: slot.ao,
            winner: null,
            winReason: null,
            isBye: false,
            status: 'pending',
            isThirdPlace: false,
          });
          bracketBoutCount++;
        }
      }
      rounds.push(round1);

      let lastRoundSize = bracketSize / 2;
      while (lastRoundSize > 1) {
        const nextRoundSize = lastRoundSize / 2;
        const roundNum = rounds.length + 1;
        const nextRound: DraftBout[] = [];
        if (nextRoundSize === 1 && divAthletes.length >= 4) {
          // Schedule 3rd/4th Place match before the Championship Final
          const bronzeNumber = boutCounter++;
          const finalNumber = boutCounter++;
          nextRound.push({
            id: uid(),
            round: roundNum,
            slotIndex: 0,
            boutNumber: finalNumber,
            aka: null,
            ao: null,
            winner: null,
            winReason: null,
            isBye: false,
            status: 'pending',
            isThirdPlace: false,
          });
          nextRound.push({
            id: uid(),
            round: roundNum,
            slotIndex: 1,
            boutNumber: bronzeNumber,
            aka: null,
            ao: null,
            winner: null,
            winReason: null,
            isBye: false,
            status: 'pending',
            isThirdPlace: true,
          });
          bracketBoutCount += 2;
        } else {
          for (let i = 0; i < nextRoundSize; i++) {
            nextRound.push({
              id: uid(),
              round: roundNum,
              slotIndex: i,
              boutNumber: boutCounter++,
              aka: null,
              ao: null,
              winner: null,
              winReason: null,
              isBye: false,
              status: 'pending',
              isThirdPlace: false,
            });
            bracketBoutCount++;
          }
        }
        rounds.push(nextRound);
        lastRoundSize = nextRoundSize;
      }

      // Auto-advance Round 1 bye winners into Round 2
      if (rounds.length > 1) {
        round1.forEach((bout, idx) => {
          if (!bout.isBye || !bout.winner) return;
          const nextBout = rounds[1][Math.floor(idx / 2)];
          if (idx % 2 === 0) {
            nextBout.aka = bout.winner;
          } else {
            nextBout.ao = bout.winner;
          }
        });
      }

      const effectiveKataMode =
        discipline === 'kata'
          ? (options?.categoryKataModeOverrides?.[divisionName] ?? defaultKataMode)
          : null;

      insertBracket.run(
        bracketId,
        discipline,
        divisionName,
        divAthletes.length,
        bracketBoutCount,
        effectiveKataMode,
        now,
      );

      for (const r of rounds) {
        for (const b of r) {
          insertBout.run(
            b.id,
            bracketId,
            b.round,
            b.slotIndex,
            b.boutNumber,
            b.aka?.id ?? null,
            b.aka?.name ?? null,
            b.aka?.dojo ?? null,
            b.isBye ? 'BYE' : (b.ao?.id ?? null),
            b.isBye ? 'BYE' : (b.ao?.name ?? null),
            b.isBye ? '' : (b.ao?.dojo ?? null),
            b.winner?.id ?? null,
            b.winner?.name ?? null,
            b.winner?.dojo ?? null,
            b.winReason,
            b.isBye ? 1 : 0,
            defaultDur,
            defaultDur,
            defaultGap,
            b.status,
            b.isThirdPlace ? 1 : 0,
          );
        }
      }

      bracketCount++;
      totalBouts += bracketBoutCount;
    }
  });

  tx();
  return { bracketCount, totalBouts };
}

export function clearBrackets(): void {
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM kata_scores').run();
    db.prepare('DELETE FROM bouts').run();
    db.prepare('DELETE FROM brackets').run();
  });
  tx();
}

export function updateBoutScoreboardState(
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
  },
): boolean {
  const existing = db.prepare('SELECT * FROM bouts WHERE id = ?').get(boutId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return false;

  const akaScore = patch.akaScore ?? Number(existing.aka_score);
  const aoScore = patch.aoScore ?? Number(existing.ao_score);
  const akaPenalties = patch.akaPenalties ?? Number(existing.aka_penalties);
  const aoPenalties = patch.aoPenalties ?? Number(existing.ao_penalties);
  const akaSenshu =
    patch.akaSenshu !== undefined ? (patch.akaSenshu ? 1 : 0) : Number(existing.aka_senshu);
  const aoSenshu =
    patch.aoSenshu !== undefined ? (patch.aoSenshu ? 1 : 0) : Number(existing.ao_senshu);
  const durationSeconds = patch.durationSeconds ?? Number(existing.duration_seconds);
  const remainingSeconds = patch.remainingSeconds ?? Number(existing.remaining_seconds);
  const pointGap = patch.pointGap ?? Number(existing.point_gap ?? 8);
  const atoshiBarakuSeconds =
    patch.atoshiBarakuSeconds ?? Number(existing.atoshi_baraku_seconds ?? 15);
  const tieBreakRound = patch.tieBreakRound ?? Number(existing.tie_break_round ?? 1);
  const akaIppons = patch.akaIppons ?? Number(existing.aka_ippons ?? 0);
  const aoIppons = patch.aoIppons ?? Number(existing.ao_ippons ?? 0);
  const status = patch.status ?? String(existing.status);
  const timelineJson =
    patch.timeline !== undefined
      ? JSON.stringify(patch.timeline)
      : existing.timeline_json !== undefined && existing.timeline_json !== null
        ? String(existing.timeline_json)
        : null;
  const officialSignoffJson =
    patch.officialSignOff !== undefined
      ? patch.officialSignOff
        ? JSON.stringify(patch.officialSignOff)
        : null
      : existing.official_signoff_json !== undefined && existing.official_signoff_json !== null
        ? String(existing.official_signoff_json)
        : null;

  db.prepare(
    `UPDATE bouts SET
       aka_score = ?, ao_score = ?,
       aka_penalties = ?, ao_penalties = ?,
       aka_senshu = ?, ao_senshu = ?,
       duration_seconds = ?, remaining_seconds = ?,
       point_gap = ?, atoshi_baraku_seconds = ?,
       tie_break_round = ?, aka_ippons = ?, ao_ippons = ?,
       status = ?, timeline_json = ?, official_signoff_json = ?
     WHERE id = ?`,
  ).run(
    akaScore,
    aoScore,
    akaPenalties,
    aoPenalties,
    akaSenshu,
    aoSenshu,
    durationSeconds,
    remainingSeconds,
    pointGap,
    atoshiBarakuSeconds,
    tieBreakRound,
    akaIppons,
    aoIppons,
    status,
    timelineJson,
    officialSignoffJson,
    boutId,
  );
  return true;
}

export function recordBoutWinner(
  boutId: string,
  winnerColor: BoutSide,
  winReason = 'Decision',
): { ok: boolean; championName?: string; divisionName?: string } {
  const bout = db.prepare('SELECT * FROM bouts WHERE id = ?').get(boutId) as
    | Record<string, unknown>
    | undefined;
  if (!bout) return { ok: false };

  const bracketId = String(bout.bracket_id);
  const round = Number(bout.round);
  const slotIndex = Number(bout.slot_index);

  const winnerId = winnerColor === 'aka' ? bout.aka_id : bout.ao_id;
  const winnerName = winnerColor === 'aka' ? bout.aka_name : bout.ao_name;
  const winnerDojo = winnerColor === 'aka' ? bout.aka_dojo : bout.ao_dojo;

  if (!winnerName) return { ok: false };

  const bracket = db.prepare('SELECT * FROM brackets WHERE id = ?').get(bracketId) as
    | Record<string, unknown>
    | undefined;
  if (!bracket) return { ok: false };

  const maxRoundRow = db
    .prepare('SELECT MAX(round) as maxRound FROM bouts WHERE bracket_id = ?')
    .get(bracketId) as { maxRound: number };

  let championName: string | undefined;

  const isThirdPlace = Number(bout.is_third_place ?? 0) === 1;
  const loserId = winnerColor === 'aka' ? bout.ao_id : bout.aka_id;
  const loserName = winnerColor === 'aka' ? bout.ao_name : bout.aka_name;
  const loserDojo = winnerColor === 'aka' ? bout.ao_dojo : bout.aka_dojo;

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE bouts SET winner_id = ?, winner_name = ?, winner_dojo = ?, win_reason = ?, status = 'completed' WHERE id = ?`,
    ).run(winnerId ?? null, winnerName, winnerDojo ?? '', winReason, boutId);

    if (round >= maxRoundRow.maxRound) {
      if (!isThirdPlace) {
        db.prepare(
          `UPDATE brackets SET champion_id = ?, champion_name = ?, champion_dojo = ? WHERE id = ?`,
        ).run(winnerId ?? null, winnerName, winnerDojo ?? '', bracketId);
        championName = String(winnerName);
      }
    } else {
      const nextRound = round + 1;
      const nextSlotIndex = Math.floor(slotIndex / 2);
      const nextBout = db
        .prepare(
          'SELECT id FROM bouts WHERE bracket_id = ? AND round = ? AND slot_index = ? AND is_third_place = 0',
        )
        .get(bracketId, nextRound, nextSlotIndex) as { id: string } | undefined;
      if (nextBout) {
        if (slotIndex % 2 === 0) {
          db.prepare('UPDATE bouts SET aka_id = ?, aka_name = ?, aka_dojo = ? WHERE id = ?').run(
            winnerId ?? null,
            winnerName,
            winnerDojo ?? '',
            nextBout.id,
          );
        } else {
          db.prepare('UPDATE bouts SET ao_id = ?, ao_name = ?, ao_dojo = ? WHERE id = ?').run(
            winnerId ?? null,
            winnerName,
            winnerDojo ?? '',
            nextBout.id,
          );
        }
      }

      // Feed Semifinal loser into 3rd/4th Place determination bout when present
      if (nextRound === maxRoundRow.maxRound && loserName) {
        const thirdPlaceBout = db
          .prepare(
            'SELECT id, status FROM bouts WHERE bracket_id = ? AND round = ? AND is_third_place = 1',
          )
          .get(bracketId, nextRound) as { id: string; status: string } | undefined;
        if (thirdPlaceBout && thirdPlaceBout.status !== 'completed') {
          if (slotIndex % 2 === 0) {
            db.prepare('UPDATE bouts SET aka_id = ?, aka_name = ?, aka_dojo = ? WHERE id = ?').run(
              loserId ?? null,
              loserName,
              loserDojo ?? '',
              thirdPlaceBout.id,
            );
          } else {
            db.prepare('UPDATE bouts SET ao_id = ?, ao_name = ?, ao_dojo = ? WHERE id = ?').run(
              loserId ?? null,
              loserName,
              loserDojo ?? '',
              thirdPlaceBout.id,
            );
          }
        }
      }
    }
  });

  tx();
  return {
    ok: true,
    championName,
    divisionName: String(bracket.division_name),
  };
}

export function recordKataScores(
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
): {
  ok: boolean;
  error?: string;
  requiresRound2?: boolean;
  championName?: string;
  divisionName?: string;
} {
  const roundNum = options?.tieBreakRound && options.tieBreakRound >= 2 ? options.tieBreakRound : 1;
  const roundPrefix = roundNum >= 2 ? `R${roundNum} ` : '';

  // WKF Flag System (Red / Blue Flags)
  if (options?.judgingSystem === 'flags') {
    const akaFlags =
      options.flagScores?.aka ?? akaScores.filter((s) => s === 1).length;
    const aoFlags =
      options.flagScores?.ao ?? aoScores.filter((s) => s === 1).length;

    if (akaFlags === 0 && aoFlags === 0) {
      return { ok: false, error: 'Select the flags awarded by the judges.' };
    }
    if (akaFlags === aoFlags) {
      return {
        ok: false,
        error:
          'In WKF Flag Kata, an odd number of judges (3 or 5) must decide a majority winner without a tie.',
      };
    }

    const winnerSide: BoutSide = akaFlags > aoFlags ? 'aka' : 'ao';
    const winReason =
      options.winReason || `${roundPrefix}Kata Flags ${akaFlags} - ${aoFlags}`;

    const normalizedAka = Array.from({ length: 5 }, (_, i) => akaScores[i] ?? null);
    const normalizedAo = Array.from({ length: 5 }, (_, i) => aoScores[i] ?? null);

    const upsertKata = db.prepare(`
      INSERT INTO kata_scores (id, bout_id, side, judge_scores, total_score)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(bout_id, side) DO UPDATE SET
        judge_scores = excluded.judge_scores,
        total_score = excluded.total_score
    `);

    const tx = db.transaction(() => {
      upsertKata.run(uid(), boutId, 'aka', JSON.stringify(normalizedAka), akaFlags);
      upsertKata.run(uid(), boutId, 'ao', JSON.stringify(normalizedAo), aoFlags);
      db.prepare('UPDATE bouts SET tie_break_round = ? WHERE id = ?').run(roundNum, boutId);
    });
    tx();

    return recordBoutWinner(boutId, winnerSide, winReason);
  }

  // WKF Point Scoring System (Default: 5-Judge 0.0-10.0 with trimmed total)
  const normalizedAka = Array.from({ length: 5 }, (_, i) => akaScores[i] ?? null);
  const normalizedAo = Array.from({ length: 5 }, (_, i) => aoScores[i] ?? null);
  const resolution = resolveKataOutcome(normalizedAka, normalizedAo);

  if (resolution.akaTotal === 0 && resolution.aoTotal === 0) {
    return { ok: false, error: 'Enter at least 3 judge scores per athlete.' };
  }

  let winnerSide: BoutSide | null = resolution.winnerSide;
  let winReason = `Kata ${resolution.akaTotal.toFixed(1)} - ${resolution.aoTotal.toFixed(1)}`;

  if (resolution.requiresRound2) {
    if (options?.hanteiWinner === 'aka' || options?.hanteiWinner === 'ao') {
      winnerSide = options.hanteiWinner;
      winReason = `${roundPrefix}${winReason} · Hantei`;
    } else {
      return {
        ok: false,
        requiresRound2: true,
        error: 'All automatic tie-breakers are also tied. Run Round 2 (Tie-Break Kata) or decide by Hantei.',
      };
    }
  } else {
    winReason = resolution.tieBreakMethod
      ? `${roundPrefix}${winReason} (${resolution.tieBreakMethod})`
      : `${roundPrefix}${winReason}`;
  }

  if (!winnerSide) {
    return { ok: false, error: 'Unable to determine Kata bout winner.' };
  }

  const upsertKata = db.prepare(`
    INSERT INTO kata_scores (id, bout_id, side, judge_scores, total_score)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(bout_id, side) DO UPDATE SET
      judge_scores = excluded.judge_scores,
      total_score = excluded.total_score
  `);

  const tx = db.transaction(() => {
    upsertKata.run(uid(), boutId, 'aka', JSON.stringify(normalizedAka), resolution.akaTotal);
    upsertKata.run(uid(), boutId, 'ao', JSON.stringify(normalizedAo), resolution.aoTotal);
    db.prepare('UPDATE bouts SET tie_break_round = ? WHERE id = ?').run(roundNum, boutId);
  });
  tx();

  const result = recordBoutWinner(boutId, winnerSide, winReason);
  return result;
}

export function resetBout(boutId: string): boolean {
  const bout = db.prepare('SELECT * FROM bouts WHERE id = ?').get(boutId) as
    | Record<string, unknown>
    | undefined;
  if (!bout || Number(bout.is_bye) === 1) return false;

  const bracketId = String(bout.bracket_id);
  const round = Number(bout.round);
  const slotIndex = Number(bout.slot_index);
  const durationSeconds = Number(bout.duration_seconds) || 120;

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE bouts SET
        winner_id = NULL, winner_name = NULL, winner_dojo = NULL, win_reason = NULL,
        aka_score = 0, ao_score = 0,
        aka_penalties = 0, ao_penalties = 0,
        aka_senshu = 0, ao_senshu = 0,
        aka_ippons = 0, ao_ippons = 0,
        tie_break_round = 1,
        remaining_seconds = ?, status = 'pending',
        timeline_json = NULL, official_signoff_json = NULL
       WHERE id = ?`,
    ).run(durationSeconds, boutId);

    db.prepare('DELETE FROM kata_scores WHERE bout_id = ?').run(boutId);

    // Also clear if this bout's winner was placed in the next round (if next round hasn't been completed)
    const nextBout = db
      .prepare(
        'SELECT * FROM bouts WHERE bracket_id = ? AND round = ? AND slot_index = ? AND is_third_place = 0',
      )
      .get(bracketId, round + 1, Math.floor(slotIndex / 2)) as
      | Record<string, unknown>
      | undefined;

    if (nextBout && String(nextBout.status) !== 'completed') {
      if (slotIndex % 2 === 0) {
        db.prepare('UPDATE bouts SET aka_id = NULL, aka_name = NULL, aka_dojo = NULL WHERE id = ?').run(
          nextBout.id,
        );
      } else {
        db.prepare('UPDATE bouts SET ao_id = NULL, ao_name = NULL, ao_dojo = NULL WHERE id = ?').run(
          nextBout.id,
        );
      }
    }

    const maxRoundRow = db
      .prepare('SELECT MAX(round) as maxRound FROM bouts WHERE bracket_id = ?')
      .get(bracketId) as { maxRound: number };

    if (round + 1 === maxRoundRow.maxRound) {
      const thirdPlaceBout = db
        .prepare(
          'SELECT * FROM bouts WHERE bracket_id = ? AND round = ? AND is_third_place = 1',
        )
        .get(bracketId, round + 1) as Record<string, unknown> | undefined;
      if (thirdPlaceBout && String(thirdPlaceBout.status) !== 'completed') {
        if (slotIndex % 2 === 0) {
          db.prepare(
            'UPDATE bouts SET aka_id = NULL, aka_name = NULL, aka_dojo = NULL WHERE id = ?',
          ).run(thirdPlaceBout.id);
        } else {
          db.prepare(
            'UPDATE bouts SET ao_id = NULL, ao_name = NULL, ao_dojo = NULL WHERE id = ?',
          ).run(thirdPlaceBout.id);
        }
      }
    }

    if (round >= maxRoundRow.maxRound && Number(bout.is_third_place ?? 0) !== 1) {
      db.prepare(
        'UPDATE brackets SET champion_id = NULL, champion_name = NULL, champion_dojo = NULL WHERE id = ?',
      ).run(bracketId);
    }
  });

  tx();
  return true;
}

export function restoreFullState(incoming: TournamentState): TournamentState {
  const now = new Date().toISOString();

  const insertDiv = db.prepare(`
    INSERT INTO divisions (id, discipline, name, gender, min_age, max_age, max_weight, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertAthlete = db.prepare(`
    INSERT INTO athletes (id, name, dob, gender, weight, dojo, discipline, kata_division, kumite_division, checked_in, checked_in_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertBracket = db.prepare(`
    INSERT INTO brackets (id, discipline, division_name, athlete_count, bout_count, champion_id, champion_name, champion_dojo, podium_overrides, kata_pool_scores, kata_mode, tatami, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertBout = db.prepare(`
    INSERT INTO bouts (
      id, bracket_id, round, slot_index, bout_number,
      aka_id, aka_name, aka_dojo,
      ao_id, ao_name, ao_dojo,
      winner_id, winner_name, winner_dojo, win_reason,
      is_bye, aka_score, ao_score, aka_penalties, ao_penalties,
      aka_senshu, ao_senshu, duration_seconds, remaining_seconds,
      point_gap, atoshi_baraku_seconds, status, is_third_place,
      tie_break_round, aka_ippons, ao_ippons, timeline_json, official_signoff_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertKata = db.prepare(`
    INSERT INTO kata_scores (id, bout_id, side, judge_scores, total_score)
    VALUES (?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM kata_scores').run();
    db.prepare('DELETE FROM bouts').run();
    db.prepare('DELETE FROM brackets').run();
    db.prepare('DELETE FROM athletes').run();
    db.prepare('DELETE FROM divisions').run();

    for (const d of [...incoming.kataDivisions, ...incoming.kumiteDivisions]) {
      insertDiv.run(
        d.id,
        d.discipline,
        d.name,
        d.gender,
        d.minAge,
        d.maxAge,
        d.maxWeight ?? 0,
        d.createdAt || now,
      );
    }

    for (const a of incoming.athletes) {
      insertAthlete.run(
        a.id,
        a.name,
        a.dob,
        a.gender,
        a.weight,
        a.dojo,
        a.discipline,
        a.kataDivision,
        a.kumiteDivision,
        a.checkedIn ? 1 : 0,
        a.checkedInAt ?? null,
        a.createdAt || now,
      );
    }

    for (const br of incoming.brackets) {
      insertBracket.run(
        br.id,
        br.discipline,
        br.divisionName,
        br.athleteCount,
        br.boutCount,
        br.champion?.id ?? null,
        br.champion?.name ?? null,
        br.champion?.dojo ?? null,
        br.podiumOverrides ? JSON.stringify(br.podiumOverrides) : null,
        br.kataPoolScores ? JSON.stringify(br.kataPoolScores) : null,
        br.discipline === 'kata' ? (br.kataMode ?? 'pool') : null,
        br.tatami ?? null,
        br.createdAt || now,
      );

      for (const round of br.rounds) {
        for (const b of round) {
          insertBout.run(
            b.id,
            br.id,
            b.round,
            b.slotIndex,
            b.number,
            b.aka?.id ?? null,
            b.aka?.name ?? null,
            b.aka?.dojo ?? null,
            b.isBye ? 'BYE' : (b.ao?.id ?? null),
            b.isBye ? 'BYE' : (b.ao?.name ?? null),
            b.isBye ? '' : (b.ao?.dojo ?? null),
            b.winner?.id ?? null,
            b.winner?.name ?? null,
            b.winner?.dojo ?? null,
            b.winReason ?? null,
            b.isBye ? 1 : 0,
            b.akaScore ?? 0,
            b.aoScore ?? 0,
            b.akaPenalties ?? 0,
            b.aoPenalties ?? 0,
            b.akaSenshu ? 1 : 0,
            b.aoSenshu ? 1 : 0,
            b.durationSeconds ?? 120,
            b.remainingSeconds ?? 120,
            b.pointGap ?? 8,
            b.atoshiBarakuSeconds ?? 15,
            b.status ?? 'pending',
            b.isThirdPlace ? 1 : 0,
            b.tieBreakRound ?? 1,
            b.akaIppons ?? 0,
            b.aoIppons ?? 0,
            b.timeline ? JSON.stringify(b.timeline) : null,
            b.officialSignOff ? JSON.stringify(b.officialSignOff) : null,
          );

          if (b.kataScores) {
            insertKata.run(
              uid(),
              b.id,
              'aka',
              JSON.stringify(b.kataScores.aka.judgeScores),
              b.kataScores.aka.totalScore,
            );
            insertKata.run(
              uid(),
              b.id,
              'ao',
              JSON.stringify(b.kataScores.ao.judgeScores),
              b.kataScores.ao.totalScore,
            );
          }
        }
      }
    }
    if (typeof incoming.ageCutoffDate === 'string') {
      const cleanCutoff = incoming.ageCutoffDate.trim();
      if (cleanCutoff) {
        db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(
          META_AGE_CUTOFF_DATE,
          cleanCutoff,
        );
      } else {
        db.prepare('DELETE FROM meta WHERE key = ?').run(META_AGE_CUTOFF_DATE);
      }
    }
  });

  tx();
  return getFullState();
}

// ==================== DUAL-PASSWORD SECURITY & MANUAL BOUT EDIT ====================
const META_TM_HASH = 'tatami_manager_hash';
const META_OFFICIAL_HASH = 'official_hash';
const META_TM_RECOVERY_QUESTION = 'tm_recovery_question';
const META_TM_RECOVERY_ANSWER_HASH = 'tm_recovery_answer_hash';
const META_TM_RECOVERY_CODE_HASH = 'tm_recovery_code_hash';

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function generateOneTimeRecoveryCode(): string {
  const hex = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `TM-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function getSecurityStatus(): SecurityStatus {
  const tmRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_TM_HASH) as
    | { value: string }
    | undefined;
  const offRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_OFFICIAL_HASH) as
    | { value: string }
    | undefined;
  const qRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_TM_RECOVERY_QUESTION) as
    | { value: string }
    | undefined;
  const codeRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_TM_RECOVERY_CODE_HASH) as
    | { value: string }
    | undefined;

  return {
    tatamiManagerConfigured: Boolean(tmRow?.value),
    officialConfigured: Boolean(offRow?.value),
    recoveryQuestion: qRow?.value || null,
    recoveryCodeConfigured: Boolean(codeRow?.value),
  };
}

export function setSecurityPasswords(input: {
  currentTatamiManagerPassword?: string;
  currentOfficialPassword?: string;
  newTatamiManagerPassword: string;
  newOfficialPassword: string;
  recoveryQuestion?: string;
  recoveryAnswer?: string;
}): { ok: boolean; error?: string; status?: SecurityStatus; recoveryCode?: string } {
  const tmNew = input.newTatamiManagerPassword.trim();
  const offNew = input.newOfficialPassword.trim();

  if (tmNew.length < 4 || offNew.length < 4) {
    return { ok: false, error: 'Both passwords must be at least 4 characters long.' };
  }
  if (tmNew === offNew) {
    return { ok: false, error: 'Tatami Manager and Official passwords must be different.' };
  }

  const tmRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_TM_HASH) as
    | { value: string }
    | undefined;
  const offRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_OFFICIAL_HASH) as
    | { value: string }
    | undefined;

  if (tmRow?.value && !verifyPassword(input.currentTatamiManagerPassword ?? '', tmRow.value)) {
    return { ok: false, error: 'Current Tatami Manager password is incorrect.' };
  }
  if (offRow?.value && !verifyPassword(input.currentOfficialPassword ?? '', offRow.value)) {
    return { ok: false, error: 'Current Official password is incorrect.' };
  }

  const recoveryQuestion = (input.recoveryQuestion ?? '').trim();
  const recoveryAnswer = (input.recoveryAnswer ?? '').trim().toLowerCase();
  if ((recoveryQuestion && !recoveryAnswer) || (!recoveryQuestion && recoveryAnswer)) {
    return {
      ok: false,
      error: 'Provide both a recovery security question and answer, or leave both empty.',
    };
  }

  const newRecoveryCode = generateOneTimeRecoveryCode();
  const upsertMeta = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
  const tx = db.transaction(() => {
    upsertMeta.run(META_TM_HASH, hashPassword(tmNew));
    upsertMeta.run(META_OFFICIAL_HASH, hashPassword(offNew));
    upsertMeta.run(META_TM_RECOVERY_CODE_HASH, hashPassword(newRecoveryCode));
    if (recoveryQuestion && recoveryAnswer) {
      upsertMeta.run(META_TM_RECOVERY_QUESTION, recoveryQuestion);
      upsertMeta.run(META_TM_RECOVERY_ANSWER_HASH, hashPassword(recoveryAnswer));
    }
  });
  tx();

  return {
    ok: true,
    status: getSecurityStatus(),
    recoveryCode: newRecoveryCode,
  };
}

export function recoverTatamiManagerPassword(input: {
  verificationMethod: 'code' | 'official';
  recoveryCode?: string;
  officialPassword?: string;
  recoveryAnswer?: string;
  newTatamiManagerPassword: string;
}): { ok: boolean; error?: string; status?: SecurityStatus; recoveryCode?: string } {
  const tmRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_TM_HASH) as
    | { value: string }
    | undefined;
  const offRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_OFFICIAL_HASH) as
    | { value: string }
    | undefined;

  if (!tmRow?.value || !offRow?.value) {
    return {
      ok: false,
      error: 'Dual-authorization passwords are not configured yet.',
    };
  }

  const tmNew = input.newTatamiManagerPassword.trim();
  if (tmNew.length < 4) {
    return { ok: false, error: 'New Tatami Manager password must be at least 4 characters long.' };
  }
  if (verifyPassword(tmNew, offRow.value)) {
    return {
      ok: false,
      error: 'New Tatami Manager password must differ from the Official password.',
    };
  }

  if (input.verificationMethod === 'code') {
    const codeRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_TM_RECOVERY_CODE_HASH) as
      | { value: string }
      | undefined;
    if (!codeRow?.value) {
      return {
        ok: false,
        error: 'No recovery code is configured. Verify with Official Co-Sign instead.',
      };
    }
    const normalizedCode = (input.recoveryCode ?? '').trim().toUpperCase();
    if (!normalizedCode || !verifyPassword(normalizedCode, codeRow.value)) {
      return { ok: false, error: 'Invalid Tatami Manager recovery code.' };
    }
  } else {
    if (!verifyPassword(input.officialPassword ?? '', offRow.value)) {
      return { ok: false, error: 'Official password verification failed.' };
    }
    const answerRow = db
      .prepare('SELECT value FROM meta WHERE key = ?')
      .get(META_TM_RECOVERY_ANSWER_HASH) as { value: string } | undefined;
    if (answerRow?.value) {
      const normalizedAnswer = (input.recoveryAnswer ?? '').trim().toLowerCase();
      if (!normalizedAnswer || !verifyPassword(normalizedAnswer, answerRow.value)) {
        return { ok: false, error: 'Recovery security answer is incorrect.' };
      }
    }
  }

  const rotatedRecoveryCode = generateOneTimeRecoveryCode();
  const upsertMeta = db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)');
  const tx = db.transaction(() => {
    upsertMeta.run(META_TM_HASH, hashPassword(tmNew));
    upsertMeta.run(META_TM_RECOVERY_CODE_HASH, hashPassword(rotatedRecoveryCode));
  });
  tx();

  return {
    ok: true,
    status: getSecurityStatus(),
    recoveryCode: rotatedRecoveryCode,
  };
}

export function verifyDualPasswords(
  tatamiManagerPassword: string,
  officialPassword: string,
): { ok: boolean; error?: string } {
  const tmRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_TM_HASH) as
    | { value: string }
    | undefined;
  const offRow = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_OFFICIAL_HASH) as
    | { value: string }
    | undefined;

  if (!tmRow?.value || !offRow?.value) {
    return {
      ok: false,
      error:
        'Dual-authorization passwords are not configured yet. Set both Tatami Manager and Official passwords in Settings first.',
    };
  }

  const tmOk = verifyPassword(tatamiManagerPassword, tmRow.value);
  const offOk = verifyPassword(officialPassword, offRow.value);
  if (!tmOk || !offOk) {
    return {
      ok: false,
      error: 'Verification failed: Tatami Manager or Official password is incorrect.',
    };
  }

  return { ok: true };
}

export function manualEditBout(
  boutId: string,
  payload: Omit<ManualBoutEditPayload, 'tatamiManagerPassword' | 'officialPassword'>,
): { ok: boolean; error?: string } {
  const bout = db.prepare('SELECT * FROM bouts WHERE id = ?').get(boutId) as
    | Record<string, unknown>
    | undefined;
  if (!bout) return { ok: false, error: 'Bout not found.' };

  const bracketId = String(bout.bracket_id);
  const round = Number(bout.round);
  const slotIndex = Number(bout.slot_index);

  const bracket = db.prepare('SELECT * FROM brackets WHERE id = ?').get(bracketId) as
    | Record<string, unknown>
    | undefined;
  if (!bracket) return { ok: false, error: 'Bracket not found.' };

  const isKata = String(bracket.discipline) === 'kata';

  const nextAka = payload.aka && !payload.aka.isBye ? payload.aka : null;
  const nextAo = payload.ao && !payload.ao.isBye ? payload.ao : null;

  let winner: BoutCompetitor | null = null;
  if (payload.winnerSide === 'aka') {
    if (!nextAka) return { ok: false, error: 'Cannot set AKA as winner when AKA slot is empty.' };
    winner = nextAka;
  } else if (payload.winnerSide === 'ao') {
    if (!nextAo) return { ok: false, error: 'Cannot set AO as winner when AO slot is empty.' };
    winner = nextAo;
  }

  const akaScore = Math.max(0, Math.round(Number(payload.akaScore) || 0));
  const aoScore = Math.max(0, Math.round(Number(payload.aoScore) || 0));
  const akaPenalties = Math.max(0, Math.min(5, Math.round(Number(payload.akaPenalties) || 0)));
  const aoPenalties = Math.max(0, Math.min(5, Math.round(Number(payload.aoPenalties) || 0)));
  const akaSenshu = payload.akaSenshu ? 1 : 0;
  const aoSenshu = payload.aoSenshu ? 1 : 0;
  const status: BoutStatus = winner ? 'completed' : 'pending';
  const winReason = winner ? payload.winReason.trim() || 'Manual Official Edit' : null;
  const nextIsBye =
    Number(bout.is_bye ?? 0) === 1 &&
    Boolean(nextAka) &&
    !nextAo &&
    Boolean(winner && winner.id === nextAka?.id) &&
    winReason === 'BYE'
      ? 1
      : 0;

  const maxRoundRow = db
    .prepare('SELECT MAX(round) as maxRound FROM bouts WHERE bracket_id = ?')
    .get(bracketId) as { maxRound: number };

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE bouts SET
        aka_id = ?, aka_name = ?, aka_dojo = ?,
        ao_id = ?, ao_name = ?, ao_dojo = ?,
        winner_id = ?, winner_name = ?, winner_dojo = ?, win_reason = ?,
        is_bye = ?,
        aka_score = ?, ao_score = ?,
        aka_penalties = ?, ao_penalties = ?,
        aka_senshu = ?, ao_senshu = ?,
        status = ?
       WHERE id = ?`,
    ).run(
      nextAka?.id ?? null,
      nextAka?.name ?? null,
      nextAka?.dojo ?? null,
      nextAo?.id ?? null,
      nextAo?.name ?? null,
      nextAo?.dojo ?? null,
      winner?.id ?? null,
      winner?.name ?? null,
      winner?.dojo ?? null,
      winReason,
      nextIsBye,
      akaScore,
      aoScore,
      akaPenalties,
      aoPenalties,
      akaSenshu,
      aoSenshu,
      status,
      boutId,
    );

    if (isKata && payload.akaKataScores && payload.aoKataScores) {
      const normalizedAka = Array.from({ length: 5 }, (_, i) => payload.akaKataScores?.[i] ?? null);
      const normalizedAo = Array.from({ length: 5 }, (_, i) => payload.aoKataScores?.[i] ?? null);
      const akaTotal = calcKataTotal(normalizedAka);
      const aoTotal = calcKataTotal(normalizedAo);
      const upsertKata = db.prepare(`
        INSERT INTO kata_scores (id, bout_id, side, judge_scores, total_score)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(bout_id, side) DO UPDATE SET
          judge_scores = excluded.judge_scores,
          total_score = excluded.total_score
      `);
      upsertKata.run(uid(), boutId, 'aka', JSON.stringify(normalizedAka), akaTotal);
      upsertKata.run(uid(), boutId, 'ao', JSON.stringify(normalizedAo), aoTotal);
    }

    const isThirdPlace = Number(bout.is_third_place ?? 0) === 1;
    const loser: BoutCompetitor | null = winner
      ? winner.id === nextAka?.id
        ? nextAo
        : nextAka
      : null;

    if (round >= maxRoundRow.maxRound) {
      if (!isThirdPlace) {
        db.prepare(
          'UPDATE brackets SET champion_id = ?, champion_name = ?, champion_dojo = ? WHERE id = ?',
        ).run(winner?.id ?? null, winner?.name ?? null, winner?.dojo ?? null, bracketId);
      }
    } else {
      const nextBout = db
        .prepare(
          'SELECT * FROM bouts WHERE bracket_id = ? AND round = ? AND slot_index = ? AND is_third_place = 0',
        )
        .get(bracketId, round + 1, Math.floor(slotIndex / 2)) as
        | Record<string, unknown>
        | undefined;
      if (nextBout && String(nextBout.status) !== 'completed') {
        if (slotIndex % 2 === 0) {
          db.prepare('UPDATE bouts SET aka_id = ?, aka_name = ?, aka_dojo = ? WHERE id = ?').run(
            winner?.id ?? null,
            winner?.name ?? null,
            winner?.dojo ?? null,
            nextBout.id,
          );
        } else {
          db.prepare('UPDATE bouts SET ao_id = ?, ao_name = ?, ao_dojo = ? WHERE id = ?').run(
            winner?.id ?? null,
            winner?.name ?? null,
            winner?.dojo ?? null,
            nextBout.id,
          );
        }
      }

      if (round + 1 === maxRoundRow.maxRound) {
        const thirdPlaceBout = db
          .prepare(
            'SELECT * FROM bouts WHERE bracket_id = ? AND round = ? AND is_third_place = 1',
          )
          .get(bracketId, round + 1) as Record<string, unknown> | undefined;
        if (thirdPlaceBout && String(thirdPlaceBout.status) !== 'completed') {
          if (slotIndex % 2 === 0) {
            db.prepare('UPDATE bouts SET aka_id = ?, aka_name = ?, aka_dojo = ? WHERE id = ?').run(
              loser?.id ?? null,
              loser?.name ?? null,
              loser?.dojo ?? null,
              thirdPlaceBout.id,
            );
          } else {
            db.prepare('UPDATE bouts SET ao_id = ?, ao_name = ?, ao_dojo = ? WHERE id = ?').run(
              loser?.id ?? null,
              loser?.name ?? null,
              loser?.dojo ?? null,
              thirdPlaceBout.id,
            );
          }
        }
      }
    }
  });

  tx();
  return { ok: true };
}

export function updateBracketPodiumOverrides(
  bracketId: string,
  podiumOverrides: PodiumSlots | null,
): boolean {
  const existing = db.prepare('SELECT id FROM brackets WHERE id = ?').get(bracketId);
  if (!existing) return false;
  db.prepare('UPDATE brackets SET podium_overrides = ? WHERE id = ?').run(
    podiumOverrides ? JSON.stringify(podiumOverrides) : null,
    bracketId,
  );
  return true;
}

export function saveKataPoolEntry(
  bracketId: string,
  entry: {
    athleteId: string;
    name: string;
    dojo: string;
    judgeScores: Array<number | null>;
    round2JudgeScores?: Array<number | null>;
  },
): { ok: boolean; error?: string } {
  const row = db.prepare('SELECT * FROM brackets WHERE id = ?').get(bracketId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return { ok: false, error: 'Bracket not found.' };
  if (String(row.discipline) !== 'kata') {
    return { ok: false, error: 'Pool scoring is only supported for Kata divisions.' };
  }

  const normalizedScores = Array.from({ length: 5 }, (_, i) => {
    const val = entry.judgeScores?.[i];
    if (typeof val !== 'number' || Number.isNaN(val)) return null;
    return Math.round(Math.max(0, Math.min(10, val)) * 10) / 10;
  });

  const validCount = normalizedScores.filter((v) => v !== null).length;
  const totalScore = calcKataTotal(normalizedScores);
  if (validCount < 3 || totalScore <= 0) {
    return { ok: false, error: 'Enter at least 3 judge scores (0.1–10.0).' };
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

  let currentMap: Record<string, KataPoolScoreEntry> = {};
  if (row.kata_pool_scores) {
    try {
      currentMap = JSON.parse(String(row.kata_pool_scores)) as Record<string, KataPoolScoreEntry>;
    } catch {
      currentMap = {};
    }
  }

  const existingEntry = currentMap[entry.athleteId];
  const preserveR2 = entry.round2JudgeScores === undefined && existingEntry?.round2JudgeScores;

  currentMap[entry.athleteId] = {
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
  };

  const analysis = analyzeKataPoolStandings(Object.values(currentMap));
  const candidateTop = analysis.rankedEntries[0] ?? null;
  const topOne =
    candidateTop && !analysis.byAthleteId[candidateTop.athleteId]?.isUnresolvedTie
      ? candidateTop
      : null;

  db.prepare(
    `UPDATE brackets
     SET kata_pool_scores = ?,
         kata_mode = COALESCE(kata_mode, 'pool'),
         champion_id = ?,
         champion_name = ?,
         champion_dojo = ?
     WHERE id = ?`,
  ).run(
    JSON.stringify(currentMap),
    topOne?.athleteId ?? null,
    topOne?.name ?? null,
    topOne?.dojo ?? null,
    bracketId,
  );

  return { ok: true };
}

export function deleteKataPoolEntry(
  bracketId: string,
  athleteId: string,
): { ok: boolean; error?: string } {
  const row = db.prepare('SELECT * FROM brackets WHERE id = ?').get(bracketId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return { ok: false, error: 'Bracket not found.' };

  let currentMap: Record<string, KataPoolScoreEntry> = {};
  if (row.kata_pool_scores) {
    try {
      currentMap = JSON.parse(String(row.kata_pool_scores)) as Record<string, KataPoolScoreEntry>;
    } catch {
      currentMap = {};
    }
  }

  delete currentMap[athleteId];
  const analysis = analyzeKataPoolStandings(Object.values(currentMap));
  const candidateTop = analysis.rankedEntries[0] ?? null;
  const topOne =
    candidateTop && !analysis.byAthleteId[candidateTop.athleteId]?.isUnresolvedTie
      ? candidateTop
      : null;

  db.prepare(
    `UPDATE brackets
     SET kata_pool_scores = ?,
         champion_id = ?,
         champion_name = ?,
         champion_dojo = ?
     WHERE id = ?`,
  ).run(
    Object.keys(currentMap).length > 0 ? JSON.stringify(currentMap) : null,
    topOne?.athleteId ?? null,
    topOne?.name ?? null,
    topOne?.dojo ?? null,
    bracketId,
  );

  return { ok: true };
}

export function setBracketKataMode(
  bracketId: string,
  kataMode: KataJudgingMode,
): { ok: boolean; error?: string } {
  const row = db.prepare('SELECT * FROM brackets WHERE id = ?').get(bracketId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return { ok: false, error: 'Bracket not found.' };
  if (String(row.discipline) !== 'kata') {
    return { ok: false, error: 'Kata mode applies only to Kata brackets.' };
  }

  let championId: string | null = null;
  let championName: string | null = null;
  let championDojo: string | null = null;

  if (kataMode === 'pool') {
    let currentMap: Record<string, KataPoolScoreEntry> = {};
    if (row.kata_pool_scores) {
      try {
        currentMap = JSON.parse(String(row.kata_pool_scores)) as Record<string, KataPoolScoreEntry>;
      } catch {
        currentMap = {};
      }
    }
    const analysis = analyzeKataPoolStandings(Object.values(currentMap));
    const candidateTop = analysis.rankedEntries[0] ?? null;
    if (candidateTop && !analysis.byAthleteId[candidateTop.athleteId]?.isUnresolvedTie) {
      championId = candidateTop.athleteId;
      championName = candidateTop.name;
      championDojo = candidateTop.dojo;
    }
  } else {
    const maxRoundRow = db
      .prepare('SELECT MAX(round) as maxRound FROM bouts WHERE bracket_id = ?')
      .get(bracketId) as { maxRound: number } | undefined;
    if (maxRoundRow?.maxRound) {
      const finalBout = db
        .prepare(
          'SELECT winner_id, winner_name, winner_dojo FROM bouts WHERE bracket_id = ? AND round = ? AND is_third_place = 0 LIMIT 1',
        )
        .get(bracketId, maxRoundRow.maxRound) as Record<string, unknown> | undefined;
      if (finalBout?.winner_name) {
        championId = finalBout.winner_id ? String(finalBout.winner_id) : null;
        championName = String(finalBout.winner_name);
        championDojo = finalBout.winner_dojo ? String(finalBout.winner_dojo) : null;
      }
    }
  }

  db.prepare(
    'UPDATE brackets SET kata_mode = ?, champion_id = ?, champion_name = ?, champion_dojo = ? WHERE id = ?',
  ).run(kataMode, championId, championName, championDojo, bracketId);

  return { ok: true };
}

export function toggleAthleteCheckIn(
  athleteId: string,
  checkedIn: boolean,
): { ok: boolean; error?: string } {
  const existing = db.prepare('SELECT id FROM athletes WHERE id = ?').get(athleteId);
  if (!existing) return { ok: false, error: 'Athlete not found.' };
  const now = checkedIn ? new Date().toISOString() : null;
  db.prepare('UPDATE athletes SET checked_in = ?, checked_in_at = ? WHERE id = ?').run(
    checkedIn ? 1 : 0,
    now,
    athleteId,
  );
  return { ok: true };
}

export function setBracketTatami(
  bracketId: string,
  tatami: string | null,
): { ok: boolean; error?: string } {
  const existing = db.prepare('SELECT id FROM brackets WHERE id = ?').get(bracketId);
  if (!existing) return { ok: false, error: 'Bracket not found.' };
  const clean = tatami?.trim() ? tatami.trim() : null;
  db.prepare('UPDATE brackets SET tatami = ? WHERE id = ?').run(clean, bracketId);
  return { ok: true };
}

initSchema();
