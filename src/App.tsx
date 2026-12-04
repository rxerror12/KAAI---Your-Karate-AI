import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  CreditCard,
  GitBranch,
  Layers,
  LayoutDashboard,
  MapPin,
  Monitor,
  QrCode,
  Server,
  Sliders,
  Smartphone,
  Swords,
  Tablet,
  Users,
} from 'lucide-react';
import { api } from './api';
import { ArenaDisplayModal, SpectatorArenaPage } from './components/ArenaDisplayModal';
import { AthleteProfilePage } from './components/AthleteProfilePage';
import { AthletesView } from './components/AthletesView';
import { BracketsView } from './components/BracketsView';
import { DashboardView, type ViewId } from './components/DashboardView';
import { DivisionsView } from './components/DivisionsView';
import { HighlightsView } from './components/HighlightsView';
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
import { SettingsView } from './components/SettingsView';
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
import { ServerHubModal } from './components/ServerHubModal';
import { Toast, type ToastType } from './components/Toast';
import type {
  Bout,
  BoutSide,
  BoutSignOff,
  BoutStatus,
  BoutTimelineEntry,
  Bracket,
  BulkAthleteInput,
  DivisionDiscipline,
  Gender,
  KataJudgingMode,
  KataPoolScoreEntry,
  ManualBoutEditPayload,
  PodiumSlots,
  SecurityStatus,
  TournamentState,
} from './types';
import {
  loadAppSettings,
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
import { updateServerJudgeSettings } from './utils/judgeSync';
import { getJoinedRemoteServerUrl } from './utils/serverEndpoint';

const NAV_GROUPS: Array<{
  title: string;
  items: Array<{ id: ViewId; label: string; icon: typeof LayoutDashboard }>;
}> = [
  {
    title: 'Operations',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'divisions', label: 'Divisions', icon: Layers },
      { id: 'athletes', label: 'Athletes', icon: Users },
      { id: 'brackets', label: 'Brackets', icon: GitBranch },
    ],
  },
  {
    title: 'Ringside',
    items: [
      { id: 'tatami', label: 'Tatami Mats', icon: MapPin },
      { id: 'scoreboard', label: 'Scoreboard', icon: Swords },
      { id: 'highlights', label: 'Highlights', icon: Award },
    ],
  },
  {
    title: 'Studio',
    items: [
      { id: 'id-studio', label: 'ID Studio', icon: CreditCard },
      { id: 'certificate-studio', label: 'Certificate Studio', icon: Award },
    ],
  },
  {
    title: 'System',
    items: [{ id: 'settings', label: 'Settings', icon: Sliders }],
  },
];

const NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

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

  return <MainTournamentApp />;
}

