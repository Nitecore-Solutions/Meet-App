# HANDOVER — PagalPagal (mobile + backend + VPS)

This document is the source of truth for the current state. AI agents should read this
file, plus `README.md` and `backend/README.md`, before making changes.

**Last updated:** 2026-12-02
**Repo:** https://github.com/Nitecore-Solutions/Meet-App.git — branch `main`
**Local workspace:** `F:\Company-Nitecore\Meet-app` (Windows, PowerShell 5.1 — beware
`echo >>` writes UTF-16; use `Add-Content -Encoding UTF8` or the write tool)
**Latest commit at time of writing:** `ab146e9` ("Add HANDOVER.md with full project and VPS state" — not yet pushed). Local uncommitted changes: mobile env/config cleanup + this handover update.

---

## 1. What the project is

- **Mobile app** — Expo SDK 57 / React Native 0.86 app in `mobile/`. UI is complete.
  It is now wired to the live backend (mock/demo data was removed in commit `135b544`).
- **Backend** — standalone TypeScript/Express 5 API in `backend/`. Raw `ws` WebSockets.
  Persistence is **PostgreSQL installed on the VPS** (no Supabase, no R2, no SQLite).
  Media is stored on the **server's local disk** (`backend/data/uploads`).
- **Auth** — email + password with **Brevo** email OTP **at signup only**; sign-in is a
  single step (no OTP). Forgot-password sends a reset link via Brevo. No phone OTP. JWT
  access tokens plus SHA-256-hashed refresh tokens in the DB. Google sign-in endpoint
  exists but is not yet usable (no Client ID — see Pending).
- **Payments** — currently **mock** (`PAYMENTS_MOCK=true`). Razorpay was removed. User
  has a **TezGateway** account instead; integration is pending (see Pending).
- **Database fallback** — `@electric-sql/pglite` is a devDependency only; it is used
  when `DATABASE_URL` is empty on local dev. Production ALWAYS uses local PostgreSQL.

### Explicitly removed (do not reintroduce)
Supabase, Cloudflare R2 / S3 SDK, phone-number OTP, MSG91/Twilio adapters, demo/seed
accounts and welcome chats, `mobile/src/data/chats.ts`, `mobile/src/data/couples.ts`,
mock profile catalogue (only a neutral `defaultMyProfile` template remains).

---

## 2. VPS access

| Item | Value |
| --- | --- |
| Public IP | `129.121.186.158` |
| Hostname | `hal-server-887417` |
| OS | Ubuntu 26.04.1 LTS |
| User | `root` |
| SSH key (private, local machine) | `C:\Users\CHAND\AppData\Local\Temp\opencode\pagal-deploy` |
| SSH port | 22 |
| App directory | `/var/www/Meet-App` (backend at `/var/www/Meet-App/backend`) |
| Process manager | PM2, app name `pagalpagal`, `dist/index.js`, 1 fork instance |
| Reverse proxy | nginx, config `/etc/nginx/sites-available/pagalpagal` (symlinked into `sites-enabled`) |
| Database | PostgreSQL, database/role `pagalpagal` on `127.0.0.1:5432` |
| Firewall (ufw) | ports 22, 80, 443, 4000 open |
| Backups | `/root/backup-pagalpagal.sh`, cron `0 3 * * *`, files in `/root/backups`, 14-day retention |

SSH example:
```powershell
ssh -i "C:\Users\CHAND\AppData\Local\Temp\opencode\pagal-deploy" -o BatchMode=yes root@129.121.186.158 "<command>"
```
For multi-line scripts: write a `.sh` file locally with the `write` tool (LF endings),
`scp` it to `/root/...`, then `ssh ... "bash /root/script.sh"`. PowerShell here-strings
piped to ssh mangle quotes/line endings — avoid them.

Useful commands on the server:
```bash
cd /var/www/Meet-App && git pull origin main -q
cd /var/www/Meet-App/backend && npm run build && pm2 restart pagalpagal
pm2 logs pagalpagal --lines 30 --nostream
curl -s http://127.0.0.1:4000/health
```

