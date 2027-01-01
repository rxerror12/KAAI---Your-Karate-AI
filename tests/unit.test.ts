import assert from 'node:assert/strict';
import {
  isEmailIdentifier,
  maskPhoneNumber,
  toAuthEmail,
  toE164Phone,
} from '../src/lib/firebase';
import {
  buildJudgeCloudUrl,
  calcTrimmedKataTotal,
  computeTwoSecondConsensus,
  isJudgeInputActive,
  JUDGE_INPUT_EXPIRY_MS,
} from '../src/utils/judgeSync';
import { buildMysqlApiUrl, MYSQL_API_BASE_URL } from '../src/lib/mysqlApi';
import {
  parseStaffRoleFlexible,
  smartMapSpreadsheetColumns,
  smartMapStaffColumns,
} from '../src/utils/excelImportMapper';
import { getStaffPassCode } from '../src/utils/staffStorage';
import {
  buildVerificationPayload,
  deriveCertificateSerial,
  encodeVerificationToken,
  verifyCertificateToken,
} from '../src/utils/certVerification';
import {
  buildGalaQueueFromBrackets,
  computeScheduledSlotTime,
  computeStageStats,
  getDefaultGrandChampionshipConfig,
} from '../src/utils/grandChampionship';
import { buildAiPosterPrompt } from '../src/utils/aiPosterPrompt';
import {
  buildMatchSocialData,
  getSocialCardDimensions,
} from '../src/utils/socialCardGenerator';
import {
  matchKarateCommandFromTokens,
  tokenizeKarateSpeech,
} from '../src/utils/voiceCommands';
import {
  MetricsTracker,
  timingSafeTokenEqual,
  validateImageDataUrl,
} from '../server/hardening';
import {
  computeJudgeCalibrationSummary,
  exportJudgeReportCsv,
} from '../src/utils/judgeAnalytics';
import { buildBroadcastOverlayUrl } from '../src/components/BroadcastOverlayPage';
import { getDefaultAppSettings } from '../src/utils/appSettings';
import { computeFighterTournamentStats } from '../src/utils/taleOfTheTape';
import {
  canManageOperators,
  formatOperatorRoleLabel,
  isMainOperatorEmail,
  isOperatorRoleAllowed,
  isValidFirestoreId,
  MAIN_OPERATOR_EMAIL,
} from '../src/lib/operatorApi';
import { getUserTournamentBackupKey } from '../src/utils/localDb';
import {
  getLiveMatStorageKey,
  LIVE_MAT_STORAGE_KEY,
  normalizeArenaMatKey,
  TATAMI_LIVE_CHANNEL_NAME,
} from '../src/utils/arenaSync';
import {
  formatCloudSyncError,
  isQuotaExceededError,
  isQuotaOrNetworkError,
} from '../src/lib/firestoreSync';
import {
  getDefaultCertificateSettings,
  resolveStaffProfile,
} from '../src/utils/pdfPassesAndCerts';
import {
  assignKataDivision,
  assignKumiteDivision,
  WKF_STANDARD_DIVISIONS,
} from '../src/utils/tournament';
import { generateBracketsLocal, loadTeamWkfDivisionsLocal } from '../src/utils/offlineEngine';
import {
  canAccessView,
  canManageTargetAccount,
  encodeOperatorNoteField,
  getCreatableWorkspaceRoles,
  parseOperatorNoteField,
  type WorkspaceUserProfile,
} from '../src/utils/workspaceRoles';
import type { Bracket, JudgePointTap, TournamentState } from '../src/types';

function runTest(name: string, fn: () => void) {
  fn();
  console.log(`  PASS: ${name}`);
}

console.log('Running unit tests...');

runTest('toAuthEmail normalizes emails and phone numbers', () => {
  assert.equal(toAuthEmail('  Admin@Example.COM '), 'admin@example.com');
  assert.equal(toAuthEmail('9876543210'), '919876543210@phone.kaai.local');
  assert.equal(toAuthEmail('+91 98765-43210'), '919876543210@phone.kaai.local');
  assert.equal(toAuthEmail('14155550123'), '14155550123@phone.kaai.local');
  assert.equal(toAuthEmail('   '), '');
});

runTest('isEmailIdentifier distinguishes email vs phone', () => {
  assert.equal(isEmailIdentifier('coach@dojo.org'), true);
  assert.equal(isEmailIdentifier('9876543210'), false);
  assert.equal(isEmailIdentifier(''), false);
});

runTest('toE164Phone and maskPhoneNumber format cleanly', () => {
  assert.equal(toE164Phone('9876543210'), '+919876543210');
  assert.equal(toE164Phone('+1 (415) 555-0123'), '+14155550123');
  assert.equal(maskPhoneNumber('+919876543210'), '+91 ••••••3210');
  assert.equal(maskPhoneNumber('+14155550123'), '+1 ••••••0123');
});

runTest('JUDGE_INPUT_EXPIRY_MS is 4500ms with clock-skew tolerance', () => {
  assert.equal(JUDGE_INPUT_EXPIRY_MS, 4500);
  const now = 50_000;
  assert.equal(isJudgeInputActive(now - 1000, now), true);
  assert.equal(isJudgeInputActive(now - 4499, now), true);
  assert.equal(isJudgeInputActive(now - 4500, now), false);
  assert.equal(isJudgeInputActive(now + 10_000, now), true);
  assert.equal(isJudgeInputActive(now + 10_001, now), false);
  assert.equal(isJudgeInputActive(0, now), false);
});

