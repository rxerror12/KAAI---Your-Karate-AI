export type DivisionDiscipline = 'kata' | 'kumite';
export type AthleteDiscipline = 'Kata' | 'Kumite' | 'Both';
export type Gender = 'Male' | 'Female' | 'Mixed';
export type BoutSide = 'aka' | 'ao';
export type BoutStatus = 'pending' | 'in_progress' | 'completed';

export interface Division {
  id: string;
  discipline: DivisionDiscipline;
  name: string;
  gender: Gender;
  minAge: number;
  maxAge: number;
  maxWeight: number;
  isTeam?: boolean;
  teamSize?: number;
  createdAt: string;
}

export interface Athlete {
  id: string;
  name: string;
  dob: string;
  gender: Gender;
  weight: number;
  dojo: string;
  discipline: AthleteDiscipline;
  kataDivision: string;
  kumiteDivision: string;
  checkedIn?: boolean;
  checkedInAt?: string | null;
  district?: string;
  state?: string;
  isTeam?: boolean;
  teamMembers?: string[];
  createdAt: string;
}

export interface BoutCompetitor {
  id: string;
  name: string;
  dojo: string;
  isBye?: boolean;
  isTeam?: boolean;
  teamMembers?: string[];
}

export interface KataSideScore {
  judgeScores: Array<number | null>;
  totalScore: number;
}

export interface BoutTimelineEntry {
  id: string;
  matchClock: string;
  remainingSeconds: number;
  side?: BoutSide;
  action: string;
  detail?: string;
  recordedAt: string;
}

export interface BoutSignOff {
  signedBy: string;
  role: string;
  signatureDataUrl?: string;
  signedAt: string;
}

export interface TeamSeriesSubBout {
  index: number;
  akaFighter?: string;
  aoFighter?: string;
  akaScore: number;
  aoScore: number;
  winnerSide: BoutSide | 'draw' | null;
  reason?: string;
}

export interface TeamKumiteSeries {
  bestOf: 3 | 5;
  akaTeamWins: number;
  aoTeamWins: number;
  currentBoutIndex: number;
  akaActiveFighter?: string;
  aoActiveFighter?: string;
  subBouts: TeamSeriesSubBout[];
}

export interface Bout {
  id: string;
  bracketId: string;
  round: number;
  slotIndex: number;
  number: number;
  aka: BoutCompetitor | null;
  ao: BoutCompetitor | null;
  winner: BoutCompetitor | null;
  winReason: string | null;
  isBye: boolean;
  akaScore: number;
  aoScore: number;
  akaPenalties: number;
  aoPenalties: number;
  akaSenshu: boolean;
  aoSenshu: boolean;
  durationSeconds: number;
  remainingSeconds: number;
  pointGap: number;
  atoshiBarakuSeconds: number;
  status: BoutStatus;
  isThirdPlace?: boolean;
  tieBreakRound?: number;
  akaIppons?: number;
  aoIppons?: number;
  kataScores?: {
    aka: KataSideScore;
    ao: KataSideScore;
  };
  timeline?: BoutTimelineEntry[];
  officialSignOff?: BoutSignOff | null;
  pool?: 'A' | 'B';
  isRepechage?: boolean;
  repechageSide?: 'A' | 'B';
  isRepechageBronze?: boolean;
  teamSeries?: TeamKumiteSeries | null;
}

export type KataJudgingMode = 'pool' | 'points' | 'flags';

export interface KataPoolScoreEntry {
  athleteId: string;
  name: string;
  dojo: string;
  judgeScores: Array<number | null>;
  totalScore: number;
  round2JudgeScores?: Array<number | null>;
  round2TotalScore?: number;
  updatedAt: string;
}

export interface PodiumSlots {
  gold: BoutCompetitor | null;
  silver: BoutCompetitor | null;
  bronze1: BoutCompetitor | null;
  bronze2: BoutCompetitor | null;
  fourth?: BoutCompetitor | null;
}

export interface Bracket {
  id: string;
  discipline: DivisionDiscipline;
  divisionName: string;
  athleteCount: number;
  boutCount: number;
  champion: BoutCompetitor | null;
  podiumOverrides?: PodiumSlots;
  kataPoolScores?: Record<string, KataPoolScoreEntry>;
  kataMode?: KataJudgingMode;
  repechageEnabled?: boolean;
  tatami?: string | null;
  isTeam?: boolean;
  teamSize?: number;
  rounds: Bout[][];
  repechageA?: Bout[];
  repechageB?: Bout[];
  createdAt: string;
}