function MainTournamentApp() {
  const [state, setState] = useState<TournamentState>({
    kataDivisions: [],
    kumiteDivisions: [],
    athletes: [],
    brackets: [],
  });
  const [pendingSync, setPendingSync] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<ViewId>('dashboard');
  const [bracketFilter, setBracketFilter] = useState<'all' | 'kata' | 'kumite'>('all');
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
  const [serverHubOpen, setServerHubOpen] = useState(false);
  const [joinedRemoteUrl, setJoinedRemoteUrl] = useState<string | null>(() =>
    getJoinedRemoteServerUrl(),
  );
  const [appSettings, setAppSettings] = useState<AppSettings>(() => loadAppSettings());
  const [previewAthleteId, setPreviewAthleteId] = useState<string | null>(null);
  const [tatamiKataTarget, setTatamiKataTarget] = useState<{
    bracketId: string;
    athleteId?: string;
  } | null>(null);
  const [winnerAnnouncement, setWinnerAnnouncement] =
    useState<WinnerAnnouncementData | null>(null);
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null);

  const notify = useCallback((message: string, type: ToastType = 'info') => {
    setToast({ message, type });
  }, []);

  useEffect(() => {
    return subscribeAppSettings(setAppSettings);
  }, []);

  useEffect(() => {
    void updateServerJudgeSettings({
      judgeKeypadsEnabled: appSettings.judgeKeypadsEnabled,
      twoSecondSyncRuleEnabled: appSettings.twoSecondSyncRuleEnabled,
    });
  }, [appSettings.judgeKeypadsEnabled, appSettings.twoSecondSyncRuleEnabled]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);

  const fetchInitialState = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [res, sec] = await Promise.all([
        api.initializeState(),
        api.getSecurityStatus().catch(() => ({
          tatamiManagerConfigured: false,
          officialConfigured: false,
        })),
      ]);
      setState(res.state);
      setPendingSync(res.pendingSync);
      setSecurityStatus(sec);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load tournament database.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchInitialState();
  }, [fetchInitialState]);

  // Automatically push offline phone changes to server SQLite when connectivity returns
  useEffect(() => {
    const handleOnline = async () => {
      try {
        const res = await api.syncPendingToServer();
        if (res.synced && res.state) {
          setState(res.state);
          setPendingSync(false);
          notify('Device changes synced with server.', 'success');
        }
      } catch {
        // Will retry on next online event or reload
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [notify]);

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
    res: { state: TournamentState; savedOffline?: boolean },
    updatedBoutId?: string,
  ) {
    setState(res.state);
    setPendingSync(Boolean(res.savedOffline));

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

  if (previewAthleteId) {
    return (
      <AthleteProfilePage
        athleteIdOverride={previewAthleteId}
        liveState={state}
        onBackToApp={() => setPreviewAthleteId(null)}
      />
    );
  }

  const activeNavMeta = NAV_ITEMS.find((item) => item.id === activeView) ?? NAV_ITEMS[0];
  const checkedInCount = state.athletes.filter((a) => Boolean(a.checkedIn)).length;

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex">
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
        className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-charcoal-sidebar border-r border-graphite sticky top-0 h-screen no-print"
      >
        <div className="px-5 py-5 border-b border-graphite bg-[#111318]/50">
          <button
            type="button"
            onClick={() => setActiveView('dashboard')}
            className="flex items-center gap-3 text-left w-full group"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#C6F36A] to-[#9B87F5] border border-white/20 flex items-center justify-center font-display font-extrabold text-sm text-[#0B0D12] shrink-0 shadow-md">
              K
            </div>
            <div className="min-w-0">
              <div className="text-sm font-extrabold tracking-tight text-primary-white font-display leading-tight flex items-center gap-1.5">
                KAAI
                <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-[#C6F36A]/20 text-[#C6F36A] border border-[#C6F36A]/40">
                  PRO
                </span>
              </div>
              <div className="text-[11px] text-secondary-silver truncate font-medium">
                Tournament Command
              </div>
            </div>
          </button>
        </div>

        <nav aria-label="Sidebar Sections" className="flex-1 overflow-y-auto px-3 py-5 space-y-6 scrollbar-thin">
          {NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1.5">
              <div className="px-3 pb-1 text-[10px] font-extrabold uppercase tracking-widest text-secondary-silver/80">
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
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-[13px] font-semibold transition-all duration-200 text-left ${
                      active
                        ? 'sidebar-active-indicator text-primary-white font-bold shadow-sm'
                        : 'text-secondary-silver hover:text-primary-white hover:bg-elevated-surface/50 border border-transparent'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 transition-colors ${
                        active ? 'text-electric-lime' : 'text-secondary-silver'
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

        <div className="px-5 py-4 border-t border-graphite text-[11px] text-secondary-silver font-mono-tabular flex items-center justify-between bg-graphite-main/40">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#C6F36A] animate-pulse"></span>
            {state.athletes.length} athletes
          </span>
          <span className="font-semibold text-titanium">{state.brackets.length} brackets</span>
        </div>
      </aside>

      {/* MAIN WORKSPACE COLUMN */}
      <div className="flex-1 min-w-0 flex flex-col bg-graphite-main">
        {/* TOP BAR: 3 ZONES SEPARATED BY GAP */}
        <header className="sticky top-0 z-40 bg-graphite-main/95 backdrop-blur-md border-b border-graphite px-4 md:px-8 py-3.5 flex items-center justify-between gap-6 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setActiveView('dashboard')}
              className="lg:hidden flex items-center gap-2 text-sm font-extrabold tracking-tight text-primary-white whitespace-nowrap shrink-0 font-display"
            >
              <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-[#C6F36A] to-[#9B87F5] inline-flex items-center justify-center text-xs text-[#0B0D12] font-bold shadow-md">
                K
              </span>
              KAAI Pro
            </button>
            <div className="hidden lg:flex items-center gap-2 text-xs text-secondary-silver min-w-0">
              <span className="font-medium text-titanium">KAAI PRO</span>
              <span className="text-graphite">/</span>
              <span className="font-bold text-primary-white truncate bg-elevated-surface px-2.5 py-1 rounded-md border border-graphite">
                {activeNavMeta.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {appSettings.qrCheckInEnabled && (
              <button
                type="button"
                onClick={() => setCheckInDeskOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#C6F36A] bg-[#C6F36A]/10 hover:bg-[#C6F36A]/20 border border-[#C6F36A]/30 rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0"
              >
                <QrCode className="w-3.5 h-3.5 text-[#C6F36A]" aria-hidden="true" />
                <span>Check-In Desk</span>
                {state.athletes.length > 0 && (
                  <span className="font-mono-tabular text-[11px] text-[#C6F36A] bg-[#C6F36A]/20 px-1.5 py-0.5 rounded font-bold">
                    {checkedInCount}/{state.athletes.length}
                  </span>
                )}
              </button>
            )}

            <a
              href={getArenaSpectatorHref()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.preventDefault();
                openArenaSpectatorWindow();
              }}
              title="Open Connected Spectator TV Window"
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-primary-white btn-secondary-graphite rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0"
            >
              <Monitor className="w-3.5 h-3.5 text-titanium" aria-hidden="true" />
              Arena TV
            </a>

            {appSettings.athleteQrEnabled && (
              <button
                type="button"
                onClick={() => setCompanionQrOpen(true)}
                title="Open Athlete Phone Companion QR code"
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-primary-white btn-secondary-graphite rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0"
              >
                <Smartphone className="w-3.5 h-3.5 text-titanium" aria-hidden="true" />
                Athlete QR
              </button>
            )}

            {appSettings.coachQrEnabled && (
              <button
                type="button"
                onClick={() => setCoachQrTarget({ open: true })}
                title="Connect Coach Phone via QR for Video Review & Medical Alerts"
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-primary-white btn-secondary-graphite rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0"
              >
                <QrCode className="w-3.5 h-3.5 text-titanium" aria-hidden="true" />
                Coach QR
              </button>
            )}

            {appSettings.judgeKeypadsEnabled && (
              <button
                type="button"
                onClick={() => setJudgeQrTarget({ open: true })}
                title="Connect 5 Corner Judge Tablets via QR"
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#9B87F5] bg-[#9B87F5]/10 hover:bg-[#9B87F5]/20 border border-[#9B87F5]/30 rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0"
              >
                <Tablet className="w-3.5 h-3.5 text-[#9B87F5]" aria-hidden="true" />
                Judge QR
              </button>
            )}

            <button
              type="button"
              onClick={() => setServerHubOpen(true)}
              title="Host on Public Internet / LAN or Join a Remote Server"
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0 border ${
                joinedRemoteUrl
                  ? 'text-blue-200 bg-blue-600/20 hover:bg-blue-600/30 border-blue-500/50'
                  : 'text-emerald-200 bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/30'
              }`}
            >
              <Server className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              <span className="hidden sm:inline">
                {joinedRemoteUrl ? 'Connected Server' : 'Server Hub'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleGenerateBrackets()}
              className="px-4 py-2 text-xs btn-primary-lime rounded-xl transition-all shadow-md whitespace-nowrap shrink-0"
            >
              Generate Brackets
            </button>
          </div>
        </header>

        {/* MOBILE / TABLET NAVIGATION */}
        <nav
          aria-label="Mobile Navigation"
          className="lg:hidden bg-[#0C121E] border-b border-slate-800/80 px-4 py-2 flex items-center gap-4 overflow-x-auto no-print"
        >
          {NAV_ITEMS.map((item) => {
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`text-xs font-semibold py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-white border-blue-500'
                    : 'text-slate-400 border-transparent hover:text-slate-200'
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
              <div className="h-10 w-64 bg-slate-800/80 rounded-lg" />
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-28 rounded-xl bg-[#0F1624] border border-slate-800"
                  />
                ))}
              </div>
              <div className="grid md:grid-cols-2 gap-6">
                <div className="h-64 rounded-xl bg-[#0F1624] border border-slate-800" />
                <div className="h-64 rounded-xl bg-[#0F1624] border border-slate-800" />
              </div>
            </div>
          ) : loadError ? (
            <div className="rounded-xl bg-[#0F1624] border border-red-900/70 p-8 text-center max-w-lg mx-auto">
              <h2 className="text-base font-bold text-red-300">Database Connection Error</h2>
              <p className="text-sm text-slate-400 mt-2">{loadError}</p>
              <button
                type="button"
                onClick={() => void fetchInitialState()}
                className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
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
                  onSetAgeCutoffDate={handleSetAgeCutoffDate}
                  onSaveDivision={handleSaveDivision}
                  onDeleteDivision={handleDeleteDivision}
                  onLoadWkfDefaults={handleLoadWkfDefaults}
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

            {activeView === 'brackets' && (
              <BracketsView
                brackets={state.brackets}
                athletes={state.athletes}
                filter={bracketFilter}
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
                onSetAgeCutoffDate={handleSetAgeCutoffDate}
                onSetBracketTatami={handleSetBracketTatami}
                onOpenBout={handleOpenBout}
                onOpenKataPool={(bracketId, athleteId) =>
                  setTatamiKataTarget({ bracketId, athleteId })
                }
                onNotify={notify}
              />
            )}

            {activeView === 'scoreboard' && (
              <ScoreboardView
                brackets={state.brackets}
                activeBoutId={activeBoutId}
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
                onNotify={notify}
              />
            )}

              {activeView === 'highlights' && (
                <HighlightsView
                  state={state}
                  onOpenAthleteProfile={(id) => setPreviewAthleteId(id)}
                  onNotify={notify}
                />
              )}

              {activeView === 'id-studio' && (
                <IdStudioView
                  state={state}
                  onNotify={notify}
                />
              )}

              {activeView === 'certificate-studio' && (
                <CertificateStudioView
                  state={state}
                  onNotify={notify}
                />
              )}

              {activeView === 'settings' && (
                <SettingsView
                  state={state}
                  pendingSync={pendingSync}
                  securityStatus={securityStatus}
                  onNavigate={setActiveView}
                  onOpenServerHub={() => setServerHubOpen(true)}
                  onOpenSecuritySettings={() => setSecurityModalOpen(true)}
                  onOpenFactoryReset={() => setFactoryResetModalOpen(true)}
                  onRestoreBackup={handleRestoreBackup}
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

      {/* MINECRAFT-STYLE MULTIPLAYER SERVER HUB */}
      <ServerHubModal
        open={serverHubOpen}
        onClose={() => setServerHubOpen(false)}
        onServerChanged={async () => {
          setJoinedRemoteUrl(getJoinedRemoteServerUrl());
          await fetchInitialState();
        }}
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
