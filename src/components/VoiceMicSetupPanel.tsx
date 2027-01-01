import { useEffect, useState } from 'react';
import { Mic, RefreshCw, Trash2 } from 'lucide-react';
import {
  listAudioInputDevices,
  subscribeAudioDeviceChanges,
  type AudioInputDeviceInfo,
} from '../utils/audioDevices';
import {
  clearLocalVoiceTemplates,
  countTemplatesByCommand,
  loadLocalVoiceTemplates,
  LOCAL_VOICE_COMMAND_SPECS,
  type LocalVoiceCommandId,
  type LocalVoiceTemplate,
} from '../utils/localVoiceTrainer';
import type { VoiceEngineMode } from '../utils/appSettings';
import type { VoiceControlLocale } from '../utils/voiceCommands';

interface VoiceMicSetupPanelProps {
  selectedMicId: string;
  locale: VoiceControlLocale;
  engineMode: VoiceEngineMode;
  micLevel: number;
  micActiveLabel?: string;
  micFellBack?: boolean;
  isListening?: boolean;
  trainingCommandId?: LocalVoiceCommandId | null;
  trainingNotice?: string | null;
  onSelectMic: (deviceId: string) => void;
  onSelectLocale: (locale: VoiceControlLocale) => void;
  onSelectEngineMode: (mode: VoiceEngineMode) => void;
  onStartTraining?: (commandId: LocalVoiceCommandId) => void;
  onCancelTraining?: () => void;
  onTemplatesChanged?: (templates: LocalVoiceTemplate[]) => void;
  compact?: boolean;
}

