import type { AthleteDiscipline, Gender, StaffRole } from '../types';

export type AthleteImportField =
  | 'name'
  | 'dob'
  | 'weight'
  | 'gender'
  | 'dojo'
  | 'discipline';

export type ColumnMappingSource = 'exact' | 'smart' | 'ai' | 'manual';

export interface ColumnMappingResult {
  mapping: Record<AthleteImportField, string | null>;
  sources: Partial<Record<AthleteImportField, ColumnMappingSource>>;
  headers: string[];
}

export const ATHLETE_IMPORT_FIELDS: Array<{
  key: AthleteImportField;
  label: string;
  requiredHint: string;
}> = [
  { key: 'name', label: 'Name', requiredHint: 'Full athlete name' },
  { key: 'dob', label: 'DOB', requiredHint: 'YYYY-MM-DD or Excel date' },
  { key: 'weight', label: 'Weight (kg)', requiredHint: 'Numeric weight in kg' },
  { key: 'gender', label: 'Gender', requiredHint: 'Male / Female / M / F' },
  { key: 'dojo', label: 'Dojo / Club', requiredHint: 'Dojo, Club, Academy, or Team' },
  { key: 'discipline', label: 'Discipline', requiredHint: 'Kata, Kumite, or Both' },
];

const EXACT_HEADERS: Record<AthleteImportField, string[]> = {
  name: ['name', 'full name', 'athlete name'],
  dob: ['dob', 'date of birth', 'birthdate'],
  weight: ['weight', 'weight (kg)', 'weight kg'],
  gender: ['gender', 'sex'],
  dojo: ['dojo', 'dojo/club', 'dojo / club', 'club'],
  discipline: ['discipline'],
};

const SYNONYM_ALIASES: Record<AthleteImportField, string[]> = {
  name: [
    'name',
    'full name',
    'fullname',
    'athlete',
    'athlete name',
    'player',
    'player name',
    'competitor',
    'competitor name',
    'participant',
    'participant name',
    'student',
    'student name',
    'candidate',
    'candidate name',
    'fighter',
    'karateka',
    'first last',
    'member name',
  ],
  dob: [
    'dob',
    'd o b',
    'date of birth',
    'dateofbirth',
    'birth date',
    'birthdate',
    'birthday',
    'born',
    'born on',
    'date birth',
    'birth',
    'dob yyyy mm dd',
    'age dob',
  ],
  weight: [
    'weight',
    'weight kg',
    'weight in kg',
    'weight kgs',
    'wt',
    'wt kg',
    'kg',
    'kgs',
    'body weight',
    'bodyweight',
    'bw',
    'mass',
    'wt in kg',
  ],
  gender: [
    'gender',
    'sex',
    'm f',
    'male female',
    'boy girl',
    'category sex',
    'athlete gender',
  ],
  dojo: [
    'dojo',
    'dojo club',
    'dojo name',
    'club',
    'club name',
    'karate club',
    'karate dojo',
    'academy',
    'karate academy',
    'school',
    'karate school',
    'team',
    'team name',
    'gym',
    'institute',
    'organization',
    'organisation',
    'org',
    'association',
    'branch',
    'affiliation',
    'center',
    'centre',
    'unit',
    'sensei dojo',
    'training center',
    'training centre',
  ],
  discipline: [
    'discipline',
    'event',
    'events',
    'category',
    'division type',
    'event type',
    'kata kumite',
    'kata or kumite',
    'participation',
    'entry',
    'style',
    'competition',
    'match type',
  ],
};