runTest('computeTwoSecondConsensus triggers for 2+ distinct judges within 2s', () => {
  const base = 100_000;
  const taps: JudgePointTap[] = [
    { id: '1', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 1, side: 'aka', points: 1, createdAt: base },
    { id: '2', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 2, side: 'aka', points: 1, createdAt: base + 1500 },
  ];
  const events = computeTwoSecondConsensus(taps, JUDGE_INPUT_EXPIRY_MS, base + 1800);
  assert.equal(events.length, 1);
  assert.equal(events[0].side, 'aka');
  assert.equal(events[0].points, 1);
  assert.deepEqual(events[0].judgeSlots, [1, 2]);
});

runTest('computeTwoSecondConsensus handles mixed-point same-side calls using highest score', () => {
  const base = 120_000;
  const taps: JudgePointTap[] = [
    { id: '1', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 1, side: 'aka', points: 1, createdAt: base },
    { id: '2', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 2, side: 'aka', points: 2, createdAt: base + 900 },
  ];
  const events = computeTwoSecondConsensus(taps, JUDGE_INPUT_EXPIRY_MS, base + 1200);
  assert.equal(events.length, 1);
  assert.equal(events[0].side, 'aka');
  assert.equal(events[0].points, 2);
  assert.deepEqual(events[0].judgeSlots, [1, 2]);
  assert.deepEqual(events[0].breakdown, [
    { judgeSlot: 1, points: 1 },
    { judgeSlot: 2, points: 2 },
  ]);
});

runTest('calcTrimmedKataTotal drops highest and lowest on 5 scores', () => {
  const res = calcTrimmedKataTotal([7.0, 8.0, 8.2, 8.4, 9.5]);
  assert.equal(res.validCount, 5);
  assert.equal(res.trimmedTotal, 24.6); // 8.0 + 8.2 + 8.4
  assert.equal(res.fullSum, 41.1);
  assert.equal(res.droppedIndices.size, 2);
});

runTest('smartMapSpreadsheetColumns maps common karate roster headers', () => {
  const result = smartMapSpreadsheetColumns(
    ['Full Name', 'Date of Birth', 'Weight (kg)', 'Sex', 'Academy', 'Event'],
    [{ 'Full Name': 'Aarav Rao', 'Date of Birth': '2010-05-12', 'Weight (kg)': 52, Sex: 'M', Academy: 'KAAI Dojo', Event: 'Kumite' }],
  );
  assert.equal(result.mapping.name, 'Full Name');
  assert.equal(result.mapping.dob, 'Date of Birth');
  assert.equal(result.mapping.weight, 'Weight (kg)');
  assert.equal(result.mapping.gender, 'Sex');
  assert.equal(result.mapping.dojo, 'Academy');
  assert.equal(result.mapping.discipline, 'Event');
});

runTest('timingSafeTokenEqual compares safely without length leaks', () => {
  assert.equal(timingSafeTokenEqual('secret-token-123', 'secret-token-123'), true);
  assert.equal(timingSafeTokenEqual('secret-token-123', 'secret-token-124'), false);
  assert.equal(timingSafeTokenEqual('short', 'much-longer-token'), false);
});

runTest('validateImageDataUrl enforces MIME allowlist and size cap', () => {
  assert.equal(validateImageDataUrl(undefined).ok, true);
  assert.equal(validateImageDataUrl('data:image/jpeg;base64,/9j/4AAQ').ok, true);
  assert.equal(validateImageDataUrl('data:image/svg+xml;base64,PHN2Zz4=').ok, false);
  assert.equal(validateImageDataUrl('not-a-data-url').ok, false);
  const oversized = `data:image/png;base64,${'A'.repeat(3_000_000)}`;
  assert.equal(validateImageDataUrl(oversized).ok, false);
});

runTest('MetricsTracker computes p50/p95 and tracks errors/fallbacks', () => {
  const tracker = new MetricsTracker();
  [10, 20, 30, 40, 100].forEach((ms) => tracker.recordRequest(ms, 200));
  tracker.recordRequest(50, 500);
  tracker.recordRateLimited();
  tracker.recordAiRequest(true);
  tracker.recordError({ path: '/api/boom', status: 500, message: 'boom' });
  const snap = tracker.snapshot();
  assert.equal(snap.totalRequests, 6);
  assert.equal(snap.errorCount, 1);
  assert.equal(snap.rateLimitedCount, 1);
  assert.equal(snap.aiRequests, 1);
  assert.equal(snap.aiFallbacks, 1);
  assert.ok(snap.latency.p95Ms >= snap.latency.p50Ms);
  assert.equal(snap.recentErrors.length, 1);
});

runTest('buildBroadcastOverlayUrl encodes owner, tournament, mat, layout, theme, program mode, and qr', () => {
  const url = buildBroadcastOverlayUrl({
    baseUrl: 'https://kaai.example.com/',
    ownerUid: 'uid123',
    tournamentId: 'spring-open',
    matNumber: 'Tatami 3',
    layout: 'corner',
    theme: 'gold',
    showClock: false,
  });
  assert.equal(
    url,
    'https://kaai.example.com/?overlay=1&owner=uid123&tournament=spring-open&mat=3&layout=corner&theme=gold&showClock=0',
  );

  const programUrl = buildBroadcastOverlayUrl({
    baseUrl: 'https://kaai.example.com/',
    ownerUid: 'uid123',
    tournamentId: 'spring-open',
    matNumber: 'program',
    showQr: true,
  });
  assert.equal(
    programUrl,
    'https://kaai.example.com/?overlay=1&owner=uid123&tournament=spring-open&mat=program&qr=1',
  );
});

