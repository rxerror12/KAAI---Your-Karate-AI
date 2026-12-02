import type { BoutSide } from '../types';
import { getLastTtsSpeakAt } from './audio';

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
  source: 'interim' | 'final';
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
  'red',
  'akka',
  'aca',
  'aaka',
  'akaa',
  'ahka',
  'ack',
  'oka',
  'read',
  'reid',
]);

const AO_TOKENS = new Set([
  'ao',
  'blue',
  'aao',
  'au',
  'ow',
  'oh',
  'aoh',
  'bloo',
  'blew',
]);

const IPPON_TOKENS = new Set([
  'ippon',
  'upon',
  'epon',
  'eepon',
  'apon',
  'ipon',
  'ipone',
  'three',
  '3',
  'san',
]);

const WAZA_TOKENS = new Set([
  'waza',
  'wazari',
  'wazaari',
  'vasari',
  'wasari',
  'vaza',
  'waja',
  'two',
  '2',
  'ni',
]);

const YUKO_TOKENS = new Set([
  'yuko',
  'yugo',
  'uco',
  'yoko',
  'yukon',
  'one',
  '1',
  'ichi',
]);

const PENALTY_TOKENS = new Set([
  'chui',
  'shui',
  'chewy',
  'chooey',
  'penalty',
  'foul',
  'warning',
  'c1',
  'c2',
  'c3',
  'hc',
  'hansoku',
  'keikoku',
]);

const SENSHU_TOKENS = new Set(['senshu', 'sensu', 'sensho', 'first']);

const UNDO_MODIFIER_TOKENS = new Set([
  'undo',
  'cancel',
  'remove',
  'minus',
  'subtract',
  'negative',
  'take',
]);

const HAJIME_TOKENS = new Set([
  'hajime',
  'hajimay',
  'hajim',
  'hachime',
  'hajima',
  'tsuzukete',
  'suzukete',
  'begin',
]);

const YAME_TOKENS = new Set([
  'yame',
  'yamay',
  'yami',
  'yahmay',
  'halt',
  'pause',
]);

const GLOBAL_STOP_TOKENS = new Set(['stop']);
const GLOBAL_START_TOKENS = new Set(['start']);

/**
 * Normalizes multilingual/phonetic karate speech into clean lowercase space-separated tokens.
 */
export function tokenizeKarateSpeech(raw: string): string[] {
  let normalized = raw.toLowerCase();

  // Japanese (ja-JP) Kanji & Kana replacements with surrounding spaces
  const jaMap: Array<[RegExp, string]> = [
    [/赤|あか/g, ' aka '],
    [/青|あお/g, ' ao '],
    [/一本|いっぽん/g, ' ippon '],
    [/技あり|わざあり|技有り/g, ' waza '],
    [/有効|ゆうこう/g, ' yuko '],
    [/始め|はじめ|続け|つづけて/g, ' hajime '],
    [/止め|やめ/g, ' yame '],
    [/反則注意|反則|注意|ちゅうい|忠告/g, ' chui '],
    [/先取|せんしゅ/g, ' senshu '],
    [/取り消し|キャンセル|戻す/g, ' undo '],
  ];
  for (const [pattern, replacement] of jaMap) {
    normalized = normalized.replace(pattern, replacement);
  }

  // Collapse multi-word variations before splitting
  normalized = normalized
    .replace(/waza[\s-]+ari/g, 'wazaari')
    .replace(/ha[\s-]+ji[\s-]+m[ae]y?/g, 'hajime')
    .replace(/ya[\s-]+m[ae]y?/g, 'yame')
    .replace(/sen[\s-]+sh[ou]/g, 'senshu')
    .replace(/you[\s-]+go/g, 'yuko')
    .replace(/hansoku[\s-]+chui/g, 'chui')
    .replace(/first[\s-]+point/g, 'senshu')
    .replace(/first[\s-]+score/g, 'senshu')
    .replace(/three[\s-]+points?/g, '3')
    .replace(/two[\s-]+points?/g, '2')
    .replace(/one[\s-]+point/g, '1')
    .replace(/[^a-z0-9\s]/g, ' ');

  return normalized
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && t !== 'point' && t !== 'points' && t !== 'ari' && t !== 'corner');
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
  return `${sideText} -1 Point`;
}

