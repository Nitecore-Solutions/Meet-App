import crypto from "node:crypto";
import fs from "node:fs/promises";
import jwt from "jsonwebtoken";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { config } from "../config";
import { query, queryOne } from "../db";
import { PLUS_PLANS } from "../services/billing";
import { getEmailProvider } from "../services/email-providers";
import {
  getAvatarForUser,
  getMediaRow,
  listUserPhotos,
  serializeMedia,
} from "../services/media";
import { findUserById } from "../services/users";
import { localFilePath } from "../services/storage";
import { addMinutesIso, addMonthsIso, nowIso, randomId, sha256 } from "../utils/crypto";
import { notFound, unauthorized } from "../utils/errors";
import { hashPassword, verifyPassword } from "../utils/password";
import { parseBody } from "../utils/validate";

export const adminRouter = Router();

const TOKEN_TTL = "12h";

function signAdminToken(username: string) {
  return jwt.sign({ typ: "admin" }, config.jwt.secret, {
    subject: username,
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
    expiresIn: TOKEN_TTL as jwt.SignOptions["expiresIn"],
  });
}

function verifyAdminToken(token: string) {
  try {
    const payload = jwt.verify(token, config.jwt.secret, {
      issuer: config.jwt.issuer,
      audience: config.jwt.audience,
    }) as jwt.JwtPayload & { typ?: string };
    if (payload.typ !== "admin" || !payload.sub) {
      throw new Error("Wrong token type");
    }
    return true;
  } catch {
    throw unauthorized("INVALID_ADMIN_TOKEN", "Admin session is invalid or has expired.");
  }
}

function bearer(req: { header(name: string): string | undefined }) {
  const header = req.header("authorization");
  if (!header) return null;
  const [scheme, token] = header.split(/\s+/, 2);
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token) return null;
  return token;
}

type AdminCredentialRow = {
  username: string;
  email: string;
  password_hash: string;
  display_name: string;
  reset_code_hash: string | null;
  reset_expires_at: string | null;
  reset_attempts: number;
};

/** Seed the DB credentials once from .env so they can be changed in the UI. */
export async function ensureAdminCredentials() {
  if (!config.admin.passwordHash) return;
  await query(
    `INSERT INTO admin_credentials (username, email, password_hash, display_name, updated_at)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (username) DO NOTHING`,
    [config.admin.username, config.admin.email, config.admin.passwordHash, config.admin.name, nowIso()]
  );
  await query("UPDATE admin_credentials SET email = $1 WHERE email IS NULL OR email = ''", [
    config.admin.email,
  ]);
  for (const plan of PLUS_PLANS) {
    await query(
      `INSERT INTO admin_plans (id, label, months, price, per_month, badge, active, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7) ON CONFLICT (id) DO NOTHING`,
      [plan.id, plan.label, plan.months, plan.price, plan.perMonth, plan.badge ?? null, nowIso()]
    );
  }
}

async function getAdminCredential(): Promise<AdminCredentialRow | null> {
  return queryOne<AdminCredentialRow>(
    `SELECT username, email, password_hash, display_name, reset_code_hash,
            reset_expires_at, reset_attempts
       FROM admin_credentials LIMIT 1`
  );
}

/** Profile picture for admin views: uploaded avatar first, then first gallery photo. */
async function avatarUrlFor(userId: string): Promise<string | null> {
  const user = await findUserById(userId);
  if (!user) return null;
  const avatar = await getAvatarForUser(user);
  if (avatar?.url) return avatar.url;
  const photos = await listUserPhotos(userId);
  return photos.find((photo) => photo.status === "ready" && photo.url)?.url ?? null;
}

async function avatarMap(ids: string[]): Promise<Map<string, string | null>> {
  const unique = [...new Set(ids)];
  const pairs = await Promise.all(
    unique.map(async (id) => [id, await avatarUrlFor(id)] as const)
  );
  return new Map(pairs);
}

const requireAdmin: RequestHandler = async (req, _res, next) => {
  try {
    const token = bearer(req);
    if (!token) throw unauthorized();
    verifyAdminToken(token);
    const credential = await getAdminCredential();
    if (!credential) throw unauthorized("ADMIN_NOT_CONFIGURED", "Admin account is not configured.");
    const payload = jwt.decode(token) as jwt.JwtPayload | null;
    if (!payload || payload.sub !== credential.username) {
      throw unauthorized("INVALID_ADMIN_TOKEN", "Admin session is invalid or has expired.");
    }
    next();
  } catch (error) {
    next(error);
  }
};

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(254),
  password: z.string().min(1).max(200),
});

