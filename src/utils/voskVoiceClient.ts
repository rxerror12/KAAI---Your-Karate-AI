import type { BoutSide } from '../types';
import { isTtsEchoWindowActive } from './audio';
import {
  type KarateVoiceCommand,
  matchKarateCommandFromTokens,
  tokenizeKarateSpeech,
  type VoiceCommandExecutionMeta,
  type VoiceControlLocale,
  type VoiceEngineStatus,
} from './voiceCommands';

interface VoskRecognizer {
  on: (
    event: 'result' | 'partialresult' | 'error',
    listener: (msg: { result?: { text?: string; partial?: string } }) => void,
  ) => void;
  setWords: (words: boolean) => void;
  acceptWaveformFloat: (buffer: Float32Array, sampleRate: number) => void;
  retrieveFinalResult?: () => void;
  remove: () => void;
}

interface VoskModel {
  ready: boolean;
  terminate: () => void;
  KaldiRecognizer: new (sampleRate: number, grammar?: string) => VoskRecognizer;
}

interface VoskGlobal {
  createModel: (modelUrl: string, logLevel?: number) => Promise<VoskModel>;
}

const VOSK_SCRIPT_URL = 'https://cdn.jsdelivr.net/npm/vosk-browser@0.0.8/dist/vosk.js';
const VOSK_CACHE_NAME = 'kaai-vosk-models-v1';

const MODEL_SOURCES: Record<VoiceControlLocale, { url: string; label: string; approxMb: number }> = {
  'ja-JP': {
    url: '/api/voice/model/ja.tar.gz',
    label: 'Japanese WKF model',
    approxMb: 49,
  },
  'en-IN': {
    url: 'https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-in-0.4.tar.gz',
    label: 'Indian English model',
    approxMb: 36,
  },
  'en-US': {
    url: 'https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-us-0.15.tar.gz',
    label: 'US English model',
    approxMb: 40,
  },
};

let voskScriptPromise: Promise<VoskGlobal> | null = null;
const modelPromises = new Map<string, Promise<VoskModel>>();
const loadedBlobUrls = new Map<string, string>();

function loadVoskScript(): Promise<VoskGlobal> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Offline speech engine requires a browser.'));
  }
  const existing = (window as unknown as { Vosk?: VoskGlobal }).Vosk;
  if (existing?.createModel) return Promise.resolve(existing);
  if (voskScriptPromise) return voskScriptPromise;

  voskScriptPromise = new Promise<VoskGlobal>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = VOSK_SCRIPT_URL;
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      const api = (window as unknown as { Vosk?: VoskGlobal }).Vosk;
      if (api?.createModel) {
        resolve(api);
      } else {
        voskScriptPromise = null;
        reject(new Error('Offline speech library loaded without Vosk API.'));
      }
    };
    script.onerror = () => {
      voskScriptPromise = null;
      reject(new Error('Could not load offline speech engine script. Check internet once to cache it.'));
    };
    document.head.appendChild(script);
  });

  return voskScriptPromise;
}

async function fetchModelBlobUrl(
  url: string,
  label: string,
  approxMb: number,
  onProgress?: (message: string) => void,
): Promise<string> {
  const existingBlob = loadedBlobUrls.get(url);
  if (existingBlob) return existingBlob;

  const canCache = typeof caches !== 'undefined';
  if (canCache) {
    try {
      const cache = await caches.open(VOSK_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit && hit.ok) {
        onProgress?.(`Loading cached ${label}...`);
        const blob = await hit.blob();
        if (blob.size > 1_000_000) {
          const blobUrl = URL.createObjectURL(blob);
          loadedBlobUrls.set(url, blobUrl);
          return blobUrl;
        }
      }
    } catch {
      // Cache API unavailable or blocked — continue to network fetch
    }
  }

  onProgress?.(`Downloading ${label} (~${approxMb} MB, one-time)...`);
  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`${label} download failed (HTTP ${resp.status}).`);
  }

  const totalBytes = Number(resp.headers.get('content-length')) || approxMb * 1024 * 1024;
  let blob: Blob;
  if (resp.body && typeof resp.body.getReader === 'function') {
    const reader = resp.body.getReader();
    const chunks: BlobPart[] = [];
    let received = 0;
    let lastPct = -1;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        const pct = Math.min(99, Math.round((received / Math.max(1, totalBytes)) * 100));
        if (pct !== lastPct && pct % 4 === 0) {
          lastPct = pct;
          onProgress?.(
            `Downloading ${label} (${(received / 1048576).toFixed(1)} MB · ${pct}%)...`,
          );
        }
      }
    }
    blob = new Blob(chunks, { type: 'application/gzip' });
  } else {
    blob = await resp.blob();
  }

  if (canCache && blob.size > 1_000_000) {
    try {
      const cache = await caches.open(VOSK_CACHE_NAME);
      await cache.put(
        url,
        new Response(blob, {
          status: 200,
          headers: { 'Content-Type': 'application/gzip' },
        }),
      );
    } catch {
      // ignore storage quota errors
    }
  }

  const blobUrl = URL.createObjectURL(blob);
  loadedBlobUrls.set(url, blobUrl);
  return blobUrl;
}

