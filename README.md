# KAAI PRO – Tournament Command

WKF karate tournament management platform for divisions, athlete registration and Excel import, single-elimination brackets with repechage, Kata pool/1v1 scoring, remote mobile Judge QR pads, live tatami scoreboards, and public medal/results sharing.

## Architecture

- **Frontend (`src/`)**: React 19 + TypeScript + Vite + Tailwind CSS v4.
  - Organizer workspace syncs directly with **Cloud Firestore** under `users/{uid}/tournaments/{tournamentId}` (subcollections: `divisions`, `athletes`, `brackets`, `judgeScores`, `activeMatSessions`, `snapshots`).
  - Remote Judge QR pads (`?judge=1&owner=<uid>&tournament=<id>&mat=<n>&judgeId=<1..5>`) communicate directly with Firestore using real-time `onSnapshot` listeners and per-judge documents to prevent overwrites.
  - Public results links (`?publicResults=1&owner=<uid>&tournament=<id>`) load read-only directly from Firestore without signing in.
  - Authentication supports email/password, phone-number/password (mapped internally to `@phone.kaai.local`), email verification links, password reset emails, and in-app account & cloud data deletion.
- **Optional Express Backend (`server.ts`, `server/`)**:
  - Serves Vite dev middleware in development or built static files (`dist/`) with cache headers in production.
  - Provides hardened health/metrics endpoints (`GET /api/health`, `GET /api/metrics`), JSON 404 responses for unknown `/api/*` routes, structured JSON logging with secret redaction, IP rate limiting, security headers, CORS allowlisting, and guarded AI proxy routes (`/api/ai/map-columns`, `/api/ai/live-commentary`).
  - `POST /api/ai/live-commentary` is **disabled by default** (`ENABLE_AI_LIVE_COMMENTARY=false`) to prevent accidental Gemini API spend.

## Local Development

```bash
npm install
cp .env.example .env
npm run dev
```

The server runs on port `3000`.

## Environment Variables

For **Firebase Hosting**, no `.env` keys are required — the frontend uses the public config bundled in `firebase-applet-config.json`.

If running the separate Express backend (`server.ts`) with AI routes, the only key in `.env.example` is:

| Variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Optional server-side key for AI column mapping / commentary (never commit real secrets) |

## Testing, Safety Evals & Audits

```bash
npm run lint              # TypeScript type-check
npx eslint firestore.rules
npm run test:unit         # Core helpers, 2s judge sync, Kata scoring, mapper, metrics
npm run test:regression   # 2s expiry edge cases, tie-breakers, normalization
npm run test:evals        # Prompt-injection checks, payload/image limits, fallback accuracy
npm run test:smoke        # Security headers, rate limiter (429), auth middleware, log redaction
npm test                  # Run all four suites
npm run db:verify-restore # Isolated SQLite backup + SHA-256 + integrity_check restore test
npm run audit             # Production dependency audit (npm audit --omit=dev)
npm run build             # Production Vite + single-file builds
```

CI runs automatically on pushes and pull requests to `main` and `staging` via `.github/workflows/ci.yml`.

## Backups & Restore

- **SQLite (optional local server mode)**:
  - Run `npm run db:backup` to create a timestamped backup with SHA-256 manifest and automatic retention pruning.
  - Run `npm run db:verify-restore` to test backup integrity and row-count restoration in an isolated temporary directory.
- **Cloud Firestore (primary cloud database)**:
  - Enable scheduled daily backups in **Google Cloud Console → Firestore → Backups / Import & Export** to a dedicated Cloud Storage bucket.
  - Periodically restore an export into a staging database/project to verify recoverability.

## Rollback Plan

1. **Firebase Hosting**: Open Firebase Console → Hosting → Release history and click **Roll back** on the last known-good release.
2. **Git / CI**: Revert the offending commit on `main` (`git revert <sha>`) and push to redeploy through CI.
3. **Firestore Rules**: Keep previous `firestore.rules` revisions in Git; restore and redeploy with `firebase deploy --only firestore:rules`.
4. **Feature kill-switch**: Keep `ENABLE_AI_LIVE_COMMENTARY="false"` in production to immediately stop commentary API traffic without a code deploy.

## Production Checklist (External Dashboard Tasks)

These items must be configured outside the repository in your hosting, DNS, and cloud consoles:

- **Staging environment**: Create a second Firebase project or Hosting preview channel (`firebase hosting:channel:deploy staging`) and deploy the `staging` branch before promoting to `main`.
- **Custom domain & SSL**: Connect your domain in Firebase Hosting → Add custom domain; SSL certificates provision automatically after DNS verification.
- **Email authentication (SPF / DKIM / DMARC)**: In Firebase Console → Authentication → Templates, configure your custom sender domain and add the provided SPF, DKIM, and DMARC TXT records at your DNS provider.
- **Spend caps & billing alerts**: Configure Google Cloud Budget alerts (e.g., 50% / 80% / 100%) and Gemini API quota caps in Google Cloud Console.
- **Uptime & alerting**: Point an external uptime monitor (e.g., UptimeRobot / Cloud Monitoring) at `GET /api/health` (for server deployments) and your Firebase Hosting URL. Alert on non-200 responses or rising `errorCount` / `latency.p95Ms` from `GET /api/metrics`.
- **Key rotation**: If any API key or token is ever exposed, rotate it immediately in Google Cloud Console / Firebase Console and update deployment secrets.
- **Privacy policy & Terms**: Publish your organization's Privacy Policy and Terms of Service URLs for your live domain (including athlete roster and minor data handling rules in your jurisdiction).

## Account & Data Deletion

Signed-in organizers can permanently delete their account and all associated cloud tournaments, divisions, athletes, brackets, judge scores, and active mat sessions from **Settings → Cloud Workspace & Sync → Delete Account**. Recent authentication may be required by Firebase (`auth/requires-recent-login`).