adminRouter.post("/login", async (req, res) => {
  const credential = await getAdminCredential();
  const storedHash = credential?.password_hash ?? config.admin.passwordHash;
  if (!storedHash) {
    throw new Error("ADMIN_PASSWORD_HASH is not configured on the server.");
  }
  const { email, password } = parseBody(loginSchema, req.body);
  if (email.toLowerCase() !== (credential?.email ?? config.admin.email).toLowerCase()) {
    throw unauthorized("INVALID_CREDENTIALS", "Incorrect admin email or password.");
  }
  if (!(await verifyPassword(password, storedHash))) {
    throw unauthorized("INVALID_CREDENTIALS", "Incorrect admin email or password.");
  }
  const admin = {
    username: credential?.username ?? config.admin.username,
    email: credential?.email ?? config.admin.email,
    name: credential?.display_name ?? config.admin.name,
  };
  res.json({ token: signAdminToken(admin.username), admin });
});

adminRouter.get("/session", requireAdmin, async (_req, res) => {
  const credential = await getAdminCredential();
  res.json({
    admin: {
      username: credential?.username ?? config.admin.username,
      email: credential?.email ?? config.admin.email,
      name: credential?.display_name ?? config.admin.name,
    },
  });
});

adminRouter.post("/logout", (_req, res) => {
  // Stateless tokens: the browser simply discards it.
  res.json({ ok: true });
});

adminRouter.get("/stats", requireAdmin, async (_req, res) => {
  const [users, matches, messages, blocked] = await Promise.all([
    queryOne<{ count: number }>("SELECT COUNT(*)::int AS count FROM users"),
    queryOne<{ count: number }>("SELECT COUNT(*)::int AS count FROM matches"),
    queryOne<{ count: number }>("SELECT COUNT(*)::int AS count FROM messages WHERE deleted_at IS NULL"),
    queryOne<{ count: number }>("SELECT COUNT(*)::int AS count FROM admin_blocks"),
  ]);
  res.json({
    users: users?.count ?? 0,
    matches: matches?.count ?? 0,
    messages: messages?.count ?? 0,
    blocked: blocked?.count ?? 0,
  });
});

type AdminUserRow = {
  id: string;
  name: string;
  email: string;
  city: string | null;
  created_at: string;
  is_plus: boolean;
  email_verified: boolean;
  blocked: boolean;
};

adminRouter.get("/users", requireAdmin, async (_req, res) => {
  const rows = (await query<AdminUserRow>(
    `SELECT u.id, u.name, u.email, u.city, u.created_at, u.is_plus, u.email_verified,
            (ab.user_id IS NOT NULL) AS blocked
       FROM users u
       LEFT JOIN admin_blocks ab ON ab.user_id = u.id
      ORDER BY u.created_at DESC
      LIMIT 500`
  )).rows;
  const avatars = await avatarMap(rows.map((u) => u.id));
  res.json(
    rows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      city: u.city,
      createdAt: u.created_at,
      isPlus: u.is_plus,
      emailVerified: u.email_verified,
      blocked: u.blocked,
      avatarUrl: avatars.get(u.id) ?? null,
    }))
  );
});

type ConversationRow = {
  id: string;
  last_message_at: string | null;
  created_at: string;
  message_count: number;
  a_id: string; a_name: string; a_email: string;
  b_id: string; b_name: string; b_email: string;
};

adminRouter.get("/conversations", requireAdmin, async (_req, res) => {
  const rows = (await query<ConversationRow>(
    `SELECT mt.id, mt.last_message_at, mt.created_at,
            (SELECT COUNT(*)::int FROM messages m
              WHERE m.match_id = mt.id AND m.deleted_at IS NULL) AS message_count,
            ua.id AS a_id, ua.name AS a_name, ua.email AS a_email,
            ub.id AS b_id, ub.name AS b_name, ub.email AS b_email
       FROM matches mt
       JOIN users ua ON ua.id = mt.user_a_id
       JOIN users ub ON ub.id = mt.user_b_id
      ORDER BY COALESCE(mt.last_message_at, mt.created_at) DESC
      LIMIT 300`
  )).rows;
  const avatars = await avatarMap(rows.flatMap((c) => [c.a_id, c.b_id]));
  res.json(
    rows.map((c) => ({
      id: c.id,
      messageCount: c.message_count,
      lastMessageAt: c.last_message_at ?? c.created_at,
      userA: { id: c.a_id, name: c.a_name, email: c.a_email, avatarUrl: avatars.get(c.a_id) ?? null },
      userB: { id: c.b_id, name: c.b_name, email: c.b_email, avatarUrl: avatars.get(c.b_id) ?? null },
    }))
  );
});