async function getOrCreateVoskModel(
  locale: VoiceControlLocale,
  onProgress?: (message: string) => void,
): Promise<{ model: VoskModel; activeLocale: VoiceControlLocale; fellBackToEn: boolean }> {
  const tryLoad = async (loc: VoiceControlLocale) => {
    const src = MODEL_SOURCES[loc];
    let promise = modelPromises.get(loc);
    if (!promise) {
      promise = (async () => {
        const vosk = await loadVoskScript();
        const blobUrl = await fetchModelBlobUrl(src.url, src.label, src.approxMb, onProgress);
        onProgress?.(`Starting ${src.label}...`);
        return vosk.createModel(blobUrl, -1);
      })();
      modelPromises.set(loc, promise);
    }
    try {
      const model = await promise;
      return model;
    } catch (err) {
      modelPromises.delete(loc);
      throw err;
    }
  };

  try {
    const model = await tryLoad(locale);
    return { model, activeLocale: locale, fellBackToEn: false };
  } catch (err) {
    if (locale === 'ja-JP') {
      // Static hosts (e.g. Cloudflare Pages) don't serve /api/voice/model/ja.tar.gz — fall back seamlessly to CORS-hosted en-IN model
      const model = await tryLoad('en-IN');
      return { model, activeLocale: 'en-IN', fellBackToEn: true };
    }
    throw err;
  }
}

export interface VoskVoiceClientOptions {
  deviceId: string;
  locale: VoiceControlLocale;
  echoGuardEnabled?: boolean;
  onStatusChange: (status: VoiceEngineStatus, detail?: string) => void;
  onUnavailable?: (reason: string) => void;
  onLevel?: (level0to100: number) => void;
  onActiveDevice?: (deviceId: string, label: string, fellBackToDefault: boolean) => void;
  onAudioReady?: (stream: MediaStream, audioCtx: AudioContext, analyser: AnalyserNode) => void;
  onInterimText: (text: string, matched?: boolean) => void;
  onCommand: (command: KarateVoiceCommand, meta: VoiceCommandExecutionMeta) => void;
}

export interface VoskVoiceClientHandle {
  stop: () => void;
}

/**
 * 100% FREE, zero-AI, zero-credit, offline WASM streaming speech recognition (Vosk / Kaldi).
 * Captures directly from the exact selected external microphone deviceId with no training required.
 * Strictly executes official WKF Japanese commands only (rejecting English chatter).
 */
