import { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  Check,
  Copy,
  Globe,
  HardDrive,
  Link2,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  Server,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import {
  fetchLanNetworkInfo,
  setStoredQrBaseUrl,
  type LanNetworkInfo,
} from '../utils/athleteStats';
import {
  getJoinedRemoteServerUrl,
  getSavedServers,
  pingServer,
  removeServerEntry,
  resolveApiUrl,
  saveServerEntry,
  setActiveServerUrl,
  type SavedServerEntry,
  type ServerPingResult,
} from '../utils/serverEndpoint';

interface ServerHubModalProps {
  open: boolean;
  onClose: () => void;
  onServerChanged: () => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function ServerHubModal({
  open,
  onClose,
  onServerChanged,
  onNotify,
}: ServerHubModalProps) {
  const [tab, setTab] = useState<'host' | 'join'>('host');
  const [networkInfo, setNetworkInfo] = useState<LanNetworkInfo | null>(null);
  const [loadingNet, setLoadingNet] = useState(false);
  const [togglingTunnel, setTogglingTunnel] = useState(false);
  const [tunnelError, setTunnelError] = useState<string | null>(null);
  const [qrTargetMode, setQrTargetMode] = useState<'public' | 'lan'>('public');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const [joinedRemote, setJoinedRemote] = useState<string | null>(() =>
    getJoinedRemoteServerUrl(),
  );
  const [savedServers, setSavedServers] = useState<SavedServerEntry[]>(() => getSavedServers());
  const [serverInput, setServerInput] = useState('');
  const [serverNameInput, setServerNameInput] = useState('');
  const [pingResult, setPingResult] = useState<ServerPingResult | null>(null);
  const [pinging, setPinging] = useState(false);
  const [joining, setJoining] = useState(false);
  const [savedPings, setSavedPings] = useState<Record<string, ServerPingResult>>({});

  const refreshNetworkInfo = useCallback(async () => {
    setLoadingNet(true);
    try {
      const info = await fetchLanNetworkInfo();
      setNetworkInfo(info);
      if (info?.publicUrl) {
        setQrTargetMode('public');
      } else if (info?.lanUrls?.length) {
        setQrTargetMode('lan');
      }
      if (info?.tunnelError) {
        setTunnelError(info.tunnelError);
      }
    } finally {
      setLoadingNet(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setJoinedRemote(getJoinedRemoteServerUrl());
    setSavedServers(getSavedServers());
    setTunnelError(null);
    void refreshNetworkInfo();
  }, [open, refreshNetworkInfo]);

  const activeShareUrl = useMemo(() => {
    if (qrTargetMode === 'public' && networkInfo?.publicUrl) {
      return networkInfo.publicUrl;
    }
    if (networkInfo?.lanUrls && networkInfo.lanUrls.length > 0) {
      return networkInfo.lanUrls[0];
    }
    return networkInfo?.publicUrl || networkInfo?.recommendedUrl || '';
  }, [networkInfo, qrTargetMode]);

  const joinInviteUrl = useMemo(() => {
    if (!activeShareUrl) return '';
    try {
      const u = new URL(activeShareUrl);
      u.searchParams.set('server', activeShareUrl);
      return u.toString();
    } catch {
      return activeShareUrl;
    }
  }, [activeShareUrl]);

  useEffect(() => {
    if (!open || !joinInviteUrl) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(joinInviteUrl, {
      width: 360,
      margin: 2,
      color: { dark: '#0B1120', light: '#FFFFFF' },
      errorCorrectionLevel: 'M',
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));
  }, [open, joinInviteUrl]);

  if (!open) return null;

  async function handleCopy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      onNotify('Server address copied to clipboard.', 'success');
      window.setTimeout(() => setCopiedUrl(null), 2200);
    } catch {
      onNotify('Could not copy address.', 'error');
    }
  }

  async function handleStartPublicTunnel() {
    setTogglingTunnel(true);
    setTunnelError(null);
    try {
      const res = await fetch(resolveApiUrl('/api/server/public-tunnel/start'), {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as LanNetworkInfo & {
        ok?: boolean;
        url?: string;
        error?: string;
      };
      if (!res.ok || !data.url) {
        const msg = data.error || 'Could not open public internet server.';
        setTunnelError(msg);
        onNotify(msg, 'error');
        return;
      }
      setNetworkInfo(data);
      setQrTargetMode('public');
      setStoredQrBaseUrl(data.url);
      onNotify('Server is now open to the public internet.', 'success');
    } catch {
      const msg = 'Failed to reach local server to start public access.';
      setTunnelError(msg);
      onNotify(msg, 'error');
    } finally {
      setTogglingTunnel(false);
    }
  }

  async function handleStopPublicTunnel() {
    setTogglingTunnel(true);
    setTunnelError(null);
    try {
      const res = await fetch(resolveApiUrl('/api/server/public-tunnel/stop'), {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as LanNetworkInfo;
      setNetworkInfo(data);
      setQrTargetMode('lan');
      onNotify('Public internet access closed. Switched to LAN mode.', 'info');
    } catch {
      onNotify('Could not stop public access.', 'error');
    } finally {
      setTogglingTunnel(false);
    }
  }

  async function handlePingDirect() {
    if (!serverInput.trim()) return;
    setPinging(true);
    try {
      const res = await pingServer(serverInput);
      setPingResult(res);
    } finally {
      setPinging(false);
    }
  }

  async function handleJoinServer(urlToJoin: string, customName?: string) {
    const clean = urlToJoin.trim();
    if (!clean) return;
    setJoining(true);
    try {
      const ping = await pingServer(clean);
      setPingResult(ping);
      if (!ping.online) {
        onNotify(ping.error || 'Server is offline or unreachable.', 'error');
        return;
      }
      const normalized = setActiveServerUrl(ping.url);
      const effectiveUrl = normalized || ping.url;
      saveServerEntry(customName || new URL(effectiveUrl).host, effectiveUrl);
      setStoredQrBaseUrl(effectiveUrl);
      setJoinedRemote(getJoinedRemoteServerUrl());
      setSavedServers(getSavedServers());
      await onServerChanged();
      onNotify(`Joined server ${effectiveUrl} (${ping.latencyMs ?? 0} ms).`, 'success');
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to join server.', 'error');
    } finally {
      setJoining(false);
    }
  }

  async function handleDisconnectRemote() {
    setJoining(true);
    try {
      setActiveServerUrl(null);
      if (typeof window !== 'undefined' && window.location.protocol !== 'file:') {
        setStoredQrBaseUrl(window.location.origin);
      }
      setJoinedRemote(null);
      await onServerChanged();
      await refreshNetworkInfo();
      onNotify('Switched back to this device’s server.', 'info');
    } finally {
      setJoining(false);
    }
  }

  async function handlePingSaved(entry: SavedServerEntry) {
    const res = await pingServer(entry.url);
    setSavedPings((prev) => ({ ...prev, [entry.id]: res }));
  }

  function handleDeleteSaved(id: string) {
    setSavedServers(removeServerEntry(id));
  }

  const isPublicMode = Boolean(networkInfo?.publicUrl);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="server-hub-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-[#0B1120] border border-slate-700/80 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between gap-4 bg-[#0F1624]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center">
              <Server className="w-4 h-4 text-emerald-400" />
            </div>
            <div>
              <h3 id="server-hub-title" className="text-base font-extrabold text-white">
                Multiplayer Server Hub
              </h3>
              <p className="text-xs text-slate-400">
                Host on the public internet or local LAN, or join a remote tournament server
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* MODE TABS */}
        <div className="px-6 pt-3 border-b border-slate-800 flex items-center justify-between gap-4 bg-[#0B1120]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('host')}
              className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-colors flex items-center gap-2 ${
                tab === 'host'
                  ? 'border-emerald-400 text-emerald-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Host Server (Public / LAN)
            </button>
            <button
              type="button"
              onClick={() => setTab('join')}
              className={`px-4 py-2.5 text-xs font-bold border-b-2 transition-colors flex items-center gap-2 ${
                tab === 'join'
                  ? 'border-blue-400 text-blue-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              Join Server (Direct Connect)
            </button>
          </div>

          <div className="pb-2">
            {joinedRemote ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-blue-500/15 border border-blue-500/40 text-[11px] font-bold text-blue-300">
                <Activity className="w-3 h-3" />
                Client Connected
              </span>
            ) : isPublicMode ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-[11px] font-bold text-emerald-300">
                <Globe className="w-3 h-3" />
                Public Internet
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/40 text-[11px] font-bold text-amber-300">
                <Wifi className="w-3 h-3" />
                LAN Only
              </span>
            )}
          </div>
        </div>

        {/* BODY */}
        <div className="p-6 overflow-y-auto scrollbar-thin space-y-5 text-xs">
          {joinedRemote && (
            <div className="rounded-xl bg-blue-950/40 border border-blue-700/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-bold text-blue-200">
                  Connected to Remote Server: <span className="font-mono-tabular">{joinedRemote}</span>
                </div>
                <div className="text-[11px] text-blue-300/80 mt-0.5">
                  All brackets, check-ins, scoreboards, and keypads sync directly with this server.
                </div>
              </div>
              <button
                type="button"
                disabled={joining}
                onClick={() => void handleDisconnectRemote()}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-bold whitespace-nowrap"
              >
                Use This Device&apos;s Server
              </button>
            </div>
          )}

          {tab === 'host' && (
            <div className="space-y-5">
              {/* PUBLIC INTERNET CARD */}
              <div className="rounded-xl bg-[#0F1624] border border-slate-800 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Globe className="w-4 h-4 text-emerald-400" />
                      <h4 className="text-sm font-bold text-white">Public Internet Access</h4>
                    </div>
                    <p className="text-slate-400 mt-1">
                      Anyone on any internet network (4G/5G, home Wi-Fi, another city) can join using the public address below.
                    </p>
                  </div>

                  {!joinedRemote && (
                    networkInfo?.tunnelUrl ? (
                      <button
                        type="button"
                        disabled={togglingTunnel}
                        onClick={() => void handleStopPublicTunnel()}
                        className="px-3.5 py-2 rounded-lg bg-rose-950/70 hover:bg-rose-900/80 border border-rose-700 text-rose-200 font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        {togglingTunnel ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Power className="w-3.5 h-3.5" />
                        )}
                        Close Public Access
                      </button>
                    ) : !networkInfo?.publicUrl ? (
                      <button
                        type="button"
                        disabled={togglingTunnel}
                        onClick={() => void handleStartPublicTunnel()}
                        className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        {togglingTunnel ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Globe className="w-3.5 h-3.5" />
                        )}
                        {togglingTunnel ? 'Opening Public URL...' : 'Open to Public Internet'}
                      </button>
                    ) : null
                  )}
                </div>

                {tunnelError && (
                  <div className="rounded-lg bg-rose-950/60 border border-rose-800 px-3 py-2 text-rose-200">
                    {tunnelError}
                  </div>
                )}

                {networkInfo?.publicUrl ? (
                  <div className="flex items-center gap-2 bg-slate-950 border border-emerald-700/60 rounded-lg px-3 py-2">
                    <span className="font-mono-tabular font-bold text-emerald-300 truncate flex-1">
                      {networkInfo.publicUrl}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(networkInfo.publicUrl!)}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      {copiedUrl === networkInfo.publicUrl ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedUrl === networkInfo.publicUrl ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-400 bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2">
                    No public internet address active yet. Click <strong className="text-slate-200">Open to Public Internet</strong> or deploy this app with Docker to a cloud server/custom domain.
                  </div>
                )}
              </div>

              {/* LAN WI-FI ADDRESSES + SHARE QR */}
              <div className="grid md:grid-cols-2 gap-4">
                <div className="rounded-xl bg-[#0F1624] border border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Wifi className="w-4 h-4 text-amber-400" />
                      <h4 className="text-sm font-bold text-white">LAN Server Addresses</h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => void refreshNetworkInfo()}
                      className="p-1 text-slate-400 hover:text-white rounded"
                      title="Refresh network addresses"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingNet ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                  <p className="text-slate-400">
                    Use these addresses for offline venue Wi-Fi when devices are on the same router or hotspot.
                  </p>

                  {networkInfo?.lanUrls && networkInfo.lanUrls.length > 0 ? (
                    <div className="space-y-2">
                      {networkInfo.lanUrls.map((url) => (
                        <div
                          key={url}
                          className="flex items-center justify-between gap-2 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2"
                        >
                          <span className="font-mono-tabular text-amber-300 font-semibold truncate">
                            {url}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopy(url)}
                            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold shrink-0"
                          >
                            {copiedUrl === url ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-500">
                      No local LAN IP detected (or running inside a cloud container).
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-[#0F1624] border border-slate-800 p-4 flex flex-col items-center justify-between gap-3 text-center">
                  <div className="w-full flex items-center justify-between">
                    <span className="font-bold text-white">Quick Join QR</span>
                    <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-lg p-0.5">
                      <button
                        type="button"
                        disabled={!networkInfo?.publicUrl}
                        onClick={() => setQrTargetMode('public')}
                        className={`px-2 py-1 rounded text-[11px] font-bold transition-colors ${
                          qrTargetMode === 'public' && networkInfo?.publicUrl
                            ? 'bg-emerald-500 text-slate-950'
                            : 'text-slate-400 disabled:opacity-40'
                        }`}
                      >
                        Internet
                      </button>
                      <button
                        type="button"
                        disabled={!networkInfo?.lanUrls?.length}
                        onClick={() => setQrTargetMode('lan')}
                        className={`px-2 py-1 rounded text-[11px] font-bold transition-colors ${
                          qrTargetMode === 'lan'
                            ? 'bg-amber-400 text-slate-950'
                            : 'text-slate-400 disabled:opacity-40'
                        }`}
                      >
                        LAN
                      </button>
                    </div>
                  </div>

                  {qrDataUrl ? (
                    <div className="p-2.5 bg-white rounded-xl border-2 border-slate-700">
                      <img src={qrDataUrl} alt="Join Server QR" className="w-36 h-36" />
                    </div>
                  ) : (
                    <div className="w-36 h-36 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-center text-slate-500">
                      No active URL
                    </div>
                  )}

                  <div className="text-[11px] text-slate-400 truncate max-w-full">
                    {activeShareUrl || 'Start server or open Public Internet to share'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'join' && (
            <div className="space-y-5">
              {/* DIRECT CONNECT */}
              <div className="rounded-xl bg-[#0F1624] border border-slate-800 p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-blue-400" />
                  <h4 className="text-sm font-bold text-white">Direct Connect to a Server</h4>
                </div>
                <p className="text-slate-400">
                  Paste any KAAI Server Address (a <span className="font-mono-tabular text-slate-300">trycloudflare.com</span> link, custom domain, or <span className="font-mono-tabular text-slate-300">192.168.x.x:3000</span> LAN IP).
                </p>

                <div className="grid sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={serverNameInput}
                    onChange={(e) => setServerNameInput(e.target.value)}
                    placeholder="Server label (optional)"
                    className="px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                  <input
                    type="text"
                    value={serverInput}
                    onChange={(e) => {
                      setServerInput(e.target.value);
                      setPingResult(null);
                    }}
                    placeholder="https://your-server.trycloudflare.com or 192.168.1.5:3000"
                    className="sm:col-span-2 px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-blue-500"
                  />
                </div>

                {pingResult && (
                  <div
                    className={`rounded-lg px-3 py-2 border flex flex-wrap items-center justify-between gap-2 ${
                      pingResult.online
                        ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                        : 'bg-rose-950/40 border-rose-800 text-rose-200'
                    }`}
                  >
                    {pingResult.online ? (
                      <>
                        <span className="font-bold">
                          Online · {pingResult.mode === 'public' ? 'Public Internet' : 'LAN'} ·{' '}
                          {pingResult.stats?.athletes ?? 0} athletes ·{' '}
                          {pingResult.stats?.brackets ?? 0} brackets
                        </span>
                        <span className="font-mono-tabular font-extrabold text-emerald-300">
                          {pingResult.latencyMs} ms
                        </span>
                      </>
                    ) : (
                      <span>{pingResult.error}</span>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={pinging || !serverInput.trim()}
                    onClick={() => void handlePingDirect()}
                    className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-200 font-bold inline-flex items-center gap-1.5"
                  >
                    {pinging ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Activity className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                    Test Ping
                  </button>

                  <button
                    type="button"
                    disabled={joining || !serverInput.trim()}
                    onClick={() => void handleJoinServer(serverInput, serverNameInput)}
                    className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-extrabold inline-flex items-center gap-1.5"
                  >
                    {joining ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                    Join Server
                  </button>
                </div>
              </div>

              {/* SAVED SERVERS */}
              <div className="rounded-xl bg-[#0F1624] border border-slate-800 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-slate-300" />
                    <h4 className="text-sm font-bold text-white">Saved Servers</h4>
                  </div>
                  <span className="text-[11px] text-slate-400 font-mono-tabular">
                    {savedServers.length} saved
                  </span>
                </div>

                {savedServers.length === 0 ? (
                  <div className="text-slate-500 py-4 text-center border border-dashed border-slate-800 rounded-lg">
                    No saved remote servers yet. Connect to a server above to save it here.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {savedServers.map((srv) => {
                      const p = savedPings[srv.id];
                      const isActive = joinedRemote === srv.url;
                      return (
                        <div
                          key={srv.id}
                          className={`rounded-lg border p-3 flex flex-wrap items-center justify-between gap-3 ${
                            isActive
                              ? 'bg-blue-950/30 border-blue-600/70'
                              : 'bg-slate-950/80 border-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-white flex items-center gap-2">
                              <span className="truncate">{srv.name}</span>
                              {isActive && (
                                <span className="px-1.5 py-0.5 rounded bg-blue-600/30 text-blue-200 text-[10px] font-extrabold uppercase">
                                  Connected
                                </span>
                              )}
                              {p && (
                                <span
                                  className={`text-[10px] font-mono-tabular font-bold ${
                                    p.online ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  {p.online ? `${p.latencyMs} ms` : 'Offline'}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono-tabular text-slate-400 truncate">
                              {srv.url}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handlePingSaved(srv)}
                              className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold"
                              title="Ping server"
                            >
                              Ping
                            </button>
                            {!isActive && (
                              <button
                                type="button"
                                disabled={joining}
                                onClick={() => void handleJoinServer(srv.url, srv.name)}
                                className="px-3 py-1.5 rounded bg-blue-600 hover:bg-blue-500 text-white font-bold"
                              >
                                Join
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteSaved(srv.id)}
                              className="p-1.5 rounded text-slate-500 hover:text-rose-400"
                              title="Remove saved server"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