runTest('computeJudgeCalibrationSummary computes consensus rate, bias alerts, Kata spread, and CSV', () => {
  const summary = computeJudgeCalibrationSummary([
    {
      id: 'e1',
      kind: 'kumite_consensus',
      matNumber: '1',
      divisionName: 'Senior -67kg',
      boutId: 'b1',
      competitorLabel: 'A vs B',
      timestamp: 1000,
      side: 'aka',
      points: 1,
      outcome: 'consensus',
      judgeSlots: [1, 2],
      reactionLagMsByJudge: { 1: 0, 2: 400 },
      consensusSpreadMs: 400,
    },
    {
      id: 'e2',
      kind: 'kata_scores',
      matNumber: '1',
      divisionName: 'Senior Kata',
      boutId: null,
      competitorLabel: 'Fighter A',
      timestamp: 2000,
      kataScores: [8.0, 8.0, 8.0, 8.0, 9.0],
      kataTotal: 24.0,
      kataSide: 'pool',
    },
    {
      id: 'e3',
      kind: 'kata_scores',
      matNumber: '1',
      divisionName: 'Senior Kata',
      boutId: null,
      competitorLabel: 'Fighter B',
      timestamp: 3000,
      kataScores: [7.5, 7.5, 7.5, 7.5, 8.5],
      kataTotal: 22.5,
      kataSide: 'pool',
    },
  ]);
  assert.equal(summary.totalEvents, 3);
  assert.equal(summary.totalConsensusEvents, 1);
  assert.equal(summary.avgConsensusSpreadMs, 400);
  assert.equal(summary.avgKataSpread, 1.0);
  assert.equal(summary.byJudge[0].consensusRatePct, 100);
  assert.equal(summary.byJudge[1].avgReactionLagMs, 400);
  assert.equal(summary.byJudge[4].kataBiasLabel, 'Runs High');
  assert.ok(summary.alertCount >= 1);
  const csv = exportJudgeReportCsv(summary);
  assert.ok(csv.startsWith('Judge,Kumite Calls,'));
  assert.ok(csv.includes('J5'));
});

runTest('judgeAnalyticsEnabled defaults to false, voiceCommandsEnabled and teamEventsEnabled default to true', () => {
  const defaults = getDefaultAppSettings();
  assert.equal(defaults.judgeAnalyticsEnabled, false);
  assert.equal(defaults.voiceCommandsEnabled, true);
  assert.equal(defaults.teamEventsEnabled, true);
});

runTest('loadTeamWkfDivisionsLocal adds only WKF team divisions without duplicating on rerun', () => {
  const empty: TournamentState = {
    kataDivisions: [],
    kumiteDivisions: [],
    athletes: [],
    brackets: [],
    ageCutoffDate: '2026-01-01',
  };
  const expectedKataTeams = WKF_STANDARD_DIVISIONS.filter((d) => d.isTeam && d.discipline === 'kata').length;
  const expectedKumiteTeams = WKF_STANDARD_DIVISIONS.filter((d) => d.isTeam && d.discipline === 'kumite').length;
  const loaded = loadTeamWkfDivisionsLocal(empty);
  assert.equal(loaded.kataDivisions.length, expectedKataTeams);
  assert.equal(loaded.kumiteDivisions.length, expectedKumiteTeams);
  assert.ok(loaded.kataDivisions.every((d) => d.isTeam === true));
  assert.ok(loaded.kumiteDivisions.every((d) => d.isTeam === true));
  const reloaded = loadTeamWkfDivisionsLocal(loaded);
  assert.equal(reloaded.kataDivisions.length, expectedKataTeams);
  assert.equal(reloaded.kumiteDivisions.length, expectedKumiteTeams);
});

runTest('computeFighterTournamentStats aggregates record, points, ippons, senshu, fastest win, and dojo medals', () => {
  const sampleBracket: Bracket = {
    id: 'br1',
    discipline: 'kumite',
    divisionName: 'Senior -67kg',
    athleteCount: 2,
    boutCount: 1,
    champion: { id: 'a1', name: 'Aarav', dojo: 'Dragon Dojo' },
    kataMode: 'pool',
    repechageEnabled: false,
    tatami: 'Tatami 1',
    createdAt: '2026-01-01T00:00:00Z',
    rounds: [
      [
        {
          id: 'b1',
          bracketId: 'br1',
          round: 1,
          slotIndex: 0,
          number: 1,
          pointGap: 8,
          atoshiBarakuSeconds: 15,
          aka: { id: 'a1', name: 'Aarav', dojo: 'Dragon Dojo' },
          ao: { id: 'a2', name: 'Vikram', dojo: 'Tiger Dojo' },
          isBye: false,
          akaScore: 8,
          aoScore: 2,
          akaPenalties: 1,
          aoPenalties: 2,
          akaSenshu: true,
          aoSenshu: false,
          akaIppons: 2,
          aoIppons: 0,
          durationSeconds: 120,
          remainingSeconds: 75,
          winner: { id: 'a1', name: 'Aarav', dojo: 'Dragon Dojo' },
          winReason: '8-pt Gap',
          status: 'completed',
        },
      ],
    ],
  };

  const akaStats = computeFighterTournamentStats([sampleBracket], 'a1', 'Aarav', 'Dragon Dojo');
  assert.equal(akaStats.wins, 1);
  assert.equal(akaStats.losses, 0);
  assert.equal(akaStats.pointsScored, 8);
  assert.equal(akaStats.pointsConceded, 2);
  assert.equal(akaStats.ippons, 2);
  assert.equal(akaStats.senshuCount, 1);
  assert.equal(akaStats.senshuWins, 1);
  assert.equal(akaStats.fastestWinSec, 45);
  assert.equal(akaStats.dojoMedals.gold, 1);

  const aoStats = computeFighterTournamentStats([sampleBracket], 'a2', 'Vikram', 'Tiger Dojo');
  assert.equal(aoStats.wins, 0);
  assert.equal(aoStats.losses, 1);
  assert.equal(aoStats.dojoMedals.silver, 1);
});

