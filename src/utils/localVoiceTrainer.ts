import type { KarateVoiceCommand } from './voiceCommands';

export type LocalVoiceCommandId =
  | 'hajime'
  | 'tsuzukete_hajime'
  | 'yame'
  | 'sore_made'
  | 'aka_ippon'
  | 'ao_ippon'
  | 'aka_wazaari'
  | 'ao_wazaari'
  | 'aka_yuko'
  | 'ao_yuko'
  | 'aka_chui'
  | 'ao_chui'
  | 'aka_senshu'
  | 'ao_senshu'
  | 'torimasen';

export interface LocalVoiceCommandSpec {
  id: LocalVoiceCommandId;
  label: string;
  shortLabel: string;
  group: 'clock' | 'aka' | 'ao' | 'undo';
  buildCommand: () => KarateVoiceCommand;
}

export const LOCAL_VOICE_COMMAND_SPECS: LocalVoiceCommandSpec[] = [
  {
    id: 'hajime',
    label: 'Hajime',
    shortLabel: 'Hajime',
    group: 'clock',
    buildCommand: () => ({ type: 'start_clock', label: 'Hajime', matchedText: 'Hajime (Local)' }),
  },
  {
    id: 'tsuzukete_hajime',
    label: 'Tsuzukete Hajime',
    shortLabel: 'Tsuzukete',
    group: 'clock',
    buildCommand: () => ({
      type: 'start_clock',
      label: 'Tsuzukete Hajime',
      matchedText: 'Tsuzukete Hajime (Local)',
    }),
  },
  {
    id: 'yame',
    label: 'Yame',
    shortLabel: 'Yame',
    group: 'clock',
    buildCommand: () => ({ type: 'pause_clock', label: 'Yame', matchedText: 'Yame (Local)' }),
  },
  {
    id: 'sore_made',
    label: 'Sore Made',
    shortLabel: 'Sore Made',
    group: 'clock',
    buildCommand: () => ({
      type: 'pause_clock',
      label: 'Sore Made',
      matchedText: 'Sore Made (Local)',
    }),
  },
  {
    id: 'aka_ippon',
    label: 'Aka Ippon (+3)',
    shortLabel: 'Aka Ippon',
    group: 'aka',
    buildCommand: () => ({
      type: 'score',
      side: 'aka',
      delta: 3,
      label: 'AKA +3 Ippon',
      matchedText: 'Aka Ippon (Local)',
    }),
  },
  {
    id: 'aka_wazaari',
    label: 'Aka Waza-ari (+2)',
    shortLabel: 'Aka Waza-ari',
    group: 'aka',
    buildCommand: () => ({
      type: 'score',
      side: 'aka',
      delta: 2,
      label: 'AKA +2 Waza-ari',
      matchedText: 'Aka Waza-ari (Local)',
    }),
  },
  {
    id: 'aka_yuko',
    label: 'Aka Yuko (+1)',
    shortLabel: 'Aka Yuko',
    group: 'aka',
    buildCommand: () => ({
      type: 'score',
      side: 'aka',
      delta: 1,
      label: 'AKA +1 Yuko',
      matchedText: 'Aka Yuko (Local)',
    }),
  },
  {
    id: 'aka_chui',
    label: 'Aka Chui',
    shortLabel: 'Aka Chui',
    group: 'aka',
    buildCommand: () => ({
      type: 'penalty',
      side: 'aka',
      delta: 1,
      label: 'AKA Chui',
      matchedText: 'Aka Chui (Local)',
    }),
  },
  {
    id: 'aka_senshu',
    label: 'Aka Senshu',
    shortLabel: 'Aka Senshu',
    group: 'aka',
    buildCommand: () => ({
      type: 'senshu',
      side: 'aka',
      label: 'AKA Senshu',
      matchedText: 'Aka Senshu (Local)',
    }),
  },
  {
    id: 'ao_ippon',
    label: 'Ao Ippon (+3)',
    shortLabel: 'Ao Ippon',
    group: 'ao',
    buildCommand: () => ({
      type: 'score',
      side: 'ao',
      delta: 3,
      label: 'AO +3 Ippon',
      matchedText: 'Ao Ippon (Local)',
    }),
  },
  {
    id: 'ao_wazaari',
    label: 'Ao Waza-ari (+2)',
    shortLabel: 'Ao Waza-ari',
    group: 'ao',
    buildCommand: () => ({
      type: 'score',
      side: 'ao',
      delta: 2,
      label: 'AO +2 Waza-ari',
      matchedText: 'Ao Waza-ari (Local)',
    }),
  },
  {
    id: 'ao_yuko',
    label: 'Ao Yuko (+1)',
    shortLabel: 'Ao Yuko',
    group: 'ao',
    buildCommand: () => ({
      type: 'score',
      side: 'ao',
      delta: 1,
      label: 'AO +1 Yuko',
      matchedText: 'Ao Yuko (Local)',
    }),
  },
  {
    id: 'ao_chui',
    label: 'Ao Chui',
    shortLabel: 'Ao Chui',
    group: 'ao',
    buildCommand: () => ({
      type: 'penalty',
      side: 'ao',
      delta: 1,
      label: 'AO Chui',
      matchedText: 'Ao Chui (Local)',
    }),
  },
  {
    id: 'ao_senshu',
    label: 'Ao Senshu',
    shortLabel: 'Ao Senshu',
    group: 'ao',
    buildCommand: () => ({
      type: 'senshu',
      side: 'ao',
      label: 'AO Senshu',
      matchedText: 'Ao Senshu (Local)',
    }),
  },
  {
    id: 'torimasen',
    label: 'Torimasen (Undo)',
    shortLabel: 'Torimasen',
    group: 'undo',
    buildCommand: () => ({
      type: 'undo_last',
      label: 'Torimasen (Undo)',
      matchedText: 'Torimasen (Local)',
    }),
  },
];

