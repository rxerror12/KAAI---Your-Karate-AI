import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  Edit3,
  Eye,
  EyeOff,
  Lock,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { ViewId } from './DashboardView';
import type { ToastType } from './Toast';
import {
  createWorkspaceMember,
  listWorkspaceMembers,
  updateWorkspaceMember,
} from '../lib/workspaceUsersApi';
import { getActiveMatNames } from '../utils/tatamiConfig';
import {
  ALL_ASSIGNABLE_VIEWS,
  canManageTargetAccount,
  formatWorkspaceRoleLabel,
  getCreatableWorkspaceRoles,
  getDefaultViewsForRole,
  getWorkspaceRoleDescription,
  resolveEffectiveAllowedViews,
  type WorkspaceRole,
  type WorkspaceUserProfile,
} from '../utils/workspaceRoles';

interface TeamAccessViewProps {
  currentProfile: WorkspaceUserProfile | null;
  onNotify: (message: string, type?: ToastType) => void;
}

const ROLE_BADGE_CLASSES: Record<WorkspaceRole, string> = {
  organizer:
    'bg-[#D4AF37]/15 text-[#8A692B] dark:text-[#F5DE8C] border-[#D4AF37]/40',
  manager:
    'bg-[#2563EB]/10 text-[#1D4ED8] dark:text-[#93C5FD] border-[#2563EB]/30',
  tatami_manager:
    'bg-[#0D9488]/10 text-[#0F766E] dark:text-[#5EEAD4] border-[#0D9488]/30',
  scorer:
    'bg-[#16A34A]/10 text-[#15803D] dark:text-[#86EFAC] border-[#16A34A]/30',
  grand_podium:
    'bg-[#9333EA]/10 text-[#7E22CE] dark:text-[#D8B4FE] border-[#9333EA]/30',
  check_in:
    'bg-[#EA580C]/10 text-[#C2410C] dark:text-[#FDBA74] border-[#EA580C]/30',
};

function formatReadableError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'auth/email-already-in-use') {
    return 'An account with that email address already exists.';
  }
  if (code === 'auth/invalid-email') {
    return 'Enter a valid email address.';
  }
  if (code === 'auth/weak-password') {
    return 'Password must be at least 6 characters.';
  }
  if (err instanceof Error && err.message) return err.message;
  return 'Could not complete that request. Please try again.';
}