### Server configuration (secrets are on the server only — never commit them)
`backend/.env` on the VPS currently has (non-secret values):

```
NODE_ENV=development
PORT=4000
PUBLIC_BASE_URL=https://api.pagalpagal.com
APP_URL=https://pagalpagal.com
CORS_ORIGINS=https://pagalpagal.com,https://www.pagalpagal.com,http://localhost:8081,http://localhost:19006,http://localhost:3000
DATABASE_URL=postgresql://pagalpagal:<password>@127.0.0.1:5432/pagalpagal
DATABASE_SSL=false
EMAIL_PROVIDER=brevo
EMAIL_DEV_MODE=false
BREVO_FROM_EMAIL=noreply@pagalpagal.com
BREVO_FROM_NAME=PagalPagal
BREVO_TEMPLATE_VERIFY_ID=
BREVO_TEMPLATE_RESET_ID=
PAYMENTS_MOCK=true
REQUIRE_VIDEO_PROBE=true
EMAIL_RESEND_SECONDS=60
LOCAL_STORAGE_DIR=data/uploads
```
`BREVO_API_KEY` is set on the server (value intentionally omitted here; new key provided
2026-12-02). The new Brevo account has **no templates**, so both template IDs are empty
and the backend uses its inline HTML (OTP code / reset link).

**Email deliverability (fixed 2026-12-03):** Brevo returns `201` when it *accepts* a
send, but that is not proof of delivery — check `GET /v3/smtp/statistics/events`.
Two problems were fixed: (1) `kpintu882@gmail.com` was not a validated sender (Brevo
rejected all mail with "sender you used ... is not valid"); Brevo sender validation
uses a **6-digit OTP**, not a link — `POST /v3/senders`, then
`PUT /v3/senders/{id}/validate` with `{"otp": <code>}`. (2) Even after validation,
mail sent from a `gmail.com` From address via Brevo landed in Gmail Spam because
SPF/DMARC did not align. `pagalpagal.com` is now added and authenticated in Brevo
(`PUT /v3/senders/domains/pagalpagal.com/authenticate`) using Cloudflare TXT
`brevo-code:7afd3e2359089092ded865525e69b1fa` plus the existing `brevo1/brevo2._domainkey`
CNAMEs and `_dmarc` TXT. `BREVO_FROM_EMAIL` is now `noreply@pagalpagal.com` (sender id 4,
`active: true`, DKIM/SPF OK). Live OTP and reset emails both show `delivered` from that
address. If this regresses: check `GET /v3/senders` for `active: true`,
`GET /v3/senders/domains` for `authenticated: true`, and the event log for `error`.

TLS: nginx uses a **Cloudflare Origin CA ECC certificate** at
`/etc/ssl/cloudflare/pagalpagal.com.pem` / `.key` (SANs `pagalpagal.com`,
`*.pagalpagal.com`, valid to 2041-11-28). The old `pintupay.in` origin cert files remain
in `/etc/ssl/cloudflare/` but are no longer referenced. The Let's Encrypt cert still
exists in `/etc/letsencrypt/live/pintupay.in/` but is NOT in use. Cloudflare SSL mode is
currently **Full**; switch to **Full (strict)** once verified.

---

## 3. Domain history — IMPORTANT

### `pintupay.in` (old domain) — fully reverted
- Nameservers back to GoDaddy `ns55.domaincontrol.com`, `ns56.domaincontrol.com`.
- `A @` → `116.202.171.167` (the original IP, belongs to a different app).
- `A api` deleted; all Brevo DNS records deleted; `www` CNAME, `_domainconnect`, `SOA`,
  `_dmarc` remain.
- Cloudflare proxy is NOT used for this domain anymore.
- **Do not point this domain back to our VPS** — it belongs to another app now.

### `pagalpagal.com` (NEW domain — CUT OVER 2026-12-02)
- Cloudflare nameservers at registrar: `jasper.ns.cloudflare.com`,
  `virginia.ns.cloudflare.com`. Zone is **Active**.
