import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildMysqlApiUrl,
  LOCKED_MYSQL_ACTIONS,
  MYSQL_API_BASE_URL,
  parseMysqlBool,
  parseMysqlNumber,
  parseMysqlObject,
  parseMysqlTimestamp,
} from '../src/lib/mysqlApi';
import { hydrateBracketFromFirestore } from '../src/lib/firestoreSync';
import {
  computeTwoSecondConsensus,
  isJudgeInputActive,
  JUDGE_INPUT_EXPIRY_MS,
  normalizeActiveMatSessionDoc,
} from '../src/utils/judgeSync';

const ROOT = path.resolve(import.meta.dirname, '..');

function runTest(name: string, fn: () => void) {
  fn();
  console.log(`  PASS: ${name}`);
}

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

console.log('Running MySQL PHP bridge & custom KAAI lock tests...');

runTest('LOCKED: MySQL PHP endpoint URL and URLSearchParams ModSecurity rules', () => {
  assert.equal(MYSQL_API_BASE_URL, 'https://vishresh.in/kaai-api/api.php');
  assert.equal(
    buildMysqlApiUrl('save_tournament', { uid: 'u1', tournamentId: 't1' }),
    'https://vishresh.in/kaai-api/api.php?action=save_tournament&uid=u1&tournamentId=t1',
  );

  const mysqlApiSrc = fs.readFileSync(path.join(ROOT, 'src/lib/mysqlApi.ts'), 'utf8');
  assert.ok(mysqlApiSrc.includes("'https://vishresh.in' + '/kaai-api/api.php'"));
  assert.ok(mysqlApiSrc.includes('new URLSearchParams()'));
  assert.ok(mysqlApiSrc.includes("formBody.append('payload', JSON.stringify(body))"));
  assert.ok(mysqlApiSrc.includes("cache: 'no-store'"));
  assert.equal(
    /['"]Content-Type['"]\s*:\s*['"]application\/json['"]/i.test(mysqlApiSrc),
    false,
    'mysqlApi.ts must NEVER send Content-Type: application/json (ModSecurity 403 risk)',
  );
});

runTest('LOCKED: Zero firebase/firestore or firebase/database imports anywhere in src/', () => {
  const files = collectSourceFiles(path.join(ROOT, 'src'));
  assert.ok(files.length > 0);
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      /from\s+['"]firebase\/(firestore|database)/.test(content),
      false,
      `Forbidden Firestore/RTDB import found in ${path.relative(ROOT, file)}`,
    );
  }
});

runTest('LOCKED: All 13 PHP api.php actions remain wired across sync & operator modules', () => {
  const combinedSyncSrc = [
    fs.readFileSync(path.join(ROOT, 'src/lib/firestoreSync.ts'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'src/lib/operatorApi.ts'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'src/utils/judgeSync.ts'), 'utf8'),
  ].join('\n');

  assert.equal(LOCKED_MYSQL_ACTIONS.length, 13);
  for (const action of LOCKED_MYSQL_ACTIONS) {
    assert.ok(
      combinedSyncSrc.includes(`'${action}'`),
      `Missing MySQL PHP action '${action}' across sync modules`,
    );
  }
});

runTest('LOCKED: Fast cross-device MySQL polling & zero Local Server Hub', () => {
  const judgeSyncSrc = fs.readFileSync(path.join(ROOT, 'src/utils/judgeSync.ts'), 'utf8');
  assert.ok(judgeSyncSrc.includes('pollScores(), 150'));
  assert.ok(judgeSyncSrc.includes('pollRemote(), 250'));
  assert.equal(JUDGE_INPUT_EXPIRY_MS, 4500);

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.equal(/ServerHub/i.test(appSrc), false, 'ServerHub must stay removed from App.tsx');
  assert.equal(
    fs.existsSync(path.join(ROOT, 'src/components/ServerHubModal.tsx')),
    false,
    'ServerHubModal.tsx must remain deleted',
  );
});

runTest('LOCKED: Cloudflare Pages root "/" deploy config & VitePWA manifest', () => {
  const viteCfg = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
  assert.ok(/base:\s*'\/'/.test(viteCfg));
  assert.ok(/id:\s*'\/'/.test(viteCfg));
  assert.ok(/start_url:\s*'\/'/.test(viteCfg));
  assert.ok(/scope:\s*'\/'/.test(viteCfg));
});

runTest('LOCKED: Custom WKF consensus (no auto-add, Yame beep) & voice toggle intact', () => {
  const sbSrc = fs.readFileSync(path.join(ROOT, 'src/components/ScoreboardView.tsx'), 'utf8');
  assert.ok(sbSrc.includes('playWkfConsensusYameBeep()'));
  assert.ok(sbSrc.includes('Confirm (+{proposal.points})'));
  assert.ok(sbSrc.includes('appSettings.voiceCommandsEnabled'));

  const audioSrc = fs.readFileSync(path.join(ROOT, 'src/utils/audio.ts'), 'utf8');
  assert.ok(audioSrc.includes('isVoiceCommandsEnabled'));
});

