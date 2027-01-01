import type { User } from 'firebase/auth';
import type { ViewId } from '../components/DashboardView';
import { createAuthUserWithoutSignOut } from './firebase';
import { mysqlApiGet, mysqlApiPost, parseMaybeJson, parseMysqlTimestamp } from './mysqlApi';
import {
  canManageTargetAccount,
  encodeOperatorNoteField,
  getCreatableWorkspaceRoles,
  getDefaultViewsForRole,
  parseOperatorNoteField,
  type WorkspaceRole,
  type WorkspaceUserProfile,
} from '../utils/workspaceRoles';
import {
  isValidFirestoreId,
  logOperatorAction,
  type OperatorRecord,
} from './operatorApi';

function extractUserRows(res: unknown): Array<Record<string, unknown>> {
  const candidate = Array.isArray(res)
    ? res
    : res && typeof res === 'object'
      ? ((res as { users?: unknown; data?: unknown }).users ??
          (res as { data?: unknown }).data ??
          [])
      : [];
  const parsed = parseMaybeJson<unknown>(candidate, []);
  return Array.isArray(parsed)
    ? parsed.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
    : [];
}

function rowToWorkspaceProfile(
  uid: string,
  row: Record<string, unknown> | null,
  fallbackEmail?: string | null,
): WorkspaceUserProfile {
  const rawEmail =
    (typeof row?.email === 'string' && row.email.trim()) ||
    (typeof row?.displayIdentifier === 'string' && row.displayIdentifier.trim()) ||
    (typeof fallbackEmail === 'string' && fallbackEmail.trim()) ||
    '';
  const rawDisplayName =
    (typeof row?.displayName === 'string' && row.displayName.trim()) || rawEmail || uid;
  const parsedNote = parseOperatorNoteField(row?.operatorNote);
  const updatedAt = parseMysqlTimestamp(row?.updatedAt ?? row?.updated_at ?? row?.updatedAtIso, 0);

  if (parsedNote.meta) {
    return {
      uid,
      email: rawEmail,
      displayName: rawDisplayName,
      workspaceRole: parsedNote.meta.workspaceRole,
      workspaceOwnerUid: parsedNote.meta.workspaceOwnerUid || uid,
      parentUid: parsedNote.meta.parentUid,
      assignedTatami: parsedNote.meta.assignedTatami,
      allowedViews: parsedNote.meta.allowedViews,
      active: parsedNote.meta.active,
      note: parsedNote.cleanNote,
      ...(updatedAt > 0 ? { updatedAt } : {}),
    };
  }

  // Legacy accounts without KAAI_ROLE metadata act as top-level Organizers of their own workspace
  return {
    uid,
    email: rawEmail,
    displayName: rawDisplayName,
    workspaceRole: 'organizer',
    workspaceOwnerUid: uid,
    parentUid: null,
    assignedTatami: null,
    allowedViews: null,
    active: true,
    note: parsedNote.cleanNote,
    ...(updatedAt > 0 ? { updatedAt } : {}),
  };
}

export async function getWorkspaceUserProfile(
  uid: string,
  fallbackEmail?: string | null,
): Promise<WorkspaceUserProfile> {
  if (!isValidFirestoreId(uid)) {
    return rowToWorkspaceProfile(uid, null, fallbackEmail);
  }
  try {
    const res = await mysqlApiGet<Record<string, unknown>>('get_user', { uid });
    const row =
      res && typeof res === 'object'
        ? ((res.user as Record<string, unknown> | undefined) ??
            (res.data as Record<string, unknown> | undefined) ??
            res)
        : null;
    return rowToWorkspaceProfile(uid, row, fallbackEmail);
  } catch {
    return rowToWorkspaceProfile(uid, null, fallbackEmail);
  }
}

export async function listWorkspaceMembers(
  workspaceOwnerUid: string,
): Promise<WorkspaceUserProfile[]> {
  const res = await mysqlApiGet<unknown>('list_users', {});
  const rows = extractUserRows(res);
  const members: WorkspaceUserProfile[] = [];
  for (const row of rows) {
    const uid = String(row.uid ?? row.id ?? '').trim();
    if (!isValidFirestoreId(uid)) continue;
    const profile = rowToWorkspaceProfile(uid, row);
    if (profile.workspaceOwnerUid === workspaceOwnerUid || uid === workspaceOwnerUid) {
      members.push(profile);
    }
  }
  const roleOrder: Record<WorkspaceRole, number> = {
    organizer: 0,
    manager: 1,
    tatami_manager: 2,
    scorer: 3,
    grand_podium: 4,
    check_in: 5,
  };
  return members.sort(
    (a, b) =>
      roleOrder[a.workspaceRole] - roleOrder[b.workspaceRole] ||
      a.displayName.localeCompare(b.displayName),
  );
}

/**
 * Used exclusively inside the Owner Portal (?operator=1) to provision a paying client's Organizer account.
 */