export function VoiceMicSetupPanel({
  selectedMicId,
  locale,
  engineMode,
  micLevel,
  micActiveLabel,
  micFellBack,
  isListening,
  trainingCommandId,
  trainingNotice,
  onSelectMic,
  onSelectLocale,
  onSelectEngineMode,
  onStartTraining,
  onCancelTraining,
  onTemplatesChanged,
  compact = false,
}: VoiceMicSetupPanelProps) {
  const [devices, setDevices] = useState<AudioInputDeviceInfo[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [templates, setTemplates] = useState<LocalVoiceTemplate[]>(() =>
    loadLocalVoiceTemplates(),
  );
  const [showTrainer, setShowTrainer] = useState(
    engineMode === 'hybrid' || engineMode === 'local',
  );

  useEffect(() => {
    setShowTrainer(engineMode === 'hybrid' || engineMode === 'local');
  }, [engineMode]);

  const refreshDevices = async (requestPermission = false) => {
    setLoadingDevices(true);
    setDeviceError(null);
    const { devices: list, permissionError } = await listAudioInputDevices(requestPermission);
    setDevices(list);
    if (permissionError) setDeviceError(permissionError);
    setLoadingDevices(false);
  };

  useEffect(() => {
    void refreshDevices(false);
    return subscribeAudioDeviceChanges(() => {
      void refreshDevices(false);
    });
  }, []);

  useEffect(() => {
    setTemplates(loadLocalVoiceTemplates());
  }, [trainingCommandId]);

  const counts = countTemplatesByCommand(templates);
  const selectedDevice = devices.find((d) => d.deviceId === selectedMicId);
  const isExternalSelected = Boolean(selectedDevice?.isExternal);

  const handleClearAll = () => {
    const next = clearLocalVoiceTemplates();
    setTemplates(next);
    onTemplatesChanged?.(next);
  };

  const handleClearOne = (id: LocalVoiceCommandId) => {
    const next = clearLocalVoiceTemplates(id);
    setTemplates(next);
    onTemplatesChanged?.(next);
  };

  return (
    <div
      className={`rounded-[10px] border border-[#D8D0C2] dark:border-[#302D28] bg-[#FFFFFF] dark:bg-[#121316] ${
        compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'
      }`}
    >
      {/* ROW 1: External Microphone Selector + Live Level Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <Mic className="w-3.5 h-3.5 text-[#32835C] dark:text-[#4BC489] shrink-0" />
          <select
            aria-label="Select microphone input device"
            value={selectedMicId}
            onFocus={() => {
              if (devices.length === 0 || devices.every((d) => d.label.startsWith('Microphone '))) {
                void refreshDevices(true);
              }
            }}
            onChange={(e) => onSelectMic(e.target.value)}
            className="min-w-0 flex-1 px-2.5 py-1.5 text-xs bg-[#F7F4ED] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#32835C]"
          >
            <option value="">System Default Microphone</option>
            {devices
              .filter((d) => !d.isDefault)
              .map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.isExternal ? `[External] ${d.label}` : d.label}
                </option>
              ))}
          </select>
          <button
            type="button"
            onClick={() => void refreshDevices(true)}
            disabled={loadingDevices}
            title="Detect external USB, Bluetooth, and headset microphones"
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold bg-[#F7F4ED] dark:bg-[#161616] hover:bg-[#EDE6D8] dark:hover:bg-[#22201C] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB] disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${loadingDevices ? 'animate-spin' : ''}`} />
            Scan
          </button>
        </div>

        {/* Live Input Level Meter */}
        <div
          className="flex items-center gap-2 min-w-[120px]"
          title={micActiveLabel ? `Active input: ${micActiveLabel}` : 'Microphone input level'}
        >
          <div className="h-2.5 w-24 rounded-full bg-[#E8E2D8] dark:bg-[#242320] overflow-hidden border border-[#D8D0C2]/70 dark:border-[#302D28]">
            <div
              className={`h-full transition-all duration-75 ${
                micLevel > 75
                  ? 'bg-[#C83E35]'
                  : micLevel > 15
                    ? 'bg-[#32835C]'
                    : 'bg-[#9CA3AF]'
              }`}
              style={{ width: `${Math.max(isListening ? 4 : 0, Math.min(100, micLevel))}%` }}
            />
          </div>
          <span className="text-[10px] font-mono-tabular text-[#716D65] dark:text-[#A8A298] w-7 text-right">
            {micLevel}%
          </span>
        </div>
      </div>

      {deviceError && (
        <div className="text-[11px] text-[#C83E35] dark:text-[#F26B61]">{deviceError}</div>
      )}

      {micFellBack && (
        <div className="text-[11px] text-[#9C6C22] dark:text-[#EAB354]">
          Selected external mic disconnected — switched to System Default Microphone.
        </div>
      )}

      {/* ROW 2: Engine Mode + Accent Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#716D65] dark:text-[#A8A298]">
            Engine
          </span>
          {(
            [
              { id: 'offline', label: 'Offline Mic (Free)' },
              { id: 'hybrid', label: 'Hybrid' },
              { id: 'speech', label: 'Browser Speech' },
              { id: 'local', label: 'Trained Only' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                onSelectEngineMode(opt.id);
                if (opt.id === 'hybrid' || opt.id === 'local') setShowTrainer(true);
              }}
              className={`px-2 py-1 text-[11px] font-semibold rounded-[7px] border transition-colors ${
                engineMode === opt.id
                  ? 'bg-[#32835C] text-white border-[#32835C]'
                  : 'bg-[#F7F4ED] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] border-[#D8D0C2] dark:border-[#302D28] hover:bg-[#EDE6D8] dark:hover:bg-[#22201C]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {engineMode !== 'local' && (
            <select
              aria-label="Voice recognition model language"
              value={locale}
              onChange={(e) => onSelectLocale(e.target.value as VoiceControlLocale)}
              className="px-2 py-1 text-[11px] font-mono-tabular bg-[#F7F4ED] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[7px] text-[#27251F] dark:text-[#F5F2EB]"
            >
              <option value="ja-JP">Japanese WKF (Free)</option>
              <option value="en-IN">English IN (Free)</option>
              <option value="en-US">English US (Free)</option>
            </select>
          )}
          {engineMode === 'offline' && (
            <span className="px-2 py-1 text-[10px] font-semibold rounded-[7px] bg-[#32835C]/10 text-[#32835C] dark:text-[#4BC489] border border-[#32835C]/25">
              Zero AI · $0
            </span>
          )}
          {(engineMode === 'hybrid' || engineMode === 'local') && (
            <button
              type="button"
              onClick={() => setShowTrainer((v) => !v)}
              className="px-2 py-1 text-[11px] font-semibold rounded-[7px] border border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
            >
              {showTrainer ? 'Hide Trainer' : `Train Mic (${templates.length})`}
            </button>
          )}
        </div>
      </div>

      {/* Helpful note when using an external mic with browser Speech API */}
      {isExternalSelected && engineMode === 'speech' && (
        <div className="text-[11px] text-[#9C6C22] dark:text-[#EAB354] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/35 rounded-[8px] px-2.5 py-1.5">
          Browser Speech listens to your OS default input. Switch to <strong>Offline Mic (Free)</strong> to stream directly from <strong>{selectedDevice?.label}</strong> with zero AI credits and no training.
        </div>
      )}

      {/* ROW 3: Optional On-Device External Mic Voice Trainer (Zero-Cloud, Offline, ~40ms) */}
      {showTrainer && (
        <div className="pt-2 border-t border-[#E8E2D8] dark:border-[#22201D] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[#27251F] dark:text-[#F5F2EB]">
              1-Tap Local Mic Training ({templates.length} saved)
            </span>
            <div className="flex items-center gap-2">
              {trainingCommandId && onCancelTraining && (
                <button
                  type="button"
                  onClick={onCancelTraining}
                  className="text-[11px] font-semibold text-[#C83E35] dark:text-[#F26B61] hover:underline"
                >
                  Cancel Recording
                </button>
              )}
              {templates.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearAll}
                  className="inline-flex items-center gap-1 text-[11px] text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35] dark:hover:text-[#F26B61]"
                >
                  <Trash2 className="w-3 h-3" />
                  Clear All
                </button>
              )}
            </div>
          </div>

          {!onStartTraining ? (
            <div className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
              Turn on <strong>Voice Mic</strong> in the Kumite Scoreboard to record 1-second samples on this exact microphone.
            </div>
          ) : (
            <>
              <div className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
                {trainingCommandId
                  ? `Speak "${LOCAL_VOICE_COMMAND_SPECS.find((c) => c.id === trainingCommandId)?.label ?? trainingCommandId}" clearly once into the selected mic...`
                  : trainingNotice ||
                    'Click any command, then speak it once into your selected mic. Matches offline in ~40ms.'}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {LOCAL_VOICE_COMMAND_SPECS.map((spec) => {
                  const cnt = counts[spec.id] ?? 0;
                  const isRec = trainingCommandId === spec.id;
                  const sideClass = isRec
                    ? 'bg-[#C83E35] text-white border-[#C83E35] animate-pulse'
                    : spec.group === 'aka'
                      ? cnt > 0
                        ? 'bg-[#C83E35]/15 text-[#C83E35] dark:text-[#F26B61] border-[#C83E35]/50'
                        : 'bg-[#F7F4ED] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] border-[#D8D0C2] dark:border-[#302D28]'
                      : spec.group === 'ao'
                        ? cnt > 0
                          ? 'bg-[#2861CE]/15 text-[#2861CE] dark:text-[#6CA2FF] border-[#2861CE]/50'
                          : 'bg-[#F7F4ED] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] border-[#D8D0C2] dark:border-[#302D28]'
                        : cnt > 0
                          ? 'bg-[#32835C]/15 text-[#32835C] dark:text-[#4BC489] border-[#32835C]/50'
                          : 'bg-[#F7F4ED] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] border-[#D8D0C2] dark:border-[#302D28]';
                  return (
                    <div key={spec.id} className="inline-flex items-center">
                      <button
                        type="button"
                        onClick={() => onStartTraining(spec.id)}
                        className={`px-2 py-1 text-[11px] font-semibold border transition-colors ${
                          cnt > 0 ? 'rounded-l-[7px] border-r-0' : 'rounded-[7px]'
                        } ${sideClass}`}
                        title={`Record ${spec.label} (${cnt}/3 samples)`}
                      >
                        {isRec ? `Rec: ${spec.shortLabel}` : spec.shortLabel}
                        {cnt > 0 && !isRec ? ` (${cnt})` : ''}
                      </button>
                      {cnt > 0 && (
                        <button
                          type="button"
                          onClick={() => handleClearOne(spec.id)}
                          title={`Clear ${spec.label} samples`}
                          className="px-1.5 py-1 text-[10px] border rounded-r-[7px] border-[#D8D0C2] dark:border-[#302D28] bg-[#F7F4ED] dark:bg-[#161616] text-[#716D65] hover:text-[#C83E35]"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