runTest('SHIELD: MySQL/PHP quirks (string booleans, DECIMAL strings, PHP [] objects, DATETIME) cannot corrupt custom state', () => {
  // 1. JavaScript Boolean("0") trap prevented
  assert.equal(parseMysqlBool('0'), false);
  assert.equal(parseMysqlBool('false'), false);
  assert.equal(parseMysqlBool(0), false);
  assert.equal(parseMysqlBool('1'), true);
  assert.equal(parseMysqlBool(1), true);
  assert.equal(parseMysqlBool(undefined, true), true);

  // 2. PDO DECIMAL/INT strings
  assert.equal(parseMysqlNumber('8.4', null), 8.4);
  assert.equal(parseMysqlNumber('0', null), 0);
  assert.equal(parseMysqlNumber('', 99), 99);
  assert.equal(parseMysqlNumber(null, 99), 99);

  // 3. Epoch-ms numeric strings & SQL DATETIME strings
  assert.equal(parseMysqlTimestamp('1735390000123'), 1735390000123);
  assert.ok(parseMysqlTimestamp('2026-12-28 06:59:00') > 0);
  assert.equal(parseMysqlTimestamp('invalid', 0), 0);

  // 4. PHP json_encode([]) empty-array artifact rejected for object columns
  assert.equal(parseMysqlObject([]), null);
  assert.equal(parseMysqlObject('[]'), null);
  assert.deepEqual(parseMysqlObject('{"a":1}'), { a: 1 });

  // 5. Active mat session hydration under PHP PDO stringification
  const session = normalizeActiveMatSessionDoc(
    {
      discipline: 'kumite',
      mode: 'kumite',
      matNumber: 'Tatami 2',
      akaScore: '4' as unknown as number,
      aoScore: '2' as unknown as number,
      akaSenshu: '0' as unknown as boolean,
      aoSenshu: '1' as unknown as boolean,
      isRunning: '0' as unknown as boolean,
      remainingSeconds: '95' as unknown as number,
      updatedAt: '1735390000500' as unknown as number,
      kataJudgeScores: '["8.1", "8.3", null, "8.2", "8.4"]' as unknown as Array<number | null>,
    },
    '2',
  );
  assert.equal(session.matNumber, '2');
  assert.equal(session.akaScore, 4);
  assert.equal(session.aoScore, 2);
  assert.equal(session.akaSenshu, false);
  assert.equal(session.aoSenshu, true);
  assert.equal(session.isRunning, false);
  assert.equal(session.remainingSeconds, 95);
  assert.equal(session.updatedAt, 1735390000500);
  assert.deepEqual(session.kataJudgeScores, [8.1, 8.3, null, 8.2, 8.4]);

  // 6. Bracket hydration under PHP empty-array [] & stringified bout numbers
  const bracket = hydrateBracketFromFirestore('brk-1', {
    id: 'brk-1',
    discipline: 'kumite',
    divisionName: 'Senior -67kg',
    athleteCount: '2',
    boutCount: '1',
    champion: [],
    podiumOverrides: [],
    kataPoolScores: [],
    repechageEnabled: '0',
    bouts: JSON.stringify([
      {
        id: 'b1',
        section: 'main',
        round: '1',
        slotIndex: '0',
        number: '1',
        akaScore: '3',
        aoScore: '1',
        akaSenshu: '1',
        aoSenshu: '0',
        isBye: '0',
      },
    ]),
  });
  assert.equal(bracket.athleteCount, 2);
  assert.equal(bracket.champion, null);
  assert.equal(bracket.podiumOverrides, undefined);
  assert.equal(bracket.kataPoolScores, undefined);
  assert.equal(bracket.repechageEnabled, false);
  assert.equal(bracket.rounds[0][0].akaScore, 3);
  assert.equal(bracket.rounds[0][0].akaSenshu, true);
  assert.equal(bracket.rounds[0][0].aoSenshu, false);
  assert.equal(bracket.rounds[0][0].isBye, false);

  // 7. Mixed-point same-side WKF consensus preserved
  const now = 200_000;
  assert.equal(isJudgeInputActive(now - 4400, now), true);
  const consensus = computeTwoSecondConsensus(
    [
      { id: '1', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 1, side: 'aka', points: 1, createdAt: now - 500 },
      { id: '2', tatami: 'Tatami 1', boutId: 'b1', judgeSlot: 3, side: 'aka', points: 3, createdAt: now - 100 },
    ],
    JUDGE_INPUT_EXPIRY_MS,
    now,
  );
  assert.equal(consensus.length, 1);
  assert.equal(consensus[0].points, 3);
  assert.deepEqual(consensus[0].judgeSlots, [1, 3]);
});

console.log('All MySQL & custom KAAI lock tests passed.');
process.exit(0);
