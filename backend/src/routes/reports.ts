import { Router } from "express";
import { z } from "zod";
import { query } from "../db";
import { authUser, requireAuth } from "../middleware/auth";
import { nowIso, randomId } from "../utils/crypto";
import { parseBody } from "../utils/validate";

export const reportRouter = Router();
reportRouter.use(requireAuth);

const reportSchema = z.object({
  reportedId: z.string().trim().min(1).max(64),
  reason: z.string().trim().min(1).max(120),
  details: z.string().trim().min(10).max(2000).optional(),
});

function priorityFor(reason: string) {
  const value = reason.toLowerCase();
  if (value.includes("underage") || value.includes("child")) return "urgent";
  if (value.includes("harass") || value.includes("abuse")) return "high";
  if (value.includes("fake") || value.includes(" scam") || value.includes("spam")) return "high";
  if (value.includes("photo") || value.includes("inappropriate")) return "high";
  return "normal";
}

reportRouter.post("/", async (req, res) => {
  const user = authUser(req);
  const input = parseBody(reportSchema, req.body);
  if (input.reportedId === user.id) throw new Error("You cannot report yourself.");
  await query(
    `INSERT INTO content_reports
       (id, reporter_id, reported_id, reason, details, priority, status, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,'open',$7)`,
    [
      randomId(),
      user.id,
      input.reportedId,
      input.reason,
      input.details ?? null,
      priorityFor(input.reason),
      nowIso(),
    ]
  );
  res.status(201).json({ ok: true });
});