export async function createOrganizerAccount(
  actor: { user: User; record: OperatorRecord },
  input: {
    email: string;
    password: string;
    displayName?: string;
    note?: string;
    sendVerification?: boolean;
  },
): Promise<{ profile: WorkspaceUserProfile; verificationSent: boolean }> {
  const cleanEmail = input.email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Enter a valid email address for the Organizer.');
  }
  if (input.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  const created = await createAuthUserWithoutSignOut(cleanEmail, input.password, {
    sendVerification: input.sendVerification,
  });
  const displayName = (input.displayName ?? '').trim().slice(0, 120) || cleanEmail;
  const encodedNote = encodeOperatorNoteField(
    {
      workspaceRole: 'organizer',
      workspaceOwnerUid: created.uid,
      parentUid: actor.user.uid,
      assignedTatami: null,
      allowedViews: null,
      active: true,
    },
    input.note ?? '',
  );
  await mysqlApiPost('save_user', {
    uid: created.uid,
    displayIdentifier: cleanEmail,
    email: cleanEmail,
    displayName,
    operatorNote: encodedNote,
    suspended: false,
    updatedAt: Date.now(),
  });
  await logOperatorAction(actor, 'create_organizer', {
    targetUid: created.uid,
    detail: `Created Organizer account for ${displayName} (${cleanEmail})`,
  });
  return {
    profile: {
      uid: created.uid,
      email: cleanEmail,
      displayName,
      workspaceRole: 'organizer',
      workspaceOwnerUid: created.uid,
      parentUid: actor.user.uid,
      assignedTatami: null,
      allowedViews: null,
      active: true,
      note: (input.note ?? '').trim(),
      updatedAt: Date.now(),
    },
    verificationSent: created.verificationSent,
  };
}

/**
 * Used by Organizer, Manager, or Tatami Manager inside the Team & Access panel
 * to create subordinate accounts inside their own hierarchy.
 */
export async function createWorkspaceMember(
  actor: WorkspaceUserProfile,
  input: {
    email: string;
    password: string;
    displayName: string;
    role: WorkspaceRole;
    assignedTatami?: string | null;
    allowedViews?: ViewId[] | null;
  },
): Promise<WorkspaceUserProfile> {
  const creatable = getCreatableWorkspaceRoles(actor.workspaceRole);
  if (!creatable.includes(input.role)) {
    throw new Error('You do not have permission to create accounts with that role.');
  }
  const cleanEmail = input.email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Enter a valid email address for this login.');
  }
  if (input.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }
  const displayName = input.displayName.trim().slice(0, 120) || cleanEmail;
  const assignedTatami =
    input.assignedTatami && input.assignedTatami.trim()
      ? input.assignedTatami.trim().slice(0, 40)
      : actor.workspaceRole === 'tatami_manager'
        ? actor.assignedTatami
        : null;
  const allowedViews =
    input.allowedViews && input.allowedViews.length > 0
      ? input.allowedViews
      : getDefaultViewsForRole(input.role);

  const created = await createAuthUserWithoutSignOut(cleanEmail, input.password, {
    sendVerification: false,
  });

  const encodedNote = encodeOperatorNoteField(
    {
      workspaceRole: input.role,
      workspaceOwnerUid: actor.workspaceOwnerUid,
      parentUid: actor.uid,
      assignedTatami,
      allowedViews,
      active: true,
    },
    '',
  );

  await mysqlApiPost('save_user', {
    uid: created.uid,
    displayIdentifier: cleanEmail,
    email: cleanEmail,
    displayName,
    operatorNote: encodedNote,
    suspended: false,
    updatedAt: Date.now(),
  });

  return {
    uid: created.uid,
    email: cleanEmail,
    displayName,
    workspaceRole: input.role,
    workspaceOwnerUid: actor.workspaceOwnerUid,
    parentUid: actor.uid,
    assignedTatami,
    allowedViews,
    active: true,
    note: '',
    updatedAt: Date.now(),
  };
}

export async function updateWorkspaceMember(
  actor: WorkspaceUserProfile,
  target: WorkspaceUserProfile,
  updates: {
    role?: WorkspaceRole;
    displayName?: string;
    assignedTatami?: string | null;
    allowedViews?: ViewId[] | null;
    active?: boolean;
  },
): Promise<WorkspaceUserProfile> {
  if (!canManageTargetAccount(actor, target)) {
    throw new Error('You do not have permission to modify this account.');
  }
  const nextRole = updates.role ?? target.workspaceRole;
  const creatable = getCreatableWorkspaceRoles(actor.workspaceRole);
  if (!creatable.includes(nextRole)) {
    throw new Error('You do not have permission to assign that role.');
  }

  const nextActive = typeof updates.active === 'boolean' ? updates.active : target.active;
  const nextDisplayName =
    typeof updates.displayName === 'string' && updates.displayName.trim()
      ? updates.displayName.trim().slice(0, 120)
      : target.displayName;
  const nextTatami =
    updates.assignedTatami !== undefined
      ? updates.assignedTatami && updates.assignedTatami.trim()
        ? updates.assignedTatami.trim().slice(0, 40)
        : null
      : target.assignedTatami;
  const nextViews =
    updates.allowedViews !== undefined
      ? updates.allowedViews && updates.allowedViews.length > 0
        ? updates.allowedViews
        : getDefaultViewsForRole(nextRole)
      : updates.role && updates.role !== target.workspaceRole
        ? getDefaultViewsForRole(nextRole)
        : target.allowedViews;

  const encodedNote = encodeOperatorNoteField(
    {
      workspaceRole: nextRole,
      workspaceOwnerUid: target.workspaceOwnerUid,
      parentUid: target.parentUid,
      assignedTatami: nextTatami,
      allowedViews: nextViews,
      active: nextActive,
    },
    target.note,
  );

  await mysqlApiPost('save_user', {
    uid: target.uid,
    displayIdentifier: target.email,
    email: target.email,
    displayName: nextDisplayName,
    operatorNote: encodedNote,
    updatedAt: Date.now(),
  });

  return {
    ...target,
    displayName: nextDisplayName,
    workspaceRole: nextRole,
    assignedTatami: nextTatami,
    allowedViews: nextViews,
    active: nextActive,
    updatedAt: Date.now(),
  };
}
