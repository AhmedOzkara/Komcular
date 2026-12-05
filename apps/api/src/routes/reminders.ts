import { Router } from "express";
import { badRequest } from "../http";
import { REMINDER_KINDS, kdvPeriod, listSuggestions, sendReminder, type ReminderKind } from "../reminders";

export const remindersRouter = Router();

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// GET /api/reminders[?companyId=cmp_teknoyildiz] → sistemin önerdiği hatırlatmalar (hiçbiri kendiliğinden gitmez)
remindersRouter.get("/", (req, res) => {
  const companyId = text(req.query.companyId);
  const period = kdvPeriod();
  res.json({ kdvPeriod: period.period, kdvDueDate: period.dueDate, suggestions: listSuggestions(companyId) });
});

// POST /api/reminders/send { companyId, kind, text? } → müşavirin onayıyla ana numaraya gönderilir
remindersRouter.post("/send", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const companyId = text(body.companyId);
  if (!companyId) throw badRequest("companyId zorunludur.");
  if (!REMINDER_KINDS.includes(body.kind as ReminderKind)) {
    throw badRequest(`kind şunlardan biri olmalı: ${REMINDER_KINDS.join(", ")}.`);
  }
  if (body.text !== undefined && body.text !== null && typeof body.text !== "string") throw badRequest("text metin olmalı.");
  const result = await sendReminder(companyId, body.kind as ReminderKind, (body.text as string | null) ?? undefined);
  res.json(result);
});