export interface ParsedCommandMatch {
  command: KarateVoiceCommand;
  consumedTokens: number;
}

/**
 * Scans normalized tokens from left to right and returns the first unambiguous command
 * along with the exact token count consumed so continuous streaming never double-fires.
 */
export function matchKarateCommandFromTokens(tokens: string[]): ParsedCommandMatch | null {
  for (let i = 0; i < tokens.length; i += 1) {
    const t0 = tokens[i];
    const t1 = tokens[i + 1];
    const t2 = tokens[i + 2];

    // 1. Reset clock ("reset clock" / "reset timer")
    if (t0 === 'reset' && (t1 === 'clock' || t1 === 'timer' || t1 === 'bout')) {
      return {
        command: {
          type: 'reset_clock',
          label: 'Reset Clock',
          matchedText: `${t0} ${t1}`,
        },
        consumedTokens: i + 2,
      };
    }

    // 2. Side + Undo/Minus combos (check BEFORE bare undo / bare penalty)
    const side0 = resolveSide(t0);
    const side1 = resolveSide(t1);

    // e.g. "aka undo penalty" / "aka cancel chui" / "aka remove foul"
    if (side0 && UNDO_MODIFIER_TOKENS.has(t1 ?? '') && PENALTY_TOKENS.has(t2 ?? '')) {
      return {
        command: {
          type: 'penalty',
          side: side0,
          delta: -1,
          label: `${side0.toUpperCase()} Undo Penalty`,
          matchedText: `${t0} ${t1} ${t2}`,
        },
        consumedTokens: i + 3,
      };
    }

    // e.g. "undo aka penalty" / "cancel ao chui"
    if (UNDO_MODIFIER_TOKENS.has(t0) && side1 && PENALTY_TOKENS.has(t2 ?? '')) {
      return {
        command: {
          type: 'penalty',
          side: side1,
          delta: -1,
          label: `${side1.toUpperCase()} Undo Penalty`,
          matchedText: `${t0} ${t1} ${t2}`,
        },
        consumedTokens: i + 3,
      };
    }

    // e.g. "aka minus" / "aka minus 1" / "aka cancel score" / "aka undo"
    if (side0 && UNDO_MODIFIER_TOKENS.has(t1 ?? '')) {
      const consumeExtra = t2 === '1' || t2 === 'one' || t2 === 'score' ? 1 : 0;
      return {
        command: {
          type: 'score',
          side: side0,
          delta: -1,
          label: scoreLabel(side0, -1),
          matchedText: tokens.slice(i, i + 2 + consumeExtra).join(' '),
        },
        consumedTokens: i + 2 + consumeExtra,
      };
    }

    // e.g. "minus aka" / "subtract ao"
    if ((t0 === 'minus' || t0 === 'subtract') && side1) {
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

    // 3. Side + Score ("aka ippon", "red 3", "ao wazaari", "blue 2")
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
            label: `${side0.toUpperCase()} +1 Penalty`,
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

    // 4. Reverse order: Action + Side ("ippon aka", "wazaari ao", "chui aka", "senshu red")
    if (side1) {
      if (IPPON_TOKENS.has(t0) || WAZA_TOKENS.has(t0) || YUKO_TOKENS.has(t0)) {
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
      }
      if (PENALTY_TOKENS.has(t0)) {
        return {
          command: {
            type: 'penalty',
            side: side1,
            delta: 1,
            label: `${side1.toUpperCase()} +1 Penalty`,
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

    // 5. Global Clock & Undo Commands
    if (HAJIME_TOKENS.has(t0) || GLOBAL_START_TOKENS.has(t0)) {
      const consumeNext = t1 === 'hajime' || t1 === 'clock' || t1 === 'bout' ? 1 : 0;
      return {
        command: {
          type: 'start_clock',
          label: 'Hajime (Start)',
          matchedText: tokens.slice(i, i + 1 + consumeNext).join(' '),
        },
        consumedTokens: i + 1 + consumeNext,
      };
    }

    if (YAME_TOKENS.has(t0) || GLOBAL_STOP_TOKENS.has(t0)) {
      const consumeNext = t1 === 'clock' || t1 === 'bout' ? 1 : 0;
      return {
        command: {
          type: 'pause_clock',
          label: 'Yame (Pause)',
          matchedText: tokens.slice(i, i + 1 + consumeNext).join(' '),
        },
        consumedTokens: i + 1 + consumeNext,
      };
    }

    if (t0 === 'undo' || t0 === 'revert' || (t0 === 'cancel' && t1 === 'last')) {
      const consumeNext = t1 === 'last' || t1 === 'voice' || t1 === 'command' ? 1 : 0;
      return {
        command: {
          type: 'undo_last',
          label: 'Undo Last Voice Action',
          matchedText: tokens.slice(i, i + 1 + consumeNext).join(' '),
        },
        consumedTokens: i + 1 + consumeNext,
      };
    }
  }

  return null;
}

export interface VoiceListenerOptions {
  locale: VoiceControlLocale;
  echoGuardEnabled?: boolean;
  onStatusChange: (status: VoiceEngineStatus, detail?: string) => void;
  onInterimText: (text: string) => void;
  onCommand: (command: KarateVoiceCommand, meta: VoiceCommandExecutionMeta) => void;
}

export interface VoiceListenerHandle {
  stop: () => void;
  setLocale: (nextLocale: VoiceControlLocale) => void;
}

/**
 * Starts a continuous, zero-wait Web Speech recognizer that executes commands directly
 * from streaming interim frames (~50–150ms perceptual latency) without waiting for silence.
 */
export function startLowLatencyVoiceControl(
  options: VoiceListenerOptions,
): VoiceListenerHandle {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    options.onStatusChange(
      'unsupported',
      'Voice recognition requires Chrome, Edge, or Safari with Web Speech enabled.',
    );
    return {
      stop: () => {},
      setLocale: () => {},
    };
  }

  let active = true;
  let currentLocale: VoiceControlLocale = options.locale;
  let recognition: SpeechRecognitionLike | null = null;
  let restartTimer: number | null = null;

  // Cursor inside current SpeechRecognition session so interim -> final never double-fires
  let lastResultIndex = -1;
  let consumedTokensInSegment = 0;
  let speechStartPerf = 0;
  let lastDispatchKey = '';
  let lastDispatchAt = 0;

  const resetSegmentCursor = () => {
    lastResultIndex = -1;
    consumedTokensInSegment = 0;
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

  const startSession = () => {
    if (!active) return;
    resetSegmentCursor();

    try {
      const rec = new Ctor();
      recognition = rec;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 3;
      rec.lang = currentLocale;

      rec.onstart = () => {
        if (!active) return;
        options.onStatusChange('listening');
      };

      rec.onspeechstart = () => {
        speechStartPerf = performance.now();
      };

      rec.onsoundstart = () => {
        if (speechStartPerf === 0) {
          speechStartPerf = performance.now();
        }
      };

      rec.onresult = (event) => {
        if (!active) return;
        const nowPerf = performance.now();
        if (speechStartPerf === 0) {
          speechStartPerf = nowPerf;
        }

        const idx = event.resultIndex;
        const result = event.results[idx];
        if (!result || result.length === 0) return;

        if (idx !== lastResultIndex) {
          lastResultIndex = idx;
          consumedTokensInSegment = 0;
          speechStartPerf = nowPerf;
        }

        const primaryTranscript = (result[0]?.transcript ?? '').trim();
        if (primaryTranscript) {
          options.onInterimText(primaryTranscript);
        }

        // Echo guard: ignore speaker feedback right after our own TTS speaks
        if (options.echoGuardEnabled !== false) {
          const msSinceTts = Date.now() - getLastTtsSpeakAt();
          if (msSinceTts >= 0 && msSinceTts < 850) {
            if (result.isFinal) {
              resetSegmentCursor();
              speechStartPerf = 0;
            }
            return;
          }
        }

        // Inspect primary alternative first, then alternatives 1..2 if needed
        for (let alt = 0; alt < Math.min(3, result.length); alt += 1) {
          const altTranscript = result[alt]?.transcript ?? '';
          const tokens = tokenizeKarateSpeech(altTranscript);
          if (tokens.length <= consumedTokensInSegment) continue;

          // Keep evaluating unconsumed tail so compound phrases ("Yame, Aka Ippon") fire in sequence
          let localOffset = consumedTokensInSegment;
          let matchedAny = false;
          while (localOffset < tokens.length) {
            const tail = tokens.slice(localOffset);
            const match = matchKarateCommandFromTokens(tail);
            if (!match) break;

            matchedAny = true;
            localOffset += match.consumedTokens;

            // Cross-alternative / fast-repeat guard (260ms)
            const nowWall = Date.now();
            const dedupeKey = `${match.command.type}:${'side' in match.command ? match.command.side : ''}:${'delta' in match.command ? match.command.delta : ''}`;
            if (dedupeKey === lastDispatchKey && nowWall - lastDispatchAt < 260) {
              continue;
            }
            lastDispatchKey = dedupeKey;
            lastDispatchAt = nowWall;

            const latencyMs = Math.max(12, Math.round(performance.now() - speechStartPerf));
            speechStartPerf = performance.now();

            options.onCommand(match.command, {
              matchedText: match.command.matchedText,
              source: result.isFinal ? 'final' : 'interim',
              latencyMs,
            });
          }

          if (matchedAny) {
            consumedTokensInSegment = localOffset;
            break;
          }
        }

        if (result.isFinal) {
          resetSegmentCursor();
          speechStartPerf = 0;
        }
      };

      rec.onerror = (ev) => {
        if (!active) return;
        const code = ev.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          active = false;
          options.onStatusChange(
            'permission-denied',
            'Microphone permission denied. Allow mic access in your browser to use Voice Control.',
          );
          return;
        }
        if (code === 'audio-capture') {
          active = false;
          options.onStatusChange(
            'error',
            'No microphone detected on this device.',
          );
          return;
        }
        if (code === 'no-speech' || code === 'aborted') {
          // Normal silence timeout — restart immediately
          return;
        }
        options.onStatusChange('error', `Mic notice: ${code}`);
      };

      rec.onend = () => {
        if (!active) return;
        // Immediate 25ms micro-restart keeps the recognizer continuously hot
        scheduleRestart(25);
      };

      options.onStatusChange('starting');
      rec.start();
    } catch (err) {
      if (!active) return;
      options.onStatusChange(
        'error',
        err instanceof Error ? err.message : 'Unable to start voice control.',
      );
      scheduleRestart(450);
    }
  };

  startSession();

  return {
    stop: () => {
      active = false;
      if (restartTimer !== null) {
        window.clearTimeout(restartTimer);
        restartTimer = null;
      }
      if (recognition) {
        try {
          recognition.onresult = null;
          recognition.onerror = null;
          recognition.onend = null;
          recognition.abort();
        } catch {
          // ignore abort errors
        }
        recognition = null;
      }
      options.onStatusChange('idle');
    },
    setLocale: (nextLocale) => {
      if (nextLocale === currentLocale) return;
      currentLocale = nextLocale;
      if (!active) return;
      if (recognition) {
        try {
          recognition.abort();
        } catch {
          // ignore
        }
      }
    },
  };
}
