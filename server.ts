import 'dotenv/config';
import express from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { WebSocket, WebSocketServer } from 'ws';
import {
  bulkCreateAthletes,
  clearAllAthletes,
  clearAllDivisions,
  clearBrackets,
  createAthlete,
  createDivision,
  deleteAthlete,
  deleteDivision,
  deleteKataPoolEntry,
  generateBrackets,
  getAgeCutoffDate,
  getFullState,
  getSecurityStatus,
  getServerStats,
  loadWkfDivisions,
  manualEditBout,
  recordBoutWinner,
  recordKataScores,
  recoverTatamiManagerPassword,
  resetBout,
  restoreFullState,
  saveKataPoolEntry,
  setAgeCutoffDate,
  setBracketKataMode,
  setBracketTatami,
  setSecurityPasswords,
  toggleAthleteCheckIn,
  updateAthlete,
  updateBoutScoreboardState,
  updateBracketPodiumOverrides,
  updateDivision,
  verifyDualPasswords,
} from './server/db.ts';
import type {
  AthleteDiscipline,
  BoutSide,
  BoutSignOff,
  BoutStatus,
  BoutTimelineEntry,
  BulkAthleteInput,
  CoachRequest,
  CoachRequestStatus,
  CoachRequestType,
  DivisionDiscipline,
  Gender,
  JudgeConsensusEvent,
  JudgeHanteiVote,
  JudgeKataInput,
  JudgePointTap,
  JudgePointValue,
  JudgeRuntimeConfig,
  JudgeSlot,
  KataJudgingMode,
  ManualBoutEditPayload,
  PodiumSlots,
  TournamentState,
} from './src/types.ts';

