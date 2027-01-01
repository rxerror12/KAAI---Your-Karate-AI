import type { ViewId } from '../components/DashboardView';

export type WorkspaceRole =
  | 'organizer'
  | 'manager'
  | 'tatami_manager'
  | 'scorer'
  | 'grand_podium'
  | 'check_in';

export interface WorkspaceUserProfile {
  uid: string;
  email: string;
  displayName: string;
  workspaceRole: WorkspaceRole;
  workspaceOwnerUid: string;
  parentUid: string | null;
  assignedTatami: string | null;
  allowedViews: ViewId[] | null;
  active: boolean;
  note: string;
  updatedAt?: number;
}

export const WORKSPACE_ROLE_META_PREFIX = 'KAAI_ROLE:';

export const ALL_WORKSPACE_ROLES: readonly WorkspaceRole[] = [
  'organizer',
  'manager',
  'tatami_manager',
  'scorer',
  'grand_podium',
  'check_in',
];

export const ALL_ASSIGNABLE_VIEWS: ReadonlyArray<{ id: ViewId; label: string }> = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'divisions', label: 'Divisions' },
  { id: 'athletes', label: 'Athletes & Check-In' },
  { id: 'staff', label: 'Referees & Volunteers' },
  { id: 'brackets', label: 'Brackets' },
  { id: 'tatami', label: 'Tatami Mats' },
  { id: 'scoreboard', label: 'Scoreboard' },
  { id: 'grand-championship', label: 'Grand Podium' },
  { id: 'highlights', label: 'Highlights' },
  { id: 'id-studio', label: 'ID Studio' },
  { id: 'certificate-studio', label: 'Certificate Studio' },
  { id: 'social-studio', label: 'Social Studio' },
  { id: 'team-access', label: 'Team & Access' },
  { id: 'settings', label: 'Settings' },
];

const VALID_ROLE_SET = new Set<string>(ALL_WORKSPACE_ROLES);
const VALID_VIEW_SET = new Set<string>([
  'dashboard',
  'divisions',
  'athletes',
  'staff',
  'brackets',
  'tatami',
  'scoreboard',
  'highlights',
  'grand-championship',
  'judge-analytics',
  'metrics-latency',
  'metrics-bias',
  'id-studio',
  'certificate-studio',
  'social-studio',
  'team-access',
  'settings',
]);

// Compact wire format persisted inside the MySQL `operatorNote` column so zero PHP schema changes are required.
interface EncodedRolePayload {
  r: WorkspaceRole;
  o: string;
  p?: string;
  t?: string;
  a?: 0 | 1;
  v?: ViewId[];
  n?: string;
}

export interface ParsedOperatorNoteField {
  meta: {
    workspaceRole: WorkspaceRole;
    workspaceOwnerUid: string;
    parentUid: string | null;
    assignedTatami: string | null;
    allowedViews: ViewId[] | null;
    active: boolean;
  } | null;
  cleanNote: string;
}

export function parseOperatorNoteField(raw: unknown): ParsedOperatorNoteField {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { meta: null, cleanNote: '' };
  }
  const trimmed = raw.trim();
  if (!trimmed.startsWith(WORKSPACE_ROLE_META_PREFIX)) {
    return { meta: null, cleanNote: trimmed };
  }
  const jsonPart = trimmed.slice(WORKSPACE_ROLE_META_PREFIX.length);
  try {
    const parsed = JSON.parse(jsonPart) as Partial<EncodedRolePayload>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.r !== 'string' ||
      !VALID_ROLE_SET.has(parsed.r) ||
      typeof parsed.o !== 'string' ||
      !parsed.o.trim()
    ) {
      return { meta: null, cleanNote: '' };
    }
    const allowedViews = Array.isArray(parsed.v)
      ? parsed.v.filter((v): v is ViewId => typeof v === 'string' && VALID_VIEW_SET.has(v))
      : null;
    return {
      meta: {
        workspaceRole: parsed.r as WorkspaceRole,
        workspaceOwnerUid: parsed.o.trim(),
        parentUid: typeof parsed.p === 'string' && parsed.p.trim() ? parsed.p.trim() : null,
        assignedTatami: typeof parsed.t === 'string' && parsed.t.trim() ? parsed.t.trim() : null,
        allowedViews: allowedViews && allowedViews.length > 0 ? allowedViews : null,
        active: parsed.a !== 0,
      },
      cleanNote: typeof parsed.n === 'string' ? parsed.n : '',
    };
  } catch {
    return { meta: null, cleanNote: trimmed };
  }
}

export function encodeOperatorNoteField(
  meta: NonNullable<ParsedOperatorNoteField['meta']> | null,
  cleanNote: string,
): string {
  const noteTrimmed = cleanNote.trim().slice(0, 220);
  if (!meta) return noteTrimmed;
  const payload: EncodedRolePayload = {
    r: meta.workspaceRole,
    o: meta.workspaceOwnerUid.trim(),
    ...(meta.parentUid ? { p: meta.parentUid.trim() } : {}),
    ...(meta.assignedTatami ? { t: meta.assignedTatami.trim().slice(0, 40) } : {}),
    a: meta.active ? 1 : 0,
    ...(meta.allowedViews && meta.allowedViews.length > 0 ? { v: meta.allowedViews } : {}),
    ...(noteTrimmed ? { n: noteTrimmed } : {}),
  };
  return `${WORKSPACE_ROLE_META_PREFIX}${JSON.stringify(payload)}`;
}

