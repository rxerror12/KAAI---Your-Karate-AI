import { useRef, useState } from 'react';
import { Crown, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import {
  type GalaSponsor,
  type GrandChampionshipConfig,
  saveGrandChampionshipConfig,
} from '../utils/grandChampionship';
import { syncBroadcastSponsors } from '../utils/judgeSync';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';

/**
 * Resize/compress uploaded sponsor logo into a lightweight PNG/WebP data URL
 * so it stays fast in localStorage and syncs reliably to cross-device OBS overlays.
 */
export function compressSponsorLogo(file: File, maxDim = 280): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.onload = () => {
      const rawUrl = String(reader.result ?? '');
      const img = new Image();
      img.onerror = () => resolve(rawUrl);
      img.onload = () => {
        const w = img.naturalWidth || maxDim;
        const h = img.naturalHeight || maxDim;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawUrl);
          return;
        }
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        // Preserve transparency with PNG for small logos; fall back to WebP if huge
        let out = canvas.toDataURL('image/png');
        if (out.length > 90_000) {
          out = canvas.toDataURL('image/webp', 0.85);
        }
        resolve(out);
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

interface SponsorManagerPanelProps {
  config: GrandChampionshipConfig;
  tournamentId?: string | null;
  onConfigChange: (next: GrandChampionshipConfig) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
  compact?: boolean;
}

export function SponsorManagerPanel({
  config,
  tournamentId,
  onConfigChange,
  onNotify,
  compact = false,
}: SponsorManagerPanelProps) {
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [accentColor, setAccentColor] = useState('#D4AF37');
  const [logoDataUrl, setLogoDataUrl] = useState<string | undefined>(undefined);
  const [processingLogo, setProcessingLogo] = useState(false);

  function persistSponsors(nextSponsors: GalaSponsor[]) {
    const nextConfig: GrandChampionshipConfig = { ...config, sponsors: nextSponsors };
    saveGrandChampionshipConfig(nextConfig, tournamentId);
    onConfigChange(nextConfig);

    // Push live to OBS Broadcast Overlay / Director Program channel (local + MySQL cloud)
    const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
    const activeTournamentId = tournamentId || getActiveCloudTournamentId();
    void syncBroadcastSponsors(ownerUid, activeTournamentId, nextSponsors);
  }

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setProcessingLogo(true);
    try {
      const optimized = await compressSponsorLogo(file);
      setLogoDataUrl(optimized);
      onNotify('Sponsor logo ready (optimized for OBS & posters).', 'success');
    } catch {
      onNotify('Could not load sponsor logo image.', 'error');
    } finally {
      setProcessingLogo(false);
      e.target.value = '';
    }
  }

  function handleAddSponsor() {
    const trimmed = name.trim();
    if (!trimmed) {
      onNotify('Enter a sponsor or partner name.', 'error');
      return;
    }
    const next: GalaSponsor = {
      id: `sp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      tagline: tagline.trim() || undefined,
      accentColor,
      logoDataUrl,
    };
    persistSponsors([...config.sponsors, next]);
    setName('');
    setTagline('');
    setLogoDataUrl(undefined);
    onNotify(`Added sponsor "${trimmed}" — synced to posters & OBS overlay.`, 'success');
  }

  function handleRemoveSponsor(id: string) {
    persistSponsors(config.sponsors.filter((s) => s.id !== id));
    onNotify('Sponsor removed.', 'info');
  }

  return (
    <div className={compact ? 'space-y-4 text-xs' : 'grid lg:grid-cols-12 gap-6 items-start'}>
      <div
        className={`${compact ? '' : 'lg:col-span-5'} rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4 sm:p-5 space-y-3 text-xs`}
      >
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37]" />
          <h3 className="text-sm font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
            Add Sponsor / Partner
          </h3>
        </div>
        <p className="text-[#716D65] dark:text-[#A8A298] leading-relaxed">
          One list powers your <strong>OBS live corner bug</strong>, <strong>full-screen sponsor stingers</strong>, <strong>Social Studio posters</strong>, and <strong>Grand Championship banner</strong>.
        </p>

        <div>
          <label className="block font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
            Sponsor Name
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Bushido Martial Gear"
            className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB]"
          />
        </div>

        <div>
          <label className="block font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
            Tagline (Optional)
          </label>
          <input
            type="text"
            value={tagline}
            onChange={(e) => setTagline(e.target.value)}
            placeholder="Official Championship Partner"
            className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB]"
          />
        </div>

        <div className="flex items-center gap-3">
          <div>
            <label className="block font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
              Accent
            </label>
            <input
              type="color"
              value={accentColor}
              onChange={(e) => setAccentColor(e.target.value)}
              className="h-9 w-12 rounded border border-[#D8D0C2] bg-transparent cursor-pointer"
            />
          </div>
          <div className="flex-1">
            <label className="block font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
              Logo PNG / JPG (Optional)
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={processingLogo}
                onClick={() => logoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] font-semibold hover:border-[#D4AF37]"
              >
                <Upload className="w-3.5 h-3.5" />
                {processingLogo ? 'Optimizing...' : logoDataUrl ? 'Change Logo' : 'Upload Logo'}
              </button>
              {logoDataUrl && (
                <img
                  src={logoDataUrl}
                  alt="Sponsor preview"
                  className="w-9 h-9 rounded object-contain bg-white p-0.5 border border-[#E8E2D8]"
                />
              )}
              <input
                ref={logoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleLogoUpload(e)}
              />
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleAddSponsor}
          className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] font-bold hover:opacity-95"
        >
          <Plus className="w-4 h-4" />
          Add Sponsor
        </button>
      </div>

      <div className={compact ? 'space-y-2' : 'lg:col-span-7 space-y-3'}>
        <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#716D65] dark:text-[#A8A298]">
          <span>Configured Sponsors ({config.sponsors.length})</span>
          <span className="text-[#8A692B] dark:text-[#D4AF37]">Auto-synced to OBS &amp; Posters</span>
        </div>

        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] divide-y divide-[#EEE9E0] dark:divide-[#262A33] max-h-[300px] overflow-y-auto">
          {config.sponsors.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#716D65] dark:text-[#A8A298]">
              <Crown className="w-5 h-5 mx-auto mb-1.5 text-[#D4AF37] opacity-70" />
              No sponsors yet. Add your first partner to show it in posters, OBS overlays, and stingers.
            </div>
          ) : (
            config.sponsors.map((sp) => (
              <div key={sp.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-3 min-w-0">
                  {sp.logoDataUrl ? (
                    <img
                      src={sp.logoDataUrl}
                      alt={sp.name}
                      className="w-9 h-9 rounded-lg object-contain bg-white p-0.5 border border-[#E8E2D8] shrink-0"
                    />
                  ) : (
                    <span
                      className="w-9 h-9 rounded-lg shrink-0 flex items-center justify-center font-black text-[#0C0D10]"
                      style={{ backgroundColor: sp.accentColor || '#D4AF37' }}
                    >
                      {sp.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="font-bold text-[#27251F] dark:text-[#F5F2EB] truncate">
                      {sp.name}
                    </div>
                    {sp.tagline && (
                      <div className="text-[#716D65] dark:text-[#A8A298] truncate">{sp.tagline}</div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveSponsor(sp.id)}
                  className="p-1.5 rounded-lg text-[#716D65] hover:text-[#C83E35]"
                  title="Remove Sponsor"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

interface SponsorManagerModalProps {
  open: boolean;
  config: GrandChampionshipConfig;
  tournamentId?: string | null;
  onConfigChange: (next: GrandChampionshipConfig) => void;
  onClose: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function SponsorManagerModal({
  open,
  config,
  tournamentId,
  onConfigChange,
  onClose,
  onNotify,
}: SponsorManagerModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Manage Sponsors & Broadcast Partners"
    >
      <div className="w-full max-w-xl rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#EEE9E0] dark:border-[#1F232B] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#F5F0E5] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] flex items-center justify-center">
              <Crown className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37]" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Sponsors &amp; Broadcast Partners
              </h2>
              <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
                Synced live to OBS Overlay, Stingers, Posters &amp; Grand Championship
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sponsors modal"
            className="p-1.5 rounded-lg text-[#716D65] dark:text-[#9CA3AF] hover:bg-[#F1EDE4] dark:hover:bg-[#1C1F26]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 max-h-[80vh] overflow-y-auto">
          <SponsorManagerPanel
            config={config}
            tournamentId={tournamentId}
            onConfigChange={onConfigChange}
            onNotify={onNotify}
            compact
          />
          <div className="mt-4 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-[10px] text-xs font-bold bg-[#27251F] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10]"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
