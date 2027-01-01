import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  History,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Trash2,
  Trophy,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import { auth, firebaseProjectId, firestoreDatabaseId } from '../lib/firebase';
import {
  bootstrapMainOperator,
  canManageOperators,
  createOperatorWithLogin,
  deleteTournamentByOperator,
  formatOperatorRoleLabel,
  getOperatorRecord,
  isMainOperatorEmail,
  isOperatorRoleAllowed,
  listAllUsersWithTournaments,
  listOperatorAuditLogs,
  listOperators,
  MAIN_OPERATOR_EMAIL,
  removeOperator,
  saveUserOperatorNote,
  setTournamentFrozenByOperator,
  setUserSuspended,
  upsertOperator,
  wipeUserAccountData,
  type ManagedUserRecord,
  type OperatorAuditLogEntry,
  type OperatorRecord,
  type OperatorRole,
} from '../lib/operatorApi';
import { createOrganizerAccount } from '../lib/workspaceUsersApi';
import { formatWorkspaceRoleLabel, type WorkspaceRole } from '../utils/workspaceRoles';
import { KaaiEmblem } from './KaaiLogo';

export function isOperatorPortalMode(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('operator') === '1';
}

type OperatorTab = 'overview' | 'users' | 'operators' | 'audit';

function formatAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
    return 'Invalid operator email or password.';
  }
  if (code === 'auth/user-not-found') {
    return 'No Firebase Auth account exists for this email.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many sign-in attempts. Please wait a moment and try again.';
  }
  if (code === 'auth/invalid-email') {
    return 'Enter a valid email address.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error while reaching Firebase Authentication.';
  }
  return err instanceof Error ? err.message : 'Sign-in failed. Please try again.';
}

function formatReadableError(err: unknown): string {
  if (!(err instanceof Error)) return 'Operation failed.';
  try {
    const parsed = JSON.parse(err.message) as { error?: string };
    if (parsed?.error) return parsed.error;
  } catch {
    // Plain error message
  }
  return err.message;
}