runTest('operator role helpers enforce active status and super_admin privileges', () => {
  assert.equal(isOperatorRoleAllowed(null), false);
  assert.equal(isOperatorRoleAllowed({ uid: 'u1', role: 'super_admin', active: false }), false);
  assert.equal(isOperatorRoleAllowed({ uid: 'u1', role: 'moderator', active: true }), true);
  assert.equal(canManageOperators({ uid: 'u1', role: 'moderator', active: true }), false);
  assert.equal(canManageOperators({ uid: 'u2', role: 'dev', active: true }), false);
  assert.equal(canManageOperators({ uid: 'u3', role: 'super_admin', active: true }), true);
  assert.equal(canManageOperators({ uid: 'u3', role: 'super_admin', active: false }), false);
  assert.equal(formatOperatorRoleLabel('super_admin'), 'Super Admin');
  assert.equal(formatOperatorRoleLabel('moderator'), 'Moderator');
  assert.equal(formatOperatorRoleLabel('dev'), 'Developer');
  assert.equal(isValidFirestoreId('abc_123-XYZ'), true);
  assert.equal(isValidFirestoreId('../evil'), false);
  assert.equal(isValidFirestoreId(''), false);
  assert.equal(MAIN_OPERATOR_EMAIL, 'kaai.karate@gmail.com');
  assert.equal(isMainOperatorEmail('KAAI.KARATE@gmail.com'), true);
  assert.equal(isMainOperatorEmail('other@gmail.com'), false);
});

runTest('local backup mirror and zero-quota Arena TV sync keys match spec', () => {
  assert.equal(
    getUserTournamentBackupKey('uid123', 'main'),
    'kaai_backup_uid123_main',
  );
  assert.equal(TATAMI_LIVE_CHANNEL_NAME, 'kaai_tatami_live');
  assert.equal(LIVE_MAT_STORAGE_KEY, 'kaai_live_mat_state');
  assert.equal(normalizeArenaMatKey('Tatami 2'), '2');
  assert.equal(normalizeArenaMatKey(null), '1');
  assert.equal(getLiveMatStorageKey('Tatami 3'), 'kaai_live_mat_state_3');
});

runTest('quota and offline Firestore error classifiers surface clear messages', () => {
  const quotaErr = Object.assign(new Error('Quota exceeded'), { code: 'resource-exhausted' });
  assert.equal(isQuotaExceededError(quotaErr), true);
  assert.equal(isQuotaOrNetworkError(quotaErr), true);
  assert.ok(formatCloudSyncError(quotaErr).toLowerCase().includes('quota'));

  const offlineErr = Object.assign(new Error('Failed to get document because the client is offline'), {
    code: 'unavailable',
  });
  assert.equal(isQuotaExceededError(offlineErr), false);
  assert.equal(isQuotaOrNetworkError(offlineErr), true);
  assert.ok(formatCloudSyncError(offlineErr).toLowerCase().includes('offline'));
});

runTest('MySQL PHP API URL and root Judge QR links match spec', () => {
  assert.equal(MYSQL_API_BASE_URL, 'https://vishresh.in/kaai-api/api.php');
  assert.equal(
    buildMysqlApiUrl('get_judge_scores', { uid: 'u1', tournamentId: 't1' }),
    'https://vishresh.in/kaai-api/api.php?action=get_judge_scores&uid=u1&tournamentId=t1',
  );
  assert.equal(
    buildJudgeCloudUrl({
      baseUrl: 'https://kaai.pages.dev',
      ownerUid: 'u1',
      tournamentId: 't1',
      matNumber: 2,
      judgeId: 3,
    }),
    'https://kaai.pages.dev/?judge=1&owner=u1&tournament=t1&mat=2&judgeId=3',
  );
});

runTest('referee and volunteer certificate profiles use service recognition wording instead of 1st place', () => {
  const settings = getDefaultCertificateSettings();
  const refProfile = resolveStaffProfile(settings, 'referee');
  const volProfile = resolveStaffProfile(settings, 'volunteer');
  assert.ok(!/1st place|gold medal/i.test(refProfile.ribbonTitle));
  assert.ok(!/1st place|gold medal/i.test(refProfile.citationText));
  assert.ok(/referee|officiating/i.test(refProfile.citationText));
  assert.ok(!/1st place|gold medal/i.test(volProfile.ribbonTitle));
  assert.ok(!/1st place|gold medal/i.test(volProfile.citationText));
  assert.ok(/volunteer|service/i.test(volProfile.ribbonTitle));
  assert.ok(/recognition|dedicated|support/i.test(volProfile.citationText));
});