export function formatWorkspaceRoleLabel(role: WorkspaceRole): string {
  if (role === 'organizer') return 'Organizer';
  if (role === 'manager') return 'Manager';
  if (role === 'tatami_manager') return 'Tatami Manager';
  if (role === 'scorer') return 'Scorer';
  if (role === 'grand_podium') return 'Grand Podium Desk';
  return 'Check-In Desk';
}

export function getWorkspaceRoleDescription(role: WorkspaceRole): string {
  if (role === 'organizer') {
    return 'Full event ownership. Creates Managers, Tatami Managers, Scorers, Grand Podium, and Check-In accounts.';
  }
  if (role === 'manager') {
    return 'Runs tournament operations and creates Tatami Managers, Scorers, Grand Podium, and Check-In accounts.';
  }
  if (role === 'tatami_manager') {
    return 'Manages assigned Tatami mat(s), scoreboards, and creates Scorers underneath them.';
  }
  if (role === 'scorer') {
    return 'Operates live Kumite/Kata scoring for their assigned Tatami mat.';
  }
  if (role === 'grand_podium') {
    return 'Handles Grand Championship finals, certificates, podium highlights, and press cards.';
  }
  return 'Handles athlete check-in, division verification, and ID badge printing.';
}

/**
 * Exact hierarchy enforced across the entire app:
 * Organizer -> Manager -> Tatami Manager -> Scorer
 * Plus separate Grand Podium & Check-In desks created by Organizer or Manager.
 */
export function getCreatableWorkspaceRoles(actorRole: WorkspaceRole): WorkspaceRole[] {
  if (actorRole === 'organizer') {
    return ['manager', 'tatami_manager', 'scorer', 'grand_podium', 'check_in'];
  }
  if (actorRole === 'manager') {
    return ['tatami_manager', 'scorer', 'grand_podium', 'check_in'];
  }
  if (actorRole === 'tatami_manager') {
    return ['scorer'];
  }
  return [];
}

export function getDefaultViewsForRole(role: WorkspaceRole): ViewId[] {
  if (role === 'organizer') {
    return [
      'dashboard',
      'divisions',
      'athletes',
      'staff',
      'brackets',
      'tatami',
      'scoreboard',
      'grand-championship',
      'highlights',
      'judge-analytics',
      'metrics-latency',
      'metrics-bias',
      'id-studio',
      'certificate-studio',
      'social-studio',
      'team-access',
      'settings',
    ];
  }
  if (role === 'manager') {
    return [
      'dashboard',
      'divisions',
      'athletes',
      'staff',
      'brackets',
      'tatami',
      'scoreboard',
      'grand-championship',
      'highlights',
      'id-studio',
      'certificate-studio',
      'social-studio',
      'team-access',
      'settings',
    ];
  }
  if (role === 'tatami_manager') {
    return ['tatami', 'scoreboard', 'highlights', 'team-access'];
  }
  if (role === 'scorer') {
    return ['scoreboard', 'tatami'];
  }
  if (role === 'grand_podium') {
    return ['grand-championship', 'certificate-studio', 'highlights', 'social-studio'];
  }
  return ['athletes', 'id-studio', 'divisions'];
}

export function resolveEffectiveAllowedViews(
  profile: WorkspaceUserProfile | null | undefined,
): ViewId[] {
  if (!profile || profile.workspaceRole === 'organizer') {
    return getDefaultViewsForRole('organizer');
  }
  if (profile.allowedViews && profile.allowedViews.length > 0) {
    return profile.allowedViews;
  }
  return getDefaultViewsForRole(profile.workspaceRole);
}

export function canAccessView(
  profile: WorkspaceUserProfile | null | undefined,
  viewId: ViewId,
): boolean {
  if (!profile || profile.workspaceRole === 'organizer') return true;
  return resolveEffectiveAllowedViews(profile).includes(viewId);
}

export function canManageTargetAccount(
  actor: WorkspaceUserProfile,
  target: WorkspaceUserProfile,
): boolean {
  if (actor.uid === target.uid) return false;
  if (actor.workspaceOwnerUid !== target.workspaceOwnerUid) return false;
  if (target.workspaceRole === 'organizer') return false;
  const creatable = getCreatableWorkspaceRoles(actor.workspaceRole);
  if (!creatable.includes(target.workspaceRole)) return false;
  if (actor.workspaceRole === 'organizer') return true;
  if (actor.workspaceRole === 'manager') return true;
  if (actor.workspaceRole === 'tatami_manager') {
    return target.workspaceRole === 'scorer' && target.parentUid === actor.uid;
  }
  return false;
}

// In-memory active workspace owner UID so all sub-roles seamlessly share the Organizer's MySQL workspace.
let activeWorkspaceOwnerUid: string | null = null;

export function setActiveWorkspaceOwnerUid(ownerUid: string | null): void {
  activeWorkspaceOwnerUid = ownerUid && ownerUid.trim() ? ownerUid.trim() : null;
}

export function getActiveWorkspaceOwnerUid(fallbackUid: string): string {
  return activeWorkspaceOwnerUid || fallbackUid;
}

export function resolveWorkspaceUid(rawUid?: string | null): string {
  return activeWorkspaceOwnerUid || (rawUid?.trim() ?? '');
}

export function clearActiveWorkspaceOwnerUid(): void {
  activeWorkspaceOwnerUid = null;
}