export function normalizeHeaderToken(header: string): string {
  return header
    .toLowerCase()
    .replace(/[_/|\\.-]+/g, ' ')
    .replace(/[()[\]{}:;,'"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[n];
}

function scoreHeaderMatch(header: string, field: AthleteImportField): {
  score: number;
  isExact: boolean;
} {
  const rawLower = header.trim().toLowerCase();
  if (EXACT_HEADERS[field].includes(rawLower)) {
    return { score: 100, isExact: true };
  }

  const norm = normalizeHeaderToken(header);
  if (!norm) return { score: 0, isExact: false };

  const aliases = SYNONYM_ALIASES[field];
  if (aliases.includes(norm)) {
    return { score: 94, isExact: false };
  }

  // Word-token overlap
  const normWords = new Set(norm.split(' '));
  let bestScore = 0;

  for (const alias of aliases) {
    const aliasWords = alias.split(' ');
    if (norm.includes(alias) || alias.includes(norm)) {
      const containment =
        Math.min(norm.length, alias.length) / Math.max(norm.length, alias.length);
      bestScore = Math.max(bestScore, Math.round(72 + containment * 18));
    }

    const overlap = aliasWords.filter((w) => normWords.has(w)).length;
    if (overlap > 0) {
      const overlapRatio = overlap / Math.max(normWords.size, aliasWords.length);
      bestScore = Math.max(bestScore, Math.round(68 + overlapRatio * 20));
    }

    // Typo tolerance via Levenshtein
    const dist = levenshtein(norm, alias);
    const maxLen = Math.max(norm.length, alias.length);
    if (maxLen >= 3 && dist <= 2) {
      const sim = 1 - dist / maxLen;
      if (sim >= 0.65) {
        bestScore = Math.max(bestScore, Math.round(62 + sim * 25));
      }
    }
  }

  return { score: bestScore, isExact: false };
}

function scoreValueHeuristic(
  header: string,
  sampleRows: Array<Record<string, unknown>>,
  field: AthleteImportField,
): number {
  const values = sampleRows
    .slice(0, 12)
    .map((r) => r[header])
    .filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
  if (values.length === 0) return 0;

  let hits = 0;
  for (const v of values) {
    if (field === 'dob') {
      if (v instanceof Date && !Number.isNaN(v.getTime())) {
        hits++;
      } else {
        const s = String(v).trim();
        if (
          /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(s) ||
          /^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(s)
        ) {
          hits++;
        }
      }
    } else if (field === 'weight') {
      const num = parseWeightFlexible(v);
      if (num !== null && num >= 15 && num <= 200) hits++;
    } else if (field === 'gender') {
      if (parseGenderFlexible(v) !== null) hits++;
    } else if (field === 'discipline') {
      if (parseDisciplineFlexible(v) !== null) hits++;
    }
  }

  const ratio = hits / values.length;
  return ratio >= 0.7 ? Math.round(ratio * 60) : 0;
}

export function smartMapSpreadsheetColumns(
  headers: string[],
  sampleRows: Array<Record<string, unknown>> = [],
): ColumnMappingResult {
  const mapping: Record<AthleteImportField, string | null> = {
    name: null,
    dob: null,
    weight: null,
    gender: null,
    dojo: null,
    discipline: null,
  };
  const sources: Partial<Record<AthleteImportField, ColumnMappingSource>> = {};
  const usedHeaders = new Set<string>();

  type Candidate = {
    field: AthleteImportField;
    header: string;
    score: number;
    isExact: boolean;
  };
  const candidates: Candidate[] = [];

  for (const field of ATHLETE_IMPORT_FIELDS.map((f) => f.key)) {
    for (const header of headers) {
      const { score, isExact } = scoreHeaderMatch(header, field);
      const valBonus = score < 80 ? scoreValueHeuristic(header, sampleRows, field) : 0;
      const combined = Math.max(score, valBonus);
      if (combined >= 58) {
        candidates.push({ field, header, score: combined, isExact });
      }
    }
  }

  // Greedy highest-confidence assignment ensuring one header maps cleanly per field
  candidates.sort((a, b) => {
    if (a.isExact !== b.isExact) return a.isExact ? -1 : 1;
    return b.score - a.score;
  });

  for (const cand of candidates) {
    if (mapping[cand.field] !== null || usedHeaders.has(cand.header)) continue;
    mapping[cand.field] = cand.header;
    sources[cand.field] = cand.isExact ? 'exact' : 'smart';
    usedHeaders.add(cand.header);
  }

  return { mapping, sources, headers };
}

export function parseWeightFlexible(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw * 10) / 10 : null;
  }
  const str = String(raw ?? '')
    .replace(/,/g, '.')
    .replace(/\b(kgs?|kilograms?)\b/gi, '')
    .trim();
  if (!str) return null;
  const match = str.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const num = parseFloat(match[0]);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 10) / 10 : null;
}

export function parseGenderFlexible(raw: unknown): Gender | null {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!s) return null;
  if (
    s === 'm' ||
    s === 'male' ||
    s === 'boy' ||
    s === 'boys' ||
    s === 'man' ||
    s === 'men' ||
    /^m(ale)?\b/.test(s)
  ) {
    return 'Male';
  }
  if (
    s === 'f' ||
    s === 'female' ||
    s === 'girl' ||
    s === 'girls' ||
    s === 'woman' ||
    s === 'women' ||
    /^f(emale)?\b/.test(s)
  ) {
    return 'Female';
  }
  if (s === 'mixed' || s === 'coed' || s === 'open') {
    return 'Mixed';
  }
  return null;
}

export function parseDisciplineFlexible(raw: unknown): AthleteDiscipline | null {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!s) return null;
  if (
    s === 'both' ||
    s === 'b' ||
    s === 'all' ||
    s === 'kk' ||
    s === 'k&k' ||
    (s.includes('kata') && s.includes('kumite'))
  ) {
    return 'Both';
  }
  if (s === 'kata' || s === 'ka' || /^kata\b/.test(s)) {
    return 'Kata';
  }
  if (s === 'kumite' || s === 'ku' || s === 'sparring' || /^kumite\b/.test(s)) {
    return 'Kumite';
  }
  return null;
}

