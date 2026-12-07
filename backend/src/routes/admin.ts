import fs from "node:fs/promises";
import jwt from "jsonwebtoken";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { config } from "../config";
import { query, queryOne } from "../db";
import { getAvatarForUser, listUserPhotos } from "../services/media";
import { findUserById } from "../services/users";
import { localFilePath } from "../services/storage";
import { nowIso } from "../utils/crypto";
import { notFound, unauthorized } from "../utils/errors";
import { verifyPassword } from "../utils/password";
import { parseBody } from "../utils/validate";

export const adminRouter = Router();

const TOKEN_TTL = "12h";

function signAdminToken() {
  return jwt.sign({ typ: "admin" }, config.jwt.secret, {
    subject: config.admin.username,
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
    if (payload.typ !== "admin" || payload.sub !== config.admin.username) {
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

const requireAdmin: RequestHandler = (req, _res, next) => {
  try {
    const token = bearer(req);
    if (!token) throw unauthorized();
    verifyAdminToken(token);
    next();
  } catch (error) {
    next(error);
  }
};

const loginSchema = z.object({
  username: z.string().trim().min(1).max(80),
  password: z.string().min(1).max(200),
});

adminRouter.post("/login", async (req, res) => {
  if (!config.admin.passwordHash) {
    throw new Error("ADMIN_PASSWORD_HASH is not configured on the server.");
  }
  const { username, password } = parseBody(loginSchema, req.body);
  if (username.toLowerCase() !== config.admin.username.toLowerCase()) {
    throw unauthorized("INVALID_CREDENTIALS", "Incorrect admin username or password.");
  }
  if (!(await verifyPassword(password, config.admin.passwordHash))) {
    throw unauthorized("INVALID_CREDENTIALS", "Incorrect admin username or password.");
  }
  res.json({
    token: signAdminToken(),
    admin: { username: config.admin.username, name: config.admin.name },
  });
});

adminRouter.get("/session", requireAdmin, (_req, res) => {
  res.json({ admin: { username: config.admin.username, name: config.admin.name } });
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