- DNS: `pagalpagal.com`, `www.pagalpagal.com`, `api.pagalpagal.com` → `129.121.186.158`,
  all **Proxied** (orange cloud).
- Network → **WebSockets On**.
- Cache Rules: one active rule "Bypass cache – API" matching
  `http.host eq "api.pagalpagal.com"` OR `starts_with(http.request.uri.path, "/api/")`,
  action **Bypass cache**.
- New ECC origin certificate (SANs `pagalpagal.com`, `*.pagalpagal.com`, valid to
  2041-11-28) installed on the VPS. Cloudflare SSL mode is **Full**; switch to
  **Full (strict)** (user action in Cloudflare).
- Recommended still pending: **Always Use HTTPS: On** under SSL/TLS → Edge Certificates.

### Cutover steps completed by the agent on 2026-12-02:
1. Installed the new origin cert into `/etc/ssl/cloudflare/` and repointed nginx 443
   `ssl_certificate` / `ssl_certificate_key`.
2. Replaced old domain names in both nginx `server_name` blocks and HTTP→HTTPS redirects
   with `pagalpagal.com www.pagalpagal.com api.pagalpagal.com`. Backup:
   `/etc/nginx/sites-available/pagalpagal.bak.20261202110920`.
3. Updated server `.env`: `PUBLIC_BASE_URL=https://api.pagalpagal.com`,
   `APP_URL=https://pagalpagal.com`, updated CORS origins. Backup:
   `/root/pagal-env-backup-domain-20261202110920`.
4. Rebuilt backend, restarted PM2, verified `/health` via Cloudflare (api/root/www all 200).
5. Updated `mobile/.env` and `mobile/.env.example`, removed the stale `pintupay.in`
   fallback default in `mobile/src/services/api.ts`, and removed the now-unneeded
   `usesCleartextTraffic` flag from `mobile/app.config.ts`.
6. Ran `npm run typecheck` + `npx expo export --platform web` — both passed.
7. Ran the full live smoke test against `https://api.pagalpagal.com` with temporary dev
   email settings — all sections passed; `.env` restored via trap
   (`/root/pagal-env-backup-smoke`).

---

## 4. App / backend architecture notes

### Backend layout
```
backend/src/
  app.ts            Express app, routes, error handling, /reset-password HTML page
  index.ts          bootstrap, cleanup jobs, graceful shutdown
  config.ts         env parsing (local Postgres, Brevo, local media, Google, Razorpay-mock)
  db.ts             pg Pool + dev-only PGlite fallback, transactions
  db/schema.ts      idempotent PostgreSQL schema
  domain/types.ts   row types
  middleware/auth.ts
  realtime/         WebSocket hub + in-process event bus (single instance only)
  routes/           auth, users, media, chat, billing, dev-storage
  services/         email-auth, email-providers, google-auth, tokens, users, social,
                    chat, media, video, storage, billing
  utils/            logger, errors, crypto, password (scrypt), email, validation
backend/scripts/    smoke.mjs, export-schema.mjs, setup-postgres.sh, deploy.sh
```

### Auth endpoints (`/api/auth`)
- `POST /register` — email/password + profile details → 6-digit email OTP
- `POST /verify-email` — `{ email, code }` → tokens (used at signup)
- `POST /login` — `{ email, password }` → `{ user, tokens }` directly (no OTP)
- `POST /verify-login-otp` — legacy endpoint kept for compatibility; unused by the app
- `POST /resend-otp` — `{ email, purpose: "verify_email" | "login" }`
- `POST /forgot-password` — `{ email }` → reset link email (30 min expiry)
- `POST /reset-password` — `{ token, password }`; revokes all refresh sessions
- `POST /google` — `{ idToken }` → tokens (needs `GOOGLE_CLIENT_ID`, not configured)
- `POST /refresh`, `POST /logout`, `GET /session`

Mobile signup: email/password → OTP → remaining profile steps → app. Verification keeps
the returned tokens pending and only starts the session after the profile is saved.
Sign-in goes straight to the app with no OTP. Forgot password lives only on the Login
screen and calls `/api/auth/forgot-password`; the reset link is rendered by the backend
`/reset-password` page (served through the nginx proxy on `pagalpagal.com`).