export interface LocalVoiceTemplate {
  commandId: LocalVoiceCommandId;
  frames: number[][]; // Normalized 16-band log-spectral frames
  createdAt: number;
}

const STORAGE_KEY = 'kaai_local_voice_templates_v1';
const NUM_BANDS = 16;
const TARGET_FRAMES = 28; // Resample every utterance to fixed length for ultra-fast DTW

function hzToMel(hz: number): number {
  return 2595 * Math.log10(1 + hz / 700);
}

function melToHz(mel: number): number {
  return 700 * (Math.pow(10, mel / 2595) - 1);
}

/**
 * Computes sample-rate-aware Mel bin edges (120Hz..6500Hz) so 16kHz Bluetooth headsets
 * and 48kHz USB mics produce compatible spectral fingerprints.
 */
function buildMelBandEdges(sampleRate: number, binCount: number): number[] {
  const nyquist = Math.max(4000, sampleRate / 2);
  const fMin = 120;
  const fMax = Math.min(6500, nyquist * 0.92);
  const mMin = hzToMel(fMin);
  const mMax = hzToMel(fMax);
  const edges: number[] = [];
  for (let i = 0; i <= NUM_BANDS; i += 1) {
    const hz = melToHz(mMin + ((mMax - mMin) * i) / NUM_BANDS);
    const bin = Math.max(1, Math.min(binCount - 1, Math.round((hz / nyquist) * binCount)));
    edges.push(bin);
  }
  return edges;
}

export function loadLocalVoiceTemplates(): LocalVoiceTemplate[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (t): t is LocalVoiceTemplate =>
        Boolean(t && typeof t === 'object' && typeof t.commandId === 'string' && Array.isArray(t.frames)),
    );
  } catch {
    return [];
  }
}

export function saveLocalVoiceTemplates(templates: LocalVoiceTemplate[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(templates));
  } catch {
    // ignore storage quota errors
  }
}

export function clearLocalVoiceTemplates(commandId?: LocalVoiceCommandId): LocalVoiceTemplate[] {
  const next = commandId
    ? loadLocalVoiceTemplates().filter((t) => t.commandId !== commandId)
    : [];
  saveLocalVoiceTemplates(next);
  return next;
}