runTest('Team Kata and Team Kumite divisions stay isolated from individual competitors and propagate squad members', () => {
  const cutoff = '2026-01-01';
  const kataDivs = WKF_STANDARD_DIVISIONS.filter((d) => d.discipline === 'kata').map((d, i) => ({
    ...d,
    id: `kd_${i}`,
    createdAt: '2026-01-01T00:00:00Z',
  }));
  const kumiteDivs = WKF_STANDARD_DIVISIONS.filter((d) => d.discipline === 'kumite').map((d, i) => ({
    ...d,
    id: `umd_${i}`,
    createdAt: '2026-01-01T00:00:00Z',
  }));

  const teamKataDiv = assignKataDivision('Mixed', '2002-01-01', kataDivs, cutoff, true);
  assert.ok(teamKataDiv.toLowerCase().includes('team kata'));

  const soloKataDiv = assignKataDivision('Male', '2002-01-01', kataDivs, cutoff, false);
  assert.ok(!soloKataDiv.toLowerCase().includes('team'));

  const teamKumiteDiv = assignKumiteDivision('Male', '2002-01-01', 0, kumiteDivs, cutoff, true);
  assert.ok(teamKumiteDiv.toLowerCase().includes('team kumite'));

  const soloKumiteDiv = assignKumiteDivision('Male', '2002-01-01', 65, kumiteDivs, cutoff, false);
  assert.ok(!soloKumiteDiv.toLowerCase().includes('team'));

  const state: TournamentState = {
    ageCutoffDate: cutoff,
    kataDivisions: kataDivs,
    kumiteDivisions: kumiteDivs,
    brackets: [],
    athletes: [
      {
        id: 't1',
        name: 'Team Alpha',
        dob: '2002-01-01',
        gender: 'Male',
        weight: 0,
        dojo: 'Alpha Dojo',
        discipline: 'Kumite',
        kataDivision: '—',
        kumiteDivision: teamKumiteDiv,
        isTeam: true,
        teamMembers: ['A1', 'A2', 'A3'],
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 't2',
        name: 'Team Beta',
        dob: '2002-01-01',
        gender: 'Male',
        weight: 0,
        dojo: 'Beta Dojo',
        discipline: 'Kumite',
        kataDivision: '—',
        kumiteDivision: teamKumiteDiv,
        isTeam: true,
        teamMembers: ['B1', 'B2', 'B3'],
        createdAt: '2026-01-01T00:00:00Z',
      },
    ],
  };

  const gen = generateBracketsLocal(state);
  assert.equal(gen.bracketCount, 1);
  const teamBracket = gen.state.brackets[0];
  assert.equal(teamBracket.isTeam, true);
  const firstBout = teamBracket.rounds[0][0];
  assert.equal(firstBout.aka?.isTeam, true);
  assert.equal(firstBout.ao?.isTeam, true);
  const alphaSide = firstBout.aka?.id === 't1' ? firstBout.aka : firstBout.ao;
  const betaSide = firstBout.aka?.id === 't2' ? firstBout.aka : firstBout.ao;
  assert.deepEqual(alphaSide?.teamMembers, ['A1', 'A2', 'A3']);
  assert.deepEqual(betaSide?.teamMembers, ['B1', 'B2', 'B3']);
});

runTest('Referee/Volunteer smart Excel mapper detects custom headers, roles, and ID codes', () => {
  const mapped = smartMapStaffColumns(
    ['Official Name', 'Capacity', 'Post / Duty', 'Affiliation', 'Ring', 'Mobile No', 'E-Mail', 'Badge ID'],
    [
      {
        'Official Name': 'Sensei Rajesh',
        Capacity: 'Corner Judge',
        'Post / Duty': 'Tatami Referee',
        Affiliation: 'National Federation',
        Ring: 'Tatami 1',
        'Mobile No': '+91 9876543210',
        'E-Mail': 'rajesh@example.com',
        'Badge ID': 'WKF-101',
      },
    ],
  );
  assert.equal(mapped.mapping.name, 'Official Name');
  assert.equal(mapped.mapping.role, 'Capacity');
  assert.equal(mapped.mapping.designation, 'Post / Duty');
  assert.equal(mapped.mapping.dojo, 'Affiliation');
  assert.equal(mapped.mapping.assignedMat, 'Ring');
  assert.equal(mapped.mapping.phone, 'Mobile No');
  assert.equal(mapped.mapping.email, 'E-Mail');
  assert.equal(mapped.mapping.licenseId, 'Badge ID');

  assert.equal(parseStaffRoleFlexible('Shushin / Referee'), 'referee');
  assert.equal(parseStaffRoleFlexible('WKF Judge'), 'referee');
  assert.equal(parseStaffRoleFlexible('Timekeeper'), 'volunteer');
  assert.equal(parseStaffRoleFlexible('Medical Crew'), 'volunteer');
  assert.equal(parseStaffRoleFlexible(''), null);

  assert.equal(
    getStaffPassCode({
      id: 'staff_1',
      name: 'Rajesh',
      role: 'referee',
      licenseId: 'wkf-ref-7',
      createdAt: '2026-01-01T00:00:00Z',
    }),
    'WKF-REF-7',
  );
  assert.match(
    getStaffPassCode({
      id: 'staff_2',
      name: 'Anita',
      role: 'volunteer',
      createdAt: '2026-01-01T00:00:00Z',
    }),
    /^VOL-\d{4}$/,
  );
});

runTest('Certificate QR verification signs payloads, detects tampering, and defaults enabled', () => {
  const defaults = getDefaultCertificateSettings();
  assert.equal(defaults.showVerificationQr, true);

  const recipient = {
    athleteName: 'Aarav Sharma',
    dojo: 'Dragon Shotokan Dojo',
    divisionName: 'Senior Male -67 kg',
    discipline: 'kumite' as const,
    placeKey: 'gold' as const,
    placeLabel: '1st Place (Gold Medal)',
    recipientType: 'winner' as const,
  };

  const payload = buildVerificationPayload(recipient, defaults);
  const token = encodeVerificationToken(payload);
  const verified = verifyCertificateToken(token);
  assert.equal(verified.valid, true);
  assert.equal(verified.tampered, false);
  assert.equal(verified.payload?.n, 'Aarav Sharma');
  assert.match(verified.payload?.s ?? '', /^KAAI-KMT-/);

  // Tamper recipient name inside payload without recomputing signature
  const tamperedToken = encodeVerificationToken({ ...payload, n: 'Fake Winner' });
  const tamperedResult = verifyCertificateToken(tamperedToken);
  assert.equal(tamperedResult.valid, false);
  assert.equal(tamperedResult.tampered, true);

  // Verify staff serial prefixes are deterministic
  assert.match(
    deriveCertificateSerial({ ...recipient, recipientType: 'referee', athleteName: 'Sensei Rajesh' }),
    /^KAAI-REF-/,
  );
  assert.match(
    deriveCertificateSerial({ ...recipient, recipientType: 'volunteer', athleteName: 'Anita Verma' }),
    /^KAAI-VOL-/,
  );
});