### Media rules
- Images (avatar/gallery): stored on VPS disk, `expires_at = NULL` → kept forever.
- Chat videos: max 60 s, `expires_at` = now + 8 h, cleanup job deletes object and marks
  row `deleted`. `REQUIRE_VIDEO_PROBE=true` on the VPS (ffprobe/ffmpeg installed).
- Presigned-style signed URLs point at `/api/dev/storage/upload|download` (name is
  historical; works in production).

### Mobile layout
```
mobile/src/
  services/api.ts      fetch client, token storage, 15s timeout, host fallback
  services/mappers.ts  backend profile/message/conversation → app types
  context/AuthContext.tsx    real auth APIs, tokens, accountCreated flag
  context/DatingContext.tsx  discover/likes/chats/WS, all live APIs
  components/GoogleButton.tsx
  data/images.ts, data/profiles.ts (neutral template only)
```

---

## 5. Testing

Local backend test (works without external services, uses dev PGlite/console email):
```bash
cd backend
npm run typecheck && npm run build && npm run smoke
```

Live smoke test — requires temporarily enabling dev email mode because the test reads
`devCode` from responses. Always restore afterwards:
```bash
cd /var/www/Meet-App/backend
cp .env /root/pagal-env-backup
sed -i 's|^EMAIL_PROVIDER=.*|EMAIL_PROVIDER=console|' .env
sed -i 's|^EMAIL_DEV_MODE=.*|EMAIL_DEV_MODE=true|' .env
sed -i 's|^EMAIL_RESEND_SECONDS=.*|EMAIL_RESEND_SECONDS=0|' .env
sed -i 's|^REQUIRE_VIDEO_PROBE=.*|REQUIRE_VIDEO_PROBE=false|' .env
pm2 restart pagalpagal; sleep 4
BASE_URL=https://<api-domain> npm run smoke
cp /root/pagal-env-backup .env && pm2 restart pagalpagal
```
The fake test video fails strict ffprobe, which is why probing is disabled temporarily.

Mobile check:
```bash
cd mobile && npm run typecheck && npx expo export --platform web
```

Full live verification passed on `https://api.pagalpagal.com` on 2026-12-02 (all sections: auth, profile, discovery, chat/WS, media, 8-hour video expiry, password reset, mock billing, token rotation). It previously passed on `https://api.pintupay.in` while it was
proxied: auth OTP flows, profile updates, discovery with radius/gender filters,
image uploads, 8-hour video expiry + cleanup, forgot/reset, mock billing, token
rotation, WebSocket `message:new` to both participants.

---

## 6. Pending work / open items

1. **NEW DOMAIN `pagalpagal.com` — DONE (2026-12-02)** — see §3. Only user-side leftovers:
   enable **Always Use HTTPS** in Cloudflare and switch SSL mode to **Full (strict)**.
2. **TezGateway payments** — replace mock/Razorpay billing with one-time UPI orders:
   - User must provide Brevo-style API token from TezGateway dashboard
     (`https://tezgateway.com/smart/dashboard`, left menu → API Details) plus sample
     request/response for `POST /api/create-order`, `POST /api/check-order`,
     `POST /api/submit-utr`.
   - Whitelist VPS IP `129.121.186.158` in their panel.
   - Their KYC was Pending and plan expired 30 Nov 2026 — confirm status before live money.
   - No recurring subscriptions: 1/6/12-month Plus as one-time payments with expiry.
   - Payment UI: `mobile/src/screens/premium/PremiumScreen.tsx`,
     `mobile/src/screens/settings/OrdersScreen.tsx` still simulate purchases.
3. **Google sign-in** — `POST /api/auth/google` exists but needs `GOOGLE_CLIENT_ID`
   in server `.env`. Native sign-in needs `@react-native-google-signin/google-signin`
   + config plugin + EAS development build; it will not work in Expo Go. Current
   button (`mobile/src/components/GoogleButton.tsx`) shows a "coming soon" toast.