export type SyncStatus =
  | 'loading'
  | 'saving'
  | 'saved'
  | 'offline_backup'
  | 'error';

export interface SyncStateInfo {
  status: SyncStatus;
  message: string;
  pendingSync: boolean;
  hasLoadedFromCloud: boolean;
  lastUpdated: number | null;
  lastSyncedAt: number | null;
  errorDetail?: string | null;
}

export type StaffRole = 'referee' | 'volunteer';

export interface StaffMember {
  id: string;
  name: string;
  role: StaffRole;
  designation?: string;
  dojo?: string;
  phone?: string;
  email?: string;
  assignedMat?: string;
  licenseId?: string;
  createdAt: string;
}

export interface BulkStaffInput {
  name: string;
  role: StaffRole;
  designation?: string;
  dojo?: string;
  phone?: string;
  email?: string;
  assignedMat?: string;
  licenseId?: string;
}

export interface TournamentState {
  kataDivisions: Division[];
  kumiteDivisions: Division[];
  athletes: Athlete[];
  brackets: Bracket[];
  staff?: StaffMember[];
  ageCutoffDate?: string;
  repechageEnabled?: boolean;
  frozen?: boolean;
  frozenAt?: string | null;
  initialized?: boolean;
  lastUpdated?: number;
}

export interface BulkAthleteInput {
  name: string;
  dob: string;
  gender: Gender;
  weight: number;
  dojo: string;
  discipline: AthleteDiscipline;
  isTeam?: boolean;
  teamMembers?: string[];
}

export interface SecurityStatus {
  tatamiManagerConfigured: boolean;
  officialConfigured: boolean;
  recoveryQuestion?: string | null;
  recoveryCodeConfigured?: boolean;
}

export interface ManualBoutEditPayload {
  aka: BoutCompetitor | null;
  ao: BoutCompetitor | null;
  winnerSide: BoutSide | 'none';
  winReason: string;
  akaScore: number;
  aoScore: number;
  akaPenalties: number;
  aoPenalties: number;
  akaSenshu: boolean;
  aoSenshu: boolean;
  akaKataScores?: Array<number | null>;
  aoKataScores?: Array<number | null>;
  tatamiManagerPassword: string;
  officialPassword: string;
}

export type CoachRequestType = 'vr' | 'medical' | 'kiken' | 'note';
export type CoachRequestStatus = 'pending' | 'accepted' | 'rejected' | 'dismissed';

export interface CoachRequest {
  id: string;
  tatami: string;
  boutId: string | null;
  boutNumber: number | null;
  divisionName: string | null;
  side: BoutSide;
  type: CoachRequestType;
  coachName: string;
  dojo: string;
  note: string;
  status: CoachRequestStatus;
  resolutionNote?: string | null;
  createdAt: number;
  resolvedAt?: number | null;
}

export type JudgeSlot = 1 | 2 | 3 | 4 | 5;
export type JudgePointValue = 1 | 2 | 3;

export interface JudgePointTap {
  id: string;
  tatami: string;
  boutId: string | null;
  judgeSlot: JudgeSlot;
  side: BoutSide;
  points: JudgePointValue;
  createdAt: number;
  consumedByConsensusId?: string | null;
}

export interface JudgeConsensusEvent {
  id: string;
  tatami: string;
  boutId: string | null;
  side: BoutSide;
  points: JudgePointValue;
  judgeSlots: JudgeSlot[];
  breakdown?: Array<{ judgeSlot: JudgeSlot; points: JudgePointValue }>;
  triggeredAt: number;
}

export interface JudgeHanteiVote {
  tatami: string;
  boutId: string | null;
  judgeSlot: JudgeSlot;
  side: BoutSide;
  updatedAt: number;
}

export interface JudgeKataInput {
  tatami: string;
  boutId: string | null;
  judgeSlot: JudgeSlot;
  side: BoutSide;
  score?: number | null;
  flagSide?: BoutSide | null;
  updatedAt: number;
}

export interface JudgeRuntimeConfig {
  judgeKeypadsEnabled: boolean;
  twoSecondSyncRuleEnabled: boolean;
  syncWindowMs: number;
}