type AdminMessageRow = {
  id: string;
  sender_id: string;
  sender_name: string;
  sender_email: string;
  type: string;
  text: string | null;
  media_id: string | null;
  created_at: string;
};

adminRouter.get("/conversations/:id/messages", requireAdmin, async (req, res) => {
  const match = await queryOne<{ id: string; user_a_id: string }>(
    "SELECT id, user_a_id FROM matches WHERE id = $1",
    [req.params.id]
  );
  if (!match) throw notFound("CONVERSATION_NOT_FOUND", "That conversation no longer exists.");
  const rows = (await query<AdminMessageRow>(
    `SELECT m.id, m.sender_id, s.name AS sender_name, s.email AS sender_email,
            m.type, m.text, m.media_id, m.created_at
       FROM messages m
       JOIN users s ON s.id = m.sender_id
      WHERE m.match_id = $1 AND m.deleted_at IS NULL
      ORDER BY m.created_at ASC
      LIMIT 500`,
    [req.params.id]
  )).rows;
  const avatars = await avatarMap(rows.map((m) => m.sender_id));
  res.json(
    rows.map((m) => ({
      id: m.id,
      senderId: m.sender_id,
      senderName: m.sender_name,
      senderEmail: m.sender_email,
      senderAvatarUrl: avatars.get(m.sender_id) ?? null,
      type: m.type,
      text: m.text,
      mediaId: m.media_id,
      createdAt: m.created_at,
      mine: m.sender_id === match.user_a_id,
    }))
  );
});

adminRouter.post("/users/:id/block", requireAdmin, async (req, res) => {
  const user = await queryOne<{ id: string }>("SELECT id FROM users WHERE id = $1", [req.params.id]);
  if (!user) throw notFound("USER_NOT_FOUND", "That user no longer exists.");
  await query(
    `INSERT INTO admin_blocks (user_id, reason, created_at)
     VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING`,
    [user.id, "Blocked by administrator", nowIso()]
  );
  await query(
    "UPDATE refresh_tokens SET revoked_at = $1 WHERE user_id = $2 AND revoked_at IS NULL",
    [nowIso(), user.id]
  );
  res.json({ ok: true });
});

adminRouter.post("/users/:id/unblock", requireAdmin, async (req, res) => {
  await query("DELETE FROM admin_blocks WHERE user_id = $1", [req.params.id]);
  res.json({ ok: true });
});

adminRouter.delete("/users/:id", requireAdmin, async (req, res) => {
  const user = await queryOne<{ id: string; email: string }>(
    "SELECT id, email FROM users WHERE id = $1",
    [req.params.id]
  );
  if (!user) throw notFound("USER_NOT_FOUND", "That user no longer exists.");
  const media = (await query<{ storage_key: string | null }>(
    "SELECT storage_key FROM media WHERE owner_id = $1 AND storage_key IS NOT NULL",
    [user.id]
  )).rows;
  await Promise.all(
    media.map(async (row) => {
      if (!row.storage_key) return;
      try {
        await fs.unlink(localFilePath(row.storage_key));
      } catch {
        // File may already be gone; DB cascade still removes the row.
      }
    })
  );
  // Remove conversations first so chat history is definitely gone even if a
  // future schema change weakens the foreign-key cascades.
  await query("DELETE FROM matches WHERE user_a_id = $1 OR user_b_id = $1", [user.id]);
  await query("DELETE FROM users WHERE id = $1", [user.id]);
  res.json({ ok: true, email: user.email });
});