4. **Production mode** — after payments + domain are ready: set `NODE_ENV=production`,
   `PAYMENTS_MOCK=false`; Brevo and DB are already production-ready.
5. **WebSocket scaling** — `realtime/events.ts` uses an in-process `EventEmitter`;
   single PM2 instance only. Multiple instances need Redis pub/sub.
6. **Test accounts — cleaned (2026-12-02)** — all `verify-*@pintupay.in`,
   `*@smoke.test`, `*@test.local` and `otptest@pintupay.in` accounts were deleted, along
   with their media files and cascaded rows. Only `chandansaricreative@gmail.com`
   remains. Re-run `/root/cleanup-test-data.sh` on the VPS after any future live test.

---

## 7. Gotchas for agents

- Do NOT re-add Supabase, R2, phone OTP, or demo data — they were deliberately removed.
- `EMAIL_DEV_MODE=false` means no `devCode` in API responses; smoke tests need the
  temporary toggle described in §5.
- `PUBLIC_BASE_URL` builds media URLs and the WS URL; if it is stale, uploads/downloads
  and WebSocket clients break.
- Port 80 on the VPS redirects to HTTPS (certbot left `return 301`), so direct HTTP by
  IP must use **port 4000** (`http://129.121.186.158:4000/health`).
- Cloudflare 522 was caused by ufw blocking 443 — keep 22/80/443/4000 open.
- PowerShell 5.1 mangles heredocs/quotes when piped to `ssh`; use `scp` + `bash script.sh`.
- Never put API keys/DB passwords in the repo — `.env` files are gitignored. Only
  `.env.example` files are committed.

---

## 8. Auth rework + UI verification (2026-12-02)

- Backend `POST /api/auth/login` now returns `{ user, tokens }` directly; OTP is only
  sent by `/register` (and optionally `/resend-otp` with purpose `login`).
- Mobile signup is OTP-first: step 1 email/password → OTP screen → remaining profile
  steps → `PATCH /api/users/me` → session. `verifySignupOtp` stores tokens pending;
  `completeSignupProfile` finishes the session. Login uses `signInWithPassword`.
- Forgot-password screen is reachable only from Login and calls
  `/api/auth/forgot-password`; backend serves the reset page at `/reset-password`.
- Bugs fixed in `mobile/src/context/DatingContext.tsx`:
  1. refresh now runs after sign-in (`signedIn` dependency) — previously the deck was
     empty until the user took an action;
  2. `markChatRead` uses a ref + stable callback — previously it re-created on every
     `chats` change and caused an endless `/read` loop from `ChatScreen`.
- End-to-end verified through the built web app with Playwright + system Chrome:
  signup with OTP, direct sign-in (no OTP), forgot-password success state, discovery
  across the app's city list (Chennai/Bengaluru/Delhi NCR/Hyderabad/Kolkata/Mumbai/Pune/
  Ahmedabad), like → mutual match → chat message sent, plus the earlier backend smoke
  test (media, video expiry, billing, token rotation).
- Note: `OnlineScreen`/`deckIds` deliberately filter to `profile.gender !== "man"`,
  so a female test viewer sees no cards by design. Use a male viewer for discovery tests.
- Mobile↔backend integration tightened: `apiFetch` refreshes tokens on 401;
  `updateUser` PATCHes `/api/users/me`; `fromBackendUser` keeps bio/interests/
  languages/zodiac/hidden/createdAt; Likes You reads `/api/likes`; chat uses the
  `matchId` returned by likes and loads history via `/api/chats/:id/messages`;
  WS handles `match:removed`; the hardcoded "1,248 Online" count is gone.
- Signup guard that threw "account already exists" for every email (because a
  stale `accountCreated` flag was set) was removed.
- Sample data removed for a clean Expo test: all bundled demo portraits
  (`mobile/assets/profiles/`, `profilePhotos`) and the demo photo library in
  `PhotosScreen` are gone; only a neutral `avatar-placeholder.png` remains. The local
  PGlite dev database (`backend/data`) was deleted. The live DB still holds only
  `chandansaricreative@gmail.com`.