export type StaffImportField =
  | 'name'
  | 'role'
  | 'designation'
  | 'dojo'
  | 'assignedMat'
  | 'phone'
  | 'email'
  | 'licenseId';

export interface StaffColumnMappingResult {
  mapping: Record<StaffImportField, string | null>;
  sources: Partial<Record<StaffImportField, ColumnMappingSource>>;
  headers: string[];
}

export const STAFF_IMPORT_FIELDS: Array<{
  key: StaffImportField;
  label: string;
  required?: boolean;
  requiredHint: string;
}> = [
  { key: 'name', label: 'Full Name', required: true, requiredHint: 'Referee or volunteer full name' },
  { key: 'role', label: 'Role', required: true, requiredHint: 'Referee or Volunteer' },
  { key: 'designation', label: 'Designation / Title', requiredHint: 'e.g. Chief Referee, Corner Judge, Scorekeeper' },
  { key: 'dojo', label: 'Dojo / Organization', requiredHint: 'Association, Federation, Club, or Committee' },
  { key: 'assignedMat', label: 'Assigned Mat', requiredHint: 'e.g. Tatami 1, Ring A, Check-In Desk' },
  { key: 'phone', label: 'Phone', requiredHint: 'Mobile or contact number' },
  { key: 'email', label: 'Email', requiredHint: 'Email address' },
  { key: 'licenseId', label: 'License / ID Code', requiredHint: 'Official license or accreditation ID' },
];

const STAFF_EXACT_HEADERS: Record<StaffImportField, string[]> = {
  name: ['name', 'full name', 'staff name', 'referee name', 'volunteer name', 'official name'],
  role: ['role', 'type', 'category', 'staff role', 'staff type'],
  designation: ['designation', 'title', 'position', 'duty', 'assignment', 'post'],
  dojo: ['dojo', 'organization', 'organisation', 'association', 'affiliation', 'club', 'dojo/org'],
  assignedMat: ['assigned mat', 'mat', 'tatami', 'ring', 'area', 'station'],
  phone: ['phone', 'mobile', 'contact', 'phone number', 'tel', 'whatsapp'],
  email: ['email', 'e-mail', 'email address', 'mail'],
  licenseId: ['license id', 'license', 'id', 'id code', 'badge', 'pass code', 'license number', 'official id'],
};

const STAFF_SYNONYM_ALIASES: Record<StaffImportField, string[]> = {
  name: [
    'name',
    'full name',
    'fullname',
    'staff name',
    'referee name',
    'volunteer name',
    'official name',
    'official',
    'member name',
    'person',
    'person name',
    'volunteer',
    'referee',
    'judge name',
  ],
  role: [
    'role',
    'staff role',
    'type',
    'staff type',
    'category',
    'group',
    'department',
    'role type',
    'function',
    'capacity',
    'crew type',
  ],
  designation: [
    'designation',
    'title',
    'position',
    'duty',
    'duties',
    'assignment',
    'post',
    'rank',
    'grade',
    'sub role',
    'subrole',
    'job title',
    'responsibility',
    'service area',
    'qualification',
  ],
  dojo: [
    'dojo',
    'club',
    'organization',
    'organisation',
    'org',
    'association',
    'affiliation',
    'federation',
    'academy',
    'school',
    'committee',
    'branch',
    'team',
    'unit',
    'state',
    'district',
    'institute',
    'dojo org',
  ],
  assignedMat: [
    'assigned mat',
    'mat',
    'tatami',
    'ring',
    'court',
    'area',
    'station',
    'desk',
    'zone',
    'ring number',
    'mat number',
    'tatami number',
    'location',
    'posting',
  ],
  phone: [
    'phone',
    'mobile',
    'contact',
    'contact no',
    'contact number',
    'phone number',
    'phone no',
    'mobile no',
    'mobile number',
    'cell',
    'tel',
    'telephone',
    'whatsapp',
  ],
  email: ['email', 'e mail', 'email address', 'email id', 'mail', 'mail id'],
  licenseId: [
    'license',
    'licence',
    'license id',
    'licence id',
    'license no',
    'license number',
    'licence number',
    'id code',
    'id number',
    'id no',
    'badge',
    'badge id',
    'badge no',
    'pass code',
    'official id',
    'accreditation id',
    'reg no',
    'registration no',
  ],
};