export function startVoskVoiceClient(options: VoskVoiceClientOptions): VoskVoiceClientHandle {
  if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    options.onUnavailable?.('Microphone capture is not supported in this browser.');
    return { stop: () => {} };
  }

  let stopped = false;
  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let analyserNode: AnalyserNode | null = null;
  let processorNode: ScriptProcessorNode | null = null;
  let muteGainNode: GainNode | null = null;
  let recognizer: VoskRecognizer | null = null;
  let smoothedLevel = 0;

  // Utterance tracking & deduplication so partialresult + result never double-score
  let speechOnsetPerf = 0;
  let lastInterimConsumed = 0;
  let lastInterimTokens: string[] = [];
  const utteranceDispatchedKeys = new Set<string>();
  let lastDispatchKey = '';
  let lastDispatchAt = 0;
  let pendingSide: BoutSide | null = null;
  let pendingSideAt = 0;

  const cleanup = () => {
    try {
      if (processorNode) {
        processorNode.onaudioprocess = null;
        processorNode.disconnect();
      }
      sourceNode?.disconnect();
      analyserNode?.disconnect();
      muteGainNode?.disconnect();
    } catch {
      // ignore
    }
    processorNode = null;
    sourceNode = null;
    analyserNode = null;
    muteGainNode = null;

    if (recognizer) {
      try {
        recognizer.remove();
      } catch {
        // ignore
      }
      recognizer = null;
    }

    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      stream = null;
    }

    if (audioCtx) {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    options.onLevel?.(0);
  };

  const processTranscript = (rawText: string, isFinal: boolean) => {
    const cleaned = rawText.trim();
    if (!cleaned) {
      if (isFinal) {
        lastInterimConsumed = 0;
        lastInterimTokens = [];
        utteranceDispatchedKeys.clear();
        speechOnsetPerf = 0;
      }
      return;
    }

    if (options.echoGuardEnabled !== false && isTtsEchoWindowActive()) {
      if (isFinal) {
        lastInterimConsumed = 0;
        lastInterimTokens = [];
        utteranceDispatchedKeys.clear();
      }
      return;
    }

    const tokens = tokenizeKarateSpeech(cleaned);
    let consumed = 0;
    if (isFinal) {
      if (
        lastInterimConsumed > 0 &&
        tokens.length >= lastInterimConsumed &&
        lastInterimTokens
          .slice(0, lastInterimConsumed)
          .every((tok, idx) => tokens[idx] === tok)
      ) {
        consumed = lastInterimConsumed;
      }
    } else {
      consumed = tokens.length < lastInterimConsumed ? 0 : lastInterimConsumed;
    }

    const activePendingSide =
      pendingSide && Date.now() - pendingSideAt <= 2200 ? pendingSide : null;
    if (!activePendingSide) pendingSide = null;

    let matchedAny = false;
    let localOffset = consumed;
    while (localOffset < tokens.length) {
      const tail = tokens.slice(localOffset);
      const match = matchKarateCommandFromTokens(
        tail,
        localOffset === consumed ? activePendingSide : null,
      );
      if (!match) {
        const lastToken = tail[tail.length - 1];
        if (lastToken === 'aka' || lastToken === 'ao') {
          pendingSide = lastToken;
          pendingSideAt = Date.now();
        }
        break;
      }

      matchedAny = true;
      pendingSide = null;
      localOffset += match.consumedTokens;

      const now = Date.now();
      const dedupeKey = `${match.command.type}:${'side' in match.command ? match.command.side : ''}:${'delta' in match.command ? match.command.delta : ''}`;
      if (isFinal && utteranceDispatchedKeys.has(dedupeKey)) {
        continue;
      }
      if (dedupeKey === lastDispatchKey && now - lastDispatchAt < 380) {
        continue;
      }
      lastDispatchKey = dedupeKey;
      lastDispatchAt = now;
      utteranceDispatchedKeys.add(dedupeKey);

      const latencyMs =
        speechOnsetPerf > 0
          ? Math.max(20, Math.min(2500, Math.round(performance.now() - speechOnsetPerf)))
          : 110;
      speechOnsetPerf = performance.now();

      options.onCommand(match.command, {
        matchedText: match.command.matchedText,
        source: isFinal ? 'final' : 'interim',
        latencyMs,
      });
    }

    options.onInterimText(cleaned, matchedAny);

    if (isFinal) {
      lastInterimConsumed = 0;
      lastInterimTokens = [];
      utteranceDispatchedKeys.clear();
      speechOnsetPerf = 0;
    } else if (matchedAny) {
      lastInterimConsumed = localOffset;
      lastInterimTokens = tokens;
    }
  };

  void (async () => {
    options.onStatusChange('starting', 'Preparing offline voice engine...');
    try {
      const baseAudio: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      };

      // Open the exact selected external mic immediately in parallel with model loading
      const micPromise = (async () => {
        if (options.deviceId && options.deviceId !== 'default') {
          try {
            const s = await navigator.mediaDevices.getUserMedia({
              audio: { ...baseAudio, deviceId: { exact: options.deviceId } },
            });
            return { s, fellBack: false };
          } catch (err) {
            const name = err instanceof Error ? err.name : '';
            if (name === 'OverconstrainedError' || name === 'NotFoundError') {
              const s = await navigator.mediaDevices.getUserMedia({ audio: baseAudio });
              return { s, fellBack: true };
            }
            throw err;
          }
        }
        const s = await navigator.mediaDevices.getUserMedia({ audio: baseAudio });
        return { s, fellBack: false };
      })();

      const [micResult, modelResult] = await Promise.all([
        micPromise,
        getOrCreateVoskModel(options.locale, (msg) => {
          if (!stopped) options.onStatusChange('starting', msg);
        }),
      ]);

      if (stopped) {
        for (const t of micResult.s.getTracks()) t.stop();
        return;
      }

      stream = micResult.s;
      const track = stream.getAudioTracks()[0];
      const settings = track?.getSettings?.();
      options.onActiveDevice?.(
        settings?.deviceId || options.deviceId || 'default',
        track?.label || 'System Default Microphone',
        micResult.fellBack,
      );

      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) {
        throw new Error('Web Audio API is unavailable in this browser.');
      }

      audioCtx = new AudioCtxCtor();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      if (stopped) {
        cleanup();
        return;
      }

      const nativeRate = audioCtx.sampleRate;
      const rec = new modelResult.model.KaldiRecognizer(nativeRate);
      rec.setWords(false);
      recognizer = rec;

      rec.on('partialresult', (msg) => {
        if (stopped) return;
        const partial = msg.result?.partial;
        if (typeof partial === 'string' && partial.trim()) {
          processTranscript(partial, false);
        }
      });

      rec.on('result', (msg) => {
        if (stopped) return;
        const text = msg.result?.text;
        processTranscript(typeof text === 'string' ? text : '', true);
      });

      rec.on('error', () => {
        if (!stopped) {
          options.onStatusChange('error', 'Offline recognizer warning — still listening.');
        }
      });

      sourceNode = audioCtx.createMediaStreamSource(stream);
      analyserNode = audioCtx.createAnalyser();
      analyserNode.fftSize = 512;
      analyserNode.smoothingTimeConstant = 0.25;
      sourceNode.connect(analyserNode);

      options.onAudioReady?.(stream, audioCtx, analyserNode);

      // 1024-sample callback (~21ms @ 48kHz, ~64ms @ 16kHz) for instant offline recognition
      const processor = audioCtx.createScriptProcessor(1024, 1, 1);
      processorNode = processor;
      const muteGain = audioCtx.createGain();
      muteGain.gain.value = 0;
      muteGainNode = muteGain;

      processor.onaudioprocess = (ev) => {
        if (stopped) return;
        const input = ev.inputBuffer.getChannelData(0);

        let sumSq = 0;
        for (let i = 0; i < input.length; i += 1) {
          const v = input[i];
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / input.length);
        const pct = Math.min(100, Math.max(0, Math.round(rms * 380)));
        smoothedLevel = pct > smoothedLevel ? pct : Math.round(smoothedLevel * 0.72 + pct * 0.28);
        options.onLevel?.(smoothedLevel);
        if (pct >= 14 && speechOnsetPerf === 0) {
          speechOnsetPerf = performance.now();
        }

        if (recognizer) {
          try {
            // Copy slice because ScriptProcessorNode reuses its internal buffer
            recognizer.acceptWaveformFloat(new Float32Array(input), nativeRate);
          } catch {
            // ignore transient frame errors
          }
        }
      };

      sourceNode.connect(processor);
      processor.connect(muteGain);
      muteGain.connect(audioCtx.destination);

      if (modelResult.fellBackToEn) {
        options.onStatusChange(
          'listening',
          'Japanese model unavailable on this host — using cached offline English-IN model.',
        );
      } else {
        options.onStatusChange('listening');
      }
    } catch (err) {
      if (stopped) return;
      cleanup();
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        options.onStatusChange(
          'permission-denied',
          'Microphone permission denied. Allow mic access in your browser to use Voice Control.',
        );
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        options.onStatusChange('error', 'No microphone detected on this device.');
      } else {
        options.onUnavailable?.(
          err instanceof Error ? err.message : 'Unable to start offline speech engine.',
        );
      }
    }
  })();

  return {
    stop: () => {
      stopped = true;
      cleanup();
      options.onStatusChange('idle');
    },
  };
}
