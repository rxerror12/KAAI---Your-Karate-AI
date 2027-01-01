import type { BoutSide } from '../types';
import { isTtsEchoWindowActive } from './audio';

export type VoiceControlLocale = 'en-IN' | 'en-US' | 'ja-JP';

export type KarateVoiceCommand =
  | {
      type: 'start_clock';
      label: string;
      matchedText: string;
    }
  | {
      type: 'pause_clock';
      label: string;
      matchedText: string;
    }
  | {
      type: 'reset_clock';
      label: string;
      matchedText: string;
    }
  | {
      type: 'score';
      side: BoutSide;
      delta: 1 | 2 | 3 | -1;
      label: string;
      matchedText: string;
    }
  | {
      type: 'penalty';
      side: BoutSide;
      delta: 1 | -1;
      label: string;
      matchedText: string;
    }
  | {
      type: 'senshu';
      side: BoutSide;
      label: string;
      matchedText: string;
    }
  | {
      type: 'undo_last';
      label: string;
      matchedText: string;
    };

export type VoiceEngineStatus =
  | 'idle'
  | 'starting'
  | 'listening'
  | 'unsupported'
  | 'permission-denied'
  | 'error';

export interface VoiceCommandExecutionMeta {
  matchedText: string;
  source: 'interim' | 'final' | 'local';
  latencyMs: number;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: ((this: SpeechRecognitionLike, ev: Event) => void) | null;
  onspeechstart: ((this: SpeechRecognitionLike, ev: Event) => void) | null;
  onsoundstart: ((this: SpeechRecognitionLike, ev: Event) => void) | null;
  onresult: ((this: SpeechRecognitionLike, ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((this: SpeechRecognitionLike, ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((this: SpeechRecognitionLike, ev: Event) => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isVoiceRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

const AKA_TOKENS = new Set([
  'aka',
  'akka',
  'aca',
  'aaka',
  'akaa',
  'ahka',
  'ak',
  'aqua',
  'arca',
  'agar',
  'akar',
  'arka',
  'akaai',
]);

const AO_TOKENS = new Set([
  'ao',
  'aao',
  'au',
  'aoh',
  'aho',
  'aow',
  'owl',
  'aw',
  'aou',
]);

const IPPON_TOKENS = new Set([
  'ippon',
  'upon',
  'epon',
  'eepon',
  'apon',
  'ipon',
  'ipone',
  'ippone',
  'iphone',
  'ipawn',
  'epawn',
  'apawn',
  'hippo',
  'ippong',
  'ipon',
  'ippo',
]);

const WAZA_TOKENS = new Set([
  'waza',
  'wazari',
  'wazaari',
  'vasari',
  'wasari',
  'vaza',
  'waja',
  'wazahari',
  'wazzari',
  'vassari',
  'wazary',
  'wazar',
  'watery',
  'wasare',
  'wazaree',
  'vazari',
  'bazar',
  'bazaari',
  'wajari',
  'asari',
]);

const YUKO_TOKENS = new Set([
  'yuko',
  'yugo',
  'uco',
  'yoko',
  'yukon',
  'yookoh',
  'yokooh',
  'yougo',
  'ugo',
  'hugo',
  'yuco',
  'yokoh',
  'yooko',
  'euko',
  'ukoh',
  'yuku',
]);

const PENALTY_TOKENS = new Set([
  'chui',
  'shui',
  'chewy',
  'chooey',
  'chooi',
  'chuy',
  'tui',
  'shooey',
  'jewy',
  'chooe',
  'chuee',
  'hansoku',
  'hansokuchui',
  'hansok',
  'keikoku',
  'mubobi',
  'jogai',
]);

const SENSHU_TOKENS = new Set([
  'senshu',
  'sensu',
  'sensho',
  'senshoo',
  'senshuu',
  'senshue',
  'sensyou',
  'senshou',
  'sencu',
  'senzu',
]);

const TORIMASEN_TOKENS = new Set([
  'torimasen',
  'torimase',
  'torimsen',
  'torimesen',
  'torimasin',
  'torimas',
  'torymason',
  'torimason',
  'storymason',
  'modosu',
  'torikeshi',
]);

const HAJIME_TOKENS = new Set([
  'hajime',
  'hajimay',
  'hajim',
  'hachime',
  'hashime',
  'hajima',
  'hajimi',
  'hajimei',
  'ajime',
  'rajime',
  'tajime',
  'haji',
  'shobuhajime',
  'shobu',
  'showboo',
  'shobo',
  'sobu',
  'tsuzuketehajime',
  'tsuzukete',
  'suzukete',
  'suzuki',
  'tsuzuki',
  'suskete',
  'tsuzukeh',
]);

const YAME_TOKENS = new Set([
  'yame',
  'yamay',
  'yami',
  'yahmay',
  'yammy',
  'yummy',
  'yamai',
  'yamee',
  'yameh',
  'yam',
  'soremade',
  'sorrymade',
  'sorrymate',
]);

// Bounded fuzzy targets (strictly WKF Japanese words >= 4 chars so English chatter never false-fires)
const FUZZY_TARGETS: ReadonlyArray<{ canonical: string; maxDist: number }> = [
  { canonical: 'ippon', maxDist: 1 },
  { canonical: 'wazaari', maxDist: 2 },
  { canonical: 'yuko', maxDist: 1 },
  { canonical: 'chui', maxDist: 1 },
  { canonical: 'hansoku', maxDist: 2 },
  { canonical: 'hansokuchui', maxDist: 2 },
  { canonical: 'keikoku', maxDist: 2 },
  { canonical: 'mubobi', maxDist: 1 },
  { canonical: 'jogai', maxDist: 1 },
  { canonical: 'senshu', maxDist: 1 },
  { canonical: 'torimasen', maxDist: 2 },
  { canonical: 'hajime', maxDist: 2 },
  { canonical: 'tsuzukete', maxDist: 2 },
  { canonical: 'shobuhajime', maxDist: 2 },
  { canonical: 'yame', maxDist: 1 },
  { canonical: 'soremade', maxDist: 2 },
];

function boundedLevenshtein(a: string, b: string, limit: number): number {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > limit) return limit + 1;
  if (a === b) return 0;

  let prev = new Array<number>(lenB + 1);
  let curr = new Array<number>(lenB + 1);
  for (let j = 0; j <= lenB; j += 1) prev[j] = j;

  for (let i = 1; i <= lenA; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lenB; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > limit) return limit + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lenB];
}

function canonicalizeFuzzyToken(token: string): string {
  if (token.length < 4) return token;
  if (
    IPPON_TOKENS.has(token) ||
    WAZA_TOKENS.has(token) ||
    YUKO_TOKENS.has(token) ||
    PENALTY_TOKENS.has(token) ||
    SENSHU_TOKENS.has(token) ||
    TORIMASEN_TOKENS.has(token) ||
    HAJIME_TOKENS.has(token) ||
    YAME_TOKENS.has(token)
  ) {
    return token;
  }

  let bestCanon = token;
  let bestDist = 99;
  for (const target of FUZZY_TARGETS) {
    const d = boundedLevenshtein(token, target.canonical, target.maxDist);
    if (d <= target.maxDist && d < bestDist) {
      bestDist = d;
      bestCanon = target.canonical;
    }
  }
  return bestCanon;
}

/**
 * Normalizes Japanese (Kanji/Hiragana/Katakana/digits) and romaji WKF commands into clean tokens.
 * Strictly WKF Japanese commands only — English chatter will never trigger actions.
 */
export function tokenizeKarateSpeech(raw: string): string[] {
  let normalized = raw.toLowerCase();

  // Collapse spaces between Japanese morphemes (Vosk/Kaldi emits e.g. "赤 一 本", "続け て 始め", "取り ませ ん")
  normalized = normalized.replace(
    /([\u3040-\u30ff\u3400-\u9fff0-9１])\s+(?=[\u3040-\u30ff\u3400-\u9fff])/g,
    '$1',
  );
  // Repeat once in case of 3-token runs with single-char middle token like "い っ ぽん"
  normalized = normalized.replace(
    /([\u3040-\u30ff\u3400-\u9fff0-9１])\s+(?=[\u3040-\u30ff\u3400-\u9fff])/g,
    '$1',
  );

  // Japanese (ja-JP) Kanji, Hiragana, Katakana & common ASR homophones (e.g. 1本, 日本, 選手, 中位)
  // IMPORTANT: Match technique/call tokens BEFORE color prefixes so あおいっぽん/あかいっぽん never lose い!
  const jaMap: Array<[RegExp, string]> = [
    [/勝負始め|勝負はじめ|しょうぶはじめ|ショウブハジメ|ショーブハジメ|しょうぶ|ショウブ/g, ' shobuhajime '],
    [
      /続けて始め|続けてはじめ|つづけてはじめ|ツヅケテハジメ|続け|つづけて|つずけて|鈴けて|ツヅケテ|つづけ|ツヅケ/g,
      ' tsuzuketehajime ',
    ],
    [/始め|初め|はじめ|はぢめ|ハジメ|はじま|端目/g, ' hajime '],
    [/それまで|ソレマデ|それ迄|其れまで/g, ' soremade '],
    [/止め|辞め|やめ|やめて|ヤメ|山目|止めて/g, ' yame '],
    [/一本|1本|１本|一ぽん|1ぽん|いっぽん|いぽん|イッポン|イッポ|日本|一方/g, ' ippon '],
    [/技あり|技有り|技アリ|技割|わざあり|わざわり|わざり|ワザアリ|ワザリ|マザアリ|あざあり/g, ' wazaari '],
    [/有効|友好|行こう|優子|ゆうこう|ゆうこ|ゆこう|ゆーこ|ユウコウ|ユーコー|ユーコ|ユコ/g, ' yuko '],
    [/反則注意|はんそくちゅうい|ハンソクチュウイ/g, ' hansokuchui '],
    [/反則|はんそく|ハンソク/g, ' hansoku '],
    [/無防備|むぼうび|ムボウビ/g, ' mubobi '],
    [/場外|じょうがい|ジョウガイ/g, ' jogai '],
    [/注意|中位|宙位|ちゅうい|ちゅい|チュウイ|チューイ|チュイ|忠告|警告|けいこく/g, ' chui '],
    [/先取|先種|選手|戦種|せんしゅ|せんしゅう|センシュ/g, ' senshu '],
    [
      /取りません|とりません|トリマセン|鶏ません|通れません|取りませ|取り消し|取消|とりけし|トリケシ|取り戻|やり直し|戻す|もどす|モドス|アンドゥ/g,
      ' torimasen ',
    ],
    [/赤の|赤い|赤|あかい|あか|アカ|垢|アーカ|アッカ/g, ' aka '],
    [/青の|青い|青|あおい|あお|アオ|会おう|会お|アオー/g, ' ao '],
  ];
  for (const [pattern, replacement] of jaMap) {
    normalized = normalized.replace(pattern, replacement);
  }

  // Collapse multi-word romaji WKF ASR variants before splitting
  normalized = normalized
    .replace(/sh[ou]b[ou][\s-]+hajim[aeiy]?/g, ' shobuhajime ')
    .replace(/show[\s-]+me[\s-]+hajim[aeiy]?/g, ' shobuhajime ')
    .replace(/t?su[\s-]*zu[\s-]*k[ae][\s-]*t[aeiy]?[\s-]+hajim[aeiy]?/g, ' tsuzuketehajime ')
    .replace(/suzuki[\s-]+hajim[aeiy]?/g, ' tsuzuketehajime ')
    .replace(/t?su[\s-]*zu[\s-]*k[ae][\s-]*t[aeiy]?/g, ' tsuzukete ')
    .replace(/sore[\s-]+mad[aeiy]?/g, ' soremade ')
    .replace(/sorry[\s-]+mad[aeiy]?/g, ' soremade ')
    .replace(/sorry[\s-]+mate/g, ' soremade ')
    .replace(/waza[\s-]+ari|was[\s-]+a[\s-]+r[ey]|whats[\s-]+ari|wasa[\s-]+ari/g, ' wazaari ')
    .replace(/ha[\s-]+ji[\s-]+m[aeiy]?|high[\s-]+jimmy|had[\s-]+jimmy|ha[\s-]+jimmy/g, ' hajime ')
    .replace(/ya[\s-]+m[aeiy]?|yeah[\s-]+may|ya[\s-]+may/g, ' yame ')
    .replace(/sen[\s-]+sh[ou]+|sen[\s-]+shoe|sen[\s-]+shoo|send[\s-]+you|send[\s-]+shoe/g, ' senshu ')
    .replace(/you[\s-]+go|u[\s-]+go|you[\s-]+ko|you're[\s-]+go/g, ' yuko ')
    .replace(/i[\s-]+phone|i[\s-]+pawn|a[\s-]+pawn|e[\s-]+pawn|i[\s-]+pun/g, ' ippon ')
    .replace(/two[\s-]+e|chew[\s-]+e/g, ' chui ')
    .replace(/hand[\s-]+soku|hansoku[\s-]+chui/g, ' hansokuchui ')
    .replace(/tori[\s-]+mas[aei]n?|tory[\s-]+mason|story[\s-]+mason|tori[\s-]+machine/g, ' torimasen ')
    .replace(/\ba[\s-]+ka\b|\ba[\s-]+car\b|\ba[\s-]+cup\b/g, ' aka ')
    .replace(/\ba[\s-]+o\b|\ba[\s-]+oh\b/g, ' ao ')
    .replace(/[^a-z0-9\s]/g, ' ');

  return normalized
    .split(/\s+/)
    .map((t) => canonicalizeFuzzyToken(t.trim()))
    .filter((t) => t.length > 0 && t !== 'ari' && t !== 'no' && t !== 'made');
}

function resolveSide(token: string | undefined): BoutSide | null {
  if (!token) return null;
  if (AKA_TOKENS.has(token)) return 'aka';
  if (AO_TOKENS.has(token)) return 'ao';
  return null;
}

function resolveScoreDelta(token: string | undefined): 1 | 2 | 3 | null {
  if (!token) return null;
  if (IPPON_TOKENS.has(token)) return 3;
  if (WAZA_TOKENS.has(token)) return 2;
  if (YUKO_TOKENS.has(token)) return 1;
  return null;
}

function scoreLabel(side: BoutSide, delta: 1 | 2 | 3 | -1): string {
  const sideText = side === 'aka' ? 'AKA' : 'AO';
  if (delta === 3) return `${sideText} +3 Ippon`;
  if (delta === 2) return `${sideText} +2 Waza-ari`;
  if (delta === 1) return `${sideText} +1 Yuko`;
  return `${sideText} Torimasen (-1)`;
}

function penaltyLabel(side: BoutSide, token: string, delta: 1 | -1): string {
  const sideText = side === 'aka' ? 'AKA' : 'AO';
  if (delta === -1) return `${sideText} Torimasen (Pen)`;
  if (token === 'mubobi') return `${sideText} Mubobi`;
  if (token === 'jogai') return `${sideText} Jogai`;
  if (token === 'hansoku' || token === 'hansokuchui') return `${sideText} Hansoku Chui`;
  return `${sideText} Chui`;
}

export interface ParsedCommandMatch {
  command: KarateVoiceCommand;
  consumedTokens: number;
}

/**
 * Scans normalized tokens from left to right and returns the first unambiguous WKF Japanese
 * command along with the exact token count consumed so continuous streaming never double-fires.
 * Optional pendingSide allows split utterances like "Aka" ... brief pause ... "Ippon".
 */
export function matchKarateCommandFromTokens(
  tokens: string[],
  pendingSide?: BoutSide | null,
): ParsedCommandMatch | null {
  for (let i = 0; i < tokens.length; i += 1) {
    const t0 = tokens[i];
    const t1 = tokens[i + 1];
    const t2 = tokens[i + 2];

    const side0 = resolveSide(t0);
    const side1 = resolveSide(t1);

    // 1. Torimasen (undo/cancel) paired with side + optional penalty
    if (side0 && TORIMASEN_TOKENS.has(t1 ?? '') && PENALTY_TOKENS.has(t2 ?? '')) {
      return {
        command: {
          type: 'penalty',
          side: side0,
          delta: -1,
          label: penaltyLabel(side0, t2 ?? 'chui', -1),
          matchedText: `${t0} ${t1} ${t2}`,
        },
        consumedTokens: i + 3,
      };
    }

    if (TORIMASEN_TOKENS.has(t0) && side1 && PENALTY_TOKENS.has(t2 ?? '')) {
      return {
        command: {
          type: 'penalty',
          side: side1,
          delta: -1,
          label: penaltyLabel(side1, t2 ?? 'chui', -1),
          matchedText: `${t0} ${t1} ${t2}`,
        },
        consumedTokens: i + 3,
      };
    }

    if (side0 && TORIMASEN_TOKENS.has(t1 ?? '')) {
      return {
        command: {
          type: 'score',
          side: side0,
          delta: -1,
          label: scoreLabel(side0, -1),
          matchedText: `${t0} ${t1}`,
        },
        consumedTokens: i + 2,
      };
    }

    if (TORIMASEN_TOKENS.has(t0) && side1) {
      return {
        command: {
          type: 'score',
          side: side1,
          delta: -1,
          label: scoreLabel(side1, -1),
          matchedText: `${t0} ${t1}`,
        },
        consumedTokens: i + 2,
      };
    }

    // 2. Side + WKF call ("aka ippon", "ao waza-ari", "aka yuko", "aka chui", "ao mubobi", "aka senshu")
    if (side0) {
      const delta1 = resolveScoreDelta(t1);
      if (delta1) {
        return {
          command: {
            type: 'score',
            side: side0,
            delta: delta1,
            label: scoreLabel(side0, delta1),
            matchedText: `${t0} ${t1}`,
          },
          consumedTokens: i + 2,
        };
      }
      if (PENALTY_TOKENS.has(t1 ?? '')) {
        return {
          command: {
            type: 'penalty',
            side: side0,
            delta: 1,
            label: penaltyLabel(side0, t1 ?? 'chui', 1),
            matchedText: `${t0} ${t1}`,
          },
          consumedTokens: i + 2,
        };
      }
      if (SENSHU_TOKENS.has(t1 ?? '')) {
        return {
          command: {
            type: 'senshu',
            side: side0,
            label: `${side0.toUpperCase()} Senshu`,
            matchedText: `${t0} ${t1}`,
          },
          consumedTokens: i + 2,
        };
      }
    }

    // 3. Reverse order: WKF call + Side ("ippon aka", "waza-ari ao", "chui aka", "senshu ao")
    if (side1) {
      const delta0 = resolveScoreDelta(t0);
      if (delta0) {
        return {
          command: {
            type: 'score',
            side: side1,
            delta: delta0,
            label: scoreLabel(side1, delta0),
            matchedText: `${t0} ${t1}`,
          },
          consumedTokens: i + 2,
        };
      }
      if (PENALTY_TOKENS.has(t0)) {
        return {
          command: {
            type: 'penalty',
            side: side1,
            delta: 1,
            label: penaltyLabel(side1, t0, 1),
            matchedText: `${t0} ${t1}`,
          },
          consumedTokens: i + 2,
        };
      }
      if (SENSHU_TOKENS.has(t0)) {
        return {
          command: {
            type: 'senshu',
            side: side1,
            label: `${side1.toUpperCase()} Senshu`,
            matchedText: `${t0} ${t1}`,
          },
          consumedTokens: i + 2,
        };
      }
    }

    // 4. Split-utterance support using pendingSide ("Aka" ... pause ... "Ippon")
    if (pendingSide && !side0 && !side1) {
      const delta0 = resolveScoreDelta(t0);
      if (delta0) {
        return {
          command: {
            type: 'score',
            side: pendingSide,
            delta: delta0,
            label: scoreLabel(pendingSide, delta0),
            matchedText: `${pendingSide} ${t0}`,
          },
          consumedTokens: i + 1,
        };
      }
      if (PENALTY_TOKENS.has(t0)) {
        return {
          command: {
            type: 'penalty',
            side: pendingSide,
            delta: 1,
            label: penaltyLabel(pendingSide, t0, 1),
            matchedText: `${pendingSide} ${t0}`,
          },
          consumedTokens: i + 1,
        };
      }
      if (SENSHU_TOKENS.has(t0)) {
        return {
          command: {
            type: 'senshu',
            side: pendingSide,
            label: `${pendingSide.toUpperCase()} Senshu`,
            matchedText: `${pendingSide} ${t0}`,
          },
          consumedTokens: i + 1,
        };
      }
    }

    // 5. Global WKF Japanese Clock & Undo Commands
    if (HAJIME_TOKENS.has(t0)) {
      const consumeNext = t1 === 'hajime' ? 1 : 0;
      const isResume =
        t0 === 'tsuzuketehajime' ||
        t0 === 'tsuzukete' ||
        t0 === 'suzukete' ||
        t0 === 'suzuki' ||
        t0 === 'tsuzuki' ||
        t0 === 'suskete' ||
        t0 === 'tsuzukeh';
      const isShobu =
        t0 === 'shobuhajime' ||
        t0 === 'shobu' ||
        t0 === 'showboo' ||
        t0 === 'shobo' ||
        t0 === 'sobu';
      return {
        command: {
          type: 'start_clock',
          label: isResume ? 'Tsuzukete Hajime' : isShobu ? 'Shobu Hajime' : 'Hajime',
          matchedText: tokens.slice(i, i + 1 + consumeNext).join(' '),
        },
        consumedTokens: i + 1 + consumeNext,
      };
    }

    if (YAME_TOKENS.has(t0)) {
      const isSoreMade = t0 === 'soremade' || t0 === 'sorrymade' || t0 === 'sorrymate';
      return {
        command: {
          type: 'pause_clock',
          label: isSoreMade ? 'Sore Made' : 'Yame',
          matchedText: t0,
        },
        consumedTokens: i + 1,
      };
    }

    if (TORIMASEN_TOKENS.has(t0)) {
      return {
        command: {
          type: 'undo_last',
          label: 'Torimasen (Undo)',
          matchedText: t0,
        },
        consumedTokens: i + 1,
      };
    }
  }

  return null;
}

export interface VoiceListenerOptions {
  locale: VoiceControlLocale;
  echoGuardEnabled?: boolean;
  onStatusChange: (status: VoiceEngineStatus, detail?: string) => void;
  onInterimText: (text: string, matched?: boolean) => void;
  onCommand: (command: KarateVoiceCommand, meta: VoiceCommandExecutionMeta) => void;
}

export interface VoiceListenerHandle {
  stop: () => void;
  setLocale: (nextLocale: VoiceControlLocale) => void;
  restart: () => void;
}

/**
 * Starts a continuous, ultra-low-latency Web Speech recognizer that executes commands directly
 * from streaming interim frames (~30–120ms latency) without waiting for silence, scans all
 * result slots, remembers split side calls ("Aka" -> "Ippon"), and auto-recovers via watchdog.
 */
export function startLowLatencyVoiceControl(
  options: VoiceListenerOptions,
): VoiceListenerHandle {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    options.onStatusChange(
      'unsupported',
      'Browser Speech Recognition requires Chrome, Edge, or Safari. Switch to Local Mic mode to use any external mic.',
    );
    return {
      stop: () => {},
      setLocale: () => {},
      restart: () => {},
    };
  }

  let active = true;
  let currentLocale: VoiceControlLocale = options.locale;
  let recognition: SpeechRecognitionLike | null = null;
  let restartTimer: number | null = null;
  let watchdogTimer: number | null = null;
  let lastAliveAt = Date.now();
  let consecutiveNetworkErrors = 0;

  // Per-result cursor so interim -> final never double-fires or drops a second phrase
  const consumedByResult = new Map<number, number>();
  let speechStartPerf = 0;
  let lastDispatchKey = '';
  let lastDispatchAt = 0;

  // Brief split-utterance memory: "Aka" ... pause ... "Ippon"
  let pendingSide: BoutSide | null = null;
  let pendingSideAt = 0;

  const clearSessionState = () => {
    consumedByResult.clear();
    speechStartPerf = 0;
  };

  const scheduleRestart = (delayMs: number) => {
    if (!active) return;
    if (restartTimer !== null) {
      window.clearTimeout(restartTimer);
    }
    restartTimer = window.setTimeout(() => {
      restartTimer = null;
      if (active) startSession();
    }, delayMs);
  };

  const stopCurrentRecognizer = () => {
    if (!recognition) return;
    const old = recognition;
    recognition = null;
    try {
      old.onstart = null;
      old.onspeechstart = null;
      old.onsoundstart = null;
      old.onresult = null;
      old.onerror = null;
      old.onend = null;
      old.abort();
    } catch {
      // ignore abort errors
    }
  };

  const startSession = () => {
    if (!active) return;
    stopCurrentRecognizer();
    clearSessionState();
    lastAliveAt = Date.now();

    try {
      const rec = new Ctor();
      recognition = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 5;
      rec.lang = currentLocale;

      rec.onstart = () => {
        if (!active || recognition !== rec) return;
        lastAliveAt = Date.now();
        consecutiveNetworkErrors = 0;
        options.onStatusChange('listening');
      };

      rec.onspeechstart = () => {
        lastAliveAt = Date.now();
        speechStartPerf = performance.now();
      };

      rec.onsoundstart = () => {
        lastAliveAt = Date.now();
        if (speechStartPerf === 0) {
          speechStartPerf = performance.now();
        }
      };

      rec.onresult = (event) => {
        if (!active || recognition !== rec) return;
        lastAliveAt = Date.now();
        const nowPerf = performance.now();
        if (speechStartPerf === 0) {
          speechStartPerf = nowPerf;
        }

        // Bounded echo guard: never permanently muted by Chrome's stuck speechSynthesis.speaking flag
        if (options.echoGuardEnabled !== false && isTtsEchoWindowActive()) {
          return;
        }

        // Scan every result from resultIndex to the end so zero rapid phrases are skipped
        const startIdx = Math.max(0, event.resultIndex);
        for (let idx = startIdx; idx < event.results.length; idx += 1) {
          const result = event.results[idx];
          if (!result || result.length === 0) continue;

          const primaryTranscript = (result[0]?.transcript ?? '').trim();
          const prevConsumed = consumedByResult.get(idx) ?? 0;

          // Expire split-utterance side memory after 2.2s
          const activePendingSide =
            pendingSide && Date.now() - pendingSideAt <= 2200 ? pendingSide : null;
          if (!activePendingSide) pendingSide = null;

          let matchedAny = false;
          for (let alt = 0; alt < Math.min(5, result.length); alt += 1) {
            const altTranscript = result[alt]?.transcript ?? '';
            const tokens = tokenizeKarateSpeech(altTranscript);
            // If Chrome revised/shortened an interim phrase, reset cursor so the real command is never skipped
            const consumed = tokens.length < prevConsumed ? 0 : prevConsumed;
            if (tokens.length <= consumed) continue;

            // Evaluate unconsumed tail so compound phrases ("Yame, Aka Ippon") fire back-to-back
            let localOffset = consumed;
            while (localOffset < tokens.length) {
              const tail = tokens.slice(localOffset);
              const match = matchKarateCommandFromTokens(
                tail,
                localOffset === consumed ? activePendingSide : null,
              );
              if (!match) {
                // Remember lone side call ("aka" or "ao") for 2.6s in case Chrome splits the next word
                const tailSide = resolveSide(tail[tail.length - 1]);
                if (tailSide) {
                  pendingSide = tailSide;
                  pendingSideAt = Date.now();
                }
                break;
              }

              matchedAny = true;
              pendingSide = null;
              localOffset += match.consumedTokens;

              // Tight cross-alternative / duplicate-frame guard (240ms)
              const nowWall = Date.now();
              const dedupeKey = `${match.command.type}:${'side' in match.command ? match.command.side : ''}:${'delta' in match.command ? match.command.delta : ''}`;
              if (dedupeKey === lastDispatchKey && nowWall - lastDispatchAt < 240) {
                continue;
              }
              lastDispatchKey = dedupeKey;
              lastDispatchAt = nowWall;

              const latencyMs = Math.max(10, Math.round(performance.now() - speechStartPerf));
              speechStartPerf = performance.now();

              options.onCommand(match.command, {
                matchedText: match.command.matchedText,
                source: result.isFinal ? 'final' : 'interim',
                latencyMs,
              });
            }

            if (matchedAny) {
              consumedByResult.set(idx, localOffset);
              break;
            }
          }

          if (primaryTranscript) {
            options.onInterimText(primaryTranscript, matchedAny);
          }

          if (result.isFinal) {
            consumedByResult.delete(idx);
            speechStartPerf = 0;
          }
        }
      };

      rec.onerror = (ev) => {
        if (!active || recognition !== rec) return;
        const code = ev.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          active = false;
          stopCurrentRecognizer();
          options.onStatusChange(
            'permission-denied',
            'Microphone permission denied. Allow mic access in your browser to use Voice Control.',
          );
          return;
        }
        if (code === 'audio-capture') {
          active = false;
          stopCurrentRecognizer();
          options.onStatusChange('error', 'No microphone detected on this device.');
          return;
        }
        if (code === 'network') {
          consecutiveNetworkErrors += 1;
          options.onStatusChange(
            'error',
            consecutiveNetworkErrors >= 2
              ? 'Speech service offline/unreachable. Switch to Local Mic mode for offline recognition.'
              : 'Reconnecting speech engine...',
          );
          scheduleRestart(Math.min(2500, 400 * consecutiveNetworkErrors));
          return;
        }
        if (code === 'no-speech' || code === 'aborted') {
          return;
        }
        options.onStatusChange('error', `Mic notice: ${code}`);
      };

      rec.onend = () => {
        if (!active || recognition !== rec) return;
        // Immediate 10ms micro-restart keeps the recognizer permanently hot
        scheduleRestart(10);
      };

      options.onStatusChange('starting');
      rec.start();
    } catch (err) {
      if (!active) return;
      options.onStatusChange(
        'error',
        err instanceof Error ? err.message : 'Unable to start voice control.',
      );
      scheduleRestart(350);
    }
  };

  startSession();

  // Watchdog heals silent Chrome SpeechRecognition stalls automatically
  watchdogTimer = window.setInterval(() => {
    if (!active) return;
    if (Date.now() - lastAliveAt > 25_000 && restartTimer === null) {
      scheduleRestart(10);
    }
  }, 5_000);

  return {
    stop: () => {
      active = false;
      if (restartTimer !== null) {
        window.clearTimeout(restartTimer);
        restartTimer = null;
      }
      if (watchdogTimer !== null) {
        window.clearInterval(watchdogTimer);
        watchdogTimer = null;
      }
      stopCurrentRecognizer();
      options.onStatusChange('idle');
    },
    setLocale: (nextLocale) => {
      if (nextLocale === currentLocale) return;
      currentLocale = nextLocale;
      if (!active) return;
      scheduleRestart(10);
    },
    restart: () => {
      if (!active) return;
      scheduleRestart(10);
    },
  };
}