runTest('Grand Championship promotes finals/bronze/semis, sorts pacing, and rolls schedule times', () => {
  const makeBout = (id: string, bracketId: string, round: number, status: 'pending' | 'completed', isThirdPlace = false) => ({
    id,
    bracketId,
    round,
    slotIndex: 0,
    number: 1,
    aka: { id: `${id}-a`, name: 'Aka Fighter', dojo: 'Dojo A' },
    ao: { id: `${id}-b`, name: 'Ao Fighter', dojo: 'Dojo B' },
    winner: status === 'completed' ? { id: `${id}-a`, name: 'Aka Fighter', dojo: 'Dojo A' } : null,
    winReason: status === 'completed' ? 'Points' : null,
    isBye: false,
    akaScore: status === 'completed' ? 4 : 0,
    aoScore: status === 'completed' ? 2 : 0,
    akaPenalties: 0,
    aoPenalties: 0,
    akaSenshu: false,
    aoSenshu: false,
    durationSeconds: 180,
    remainingSeconds: 0,
    pointGap: 8,
    atoshiBarakuSeconds: 15,
    status,
    isThirdPlace,
  });

  const brackets = [
    {
      id: 'b-kumite',
      discipline: 'kumite' as const,
      divisionName: 'Senior Male -67 kg',
      athleteCount: 4,
      boutCount: 4,
      champion: { id: 'kf-a', name: 'Aka Fighter', dojo: 'Dojo A' },
      rounds: [
        [makeBout('ks1', 'b-kumite', 1, 'completed'), makeBout('ks2', 'b-kumite', 1, 'completed')],
        [makeBout('kf', 'b-kumite', 2, 'completed'), makeBout('kb', 'b-kumite', 2, 'pending', true)],
      ],
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'b-kata',
      discipline: 'kata' as const,
      divisionName: 'Junior Male Kata',
      athleteCount: 4,
      boutCount: 2,
      champion: null,
      rounds: [
        [makeBout('ts1', 'b-kata', 1, 'completed')],
        [makeBout('tf', 'b-kata', 2, 'pending')],
      ],
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];

  const finalsOnly = buildGalaQueueFromBrackets(brackets, 'finals');
  assert.equal(finalsOnly.length, 2);
  assert.equal(finalsOnly[0].boutId, 'tf'); // Kata before Kumite
  assert.equal(finalsOnly[1].boutId, 'kf');

  const finalsAndBronze = buildGalaQueueFromBrackets(brackets, 'finals-bronze');
  assert.equal(finalsAndBronze.length, 3);
  assert.equal(finalsAndBronze[0].boutId, 'kb'); // Bronze before Finals

  const semisAndFinals = buildGalaQueueFromBrackets(brackets, 'semis-finals');
  assert.equal(semisAndFinals.length, 6);

  assert.equal(computeScheduledSlotTime('23:55', 2, 6), '00:07');

  const config = { ...getDefaultGrandChampionshipConfig(), queue: finalsOnly, presentedBracketIds: ['b-kumite'] };
  const stats = computeStageStats(brackets, config);
  assert.equal(stats.totalBouts, 6);
  assert.equal(stats.completedBouts, 4);
  assert.equal(stats.finalsDone, 1);
  assert.equal(stats.finalsTotal, 3);
  assert.equal(stats.readyPodiums, 1);
  assert.equal(stats.presentedCount, 1);
});

runTest('AI poster prompt builder includes real athlete stats, supports clean backdrop mode, and formats portrait dimensions', () => {
  assert.deepEqual(getSocialCardDimensions('portrait'), { w: 1080, h: 1350 });
  assert.deepEqual(getSocialCardDimensions('square'), { w: 1080, h: 1080 });
  assert.deepEqual(getSocialCardDimensions('story'), { w: 1080, h: 1920 });

  const sampleData = {
    tournamentTitle: 'National Open 2026',
    divisionName: 'Senior Male -67 kg',
    discipline: 'kumite' as const,
    roundLabel: 'FINAL',
    venueOrRing: 'Arena 1',
    aka: {
      name: 'Kenji Sato',
      dojo: 'Kuro Obi Dojo',
      statsSummary: '4W-0L | 22 PTS | 3 IPP',
      ageWeightLine: '21 YRS • 66.5 KG',
      dojoMedalsText: '3G 1S 2B',
    },
    ao: {
      name: 'Rohan Mehta',
      dojo: 'Titan Karate',
      statsSummary: '3W-1L | 16 PTS | 1 IPP',
      ageWeightLine: '20 YRS • 67.0 KG',
    },
  };

  const mjPrompt = buildAiPosterPrompt(sampleData, {
    template: 'fight-poster',
    format: 'portrait',
    theme: 'ppv-crimson',
    platform: 'midjourney',
    backdropOnly: true,
    customNotes: 'Rain mist in arena',
  });
  assert.ok(mjPrompt.includes('Kenji Sato'));
  assert.ok(mjPrompt.includes('Kuro Obi Dojo'));
  assert.ok(mjPrompt.includes('4W-0L | 22 PTS | 3 IPP'));
  assert.ok(mjPrompt.includes('Rohan Mehta'));
  assert.ok(mjPrompt.includes('DO NOT render any text'));
  assert.ok(mjPrompt.includes('Rain mist in arena'));
  assert.ok(mjPrompt.includes('--ar 4:5'));
  assert.ok(mjPrompt.includes('--no text letters watermark logo'));

  const chatGptPrompt = buildAiPosterPrompt(sampleData, {
    template: 'fight-poster',
    format: 'story',
    theme: 'gold-gala',
    platform: 'chatgpt',
    backdropOnly: false,
  });
  assert.ok(chatGptPrompt.includes('9:16 vertical'));
  assert.ok(chatGptPrompt.includes('headline typography'));
  assert.ok(!chatGptPrompt.includes('--ar'));
});

runTest('OBS overlay URL encodes optional sponsor/stinger flags and buildMatchSocialData hydrates real athlete & bout stats', () => {
  const customUrl = buildBroadcastOverlayUrl({
    baseUrl: 'https://kaai.example.com',
    ownerUid: 'u1',
    tournamentId: 't1',
    matNumber: 'program',
    stingers: false,
    showSponsors: false,
    sponsorPos: 'bottom-left',
    sponsorCycle: 10,
    sponsorBadge: false,
  });
  assert.equal(
    customUrl,
    'https://kaai.example.com/?overlay=1&owner=u1&tournament=t1&mat=program&stingers=0&sponsors=0&sponsorPos=bottom-left&sponsorCycle=10&sponsorBadge=0',
  );

  const kataBout = {
    id: 'kb1',
    bracketId: 'kbr1',
    round: 1,
    slotIndex: 0,
    number: 1,
    aka: { id: 'ath1', name: 'Yuki Sato', dojo: 'Kyoto Kai' },
    ao: { id: 'ath2', name: 'Mei Tanaka', dojo: 'Osaka Dojo' },
    winner: { id: 'ath1', name: 'Yuki Sato', dojo: 'Kyoto Kai' },
    winReason: '25.2 vs 24.1',
    isBye: false,
    akaScore: 0,
    aoScore: 0,
    akaPenalties: 0,
    aoPenalties: 0,
    akaSenshu: false,
    aoSenshu: false,
    durationSeconds: 0,
    remainingSeconds: 0,
    pointGap: 0,
    atoshiBarakuSeconds: 0,
    status: 'completed' as const,
    kataScores: {
      aka: { judgeScores: [8.4, 8.4, 8.4, 8.2, 8.6], totalScore: 25.2 },
      ao: { judgeScores: [8.0, 8.0, 8.1, 7.9, 8.2], totalScore: 24.1 },
    },
  };
  const kataBracket: Bracket = {
    id: 'kbr1',
    discipline: 'kata',
    divisionName: 'Senior Female Kata',
    athleteCount: 2,
    boutCount: 1,
    champion: kataBout.winner,
    kataMode: 'points',
    rounds: [[kataBout]],
    createdAt: '2026-01-01T00:00:00Z',
  };
  const athletes = [
    {
      id: 'ath1',
      name: 'Yuki Sato',
      dob: '2004-05-10',
      gender: 'Female' as const,
      weight: 55,
      dojo: 'Kyoto Kai',
      discipline: 'Kata' as const,
      kataDivision: 'Senior Female Kata',
      kumiteDivision: '—',
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];
  const social = buildMatchSocialData(kataBracket, kataBout, [kataBracket], athletes, 'FINAL', {
    tournamentTitle: 'Open 2026',
    photos: {},
    sponsors: [{ id: 's1', name: 'Bushido Gear' }],
  });
  assert.equal(social.aka?.score, '25.2');
  assert.ok(social.aka?.statsSummary?.includes('Score 25.2'));
  assert.ok(!social.aka?.statsSummary?.includes('Ippons'));
  assert.ok(social.aka?.ageWeightLine?.includes('55 kg'));
  assert.equal(social.sponsors?.[0]?.name, 'Bushido Gear');
});

runTest('WKF Japanese voice commands match kanji, digits, homophones, fuzzy typos, and reject English chatter', () => {
  const parse = (text: string, pendingSide?: 'aka' | 'ao' | null) =>
    matchKarateCommandFromTokens(tokenizeKarateSpeech(text), pendingSide)?.command ?? null;

  // Japanese script & ASR digit homophones
  assert.deepEqual(
    { type: parse('赤1本')?.type, side: (parse('赤1本') as { side?: string } | null)?.side, delta: (parse('赤1本') as { delta?: number } | null)?.delta },
    { type: 'score', side: 'aka', delta: 3 },
  );
  assert.equal(parse('あおいっぽん')?.type, 'score');
  assert.equal((parse('日本 青') as { delta?: number } | null)?.delta, 3);
  assert.equal((parse('技あり 赤') as { delta?: number } | null)?.delta, 2);
  assert.equal((parse('青 ゆうこ') as { delta?: number } | null)?.delta, 1);
  assert.equal(parse('赤 選手')?.type, 'senshu');
  assert.equal(parse('青 中位')?.type, 'penalty');
  assert.equal(parse('やめ')?.type, 'pause_clock');
  assert.equal(parse('はじめ')?.type, 'start_clock');
  assert.equal(parse('続けてはじめ')?.type, 'start_clock');
  assert.equal(parse('取りません')?.type, 'undo_last');

  // Vosk/Kaldi morpheme-spaced Japanese output
  assert.equal((parse('赤 一 本') as { delta?: number } | null)?.delta, 3);
  assert.equal((parse('青 技 あり') as { delta?: number } | null)?.delta, 2);
  assert.equal(parse('続け て 始め')?.type, 'start_clock');
  assert.equal(parse('取り ませ ん')?.type, 'undo_last');
  assert.equal(parse('それ まで')?.type, 'pause_clock');
  assert.equal(parse('あか い っ ぽん')?.type, 'score');

  // Romaji & common IN/US ASR mishearings
  assert.equal((parse('aka iphone') as { delta?: number } | null)?.delta, 3);
  assert.equal((parse('ao you go') as { delta?: number } | null)?.delta, 1);
  assert.equal((parse('aka wasari') as { delta?: number } | null)?.delta, 2);
  assert.equal(parse('aka chewy')?.type, 'penalty');
  assert.equal(parse('suzuki hajime')?.type, 'start_clock');
  assert.equal(parse('sorry made')?.type, 'pause_clock');
  assert.equal(parse('tory mason')?.type, 'undo_last');

  // Fuzzy typos
  assert.equal(parse('hajmi')?.type, 'start_clock');
  assert.equal(parse('yamme')?.type, 'pause_clock');
  assert.equal((parse('aka wazar') as { delta?: number } | null)?.delta, 2);

  // Split-utterance side memory ("Aka" ... pause ... "Ippon")
  const splitCmd = parse('ippon', 'aka');
  assert.equal(splitCmd?.type, 'score');
  assert.equal((splitCmd as { side?: string } | null)?.side, 'aka');
  assert.equal((splitCmd as { delta?: number } | null)?.delta, 3);

  // Strict WKF Japanese only: reject English chatter
  assert.equal(parse('red one point'), null);
  assert.equal(parse('blue stop the clock'), null);
  assert.equal(parse('start match now'), null);
  assert.equal(parse('hello everyone welcome'), null);
});

runTest('Workspace role metadata round-trips cleanly and preserves moderation notes', () => {
  const encoded = encodeOperatorNoteField(
    {
      workspaceRole: 'tatami_manager',
      workspaceOwnerUid: 'org-1',
      parentUid: 'mgr-1',
      assignedTatami: 'Tatami 2',
      allowedViews: ['tatami', 'scoreboard', 'team-access'],
      active: true,
    },
    'Paid Event Pack',
  );
  const decoded = parseOperatorNoteField(encoded);
  assert.equal(decoded.meta?.workspaceRole, 'tatami_manager');
  assert.equal(decoded.meta?.workspaceOwnerUid, 'org-1');
  assert.equal(decoded.meta?.parentUid, 'mgr-1');
  assert.equal(decoded.meta?.assignedTatami, 'Tatami 2');
  assert.deepEqual(decoded.meta?.allowedViews, ['tatami', 'scoreboard', 'team-access']);
  assert.equal(decoded.meta?.active, true);
  assert.equal(decoded.cleanNote, 'Paid Event Pack');

  // Legacy plain note remains untouched with null role metadata
  const legacy = parseOperatorNoteField('VIP client - approved');
  assert.equal(legacy.meta, null);
  assert.equal(legacy.cleanNote, 'VIP client - approved');
});

runTest('Workspace role hierarchy enforces exact creation, management, and view rules', () => {
  assert.deepEqual(getCreatableWorkspaceRoles('organizer'), [
    'manager',
    'tatami_manager',
    'scorer',
    'grand_podium',
    'check_in',
  ]);
  assert.deepEqual(getCreatableWorkspaceRoles('manager'), [
    'tatami_manager',
    'scorer',
    'grand_podium',
    'check_in',
  ]);
  assert.deepEqual(getCreatableWorkspaceRoles('tatami_manager'), ['scorer']);
  assert.deepEqual(getCreatableWorkspaceRoles('scorer'), []);
  assert.deepEqual(getCreatableWorkspaceRoles('grand_podium'), []);
  assert.deepEqual(getCreatableWorkspaceRoles('check_in'), []);

  const makeProfile = (
    uid: string,
    workspaceRole: WorkspaceUserProfile['workspaceRole'],
    workspaceOwnerUid: string,
    parentUid: string | null = null,
    allowedViews: WorkspaceUserProfile['allowedViews'] = null,
  ): WorkspaceUserProfile => ({
    uid,
    email: `${uid}@kaai.test`,
    displayName: uid,
    workspaceRole,
    workspaceOwnerUid,
    parentUid,
    assignedTatami: null,
    allowedViews,
    active: true,
    note: '',
  });

  const org = makeProfile('org-1', 'organizer', 'org-1');
  const mgr = makeProfile('mgr-1', 'manager', 'org-1', 'org-1');
  const tm1 = makeProfile('tm-1', 'tatami_manager', 'org-1', 'mgr-1');
  const tm2 = makeProfile('tm-2', 'tatami_manager', 'org-1', 'mgr-1');
  const scorer1 = makeProfile('sc-1', 'scorer', 'org-1', 'tm-1');
  const scorer2 = makeProfile('sc-2', 'scorer', 'org-1', 'tm-2');
  const podium = makeProfile('pod-1', 'grand_podium', 'org-1', 'mgr-1');
  const checkIn = makeProfile('chk-1', 'check_in', 'org-1', 'mgr-1');
  const otherOrgScorer = makeProfile('sc-x', 'scorer', 'org-2', 'tm-x');

  // Organizer manages all sub-roles in their workspace, not other orgs
  assert.equal(canManageTargetAccount(org, mgr), true);
  assert.equal(canManageTargetAccount(org, scorer1), true);
  assert.equal(canManageTargetAccount(org, otherOrgScorer), false);

  // Manager cannot modify organizer or peer managers
  assert.equal(canManageTargetAccount(mgr, org), false);
  assert.equal(canManageTargetAccount(mgr, tm1), true);
  assert.equal(canManageTargetAccount(mgr, podium), true);
  assert.equal(canManageTargetAccount(mgr, checkIn), true);

  // Tatami manager can ONLY manage their own scorers
  assert.equal(canManageTargetAccount(tm1, scorer1), true);
  assert.equal(canManageTargetAccount(tm1, scorer2), false);
  assert.equal(canManageTargetAccount(tm1, tm2), false);

  // Default views and custom override
  assert.equal(canAccessView(scorer1, 'scoreboard'), true);
  assert.equal(canAccessView(scorer1, 'settings'), false);
  assert.equal(canAccessView(podium, 'grand-championship'), true);
  assert.equal(canAccessView(podium, 'athletes'), false);
  assert.equal(canAccessView(checkIn, 'athletes'), true);
  assert.equal(canAccessView(checkIn, 'scoreboard'), false);

  const customScorer = makeProfile('sc-custom', 'scorer', 'org-1', 'tm-1', ['scoreboard']);
  assert.equal(canAccessView(customScorer, 'scoreboard'), true);
  assert.equal(canAccessView(customScorer, 'tatami'), false);
});

console.log('All unit tests passed.');
process.exit(0);