/* ----------------------- manual subscription grant -------------------- */
adminRouter.get("/users/:id/subscriptions", requireAdmin, async (req, res) => {
  const rows = (await query(
    `SELECT id, plan_id, provider, status, starts_at, ends_at, auto_renew, created_at, cancelled_at
       FROM subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [req.params.id]
  )).rows;
  res.json(rows);
});

const grantSchema = z.object({ planId: z.string().trim().min(1).max(40) });
adminRouter.post("/users/:id/subscription", requireAdmin, async (req, res) => {
  const { planId } = parseBody(grantSchema, req.body);
  const plan = await queryOne<{ label: string; months: number }>(
    "SELECT label, months FROM admin_plans WHERE id = $1 AND active = TRUE",
    [planId]
  );
  if (!plan) throw notFound("PLAN_NOT_FOUND", "Choose an active plan.");
  const user = await queryOne<{ id: string; email: string; plus_expires_at: string | null }>(
    "SELECT id, email, plus_expires_at FROM users WHERE id = $1",
    [req.params.id]
  );
  if (!user) throw notFound("USER_NOT_FOUND", "That user no longer exists.");
  const now = nowIso();
  const startsAt = now;
  const proposedEnd = addMonthsIso(plan.months);
  const endsAt =
    user.plus_expires_at && new Date(user.plus_expires_at).getTime() > new Date(proposedEnd).getTime()
      ? user.plus_expires_at
      : proposedEnd;
  const subscriptionId = randomId();
  await query(
    `INSERT INTO subscriptions
       (id, user_id, plan_id, provider, status, starts_at, ends_at, auto_renew, created_at, updated_at)
     VALUES ($1,$2,$3,'admin','active',$4,$5,FALSE,$6,$6)`,
    [subscriptionId, user.id, planId, startsAt, endsAt, now]
  );
  await query(
    "UPDATE users SET is_plus = TRUE, plus_expires_at = $1, updated_at = $2 WHERE id = $3",
    [endsAt, now, user.id]
  );
  const admin = await getAdminCredential();
  await query(
    `INSERT INTO admin_adjustments (id, user_id, checkout_id, type, amount, reason, created_by, created_at)
     VALUES ($1,$2,$3,'adjustment',0,$4,$5,$6)`,
    [
      randomId(),
      user.id,
      null,
      `Admin enabled ${plan.label} (${plan.months} month) subscription for ${user.email}`,
      admin?.username ?? "admin",
      now,
    ]
  );
  res.json({ ok: true, endsAt });
});

/* ------------------------- quick user refunds -------------------------- */
adminRouter.get("/users/:id/refunds", requireAdmin, async (req, res) => {
  const rows = (await query(
    "SELECT * FROM admin_adjustments WHERE user_id = $1 AND type = 'refunded' ORDER BY created_at DESC",
    [req.params.id]
  )).rows;
  res.json(rows);
});

const refundSchema = z.object({
  amount: z.number().int().min(0),
  reason: z.string().trim().min(3).max(500),
  checkoutId: z.string().trim().max(64).nullable().optional(),
});
adminRouter.post("/users/:id/refund", requireAdmin, async (req, res) => {
  const input = parseBody(refundSchema, req.body);
  const user = await queryOne<{ id: string; email: string }>(
    "SELECT id, email FROM users WHERE id = $1",
    [req.params.id]
  );
  if (!user) throw notFound("USER_NOT_FOUND", "That user no longer exists.");
  const admin = await getAdminCredential();
  await query(
    `INSERT INTO admin_adjustments (id, user_id, checkout_id, type, amount, reason, created_by, created_at)
     VALUES ($1,$2,$3,'refunded',$4,$5,$6,$7)`,
    [
      randomId(),
      user.id,
      input.checkoutId ?? null,
      input.amount,
      input.reason,
      admin?.username ?? "admin",
      nowIso(),
    ]
  );
  res.json({ ok: true, email: user.email });
});

/* ---------------------------- admin account ---------------------------- */
const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});
adminRouter.post("/account/password", requireAdmin, async (req, res) => {
  const credential = await getAdminCredential();
  if (!credential) throw notFound("ADMIN_NOT_CONFIGURED", "Admin account is not configured.");
  const { currentPassword, newPassword } = parseBody(passwordSchema, req.body);
  if (!(await verifyPassword(currentPassword, credential.password_hash))) {
    throw unauthorized("INVALID_CREDENTIALS", "Current password is incorrect.");
  }
  await query(
    "UPDATE admin_credentials SET password_hash = $1, updated_at = $2 WHERE username = $3",
    [await hashPassword(newPassword), nowIso(), credential.username]
  );
  res.json({ ok: true });
});

const usernameSchema = z.object({
  newUsername: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9_-]+$/, "Use letters, numbers, - or _."),
  password: z.string().min(1).max(200),
});
adminRouter.post("/account/username", requireAdmin, async (req, res) => {
  const credential = await getAdminCredential();
  if (!credential) throw notFound("ADMIN_NOT_CONFIGURED", "Admin account is not configured.");
  const { newUsername, password } = parseBody(usernameSchema, req.body);
  if (!(await verifyPassword(password, credential.password_hash))) {
    throw unauthorized("INVALID_CREDENTIALS", "Password is incorrect.");
  }
  const existing = await queryOne("SELECT 1 FROM admin_credentials WHERE username = $1", [newUsername]);
  if (existing && newUsername !== credential.username) {
    throw new Error("That username is already in use.");
  }
  await query("UPDATE admin_credentials SET username = $1, updated_at = $2", [
    newUsername,
    nowIso(),
  ]);
  res.json({ admin: { username: newUsername, name: credential.display_name } });
});

const emailSchema = z.object({
  newEmail: z.string().trim().email("Enter a valid email address.").max(254),
  password: z.string().min(1).max(200),
});
adminRouter.post("/account/email", requireAdmin, async (req, res) => {
  const credential = await getAdminCredential();
  if (!credential) throw notFound("ADMIN_NOT_CONFIGURED", "Admin account is not configured.");
  const { newEmail, password } = parseBody(emailSchema, req.body);
  if (!(await verifyPassword(password, credential.password_hash))) {
    throw unauthorized("INVALID_CREDENTIALS", "Password is incorrect.");
  }
  await query("UPDATE admin_credentials SET email = $1, updated_at = $2", [
    newEmail.toLowerCase(),
    nowIso(),
  ]);
  res.json({ admin: { username: credential.username, email: newEmail.toLowerCase(), name: credential.display_name } });
});

/* ------------------------ admin forgot password ----------------------- */
const emailOnlySchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(254),
});
adminRouter.post("/forgot-password", async (req, res) => {
  const { email } = parseBody(emailOnlySchema, req.body);
  const credential = await getAdminCredential();
  if (!credential || email.toLowerCase() !== credential.email.toLowerCase()) {
    // Do not reveal whether the address exists.
    res.json({ ok: true, ...(config.email.devMode ? { devCode: "123456" } : {}) });
    return;
  }
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  await query(
    `UPDATE admin_credentials
        SET reset_code_hash = $1, reset_expires_at = $2, reset_attempts = 0, updated_at = $3`,
    [sha256(code), addMinutesIso(10), nowIso()]
  );
  await getEmailProvider().send({
    kind: "login",
    to: credential.email,
    name: credential.display_name,
    code,
  });
  const provider = getEmailProvider();
  res.json({
    ok: true,
    ...(config.email.devMode || provider.exposesSecrets ? { devCode: code } : {}),
  });
});

const adminResetSchema = z.object({
  email: z.string().trim().email("Enter a valid email address.").max(254),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code."),
  newPassword: z.string().min(8).max(200),
});
adminRouter.post("/reset-password", async (req, res) => {
  const input = parseBody(adminResetSchema, req.body);
  const credential = await getAdminCredential();
  const expired =
    !credential?.reset_expires_at ||
    new Date(credential.reset_expires_at).getTime() < Date.now();
  if (
    !credential ||
    input.email.toLowerCase() !== credential.email.toLowerCase() ||
    !credential.reset_code_hash ||
    expired ||
    credential.reset_attempts >= 5
  ) {
    throw unauthorized("INVALID_RESET", "The reset code is invalid or has expired.");
  }
  if (sha256(input.code) !== credential.reset_code_hash) {
    await query("UPDATE admin_credentials SET reset_attempts = reset_attempts + 1", []);
    throw unauthorized("INVALID_RESET", "That code is not correct.");
  }
  await query(
    `UPDATE admin_credentials
        SET password_hash = $1, reset_code_hash = NULL, reset_expires_at = NULL,
            reset_attempts = 0, updated_at = $2`,
    [await hashPassword(input.newPassword), nowIso()]
  );
  res.json({ ok: true });
});

/* ------------------------------ block log ------------------------------ */
adminRouter.get("/blocks", requireAdmin, async (_req, res) => {
  const rows = (await query(
    `SELECT b.blocker_id, b.blocked_id, b.created_at,
            a.name AS blocker_name, a.email AS blocker_email,
            c.name AS blocked_name, c.email AS blocked_email
       FROM blocks b
       JOIN users a ON a.id = b.blocker_id
       JOIN users c ON c.id = b.blocked_id
      ORDER BY b.created_at DESC
      LIMIT 500`
  )).rows;
  res.json(rows);
});

/* ------------------------------- reports ------------------------------- */
adminRouter.get("/reports", requireAdmin, async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : "all";
  const rows = (await query(
    `SELECT r.*, a.name AS reporter_name, a.email AS reporter_email,
            b.name AS reported_name, b.email AS reported_email
       FROM content_reports r
       LEFT JOIN users a ON a.id = r.reporter_id
       LEFT JOIN users b ON b.id = r.reported_id
      WHERE $1 = 'all' OR r.status = $1
      ORDER BY CASE r.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
               r.created_at DESC
      LIMIT 500`,
    [status]
  )).rows;
  res.json(rows);
});

const reportUpdateSchema = z.object({
  status: z.enum(["open", "reviewing", "resolved", "dismissed"]).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  resolution: z.string().trim().max(2000).optional(),
});
adminRouter.patch("/reports/:id", requireAdmin, async (req, res) => {
  const patch = parseBody(reportUpdateSchema, req.body);
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    params.push(value);
    sets.push(`${key} = $${params.length}`);
  }
  if (patch.status === "resolved" || patch.status === "dismissed") {
    params.push(nowIso());
    sets.push(`resolved_at = $${params.length}`);
  }
  if (sets.length === 0) throw new Error("No changes supplied.");
  params.push(req.params.id);
  await query(`UPDATE content_reports SET ${sets.join(", ")} WHERE id = $${params.length}`, params);
  res.json({ ok: true });
});

/* ---------------------------- moderation ------------------------------ */
adminRouter.get("/moderation", requireAdmin, async (_req, res) => {
  const mediaRows = (await query<{ id: string }>(
    `SELECT m.id, m.kind, m.purpose, m.mime_type, m.status, m.moderation_status, m.created_at,
            u.id AS owner_id, u.name AS owner_name, u.email AS owner_email
       FROM media m JOIN users u ON u.id = m.owner_id
      WHERE m.purpose IN ('avatar','gallery') AND m.status = 'ready' AND m.moderation_status = 'pending'
      ORDER BY m.created_at DESC
      LIMIT 300`
  )).rows;
  const photos = [];
  for (const row of mediaRows) {
    const full = await getMediaRow(row.id);
    const serialized = full ? await serializeMedia(full) : null;
    photos.push({ ...row, url: serialized?.url ?? null });
  }
  const bios = (await query(
    `SELECT id, name, email, bio, bio_status, updated_at
       FROM users WHERE bio_status = 'pending' ORDER BY updated_at DESC LIMIT 300`
  )).rows;
  res.json({ photos, bios });
});

const moderationSchema = z.object({ action: z.enum(["approve", "reject"]) });
adminRouter.patch("/moderation/media/:id", requireAdmin, async (req, res) => {
  const { action } = parseBody(moderationSchema, req.body);
  const status = action === "approve" ? "approved" : "rejected";
  await query("UPDATE media SET moderation_status = $1 WHERE id = $2", [status, req.params.id]);
  res.json({ ok: true });
});
adminRouter.patch("/moderation/bio/:id", requireAdmin, async (req, res) => {
  const { action } = parseBody(moderationSchema, req.body);
  const status = action === "approve" ? "approved" : "rejected";
  await query("UPDATE users SET bio_status = $1, updated_at = $2 WHERE id = $3", [
    status,
    nowIso(),
    req.params.id,
  ]);
  res.json({ ok: true });
});

/* --------------------------- transactions ----------------------------- */
adminRouter.get("/transactions", requireAdmin, async (_req, res) => {
  const checkouts = (await query(
    `SELECT c.*, u.name AS user_name, u.email AS user_email
       FROM billing_checkouts c LEFT JOIN users u ON u.id = c.user_id
      ORDER BY c.created_at DESC
      LIMIT 500`
  )).rows;
  const adjustments = (await query(
    "SELECT * FROM admin_adjustments ORDER BY created_at DESC LIMIT 500"
  )).rows;
  res.json({ checkouts, adjustments });
});

const adjustmentSchema = z.object({
  type: z.enum(["success", "pending", "failed", "refunded", "adjustment"]),
  amount: z.number().int().min(0).default(0),
  reason: z.string().trim().min(3).max(500),
});
adminRouter.post("/transactions/:id/adjust", requireAdmin, async (req, res) => {
  const input = parseBody(adjustmentSchema, req.body);
  const admin = await getAdminCredential();
  await query(
    `INSERT INTO admin_adjustments (id, user_id, checkout_id, type, amount, reason, created_by, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      randomId(),
      null,
      req.params.id,
      input.type,
      input.amount,
      input.reason,
      admin?.username ?? "admin",
      nowIso(),
    ]
  );
  if (["success", "pending", "failed"].includes(input.type)) {
    await query("UPDATE billing_checkouts SET status = $1 WHERE id = $2", [input.type, req.params.id]);
  }
  res.json({ ok: true });
});

/* ------------------------- plans and pricing --------------------------- */
adminRouter.get("/plans", requireAdmin, async (_req, res) => {
  res.json((await query("SELECT * FROM admin_plans ORDER BY months DESC")).rows);
});
const planSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  months: z.number().int().min(1).max(120).optional(),
  price: z.number().int().min(1).optional(),
  perMonth: z.number().int().min(1).optional(),
  badge: z.string().trim().max(40).nullable().optional(),
  features: z.string().trim().max(1000).nullable().optional(),
  active: z.boolean().optional(),
});
adminRouter.patch("/plans/:id", requireAdmin, async (req, res) => {
  const patch = parseBody(planSchema, req.body);
  const columns: Record<string, string> = {
    label: "label", months: "months", price: "price", perMonth: "per_month",
    badge: "badge", features: "features", active: "active",
  };
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    params.push(value);
    sets.push(`${columns[key]} = $${params.length}`);
  }
  if (sets.length === 0) throw new Error("No changes supplied.");
  params.push(nowIso(), req.params.id);
  await query(`UPDATE admin_plans SET ${sets.join(", ")}, updated_at = $${params.length - 1} WHERE id = $${params.length}`, params);
  res.json({ ok: true });
});