function scoreStaffHeaderMatch(header: string, field: StaffImportField): {
  score: number;
  isExact: boolean;
} {
  const rawLower = header.trim().toLowerCase();
  if (STAFF_EXACT_HEADERS[field].includes(rawLower)) {
    return { score: 100, isExact: true };
  }

  const norm = normalizeHeaderToken(header);
  if (!norm) return { score: 0, isExact: false };

  const aliases = STAFF_SYNONYM_ALIASES[field];
  if (aliases.includes(norm)) {
    return { score: 94, isExact: false };
  }

  const normWords = new Set(norm.split(' '));
  let bestScore = 0;

  for (const alias of aliases) {
    const aliasWords = alias.split(' ');
    if (norm.includes(alias) || alias.includes(norm)) {
      const containment =
        Math.min(norm.length, alias.length) / Math.max(norm.length, alias.length);
      bestScore = Math.max(bestScore, Math.round(72 + containment * 18));
    }

    const overlap = aliasWords.filter((w) => normWords.has(w)).length;
    if (overlap > 0) {
      const overlapRatio = overlap / Math.max(normWords.size, aliasWords.length);
      bestScore = Math.max(bestScore, Math.round(68 + overlapRatio * 20));
    }

    const dist = levenshtein(norm, alias);
    const maxLen = Math.max(norm.length, alias.length);
    if (maxLen >= 3 && dist <= 2) {
      const sim = 1 - dist / maxLen;
      if (sim >= 0.65) {
        bestScore = Math.max(bestScore, Math.round(62 + sim * 25));
      }
    }
  }

  return { score: bestScore, isExact: false };
}

function scoreStaffValueHeuristic(
  header: string,
  sampleRows: Array<Record<string, unknown>>,
  field: StaffImportField,
): number {
  const values = sampleRows
    .slice(0, 12)
    .map((r) => r[header])
    .filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
  if (values.length === 0) return 0;

  let hits = 0;
  for (const v of values) {
    const s = String(v).trim();
    if (field === 'email') {
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) hits++;
    } else if (field === 'phone') {
      const digits = s.replace(/\D/g, '');
      if (digits.length >= 7 && digits.length <= 15 && /^[+\d\s().-]+$/.test(s)) hits++;
    } else if (field === 'role') {
      if (parseStaffRoleFlexible(s) !== null) hits++;
    } else if (field === 'assignedMat') {
      if (/^(tatami|mat|ring|court)\s*#?\s*\d+/i.test(s)) hits++;
    }
  }

  const ratio = hits / values.length;
  return ratio >= 0.7 ? Math.round(ratio * 60) : 0;
}

export function smartMapStaffColumns(
  headers: string[],
  sampleRows: Array<Record<string, unknown>> = [],
): StaffColumnMappingResult {
  const mapping: Record<StaffImportField, string | null> = {
    name: null,
    role: null,
    designation: null,
    dojo: null,
    assignedMat: null,
    phone: null,
    email: null,
    licenseId: null,
  };
  const sources: Partial<Record<StaffImportField, ColumnMappingSource>> = {};
  const usedHeaders = new Set<string>();

  type Candidate = {
    field: StaffImportField;
    header: string;
    score: number;
    isExact: boolean;
  };
  const candidates: Candidate[] = [];

  for (const field of STAFF_IMPORT_FIELDS.map((f) => f.key)) {
    for (const header of headers) {
      const { score, isExact } = scoreStaffHeaderMatch(header, field);
      const valBonus = score < 80 ? scoreStaffValueHeuristic(header, sampleRows, field) : 0;
      const combined = Math.max(score, valBonus);
      if (combined >= 58) {
        candidates.push({ field, header, score: combined, isExact });
      }
    }
  }

  candidates.sort((a, b) => {
    if (a.isExact !== b.isExact) return a.isExact ? -1 : 1;
    return b.score - a.score;
  });

  for (const cand of candidates) {
    if (mapping[cand.field] !== null || usedHeaders.has(cand.header)) continue;
    mapping[cand.field] = cand.header;
    sources[cand.field] = cand.isExact ? 'exact' : 'smart';
    usedHeaders.add(cand.header);
  }

  return { mapping, sources, headers };
}

export function parseStaffRoleFlexible(raw: unknown): StaffRole | null {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (!s) return null;
  if (
    /\b(referee|ref|judge|umpire|official|shushin|fukushin|kansa|arbiter|chief ref|wkf judge|akf|national ref|state ref)\b/.test(
      s,
    )
  ) {
    return 'referee';
  }
  if (
    /\b(volunteer|vol|crew|staff|helper|support|runner|timekeeper|timer|scorekeeper|scorer|table|desk|check-in|checkin|medical|medic|doctor|nurse|paramedic|security|usher|host|steward|media|coordinator|logistics|operations|ops)\b/.test(
      s,
    )
  ) {
    return 'volunteer';
  }
  return null;
}