function formatDateTime(value: string | number | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function roleBadgeClasses(role: OperatorRole): string {
  if (role === 'super_admin') {
    return 'bg-[#D4AF37]/15 text-[#F5DE8C] border-[#D4AF37]/40';
  }
  if (role === 'dev') {
    return 'bg-[#3B82F6]/15 text-[#93C5FD] border-[#3B82F6]/40';
  }
  return 'bg-[#10B981]/15 text-[#6EE7B7] border-[#10B981]/40';
}

function actionBadgeLabel(action: string): string {
  return action.replace(/_/g, ' ');
}

export function OperatorPortalPage() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [operatorRecord, setOperatorRecord] = useState<OperatorRecord | null>(null);
  const [checkingRole, setCheckingRole] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [roleInfo, setRoleInfo] = useState<string | null>(null);
  const [bootstrapBusy, setBootstrapBusy] = useState(false);

  // Login form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginInfo, setLoginInfo] = useState<string | null>(null);

  // Console state
  const [tab, setTab] = useState<OperatorTab>('overview');
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [users, setUsers] = useState<ManagedUserRecord[]>([]);
  const [operators, setOperators] = useState<OperatorRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<OperatorAuditLogEntry[]>([]);

  // Users tab state
  const [userSearch, setUserSearch] = useState('');
  const [expandedUid, setExpandedUid] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmWipeUid, setConfirmWipeUid] = useState<string | null>(null);
  const [confirmDeleteTournamentKey, setConfirmDeleteTournamentKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Create Organizer form state (for paying clients)
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgEmail, setNewOrgEmail] = useState('');
  const [newOrgPassword, setNewOrgPassword] = useState('');
  const [showNewOrgPassword, setShowNewOrgPassword] = useState(false);
  const [newOrgNote, setNewOrgNote] = useState('');
  const [newOrgSendVerify, setNewOrgSendVerify] = useState(true);

  // Operators tab state
  const [addOpMode, setAddOpMode] = useState<'create' | 'promote' | 'uid'>('create');
  const [newOpUid, setNewOpUid] = useState('');
  const [newOpEmail, setNewOpEmail] = useState('');
  const [newOpPassword, setNewOpPassword] = useState('');
  const [showNewOpPassword, setShowNewOpPassword] = useState(false);
  const [newOpSendVerify, setNewOpSendVerify] = useState(true);
  const [newOpName, setNewOpName] = useState('');
  const [newOpRole, setNewOpRole] = useState<OperatorRole>('moderator');
  const [promoteUid, setPromoteUid] = useState('');
  const [confirmRemoveOpUid, setConfirmRemoveOpUid] = useState<string | null>(null);

  // Audit tab state
  const [auditSearch, setAuditSearch] = useState('');

  const showBanner = useCallback((kind: 'success' | 'error', text: string) => {
    setBanner({ kind, text });
  }, []);

  const copyText = useCallback(async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  }, []);

  const verifyRole = useCallback(async (u: User) => {
    setCheckingRole(true);
    setRoleError(null);
    try {
      const rec = await getOperatorRecord(u.uid);
      setOperatorRecord(rec);
    } catch (err) {
      setOperatorRecord(null);
      setRoleError(formatReadableError(err));
    } finally {
      setCheckingRole(false);
    }
  }, []);

  useEffect(() => {
    return onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
      if (u) {
        void verifyRole(u);
      } else {
        setOperatorRecord(null);
        setUsers([]);
        setOperators([]);
        setAuditLogs([]);
      }
    });
  }, [verifyRole]);

  const isAuthorized = Boolean(user && isOperatorRoleAllowed(operatorRecord));
  const isSuperAdmin = Boolean(isAuthorized && canManageOperators(operatorRecord));

  const loadConsoleData = useCallback(async () => {
    if (!isAuthorized) return;
    setLoadingData(true);
    setDataError(null);
    try {
      const [userRows, opRows, logRows] = await Promise.all([
        listAllUsersWithTournaments(),
        listOperators(),
        listOperatorAuditLogs(100),
      ]);
      setUsers(userRows);
      setNoteDrafts((prev) => {
        const next = { ...prev };
        for (const row of userRows) {
          if (next[row.uid] === undefined) next[row.uid] = row.operatorNote;
        }
        return next;
      });
      setOperators(opRows);
      setAuditLogs(logRows);
    } catch (err) {
      setDataError(formatReadableError(err));
    } finally {
      setLoadingData(false);
    }
  }, [isAuthorized]);

  useEffect(() => {
    if (isAuthorized) {
      void loadConsoleData();
    }
  }, [isAuthorized, loadConsoleData]);

  const stats = useMemo(() => {
    const totalTournaments = users.reduce((sum, u) => sum + u.tournaments.length, 0);
    const totalAthletes = users.reduce(
      (sum, u) => sum + u.tournaments.reduce((ts, t) => ts + t.athleteCount, 0),
      0,
    );
    const suspendedUsers = users.filter((u) => u.suspended).length;
    const activeOperators = operators.filter((o) => o.active).length;
    return {
      totalUsers: users.length,
      totalTournaments,
      totalAthletes,
      suspendedUsers,
      activeOperators,
      auditEvents: auditLogs.length,
    };
  }, [users, operators, auditLogs]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.displayIdentifier.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q) ||
        u.operatorNote.toLowerCase().includes(q) ||
        u.tournaments.some((t) => t.name.toLowerCase().includes(q)),
    );
  }, [users, userSearch]);

  const filteredLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        l.action.toLowerCase().includes(q) ||
        (l.actorEmail ?? '').toLowerCase().includes(q) ||
        (l.targetUid ?? '').toLowerCase().includes(q) ||
        (l.targetTournamentId ?? '').toLowerCase().includes(q) ||
        (l.detail ?? '').toLowerCase().includes(q),
    );
  }, [auditLogs, auditSearch]);

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setLoginInfo(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setLoginError('Enter your operator email address.');
      return;
    }
    if (password.length < 6) {
      setLoginError('Enter your password (at least 6 characters).');
      return;
    }
    setLoginBusy(true);
    try {
      await signInWithEmailAndPassword(auth, cleanEmail, password);
      setPassword('');
    } catch (err) {
      setLoginError(formatAuthError(err));
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleResetPassword() {
    setLoginError(null);
    setLoginInfo(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setLoginError('Enter your operator email above, then click Forgot password.');
      return;
    }
    setResetBusy(true);
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
      setLoginInfo(`Password reset link sent to ${cleanEmail}. Check your inbox and spam folder.`);
    } catch (err) {
      setLoginError(formatAuthError(err));
    } finally {
      setResetBusy(false);
    }
  }

  async function handleToggleSuspend(target: ManagedUserRecord) {
    if (!user || !operatorRecord) return;
    const nextSuspended = !target.suspended;
    const note = noteDrafts[target.uid] ?? target.operatorNote;
    setBusyKey(`suspend:${target.uid}`);
    try {
      await setUserSuspended({ user, record: operatorRecord }, target.uid, nextSuspended, note);
      showBanner(
        'success',
        nextSuspended
          ? `Suspended ${target.displayIdentifier}. They will be blocked from signing in to the organizer workspace.`
          : `Restored access for ${target.displayIdentifier}.`,
      );
      await loadConsoleData();
    } catch (err) {
      showBanner('error', formatReadableError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveNote(target: ManagedUserRecord) {
    if (!user || !operatorRecord) return;
    const note = noteDrafts[target.uid] ?? '';
    setBusyKey(`note:${target.uid}`);
    try {
      await saveUserOperatorNote({ user, record: operatorRecord }, target.uid, note);
      showBanner('success', `Saved moderation note for ${target.displayIdentifier}.`);
      await loadConsoleData();
    } catch (err) {
      showBanner('error', formatReadableError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggleFreeze(target: ManagedUserRecord, tid: string, name: string, currentlyFrozen: boolean) {
    if (!user || !operatorRecord) return;
    const key = `freeze:${target.uid}:${tid}`;
    setBusyKey(key);
    try {
      await setTournamentFrozenByOperator(
        { user, record: operatorRecord },
        target.uid,
        tid,
        !currentlyFrozen,
        name,
      );
      showBanner('success', `${!currentlyFrozen ? 'Froze' : 'Unfroze'} "${name}".`);
      await loadConsoleData();
    } catch (err) {
      showBanner('error', formatReadableError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteTournament(target: ManagedUserRecord, tid: string, name: string) {
    if (!user || !operatorRecord) return;
    const key = `delT:${target.uid}:${tid}`;
    setBusyKey(key);
    try {
      await deleteTournamentByOperator({ user, record: operatorRecord }, target.uid, tid, name);
      setConfirmDeleteTournamentKey(null);
      showBanner('success', `Deleted tournament "${name}".`);
      await loadConsoleData();
    } catch (err) {
      showBanner('error', formatReadableError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleWipeUser(target: ManagedUserRecord) {
    if (!user || !operatorRecord) return;
    setBusyKey(`wipe:${target.uid}`);
    try {
      const res = await wipeUserAccountData(
        { user, record: operatorRecord },
        target.uid,
        target.displayIdentifier,
      );
      setConfirmWipeUid(null);
      if (expandedUid === target.uid) setExpandedUid(null);
      showBanner(
        'success',
        `Wiped profile and ${res.deletedTournaments} tournament(s) for ${target.displayIdentifier}. To also remove their login email, delete UID ${target.uid} in Firebase Console → Authentication → Users.`,
      );
      await loadConsoleData();
    } catch (err) {
      showBanner('error', formatReadableError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCreateOrganizer(e: FormEvent) {
    e.preventDefault();
    if (!user || !operatorRecord) return;
    setBusyKey('createOrg');
    try {
      const res = await createOrganizerAccount(
        { user, record: operatorRecord },
        {
          email: newOrgEmail,
          password: newOrgPassword,
          displayName: newOrgName,
          note: newOrgNote,
          sendVerification: newOrgSendVerify,
        },
      );
      setNewOrgName('');
      setNewOrgEmail('');
      setNewOrgPassword('');
      setNewOrgNote('');
      showBanner(
        'success',
        `Created Organizer account for ${res.profile.displayName} (${res.profile.email})${res.verificationSent ? ' and sent a verification email' : ''}. They can now sign in and add their Managers, Tatami Managers, Scorers, and Desks.`,
      );
      await loadConsoleData();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/email-already-in-use') {
        showBanner('error', 'An account with that email already exists.');
      } else {
        showBanner('error', formatReadableError(err));
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddOperator(e: FormEvent) {
    e.preventDefault();
    if (!user || !operatorRecord || !isSuperAdmin) return;
    setBusyKey('addOp');
    try {
      if (addOpMode === 'create') {
        const created = await createOperatorWithLogin(
          { user, record: operatorRecord },
          {
            email: newOpEmail,
            password: newOpPassword,
            role: newOpRole,
            displayName: newOpName,
            sendVerification: newOpSendVerify,
          },
        );
        setNewOpEmail('');
        setNewOpPassword('');
        setNewOpName('');
        setNewOpRole('moderator');
        showBanner(
          'success',
          `Created ${created.email} as ${formatOperatorRoleLabel(newOpRole)}${created.verificationSent ? ' and sent a verification email' : ''}. They can sign in right away at ?operator=1.`,
        );
      } else if (addOpMode === 'promote') {
        const selected = users.find((u) => u.uid === promoteUid);
        if (!selected) {
          throw new Error('Select an existing user from the dropdown.');
        }
        const emailLabel = selected.displayIdentifier.includes('@')
          ? selected.displayIdentifier
          : undefined;
        await upsertOperator({ user, record: operatorRecord }, selected.uid, {
          role: newOpRole,
          active: true,
          email: emailLabel,
          displayName: newOpName || selected.displayIdentifier,
        });
        setPromoteUid('');
        setNewOpName('');
        setNewOpRole('moderator');
        showBanner(
          'success',
          `Granted ${formatOperatorRoleLabel(newOpRole)} access to ${selected.displayIdentifier}.`,
        );
      } else {
        await upsertOperator({ user, record: operatorRecord }, newOpUid, {
          role: newOpRole,
          active: true,
          email: newOpEmail,
          displayName: newOpName,
        });
        setNewOpUid('');
        setNewOpEmail('');
        setNewOpName('');
        setNewOpRole('moderator');
        showBanner('success', 'Operator access saved.');
      }
      await loadConsoleData();
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/email-already-in-use') {
        const existingMatch = users.find(
          (u) => u.displayIdentifier.toLowerCase() === newOpEmail.trim().toLowerCase(),
        );
        if (existingMatch) {
          setAddOpMode('promote');
          setPromoteUid(existingMatch.uid);
          showBanner(
            'error',
            `${newOpEmail.trim()} already has an account—switched to Promote Existing User so you can grant them access in one click.`,
          );
        } else {
          showBanner(
            'error',
            'That email already exists in Firebase Authentication. Use Promote Existing User (or Advanced: By UID) to grant access.',
          );
        }
      } else {
        showBanner('error', formatReadableError(err));
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSendOperatorReset(op: OperatorRecord) {
    if (!op.email) return;
    setBusyKey(`resetOp:${op.uid}`);
    try {
      await sendPasswordResetEmail(auth, op.email);
      showBanner('success', `Password reset email sent to ${op.email}.`);
    } catch (err) {
      showBanner('error', formatAuthError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleUpdateOperator(op: OperatorRecord, nextRole: OperatorRole, nextActive: boolean) {
    if (!user || !operatorRecord || !isSuperAdmin) return;
    setBusyKey(`op:${op.uid}`);
    try {
      await upsertOperator({ user, record: operatorRecord }, op.uid, {
        role: nextRole,
        active: nextActive,
        email: op.email,
        displayName: op.displayName,
      });
      showBanner('success', `Updated operator record for ${op.email || op.uid}.`);
      await loadConsoleData();
    } catch (err) {
      showBanner('error', formatReadableError(err));
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemoveOperator(op: OperatorRecord) {
    if (!user || !operatorRecord || !isSuperAdmin) return;
    setBusyKey(`rmOp:${op.uid}`);
    try {
      await removeOperator({ user, record: operatorRecord }, op.uid, op.email || op.uid);
      setConfirmRemoveOpUid(null);
      showBanner('success', `Removed operator access for ${op.email || op.uid}.`);
      await loadConsoleData();
    } catch (err) {
      showBanner('error', formatReadableError(err));
    } finally {
      setBusyKey(null);
    }
  }

  if (!authReady || checkingRole) {
    return (
      <div className="min-h-screen bg-[#0C0D10] text-[#F5F2EB] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <KaaiEmblem className="w-12 h-12 rounded-[12px] animate-pulse" />
          <p className="text-xs text-[#9CA3AF]">Verifying owner credentials…</p>
        </div>
      </div>
    );
  }

  // Signed-out Owner Login screen
  if (!user) {
    return (
      <div className="min-h-screen bg-[#0C0D10] text-[#F5F2EB] flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md space-y-6">
          <div className="flex flex-col items-center text-center gap-3">
            <div className="relative">
              <KaaiEmblem className="w-14 h-14 rounded-[14px] ring-1 ring-[#D4AF37]/40 shadow-lg" />
              <div className="w-6 h-6 rounded-full bg-[#D4AF37] text-[#0C0D10] flex items-center justify-center absolute -bottom-1.5 -right-1.5 ring-2 ring-[#0C0D10]">
                <Shield className="w-3.5 h-3.5" aria-hidden="true" />
              </div>
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight font-display text-[#F5F2EB]">
                KAAI Owner Portal
              </h1>
              <p className="text-xs text-[#9CA3AF] mt-1">
                Owner Login — provision Organizer accounts for paying clients and manage platform access.
              </p>
            </div>
          </div>

          <div className="rounded-[18px] bg-[#14161B] border border-[#262A33] p-6 sm:p-7 shadow-2xl space-y-5">
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="op-email"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]"
                >
                  Owner Email
                </label>
                <input
                  id="op-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={MAIN_OPERATOR_EMAIL}
                  disabled={loginBusy}
                  className="w-full px-3.5 py-2.5 text-sm rounded-[10px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37] transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="op-password"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]"
                  >
                    Password
                  </label>
                  <button
                    type="button"
                    disabled={loginBusy || resetBusy}
                    onClick={() => void handleResetPassword()}
                    className="text-[11px] font-semibold text-[#D4AF37] hover:text-[#E5C65C] disabled:opacity-50 transition-colors"
                  >
                    {resetBusy ? 'Sending…' : 'Forgot password?'}
                  </button>
                </div>
                <div className="relative">
                  <Lock
                    className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="op-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter operator password"
                    disabled={loginBusy}
                    className="w-full pl-10 pr-10 py-2.5 text-sm rounded-[10px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#F5F2EB] transition-colors"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              {loginInfo && (
                <div
                  role="status"
                  className="rounded-[10px] bg-[#D4AF37]/10 border border-[#D4AF37]/35 px-3.5 py-2.5 text-xs text-[#F5DE8C]"
                >
                  {loginInfo}
                </div>
              )}

              {loginError && (
                <div
                  role="alert"
                  className="rounded-[10px] bg-[#C83E35]/10 border border-[#C83E35]/35 px-3.5 py-2.5 text-xs text-[#F26B61]"
                >
                  {loginError}
                </div>
              )}

              <button
                type="submit"
                disabled={loginBusy}
                className="w-full py-2.5 px-4 rounded-[10px] text-xs font-bold tracking-wide bg-[#D4AF37] hover:bg-[#E0BD4D] disabled:opacity-60 text-[#0C0D10] transition-colors"
              >
                {loginBusy ? 'Signing In…' : 'Sign In to Owner Portal'}
              </button>
            </form>

            <div className="pt-3 border-t border-[#262A33] flex items-center justify-between text-[11px] text-[#9CA3AF]">
              <a
                href={import.meta.env.BASE_URL}
                className="inline-flex items-center gap-1.5 hover:text-[#F5F2EB] transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                Back to App
              </a>
              <span className="text-[#6B7280]">No shared passwords stored in code</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Signed in, but not an active operator in Firestore allowlist
  if (!isAuthorized) {
    return (
      <div className="min-h-screen bg-[#0C0D10] text-[#F5F2EB] flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-lg rounded-[18px] bg-[#14161B] border border-[#262A33] p-6 sm:p-7 shadow-2xl space-y-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-[12px] bg-[#C83E35]/15 border border-[#C83E35]/40 text-[#F26B61] flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-bold font-display text-[#F5F2EB]">
                Owner Access Required
              </h1>
              <p className="text-xs text-[#9CA3AF] mt-1 leading-relaxed">
                Signed in as <span className="text-[#F5F2EB] font-medium">{user.email || 'Account'}</span>,
                but this account does not have an active owner or admin role in MySQL Cloud.
              </p>
            </div>
          </div>

          {roleInfo && (
            <div
              role="status"
              className="rounded-[10px] bg-[#10B981]/10 border border-[#10B981]/35 px-3.5 py-2.5 text-xs text-[#6EE7B7]"
            >
              {roleInfo}
            </div>
          )}

          {roleError && (
            <div
              role="alert"
              className="rounded-[10px] bg-[#C83E35]/10 border border-[#C83E35]/35 px-3.5 py-2.5 text-xs text-[#F26B61]"
            >
              {roleError}
            </div>
          )}

          {isMainOperatorEmail(user.email) && (
            <div className="rounded-[12px] bg-[#D4AF37]/10 border border-[#D4AF37]/40 p-4 space-y-3">
              <p className="text-xs font-semibold text-[#F5DE8C]">
                Main Operator Account Detected ({MAIN_OPERATOR_EMAIL})
              </p>
              {user.emailVerified ? (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-[#D1D5DB] leading-relaxed">
                    Your email is verified. Click below to activate this account as the main Super Admin.
                  </p>
                  <button
                    type="button"
                    disabled={bootstrapBusy}
                    onClick={async () => {
                      setBootstrapBusy(true);
                      setRoleError(null);
                      setRoleInfo(null);
                      try {
                        const created = await bootstrapMainOperator(user);
                        setOperatorRecord(created);
                      } catch (err) {
                        setRoleError(formatReadableError(err));
                      } finally {
                        setBootstrapBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] text-xs font-bold bg-[#D4AF37] text-[#0C0D10] hover:bg-[#E0BD4D] disabled:opacity-50 transition-colors"
                  >
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                    {bootstrapBusy ? 'Activating…' : 'Activate Main Super Admin'}
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-[#D1D5DB] leading-relaxed">
                    Verify <span className="font-mono-tabular text-[#F5F2EB]">{MAIN_OPERATOR_EMAIL}</span> to unlock one-click Super Admin activation, or add your UID in Firestore Console below.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={bootstrapBusy}
                      onClick={async () => {
                        setBootstrapBusy(true);
                        setRoleError(null);
                        setRoleInfo(null);
                        try {
                          await sendEmailVerification(user);
                          setRoleInfo(`Verification email sent to ${MAIN_OPERATOR_EMAIL}. Open the link in your inbox, then click Refresh Verification.`);
                        } catch (err) {
                          setRoleError(formatAuthError(err));
                        } finally {
                          setBootstrapBusy(false);
                        }
                      }}
                      className="px-3.5 py-2 rounded-[10px] text-xs font-bold bg-[#D4AF37] text-[#0C0D10] hover:bg-[#E0BD4D] disabled:opacity-50"
                    >
                      Send Verification Email
                    </button>
                    <button
                      type="button"
                      disabled={bootstrapBusy}
                      onClick={async () => {
                        setBootstrapBusy(true);
                        setRoleError(null);
                        setRoleInfo(null);
                        try {
                          await user.reload();
                          await user.getIdToken(true);
                          if (auth.currentUser?.emailVerified) {
                            const created = await bootstrapMainOperator(auth.currentUser);
                            setOperatorRecord(created);
                          } else {
                            setRoleError('Email is not verified yet. Click the link sent to your inbox first.');
                          }
                        } catch (err) {
                          setRoleError(formatReadableError(err));
                        } finally {
                          setBootstrapBusy(false);
                        }
                      }}
                      className="px-3.5 py-2 rounded-[10px] text-xs font-semibold border border-[#D4AF37]/50 text-[#F5DE8C] hover:bg-[#D4AF37]/15 disabled:opacity-50"
                    >
                      Refresh Verification
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="rounded-[12px] bg-[#0C0D10] border border-[#262A33] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                Your Firebase Auth UID
              </span>
              <button
                type="button"
                onClick={() => void copyText(user.uid, 'denied-uid')}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D4AF37] hover:text-[#E5C65C]"
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                {copiedId === 'denied-uid' ? 'Copied' : 'Copy UID'}
              </button>
            </div>
            <div className="font-mono-tabular text-xs text-[#F5F2EB] bg-[#14161B] border border-[#262A33] rounded-[8px] px-3 py-2 break-all">
              {user.uid}
            </div>
          </div>

          <div className="rounded-[12px] bg-[#D4AF37]/5 border border-[#D4AF37]/25 p-4 space-y-2 text-xs text-[#D1D5DB] leading-relaxed">
            <p className="font-semibold text-[#F5DE8C]">
              Manual Super Admin Setup (Firebase Console)
            </p>
            <ol className="list-decimal list-inside space-y-1 text-[11px] text-[#9CA3AF]">
              <li>
                Open Firestore database{' '}
                <span className="font-mono-tabular text-[#E5E7EB]">{firestoreDatabaseId}</span> in
                project <span className="font-mono-tabular text-[#E5E7EB]">{firebaseProjectId}</span>.
              </li>
              <li>
                Create collection <span className="font-mono-tabular text-[#E5E7EB]">operators</span>{' '}
                with document ID set to your UID above.
              </li>
              <li>
                Add fields:{' '}
                <span className="font-mono-tabular text-[#E5E7EB]">role: &quot;super_admin&quot;</span>,{' '}
                <span className="font-mono-tabular text-[#E5E7EB]">active: true</span>,{' '}
                <span className="font-mono-tabular text-[#E5E7EB]">email: &quot;{user.email || MAIN_OPERATOR_EMAIL}&quot;</span>.
              </li>
            </ol>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void verifyRole(user)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] text-xs font-semibold bg-[#D4AF37] text-[#0C0D10] hover:bg-[#E0BD4D] transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Re-check Access
              </button>
              <a
                href={import.meta.env.BASE_URL}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] text-xs font-semibold border border-[#262A33] text-[#E5E7EB] hover:bg-[#1E222B] transition-colors"
              >
                Back to App
              </a>
            </div>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] text-xs font-semibold text-[#F26B61] hover:bg-[#C83E35]/15 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Authorized Operator Dashboard
  return (
    <div className="min-h-screen bg-[#0C0D10] text-[#F5F2EB]">
      <header className="sticky top-0 z-20 bg-[#0C0D10]/95 backdrop-blur border-b border-[#262A33]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <KaaiEmblem className="w-9 h-9 rounded-[10px] ring-1 ring-[#D4AF37]/30 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm sm:text-base font-bold font-display text-[#F5F2EB] truncate">
                  KAAI Owner Portal
                </h1>
                {operatorRecord && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider border rounded-md ${roleBadgeClasses(operatorRecord.role)}`}
                  >
                    <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                    {formatOperatorRoleLabel(operatorRecord.role)}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#9CA3AF] truncate">{user.email || user.uid}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loadingData}
              onClick={() => void loadConsoleData()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] text-xs font-semibold border border-[#262A33] bg-[#14161B] hover:bg-[#1E222B] disabled:opacity-50 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
            <a
              href={import.meta.env.BASE_URL}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] text-xs font-semibold border border-[#262A33] bg-[#14161B] hover:bg-[#1E222B] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              App
            </a>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] text-xs font-semibold border border-[#C83E35]/35 bg-[#C83E35]/10 text-[#F26B61] hover:bg-[#C83E35]/20 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              Sign Out
            </button>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center gap-1 overflow-x-auto">
          {(
            [
              { id: 'overview', label: 'Overview', icon: Shield },
              { id: 'users', label: `Clients & Users (${users.length})`, icon: Users },
              { id: 'operators', label: `Owner Admins (${operators.length})`, icon: ShieldCheck },
              { id: 'audit', label: `Audit Log (${auditLogs.length})`, icon: History },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-[#D4AF37] text-[#F5DE8C]'
                    : 'border-transparent text-[#9CA3AF] hover:text-[#F5F2EB]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {banner && (
          <div
            role={banner.kind === 'error' ? 'alert' : 'status'}
            className={`rounded-[12px] border px-4 py-3 text-xs flex items-start justify-between gap-3 ${
              banner.kind === 'error'
                ? 'bg-[#C83E35]/10 border-[#C83E35]/40 text-[#F26B61]'
                : 'bg-[#10B981]/10 border-[#10B981]/40 text-[#6EE7B7]'
            }`}
          >
            <div className="flex items-start gap-2">
              {banner.kind === 'error' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-[11px] opacity-80 hover:opacity-100 shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {dataError && (
          <div
            role="alert"
            className="rounded-[12px] bg-[#C83E35]/10 border border-[#C83E35]/40 px-4 py-3 text-xs text-[#F26B61]"
          >
            Failed to load console data: {dataError}
          </div>
        )}

        {tab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
              <StatCard label="Total Users" value={stats.totalUsers} icon={Users} />
              <StatCard label="Tournaments" value={stats.totalTournaments} icon={Trophy} />
              <StatCard label="Total Athletes" value={stats.totalAthletes} icon={Database} />
              <StatCard
                label="Suspended"
                value={stats.suspendedUsers}
                icon={Ban}
                highlight={stats.suspendedUsers > 0 ? 'danger' : undefined}
              />
              <StatCard label="Active Operators" value={stats.activeOperators} icon={ShieldCheck} />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 rounded-[14px] bg-[#14161B] border border-[#262A33] overflow-hidden">
                <div className="px-4 py-3 border-b border-[#262A33] flex items-center justify-between">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-[#9CA3AF]">
                    Recent Operator Actions
                  </h2>
                  <button
                    type="button"
                    onClick={() => setTab('audit')}
                    className="text-[11px] font-semibold text-[#D4AF37] hover:text-[#E5C65C]"
                  >
                    View all
                  </button>
                </div>
                {auditLogs.length === 0 ? (
                  <p className="p-6 text-xs text-[#6B7280]">No operator actions logged yet.</p>
                ) : (
                  <div className="divide-y divide-[#262A33]">
                    {auditLogs.slice(0, 6).map((log) => (
                      <div key={log.id} className="px-4 py-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#F5DE8C]">
                              {actionBadgeLabel(log.action)}
                            </span>
                            <span className="text-[11px] text-[#9CA3AF] truncate">
                              by {log.actorEmail || log.actorUid}
                            </span>
                          </div>
                          {log.detail && (
                            <p className="text-xs text-[#D1D5DB] mt-0.5 break-words">{log.detail}</p>
                          )}
                        </div>
                        <span className="text-[10px] text-[#6B7280] font-mono-tabular whitespace-nowrap shrink-0">
                          {formatDateTime(log.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-[14px] bg-[#14161B] border border-[#262A33] p-4 space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#9CA3AF]">
                  Security &amp; Account Deletion Note
                </h2>
                <p className="text-xs text-[#9CA3AF] leading-relaxed">
                  Every action in this console is synced with MySQL Cloud and
                  recorded in the audit log.
                </p>
                <p className="text-xs text-[#9CA3AF] leading-relaxed">
                  <strong className="text-[#F5F2EB]">Wiping a user</strong> immediately removes
                  their MySQL Cloud profile, tournaments, brackets, and live sessions. Because client
                  SDKs cannot delete another user&apos;s password record, remove their login email
                  separately inside{' '}
                  <strong className="text-[#F5DE8C]">
                    Firebase Console → Authentication → Users
                  </strong>
                  .
                </p>
                <div className="pt-2 border-t border-[#262A33] text-[11px] text-[#6B7280] space-y-1 font-mono-tabular">
                  <div>Project: {firebaseProjectId}</div>
                  <div className="break-all">DB: {firestoreDatabaseId}</div>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'users' && (
          <div className="space-y-4">
            <form
              onSubmit={handleCreateOrganizer}
              className="rounded-[14px] bg-[#14161B] border border-[#D4AF37]/35 p-4 sm:p-5 space-y-3.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#D4AF37] shrink-0" aria-hidden="true" />
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#F5DE8C]">
                      Create Organizer Account
                    </h2>
                    <p className="text-[11px] text-[#9CA3AF] mt-0.5">
                      Public signup is disabled. Provision an Organizer login after payment—they can then create their own Managers, Tatami Managers, Scorers, Grand Podium, and Check-In desks.
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <input
                  type="text"
                  required
                  value={newOrgName}
                  onChange={(e) => setNewOrgName(e.target.value)}
                  placeholder="Client / Organizer name"
                  className="px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                />
                <input
                  type="email"
                  required
                  value={newOrgEmail}
                  onChange={(e) => setNewOrgEmail(e.target.value)}
                  placeholder="Organizer email"
                  className="px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                />
                <div className="relative">
                  <input
                    type={showNewOrgPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newOrgPassword}
                    onChange={(e) => setNewOrgPassword(e.target.value)}
                    placeholder="Initial password (6+ chars)"
                    className="w-full pl-3 pr-9 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewOrgPassword((prev) => !prev)}
                    aria-label={showNewOrgPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#F5F2EB]"
                  >
                    {showNewOrgPassword ? (
                      <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <input
                  type="text"
                  value={newOrgNote}
                  onChange={(e) => setNewOrgNote(e.target.value)}
                  placeholder="Plan / payment note (optional)"
                  className="px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                />
                <button
                  type="submit"
                  disabled={busyKey === 'createOrg'}
                  className="px-4 py-2 rounded-[9px] text-xs font-bold bg-[#D4AF37] hover:bg-[#E0BD4D] text-[#0C0D10] disabled:opacity-50 whitespace-nowrap"
                >
                  {busyKey === 'createOrg' ? 'Creating…' : 'Create Organizer'}
                </button>
              </div>

              <label className="inline-flex items-center gap-2 text-[11px] text-[#9CA3AF] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={newOrgSendVerify}
                  onChange={(e) => setNewOrgSendVerify(e.target.checked)}
                  className="rounded border-[#262A33] accent-[#D4AF37]"
                />
                Send verification email to the new Organizer
              </label>
            </form>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search
                  className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search email, phone, UID, note, or tournament…"
                  className="w-full pl-10 pr-3.5 py-2 text-xs rounded-[10px] bg-[#14161B] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
              <span className="text-[11px] text-[#9CA3AF]">
                Showing {filteredUsers.length} of {users.length} accounts
              </span>
            </div>

            {filteredUsers.length === 0 ? (
              <div className="rounded-[14px] bg-[#14161B] border border-[#262A33] p-8 text-center text-xs text-[#6B7280]">
                {loadingData ? 'Loading user accounts…' : 'No user accounts match your filter.'}
              </div>
            ) : (
              <div className="rounded-[14px] bg-[#14161B] border border-[#262A33] divide-y divide-[#262A33] overflow-hidden">
                {filteredUsers.map((target) => {
                  const expanded = expandedUid === target.uid;
                  const athleteSum = target.tournaments.reduce((s, t) => s + t.athleteCount, 0);
                  const noteVal = noteDrafts[target.uid] ?? target.operatorNote;
                  const wsRole: WorkspaceRole = target.workspaceRole ?? 'organizer';
                  return (
                    <div key={target.uid}>
                      <button
                        type="button"
                        onClick={() => setExpandedUid(expanded ? null : target.uid)}
                        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#1A1D24] transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {expanded ? (
                            <ChevronDown className="w-4 h-4 text-[#D4AF37] shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-[#6B7280] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-[#F5F2EB] truncate">
                                {target.displayIdentifier}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wide border ${
                                  wsRole === 'organizer'
                                    ? 'bg-[#D4AF37]/15 text-[#F5DE8C] border-[#D4AF37]/40'
                                    : wsRole === 'manager'
                                      ? 'bg-[#3B82F6]/15 text-[#93C5FD] border-[#3B82F6]/40'
                                      : 'bg-[#1F2430] text-[#D1D5DB] border-[#323846]'
                                }`}
                              >
                                {formatWorkspaceRoleLabel(wsRole)}
                              </span>
                              {target.assignedTatami && (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold border bg-[#14161B] text-[#E5E7EB] border-[#262A33]">
                                  {target.assignedTatami}
                                </span>
                              )}
                              {target.workspaceActive === false && (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wide border bg-[#6B7280]/15 text-[#9CA3AF] border-[#6B7280]/40">
                                  Disabled
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wide border ${
                                  target.suspended
                                    ? 'bg-[#C83E35]/15 text-[#F26B61] border-[#C83E35]/40'
                                    : 'bg-[#10B981]/15 text-[#6EE7B7] border-[#10B981]/40'
                                }`}
                              >
                                {target.suspended ? 'Suspended' : 'Active'}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#6B7280] font-mono-tabular truncate mt-0.5">
                              {target.uid}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-4 shrink-0 text-right">
                          <div className="hidden sm:block">
                            <div className="text-xs font-semibold text-[#F5F2EB] font-mono-tabular">
                              {target.tournaments.length} tournaments
                            </div>
                            <div className="text-[10px] text-[#6B7280] font-mono-tabular">
                              {athleteSum} athletes
                            </div>
                          </div>
                          <div className="hidden md:block text-[10px] text-[#6B7280] font-mono-tabular w-32">
                            {formatDateTime(target.updatedAtIso)}
                          </div>
                        </div>
                      </button>

                      {expanded && (
                        <div className="bg-[#0C0D10]/70 border-t border-[#262A33] p-4 sm:p-5 space-y-5">
                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                            <div className="rounded-[12px] bg-[#14161B] border border-[#262A33] p-4 space-y-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                                  Account Moderation
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void copyText(target.uid, `uid-${target.uid}`)}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D4AF37] hover:text-[#E5C65C]"
                                >
                                  <Copy className="w-3 h-3" aria-hidden="true" />
                                  {copiedId === `uid-${target.uid}` ? 'Copied UID' : 'Copy UID'}
                                </button>
                              </div>

                              <div className="space-y-1.5">
                                <label
                                  htmlFor={`note-${target.uid}`}
                                  className="text-[11px] text-[#9CA3AF]"
                                >
                                  Internal operator note
                                </label>
                                <textarea
                                  id={`note-${target.uid}`}
                                  rows={2}
                                  value={noteVal}
                                  onChange={(e) =>
                                    setNoteDrafts((prev) => ({
                                      ...prev,
                                      [target.uid]: e.target.value,
                                    }))
                                  }
                                  placeholder="Reason for suspension, ticket reference, or context…"
                                  className="w-full px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                                />
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  disabled={busyKey === `note:${target.uid}`}
                                  onClick={() => void handleSaveNote(target)}
                                  className="px-3 py-1.5 rounded-[8px] text-xs font-semibold border border-[#262A33] bg-[#1E222B] hover:bg-[#272C37] disabled:opacity-50"
                                >
                                  {busyKey === `note:${target.uid}` ? 'Saving…' : 'Save Note'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `suspend:${target.uid}`}
                                  onClick={() => void handleToggleSuspend(target)}
                                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-xs font-semibold border disabled:opacity-50 ${
                                    target.suspended
                                      ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#6EE7B7] hover:bg-[#10B981]/25'
                                      : 'bg-[#D4AF37]/15 border-[#D4AF37]/40 text-[#F5DE8C] hover:bg-[#D4AF37]/25'
                                  }`}
                                >
                                  <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                                  {target.suspended ? 'Unsuspend Account' : 'Suspend Account'}
                                </button>
                              </div>
                            </div>

                            <div className="rounded-[12px] bg-[#14161B] border border-[#C83E35]/35 p-4 space-y-3">
                              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#F26B61] block">
                                Danger Zone — Wipe Cloud Data
                              </span>
                              <p className="text-xs text-[#9CA3AF] leading-relaxed">
                                Deletes every tournament, division, athlete, bracket, mat session,
                                and the user profile document from Firestore. To also remove the
                                login email, delete UID{' '}
                                <span className="font-mono-tabular text-[#E5E7EB]">
                                  {target.uid}
                                </span>{' '}
                                in Firebase Console → Authentication → Users.
                              </p>

                              {confirmWipeUid === target.uid ? (
                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    disabled={busyKey === `wipe:${target.uid}`}
                                    onClick={() => void handleWipeUser(target)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-xs font-bold bg-[#C83E35] hover:bg-[#DC4B41] text-white disabled:opacity-50"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    {busyKey === `wipe:${target.uid}`
                                      ? 'Wiping…'
                                      : 'Confirm Permanent Wipe'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmWipeUid(null)}
                                    className="px-3 py-1.5 rounded-[8px] text-xs font-semibold border border-[#262A33] text-[#9CA3AF] hover:text-[#F5F2EB]"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmWipeUid(target.uid)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] text-xs font-semibold border border-[#C83E35]/45 bg-[#C83E35]/10 text-[#F26B61] hover:bg-[#C83E35]/20"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  Wipe User Cloud Data
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="rounded-[12px] bg-[#14161B] border border-[#262A33] overflow-hidden">
                            <div className="px-4 py-2.5 border-b border-[#262A33] flex items-center justify-between">
                              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                                Cloud Tournaments ({target.tournaments.length})
                              </span>
                            </div>
                            {target.tournamentLoadError ? (
                              <p className="p-4 text-xs text-[#F26B61]">
                                {target.tournamentLoadError}
                              </p>
                            ) : target.tournaments.length === 0 ? (
                              <p className="p-4 text-xs text-[#6B7280]">
                                No cloud tournaments saved for this user.
                              </p>
                            ) : (
                              <div className="divide-y divide-[#262A33]">
                                {target.tournaments.map((t) => {
                                  const delKey = `${target.uid}:${t.id}`;
                                  return (
                                    <div
                                      key={t.id}
                                      className="px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                                    >
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className="text-xs font-semibold text-[#F5F2EB]">
                                            {t.name}
                                          </span>
                                          {t.isFrozen && (
                                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#3B82F6]/15 text-[#93C5FD] border border-[#3B82F6]/35">
                                              <Snowflake className="w-2.5 h-2.5" aria-hidden="true" />
                                              Frozen
                                            </span>
                                          )}
                                        </div>
                                        <div className="text-[11px] text-[#6B7280] font-mono-tabular mt-0.5">
                                          {t.divisionCount} divisions · {t.athleteCount} athletes ·{' '}
                                          {t.bracketCount} brackets · Updated{' '}
                                          {formatDateTime(t.updatedAtIso)}
                                        </div>
                                      </div>

                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <a
                                          href={`${import.meta.env.BASE_URL}?publicResults=1&owner=${encodeURIComponent(target.uid)}&tournament=${encodeURIComponent(t.id)}`}
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] text-[11px] font-semibold border border-[#262A33] text-[#D1D5DB] hover:bg-[#1E222B]"
                                        >
                                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                          Results
                                        </a>
                                        <button
                                          type="button"
                                          disabled={busyKey === `freeze:${delKey}`}
                                          onClick={() =>
                                            void handleToggleFreeze(target, t.id, t.name, t.isFrozen)
                                          }
                                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] text-[11px] font-semibold border border-[#262A33] text-[#93C5FD] hover:bg-[#3B82F6]/15 disabled:opacity-50"
                                        >
                                          {t.isFrozen ? (
                                            <Unlock className="w-3 h-3" aria-hidden="true" />
                                          ) : (
                                            <Snowflake className="w-3 h-3" aria-hidden="true" />
                                          )}
                                          {t.isFrozen ? 'Unfreeze' : 'Freeze'}
                                        </button>

                                        {confirmDeleteTournamentKey === delKey ? (
                                          <>
                                            <button
                                              type="button"
                                              disabled={busyKey === `delT:${delKey}`}
                                              onClick={() =>
                                                void handleDeleteTournament(target, t.id, t.name)
                                              }
                                              className="px-2.5 py-1 rounded-[7px] text-[11px] font-bold bg-[#C83E35] text-white hover:bg-[#DC4B41] disabled:opacity-50"
                                            >
                                              Confirm Delete
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setConfirmDeleteTournamentKey(null)}
                                              className="px-2 py-1 rounded-[7px] text-[11px] text-[#9CA3AF] hover:text-[#F5F2EB]"
                                            >
                                              Cancel
                                            </button>
                                          </>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteTournamentKey(delKey)}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] text-[11px] font-semibold border border-[#C83E35]/35 text-[#F26B61] hover:bg-[#C83E35]/15"
                                          >
                                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                                            Delete
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'operators' && (
          <div className="space-y-5">
            {isSuperAdmin ? (
              <form
                onSubmit={handleAddOperator}
                className="rounded-[14px] bg-[#14161B] border border-[#262A33] p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-[#D4AF37]" aria-hidden="true" />
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#F5DE8C]">
                      Add Operator
                    </h2>
                  </div>

                  <div className="inline-flex p-0.5 rounded-[9px] bg-[#0C0D10] border border-[#262A33]">
                    {(
                      [
                        { id: 'create', label: 'Create New Login' },
                        { id: 'promote', label: 'Promote Existing User' },
                        { id: 'uid', label: 'By UID' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setAddOpMode(m.id)}
                        className={`px-3 py-1.5 text-[11px] font-semibold rounded-[7px] transition-colors ${
                          addOpMode === m.id
                            ? 'bg-[#D4AF37] text-[#0C0D10]'
                            : 'text-[#9CA3AF] hover:text-[#F5F2EB]'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {addOpMode === 'create' && (
                  <div className="space-y-3">
                    <p className="text-[11px] text-[#9CA3AF]">
                      Creates their Firebase Auth login and saves their operator role automatically—you stay signed in.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                      <input
                        type="email"
                        required
                        value={newOpEmail}
                        onChange={(e) => setNewOpEmail(e.target.value)}
                        placeholder="Operator email"
                        className="px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                      />
                      <div className="relative">
                        <input
                          type={showNewOpPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          value={newOpPassword}
                          onChange={(e) => setNewOpPassword(e.target.value)}
                          placeholder="Initial password (6+ chars)"
                          className="w-full pl-3 pr-9 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewOpPassword((prev) => !prev)}
                          aria-label={showNewOpPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#F5F2EB]"
                        >
                          {showNewOpPassword ? (
                            <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                      <input
                        type="text"
                        value={newOpName}
                        onChange={(e) => setNewOpName(e.target.value)}
                        placeholder="Name (optional)"
                        className="px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                      />
                      <select
                        aria-label="Operator role"
                        value={newOpRole}
                        onChange={(e) => setNewOpRole(e.target.value as OperatorRole)}
                        className="px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                      >
                        <option value="moderator">Moderator</option>
                        <option value="dev">Developer</option>
                        <option value="super_admin">Super Admin</option>
                      </select>
                      <button
                        type="submit"
                        disabled={busyKey === 'addOp'}
                        className="px-4 py-2 rounded-[9px] text-xs font-bold bg-[#D4AF37] hover:bg-[#E0BD4D] text-[#0C0D10] disabled:opacity-50 whitespace-nowrap"
                      >
                        {busyKey === 'addOp' ? 'Creating…' : 'Create Operator'}
                      </button>
                    </div>
                    <label className="inline-flex items-center gap-2 text-[11px] text-[#9CA3AF] cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={newOpSendVerify}
                        onChange={(e) => setNewOpSendVerify(e.target.checked)}
                        className="rounded border-[#262A33] accent-[#D4AF37]"
                      />
                      Send email verification link to the new operator
                    </label>
                  </div>
                )}

                {addOpMode === 'promote' && (
                  <div className="space-y-3">
                    <p className="text-[11px] text-[#9CA3AF]">
                      Pick anyone who already signed up for KAAI and grant them operator access—no UID copying required.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <select
                        required
                        aria-label="Select existing user"
                        value={promoteUid}
                        onChange={(e) => setPromoteUid(e.target.value)}
                        className="lg:col-span-2 px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                      >
                        <option value="">Choose an existing user…</option>
                        {users
                          .filter((u) => !operators.some((op) => op.uid === u.uid))
                          .map((u) => (
                            <option key={u.uid} value={u.uid}>
                              {u.displayIdentifier}
                            </option>
                          ))}
                      </select>
                      <select
                        aria-label="Operator role"
                        value={newOpRole}
                        onChange={(e) => setNewOpRole(e.target.value as OperatorRole)}
                        className="px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                      >
                        <option value="moderator">Moderator</option>
                        <option value="dev">Developer</option>
                        <option value="super_admin">Super Admin</option>
                      </select>
                      <button
                        type="submit"
                        disabled={busyKey === 'addOp' || !promoteUid}
                        className="px-4 py-2 rounded-[9px] text-xs font-bold bg-[#D4AF37] hover:bg-[#E0BD4D] text-[#0C0D10] disabled:opacity-50"
                      >
                        {busyKey === 'addOp' ? 'Granting…' : 'Grant Access'}
                      </button>
                    </div>
                  </div>
                )}

                {addOpMode === 'uid' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <input
                      type="text"
                      required
                      value={newOpUid}
                      onChange={(e) => setNewOpUid(e.target.value)}
                      placeholder="Firebase Auth UID"
                      className="px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37] font-mono-tabular"
                    />
                    <input
                      type="email"
                      value={newOpEmail}
                      onChange={(e) => setNewOpEmail(e.target.value)}
                      placeholder="Email (label)"
                      className="px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                    />
                    <input
                      type="text"
                      value={newOpName}
                      onChange={(e) => setNewOpName(e.target.value)}
                      placeholder="Display name (optional)"
                      className="px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                    />
                    <div className="flex items-center gap-2">
                      <select
                        value={newOpRole}
                        onChange={(e) => setNewOpRole(e.target.value as OperatorRole)}
                        className="flex-1 px-3 py-2 text-xs rounded-[9px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                      >
                        <option value="moderator">Moderator</option>
                        <option value="dev">Developer</option>
                        <option value="super_admin">Super Admin</option>
                      </select>
                      <button
                        type="submit"
                        disabled={busyKey === 'addOp'}
                        className="px-4 py-2 rounded-[9px] text-xs font-bold bg-[#D4AF37] hover:bg-[#E0BD4D] text-[#0C0D10] disabled:opacity-50"
                      >
                        {busyKey === 'addOp' ? 'Saving…' : 'Save'}
                      </button>
                    </div>
                  </div>
                )}
              </form>
            ) : (
              <div className="rounded-[12px] bg-[#14161B] border border-[#262A33] px-4 py-3 text-xs text-[#9CA3AF]">
                Read-only roster. Only <strong className="text-[#F5DE8C]">Super Admins</strong> can
                add, modify, or remove operators.
              </div>
            )}

            <div className="rounded-[14px] bg-[#14161B] border border-[#262A33] divide-y divide-[#262A33] overflow-hidden">
              {operators.map((op) => {
                const isSelf = op.uid === user.uid;
                return (
                  <div
                    key={op.uid}
                    className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-[#F5F2EB]">
                          {op.displayName || op.email || op.uid}
                        </span>
                        {isSelf && (
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
                            (You)
                          </span>
                        )}
                        <span
                          className={`px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider border rounded-md ${roleBadgeClasses(op.role)}`}
                        >
                          {formatOperatorRoleLabel(op.role)}
                        </span>
                        {!op.active && (
                          <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider border rounded-md bg-[#6B7280]/15 text-[#9CA3AF] border-[#6B7280]/40">
                            Disabled
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#6B7280] font-mono-tabular mt-0.5 break-all">
                        {op.email ? `${op.email} · ` : ''}
                        {op.uid}
                      </div>
                    </div>

                    {isSuperAdmin && (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={`Role for ${op.email || op.uid}`}
                          value={op.role}
                          disabled={busyKey === `op:${op.uid}` || isSelf}
                          onChange={(e) =>
                            void handleUpdateOperator(op, e.target.value as OperatorRole, op.active)
                          }
                          className="px-2.5 py-1.5 text-[11px] rounded-[8px] bg-[#0C0D10] border border-[#262A33] text-[#F5F2EB] disabled:opacity-50"
                        >
                          <option value="moderator">Moderator</option>
                          <option value="dev">Developer</option>
                          <option value="super_admin">Super Admin</option>
                        </select>
                        <button
                          type="button"
                          disabled={busyKey === `op:${op.uid}` || isSelf}
                          onClick={() => void handleUpdateOperator(op, op.role, !op.active)}
                          className="px-2.5 py-1.5 rounded-[8px] text-[11px] font-semibold border border-[#262A33] text-[#E5E7EB] hover:bg-[#1E222B] disabled:opacity-50"
                        >
                          {op.active ? 'Disable' : 'Enable'}
                        </button>
                        {op.email && (
                          <button
                            type="button"
                            disabled={busyKey === `resetOp:${op.uid}`}
                            onClick={() => void handleSendOperatorReset(op)}
                            className="px-2.5 py-1.5 rounded-[8px] text-[11px] font-semibold border border-[#262A33] text-[#F5DE8C] hover:bg-[#D4AF37]/15 disabled:opacity-50"
                          >
                            {busyKey === `resetOp:${op.uid}` ? 'Sending…' : 'Reset PW'}
                          </button>
                        )}
                        {!isSelf &&
                          (confirmRemoveOpUid === op.uid ? (
                            <>
                              <button
                                type="button"
                                disabled={busyKey === `rmOp:${op.uid}`}
                                onClick={() => void handleRemoveOperator(op)}
                                className="px-2.5 py-1.5 rounded-[8px] text-[11px] font-bold bg-[#C83E35] text-white"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveOpUid(null)}
                                className="px-2 py-1.5 text-[11px] text-[#9CA3AF]"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveOpUid(op.uid)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] text-[11px] font-semibold border border-[#C83E35]/35 text-[#F26B61] hover:bg-[#C83E35]/15"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                              Remove
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'audit' && (
          <div className="space-y-4">
            <div className="relative max-w-md">
              <Search
                className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Filter actions, actors, or targets…"
                className="w-full pl-10 pr-3.5 py-2 text-xs rounded-[10px] bg-[#14161B] border border-[#262A33] text-[#F5F2EB] placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div className="rounded-[14px] bg-[#14161B] border border-[#262A33] overflow-x-auto">
              {filteredLogs.length === 0 ? (
                <p className="p-8 text-center text-xs text-[#6B7280]">No matching audit entries.</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#14161B] border-b border-[#262A33] text-[10px] font-semibold uppercase tracking-wider text-[#F5F2EB]">
                    <tr>
                      <th className="px-4 py-3">Time</th>
                      <th className="px-4 py-3">Action</th>
                      <th className="px-4 py-3">Actor</th>
                      <th className="px-4 py-3">Target</th>
                      <th className="px-4 py-3">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#262A33]">
                    {filteredLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#1A1D24]">
                        <td className="px-4 py-3 font-mono-tabular text-[11px] text-[#9CA3AF] whitespace-nowrap">
                          {formatDateTime(log.timestamp)}
                        </td>
                        <td className="px-4 py-3 font-semibold uppercase tracking-wide text-[11px] text-[#F5DE8C] whitespace-nowrap">
                          {actionBadgeLabel(log.action)}
                        </td>
                        <td className="px-4 py-3 text-[#E5E7EB]">
                          <div>{log.actorEmail || log.actorUid}</div>
                          {log.actorRole && (
                            <div className="text-[10px] text-[#6B7280]">
                              {formatOperatorRoleLabel(log.actorRole)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono-tabular text-[11px] text-[#9CA3AF]">
                          {log.targetUid || '—'}
                          {log.targetTournamentId ? ` / ${log.targetTournamentId}` : ''}
                        </td>
                        <td className="px-4 py-3 text-[#D1D5DB] max-w-md break-words">
                          {log.detail || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function StatCard({
  label,
  value,
  icon: Icon,
  highlight,
}: {
  label: string;
  value: number;
  icon: typeof Users;
  highlight?: 'danger';
}) {
  return (
    <div className="rounded-[14px] bg-[#14161B] border border-[#262A33] p-4 flex items-center justify-between gap-3">
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9CA3AF]">
          {label}
        </div>
        <div
          className={`text-2xl font-bold font-mono-tabular mt-1 ${
            highlight === 'danger' ? 'text-[#F26B61]' : 'text-[#F5F2EB]'
          }`}
        >
          {value}
        </div>
      </div>
      <div
        className={`w-10 h-10 rounded-[10px] flex items-center justify-center border ${
          highlight === 'danger'
            ? 'bg-[#C83E35]/15 border-[#C83E35]/35 text-[#F26B61]'
            : 'bg-[#D4AF37]/10 border-[#D4AF37]/25 text-[#D4AF37]'
        }`}
      >
        <Icon className="w-5 h-5" aria-hidden="true" />
      </div>
    </div>
  );
}