export function countTemplatesByCommand(templates: LocalVoiceTemplate[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const t of templates) {
    counts[t.commandId] = (counts[t.commandId] ?? 0) + 1;
  }
  return counts;
}

function extractBandFrame(byteFreq: Uint8Array, bandEdges: number[]): { vec: number[]; energy: number } {
  const vec: number[] = new Array(NUM_BANDS);
  let totalEnergy = 0;
  for (let b = 0; b < NUM_BANDS; b += 1) {
    const start = bandEdges[b];
    const end = Math.max(start + 1, Math.min(byteFreq.length, bandEdges[b + 1]));
    let sum = 0;
    let count = 0;
    for (let k = start; k < end; k += 1) {
      sum += byteFreq[k];
      count += 1;
    }
    const val = count > 0 ? sum / count : 0;
    vec[b] = val;
    totalEnergy += val;
  }
  return { vec, energy: totalEnergy / NUM_BANDS };
}

function normalizeUtterance(rawFrames: number[][]): number[][] {
  if (rawFrames.length === 0) return [];
  // Resample to TARGET_FRAMES linearly for speed & invariance
  const resampled: number[][] = new Array(TARGET_FRAMES);
  const srcLen = rawFrames.length;
  for (let i = 0; i < TARGET_FRAMES; i += 1) {
    const pos = srcLen === 1 ? 0 : (i * (srcLen - 1)) / (TARGET_FRAMES - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(srcLen - 1, lo + 1);
    const frac = pos - lo;
    const out = new Array<number>(NUM_BANDS);
    for (let b = 0; b < NUM_BANDS; b += 1) {
      out[b] = rawFrames[lo][b] * (1 - frac) + rawFrames[hi][b] * frac;
    }
    resampled[i] = out;
  }

  // Cepstral mean & variance normalization across utterance (invariant to mic gain & distance)
  const means = new Array<number>(NUM_BANDS).fill(0);
  for (let i = 0; i < TARGET_FRAMES; i += 1) {
    for (let b = 0; b < NUM_BANDS; b += 1) means[b] += resampled[i][b];
  }
  for (let b = 0; b < NUM_BANDS; b += 1) means[b] /= TARGET_FRAMES;

  let globalVar = 0;
  for (let i = 0; i < TARGET_FRAMES; i += 1) {
    for (let b = 0; b < NUM_BANDS; b += 1) {
      const d = resampled[i][b] - means[b];
      resampled[i][b] = d;
      globalVar += d * d;
    }
  }
  const std = Math.sqrt(globalVar / (TARGET_FRAMES * NUM_BANDS)) || 1;
  for (let i = 0; i < TARGET_FRAMES; i += 1) {
    for (let b = 0; b < NUM_BANDS; b += 1) {
      resampled[i][b] = Math.round((resampled[i][b] / std) * 100) / 100;
    }
  }
  return resampled;
}

function frameDistance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < NUM_BANDS; i += 1) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum / NUM_BANDS);
}

/**
 * Fast Sakoe-Chiba banded DTW distance between two normalized utterances (lower = closer match).
 */
function dtwDistance(a: number[][], b: number[][]): number {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return Infinity;
  const band = 6;
  const INF = 1e9;
  const prev = new Float32Array(m + 1).fill(INF);
  const curr = new Float32Array(m + 1).fill(INF);
  prev[0] = 0;

  for (let i = 1; i <= n; i += 1) {
    curr.fill(INF);
    const jStart = Math.max(1, i - band);
    const jEnd = Math.min(m, i + band);
    for (let j = jStart; j <= jEnd; j += 1) {
      const cost = frameDistance(a[i - 1], b[j - 1]);
      const bestPrev = Math.min(prev[j], curr[j - 1], prev[j - 1]);
      curr[j] = cost + bestPrev;
    }
    prev.set(curr);
  }
  return prev[m] / (n + m);
}