/* ---------------------------- promo codes ------------------------------ */
adminRouter.get("/promos", requireAdmin, async (_req, res) => {
  res.json((await query("SELECT * FROM promo_codes ORDER BY created_at DESC")).rows);
});
const promoSchema = z.object({
  code: z.string().trim().min(3).max(30).regex(/^[A-Za-z0-9_-]+$/),
  discountPercent: z.number().int().min(1).max(100),
  maxUses: z.number().int().min(0).default(0),
  expiresAt: z.string().nullable().optional(),
  active: z.boolean().default(true),
});
adminRouter.post("/promos", requireAdmin, async (req, res) => {
  const p = parseBody(promoSchema, req.body);
  await query(
    `INSERT INTO promo_codes (code, discount_percent, max_uses, expires_at, active, created_at)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [p.code.toUpperCase(), p.discountPercent, p.maxUses, p.expiresAt ?? null, p.active, nowIso()]
  );
  res.json({ ok: true });
});
adminRouter.patch("/promos/:code", requireAdmin, async (req, res) => {
  const p = parseBody(promoSchema.partial(), req.body);
  const sets: string[] = [];
  const params: unknown[] = [];
  const columns: Record<string, string> = {
    discountPercent: "discount_percent", maxUses: "max_uses", expiresAt: "expires_at", active: "active",
  };
  for (const [key, value] of Object.entries(p)) {
    if (value === undefined) continue;
    params.push(value);
    sets.push(`${columns[key]} = $${params.length}`);
  }
  if (sets.length === 0) throw new Error("No changes supplied.");
  params.push(req.params.code);
  await query(`UPDATE promo_codes SET ${sets.join(", ")} WHERE code = $${params.length}`, params);
  res.json({ ok: true });
});
adminRouter.delete("/promos/:code", requireAdmin, async (req, res) => {
  await query("DELETE FROM promo_codes WHERE code = $1", [req.params.code]);
  res.json({ ok: true });
});
