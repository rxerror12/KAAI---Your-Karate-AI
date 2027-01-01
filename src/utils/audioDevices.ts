export interface AudioInputDeviceInfo {
  deviceId: string;
  label: string;
  isDefault: boolean;
  isExternal: boolean;
}

export function isMediaDevicesSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && navigator.mediaDevices.enumerateDevices)
  );
}

function guessIsExternalMic(label: string, totalCount: number): boolean {
  const lower = label.toLowerCase();
  if (!lower) return totalCount > 1;
  if (
    /built[- ]?in|internal|integrated|macbook|iphone microphone|array|realtek|amd audio|intel/.test(
      lower,
    )
  ) {
    return false;
  }
  if (
    /usb|bluetooth|airpods|headset|wireless|lavalier|mic|rode|shure|blue yeti|yeti|hyperx|razer|jabra|sony|bose|external|line in|interface|focusrite|behringer|fifine|boya|dji|hollyland/.test(
      lower,
    )
  ) {
    return true;
  }
  return totalCount > 1;
}

/**
 * Lists available audio input devices (built-in and external USB/Bluetooth/headset mics).
 * Pass requestPermission=true when triggered from a user gesture to reveal real device names.
 */
export async function listAudioInputDevices(
  requestPermission = false,
): Promise<{ devices: AudioInputDeviceInfo[]; permissionError: string | null }> {
  if (!isMediaDevicesSupported()) {
    return {
      devices: [],
      permissionError: 'Microphone enumeration is not supported in this browser.',
    };
  }

  let permissionError: string | null = null;
  if (requestPermission && navigator.mediaDevices.getUserMedia) {
    try {
      const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of tempStream.getTracks()) {
        track.stop();
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        permissionError = 'Microphone permission denied. Allow mic access in your browser.';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        permissionError = 'No microphone detected on this device.';
      } else {
        permissionError = err instanceof Error ? err.message : 'Unable to access microphone.';
      }
    }
  }

  try {
    const raw = await navigator.mediaDevices.enumerateDevices();
    const audioInputs = raw.filter((d) => d.kind === 'audioinput');
    const seen = new Set<string>();
    const devices: AudioInputDeviceInfo[] = [];

    for (let i = 0; i < audioInputs.length; i += 1) {
      const dev = audioInputs[i];
      if (!dev.deviceId) continue;
      // Skip duplicate 'communications' alias when same groupId is already listed as 'default'
      if (dev.deviceId === 'communications' && seen.has('default')) continue;
      if (seen.has(dev.deviceId)) continue;
      seen.add(dev.deviceId);

      const isDefault = dev.deviceId === 'default';
      const fallbackLabel = isDefault ? 'System Default Microphone' : `Microphone ${i + 1}`;
      const label = dev.label?.trim() || fallbackLabel;
      devices.push({
        deviceId: dev.deviceId,
        label,
        isDefault,
        isExternal: !isDefault && guessIsExternalMic(label, audioInputs.length),
      });
    }

    return { devices, permissionError };
  } catch (err) {
    return {
      devices: [],
      permissionError:
        permissionError ??
        (err instanceof Error ? err.message : 'Could not list audio input devices.'),
    };
  }
}

export function subscribeAudioDeviceChanges(cb: () => void): () => void {
  if (!isMediaDevicesSupported() || !navigator.mediaDevices.addEventListener) {
    return () => {};
  }
  const handler = () => cb();
  navigator.mediaDevices.addEventListener('devicechange', handler);
  return () => {
    navigator.mediaDevices.removeEventListener('devicechange', handler);
  };
}

export interface MicMonitorOptions {
  deviceId: string;
  onLevel: (level0to100: number) => void;
  onActiveDevice?: (deviceId: string, label: string, fellBackToDefault: boolean) => void;
  onError?: (message: string) => void;
  onReady?: (stream: MediaStream, audioCtx: AudioContext, analyser: AnalyserNode) => void;
}

export interface MicMonitorHandle {
  stop: () => void;
  getStream: () => MediaStream | null;
}

/**
 * Opens the selected microphone (falling back cleanly to default if unplugged),
 * exposes the live AudioContext + AnalyserNode for local DSP command matching,
 * and reports a smooth 0–100 live input volume level.
 */
export function startMicMonitor(options: MicMonitorOptions): MicMonitorHandle {
  if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    options.onError?.('Microphone capture is not supported in this browser.');
    return { stop: () => {}, getStream: () => null };
  }

  let stopped = false;
  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  let meterTimer: number | null = null;
  let smoothedLevel = 0;

  const cleanup = () => {
    if (meterTimer !== null) {
      window.clearInterval(meterTimer);
      meterTimer = null;
    }
    try {
      sourceNode?.disconnect();
    } catch {
      // ignore
    }
    sourceNode = null;
    analyser = null;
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
    options.onLevel(0);
  };

  const openWithConstraints = async (targetId: string): Promise<{ s: MediaStream; fallback: boolean }> => {
    const baseAudio: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    };

    if (targetId && targetId !== 'default') {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: { ...baseAudio, deviceId: { exact: targetId } },
        });
        return { s, fallback: false };
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'OverconstrainedError' || name === 'NotFoundError') {
          const s = await navigator.mediaDevices.getUserMedia({ audio: baseAudio });
          return { s, fallback: true };
        }
        throw err;
      }
    }

    const s = await navigator.mediaDevices.getUserMedia({ audio: baseAudio });
    return { s, fallback: false };
  };

  void (async () => {
    try {
      const { s, fallback } = await openWithConstraints(options.deviceId);
      if (stopped) {
        for (const track of s.getTracks()) track.stop();
        return;
      }
      stream = s;

      const track = s.getAudioTracks()[0];
      const settings = track?.getSettings?.();
      options.onActiveDevice?.(
        settings?.deviceId || options.deviceId || 'default',
        track?.label || 'System Default Microphone',
        fallback,
      );

      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) return;

      audioCtx = new AudioCtxCtor();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      if (stopped) {
        cleanup();
        return;
      }

      sourceNode = audioCtx.createMediaStreamSource(s);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.25;
      sourceNode.connect(analyser);

      options.onReady?.(s, audioCtx, analyser);

      const timeBuf = new Float32Array(analyser.fftSize);
      meterTimer = window.setInterval(() => {
        if (stopped || !analyser) return;
        analyser.getFloatTimeDomainData(timeBuf);
        let sumSq = 0;
        for (let i = 0; i < timeBuf.length; i += 1) {
          const v = timeBuf[i];
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / timeBuf.length);
        // Map typical speech RMS (0.004 - 0.25) smoothly to 0..100
        const rawPct = Math.min(100, Math.max(0, Math.round(rms * 380)));
        smoothedLevel = rawPct > smoothedLevel ? rawPct : Math.round(smoothedLevel * 0.72 + rawPct * 0.28);
        options.onLevel(smoothedLevel);
      }, 45);
    } catch (err) {
      if (stopped) return;
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        options.onError?.('Microphone permission denied. Allow mic access in your browser.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        options.onError?.('No microphone detected on this device.');
      } else {
        options.onError?.(err instanceof Error ? err.message : 'Unable to open microphone.');
      }
    }
  })();

  return {
    stop: () => {
      stopped = true;
      cleanup();
    },
    getStream: () => stream,
  };
}
