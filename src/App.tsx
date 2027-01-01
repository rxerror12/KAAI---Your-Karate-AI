import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  Award,
  BarChart3,
  CheckCircle2,
  CloudOff,
  CreditCard,
  Crown,
  GitBranch,
  Layers,
  LayoutDashboard,
  Loader2,
  LogOut,
  MapPin,
  Monitor,
  QrCode,
  RefreshCw,
  Scale,
  Share2,
  ShieldCheck,
  Sliders,
  Smartphone,
  Swords,
  Tablet,
  UserCheck,
  Users,
} from 'lucide-react';
import { api, clearCloudLoadGate } from './api';
import {
  auth,
  getActiveCloudTournamentId,
  readPendingVerification,
  writePendingVerification,
  type PendingVerificationState,
} from './lib/firebase';
import {
  kataModeToScoringType,
  saveTournamentToCloud,
} from './lib/firestoreSync';
import { checkUserSuspendedStatus } from './lib/operatorApi';
import { getWorkspaceUserProfile } from './lib/workspaceUsersApi';
import { ArenaDisplayModal, SpectatorArenaPage } from './components/ArenaDisplayModal';
import { AthleteProfilePage } from './components/AthleteProfilePage';
import { AthletesView } from './components/AthletesView';
import { AuthGateScreen } from './components/AuthGateScreen';
import { BracketsView } from './components/BracketsView';
import { DashboardView, type ViewId } from './components/DashboardView';
import { DivisionsView } from './components/DivisionsView';
import { HighlightsView } from './components/HighlightsView';
import { BroadcastOverlayModal } from './components/BroadcastOverlayModal';
import {
  BroadcastOverlayPage,
  isBroadcastOverlayMode,
} from './components/BroadcastOverlayPage';
import {
  DirectorSwitcherPage,
  isDirectorMode,
} from './components/DirectorSwitcherPage';
import { JudgeAnalyticsView } from './components/JudgeAnalyticsView';
import { isPublicResultsMode, PublicResultsPage } from './components/PublicResultsPage';
import {
  isOperatorPortalMode,
  OperatorPortalPage,
} from './components/OperatorPortalPage';
import { KataCategoryPoolModal } from './components/KataCategoryPoolModal';
import { KataScoreModal } from './components/KataScoreModal';
import {
  MatchWinnerModal,
  type WinnerAnnouncementData,
} from './components/MatchWinnerModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { QrCheckInDeskModal } from './components/QrCheckInDeskModal';
import { ScoreboardView } from './components/ScoreboardView';
import { SecuritySettingsModal } from './components/SecuritySettingsModal';
import { AppResetConfirmModal } from './components/AppResetConfirmModal';
import { PodiumCeremonyModal } from './components/PodiumCeremonyModal';
import { IdStudioView } from './components/IdStudioView';
import { CertificateStudioView } from './components/CertificateStudioView';
import { CertificateVerifyPage } from './components/CertificateVerifyPage';
import { GrandChampionshipView } from './components/GrandChampionshipView';
import { SocialStudioView } from './components/SocialStudioView';
import { SettingsView } from './components/SettingsView';
import { StaffView } from './components/StaffView';
import { TeamAccessView } from './components/TeamAccessView';
import {
  isTatamiLobbyMode,
  TatamiLobbyPage,
  TatamiManagerView,
} from './components/TatamiManagerView';
import {
  isCoachCompanionMode,
  CoachCompanionPage,
} from './components/CoachCompanionPage';
import { CoachQrModal } from './components/CoachQrModal';
import {
  isJudgeKeypadMode,
  JudgeKeypadPage,
} from './components/JudgeKeypadPage';
import { JudgeQrModal } from './components/JudgeQrModal';
import {
  isSpectatorCompanionMode,
  SpectatorCompanionPage,
} from './components/SpectatorCompanionPage';
import { SpectatorCompanionQrModal } from './components/SpectatorCompanionQrModal';
import { KaaiBrandLockup, KaaiEmblem } from './components/KaaiLogo';
import { Toast, type ToastType } from './components/Toast';
import type {
  Bout,
  BoutSide,
  BoutSignOff,
  BoutStatus,
  BoutTimelineEntry,
  Bracket,
  BulkAthleteInput,
  BulkStaffInput,
  DivisionDiscipline,
  Gender,
  KataJudgingMode,
  KataPoolScoreEntry,
  ManualBoutEditPayload,
  PodiumSlots,
  SecurityStatus,
  StaffMember,
  SyncStateInfo,
  TeamKumiteSeries,
  TournamentState,
} from './types';
import {
  applyThemeToDocument,
  loadAppSettings,
  saveAppSettings,
  subscribeAppSettings,
  type AppSettings,
} from './utils/appSettings';
import {
  buildArenaSnapshotFromBout,
  getArenaSpectatorHref,
  getBoutRoundLabel,
  isArenaSpectatorMode,
  openArenaSpectatorWindow,
  publishLiveArena,
  readStoredLiveArena,
} from './utils/arenaSync';
import { isAthleteProfileMode } from './utils/athleteStats';
import { isCertificateVerifyMode } from './utils/certVerification';
import type { SocialCardPreset } from './utils/socialCardGenerator';
import { updateServerJudgeSettings } from './utils/judgeSync';
import {
  bulkAddStaffMembers,
  clearAllStaff,
  createStaffMember,
  deleteStaffMember,
  loadStaffList,
  subscribeStaffChanges,
  updateStaffMember,
} from './utils/staffStorage';
import {
  canAccessView,
  clearActiveWorkspaceOwnerUid,
  formatWorkspaceRoleLabel,
  resolveEffectiveAllowedViews,
  resolveWorkspaceUid,
  setActiveWorkspaceOwnerUid,
  type WorkspaceUserProfile,
} from './utils/workspaceRoles';

type NavGroup = {
  title: string;
  items: Array<{ id: ViewId; label: string; icon: typeof LayoutDashboard }>;
};

const BASE_NAV_GROUPS: NavGroup[] = [
  {
    title: 'Operations',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'divisions', label: 'Divisions', icon: Layers },
      { id: 'athletes', label: 'Athletes', icon: Users },
      { id: 'staff', label: 'Referees & Volunteers', icon: UserCheck },
      { id: 'brackets', label: 'Brackets', icon: GitBranch },
    ],
  },
  {
    title: 'Ringside',
    items: [
      { id: 'tatami', label: 'Tatami Mats', icon: MapPin },
      { id: 'scoreboard', label: 'Scoreboard', icon: Swords },
      { id: 'grand-championship', label: 'Grand Championship', icon: Crown },
      { id: 'highlights', label: 'Highlights', icon: Award },
    ],
  },
  {
    title: 'Studio',
    items: [
      { id: 'id-studio', label: 'ID Studio', icon: CreditCard },
      { id: 'certificate-studio', label: 'Certificate Studio', icon: Award },
      { id: 'social-studio', label: 'Social & Press Studio', icon: Share2 },
    ],
  },
  {
    title: 'System',
    items: [
      { id: 'team-access', label: 'Team & Access', icon: ShieldCheck },
      { id: 'settings', label: 'Settings', icon: Sliders },
    ],
  },
];

const METRICS_NAV_GROUP: NavGroup = {
  title: 'Metrics',
  items: [
    { id: 'judge-analytics', label: 'Judge Analytics', icon: BarChart3 },
    { id: 'metrics-latency', label: 'Latency & Sync', icon: Activity },
    { id: 'metrics-bias', label: 'Bias & Spread', icon: Scale },
  ],
};

export default function App() {
  if (isJudgeKeypadMode()) {
    return <JudgeKeypadPage />;
  }
  if (isCoachCompanionMode()) {
    return <CoachCompanionPage />;
  }
  if (isSpectatorCompanionMode()) {
    return <SpectatorCompanionPage />;
  }
  if (isArenaSpectatorMode()) {
    return <SpectatorArenaPage />;
  }
  if (isTatamiLobbyMode()) {
    return <TatamiLobbyPage />;
  }
  if (isAthleteProfileMode()) {
    return <AthleteProfilePage />;
  }
  if (isPublicResultsMode()) {
    return <PublicResultsPage />;
  }
  if (isBroadcastOverlayMode()) {
    return <BroadcastOverlayPage />;
  }
  if (isDirectorMode()) {
    return <DirectorSwitcherPage />;
  }
  if (isCertificateVerifyMode()) {
    return <CertificateVerifyPage />;
  }
  if (isOperatorPortalMode()) {
    return <OperatorPortalPage />;
  }

  return <MainTournamentApp />;
}