export interface LocalVoiceMatchResult {
  commandId: LocalVoiceCommandId;
  spec: LocalVoiceCommandSpec;
  confidence: number; // 0..1
  distance: number;
  latencyMs: number;
}

export function matchLocalUtterance(
  rawFrames: number[][],
  templates: LocalVoiceTemplate[],
): { match: LocalVoiceMatchResult | null; normalized: number[][] } {
  const t0 = performance.now();
  const normalized = normalizeUtterance(rawFrames);
  if (normalized.length === 0 || templates.length === 0) {
    return { match: null, normalized };
  }

  let bestDist = Infinity;
  let secondBestCmdDist = Infinity;
  let bestCommandId: LocalVoiceCommandId | null = null;

  const perCommandBest = new Map<LocalVoiceCommandId, number>();
  for (const tpl of templates) {
    const d = dtwDistance(normalized, tpl.frames);
    const prev = perCommandBest.get(tpl.commandId);
    if (prev === undefined || d < prev) {
      perCommandBest.set(tpl.commandId, d);
    }
  }

  for (const [cmdId, dist] of perCommandBest.entries()) {
    if (dist < bestDist) {
      secondBestCmdDist = bestDist;
      bestDist = dist;
      bestCommandId = cmdId;
    } else if (dist < secondBestCmdDist) {
      secondBestCmdDist = dist;
    }
  }

  if (!bestCommandId) return { match: null, normalized };

  // Strict thresholds for 16-band CMVN DTW — prevents false triggers on room chatter
  const MAX_DIST = 0.52;
  const MIN_MARGIN = perCommandBest.size > 1 ? 0.04 : 0;
  if (bestDist > MAX_DIST || secondBestCmdDist - bestDist < MIN_MARGIN) {
    return { match: null, normalized };
  }

  const spec = LOCAL_VOICE_COMMAND_SPECS.find((s) => s.id === bestCommandId);
  if (!spec) return { match: null, normalized };

  const confidence = Math.max(0.35, Math.min(0.99, 1 - bestDist / 0.85));
  return {
    match: {
      commandId: bestCommandId,
      spec,
      confidence,
      distance: bestDist,
      latencyMs: Math.max(6, Math.round(performance.now() - t0)),
    },
    normalized,
  };
}

export interface LocalMicDspHandle {
  stop: () => void;
  startTraining: (commandId: LocalVoiceCommandId) => void;
  cancelTraining: () => void;
  reloadTemplates: () => void;
}

export interface LocalMicDspOptions {
  analyser: AnalyserNode;
  sampleRate?: number;
  minConfidence?: number;
  shouldIgnore?: () => boolean;
  onCommandMatch: (match: LocalVoiceMatchResult) => void;
  onTrainingComplete?: (commandId: LocalVoiceCommandId, templates: LocalVoiceTemplate[]) => void;
  onTrainingError?: (message: string) => void;
  onVadState?: (speaking: boolean) => void;
}

/**
 * Runs continuous ultra-low-latency VAD + sample-rate-aware 16-band DTW command matching
 * directly on the selected microphone's AnalyserNode (zero cloud latency, works offline).
 */