---

## 9. Mobile↔backend integration verification (2026-12-03)

- Every endpoint the mobile app calls exists on the deployed backend with a compatible
  request/response shape. A live replay of the mobile client's exact calls against
  `https://api.pagalpagal.com` passed all checks: OTP signup, `/api/auth/session`,
  profile PATCH, discover/likes/user, WS `match:new` + `message:new` (per-recipient
  `mine` flag), chat history/read/delete, media upload/download, mock billing, token
  refresh, forgot-password and logout. `npm run typecheck` and
  `npx expo export --platform web` also pass.
- Two client bugs were fixed in this pass:
  1. `apiFetch`'s 401 retry reused the caller's explicit (now stale) token and could
     loop forever. It now retries once with the freshly stored access token.
  2. The WebSocket effect opened only at mount (before sign-in on a fresh install) and
     never reconnected after the 1-hour token expiry. It now opens once `signedIn`
     is true and reconnects after rotation/close.
- `PremiumScreen` checkout, `PhotosScreen` uploads and `OrdersScreen` are no longer
  local-only (see §10). Still local-only: `VerificationScreen`, help/report forms,
  Google button and boost. Note that simulated `isPlus`/`verified` patches are filtered
  out by `AuthContext.updateUser`'s whitelist.
- `/root/cleanup-test-data.sh` mentioned in §6 no longer exists on the VPS. For live
  tests, delete `mobcheck-%@smoke.test` / `mediacheck-%@smoke.test` users via `psql`
  (rows cascade) and remove their files from `backend/data/uploads`; restore
  `backend/.env` and restart PM2.

---

## 10. Media, chat retention and orders (2026-12-03)

- **Gallery uploads:** `PhotosScreen` requests gallery permission via
  `expo-image-picker`, uploads picked images to `POST /api/media/uploads` + signed PUT
  + `/complete`, then attaches them with `POST /api/users/me/photos`. Main-photo,
  reorder and delete use `PUT /api/users/me/avatar`,
  `PATCH /api/users/me/photos/order` and `DELETE /api/users/me/photos/:photoId`.
  `AuthContext` now exposes `profilePhotos` and a `reloadProfile()` so ids survive
  reloads. Images have `expires_at = NULL` — permanent on the server.
- **Chat media:** `ChatScreen` has a gallery/attachment button; picked images/videos
  are uploaded with `purpose: "chat"` and sent as `type: image|video` + `mediaId`.
  `ChatMessage`, `mappers.ts` and the WS payload carry `media`, so media messages
  render in chat history and in conversation previews. Videos are capped at 60 MB /
  60 s; backend stores them with `expires_at = now + 8 hours` and the cleanup job
  deletes the object and marks the row `deleted`.
- **Orders:** all demo orders were removed. `useOrders()` reads real purchases from
  `GET /api/billing/status` (`subscriptions[]`) and maps plan/amount/status/date from
  `PREMIUM_PLANS`. `OrdersScreen` and the Settings "My Orders" tab use it. Receipts
  are generated as HTML and downloaded (web) or sent to the share sheet (native) via
  `expo-sharing` / `expo-file-system`. `PremiumScreen` now calls
  `POST /api/billing/checkout` + `/api/billing/mock/complete` so mock purchases create
  real server orders; swap in TezGateway later.
- **Verification:** live test created two users, matched, sent text + chat video and
  confirmed: gallery photo `expiresAt: null`, chat video `expiresAt ≈ now + 8h`,
  both messages persisted in `GET /api/chats/:id/messages`, and after forcing expiry
  `cleanupExpiredMedia()` marked the row `deleted` and removed the file from disk.
  Test users and files were cleaned up; `.env` and PM2 were restored.
- **Build note:** `expo-image-picker` and `expo-sharing` config plugins are in
  `app.config.ts`; a native dev/production build is required for the gallery
  permission prompt (Expo Go may work but a standalone build needs EAS rebuild).
  `npm run typecheck` and `npx expo export --platform web` pass.