import {
  AI_LIMITS,
  buildSafeColumnMapperPayload,
  buildSafeCommentaryPrompt,
  createRateLimiter,
  logEvent,
  MetricsTracker,
  type RequestWithId,
  securityHeadersMiddleware,
  validateImageDataUrl,
  verifyOptionalBearerToken,
  withTimeout,
} from './server/hardening.ts';
import { smartMapSpreadsheetColumns } from './src/utils/excelImportMapper.ts';

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const PORT = Number(process.env.PORT) || 3000;

  const coachWss = new WebSocketServer({ noServer: true });
  const judgeWss = new WebSocketServer({ noServer: true });
  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = (request.url || '').split('?')[0];
    if (pathname === '/ws/coach') {
      coachWss.handleUpgrade(request, socket, head, (ws) => {
        coachWss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/judge') {
      judgeWss.handleUpgrade(request, socket, head, (ws) => {
        judgeWss.emit('connection', ws, request);
      });
    }
  });

  const metrics = new MetricsTracker();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);

  // Request ID + structured request logging & latency monitoring
  app.use((req: RequestWithId, res, next) => {
    const incomingId = typeof req.headers['x-request-id'] === 'string' ? req.headers['x-request-id'].slice(0, 64) : '';
    const requestId = incomingId || crypto.randomBytes(8).toString('hex');
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      metrics.recordRequest(durationMs, res.statusCode);
      if (req.originalUrl.startsWith('/api/')) {
        logEvent(res.statusCode >= 500 ? 'error' : 'info', 'http_request', {
          requestId,
          method: req.method,
          path: req.originalUrl.split('?')[0],
          status: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
        });
      }
    });
    next();
  });

  // Safe CORS handling (allowlists CORS_ALLOWED_ORIGINS when set; avoids blind wildcard on authenticated routes)
  const configuredOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      const host = req.headers['x-forwarded-host'] || req.headers.host || '';
      const sameOrigin =
        typeof host === 'string' && host.length > 0 && origin.endsWith(`://${host}`);
      const isAllowed =
        configuredOrigins.length > 0
          ? configuredOrigins.includes(origin) || sameOrigin
          : sameOrigin || /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/.test(origin);
      if (isAllowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, X-Request-Id');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  // Sliding-window rate limiting
  const apiRateLimiter = createRateLimiter(
    { windowMs: 60_000, max: 240, keyPrefix: 'api' },
    () => metrics.recordRateLimited(),
  );
  const aiRateLimiter = createRateLimiter(
    { windowMs: 60_000, max: 20, keyPrefix: 'ai' },
    () => metrics.recordRateLimited(),
  );
  const authRateLimiter = createRateLimiter(
    { windowMs: 60_000, max: 15, keyPrefix: 'auth' },
    () => metrics.recordRateLimited(),
  );
  app.use('/api', apiRateLimiter);
  app.use('/api/ai', aiRateLimiter);
  app.use('/api/security', authRateLimiter);
  app.use('/api/auth', authRateLimiter);

  app.use(express.json({ limit: '5mb' }));

  function getLanUrls(): string[] {
    const interfaces = os.networkInterfaces();
    const privateLan: string[] = [];
    const otherIpv4: string[] = [];
    for (const [ifName, entries] of Object.entries(interfaces)) {
      if (!entries) continue;
      for (const info of entries) {
        if (info.family !== 'IPv4' || info.internal) continue;
        const addr = info.address;
        const url = `http://${addr}:${PORT}`;
        const lowerName = ifName.toLowerCase();
        const isWifiOrLan =
          addr.startsWith('192.168.') ||
          addr.startsWith('10.') ||
          /^172\.(1[6-9]|2\d|3[01])\./.test(addr);
        if (
          isWifiOrLan &&
          !lowerName.includes('docker') &&
          !lowerName.includes('veth') &&
          !lowerName.includes('wsl')
        ) {
          if (lowerName.includes('wi-fi') || lowerName.includes('wifi') || lowerName.includes('wlan')) {
            privateLan.unshift(url);
          } else {
            privateLan.push(url);
          }
        } else {
          otherIpv4.push(url);
        }
      }
    }
    return Array.from(new Set([...privateLan, ...otherIpv4]));
  }

  function isPrivateOrLocalHost(hostHeader: string): boolean {
    const hostname = hostHeader.split(':')[0].toLowerCase().replace(/^\[|\]$/g, '');
    return (
      !hostname ||
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '0.0.0.0' ||
      hostname === '::1' ||
      hostname.startsWith('192.168.') ||
      hostname.startsWith('10.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) ||
      hostname.endsWith('.local')
    );
  }

  function detectRequestPublicUrl(req: express.Request): string | null {
    const envPublic = process.env.PUBLIC_URL?.trim().replace(/\/+$/, '');
    if (envPublic) return envPublic;

    const fwdHost = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim();
    const rawHost = fwdHost || req.headers.host || '';
    if (!rawHost || isPrivateOrLocalHost(rawHost)) return null;

    const fwdProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
    const proto = fwdProto || (req.secure ? 'https' : 'https');
    return `${proto}://${rawHost}`.replace(/\/+$/, '');
  }

  // ==================== PUBLIC INTERNET TUNNEL (CLOUDFLARE QUICK TUNNEL) ====================
  let activeTunnelProc: ChildProcess | null = null;
  let activeTunnelUrl: string | null = null;
  let tunnelStatus: 'idle' | 'starting' | 'online' | 'error' = 'idle';
  let tunnelError: string | null = null;
  let pendingTunnelStart: Promise<string> | null = null;

  function getCachedCloudflaredPath(): string {
    const binDir = path.resolve(process.cwd(), 'data', 'bin');
    const exeName = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
    return path.join(binDir, exeName);
  }

  async function resolveCloudflaredBinary(): Promise<string> {
    // 1. Check if cloudflared is already on system PATH
    try {
      await promisify(execFile)('cloudflared', ['--version'], { timeout: 4000 });
      return 'cloudflared';
    } catch {
      // Not on PATH
    }

    // 2. Check cached binary
    const cached = getCachedCloudflaredPath();
    if (fs.existsSync(cached)) {
      return cached;
    }

    // 3. Auto-download official cloudflared binary for Windows / Linux / macOS
    const binDir = path.dirname(cached);
    if (!fs.existsSync(binDir)) {
      fs.mkdirSync(binDir, { recursive: true });
    }

    let downloadUrl = '';
    let isTgz = false;
    if (process.platform === 'win32') {
      downloadUrl =
        process.arch === 'arm64'
          ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-arm64.exe'
          : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';
    } else if (process.platform === 'linux') {
      downloadUrl =
        process.arch === 'arm64'
          ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-arm64'
          : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64';
    } else if (process.platform === 'darwin') {
      isTgz = true;
      downloadUrl =
        process.arch === 'arm64'
          ? 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz'
          : 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz';
    } else {
      throw new Error(`Unsupported OS for auto-tunnel: ${process.platform}`);
    }

    const res = await fetch(downloadUrl, { redirect: 'follow' });
    if (!res.ok) {
      throw new Error(`Failed to download cloudflared (${res.status}).`);
    }
    const buf = Buffer.from(await res.arrayBuffer());

    if (isTgz) {
      const tgzPath = path.join(binDir, 'cloudflared.tgz');
      await fs.promises.writeFile(tgzPath, buf);
      await promisify(execFile)('tar', ['-xzf', tgzPath, '-C', binDir], { timeout: 15000 });
      await fs.promises.unlink(tgzPath).catch(() => {});
    } else {
      await fs.promises.writeFile(cached, buf);
    }

    if (process.platform !== 'win32') {
      await fs.promises.chmod(cached, 0o755);
    }
    return cached;
  }

  function stopPublicTunnel(): void {
    if (activeTunnelProc) {
      try {
        activeTunnelProc.kill('SIGTERM');
      } catch {
        // ignore
      }
      activeTunnelProc = null;
    }
    activeTunnelUrl = null;
    tunnelStatus = 'idle';
    tunnelError = null;
    pendingTunnelStart = null;
  }

  async function startPublicTunnel(): Promise<string> {
    if (activeTunnelUrl && activeTunnelProc && tunnelStatus === 'online') {
      return activeTunnelUrl;
    }
    if (pendingTunnelStart) {
      return pendingTunnelStart;
    }

    tunnelStatus = 'starting';
    tunnelError = null;

    pendingTunnelStart = (async () => {
      try {
        const bin = await resolveCloudflaredBinary();
        return await new Promise<string>((resolve, reject) => {
          let settled = false;
          const proc = spawn(
            bin,
            ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`],
            { stdio: ['ignore', 'pipe', 'pipe'] },
          );
          activeTunnelProc = proc;

          const timeout = setTimeout(() => {
            if (!settled) {
              settled = true;
              stopPublicTunnel();
              tunnelStatus = 'error';
              tunnelError = 'Timed out waiting for public internet URL.';
              reject(new Error(tunnelError));
            }
          }, 25000);

          const handleOutput = (chunk: Buffer) => {
            const text = chunk.toString('utf8');
            const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
            if (match && !settled) {
              settled = true;
              clearTimeout(timeout);
              activeTunnelUrl = match[0];
              tunnelStatus = 'online';
              tunnelError = null;
              resolve(match[0]);
            }
          };

          proc.stdout?.on('data', handleOutput);
          proc.stderr?.on('data', handleOutput);

          proc.on('error', (err) => {
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              activeTunnelProc = null;
              tunnelStatus = 'error';
              tunnelError = err.message;
              reject(err);
            }
          });

          proc.on('exit', (code) => {
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              activeTunnelProc = null;
              tunnelStatus = 'error';
              tunnelError = `Public tunnel exited (code ${code ?? 'unknown'}).`;
              reject(new Error(tunnelError));
            } else {
              activeTunnelProc = null;
              activeTunnelUrl = null;
              tunnelStatus = 'idle';
            }
          });
        });
      } finally {
        pendingTunnelStart = null;
      }
    })();

    return pendingTunnelStart;
  }

  process.on('exit', stopPublicTunnel);
  process.on('SIGINT', () => {
    stopPublicTunnel();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    stopPublicTunnel();
    process.exit(0);
  });

  function buildNetworkPayload(req: express.Request) {
    const lanUrls = getLanUrls();
    const requestPublicUrl = detectRequestPublicUrl(req);
    const publicUrl = activeTunnelUrl || requestPublicUrl || null;
    const mode: 'public' | 'lan' = publicUrl ? 'public' : 'lan';
    const recommendedUrl = publicUrl || lanUrls[0] || null;
    return {
      port: PORT,
      mode,
      publicUrl,
      tunnelUrl: activeTunnelUrl,
      tunnelStatus,
      tunnelError,
      lanUrls,
      urls: Array.from(new Set([...(publicUrl ? [publicUrl] : []), ...lanUrls])),
      recommendedUrl,
    };
  }

  app.get('/api/health', (req, res) => {
    const net = buildNetworkPayload(req);
    let stats = { athletes: 0, brackets: 0, divisions: 0 };
    let dbOk = false;
    try {
      stats = getServerStats();
      dbOk = true;
    } catch (err) {
      logEvent('error', 'health_db_check_failed', {
        requestId: (req as RequestWithId).requestId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    const snap = metrics.snapshot();
    res.status(dbOk ? 200 : 503).json({
      ok: dbOk,
      dbOk,
      mode: net.mode,
      publicUrl: net.publicUrl,
      lanUrls: net.lanUrls,
      stats,
      uptimeSeconds: snap.uptimeSeconds,
      memoryMb: snap.memoryMb,
      aiLiveCommentaryEnabled: process.env.ENABLE_AI_LIVE_COMMENTARY === 'true',
      serverTime: Date.now(),
    });
  });

  app.get('/api/metrics', verifyOptionalBearerToken, (_req, res) => {
    res.json({ ok: true, ...metrics.snapshot() });
  });

  app.get('/api/network-info', (req, res) => {
    res.json(buildNetworkPayload(req));
  });

  app.get('/api/server/public-tunnel/status', (req, res) => {
    res.json(buildNetworkPayload(req));
  });

  app.post('/api/server/public-tunnel/start', async (req, res) => {
    try {
      const url = await startPublicTunnel();
      res.json({ ok: true, url, ...buildNetworkPayload(req) });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start public internet tunnel.';
      res.status(502).json({ ok: false, error: msg, ...buildNetworkPayload(req) });
    }
  });

  app.post('/api/server/public-tunnel/stop', (req, res) => {
    stopPublicTunnel();
    res.json({ ok: true, ...buildNetworkPayload(req) });
  });


  const execFileAsync = promisify(execFile);
  let pendingSingleFileBuild: Promise<string> | null = null;
  let singleFileBuiltThisSession = false;

  async function ensureSingleFileHtml(): Promise<string> {
    const htmlPath = path.resolve(process.cwd(), 'dist-singlefile', 'index.html');
    const shouldUseCached =
      fs.existsSync(htmlPath) &&
      (process.env.NODE_ENV === 'production' || singleFileBuiltThisSession);

    if (shouldUseCached) {
      return fs.promises.readFile(htmlPath, 'utf8');
    }
    if (!pendingSingleFileBuild) {
      const viteBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'vite');
      pendingSingleFileBuild = execFileAsync(
        viteBin,
        ['build', '--config', 'vite.singlefile.config.ts'],
        { cwd: process.cwd(), maxBuffer: 25 * 1024 * 1024 },
      )
        .then(async () => {
          singleFileBuiltThisSession = true;
          return fs.promises.readFile(htmlPath, 'utf8');
        })
        .finally(() => {
          pendingSingleFileBuild = null;
        });
    }
    return pendingSingleFileBuild;
  }

  function injectStateIntoHtml(baseHtml: string, snapshot: TournamentState): string {
    const safeJson = JSON.stringify(snapshot)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    const snapshotId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const scriptTag = `<script id="kaai-embedded-state">window.__KAAI_SNAPSHOT_ID__=${JSON.stringify(
      snapshotId,
    )};window.__KAAI_INITIAL_STATE__=${safeJson};</script>`;

    const slot = '<!-- KAAI_INJECT_STATE -->';
    const slotIdx = baseHtml.indexOf(slot);
    if (slotIdx !== -1) {
      return `${baseHtml.slice(0, slotIdx)}${scriptTag}${baseHtml.slice(slotIdx + slot.length)}`;
    }

    const headCloseIdx = baseHtml.lastIndexOf('</head>');
    if (headCloseIdx !== -1) {
      return `${baseHtml.slice(0, headCloseIdx)}${scriptTag}${baseHtml.slice(headCloseIdx)}`;
    }
    return `${scriptTag}${baseHtml}`;
  }

  app.get('/api/export-html', async (_req, res) => {
    try {
      const baseHtml = await ensureSingleFileHtml();
      const html = injectStateIntoHtml(baseHtml, getFullState());
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="kaai-karate-tournament-manager.html"',
      );
      res.send(html);
    } catch (err) {
      console.error('GET /api/export-html failed:', err);
      res.status(500).json({ error: 'Failed to build standalone HTML export.' });
    }
  });

  app.post('/api/export-html', async (req, res) => {
    try {
      const baseHtml = await ensureSingleFileHtml();
      const bodyState = (req.body as { state?: Partial<TournamentState> } | undefined)?.state;
      const snapshot: TournamentState =
        bodyState &&
        Array.isArray(bodyState.kataDivisions) &&
        Array.isArray(bodyState.kumiteDivisions) &&
        Array.isArray(bodyState.athletes) &&
        Array.isArray(bodyState.brackets)
          ? {
              kataDivisions: bodyState.kataDivisions,
              kumiteDivisions: bodyState.kumiteDivisions,
              athletes: bodyState.athletes,
              brackets: bodyState.brackets,
            }
          : getFullState();
      const html = injectStateIntoHtml(baseHtml, snapshot);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="kaai-karate-tournament-manager.html"',
      );
      res.send(html);
    } catch (err) {
      console.error('POST /api/export-html failed:', err);
      res.status(500).json({ error: 'Failed to build standalone HTML export.' });
    }
  });

  let liveArenaSnapshot: unknown = null;
  let coachRequests: CoachRequest[] = [];

  let judgeConfig: JudgeRuntimeConfig = {
    judgeKeypadsEnabled: false,
    twoSecondSyncRuleEnabled: false,
    syncWindowMs: 2000,
  };
  let judgeTaps: JudgePointTap[] = [];
  let judgeConsensuses: JudgeConsensusEvent[] = [];
  let judgeHanteiVotes: JudgeHanteiVote[] = [];
  let judgeKataInputs: JudgeKataInput[] = [];
  const judgeConsensusCooldown = new Map<string, number>();

  function broadcastCoachEvent(payload: unknown): void {
    const encoded = JSON.stringify(payload);
    for (const client of coachWss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(encoded);
        } catch {
          // Ignore broken client socket
        }
      }
    }
  }

  function broadcastJudgeEvent(payload: unknown): void {
    const encoded = JSON.stringify(payload);
    for (const client of judgeWss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(encoded);
        } catch {
          // Ignore broken client socket
        }
      }
    }
  }

  function pruneStaleJudgeTaps(now = Date.now()): void {
    const cutoff = now - 15000;
    if (judgeTaps.length > 0) {
      judgeTaps = judgeTaps.filter((t) => t.createdAt >= cutoff).slice(0, 200);
    }
    for (const [k, ts] of judgeConsensusCooldown.entries()) {
      if (now - ts > 15000) {
        judgeConsensusCooldown.delete(k);
      }
    }
  }

  coachWss.on('connection', (ws) => {
    try {
      ws.send(
        JSON.stringify({
          event: 'init',
          requests: coachRequests,
          arenaSnapshot: liveArenaSnapshot,
          serverTime: Date.now(),
        }),
      );
    } catch {
      // Ignore send error
    }
  });

  judgeWss.on('connection', (ws) => {
    try {
      pruneStaleJudgeTaps();
      ws.send(
        JSON.stringify({
          event: 'init',
          config: judgeConfig,
          taps: judgeTaps,
          consensuses: judgeConsensuses,
          hanteiVotes: judgeHanteiVotes,
          kataInputs: judgeKataInputs,
          arenaSnapshot: liveArenaSnapshot,
          serverTime: Date.now(),
        }),
      );
    } catch {
      // Ignore send error
    }
  });

  app.get('/api/arena-live', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ snapshot: liveArenaSnapshot });
  });

  app.post('/api/arena-live', (req, res) => {
    if (!req.body || typeof req.body !== 'object') {
      return res.status(400).json({ error: 'Invalid arena payload.' });
    }
    liveArenaSnapshot = req.body;
    broadcastCoachEvent({ event: 'arena_update', arenaSnapshot: liveArenaSnapshot });
    broadcastJudgeEvent({ event: 'arena_update', arenaSnapshot: liveArenaSnapshot });
    res.json({ ok: true });
  });

  // ==================== 5-TABLET CORNER JUDGE KEYPADS & 2-SECOND SYNC RULE ====================
  app.get('/api/judge/state', (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      pruneStaleJudgeTaps();
      const tatamiFilter =
        typeof req.query.tatami === 'string' ? req.query.tatami.trim() : '';
      const boutIdFilter =
        typeof req.query.boutId === 'string' ? req.query.boutId.trim() : '';

      const matchesFilter = (item: { tatami: string; boutId: string | null }) => {
        if (tatamiFilter && item.tatami !== tatamiFilter) return false;
        if (boutIdFilter && item.boutId && item.boutId !== boutIdFilter) return false;
        return true;
      };

      res.json({
        config: judgeConfig,
        taps: judgeTaps.filter(matchesFilter),
        consensuses: judgeConsensuses.filter(matchesFilter),
        hanteiVotes: judgeHanteiVotes.filter(matchesFilter),
        kataInputs: judgeKataInputs.filter(matchesFilter),
        arenaSnapshot: liveArenaSnapshot,
        state: getFullState(),
        serverTime: Date.now(),
      });
    } catch (err) {
      console.error('GET /api/judge/state failed:', err);
      res.status(500).json({ error: 'Failed to load judge keypad state.' });
    }
  });

  app.put('/api/judge/settings', (req, res) => {
    try {
      const body = req.body as Partial<JudgeRuntimeConfig>;
      judgeConfig = {
        judgeKeypadsEnabled:
          typeof body.judgeKeypadsEnabled === 'boolean'
            ? body.judgeKeypadsEnabled
            : judgeConfig.judgeKeypadsEnabled,
        twoSecondSyncRuleEnabled:
          typeof body.twoSecondSyncRuleEnabled === 'boolean'
            ? body.twoSecondSyncRuleEnabled
            : judgeConfig.twoSecondSyncRuleEnabled,
        syncWindowMs:
          typeof body.syncWindowMs === 'number' && body.syncWindowMs >= 500 && body.syncWindowMs <= 5000
            ? Math.round(body.syncWindowMs)
            : judgeConfig.syncWindowMs,
      };
      broadcastJudgeEvent({ event: 'judge_settings_updated', config: judgeConfig });
      res.json({ ok: true, config: judgeConfig });
    } catch (err) {
      console.error('PUT /api/judge/settings failed:', err);
      res.status(500).json({ error: 'Failed to update judge keypad settings.' });
    }
  });

  app.post('/api/judge/tap', (req, res) => {
    try {
      const body = req.body as {
        tatami?: string;
        boutId?: string | null;
        judgeSlot?: number;
        side?: BoutSide;
        points?: number;
      };
      const slot = Number(body.judgeSlot);
      if (![1, 2, 3, 4, 5].includes(slot)) {
        return res.status(400).json({ error: 'Select Judge slot 1-5.' });
      }
      if (body.side !== 'aka' && body.side !== 'ao') {
        return res.status(400).json({ error: 'Invalid corner side.' });
      }
      const pts = Number(body.points);
      if (pts !== 1 && pts !== 2 && pts !== 3) {
        return res.status(400).json({ error: 'Points must be 1, 2, or 3.' });
      }

      const now = Date.now();
      pruneStaleJudgeTaps(now);

      const tatami = (body.tatami ?? '').trim() || 'Tatami 1';
      const boutId =
        typeof body.boutId === 'string' && body.boutId.trim() ? body.boutId.trim() : null;

      const tap: JudgePointTap = {
        id: 'jt_' + crypto.randomBytes(5).toString('hex'),
        tatami,
        boutId,
        judgeSlot: slot as JudgeSlot,
        side: body.side,
        points: pts as JudgePointValue,
        createdAt: now,
        consumedByConsensusId: null,
      };

      judgeTaps = [tap, ...judgeTaps].slice(0, 200);

      let consensus: JudgeConsensusEvent | null = null;
      if (judgeConfig.twoSecondSyncRuleEnabled) {
        const windowMs = judgeConfig.syncWindowMs || 2000;
        const clusterKey = `${tatami}|${boutId ?? ''}|${tap.side}|${tap.points}`;
        const lastConsensusAt = judgeConsensusCooldown.get(clusterKey) ?? 0;

        if (now - lastConsensusAt >= windowMs) {
          const matchingWindowTaps = judgeTaps.filter(
            (t) =>
              !t.consumedByConsensusId &&
              t.tatami === tatami &&
              (t.boutId ?? '') === (boutId ?? '') &&
              t.side === tap.side &&
              t.points === tap.points &&
              now - t.createdAt <= windowMs,
          );

          const distinctSlots = Array.from(
            new Set<JudgeSlot>(matchingWindowTaps.map((t) => t.judgeSlot)),
          ).sort((a, b) => a - b);

          if (distinctSlots.length >= 2) {
            const consensusId = 'jc_' + crypto.randomBytes(5).toString('hex');
            consensus = {
              id: consensusId,
              tatami,
              boutId,
              side: tap.side,
              points: tap.points,
              judgeSlots: distinctSlots,
              triggeredAt: now,
            };
            const consumedIds = new Set(matchingWindowTaps.map((t) => t.id));
            judgeTaps = judgeTaps.map((t) =>
              consumedIds.has(t.id) ? { ...t, consumedByConsensusId: consensusId } : t,
            );
            judgeConsensusCooldown.set(clusterKey, now);
            judgeConsensuses = [consensus, ...judgeConsensuses].slice(0, 50);
          }
        }
      }

      broadcastJudgeEvent({
        event: 'judge_tap',
        tap,
        consensus,
        taps: judgeTaps,
        consensuses: judgeConsensuses,
      });

      res.status(201).json({ ok: true, tap, consensus, config: judgeConfig });
    } catch (err) {
      console.error('POST /api/judge/tap failed:', err);
      res.status(500).json({ error: 'Failed to process judge keypad tap.' });
    }
  });

  app.post('/api/judge/hantei', (req, res) => {
    try {
      const body = req.body as {
        tatami?: string;
        boutId?: string | null;
        judgeSlot?: number;
        side?: BoutSide | null;
      };
      const slot = Number(body.judgeSlot);
      if (![1, 2, 3, 4, 5].includes(slot)) {
        return res.status(400).json({ error: 'Select Judge slot 1-5.' });
      }
      if (body.side !== 'aka' && body.side !== 'ao' && body.side !== null && body.side !== undefined) {
        return res.status(400).json({ error: 'Invalid Hantei side.' });
      }

      const tatami = (body.tatami ?? '').trim() || 'Tatami 1';
      const boutId =
        typeof body.boutId === 'string' && body.boutId.trim() ? body.boutId.trim() : null;
      const keyMatch = (v: JudgeHanteiVote) =>
        v.tatami === tatami && (v.boutId ?? '') === (boutId ?? '') && v.judgeSlot === slot;

      judgeHanteiVotes = judgeHanteiVotes.filter((v) => !keyMatch(v));
      if (body.side === 'aka' || body.side === 'ao') {
        judgeHanteiVotes.push({
          tatami,
          boutId,
          judgeSlot: slot as JudgeSlot,
          side: body.side,
          updatedAt: Date.now(),
        });
      }

      broadcastJudgeEvent({ event: 'judge_hantei_updated', hanteiVotes: judgeHanteiVotes });
      res.json({ ok: true, hanteiVotes: judgeHanteiVotes });
    } catch (err) {
      console.error('POST /api/judge/hantei failed:', err);
      res.status(500).json({ error: 'Failed to record judge Hantei vote.' });
    }
  });

  app.post('/api/judge/kata', (req, res) => {
    try {
      const body = req.body as {
        tatami?: string;
        boutId?: string | null;
        judgeSlot?: number;
        side?: BoutSide;
        score?: number | null;
        flagSide?: BoutSide | null;
      };
      const slot = Number(body.judgeSlot);
      if (![1, 2, 3, 4, 5].includes(slot)) {
        return res.status(400).json({ error: 'Select Judge slot 1-5.' });
      }
      if (body.side !== 'aka' && body.side !== 'ao') {
        return res.status(400).json({ error: 'Invalid Kata side.' });
      }

      const tatami = (body.tatami ?? '').trim() || 'Tatami 1';
      const boutId =
        typeof body.boutId === 'string' && body.boutId.trim() ? body.boutId.trim() : null;

      let cleanScore: number | null = null;
      if (typeof body.score === 'number' && !Number.isNaN(body.score)) {
        cleanScore = Math.round(Math.max(0, Math.min(10, body.score)) * 10) / 10;
      }
      const cleanFlag: BoutSide | null =
        body.flagSide === 'aka' || body.flagSide === 'ao' ? body.flagSide : null;

      const idx = judgeKataInputs.findIndex(
        (k) =>
          k.tatami === tatami &&
          (k.boutId ?? '') === (boutId ?? '') &&
          k.judgeSlot === slot &&
          k.side === body.side,
      );

      const entry: JudgeKataInput = {
        tatami,
        boutId,
        judgeSlot: slot as JudgeSlot,
        side: body.side,
        score: cleanScore,
        flagSide: cleanFlag,
        updatedAt: Date.now(),
      };

      if (idx >= 0) {
        judgeKataInputs = [
          ...judgeKataInputs.slice(0, idx),
          entry,
          ...judgeKataInputs.slice(idx + 1),
        ];
      } else {
        judgeKataInputs = [...judgeKataInputs, entry];
      }

      broadcastJudgeEvent({ event: 'judge_kata_updated', kataInputs: judgeKataInputs });
      res.json({ ok: true, kataInputs: judgeKataInputs });
    } catch (err) {
      console.error('POST /api/judge/kata failed:', err);
      res.status(500).json({ error: 'Failed to record judge Kata score.' });
    }
  });

  app.delete('/api/judge/bout', (req, res) => {
    const boutId = typeof req.query.boutId === 'string' ? req.query.boutId.trim() : '';
    const tatami = typeof req.query.tatami === 'string' ? req.query.tatami.trim() : '';

    if (boutId) {
      judgeTaps = judgeTaps.filter((t) => t.boutId !== boutId);
      judgeConsensuses = judgeConsensuses.filter((c) => c.boutId !== boutId);
      judgeHanteiVotes = judgeHanteiVotes.filter((v) => v.boutId !== boutId);
      judgeKataInputs = judgeKataInputs.filter((k) => k.boutId !== boutId);
    } else if (tatami) {
      judgeTaps = judgeTaps.filter((t) => t.tatami !== tatami);
      judgeConsensuses = judgeConsensuses.filter((c) => c.tatami !== tatami);
      judgeHanteiVotes = judgeHanteiVotes.filter((v) => v.tatami !== tatami);
      judgeKataInputs = judgeKataInputs.filter((k) => k.tatami !== tatami);
    } else {
      judgeTaps = [];
      judgeConsensuses = [];
      judgeHanteiVotes = [];
      judgeKataInputs = [];
    }

    broadcastJudgeEvent({
      event: 'judge_cleared',
      taps: judgeTaps,
      consensuses: judgeConsensuses,
      hanteiVotes: judgeHanteiVotes,
      kataInputs: judgeKataInputs,
    });
    res.json({ ok: true });
  });

  // ==================== COACH QR PHONE COMPANION (REAL-TIME) ====================
  app.get('/api/coach/state', (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const tatamiFilter =
        typeof req.query.tatami === 'string' ? req.query.tatami.trim() : '';
      const filteredRequests = tatamiFilter
        ? coachRequests.filter((r) => r.tatami === tatamiFilter)
        : coachRequests;
      res.json({
        requests: filteredRequests,
        arenaSnapshot: liveArenaSnapshot,
        state: getFullState(),
        serverTime: Date.now(),
      });
    } catch (err) {
      console.error('GET /api/coach/state failed:', err);
      res.status(500).json({ error: 'Failed to load coach companion state.' });
    }
  });

  app.post('/api/coach/requests', (req, res) => {
    try {
      const body = req.body as {
        tatami?: string;
        boutId?: string | null;
        boutNumber?: number | null;
        divisionName?: string | null;
        side?: BoutSide;
        type?: CoachRequestType;
        coachName?: string;
        dojo?: string;
        note?: string;
      };

      if (body.side !== 'aka' && body.side !== 'ao') {
        return res.status(400).json({ error: 'Select AKA or AO corner.' });
      }
      if (
        body.type !== 'vr' &&
        body.type !== 'medical' &&
        body.type !== 'kiken' &&
        body.type !== 'note'
      ) {
        return res.status(400).json({ error: 'Invalid coach request type.' });
      }

      const tatami = (body.tatami ?? '').trim() || 'Tatami 1';
      const boutId = typeof body.boutId === 'string' && body.boutId.trim() ? body.boutId.trim() : null;

      if (body.type === 'vr' && boutId) {
        const dup = coachRequests.find(
          (r) =>
            r.status === 'pending' &&
            r.type === 'vr' &&
            r.boutId === boutId &&
            r.side === body.side,
        );
        if (dup) {
          return res.status(409).json({
            error: 'A Video Review request for this corner is already pending at the table.',
          });
        }
      }

      const created: CoachRequest = {
        id: 'cr_' + crypto.randomBytes(5).toString('hex'),
        tatami,
        boutId,
        boutNumber: typeof body.boutNumber === 'number' ? body.boutNumber : null,
        divisionName:
          typeof body.divisionName === 'string' && body.divisionName.trim()
            ? body.divisionName.trim()
            : null,
        side: body.side,
        type: body.type,
        coachName: (body.coachName ?? '').trim() || `${body.side.toUpperCase()} Coach`,
        dojo: (body.dojo ?? '').trim(),
        note: (body.note ?? '').trim(),
        status: 'pending',
        resolutionNote: null,
        createdAt: Date.now(),
        resolvedAt: null,
      };

      coachRequests = [created, ...coachRequests].slice(0, 100);
      broadcastCoachEvent({
        event: 'coach_request_created',
        request: created,
        requests: coachRequests,
      });
      res.status(201).json({ ok: true, request: created });
    } catch (err) {
      console.error('POST /api/coach/requests failed:', err);
      res.status(500).json({ error: 'Failed to submit coach request.' });
    }
  });

  app.patch('/api/coach/requests/:id', (req, res) => {
    try {
      const body = req.body as {
        status?: CoachRequestStatus;
        resolutionNote?: string | null;
      };
      if (
        body.status !== 'accepted' &&
        body.status !== 'rejected' &&
        body.status !== 'dismissed'
      ) {
        return res.status(400).json({ error: 'Invalid status update.' });
      }

      const idx = coachRequests.findIndex((r) => r.id === req.params.id);
      if (idx === -1) {
        return res.status(404).json({ error: 'Coach request not found.' });
      }

      const updated: CoachRequest = {
        ...coachRequests[idx],
        status: body.status,
        resolutionNote:
          typeof body.resolutionNote === 'string'
            ? body.resolutionNote.trim()
            : coachRequests[idx].resolutionNote ?? null,
        resolvedAt: Date.now(),
      };
      coachRequests = [
        ...coachRequests.slice(0, idx),
        updated,
        ...coachRequests.slice(idx + 1),
      ];

      broadcastCoachEvent({
        event: 'coach_request_updated',
        request: updated,
        requests: coachRequests,
      });
      res.json({ ok: true, request: updated });
    } catch (err) {
      console.error('PATCH /api/coach/requests/:id failed:', err);
      res.status(500).json({ error: 'Failed to update coach request.' });
    }
  });

  app.delete('/api/coach/requests', (req, res) => {
    const clearAll = req.query.all === '1';
    coachRequests = clearAll ? [] : coachRequests.filter((r) => r.status === 'pending');
    broadcastCoachEvent({ event: 'coach_requests_cleared', requests: coachRequests });
    res.json({ ok: true, requests: coachRequests });
  });

  app.get('/api/state', (_req, res) => {
    try {
      res.json(getFullState());
    } catch (err) {
      console.error('GET /api/state failed:', err);
      res.status(500).json({ error: 'Failed to load tournament state.' });
    }
  });

  app.post('/api/state/restore', (req, res) => {
    try {
      const incoming = req.body as Partial<TournamentState>;
      if (
        !Array.isArray(incoming.kataDivisions) ||
        !Array.isArray(incoming.kumiteDivisions) ||
        !Array.isArray(incoming.athletes) ||
        !Array.isArray(incoming.brackets)
      ) {
        return res.status(400).json({ error: 'Invalid tournament state snapshot.' });
      }
      const restored = restoreFullState({
        kataDivisions: incoming.kataDivisions,
        kumiteDivisions: incoming.kumiteDivisions,
        athletes: incoming.athletes,
        brackets: incoming.brackets,
        ageCutoffDate: typeof incoming.ageCutoffDate === 'string' ? incoming.ageCutoffDate : undefined,
      });
      res.json({ state: restored });
    } catch (err) {
      console.error('POST /api/state/restore failed:', err);
      res.status(500).json({ error: 'Failed to restore tournament state.' });
    }
  });

  app.get('/api/settings/cutoff-date', (_req, res) => {
    try {
      res.json({ ageCutoffDate: getAgeCutoffDate() });
    } catch (err) {
      console.error('GET /api/settings/cutoff-date failed:', err);
      res.status(500).json({ error: 'Failed to read age cut-off date.' });
    }
  });

  app.put('/api/settings/cutoff-date', (req, res) => {
    try {
      const body = req.body as { ageCutoffDate?: string };
      const raw = typeof body.ageCutoffDate === 'string' ? body.ageCutoffDate.trim() : '';
      if (raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
      }
      const saved = setAgeCutoffDate(raw);
      res.json({ ok: true, ageCutoffDate: saved, state: getFullState() });
    } catch (err) {
      console.error('PUT /api/settings/cutoff-date failed:', err);
      res.status(500).json({ error: 'Failed to update age cut-off date.' });
    }
  });

  // ==================== DIVISIONS ====================
  app.post('/api/divisions', (req, res) => {
    try {
      const { discipline, name, gender, minAge, maxAge, maxWeight } = req.body as {
        discipline?: DivisionDiscipline;
        name?: string;
        gender?: Gender;
        minAge?: number;
        maxAge?: number;
        maxWeight?: number;
      };
      if (
        (discipline !== 'kata' && discipline !== 'kumite') ||
        !name?.trim() ||
        (gender !== 'Male' && gender !== 'Female') ||
        typeof minAge !== 'number' ||
        typeof maxAge !== 'number'
      ) {
        return res.status(400).json({ error: 'Invalid division payload.' });
      }
      const division = createDivision({
        discipline,
        name: name.trim(),
        gender,
        minAge,
        maxAge,
        maxWeight: Number(maxWeight) || 0,
      });
      res.status(201).json({ division, state: getFullState() });
    } catch (err) {
      console.error('POST /api/divisions failed:', err);
      res.status(500).json({ error: 'Failed to create division.' });
    }
  });

  app.put('/api/divisions/:id', (req, res) => {
    try {
      const { id } = req.params;
      const { discipline, name, gender, minAge, maxAge, maxWeight } = req.body as {
        discipline?: DivisionDiscipline;
        name?: string;
        gender?: Gender;
        minAge?: number;
        maxAge?: number;
        maxWeight?: number;
      };
      if (
        (discipline !== 'kata' && discipline !== 'kumite') ||
        !name?.trim() ||
        (gender !== 'Male' && gender !== 'Female') ||
        typeof minAge !== 'number' ||
        typeof maxAge !== 'number'
      ) {
        return res.status(400).json({ error: 'Invalid division payload.' });
      }
      const division = updateDivision(id, {
        discipline,
        name: name.trim(),
        gender,
        minAge,
        maxAge,
        maxWeight: Number(maxWeight) || 0,
      });
      if (!division) {
        return res.status(404).json({ error: 'Division not found.' });
      }
      res.json({ division, state: getFullState() });
    } catch (err) {
      console.error('PUT /api/divisions/:id failed:', err);
      res.status(500).json({ error: 'Failed to update division.' });
    }
  });

  app.delete('/api/divisions/:id', (req, res) => {
    try {
      const deleted = deleteDivision(req.params.id);
      if (!deleted) {
        return res.status(404).json({ error: 'Division not found.' });
      }
      res.json({ state: getFullState() });
    } catch (err) {
      console.error('DELETE /api/divisions/:id failed:', err);
      res.status(500).json({ error: 'Failed to delete division.' });
    }
  });

  app.post('/api/divisions/load-wkf', (req, res) => {
    try {
      const replace = Boolean((req.body as { replace?: boolean } | undefined)?.replace);
      loadWkfDivisions(replace);
      res.json({ state: getFullState() });
    } catch (err) {
      console.error('POST /api/divisions/load-wkf failed:', err);
      res.status(500).json({ error: 'Failed to load WKF divisions.' });
    }
  });

  app.delete('/api/divisions', (_req, res) => {
    try {
      clearAllDivisions();
      res.json({ state: getFullState() });
    } catch (err) {
      console.error('DELETE /api/divisions failed:', err);
      res.status(500).json({ error: 'Failed to clear divisions.' });
    }
  });

  // ==================== ATHLETES ====================
  app.post('/api/athletes', (req, res) => {
    try {
      const { name, dob, gender, weight, dojo, discipline } = req.body as Partial<BulkAthleteInput>;
      if (
        !name?.trim() ||
        !dob ||
        (gender !== 'Male' && gender !== 'Female') ||
        typeof weight !== 'number' ||
        Number.isNaN(weight) ||
        !dojo?.trim() ||
        (discipline !== 'Kata' && discipline !== 'Kumite' && discipline !== 'Both')
      ) {
        return res.status(400).json({ error: 'Invalid athlete fields.' });
      }
      const athlete = createAthlete({
        name: name.trim(),
        dob,
        gender,
        weight,
        dojo: dojo.trim(),
        discipline: discipline as AthleteDiscipline,
      });
      res.status(201).json({ athlete, state: getFullState() });
    } catch (err) {
      console.error('POST /api/athletes failed:', err);
      res.status(500).json({ error: 'Failed to add athlete.' });
    }
  });

  app.put('/api/athletes/:id', (req, res) => {
    try {
      const { name, dob, gender, weight, dojo, discipline } = req.body as Partial<BulkAthleteInput>;
      if (
        !name?.trim() ||
        !dob ||
        (gender !== 'Male' && gender !== 'Female') ||
        typeof weight !== 'number' ||
        Number.isNaN(weight) ||
        !dojo?.trim() ||
        (discipline !== 'Kata' && discipline !== 'Kumite' && discipline !== 'Both')
      ) {
        return res.status(400).json({ error: 'Invalid athlete fields.' });
      }
      const athlete = updateAthlete(req.params.id, {
        name: name.trim(),
        dob,
        gender,
        weight,
        dojo: dojo.trim(),
        discipline: discipline as AthleteDiscipline,
      });
      if (!athlete) {
        return res.status(404).json({ error: 'Athlete not found.' });
      }
      res.json({ athlete, state: getFullState() });
    } catch (err) {
      console.error('PUT /api/athletes/:id failed:', err);
      res.status(500).json({ error: 'Failed to update athlete.' });
    }
  });

  app.post('/api/athletes/bulk', (req, res) => {
    try {
      const { athletes } = req.body as { athletes?: BulkAthleteInput[] };
      if (!Array.isArray(athletes) || athletes.length === 0) {
        return res.status(400).json({ error: 'No valid athletes provided.' });
      }
      const created = bulkCreateAthletes(athletes);
      res.status(201).json({ addedCount: created.length, state: getFullState() });
    } catch (err) {
      console.error('POST /api/athletes/bulk failed:', err);
      res.status(500).json({ error: 'Failed to import athletes.' });
    }
  });

  app.patch('/api/athletes/:id/check-in', (req, res) => {
    try {
      const { checkedIn } = req.body as { checkedIn?: boolean };
      const result = toggleAthleteCheckIn(req.params.id, Boolean(checkedIn));
      if (!result.ok) {
        return res.status(404).json({ error: result.error || 'Athlete not found.' });
      }
      res.json({ ok: true, state: getFullState() });
    } catch (err) {
      console.error('PATCH /api/athletes/:id/check-in failed:', err);
      res.status(500).json({ error: 'Failed to update athlete check-in status.' });
    }
  });

  app.delete('/api/athletes/:id', (req, res) => {
    try {
      const ok = deleteAthlete(req.params.id);
      if (!ok) return res.status(404).json({ error: 'Athlete not found.' });
      res.json({ state: getFullState() });
    } catch (err) {
      console.error('DELETE /api/athletes/:id failed:', err);
      res.status(500).json({ error: 'Failed to delete athlete.' });
    }
  });

  app.delete('/api/athletes', (_req, res) => {
    try {
      clearAllAthletes();
      res.json({ state: getFullState() });
    } catch (err) {
      console.error('DELETE /api/athletes failed:', err);
      res.status(500).json({ error: 'Failed to clear athletes.' });
    }
  });

  // ==================== BRACKETS & BOUTS ====================
  app.post('/api/brackets/generate', (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        defaultKataMode?: KataJudgingMode;
        defaultKumiteDurationSec?: number;
        defaultKumitePointGap?: number;
        sameDojoSeparationEnabled?: boolean;
        repechageEnabled?: boolean;
        categoryRepechageOverrides?: Record<string, boolean>;
        categoryKataModeOverrides?: Record<string, KataJudgingMode>;
      };
      const result = generateBrackets({
        ...body,
        sameDojoSeparationEnabled: Boolean(body.sameDojoSeparationEnabled),
      });
      res.json({ ...result, state: getFullState() });
    } catch (err) {
      console.error('POST /api/brackets/generate failed:', err);
      res.status(500).json({ error: 'Failed to generate brackets.' });
    }
  });

  app.delete('/api/brackets', (_req, res) => {
    try {
      clearBrackets();
      res.json({ state: getFullState() });
    } catch (err) {
      console.error('DELETE /api/brackets failed:', err);
      res.status(500).json({ error: 'Failed to clear brackets.' });
    }
  });

  app.patch('/api/bouts/:id/state', (req, res) => {
    try {
      const patch = req.body as {
        akaScore?: number;
        aoScore?: number;
        akaPenalties?: number;
        aoPenalties?: number;
        akaSenshu?: boolean;
        aoSenshu?: boolean;
        durationSeconds?: number;
        remainingSeconds?: number;
        pointGap?: number;
        atoshiBarakuSeconds?: number;
        tieBreakRound?: number;
        akaIppons?: number;
        aoIppons?: number;
        status?: BoutStatus;
        timeline?: BoutTimelineEntry[];
        officialSignOff?: BoutSignOff | null;
      };
      const ok = updateBoutScoreboardState(req.params.id, patch);
      if (!ok) return res.status(404).json({ error: 'Bout not found.' });
      res.json({ ok: true, state: getFullState() });
    } catch (err) {
      console.error('PATCH /api/bouts/:id/state failed:', err);
      res.status(500).json({ error: 'Failed to update bout state.' });
    }
  });

  app.post('/api/bouts/:id/winner', (req, res) => {
    try {
      const { winnerColor, reason } = req.body as {
        winnerColor?: BoutSide;
        reason?: string;
      };
      if (winnerColor !== 'aka' && winnerColor !== 'ao') {
        return res.status(400).json({ error: 'Invalid winnerColor.' });
      }
      const result = recordBoutWinner(req.params.id, winnerColor, reason || 'Decision');
      if (!result.ok) {
        return res.status(404).json({ error: 'Bout or competitor not found.' });
      }
      res.json({ ...result, state: getFullState() });
    } catch (err) {
      console.error('POST /api/bouts/:id/winner failed:', err);
      res.status(500).json({ error: 'Failed to declare winner.' });
    }
  });

  app.post('/api/bouts/:id/kata-score', (req, res) => {
    try {
      const {
        akaScores,
        aoScores,
        tieBreakRound,
        hanteiWinner,
        judgingSystem,
        flagScores,
        winReason,
      } = req.body as {
        akaScores?: Array<number | null>;
        aoScores?: Array<number | null>;
        tieBreakRound?: number;
        hanteiWinner?: BoutSide;
        judgingSystem?: 'scoring' | 'flags';
        flagScores?: { aka: number; ao: number };
        winReason?: string;
      };
      if (!Array.isArray(akaScores) || !Array.isArray(aoScores)) {
        return res.status(400).json({ error: 'Invalid kata scores payload.' });
      }
      const validHantei =
        hanteiWinner === 'aka' || hanteiWinner === 'ao' ? hanteiWinner : undefined;
      const result = recordKataScores(req.params.id, akaScores, aoScores, {
        tieBreakRound: typeof tieBreakRound === 'number' ? tieBreakRound : undefined,
        hanteiWinner: validHantei,
        judgingSystem: judgingSystem === 'flags' ? 'flags' : 'scoring',
        flagScores:
          flagScores && typeof flagScores.aka === 'number' && typeof flagScores.ao === 'number'
            ? flagScores
            : undefined,
        winReason: typeof winReason === 'string' ? winReason : undefined,
      });
      if (!result.ok) {
        return res.status(result.requiresRound2 ? 409 : 400).json({
          error: result.error || 'Could not record kata scores.',
          requiresRound2: result.requiresRound2,
        });
      }
      res.json({ ...result, state: getFullState() });
    } catch (err) {
      console.error('POST /api/bouts/:id/kata-score failed:', err);
      res.status(500).json({ error: 'Failed to record kata scores.' });
    }
  });

  app.post('/api/bouts/:id/reset', (req, res) => {
    try {
      const ok = resetBout(req.params.id);
      if (!ok) return res.status(404).json({ error: 'Bout not found or cannot be reset.' });
      res.json({ state: getFullState() });
    } catch (err) {
      console.error('POST /api/bouts/:id/reset failed:', err);
      res.status(500).json({ error: 'Failed to reset bout.' });
    }
  });

  // ==================== SECURITY & MANUAL BOUT / PODIUM EDIT ====================
  const handleGetSecurityStatus = (_req: express.Request, res: express.Response) => {
    try {
      res.json(getSecurityStatus());
    } catch (err) {
      console.error('GET /api/security/status failed:', err);
      res.status(500).json({ error: 'Failed to load security status.' });
    }
  };
  app.get('/api/security/status', handleGetSecurityStatus);
  app.get('/api/auth/status', handleGetSecurityStatus);

  const handleSavePasswords = (req: express.Request, res: express.Response) => {
    try {
      const body = req.body as {
        currentTatamiManagerPassword?: string;
        currentOfficialPassword?: string;
        newTatamiManagerPassword?: string;
        newOfficialPassword?: string;
        recoveryQuestion?: string;
        recoveryAnswer?: string;
      };
      if (
        typeof body.newTatamiManagerPassword !== 'string' ||
        typeof body.newOfficialPassword !== 'string'
      ) {
        return res.status(400).json({ error: 'Both new passwords are required.' });
      }
      const result = setSecurityPasswords({
        currentTatamiManagerPassword: body.currentTatamiManagerPassword,
        currentOfficialPassword: body.currentOfficialPassword,
        newTatamiManagerPassword: body.newTatamiManagerPassword,
        newOfficialPassword: body.newOfficialPassword,
        recoveryQuestion:
          typeof body.recoveryQuestion === 'string' ? body.recoveryQuestion : undefined,
        recoveryAnswer: typeof body.recoveryAnswer === 'string' ? body.recoveryAnswer : undefined,
      });
      if (!result.ok || !result.status) {
        return res.status(400).json({ error: result.error || 'Could not update passwords.' });
      }
      res.json({ ...result.status, recoveryCode: result.recoveryCode });
    } catch (err) {
      console.error('POST /api/security/passwords failed:', err);
      res.status(500).json({ error: 'Failed to save security passwords.' });
    }
  };

  app.post('/api/security/passwords', handleSavePasswords);
  app.post('/api/auth/passwords', handleSavePasswords);

  const handleRecoverTm = (req: express.Request, res: express.Response) => {
    try {
      const body = req.body as {
        verificationMethod?: 'code' | 'official';
        recoveryCode?: string;
        officialPassword?: string;
        recoveryAnswer?: string;
        newTatamiManagerPassword?: string;
      };
      if (
        (body.verificationMethod !== 'code' && body.verificationMethod !== 'official') ||
        typeof body.newTatamiManagerPassword !== 'string'
      ) {
        return res.status(400).json({ error: 'Invalid recovery request.' });
      }
      const result = recoverTatamiManagerPassword({
        verificationMethod: body.verificationMethod,
        recoveryCode: typeof body.recoveryCode === 'string' ? body.recoveryCode : undefined,
        officialPassword:
          typeof body.officialPassword === 'string' ? body.officialPassword : undefined,
        recoveryAnswer:
          typeof body.recoveryAnswer === 'string' ? body.recoveryAnswer : undefined,
        newTatamiManagerPassword: body.newTatamiManagerPassword,
      });
      if (!result.ok || !result.status) {
        return res
          .status(401)
          .json({ error: result.error || 'Tatami Manager password recovery failed.' });
      }
      res.json({ ...result.status, recoveryCode: result.recoveryCode });
    } catch (err) {
      console.error('POST /api/security/recover-tatami-manager failed:', err);
      res.status(500).json({ error: 'Failed to recover Tatami Manager password.' });
    }
  };

  app.post('/api/security/recover-tatami-manager', handleRecoverTm);
  app.post('/api/auth/recover-tatami-manager', handleRecoverTm);

  const handleVerifyDual = (req: express.Request, res: express.Response) => {
    try {
      const body = req.body as {
        tatamiManagerPassword?: string;
        officialPassword?: string;
      };
      if (
        typeof body.tatamiManagerPassword !== 'string' ||
        typeof body.officialPassword !== 'string'
      ) {
        return res
          .status(400)
          .json({ error: 'Both Tatami Manager and Official passwords are required.' });
      }
      const auth = verifyDualPasswords(body.tatamiManagerPassword, body.officialPassword);
      if (!auth.ok) {
        return res.status(401).json({ error: auth.error || 'Dual authorization failed.' });
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('POST /api/security/verify failed:', err);
      res.status(500).json({ error: 'Failed to verify authorization.' });
    }
  };

  app.post('/api/security/verify', handleVerifyDual);
  app.post('/api/auth/verify', handleVerifyDual);

  app.post('/api/bouts/:id/manual-edit', (req, res) => {
    try {
      const body = req.body as Partial<ManualBoutEditPayload>;
      if (
        typeof body.tatamiManagerPassword !== 'string' ||
        typeof body.officialPassword !== 'string'
      ) {
        return res
          .status(400)
          .json({ error: 'Both Tatami Manager and Official passwords are required.' });
      }

      const auth = verifyDualPasswords(body.tatamiManagerPassword, body.officialPassword);
      if (!auth.ok) {
        return res.status(401).json({ error: auth.error || 'Dual authorization failed.' });
      }

      const winnerSide =
        body.winnerSide === 'aka' || body.winnerSide === 'ao' || body.winnerSide === 'none'
          ? body.winnerSide
          : 'none';

      const result = manualEditBout(req.params.id, {
        aka: body.aka ?? null,
        ao: body.ao ?? null,
        winnerSide,
        winReason: typeof body.winReason === 'string' ? body.winReason : 'Manual Official Edit',
        akaScore: Number(body.akaScore) || 0,
        aoScore: Number(body.aoScore) || 0,
        akaPenalties: Number(body.akaPenalties) || 0,
        aoPenalties: Number(body.aoPenalties) || 0,
        akaSenshu: Boolean(body.akaSenshu),
        aoSenshu: Boolean(body.aoSenshu),
        akaKataScores: Array.isArray(body.akaKataScores) ? body.akaKataScores : undefined,
        aoKataScores: Array.isArray(body.aoKataScores) ? body.aoKataScores : undefined,
      });

      if (!result.ok) {
        return res.status(400).json({ error: result.error || 'Could not update bout.' });
      }
      res.json({ ok: true, state: getFullState() });
    } catch (err) {
      console.error('POST /api/bouts/:id/manual-edit failed:', err);
      res.status(500).json({ error: 'Failed to manually update bout.' });
    }
  });

  app.post('/api/brackets/:id/podium', (req, res) => {
    try {
      const body = req.body as {
        podiumOverrides?: PodiumSlots | null;
        tatamiManagerPassword?: string;
        officialPassword?: string;
      };
      if (
        typeof body.tatamiManagerPassword !== 'string' ||
        typeof body.officialPassword !== 'string'
      ) {
        return res
          .status(400)
          .json({ error: 'Both Tatami Manager and Official passwords are required.' });
      }
      const auth = verifyDualPasswords(body.tatamiManagerPassword, body.officialPassword);
      if (!auth.ok) {
        return res.status(401).json({ error: auth.error || 'Dual authorization failed.' });
      }

      const ok = updateBracketPodiumOverrides(req.params.id, body.podiumOverrides ?? null);
      if (!ok) {
        return res.status(404).json({ error: 'Bracket not found.' });
      }
      res.json({ ok: true, state: getFullState() });
    } catch (err) {
      console.error('POST /api/brackets/:id/podium failed:', err);
      res.status(500).json({ error: 'Failed to update bracket podium.' });
    }
  });

  app.post('/api/brackets/:id/kata-pool', (req, res) => {
    try {
      const body = req.body as {
        athleteId?: string;
        name?: string;
        dojo?: string;
        judgeScores?: Array<number | null>;
        round2JudgeScores?: Array<number | null>;
      };
      if (
        !body.athleteId?.trim() ||
        !body.name?.trim() ||
        !Array.isArray(body.judgeScores)
      ) {
        return res.status(400).json({ error: 'Invalid Kata pool score payload.' });
      }
      const result = saveKataPoolEntry(req.params.id, {
        athleteId: body.athleteId.trim(),
        name: body.name.trim(),
        dojo: (body.dojo ?? '').trim(),
        judgeScores: body.judgeScores,
        round2JudgeScores: Array.isArray(body.round2JudgeScores)
          ? body.round2JudgeScores
          : undefined,
      });
      if (!result.ok) {
        return res.status(400).json({ error: result.error || 'Could not save Kata pool score.' });
      }
      res.json({ ok: true, state: getFullState() });
    } catch (err) {
      console.error('POST /api/brackets/:id/kata-pool failed:', err);
      res.status(500).json({ error: 'Failed to save Kata pool score.' });
    }
  });

  app.delete('/api/brackets/:id/kata-pool/:athleteId', (req, res) => {
    try {
      const result = deleteKataPoolEntry(req.params.id, req.params.athleteId);
      if (!result.ok) {
        return res.status(404).json({ error: result.error || 'Bracket not found.' });
      }
      res.json({ ok: true, state: getFullState() });
    } catch (err) {
      console.error('DELETE /api/brackets/:id/kata-pool/:athleteId failed:', err);
      res.status(500).json({ error: 'Failed to delete Kata pool score.' });
    }
  });

  app.patch('/api/brackets/:id/kata-mode', (req, res) => {
    try {
      const { kataMode } = req.body as { kataMode?: KataJudgingMode };
      if (kataMode !== 'pool' && kataMode !== 'points' && kataMode !== 'flags') {
        return res.status(400).json({ error: 'Invalid Kata judging mode.' });
      }
      const result = setBracketKataMode(req.params.id, kataMode);
      if (!result.ok) {
        return res.status(400).json({ error: result.error || 'Could not update Kata mode.' });
      }
      res.json({ ok: true, state: getFullState() });
    } catch (err) {
      console.error('PATCH /api/brackets/:id/kata-mode failed:', err);
      res.status(500).json({ error: 'Failed to update Kata mode.' });
    }
  });

  app.patch('/api/brackets/:id/tatami', (req, res) => {
    try {
      const { tatami } = req.body as { tatami?: string | null };
      const result = setBracketTatami(req.params.id, tatami ?? null);
      if (!result.ok) {
        return res.status(404).json({ error: result.error || 'Bracket not found.' });
      }
      res.json({ ok: true, state: getFullState() });
    } catch (err) {
      console.error('PATCH /api/brackets/:id/tatami failed:', err);
      res.status(500).json({ error: 'Failed to assign Tatami mat.' });
    }
  });

  // ==================== FREE OFFLINE VOSK JAPANESE MODEL CACHE (ZERO AI / ZERO CREDITS) ====================
  const voskCacheDir = path.join(os.tmpdir(), 'kaai-vosk-models');
  const voskJaTarPath = path.join(voskCacheDir, 'vosk-model-small-ja-0.22.tar.gz');
  let voskJaBuildPromise: Promise<string> | null = null;

  const ensureVoskJaTarGz = async (): Promise<string> => {
    if (fs.existsSync(voskJaTarPath) && fs.statSync(voskJaTarPath).size > 1_000_000) {
      return voskJaTarPath;
    }
    if (voskJaBuildPromise) return voskJaBuildPromise;
    voskJaBuildPromise = (async () => {
      fs.mkdirSync(voskCacheDir, { recursive: true });
      const workDir = path.join(voskCacheDir, `build-${Date.now()}`);
      const zipPath = path.join(workDir, 'model.zip');
      const tmpTarPath = path.join(voskCacheDir, `ja-${Date.now()}.tar.gz`);
      try {
        fs.mkdirSync(workDir, { recursive: true });
        const resp = await fetch('https://alphacephei.com/vosk/models/vosk-model-small-ja-0.22.zip');
        if (!resp.ok) {
          throw new Error(`Failed to fetch Vosk Japanese model (HTTP ${resp.status}).`);
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        fs.writeFileSync(zipPath, buf);
        await execFileAsync('unzip', ['-q', zipPath, '-d', workDir]);
        const extractedDir = path.join(workDir, 'vosk-model-small-ja-0.22');
        const targetDir = path.join(workDir, 'model');
        fs.renameSync(extractedDir, targetDir);
        await execFileAsync('tar', ['-czf', tmpTarPath, '-C', workDir, 'model']);
        fs.renameSync(tmpTarPath, voskJaTarPath);
        return voskJaTarPath;
      } finally {
        try {
          fs.rmSync(workDir, { recursive: true, force: true });
        } catch {
          // ignore
        }
        try {
          if (fs.existsSync(tmpTarPath)) fs.rmSync(tmpTarPath, { force: true });
        } catch {
          // ignore
        }
      }
    })();
    try {
      return await voskJaBuildPromise;
    } finally {
      voskJaBuildPromise = null;
    }
  };

  app.get('/api/voice/model/ja.tar.gz', async (_req, res) => {
    try {
      const filePath = await ensureVoskJaTarGz();
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.sendFile(filePath);
    } catch (err) {
      logEvent('error', 'vosk_ja_model_failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      res.status(502).json({ error: 'Offline Japanese voice model unavailable.' });
    }
  });

  // ==================== AI SPREADSHEET COLUMN MAPPER ====================
  app.post('/api/ai/map-columns', verifyOptionalBearerToken, async (req: RequestWithId, res) => {
    try {
      const { headers, sampleRows } = (req.body ?? {}) as {
        headers?: unknown;
        sampleRows?: unknown;
      };

      if (!Array.isArray(headers) || headers.length === 0) {
        return res.status(400).json({ error: 'Spreadsheet headers are required.' });
      }

      const safe = buildSafeColumnMapperPayload(headers, sampleRows);
      if (safe.headers.length === 0) {
        return res.status(400).json({ error: 'No valid spreadsheet headers provided.' });
      }
      if (safe.injectionDetected) {
        logEvent('warn', 'ai_prompt_injection_detected', {
          requestId: req.requestId,
          route: '/api/ai/map-columns',
        });
      }

      const buildDeterministicFallback = () => {
        const mapped = smartMapSpreadsheetColumns(safe.headers, safe.samples);
        return {
          name: mapped.mapping.name ?? null,
          dob: mapped.mapping.dob ?? null,
          weight: mapped.mapping.weight ?? null,
          gender: mapped.mapping.gender ?? null,
          dojo: mapped.mapping.dojo ?? null,
          discipline: mapped.mapping.discipline ?? null,
        };
      };

      const apiKey = process.env.GEMINI_API_KEY?.trim();
      if (!apiKey) {
        metrics.recordAiRequest(true);
        return res.json({ mapping: buildDeterministicFallback(), source: 'fallback' });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const response = await withTimeout(
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: safe.prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING, nullable: true },
                dob: { type: Type.STRING, nullable: true },
                weight: { type: Type.STRING, nullable: true },
                gender: { type: Type.STRING, nullable: true },
                dojo: { type: Type.STRING, nullable: true },
                discipline: { type: Type.STRING, nullable: true },
              },
              required: ['name', 'dob', 'weight', 'gender', 'dojo', 'discipline'],
            },
          },
        }),
        AI_LIMITS.MODEL_TIMEOUT_MS,
        'Gemini column mapping',
      );

      const parsed = JSON.parse(response.text || '{}') as Record<string, string | null>;
      const validHeaderSet = new Set(safe.headers);
      const sanitize = (v: unknown) =>
        typeof v === 'string' && validHeaderSet.has(v) ? v : null;

      metrics.recordAiRequest(false);
      res.json({
        source: 'gemini',
        mapping: {
          name: sanitize(parsed.name),
          dob: sanitize(parsed.dob),
          weight: sanitize(parsed.weight),
          gender: sanitize(parsed.gender),
          dojo: sanitize(parsed.dojo),
          discipline: sanitize(parsed.discipline),
        },
      });
    } catch (err) {
      metrics.recordAiRequest(true);
      logEvent('warn', 'ai_map_columns_fallback', {
        requestId: req.requestId,
        error: err instanceof Error ? err.message : String(err),
      });
      const body = (req.body ?? {}) as { headers?: unknown; sampleRows?: unknown };
      const safe = buildSafeColumnMapperPayload(body.headers, body.sampleRows);
      const mapped = smartMapSpreadsheetColumns(safe.headers, safe.samples);
      res.json({
        source: 'fallback',
        mapping: {
          name: mapped.mapping.name ?? null,
          dob: mapped.mapping.dob ?? null,
          weight: mapped.mapping.weight ?? null,
          gender: mapped.mapping.gender ?? null,
          dojo: mapped.mapping.dojo ?? null,
          discipline: mapped.mapping.discipline ?? null,
        },
      });
    }
  });

  app.post('/api/ai/live-commentary', verifyOptionalBearerToken, async (req: RequestWithId, res) => {
    const { boutContext, imageBase64 } = req.body ?? {};
    const makeFallbackLine = () => {
      const aka = String(boutContext?.akaName || 'Aka').slice(0, 40);
      const ao = String(boutContext?.aoName || 'Ao').slice(0, 40);
      const fallbacks = [
        `Intense tactical exchange between ${aka} and ${ao}! Sharp distance control on the tatami.`,
        `Referees closely watching the clash as ${aka} circles for an opening.`,
        `Fast-paced footwork and feints as the clock ticks down in this critical bout!`,
        `Explosive technique attempt! Both corner coaches shouting tactical cues from the mat side.`,
      ];
      return fallbacks[Math.floor(Math.random() * fallbacks.length)];
    };

    try {
      const enabledByEnv = process.env.ENABLE_AI_LIVE_COMMENTARY === 'true';
      const apiKey = process.env.GEMINI_API_KEY?.trim();

      if (!enabledByEnv || !apiKey) {
        metrics.recordAiRequest(true);
        return res.json({ commentary: makeFallbackLine(), source: 'fallback', timestamp: Date.now() });
      }

      const imageCheck = validateImageDataUrl(imageBase64);
      if (!imageCheck.ok) {
        return res.status(400).json({ error: imageCheck.reason || 'Invalid image payload.' });
      }

      const safe = buildSafeCommentaryPrompt(boutContext);
      if (safe.injectionDetected) {
        logEvent('warn', 'ai_prompt_injection_detected', {
          requestId: req.requestId,
          route: '/api/ai/live-commentary',
        });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const contents: Array<string | { inlineData: { mimeType: string; data: string } }> = [];
      if (imageCheck.mimeType && imageCheck.data) {
        contents.push({
          inlineData: {
            mimeType: imageCheck.mimeType,
            data: imageCheck.data,
          },
        });
      }
      contents.push(safe.prompt);

      const response = await withTimeout(
        ai.models.generateContent({
          model: 'gemini-2.5-flash',
          contents,
        }),
        AI_LIMITS.MODEL_TIMEOUT_MS,
        'Gemini live commentary',
      );

      const text = (response.text || '').trim().slice(0, 240);
      metrics.recordAiRequest(false);
      res.json({
        commentary: text || makeFallbackLine(),
        source: text ? 'gemini' : 'fallback',
        timestamp: Date.now(),
      });
    } catch (err) {
      metrics.recordAiRequest(true);
      logEvent('warn', 'ai_live_commentary_fallback', {
        requestId: req.requestId,
        error: err instanceof Error ? err.message : String(err),
      });
      res.json({
        commentary: makeFallbackLine(),
        source: 'fallback',
        timestamp: Date.now(),
      });
    }
  });

  // Real JSON 404 handler for unknown /api/* routes (must run before Vite/static SPA fallbacks)
  app.use('/api', (req: RequestWithId, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.originalUrl.split('?')[0]}`,
      requestId: req.requestId,
    });
  });

  // Vite middleware in development, static serve in production
  const isProd =
    process.env.NODE_ENV === 'production' ||
    process.env.npm_lifecycle_event === 'start';
  if (!isProd) {
    const disableHmr = process.env.DISABLE_HMR === 'true';
    if (disableHmr) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(`const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function injectQuery(url) {
  return url;
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = process.env.KAAI_DIST_DIR
      ? path.resolve(process.env.KAAI_DIST_DIR)
      : path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          setHeaders: (res, filePath) => {
            if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else if (filePath.endsWith('index.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            } else if (filePath.endsWith('robots.txt') || filePath.endsWith('sitemap.xml')) {
              res.setHeader('Cache-Control', 'public, max-age=3600');
            }
          },
        }),
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  // Global Express 500 error handler (structured logging, never leaks stack traces in production)
  app.use(
    (
      err: unknown,
      req: RequestWithId,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? ((err as { status: number }).status)
          : 500;
      const message = err instanceof Error ? err.message : 'Internal server error.';
      metrics.recordError({
        requestId: req.requestId,
        path: req.originalUrl.split('?')[0],
        status,
        message,
      });
      logEvent('error', 'unhandled_route_error', {
        requestId: req.requestId,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status,
        error: message,
      });
      if (res.headersSent) return;
      res.status(status).json({
        error: status >= 500 && isProd ? 'Internal server error.' : message,
        requestId: req.requestId,
      });
    },
  );

  httpServer.listen(PORT, '0.0.0.0', () => {
    logEvent('info', 'server_started', { port: PORT, env: isProd ? 'production' : 'development' });
  });

  const gracefulShutdown = (signal: string) => {
    logEvent('info', 'server_shutdown_start', { signal });
    httpServer.close(() => {
      logEvent('info', 'server_shutdown_complete', { signal });
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    logEvent('error', 'unhandled_rejection', {
      reason: reason instanceof Error ? reason.message : String(reason),
    });
  });
  process.on('uncaughtException', (err) => {
    logEvent('error', 'uncaught_exception', { error: err.message });
  });
}

startServer().catch((err) => {
  logEvent('error', 'fatal_startup_error', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