export function startLocalMicDspMatcher(options: LocalMicDspOptions): LocalMicDspHandle {
  const { analyser } = options;
  const binCount = analyser.frequencyBinCount;
  const sampleRate = options.sampleRate || analyser.context?.sampleRate || 48000;
  const bandEdges = buildMelBandEdges(sampleRate, binCount);
  const minConfidence = options.minConfidence ?? 0.52;
  const freqBuf = new Uint8Array(binCount);
  let templates = loadLocalVoiceTemplates();
  let stopped = false;

  const SAMPLE_MS = 20;
  const PRE_ROLL = 4; // 80ms pre-roll captures sharp opening consonants
  const MIN_SPEECH_FRAMES = 6; // >= 120ms utterance
  const MAX_SPEECH_FRAMES = 62; // <= 1.24s cap so noisy rooms never stall
  const END_SILENCE_FRAMES = 5; // 100ms silence ends utterance immediately

  let noiseFloor = 10;
  let speaking = false;
  let silenceFrames = 0;
  let peakEnergy = 0;
  let preRoll: number[][] = [];
  let utteranceFrames: number[][] = [];
  let trainingTarget: LocalVoiceCommandId | null = null;
  let lastTriggerAt = 0;

  const finalizeUtterance = () => {
    const frames = utteranceFrames;
    const uttPeak = peakEnergy;
    utteranceFrames = [];
    peakEnergy = 0;
    speaking = false;
    silenceFrames = 0;
    options.onVadState?.(false);

    if (frames.length < MIN_SPEECH_FRAMES) {
      if (trainingTarget) {
        options.onTrainingError?.('Too short — speak the full command clearly into the mic.');
        trainingTarget = null;
      }
      return;
    }

    if (trainingTarget) {
      const targetId = trainingTarget;
      trainingTarget = null;
      if (uttPeak < Math.max(18, noiseFloor * 1.8 + 8)) {
        options.onTrainingError?.('Too quiet — move closer to the mic and try again.');
        return;
      }
      const normalized = normalizeUtterance(frames);
      if (normalized.length === 0) {
        options.onTrainingError?.('Could not read audio clip — try again.');
        return;
      }
      // Keep up to 3 freshest samples per command for robustness across fast/slow calls
      const sameCmd = templates.filter((t) => t.commandId === targetId).slice(-2);
      const others = templates.filter((t) => t.commandId !== targetId);
      templates = [...others, ...sameCmd, { commandId: targetId, frames: normalized, createdAt: Date.now() }];
      saveLocalVoiceTemplates(templates);
      options.onTrainingComplete?.(targetId, templates);
      return;
    }

    if (templates.length === 0) return;
    if (options.shouldIgnore?.()) return;

    const now = Date.now();
    if (now - lastTriggerAt < 320) return;

    const { match } = matchLocalUtterance(frames, templates);
    if (match && match.confidence >= minConfidence) {
      lastTriggerAt = now;
      options.onCommandMatch(match);
    }
  };

  const timer = window.setInterval(() => {
    if (stopped) return;
    if (options.shouldIgnore?.() && !trainingTarget) {
      speaking = false;
      utteranceFrames = [];
      silenceFrames = 0;
      peakEnergy = 0;
      return;
    }

    analyser.getByteFrequencyData(freqBuf);
    const { vec, energy } = extractBandFrame(freqBuf, bandEdges);
    const speechThreshold = Math.max(16, noiseFloor * 1.75 + 6);

    if (!speaking) {
      // Track background noise floor cleanly (adapts faster downward when room quiets)
      const alpha = energy < noiseFloor ? 0.12 : 0.04;
      noiseFloor = noiseFloor * (1 - alpha) + Math.min(energy, noiseFloor + 6) * alpha;
      preRoll.push(vec);
      if (preRoll.length > PRE_ROLL) preRoll.shift();

      if (energy >= speechThreshold) {
        speaking = true;
        silenceFrames = 0;
        peakEnergy = energy;
        utteranceFrames = [...preRoll, vec];
        options.onVadState?.(true);
      }
      return;
    }

    if (energy > peakEnergy) peakEnergy = energy;
    utteranceFrames.push(vec);
    if (energy < Math.max(speechThreshold * 0.78, peakEnergy * 0.24)) {
      silenceFrames += 1;
    } else {
      silenceFrames = 0;
    }

    if (silenceFrames >= END_SILENCE_FRAMES || utteranceFrames.length >= MAX_SPEECH_FRAMES) {
      finalizeUtterance();
    }
  }, SAMPLE_MS);

  return {
    stop: () => {
      stopped = true;
      window.clearInterval(timer);
      options.onVadState?.(false);
    },
    startTraining: (commandId) => {
      trainingTarget = commandId;
      speaking = false;
      utteranceFrames = [];
      silenceFrames = 0;
    },
    cancelTraining: () => {
      trainingTarget = null;
    },
    reloadTemplates: () => {
      templates = loadLocalVoiceTemplates();
    },
  };
}