export function TeamAccessView({ currentProfile, onNotify }: TeamAccessViewProps) {
  const [members, setMembers] = useState<WorkspaceUserProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const creatableRoles = useMemo(
    () => (currentProfile ? getCreatableWorkspaceRoles(currentProfile.workspaceRole) : []),
    [currentProfile],
  );
  const matOptions = useMemo(() => getActiveMatNames(), []);

  // Create form state
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [selectedRole, setSelectedRole] = useState<WorkspaceRole>(
    () => creatableRoles[0] ?? 'scorer',
  );
  const [assignedTatami, setAssignedTatami] = useState<string>('');
  const [allowedViews, setAllowedViews] = useState<ViewId[]>(() =>
    getDefaultViewsForRole(creatableRoles[0] ?? 'scorer'),
  );

  // Inline editor state
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [editRole, setEditRole] = useState<WorkspaceRole>('scorer');
  const [editTatami, setEditTatami] = useState<string>('');
  const [editViews, setEditViews] = useState<ViewId[]>([]);

  useEffect(() => {
    if (creatableRoles.length > 0 && !creatableRoles.includes(selectedRole)) {
      const next = creatableRoles[0];
      setSelectedRole(next);
      setAllowedViews(getDefaultViewsForRole(next));
    }
  }, [creatableRoles, selectedRole]);

  useEffect(() => {
    if (currentProfile?.workspaceRole === 'tatami_manager' && currentProfile.assignedTatami) {
      setAssignedTatami(currentProfile.assignedTatami);
    }
  }, [currentProfile]);

  const loadMembers = useCallback(async () => {
    if (!currentProfile) return;
    setLoading(true);
    setError(null);
    try {
      const rows = await listWorkspaceMembers(currentProfile.workspaceOwnerUid);
      setMembers(rows);
    } catch (err) {
      setError(formatReadableError(err));
    } finally {
      setLoading(false);
    }
  }, [currentProfile]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const memberNameByUid = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) {
      map.set(m.uid, m.displayName || m.email);
    }
    return map;
  }, [members]);

  function handleRoleChange(nextRole: WorkspaceRole) {
    setSelectedRole(nextRole);
    setAllowedViews(getDefaultViewsForRole(nextRole));
  }

  function toggleView(list: ViewId[], id: ViewId, setter: (next: ViewId[]) => void) {
    if (list.includes(id)) {
      const filtered = list.filter((v) => v !== id);
      setter(filtered.length > 0 ? filtered : [id]);
    } else {
      setter([...list, id]);
    }
  }

  async function handleCreateMember(e: FormEvent) {
    e.preventDefault();
    if (!currentProfile || creatableRoles.length === 0) return;
    setBusyKey('create');
    setError(null);
    try {
      const created = await createWorkspaceMember(currentProfile, {
        displayName,
        email,
        password,
        role: selectedRole,
        assignedTatami: assignedTatami || null,
        allowedViews,
      });
      setDisplayName('');
      setEmail('');
      setPassword('');
      if (currentProfile.workspaceRole !== 'tatami_manager') {
        setAssignedTatami('');
      }
      setAllowedViews(getDefaultViewsForRole(selectedRole));
      onNotify(
        `Created ${formatWorkspaceRoleLabel(created.workspaceRole)} login for ${created.displayName}.`,
        'success',
      );
      await loadMembers();
    } catch (err) {
      const msg = formatReadableError(err);
      setError(msg);
      onNotify(msg, 'error');
    } finally {
      setBusyKey(null);
    }
  }

  function startEdit(member: WorkspaceUserProfile) {
    setEditingUid(member.uid);
    setEditRole(member.workspaceRole);
    setEditTatami(member.assignedTatami ?? '');
    setEditViews(resolveEffectiveAllowedViews(member));
  }

  async function handleSaveEdit(member: WorkspaceUserProfile) {
    if (!currentProfile) return;
    setBusyKey(`edit:${member.uid}`);
    setError(null);
    try {
      await updateWorkspaceMember(currentProfile, member, {
        role: editRole,
        assignedTatami: editTatami || null,
        allowedViews: editViews,
      });
      setEditingUid(null);
      onNotify(`Updated access for ${member.displayName}.`, 'success');
      await loadMembers();
    } catch (err) {
      const msg = formatReadableError(err);
      setError(msg);
      onNotify(msg, 'error');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleActive(member: WorkspaceUserProfile) {
    if (!currentProfile) return;
    setBusyKey(`toggle:${member.uid}`);
    setError(null);
    try {
      const nextActive = !member.active;
      await updateWorkspaceMember(currentProfile, member, { active: nextActive });
      onNotify(
        nextActive
          ? `Re-enabled access for ${member.displayName}.`
          : `Disabled access for ${member.displayName}.`,
        'success',
      );
      await loadMembers();
    } catch (err) {
      const msg = formatReadableError(err);
      setError(msg);
      onNotify(msg, 'error');
    } finally {
      setBusyKey(null);
    }
  }

  if (!currentProfile) return null;

  const groupedRoles: WorkspaceRole[] = [
    'organizer',
    'manager',
    'tatami_manager',
    'scorer',
    'grand_podium',
    'check_in',
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight font-display text-[#27251F] dark:text-[#F5F2EB]">
              Team &amp; Access
            </h1>
            <span
              className={`px-2.5 py-0.5 text-[11px] font-semibold border rounded-[8px] ${ROLE_BADGE_CLASSES[currentProfile.workspaceRole]}`}
            >
              {formatWorkspaceRoleLabel(currentProfile.workspaceRole)}
            </span>
          </div>
          <p className="text-sm text-[#716D65] dark:text-[#A8A298] max-w-2xl">
            {getWorkspaceRoleDescription(currentProfile.workspaceRole)}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadMembers()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] border border-[#D8D0C2] dark:border-[#2A2E38] bg-[#FFFDF9] dark:bg-[#14161B] hover:bg-[#F5F0E5] dark:hover:bg-[#1C1F26] disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh Roster
        </button>
      </div>

      {/* Hierarchy Strip */}
      <div className="rounded-[14px] bg-[#FFFDF9] dark:bg-[#111318] border border-[#E8E2D8] dark:border-[#262A33] px-4 py-3 flex flex-wrap items-center gap-2 text-xs">
        <ShieldCheck className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37] shrink-0" aria-hidden="true" />
        <span className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">Hierarchy:</span>
        <span className="text-[#716D65] dark:text-[#D1D5DB]">
          Organizer → Manager → Tatami Manager → Scorer
        </span>
        <span className="text-[#D8D0C2] dark:text-[#3A3E4A]">|</span>
        <span className="text-[#716D65] dark:text-[#D1D5DB]">
          Dedicated desks: Grand Podium &amp; Check-In
        </span>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[12px] bg-[#C83E35]/10 border border-[#C83E35]/35 px-4 py-3 text-xs text-[#B42318] dark:text-[#F87171]"
        >
          {error}
        </div>
      )}

      {/* Add Team Login Form */}
      {creatableRoles.length > 0 && (
        <form
          onSubmit={handleCreateMember}
          className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111318] border border-[#E8E2D8] dark:border-[#262A33] p-5 sm:p-6 space-y-5 shadow-2xs"
        >
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37]" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
              Add Team Login
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Full name or desk label"
              className="px-3.5 py-2.5 text-xs rounded-[10px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B7280] focus:outline-none focus:border-[#B9954D] dark:focus:border-[#D4AF37]"
            />
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email address"
              className="px-3.5 py-2.5 text-xs rounded-[10px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B7280] focus:outline-none focus:border-[#B9954D] dark:focus:border-[#D4AF37]"
            />
            <div className="relative">
              <Lock
                className="w-3.5 h-3.5 text-[#A09A90] dark:text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password (6+ chars)"
                className="w-full pl-8 pr-9 py-2.5 text-xs rounded-[10px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B7280] focus:outline-none focus:border-[#B9954D] dark:focus:border-[#D4AF37]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#A09A90] hover:text-[#27251F] dark:text-[#6B7280] dark:hover:text-[#F5F2EB]"
              >
                {showPassword ? (
                  <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
            <select
              aria-label="Role"
              value={selectedRole}
              onChange={(e) => handleRoleChange(e.target.value as WorkspaceRole)}
              className="px-3.5 py-2.5 text-xs rounded-[10px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D] dark:focus:border-[#D4AF37]"
            >
              {creatableRoles.map((role) => (
                <option key={role} value={role}>
                  {formatWorkspaceRoleLabel(role)}
                </option>
              ))}
            </select>
            <select
              aria-label="Assigned Tatami"
              value={assignedTatami}
              disabled={
                currentProfile.workspaceRole === 'tatami_manager' &&
                Boolean(currentProfile.assignedTatami)
              }
              onChange={(e) => setAssignedTatami(e.target.value)}
              className="px-3.5 py-2.5 text-xs rounded-[10px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D] dark:focus:border-[#D4AF37] disabled:opacity-60"
            >
              <option value="">All Mats</option>
              {matOptions.map((mat) => (
                <option key={mat} value={mat}>
                  {mat}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
                Allowed Views for This Account
              </span>
              <button
                type="button"
                onClick={() => setAllowedViews(getDefaultViewsForRole(selectedRole))}
                className="text-[11px] font-semibold text-[#B9954D] dark:text-[#D4AF37] hover:underline"
              >
                Reset to {formatWorkspaceRoleLabel(selectedRole)} defaults
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {ALL_ASSIGNABLE_VIEWS.map((view) => {
                const checked = allowedViews.includes(view.id);
                return (
                  <label
                    key={view.id}
                    className={`flex items-center gap-2 px-3 py-2 rounded-[9px] border text-xs cursor-pointer select-none transition-colors ${
                      checked
                        ? 'bg-[#EDE5D2] dark:bg-[#D4AF37]/12 border-[#B9954D]/50 dark:border-[#D4AF37]/40 text-[#27251F] dark:text-[#F5DE8C] font-medium'
                        : 'bg-[#F7F4ED] dark:bg-[#0C0D10] border-[#E8E2D8] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleView(allowedViews, view.id, setAllowedViews)}
                      className="rounded accent-[#B9954D] dark:accent-[#D4AF37]"
                    />
                    <span className="truncate">{view.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
              You stay signed in while creating team logins. Accounts can be disabled anytime below.
            </p>
            <button
              type="submit"
              disabled={busyKey === 'create'}
              className="px-5 py-2.5 rounded-[10px] text-xs font-bold text-white dark:text-[#0C0D10] bg-[#B9954D] dark:bg-[#D4AF37] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] disabled:opacity-50 transition-colors"
            >
              {busyKey === 'create'
                ? 'Creating Login…'
                : `Create ${formatWorkspaceRoleLabel(selectedRole)}`}
            </button>
          </div>
        </form>
      )}

      {/* Team Directory */}
      <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111318] border border-[#E8E2D8] dark:border-[#262A33] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E8E2D8] dark:border-[#262A33] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37]" aria-hidden="true" />
            <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
              Team Directory ({members.length})
            </h2>
          </div>
        </div>

        {loading && members.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#716D65] dark:text-[#9CA3AF]">
            Loading team roster…
          </div>
        ) : members.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#716D65] dark:text-[#9CA3AF]">
            No team accounts found yet.
          </div>
        ) : (
          <div className="divide-y divide-[#E8E2D8] dark:divide-[#262A33]">
            {groupedRoles.map((role) => {
              const roleMembers = members.filter((m) => m.workspaceRole === role);
              if (roleMembers.length === 0) return null;
              return (
                <div key={role} className="p-4 sm:p-5 space-y-3">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider border rounded-[6px] ${ROLE_BADGE_CLASSES[role]}`}
                    >
                      {formatWorkspaceRoleLabel(role)}
                    </span>
                    <span className="text-[11px] text-[#716D65] dark:text-[#9CA3AF] font-mono-tabular">
                      {roleMembers.length}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {roleMembers.map((member) => {
                      const canManage = canManageTargetAccount(currentProfile, member);
                      const isEditing = editingUid === member.uid;
                      const isSelf = member.uid === currentProfile.uid;
                      const parentName =
                        member.parentUid && member.workspaceRole !== 'organizer'
                          ? memberNameByUid.get(member.parentUid)
                          : null;

                      return (
                        <div
                          key={member.uid}
                          className="rounded-[12px] bg-[#F7F4ED]/70 dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3.5 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-semibold text-[#27251F] dark:text-[#F5F2EB] truncate">
                                  {member.displayName}
                                </span>
                                {isSelf && (
                                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
                                    (You)
                                  </span>
                                )}
                                {member.assignedTatami && (
                                  <span className="px-2 py-0.5 text-[10px] font-semibold rounded-[6px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB]">
                                    {member.assignedTatami}
                                  </span>
                                )}
                                <span
                                  className={`px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded-[6px] border ${
                                    member.active
                                      ? 'bg-[#16A34A]/10 text-[#15803D] dark:text-[#6EE7B7] border-[#16A34A]/30'
                                      : 'bg-[#6B7280]/15 text-[#6B7280] dark:text-[#9CA3AF] border-[#6B7280]/30'
                                  }`}
                                >
                                  {member.active ? 'Active' : 'Disabled'}
                                </span>
                              </div>
                              <div className="text-[11px] text-[#716D65] dark:text-[#9CA3AF] mt-0.5 flex flex-wrap items-center gap-2">
                                <span className="truncate">{member.email}</span>
                                {parentName && (
                                  <span className="text-[#A09A90] dark:text-[#6B7280]">
                                    · under {parentName}
                                  </span>
                                )}
                              </div>
                            </div>

                            {canManage && !isEditing && (
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => startEdit(member)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] text-[11px] font-semibold border border-[#D8D0C2] dark:border-[#262A33] bg-[#FFFDF9] dark:bg-[#14161B] hover:bg-[#EDE5D2] dark:hover:bg-[#1C1F26] transition-colors"
                                >
                                  <Edit3 className="w-3 h-3" aria-hidden="true" />
                                  Edit Access
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `toggle:${member.uid}`}
                                  onClick={() => void handleToggleActive(member)}
                                  className={`px-2.5 py-1.5 rounded-[8px] text-[11px] font-semibold border disabled:opacity-50 transition-colors ${
                                    member.active
                                      ? 'border-[#C83E35]/35 text-[#B42318] dark:text-[#F87171] hover:bg-[#C83E35]/10'
                                      : 'border-[#16A34A]/35 text-[#15803D] dark:text-[#6EE7B7] hover:bg-[#16A34A]/10'
                                  }`}
                                >
                                  {member.active ? 'Disable' : 'Enable'}
                                </button>
                              </div>
                            )}
                          </div>

                          {isEditing && (
                            <div className="pt-3 border-t border-[#E8E2D8] dark:border-[#262A33] space-y-3">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <select
                                  aria-label="Edit role"
                                  value={editRole}
                                  onChange={(e) => {
                                    const r = e.target.value as WorkspaceRole;
                                    setEditRole(r);
                                    setEditViews(getDefaultViewsForRole(r));
                                  }}
                                  className="px-3 py-2 text-xs rounded-[9px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33]"
                                >
                                  {creatableRoles.map((r) => (
                                    <option key={r} value={r}>
                                      {formatWorkspaceRoleLabel(r)}
                                    </option>
                                  ))}
                                </select>
                                <select
                                  aria-label="Edit assigned Tatami"
                                  value={editTatami}
                                  onChange={(e) => setEditTatami(e.target.value)}
                                  className="px-3 py-2 text-xs rounded-[9px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33]"
                                >
                                  <option value="">All Mats</option>
                                  {matOptions.map((mat) => (
                                    <option key={mat} value={mat}>
                                      {mat}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                                {ALL_ASSIGNABLE_VIEWS.map((view) => {
                                  const checked = editViews.includes(view.id);
                                  return (
                                    <label
                                      key={view.id}
                                      className={`flex items-center gap-2 px-2.5 py-1.5 rounded-[8px] border text-[11px] cursor-pointer select-none ${
                                        checked
                                          ? 'bg-[#EDE5D2] dark:bg-[#D4AF37]/12 border-[#B9954D]/50 dark:border-[#D4AF37]/40 text-[#27251F] dark:text-[#F5DE8C]'
                                          : 'bg-[#FFFDF9] dark:bg-[#14161B] border-[#E8E2D8] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF]'
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() =>
                                          toggleView(editViews, view.id, setEditViews)
                                        }
                                        className="rounded accent-[#B9954D] dark:accent-[#D4AF37]"
                                      />
                                      <span className="truncate">{view.label}</span>
                                    </label>
                                  );
                                })}
                              </div>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={busyKey === `edit:${member.uid}`}
                                  onClick={() => void handleSaveEdit(member)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] text-[11px] font-bold text-white dark:text-[#0C0D10] bg-[#B9954D] dark:bg-[#D4AF37] disabled:opacity-50"
                                >
                                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                                  {busyKey === `edit:${member.uid}` ? 'Saving…' : 'Save Changes'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingUid(null)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[8px] text-[11px] font-semibold border border-[#D8D0C2] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF]"
                                >
                                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="px-5 py-3 border-t border-[#E8E2D8] dark:border-[#262A33] bg-[#F7F4ED]/50 dark:bg-[#0C0D10] text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
          Disabling a team login immediately blocks their access to this workspace. Note that password login records can only be permanently deleted from Firebase Console → Authentication → Users.
        </div>
      </div>
    </div>
  );
}