function MainTournamentApp() {
  const [state, setState] = useState<TournamentState>({
    kataDivisions: [],
    kumiteDivisions: [],
    athletes: [],
    brackets: [],
  });
  const [staffList, setStaffList] = useState<StaffMember[]>(() =>
    loadStaffList(getActiveCloudTournamentId()),
  );
  const stateWithStaff = useMemo<TournamentState>(
    () => ({ ...state, staff: staffList }),
    [state, staffList],
  );
  const [pendingSync, setPendingSync] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<ViewId>('dashboard');
  const [socialPreset, setSocialPreset] = useState<SocialCardPreset | null>(null);
  const [bracketFilter, setBracketFilter] = useState<'all' | 'kata' | 'kumite' | 'teams'>('all');
  const [activeBoutId, setActiveBoutId] = useState<string | null>(null);
  const [kataModalTarget, setKataModalTarget] = useState<{
    bout: Bout;
    divisionName: string;
    roundLabel: string;
    tatami?: string | null;
    defaultJudgingSystem?: 'scoring' | 'flags';
  } | null>(null);
  const [projectedArenaBoutId, setProjectedArenaBoutId] = useState<string | null>(null);
  const [securityStatus, setSecurityStatus] = useState<SecurityStatus>({
    tatamiManagerConfigured: false,
    officialConfigured: false,
  });
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const [factoryResetModalOpen, setFactoryResetModalOpen] = useState(false);
  const [podiumModalOpen, setPodiumModalOpen] = useState(false);
  const [checkInDeskOpen, setCheckInDeskOpen] = useState(false);
  const [companionQrOpen, setCompanionQrOpen] = useState(false);
  const [coachQrTarget, setCoachQrTarget] = useState<{ open: boolean; defaultTatami?: string | null }>({
    open: false,
  });
  const [judgeQrTarget, setJudgeQrTarget] = useState<{ open: boolean; defaultTatami?: string | null }>({
    open: false,
  });
  const [overlayModalTarget, setOverlayModalTarget] = useState<{
    open: boolean;
    defaultTatami?: string | null;
  }>({ open: false });
  const [appSettings, setAppSettings] = useState<AppSettings>(() => loadAppSettings());
  useEffect(() => {
    if (!appSettings.teamEventsEnabled && bracketFilter === 'teams') {
      setBracketFilter('all');
    }
  }, [appSettings.teamEventsEnabled, bracketFilter]);
  const [previewAthleteId, setPreviewAthleteId] = useState<string | null>(null);
  const [tatamiKataTarget, setTatamiKataTarget] = useState<{
    bracketId: string;
    athleteId?: string;
  } | null>(null);
  const [winnerAnnouncement, setWinnerAnnouncement] =
    useState<WinnerAnnouncementData | null>(null);
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [pendingVerification, setPendingVerification] = useState<PendingVerificationState | null>(
    () => readPendingVerification(),
  );
  const [signupGateActive, setSignupGateActive] = useState(false);
  const [suspendedState, setSuspendedState] = useState<{
    suspended: boolean;
    operatorNote: string;
  } | null>(null);
  const [workspaceProfile, setWorkspaceProfile] = useState<WorkspaceUserProfile | null>(null);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [syncState, setSyncState] = useState<SyncStateInfo>(() => api.getSyncState());
  const [syncingNow, setSyncingNow] = useState(false);
  const hasLoadedFromCloudRef = useRef<string | null>(null);
  const cloudApplyingRef = useRef(false);
  const cloudSyncTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string, type: ToastType = 'info') => {
    setToast({ message, type });
  }, []);

  useEffect(() => {
    return api.subscribeSyncState((next) => {
      setSyncState(next);
      setPendingSync(next.pendingSync);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    const unsub = onAuthStateChanged(auth, (u) => {
      setCloudUser(u);
      setAuthReady(true);
      if (!u) {
        clearActiveWorkspaceOwnerUid();
        hasLoadedFromCloudRef.current = null;
        clearCloudLoadGate();
        setPendingVerification(null);
        writePendingVerification(null);
        setSignupGateActive(false);
        setSuspendedState(null);
        setWorkspaceProfile(null);
        setWorkspaceReady(false);
        setLoading(true);
        return;
      }
      setWorkspaceReady(false);
      void Promise.all([
        checkUserSuspendedStatus(u.uid),
        getWorkspaceUserProfile(u.uid, u.email),
      ]).then(([status, profile]) => {
        if (cancelled) return;
        setSuspendedState(status.suspended ? status : null);
        setActiveWorkspaceOwnerUid(profile.workspaceOwnerUid);
        setWorkspaceProfile(profile);
        setWorkspaceReady(true);
      });
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  useEffect(() => {
    return subscribeAppSettings(setAppSettings);
  }, []);

  useEffect(() => {
    applyThemeToDocument(appSettings.theme);
  }, [appSettings.theme]);

  useEffect(() => {
    const syncStaff = () => setStaffList(loadStaffList(getActiveCloudTournamentId()));
    syncStaff();
    return subscribeStaffChanges(syncStaff);
  }, [cloudUser]);

  useEffect(() => {
    if (
      !appSettings.judgeAnalyticsEnabled &&
      (activeView === 'judge-analytics' ||
        activeView === 'metrics-latency' ||
        activeView === 'metrics-bias')
    ) {
      setActiveView('dashboard');
    }
  }, [appSettings.judgeAnalyticsEnabled, activeView]);

  const navGroups = useMemo(() => {
    const rawGroups = !appSettings.judgeAnalyticsEnabled
      ? BASE_NAV_GROUPS
      : [
          BASE_NAV_GROUPS[0],
          BASE_NAV_GROUPS[1],
          METRICS_NAV_GROUP,
          BASE_NAV_GROUPS[2],
          BASE_NAV_GROUPS[3],
        ];
    return rawGroups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => canAccessView(workspaceProfile, item.id)),
      }))
      .filter((group) => group.items.length > 0);
  }, [appSettings.judgeAnalyticsEnabled, workspaceProfile]);

  const navItems = useMemo(() => navGroups.flatMap((g) => g.items), [navGroups]);

  useEffect(() => {
    if (!workspaceReady || !workspaceProfile) return;
    if (!canAccessView(workspaceProfile, activeView)) {
      const allowed = resolveEffectiveAllowedViews(workspaceProfile);
      setActiveView(allowed[0] ?? 'dashboard');
    }
  }, [workspaceReady, workspaceProfile, activeView]);

  useEffect(() => {
    void updateServerJudgeSettings({
      judgeKeypadsEnabled: appSettings.judgeKeypadsEnabled,
      twoSecondSyncRuleEnabled: appSettings.twoSecondSyncRuleEnabled,
    });
  }, [appSettings.judgeKeypadsEnabled, appSettings.twoSecondSyncRuleEnabled]);

  // Debounced auto-sync to Firestore only when default scoring settings actually change and cloud load gate is open
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const lastSyncedPrefsRef = useRef<string | null>(null);
  useEffect(() => {
    if (!cloudUser || loading || !syncState.hasLoadedFromCloud) return;
    const wsUid = workspaceProfile?.workspaceOwnerUid ?? resolveWorkspaceUid(cloudUser.uid);
    const prefKey = `${wsUid}|${appSettings.defaultKataMode}|${appSettings.repechageEnabled}`;
    if (cloudApplyingRef.current) {
      lastSyncedPrefsRef.current = prefKey;
      return;
    }
    if (lastSyncedPrefsRef.current === null) {
      lastSyncedPrefsRef.current = prefKey;
      return;
    }
    if (lastSyncedPrefsRef.current === prefKey) return;
    lastSyncedPrefsRef.current = prefKey;
    if (cloudSyncTimerRef.current) {
      window.clearTimeout(cloudSyncTimerRef.current);
    }
    cloudSyncTimerRef.current = window.setTimeout(() => {
      const activeId = getActiveCloudTournamentId();
      void saveTournamentToCloud(
        cloudUser,
        activeId,
        activeId === 'default' ? 'Main Tournament' : activeId,
        latestStateRef.current,
        {
          kataScoringType: kataModeToScoringType(appSettings.defaultKataMode),
          repechageEnabled: appSettings.repechageEnabled,
        },
      ).catch((err) => {
        console.warn('[KAAI Cloud Sync] Failed to sync scoring settings:', err);
        notify('Could not sync scoring settings to Cloud — kept locally.', 'error');
      });
    }, 1800);

    return () => {
      if (cloudSyncTimerRef.current) {
        window.clearTimeout(cloudSyncTimerRef.current);
      }
    };
  }, [
    cloudUser,
    workspaceProfile?.workspaceOwnerUid,
    loading,
    syncState.hasLoadedFromCloud,
    appSettings.defaultKataMode,
    appSettings.repechageEnabled,
    notify,
  ]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const fetchInitialState = useCallback(async (userOverride?: User | null) => {
    const targetUser = userOverride !== undefined ? userOverride : auth.currentUser;
    setLoading(true);
    setLoadError(null);
    cloudApplyingRef.current = true;
    try {
      const [res, sec] = await Promise.all([
        api.initializeState(targetUser),
        api.getSecurityStatus().catch(() => ({
          tatamiManagerConfigured: false,
          officialConfigured: false,
        })),
      ]);
      setState(res.state);
      setPendingSync(res.pendingSync);
      setSecurityStatus(sec);
      if (targetUser && res.source === 'server') {
        const wsUid = resolveWorkspaceUid(targetUser.uid);
        hasLoadedFromCloudRef.current = `${wsUid}__${res.tournamentId}`;
      }
      if (res.syncError) {
        notify(res.syncError, 'error');
      } else if (res.source === 'server' && targetUser) {
        notify(`Loaded "${res.tournamentName}" from Cloud.`, 'info');
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load tournament database.',
      );
    } finally {
      setLoading(false);
      window.setTimeout(() => {
        cloudApplyingRef.current = false;
      }, 250);
    }
  }, [notify]);

  useEffect(() => {
    if (!authReady || !cloudUser || !workspaceReady) return;
    if (workspaceProfile && !workspaceProfile.active) return;
    void fetchInitialState(cloudUser);
  }, [authReady, cloudUser?.uid, workspaceReady, workspaceProfile?.active, fetchInitialState]);

  const handleManualSyncNow = useCallback(async () => {
    if (!cloudUser) {
      notify('Sign in first to sync with MySQL Cloud.', 'error');
      return;
    }
    setSyncingNow(true);
    try {
      const res = await api.syncPendingToServer();
      if (res.synced && res.state) {
        setState(res.state);
        setPendingSync(false);
        const wsUid = resolveWorkspaceUid(cloudUser.uid);
        hasLoadedFromCloudRef.current = `${wsUid}__${getActiveCloudTournamentId()}`;
        notify('All local changes synced to MySQL Cloud.', 'success');
      } else {
        notify(
          res.syncError || 'Sync failed — local backup preserved safely.',
          'error',
        );
      }
    } catch (err) {
      console.warn('[KAAI Cloud Sync] Manual sync error:', err);
      notify('Sync failed — local backup preserved safely.', 'error');
    } finally {
      setSyncingNow(false);
    }
  }, [cloudUser, notify]);

  // Automatically push pending local changes to Cloud Firestore when connectivity returns
  useEffect(() => {
    const handleOnline = async () => {
      if (!cloudUser) return;
      try {
        const res = await api.syncPendingToServer();
        if (res.synced && res.state) {
          setState(res.state);
          setPendingSync(false);
          notify('Device changes synced with MySQL Cloud.', 'success');
        } else if (res.syncError) {
          notify(res.syncError, 'error');
        }
      } catch (err) {
        console.warn('[KAAI Cloud Sync] Auto-reconnect sync failed:', err);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [cloudUser, notify]);

  // Multi-device live sync: periodically pull newer Organizer workspace changes from MySQL Cloud
  useEffect(() => {
    if (!authReady || !cloudUser || !workspaceReady || loading) return;
    if (workspaceProfile && !workspaceProfile.active) return;
    if (pendingSync || syncingNow || syncState.status !== 'saved') return;

    let cancelled = false;
    let inFlight = false;

    const pullOnce = async () => {
      if (cancelled || inFlight || cloudApplyingRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const newerState = await api.pullLatestFromCloudIfNewer(
          latestStateRef.current.lastUpdated ?? 0,
        );
        if (!cancelled && newerState) {
          cloudApplyingRef.current = true;
          setState(newerState);
          window.setTimeout(() => {
            cloudApplyingRef.current = false;
          }, 250);
        }
      } catch {
        // Silent background poll retry on next tick
      } finally {
        inFlight = false;
      }
    };

    const intervalId = window.setInterval(() => {
      void pullOnce();
    }, 4000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void pullOnce();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    authReady,
    cloudUser,
    workspaceReady,
    workspaceProfile,
    loading,
    pendingSync,
    syncingNow,
    syncState.status,
  ]);

  function findBoutInState(targetState: TournamentState, boutId: string) {
    for (const br of targetState.brackets) {
      for (const round of br.rounds) {
        const bout = round.find((b) => b.id === boutId);
        if (bout) return { bout, bracket: br };
      }
    }
    return null;
  }

  function applyStateResult(
    res: { state: TournamentState; savedOffline?: boolean; syncError?: string },
    updatedBoutId?: string,
  ) {
    setState(res.state);
    setPendingSync(Boolean(res.savedOffline));
    if (res.syncError) {
      notify(res.syncError, 'error');
    }

    const currentArena = readStoredLiveArena();
    const syncBoutId = updatedBoutId ?? currentArena?.bout?.id;
    if (syncBoutId && currentArena?.bout?.id === syncBoutId) {
      const latest = findBoutInState(res.state, syncBoutId);
      if (latest) {
        const nextSnapshot = buildArenaSnapshotFromBout(latest.bout, latest.bracket);
        if (
          nextSnapshot.mode === 'kumite' &&
          nextSnapshot.kumite &&
          currentArena.mode === 'kumite' &&
          currentArena.kumite &&
          !latest.bout.winner
        ) {
          nextSnapshot.kumite.timerRunning = currentArena.kumite.timerRunning;
        }
        publishLiveArena(nextSnapshot);
      }
    }
  }

  function findBoutWithBracket(boutId: string) {
    return findBoutInState(state, boutId);
  }

  function buildBoutWinnerAnnouncement(
    updatedState: TournamentState,
    boutId: string,
  ): WinnerAnnouncementData | null {
    const found = findBoutInState(updatedState, boutId);
    if (!found || !found.bout.winner) return null;
    const { bout, bracket } = found;
    const winner = bout.winner!;

    let foundRoundIdx = -1;
    let foundSlotIdx = -1;
    for (let rIdx = 0; rIdx < bracket.rounds.length; rIdx++) {
      const idx = bracket.rounds[rIdx].findIndex((b) => b.id === boutId);
      if (idx !== -1) {
        foundRoundIdx = rIdx;
        foundSlotIdx = idx;
        break;
      }
    }

    const isChampionshipFinal =
      foundRoundIdx === bracket.rounds.length - 1 && !bout.isThirdPlace;

    let winnerSide: BoutSide | null = null;
    if (bout.aka && bout.aka.id === winner.id) winnerSide = 'aka';
    else if (bout.ao && bout.ao.id === winner.id) winnerSide = 'ao';

    const roundLabel = getBoutRoundLabel(bout, bracket.rounds.length);
    const isKataFlags =
      bracket.discipline === 'kata' && bout.winReason?.toLowerCase().includes('flag');

    const scoreSummary =
      bracket.discipline === 'kata' && bout.kataScores
        ? isKataFlags
          ? `Flags ${bout.kataScores.aka.totalScore} - ${bout.kataScores.ao.totalScore}`
          : `AKA ${bout.kataScores.aka.totalScore.toFixed(1)} · AO ${bout.kataScores.ao.totalScore.toFixed(1)}`
        : `AKA ${bout.akaScore} — AO ${bout.aoScore}`;

    let advancedToLabel = 'Brackets & standings automatically updated.';
    if (isChampionshipFinal) {
      advancedToLabel = `${winner.name} crowned ${bracket.divisionName} Champion · Brackets & Podium updated!`;
    } else if (bout.isThirdPlace) {
      advancedToLabel = `3rd Place Bronze Match decided · Brackets & Podium updated!`;
    } else if (foundRoundIdx >= 0 && foundRoundIdx < bracket.rounds.length - 1) {
      const nextRound = bracket.rounds[foundRoundIdx + 1] ?? [];
      const nextBout =
        nextRound.find(
          (b) => !b.isThirdPlace && b.slotIndex === Math.floor(foundSlotIdx / 2),
        ) ?? nextRound[Math.floor(foundSlotIdx / 2)];
      if (nextBout) {
        const nextRoundLabel = getBoutRoundLabel(nextBout, bracket.rounds.length);
        advancedToLabel = `${winner.name} advanced to ${nextRoundLabel} (Bout #${nextBout.number}) · Brackets auto-updated`;
      }
    }

    const isReadyPlayable = (b: Bout) =>
      b.id !== boutId &&
      !b.isBye &&
      !b.winner &&
      b.aka &&
      !b.aka.isBye &&
      b.ao &&
      !b.ao.isBye;

    let nextPendingBoutId: string | null = null;
    let nextPendingLabel: string | null = null;

    // Prefer next playable bout in the same bracket first
    for (const round of bracket.rounds) {
      const cand = round.find(isReadyPlayable);
      if (cand) {
        nextPendingBoutId = cand.id;
        nextPendingLabel = `Bout #${cand.number}`;
        break;
      }
    }
    // Otherwise look across other brackets in the same discipline
    if (!nextPendingBoutId) {
      for (const br of updatedState.brackets) {
        if (br.discipline !== bracket.discipline) continue;
        if (br.discipline === 'kata' && (br.kataMode ?? 'pool') === 'pool') continue;
        for (const round of br.rounds) {
          const cand = round.find(isReadyPlayable);
          if (cand) {
            nextPendingBoutId = cand.id;
            nextPendingLabel = `Bout #${cand.number} (${br.divisionName})`;
            break;
          }
        }
        if (nextPendingBoutId) break;
      }
    }

    return {
      discipline: bracket.discipline,
      divisionName: bracket.divisionName,
      roundLabel,
      boutNumber: bout.number,
      winnerName: winner.name,
      winnerDojo: winner.dojo || undefined,
      winnerSide,
      winReason: bout.winReason || 'Winner Declared',
      scoreSummary,
      isChampionshipFinal,
      advancedToLabel,
      nextPendingBoutId,
      nextPendingLabel,
    };
  }

  function handleKataPoolCompleted(payload: {
    bracket: Bracket;
    ranked: KataPoolScoreEntry[];
  }) {
    const gold = payload.ranked[0];
    if (!gold) return;
    const silver = payload.ranked[1];
    const bronze = payload.ranked[2];
    const podiumSummary = [
      `1st ${gold.name} (${gold.totalScore.toFixed(1)})`,
      silver ? `2nd ${silver.name} (${silver.totalScore.toFixed(1)})` : null,
      bronze ? `3rd ${bronze.name} (${bronze.totalScore.toFixed(1)})` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    setWinnerAnnouncement({
      discipline: 'kata',
      divisionName: payload.bracket.divisionName,
      roundLabel: 'Category Pool Final Standings',
      winnerName: gold.name,
      winnerDojo: gold.dojo || undefined,
      winnerSide: null,
      winReason: 'Kata Category Pool Champion',
      scoreSummary: `Gold Score: ${gold.totalScore.toFixed(1)}`,
      isChampionshipFinal: true,
      advancedToLabel: `Brackets, Top 4 Podium & Medal Tally auto-updated (${podiumSummary})`,
      nextPendingBoutId: null,
      nextPendingLabel: null,
    });
  }

  function handleOpenBout(boutId: string) {
    const found = findBoutWithBracket(boutId);
    if (!found) return;
    publishLiveArena(buildArenaSnapshotFromBout(found.bout, found.bracket));
    if (found.bracket.discipline === 'kata') {
      setKataModalTarget({
        bout: found.bout,
        divisionName: found.bracket.divisionName,
        roundLabel: getBoutRoundLabel(found.bout, found.bracket.rounds.length),
        tatami: found.bracket.tatami,
        defaultJudgingSystem: found.bracket.kataMode === 'flags' ? 'flags' : 'scoring',
      });
    } else {
      setActiveBoutId(boutId);
      setActiveView('scoreboard');
    }
  }

  function handleProjectBout(bout: Bout, bracket: Bracket) {
    publishLiveArena(buildArenaSnapshotFromBout(bout, bracket));
    if (bracket.discipline === 'kumite') {
      setActiveBoutId(bout.id);
    }
    setProjectedArenaBoutId(bout.id);
  }

  function ensureMandatoryCutoffDate(): boolean {
    if (state.ageCutoffDate && state.ageCutoffDate.trim()) return true;
    notify('Mandatory: Enter the Tournament Age Cut-Off Date in Divisions first.', 'error');
    return false;
  }

  async function handleSaveDivision(
    payload: {
      discipline: DivisionDiscipline;
      name: string;
      gender: Gender;
      minAge: number;
      maxAge: number;
      maxWeight: number;
      isTeam?: boolean;
      teamSize?: number;
    },
    editingId?: string,
  ) {
    if (!ensureMandatoryCutoffDate()) {
      throw new Error('Mandatory Tournament Age Cut-Off Date must be set first.');
    }
    const res = editingId
      ? await api.updateDivision(editingId, payload)
      : await api.createDivision(payload);
    applyStateResult(res);
    notify('Division saved.', 'success');
  }

  async function handleDeleteDivision(id: string) {
    const res = await api.deleteDivision(id);
    applyStateResult(res);
    notify('Division deleted.', 'info');
  }

  async function handleLoadWkfDefaults() {
    if (!ensureMandatoryCutoffDate()) return;
    const res = await api.loadWkfDivisions(false);
    applyStateResult(res);
    notify('WKF standard divisions loaded.', 'success');
  }

  async function handleLoadTeamWkfDefaults() {
    if (!ensureMandatoryCutoffDate()) return;
    const res = await api.loadTeamWkfDivisions();
    applyStateResult(res);
    notify('WKF Team Kata & Team Kumite divisions loaded.', 'success');
  }

  async function handleClearAllDivisions() {
    const res = await api.clearAllDivisions();
    applyStateResult(res);
    notify('All divisions cleared.', 'info');
  }

  async function handleAddAthlete(payload: BulkAthleteInput) {
    if (!ensureMandatoryCutoffDate()) {
      throw new Error('Set the mandatory Age Cut-Off Date in Divisions before registering athletes.');
    }
    const res = await api.createAthlete(payload);
    applyStateResult(res);
  }

  async function handleUpdateAthlete(id: string, payload: BulkAthleteInput) {
    const res = await api.updateAthlete(id, payload);
    applyStateResult(res);
  }

  async function handleBulkAddAthletes(items: BulkAthleteInput[]) {
    if (!ensureMandatoryCutoffDate()) {
      throw new Error('Set the mandatory Age Cut-Off Date in Divisions before importing athletes.');
    }
    const res = await api.bulkCreateAthletes(items);
    applyStateResult(res);
    return res.addedCount;
  }

  async function handleDeleteAthlete(id: string) {
    const res = await api.deleteAthlete(id);
    applyStateResult(res);
    notify('Athlete removed.', 'info');
  }

  async function handleClearAllAthletes() {
    const res = await api.clearAllAthletes();
    applyStateResult(res);
    setActiveBoutId(null);
    notify('All athletes and brackets cleared.', 'info');
  }

  async function handleGenerateBrackets() {
    if (!ensureMandatoryCutoffDate()) {
      setActiveView('divisions');
      return;
    }
    try {
      const res = await api.generateBrackets();
      applyStateResult(res);
      setActiveBoutId(null);
      setActiveView('brackets');
      if (res.bracketCount === 0) {
        notify(
          'No brackets created. At least 2 athletes are needed in a division.',
          'info',
        );
      } else {
        notify(
          `Generated ${res.bracketCount} brackets (${res.totalBouts} bouts).`,
          'success',
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to generate brackets.', 'error');
    }
  }

  async function handleClearBrackets() {
    const res = await api.clearBrackets();
    applyStateResult(res);
    setActiveBoutId(null);
    notify('All brackets cleared.', 'info');
  }

  async function handlePersistBoutState(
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
  ) {
    const res = await api.updateBoutState(boutId, patch);
    applyStateResult(res);
  }

  async function handleDeclareWinner(
    boutId: string,
    winnerColor: BoutSide,
    reason: string,
    persistPatch?: Parameters<typeof api.updateBoutState>[1],
  ) {
    if (persistPatch) {
      try {
        const synced = await api.updateBoutState(boutId, persistPatch);
        applyStateResult(synced, boutId);
      } catch {
        // Proceed with declaring winner even if pre-save patch failed
      }
    }
    const res = await api.declareBoutWinner(boutId, winnerColor, reason);
    applyStateResult(res, boutId);
    let announcement = buildBoutWinnerAnnouncement(res.state, boutId);
    if (!announcement) {
      const localFound = findBoutInState(state, boutId);
      const localWinner =
        localFound && (winnerColor === 'aka' ? localFound.bout.aka : localFound.bout.ao);
      if (localFound && localWinner) {
        announcement = {
          discipline: localFound.bracket.discipline,
          divisionName: res.divisionName || localFound.bracket.divisionName,
          roundLabel: getBoutRoundLabel(localFound.bout, localFound.bracket.rounds.length),
          boutNumber: localFound.bout.number,
          winnerName: localWinner.name,
          winnerDojo: localWinner.dojo || undefined,
          winnerSide: winnerColor,
          winReason: reason,
          scoreSummary:
            localFound.bracket.discipline === 'kumite'
              ? `AKA ${persistPatch?.akaScore ?? localFound.bout.akaScore} — AO ${persistPatch?.aoScore ?? localFound.bout.aoScore}`
              : undefined,
          isChampionshipFinal: Boolean(res.championName),
          advancedToLabel: 'Brackets & standings automatically updated.',
        };
      }
    }
    if (announcement) {
      setWinnerAnnouncement(announcement);
    }
    if (res.championName) {
      notify(
        `${res.championName} is the champion of ${res.divisionName}!`,
        'success',
      );
    } else {
      notify(`Winner recorded (${reason}).`, 'success');
    }
  }

  async function handleKataScoreSubmit(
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
  ) {
    const res = await api.saveKataScores(boutId, akaScores, aoScores, options);
    applyStateResult(res, boutId);
    setKataModalTarget(null);
    const announcement = buildBoutWinnerAnnouncement(res.state, boutId);
    if (announcement) {
      setWinnerAnnouncement(announcement);
    }
    if (res.championName) {
      notify(
        `${res.championName} is the champion of ${res.divisionName}!`,
        'success',
      );
    } else {
      notify(
        options?.judgingSystem === 'flags'
          ? 'Kata flag majority winner recorded and advanced.'
          : 'Kata scores recorded and winner advanced.',
        'success',
      );
    }
  }

  async function handleStartKataTieBreakRound(boutId: string, round: number) {
    const res = await api.updateBoutState(boutId, {
      tieBreakRound: round,
      status: 'in_progress',
    });
    applyStateResult(res, boutId);
    notify(`Round ${round} (Tie-Break Kata) started.`, 'info');
  }

  async function handleResetBout(boutId: string) {
    const res = await api.resetBout(boutId);
    applyStateResult(res, boutId);
    notify('Bout reset to pending state.', 'info');
  }

  async function handleRestoreBackup(backup: TournamentState) {
    const res = await api.restoreState(backup);
    applyStateResult(res);
    setActiveBoutId(null);
    notify('Tournament backup restored.', 'success');
  }

  async function handleSaveSecurityPasswords(payload: {
    currentTatamiManagerPassword?: string;
    currentOfficialPassword?: string;
    newTatamiManagerPassword: string;
    newOfficialPassword: string;
    recoveryQuestion?: string;
    recoveryAnswer?: string;
  }) {
    const nextStatus = await api.saveSecurityPasswords(payload);
    setSecurityStatus(nextStatus);
    notify('Tatami Manager & Official passwords updated.', 'success');
    return nextStatus;
  }

  async function handleRecoverTatamiManagerPassword(payload: {
    verificationMethod: 'code' | 'official';
    recoveryCode?: string;
    officialPassword?: string;
    recoveryAnswer?: string;
    newTatamiManagerPassword: string;
  }) {
    const nextStatus = await api.recoverTatamiManagerPassword(payload);
    setSecurityStatus(nextStatus);
    notify('Tatami Manager password reset after verification.', 'success');
    return nextStatus;
  }

  async function handleManualEditBout(boutId: string, payload: ManualBoutEditPayload) {
    const res = await api.manualEditBout(boutId, payload);
    applyStateResult(res, boutId);
    notify('Bout updated under dual authorization.', 'success');
  }

  async function handleUpdateBracketPodium(
    bracketId: string,
    overrides: PodiumSlots | null,
    tatamiManagerPassword: string,
    officialPassword: string,
  ) {
    const res = await api.updateBracketPodium(
      bracketId,
      overrides,
      tatamiManagerPassword,
      officialPassword,
    );
    applyStateResult(res);
    notify(
      overrides ? 'Podium & Dual Bronze placements updated.' : 'Podium reset to automatic bracket mapping.',
      'success',
    );
  }

  async function handleSaveKataPoolEntry(
    bracketId: string,
    entry: {
      athleteId: string;
      name: string;
      dojo: string;
      judgeScores: Array<number | null>;
      round2JudgeScores?: Array<number | null>;
    },
  ) {
    const res = await api.saveKataPoolEntry(bracketId, entry);
    applyStateResult(res);
  }

  async function handleSetAgeCutoffDate(cutoffDate: string) {
    const res = await api.setAgeCutoffDate(cutoffDate);
    applyStateResult(res);
    notify(
      cutoffDate
        ? `Age cut-off date set to ${cutoffDate}. All athlete divisions recalculated.`
        : 'Cleared age cut-off date. All athlete divisions recalculated against today.',
      'success',
    );
  }

  async function handleDeleteKataPoolEntry(bracketId: string, athleteId: string) {
    const res = await api.deleteKataPoolEntry(bracketId, athleteId);
    applyStateResult(res);
  }

  async function handleSetBracketKataMode(bracketId: string, kataMode: KataJudgingMode) {
    const res = await api.setBracketKataMode(bracketId, kataMode);
    applyStateResult(res);
    const label =
      kataMode === 'pool'
        ? 'Category Pool (Top 4)'
        : kataMode === 'flags'
          ? '1v1 Flowchart (Flags)'
          : '1v1 Flowchart (Points)';
    notify(`Kata judging system set to ${label}.`, 'info');
  }

  async function handleToggleAthleteCheckIn(athleteId: string, checkedIn: boolean) {
    const res = await api.toggleAthleteCheckIn(athleteId, checkedIn);
    applyStateResult(res);
  }

  async function handleSetBracketTatami(bracketId: string, tatami: string | null) {
    const res = await api.setBracketTatami(bracketId, tatami);
    applyStateResult(res);
    notify(tatami ? `Assigned division to ${tatami}.` : 'Removed Tatami mat assignment.', 'info');
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0C0D10] text-[#F5F2EB] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <KaaiEmblem className="w-12 h-12 rounded-[12px] animate-pulse" />
          <p className="text-xs text-[#9CA3AF]">Connecting to MySQL…</p>
        </div>
      </div>
    );
  }

  const awaitingVerification =
    signupGateActive ||
    Boolean(cloudUser && pendingVerification && pendingVerification.uid === cloudUser.uid);

  if (!cloudUser || awaitingVerification) {
    return (
      <AuthGateScreen
        existingUser={cloudUser}
        initialPendingVerification={pendingVerification}
        onVerificationStateChange={setPendingVerification}
        onSignupGateChange={setSignupGateActive}
        onAuthenticated={(u, displayLabel) => {
          writePendingVerification(null);
          setPendingVerification(null);
          setSignupGateActive(false);
          setCloudUser(u);
          setAuthReady(true);
          notify(`Signed in as ${displayLabel}.`, 'success');
        }}
      />
    );
  }

  if (suspendedState?.suspended) {
    return (
      <div className="min-h-screen bg-[#0C0D10] text-[#F5F2EB] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-[18px] bg-[#14161B] border border-[#C83E35]/40 p-6 sm:p-7 text-center space-y-4 shadow-2xl">
          <KaaiEmblem className="w-12 h-12 rounded-[12px] mx-auto" />
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold font-display text-[#F5F2EB]">
              Account Suspended
            </h1>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              This account has been suspended by a KAAI owner and cannot access the workspace.
            </p>
            {suspendedState.operatorNote && (
              <p className="text-xs text-[#F26B61] bg-[#C83E35]/10 border border-[#C83E35]/30 rounded-[10px] px-3 py-2 mt-2">
                {suspendedState.operatorNote}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="w-full py-2.5 px-4 rounded-[10px] text-xs font-bold bg-[#D4AF37] hover:bg-[#E0BD4D] text-[#0C0D10] transition-colors"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  if (!workspaceReady) {
    return (
      <div className="min-h-screen bg-[#0C0D10] text-[#F5F2EB] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <KaaiEmblem className="w-12 h-12 rounded-[12px] animate-pulse" />
          <p className="text-xs text-[#9CA3AF]">Loading workspace permissions…</p>
        </div>
      </div>
    );
  }

  if (workspaceProfile && !workspaceProfile.active) {
    return (
      <div className="min-h-screen bg-[#0C0D10] text-[#F5F2EB] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-[18px] bg-[#14161B] border border-[#D4AF37]/35 p-6 sm:p-7 text-center space-y-4 shadow-2xl">
          <KaaiEmblem className="w-12 h-12 rounded-[12px] mx-auto" />
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold font-display text-[#F5F2EB]">
              Access Disabled
            </h1>
            <p className="text-xs text-[#9CA3AF] leading-relaxed">
              Your team login ({workspaceProfile.email || cloudUser.email}) has been disabled by your Organizer or Manager. Contact them to restore access.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="w-full py-2.5 px-4 rounded-[10px] text-xs font-bold bg-[#D4AF37] hover:bg-[#E0BD4D] text-[#0C0D10] transition-colors"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  if (previewAthleteId) {
    return (
      <AthleteProfilePage
        athleteIdOverride={previewAthleteId}
        liveState={state}
        onBackToApp={() => setPreviewAthleteId(null)}
      />
    );
  }

  const activeNavMeta = navItems.find((item) => item.id === activeView) ?? navItems[0];
  const checkedInCount = state.athletes.filter((a) => Boolean(a.checkedIn)).length;

  return (
    <div className="min-h-screen bg-[#F7F4ED] dark:bg-[#000000] text-[#27251F] dark:text-[#F5F2EB] flex">
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onDismiss={() => setToast(null)}
        />
      )}

      <OfflineIndicator />

      {/* LEFT WORKSPACE SIDEBAR */}
      <aside
        aria-label="Primary Workspace Navigation"
        className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-[#F1EDE4] dark:bg-[#0A0A0A] border-r border-[#E8E2D8] dark:border-[#22201D] sticky top-0 h-screen no-print"
      >
        <div className="px-4 pt-4 pb-3.5 border-b border-[#E8E2D8] dark:border-[#22201D]">
          <button
            type="button"
            onClick={() => setActiveView('dashboard')}
            className="block w-full text-left group focus:outline-none"
          >
            <KaaiBrandLockup className="group-hover:border-[#B9954D]" />
            <div className="mt-2 px-1 flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#716D65] dark:text-[#A8A298] truncate font-medium">
                {workspaceProfile
                  ? `${formatWorkspaceRoleLabel(workspaceProfile.workspaceRole)}${workspaceProfile.assignedTatami ? ` · ${workspaceProfile.assignedTatami}` : ''}`
                  : 'Tournament Command'}
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-[6px] bg-[#EDE5D2] dark:bg-[#241E12] text-[#A7833D] dark:text-[#DFBE76] border border-[#D8D0C2] dark:border-[#3A3222] shrink-0">
                PRO
              </span>
            </div>
          </button>
        </div>

        <nav aria-label="Sidebar Sections" className="flex-1 overflow-y-auto px-3 py-5 space-y-6 scrollbar-thin">
          {navGroups.map((group) => (
            <div key={group.title} className="space-y-1">
              <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#A09A90] dark:text-[#787268]">
                {group.title}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveView(item.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-[10px] text-[13px] transition-all duration-150 text-left ${
                      active
                        ? 'bg-[#EDE5D2] dark:bg-[#1C1F26] text-[#27251F] dark:text-[#D4AF37] font-semibold border border-[#D8D0C2] dark:border-[#D4AF37]/40 shadow-2xs'
                        : 'text-[#716D65] dark:text-[#9CA3AF] font-medium hover:text-[#27251F] dark:hover:text-[#F3F4F6] hover:bg-[#FFFDF9]/80 dark:hover:bg-[#14161B] border border-transparent'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 transition-colors ${
                        active ? 'text-[#B9954D] dark:text-[#D4AF37]' : 'text-[#A09A90] dark:text-[#6B7280]'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="px-4 py-3.5 border-t border-[#E8E2D8] dark:border-[#262A33] bg-[#F7F4ED]/60 dark:bg-[#0C0D10] space-y-2.5">
          <div className="text-[11px] text-[#716D65] dark:text-[#9CA3AF] font-mono-tabular flex items-center justify-between">
            <span>{state.athletes.length} athletes</span>
            <span className="font-semibold text-[#27251F] dark:text-[#F3F4F6]">{state.brackets.length} brackets</span>
          </div>
          {cloudUser && (
            <div className="pt-2 border-t border-[#E8E2D8] dark:border-[#22201D] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#27251F] dark:text-[#F5F2EB] truncate">
                  {workspaceProfile?.displayName || cloudUser.email}
                </div>
                <div className="text-[10px] text-[#716D65] dark:text-[#9CA3AF] truncate">
                  {cloudUser.email}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void signOut(auth)}
                title="Sign out"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[8px] text-[11px] font-semibold border border-[#D8D0C2] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF] hover:text-[#C83E35] dark:hover:text-[#F26B61] hover:border-[#C83E35]/40 transition-colors shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                Sign Out
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* MAIN WORKSPACE COLUMN */}
      <div className="flex-1 min-w-0 flex flex-col bg-[#F7F4ED] dark:bg-[#000000]">
        {/* TOP BAR: 3 ZONES SEPARATED BY GAP */}
        <header className="sticky top-0 z-40 bg-[#FFFDF9]/95 dark:bg-[#0A0A0A]/95 backdrop-blur-md border-b border-[#E8E2D8] dark:border-[#22201D] px-4 md:px-8 py-3.5 flex items-center justify-between gap-6 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setActiveView('dashboard')}
              className="lg:hidden flex items-center gap-2 text-sm font-bold tracking-tight text-[#27251F] dark:text-[#F5F2EB] whitespace-nowrap shrink-0 font-display"
            >
              <KaaiEmblem className="w-8 h-8 rounded-[8px]" />
              KAAI Pro
            </button>
            <div className="hidden lg:flex items-center gap-2 text-xs text-[#716D65] dark:text-[#A8A298] min-w-0">
              <span className="font-medium text-[#716D65] dark:text-[#A8A298]">KAAI</span>
              <span className="text-[#D8D0C2] dark:text-[#3A372F]">/</span>
              <span className="font-semibold text-[#27251F] dark:text-[#F5F2EB] truncate bg-[#F5F0E5] dark:bg-[#1C1810] px-2.5 py-1 rounded-[8px] border border-[#E8E2D8] dark:border-[#22201D]">
                {activeNavMeta.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
            {appSettings.qrCheckInEnabled && canAccessView(workspaceProfile, 'athletes') && (
              <button
                type="button"
                onClick={() => setCheckInDeskOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#F5F0E5] dark:bg-[#1C1F26] hover:bg-[#EDE5D2] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <QrCode className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                <span>Check-In Desk</span>
                {state.athletes.length > 0 && (
                  <span className="font-mono-tabular text-[11px] text-[#27251F] dark:text-[#E5E7EB] bg-white/80 dark:bg-[#14161B] px-1.5 py-0.5 rounded-[6px] border border-[#D8D0C2] dark:border-[#262A33] font-bold">
                    {checkedInCount}/{state.athletes.length}
                  </span>
                )}
              </button>
            )}

            {cloudUser && (
              <button
                type="button"
                onClick={() => {
                  if (syncState.status === 'offline_backup' || syncState.status === 'error' || syncState.pendingSync) {
                    void handleManualSyncNow();
                  }
                }}
                disabled={syncingNow || syncState.status === 'saving'}
                title={syncState.errorDetail || syncState.message}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-[8px] border transition-colors whitespace-nowrap shrink-0 ${
                  syncState.status === 'saved'
                    ? 'bg-[#16A34A]/10 text-[#15803D] dark:text-[#4ADE80] border-[#16A34A]/25 cursor-default'
                    : syncState.status === 'saving' || syncState.status === 'loading'
                      ? 'bg-[#B9954D]/10 text-[#8A692B] dark:text-[#E5C168] border-[#B9954D]/30 cursor-wait'
                      : 'bg-[#C83E35]/10 text-[#B42318] dark:text-[#F87171] border-[#C83E35]/30 hover:bg-[#C83E35]/15 cursor-pointer'
                }`}
              >
                {syncState.status === 'saved' ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="hidden xl:inline">Saved to MySQL Cloud</span>
                    <span className="xl:hidden">Synced</span>
                  </>
                ) : syncState.status === 'saving' || syncState.status === 'loading' || syncingNow ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <CloudOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="hidden xl:inline">Local Backup Only (Sync Pending)</span>
                    <span className="xl:hidden">Local Backup</span>
                  </>
                )}
              </button>
            )}

            {(canAccessView(workspaceProfile, 'scoreboard') ||
              canAccessView(workspaceProfile, 'tatami') ||
              canAccessView(workspaceProfile, 'grand-championship')) && (
            <a
              href={getArenaSpectatorHref({
                ownerUid: workspaceProfile?.workspaceOwnerUid ?? cloudUser?.uid,
                tournamentId: getActiveCloudTournamentId(),
              })}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                openArenaSpectatorWindow();
              }}
              title="Open Connected Spectator TV Window"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#F5F0E5] dark:bg-[#1C1F26] hover:bg-[#EDE5D2] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
            >
              <Monitor className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
              Arena TV
            </a>
            )}

            {appSettings.athleteQrEnabled &&
              (canAccessView(workspaceProfile, 'athletes') || canAccessView(workspaceProfile, 'tatami')) && (
              <button
                type="button"
                onClick={() => setCompanionQrOpen(true)}
                title="Open Athlete Phone Companion QR code"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#F5F0E5] dark:bg-[#1C1F26] hover:bg-[#EDE5D2] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <Smartphone className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                Athlete QR
              </button>
            )}

            {appSettings.coachQrEnabled &&
              (canAccessView(workspaceProfile, 'scoreboard') || canAccessView(workspaceProfile, 'tatami')) && (
              <button
                type="button"
                onClick={() => setCoachQrTarget({ open: true, defaultTatami: workspaceProfile?.assignedTatami ?? null })}
                title="Connect Coach Phone via QR for Video Review & Medical Alerts"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#F5F0E5] dark:bg-[#1C1F26] hover:bg-[#EDE5D2] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <QrCode className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                Coach QR
              </button>
            )}

            {appSettings.judgeKeypadsEnabled &&
              (canAccessView(workspaceProfile, 'scoreboard') || canAccessView(workspaceProfile, 'tatami')) && (
              <button
                type="button"
                onClick={() => setJudgeQrTarget({ open: true, defaultTatami: workspaceProfile?.assignedTatami ?? null })}
                title="Connect 5 Corner Judge Tablets via QR"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#F5F0E5] dark:bg-[#1C1F26] hover:bg-[#EDE5D2] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <Tablet className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                Judge QR
              </button>
            )}

            {canAccessView(workspaceProfile, 'brackets') && (
              <button
                type="button"
                onClick={() => void handleGenerateBrackets()}
                className="px-4 py-2 text-xs font-semibold text-white dark:text-[#0C0D10] bg-[#B9954D] dark:bg-[#D4AF37] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] rounded-[10px] transition-colors shadow-2xs whitespace-nowrap shrink-0"
              >
                Generate Brackets
              </button>
            )}

            {cloudUser && (
              <button
                type="button"
                onClick={() => void signOut(auth)}
                title="Sign Out"
                className="lg:hidden inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-[#716D65] dark:text-[#9CA3AF] bg-[#F5F0E5] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </header>

        {/* NON-BLOCKING OFFLINE / LOCAL BACKUP STATUS BANNER WITH MANUAL SYNC NOW */}
        {cloudUser && !loading && (syncState.status === 'offline_backup' || syncState.status === 'error') && (
          <div
            role="status"
            aria-live="polite"
            className="bg-[#FFF4E5] dark:bg-[#241A0C] border-b border-[#D97706]/30 px-4 md:px-8 py-2 flex flex-wrap items-center justify-between gap-3 text-xs text-[#7C2D12] dark:text-[#FCD34D] no-print"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-[#D97706] dark:text-[#FBBF24] shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <span className="font-semibold">
                  Offline / Local Backup Active — Will Sync When Online
                </span>
                {syncState.errorDetail && (
                  <span className="hidden sm:inline text-[#9A3412]/90 dark:text-[#FDE68A]/85 ml-2">
                    ({syncState.errorDetail})
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleManualSyncNow()}
              disabled={syncingNow}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[8px] bg-[#D97706] hover:bg-[#B45309] disabled:opacity-60 text-white font-semibold text-[11px] transition-colors shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {syncingNow ? 'Syncing...' : 'Sync Now'}
            </button>
          </div>
        )}

        {/* MOBILE / TABLET NAVIGATION */}
        <nav
          aria-label="Mobile Navigation"
          className="lg:hidden bg-[#FFFDF9] dark:bg-[#111111] border-b border-[#E8E2D8] dark:border-[#22201D] px-4 py-2 flex items-center gap-4 overflow-x-auto no-print"
        >
          {navItems.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`text-xs font-semibold py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-[#27251F] dark:text-[#F5F2EB] border-[#B9954D]'
                    : 'text-[#716D65] dark:text-[#A8A298] border-transparent hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* MAIN CONTENT */}
        <main className="flex-1 w-full max-w-screen-2xl mx-auto px-4 md:px-8 py-7">
          {loading ? (
            <div className="space-y-8 animate-pulse">
              <div className="h-10 w-64 bg-[#EDE5D2] dark:bg-[#241E12] rounded-[10px]" />
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-28 rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D]"
                  />
                ))}
              </div>
              <div className="grid md:grid-cols-2 gap-6">
                <div className="h-64 rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D]" />
                <div className="h-64 rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D]" />
              </div>
            </div>
          ) : loadError ? (
            <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#C83E35]/30 p-8 text-center max-w-lg mx-auto shadow-xs">
              <h2 className="text-base font-bold text-[#C83E35] dark:text-[#F26B61]">Database Connection Error</h2>
              <p className="text-sm text-[#716D65] dark:text-[#A8A298] mt-2">{loadError}</p>
              <button
                type="button"
                onClick={() => void fetchInitialState()}
                className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors"
              >
                Retry Connection
              </button>
            </div>
          ) : (
            <>
              {activeView === 'dashboard' && (
                <DashboardView
                  state={state}
                  appSettings={appSettings}
                  securityStatus={securityStatus}
                  onNavigate={setActiveView}
                  onOpenBracketsForDiscipline={(disc) => {
                    setBracketFilter(disc);
                    setActiveView('brackets');
                  }}
                  onOpenCheckInDesk={() => setCheckInDeskOpen(true)}
                  onOpenPodium={() => setPodiumModalOpen(true)}
                  onOpenIdCards={() => setActiveView('id-studio')}
                />
              )}

              {activeView === 'divisions' && (
                <DivisionsView
                  kataDivisions={state.kataDivisions}
                  kumiteDivisions={state.kumiteDivisions}
                  ageCutoffDate={state.ageCutoffDate}
                  teamEventsEnabled={appSettings.teamEventsEnabled}
                  onSetAgeCutoffDate={handleSetAgeCutoffDate}
                  onSaveDivision={handleSaveDivision}
                  onDeleteDivision={handleDeleteDivision}
                  onLoadWkfDefaults={handleLoadWkfDefaults}
                  onLoadTeamWkfDefaults={handleLoadTeamWkfDefaults}
                  onClearAllDivisions={handleClearAllDivisions}
                />
              )}

              {activeView === 'athletes' && (
                <AthletesView
                  athletes={state.athletes}
                  state={state}
                  qrCheckInEnabled={appSettings.qrCheckInEnabled}
                  qrPassesEnabled={appSettings.qrPassesEnabled}
                  defaultQrMode={appSettings.defaultQrMode}
                  teamEventsEnabled={appSettings.teamEventsEnabled}
                  onAddAthlete={handleAddAthlete}
                  onUpdateAthlete={handleUpdateAthlete}
                  onBulkAddAthletes={handleBulkAddAthletes}
                  onDeleteAthlete={handleDeleteAthlete}
                  onClearAllAthletes={handleClearAllAthletes}
                  onToggleCheckIn={handleToggleAthleteCheckIn}
                  onOpenInlineProfile={(id) => setPreviewAthleteId(id)}
                  onOpenCheckInDesk={() => setCheckInDeskOpen(true)}
                  onOpenIdCards={() => setActiveView('id-studio')}
                  onGoToDivisions={() => setActiveView('divisions')}
                  onNotify={notify}
                />
              )}

              {activeView === 'staff' && (
                <StaffView
                  staff={staffList}
                  onAddStaff={(input: BulkStaffInput) => {
                    const { list } = createStaffMember(input, getActiveCloudTournamentId());
                    setStaffList(list);
                  }}
                  onUpdateStaff={(id, patch) => {
                    const list = updateStaffMember(id, patch, getActiveCloudTournamentId());
                    setStaffList(list);
                  }}
                  onBulkAddStaff={(inputs) => {
                    const { added, list } = bulkAddStaffMembers(inputs, getActiveCloudTournamentId());
                    setStaffList(list);
                    return added.length;
                  }}
                  onDeleteStaff={(id) => {
                    const list = deleteStaffMember(id, getActiveCloudTournamentId());
                    setStaffList(list);
                  }}
                  onClearAllStaff={() => {
                    const list = clearAllStaff(getActiveCloudTournamentId());
                    setStaffList(list);
                  }}
                  onOpenIdStudio={() => setActiveView('id-studio')}
                  onOpenCertificateStudio={() => setActiveView('certificate-studio')}
                  onNotify={notify}
                />
              )}

            {activeView === 'brackets' && (
              <BracketsView
                brackets={state.brackets}
                athletes={state.athletes}
                filter={bracketFilter}
                teamEventsEnabled={appSettings.teamEventsEnabled}
                securityStatus={securityStatus}
                onFilterChange={setBracketFilter}
                onGenerateBrackets={handleGenerateBrackets}
                onClearBrackets={handleClearBrackets}
                onOpenBout={handleOpenBout}
                onProjectBout={handleProjectBout}
                onResetBout={handleResetBout}
                onManualEditBout={handleManualEditBout}
                onUpdateBracketPodium={handleUpdateBracketPodium}
                onSaveKataPoolEntry={handleSaveKataPoolEntry}
                onDeleteKataPoolEntry={handleDeleteKataPoolEntry}
                onKataPoolCompleted={handleKataPoolCompleted}
                onSetBracketKataMode={handleSetBracketKataMode}
                onSetBracketTatami={handleSetBracketTatami}
                onOpenSecuritySettings={() => setSecurityModalOpen(true)}
                onOpenPodium={() => setPodiumModalOpen(true)}
                onNotify={notify}
              />
            )}

            {activeView === 'tatami' && (
              <TatamiManagerView
                brackets={state.brackets}
                athletes={state.athletes}
                ageCutoffDate={state.ageCutoffDate}
                assignedTatami={workspaceProfile?.assignedTatami ?? null}
                canManageMatLayout={
                  !workspaceProfile ||
                  workspaceProfile.workspaceRole === 'organizer' ||
                  workspaceProfile.workspaceRole === 'manager'
                }
                onSetAgeCutoffDate={handleSetAgeCutoffDate}
                onSetBracketTatami={handleSetBracketTatami}
                onOpenBout={handleOpenBout}
                onOpenKataPool={(bracketId, athleteId) =>
                  setTatamiKataTarget({ bracketId, athleteId })
                }
                onOpenObsOverlay={(tatami) =>
                  setOverlayModalTarget({ open: true, defaultTatami: tatami ?? null })
                }
                onNotify={notify}
              />
            )}

            {activeView === 'scoreboard' && (
              <ScoreboardView
                brackets={state.brackets}
                activeBoutId={activeBoutId}
                assignedTatami={workspaceProfile?.assignedTatami ?? null}
                suppressGlobalKeys={Boolean(winnerAnnouncement)}
                onSelectBout={(boutId) => {
                  const found = findBoutWithBracket(boutId);
                  if (found) {
                    publishLiveArena(buildArenaSnapshotFromBout(found.bout, found.bracket));
                  }
                  if (found && found.bracket.discipline === 'kata') {
                    setKataModalTarget({
                      bout: found.bout,
                      divisionName: found.bracket.divisionName,
                      roundLabel: getBoutRoundLabel(found.bout, found.bracket.rounds.length),
                      tatami: found.bracket.tatami,
                      defaultJudgingSystem:
                        found.bracket.kataMode === 'flags' ? 'flags' : 'scoring',
                    });
                  } else {
                    setActiveBoutId(boutId);
                  }
                }}
                onPersistBoutState={handlePersistBoutState}
                onDeclareWinner={handleDeclareWinner}
                onResetBout={handleResetBout}
                onOpenCoachQr={(defaultTatami) =>
                  setCoachQrTarget({ open: true, defaultTatami })
                }
                onOpenJudgeQr={(defaultTatami) =>
                  setJudgeQrTarget({ open: true, defaultTatami })
                }
                onOpenBroadcastOverlay={(defaultTatami) =>
                  setOverlayModalTarget({ open: true, defaultTatami })
                }
                onNotify={notify}
              />
            )}

              {(activeView === 'judge-analytics' ||
                activeView === 'metrics-latency' ||
                activeView === 'metrics-bias') &&
                appSettings.judgeAnalyticsEnabled && (
                  <JudgeAnalyticsView
                    initialTab={
                      activeView === 'metrics-latency'
                        ? 'latency'
                        : activeView === 'metrics-bias'
                          ? 'bias'
                          : 'overview'
                    }
                    onOpenScoreboard={() => setActiveView('scoreboard')}
                    onOpenBroadcastOverlay={(defaultTatami) =>
                      setOverlayModalTarget({ open: true, defaultTatami })
                    }
                    onNotify={notify}
                  />
                )}

              {activeView === 'grand-championship' && (
                <GrandChampionshipView
                  state={stateWithStaff}
                  tournamentId={getActiveCloudTournamentId()}
                  onOpenBout={handleOpenBout}
                  onProjectBout={handleProjectBout}
                  onOpenSocialCard={(preset) => {
                    setSocialPreset(preset);
                    setActiveView('social-studio');
                  }}
                  onOpenCertificateStudio={() => setActiveView('certificate-studio')}
                  onNotify={notify}
                />
              )}

              {activeView === 'highlights' && (
                <HighlightsView
                  state={stateWithStaff}
                  onOpenAthleteProfile={(id) => setPreviewAthleteId(id)}
                  onNotify={notify}
                />
              )}

              {activeView === 'id-studio' && (
                <IdStudioView
                  state={stateWithStaff}
                  onOpenStaffImport={() => setActiveView('staff')}
                  onNotify={notify}
                />
              )}

              {activeView === 'certificate-studio' && (
                <CertificateStudioView
                  state={stateWithStaff}
                  onOpenStaffImport={() => setActiveView('staff')}
                  onNotify={notify}
                />
              )}

              {activeView === 'social-studio' && (
                <SocialStudioView
                  state={stateWithStaff}
                  tournamentId={getActiveCloudTournamentId()}
                  initialPreset={socialPreset}
                  onNotify={notify}
                />
              )}

              {activeView === 'team-access' && (
                <TeamAccessView
                  currentProfile={workspaceProfile}
                  onNotify={notify}
                />
              )}

              {activeView === 'settings' && (
                <SettingsView
                  state={state}
                  pendingSync={pendingSync}
                  securityStatus={securityStatus}
                  onNavigate={setActiveView}
                  onOpenSecuritySettings={() => setSecurityModalOpen(true)}
                  onOpenFactoryReset={() => setFactoryResetModalOpen(true)}
                  onRestoreBackup={handleRestoreBackup}
                  onSetBracketKataMode={handleSetBracketKataMode}
                  onRegenerateBrackets={handleGenerateBrackets}
                  onNotify={notify}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* KATA JUDGING MODAL */}
      <KataScoreModal
        bout={kataModalTarget?.bout ?? null}
        divisionName={kataModalTarget?.divisionName ?? ''}
        roundLabel={kataModalTarget?.roundLabel}
        defaultJudgingSystem={kataModalTarget?.defaultJudgingSystem}
        judgeKeypadsEnabled={appSettings.judgeKeypadsEnabled}
        tatami={kataModalTarget?.tatami}
        onClose={() => setKataModalTarget(null)}
        onStartTieBreakRound={handleStartKataTieBreakRound}
        onDeclareKiken={async (boutId, winnerSide, reason) => {
          await handleDeclareWinner(boutId, winnerSide, reason);
          setKataModalTarget(null);
        }}
        onSubmit={handleKataScoreSubmit}
      />

      {/* KATA CATEGORY POOL MODAL LAUNCHED FROM TATAMI MANAGER */}
      <KataCategoryPoolModal
        open={tatamiKataTarget !== null}
        brackets={state.brackets}
        athletes={state.athletes}
        initialBracketId={tatamiKataTarget?.bracketId ?? null}
        initialAthleteId={tatamiKataTarget?.athleteId ?? null}
        onClose={() => setTatamiKataTarget(null)}
        onSavePoolEntry={handleSaveKataPoolEntry}
        onDeletePoolEntry={handleDeleteKataPoolEntry}
        onPoolCompleted={handleKataPoolCompleted}
        onNotify={notify}
      />

      {/* QR & LAPTOP CHECK-IN DESK + LIVE WEIGH-IN MODAL */}
      <QrCheckInDeskModal
        open={checkInDeskOpen}
        athletes={state.athletes}
        kumiteDivisions={state.kumiteDivisions}
        ageCutoffDate={state.ageCutoffDate}
        hasBrackets={state.brackets.length > 0}
        onClose={() => setCheckInDeskOpen(false)}
        onToggleCheckIn={handleToggleAthleteCheckIn}
        onUpdateAthlete={handleUpdateAthlete}
        onNotify={notify}
      />

      {/* DIRECT ARENA DISPLAY PROJECTION FROM BRACKETS */}
      {(() => {
        const projected = projectedArenaBoutId ? findBoutWithBracket(projectedArenaBoutId) : null;
        if (!projected) return null;
        const isKata = projected.bracket.discipline === 'kata';
        return (
          <ArenaDisplayModal
            open={true}
            mode={isKata ? 'kata' : 'kumite'}
            bout={projected.bout}
            divisionName={projected.bracket.divisionName}
            roundLabel={getBoutRoundLabel(projected.bout, projected.bracket.rounds.length)}
            kumite={
              !isKata
                ? {
                    akaScore: projected.bout.akaScore,
                    aoScore: projected.bout.aoScore,
                    akaPenalties: projected.bout.akaPenalties,
                    aoPenalties: projected.bout.aoPenalties,
                    akaSenshu: projected.bout.akaSenshu,
                    aoSenshu: projected.bout.aoSenshu,
                    remainingSeconds: projected.bout.remainingSeconds,
                    timerRunning: false,
                    atoshiBarakuSeconds: projected.bout.atoshiBarakuSeconds,
                    pointGap: projected.bout.pointGap,
                    tieBreakRound: projected.bout.tieBreakRound ?? 1,
                  }
                : undefined
            }
            kata={
              isKata
                ? {
                    akaJudgeScores:
                      projected.bout.kataScores?.aka.judgeScores ?? Array(5).fill(null),
                    aoJudgeScores:
                      projected.bout.kataScores?.ao.judgeScores ?? Array(5).fill(null),
                    akaTotal: projected.bout.kataScores?.aka.totalScore ?? 0,
                    aoTotal: projected.bout.kataScores?.ao.totalScore ?? 0,
                    tieBreakRound: projected.bout.tieBreakRound ?? 1,
                    judgingSystem: projected.bout.winReason?.toLowerCase().includes('flag')
                      ? 'flags'
                      : 'scoring',
                  }
                : undefined
            }
            onClose={() => setProjectedArenaBoutId(null)}
          />
        );
      })()}

      {/* DUAL-PASSWORD SECURITY SETTINGS MODAL */}
      <SecuritySettingsModal
        open={securityModalOpen}
        status={securityStatus}
        onClose={() => setSecurityModalOpen(false)}
        onSavePasswords={handleSaveSecurityPasswords}
        onRecoverTatamiManagerPassword={handleRecoverTatamiManagerPassword}
      />

      {/* SPECTATOR COMPANION QR MODAL */}
      <SpectatorCompanionQrModal
        open={companionQrOpen}
        onClose={() => setCompanionQrOpen(false)}
        onNotify={notify}
      />

      {/* COACH RINGSIDE QR MODAL */}
      <CoachQrModal
        open={coachQrTarget.open}
        defaultTatami={coachQrTarget.defaultTatami}
        onClose={() => setCoachQrTarget({ open: false })}
        onNotify={notify}
      />

      {/* 5-TABLET CORNER JUDGE QR MODAL */}
      <JudgeQrModal
        open={judgeQrTarget.open}
        defaultTatami={judgeQrTarget.defaultTatami}
        twoSecondSyncRuleEnabled={appSettings.twoSecondSyncRuleEnabled}
        onClose={() => setJudgeQrTarget({ open: false })}
        onNotify={notify}
      />

      {/* OBS / YOUTUBE LIVE BROADCAST OVERLAY MODAL */}
      <BroadcastOverlayModal
        open={overlayModalTarget.open}
        defaultTatami={overlayModalTarget.defaultTatami}
        onClose={() => setOverlayModalTarget({ open: false })}
        onNotify={notify}
      />

      {/* FACTORY RESET CONFIRM MODAL */}
      <AppResetConfirmModal
        open={factoryResetModalOpen}
        securityStatus={securityStatus}
        onClose={() => setFactoryResetModalOpen(false)}
        onOpenSecuritySettings={() => {
          setFactoryResetModalOpen(false);
          setSecurityModalOpen(true);
        }}
        onResetComplete={() => {
          notify('Factory reset completed. All tournament data and settings wiped.', 'success');
          window.location.reload();
        }}
      />

      {/* GRAND PODIUM CEREMONY MODAL */}
      <PodiumCeremonyModal
        open={podiumModalOpen}
        state={state}
        onClose={() => setPodiumModalOpen(false)}
        onNotify={notify}
      />

      {/* UNIVERSAL MATCH WINNER ANNOUNCEMENT MODAL */}
      <MatchWinnerModal
        winner={winnerAnnouncement}
        onLoadNextBout={(nextBoutId) => handleOpenBout(nextBoutId)}
        onViewBrackets={() => {
          setTatamiKataTarget(null);
          setKataModalTarget(null);
          setProjectedArenaBoutId(null);
          setActiveView('brackets');
        }}
        onClose={() => setWinnerAnnouncement(null)}
      />
    </div>
  );
}
