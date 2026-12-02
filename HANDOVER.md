# HANDOVER — PagalPagal (mobile + backend + VPS)

This document is the source of truth for the current state. AI agents should read this
file, plus `README.md` and `backend/README.md`, before making changes.

**Last updated:** 2026-12-02
**Repo:** https://github.com/Nitecore-Solutions/Meet-App.git — branch `main`
**Local workspace:** `F:\Company-Nitecore\Meet-app` (Windows, PowerShell 5.1 — beware
`echo >>` writes UTF-16; use `Add-Content -Encoding UTF8` or the write tool)
**Latest commit at time of writing:** `0b21f16` ("Point app at backend IP and allow cleartext traffic")

---

## 1. What the project is

- **Mobile app** — Expo SDK 57 / React Native 0.86 app in `mobile/`. UI is complete.
  It is now wired to the live backend (mock/demo data was removed in commit `135b544`).
- **Backend** — standalone TypeScript/Express 5 API in `backend/`. Raw `ws` WebSockets.
  Persistence is **PostgreSQL installed on the VPS** (no Supabase, no R2, no SQLite).
  Media is stored on the **server's local disk** (`backend/data/uploads`).
- **Auth** — email + password with **Brevo** email OTP. No phone OTP. JWT access tokens
  plus SHA-256-hashed refresh tokens in the DB. Google sign-in endpoint exists but is
  not yet usable (no Client ID — see Pending).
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
PUBLIC_BASE_URL=https://api.pintupay.in     # STALE — update when new domain is ready
APP_URL=https://pintupay.in                 # STALE — update when new domain is ready
DATABASE_URL=postgresql://pagalpagal:<password>@127.0.0.1:5432/pagalpagal
DATABASE_SSL=false
EMAIL_PROVIDER=brevo
EMAIL_DEV_MODE=false
BREVO_FROM_EMAIL=noreply@pintupay.in
BREVO_FROM_NAME=PagalPagal
BREVO_TEMPLATE_VERIFY_ID=1
BREVO_TEMPLATE_RESET_ID=2
PAYMENTS_MOCK=true
REQUIRE_VIDEO_PROBE=true
EMAIL_RESEND_SECONDS=60
LOCAL_STORAGE_DIR=data/uploads
```
`BREVO_API_KEY` is set on the server (value intentionally omitted here). Brevo template
1 = "Your PagalPagal verification code" (`params.name`, `params.OTP`); template 2 =
"Reset your PagalPagal password" (`params.name`, `params.reset_link`).

TLS: nginx uses a **Cloudflare Origin CA ECC certificate** at
`/etc/ssl/cloudflare/pintupay.in.pem` / `.key` (SANs `pintupay.in`, `*.pintupay.in`).
The Let's Encrypt cert still exists in `/etc/letsencrypt/live/pintupay.in/` but is NOT
in use. `certbot.timer` is disabled (origin cert is valid 15 years).

---

## 3. Domain history — IMPORTANT

### `pintupay.in` (old domain) — fully reverted
- Nameservers back to GoDaddy `ns55.domaincontrol.com`, `ns56.domaincontrol.com`.
- `A @` → `116.202.171.167` (the original IP, belongs to a different app).
- `A api` deleted; all Brevo DNS records deleted; `www` CNAME, `_domainconnect`, `SOA`,
  `_dmarc` remain.
- Cloudflare proxy is NOT used for this domain anymore.
- **Do not point this domain back to our VPS** — it belongs to another app now.

### `pagalpagal.com` (NEW domain, current work in progress)
- Cloudflare nameservers entered at registrar: `jasper.ns.cloudflare.com`,
  `virginia.ns.cloudflare.com`. Status was **PROCESSING** on 2026-12-02.
- Cloudflare scanned only two `A` records, both `127.0.0.1` and DNS-only:
  `pagalpagal.com` and `www.pagalpagal.com`.
- **Next actions required by the user in Cloudflare:**
  1. Set both records to `129.121.186.158` and enable **Proxied** (orange cloud).
  2. Add `A` record `api` → `129.121.186.158`, Proxied.
  3. Click **Continue to activation**; wait for zone = Active.
  4. Network → **WebSockets On**.
  5. Cache Rules → bypass cache for `api.pagalpagal.com/*` and `/api/*`.
  6. Create a **new origin certificate** for `pagalpagal.com` + `*.pagalpagal.com`,
     validity 5475 days, ECC, and give the cert + key to the agent.
- Until the new origin cert is installed, Cloudflare SSL mode should be **Full**, not
  Full (strict). After install, switch to **Full (strict)**.

### When the new domain is live, the agent must:
1. Install the new origin cert into `/etc/ssl/cloudflare/` and update the nginx 443
   server block `ssl_certificate` / `ssl_certificate_key` paths.
2. Add `pagalpagal.com www.pagalpagal.com api.pagalpagal.com` to `server_name`.
3. Update server `.env`: `PUBLIC_BASE_URL=https://api.pagalpagal.com`,
   `APP_URL=https://pagalpagal.com`, `CORS_ORIGINS=https://pagalpagal.com,https://www.pagalpagal.com,...`.
4. Restart PM2; verify `https://api.pagalpagal.com/health`.
5. Update `mobile/.env` and `mobile/.env.example`:
   `EXPO_PUBLIC_API_BASE_URL=https://api.pagalpagal.com`,
   `EXPO_PUBLIC_API_FALLBACK_URL=` (empty).
6. Run mobile typecheck + `npx expo export --platform web`.
7. Run the full smoke test through the new domain (see §5).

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
- `POST /login` — `{ email, password }` → `{ otpRequired: true }` + email OTP (every sign-in)
- `POST /verify-login-otp` — `{ email, code }` → tokens
- `POST /resend-otp` — `{ email, purpose: "verify_email" | "login" }`
- `POST /forgot-password` — `{ email }` → reset link email (30 min expiry)
- `POST /reset-password` — `{ token, password }`; revokes all refresh sessions
- `POST /google` — `{ idToken }` → tokens (needs `GOOGLE_CLIENT_ID`, not configured)
- `POST /refresh`, `POST /logout`, `GET /session`

Mobile enforces "account created → sign-in only" with an `accountCreated` flag in
AsyncStorage; signup verification does not start a session, it resets to Login.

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

Full live verification already passed on `https://api.pintupay.in` while it was
proxied: auth OTP flows, profile updates, discovery with radius/gender filters,
image uploads, 8-hour video expiry + cleanup, forgot/reset, mock billing, token
rotation, WebSocket `message:new` to both participants.

---

## 6. Pending work / open items

1. **NEW DOMAIN `pagalpagal.com`** — see §3. This is the immediate next task. Need user
   to finish Cloudflare activation and provide a new origin certificate.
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
6. **Test accounts** — live DB contains many `verify-*@pintupay.in` and
   `*@smoke.test` accounts created during verification. Clean up if desired.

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
