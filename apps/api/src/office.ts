// Büro, kullanıcılar, roller ve oturumlar (yol haritası 3.1) + paket seçimi (3.3).
//
// AUTH_MODE=optional (varsayılan, demo): token gönderilmezse istek büro sahibi örnek profiliyle yapılır; böylece mevcut
// istemciler ve sözleşme bozulmaz. AUTH_MODE=required (üretim): /api/health, /api/auth/*, /api/plans ve WhatsApp
// webhook'u dışındaki her istek geçerli oturum ister.
import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { db, nowIso } from "./db";
import { HttpError, badRequest, notFound } from "./http";
import { PLANS, TRIAL_DAYS, planById, type Plan } from "./plans";

export type Role = "owner" | "smmm" | "staff";
export const ROLES: readonly Role[] = ["owner", "smmm", "staff"];
export const ROLE_LABEL: Record<Role, string> = { owner: "Büro sahibi", smmm: "Mali müşavir", staff: "Eleman" };

export interface OfficeUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** Örnek profil: şifresi yok, yalnız deneme modunda seçilebilir. */
  isDemo: boolean;
  /** Sorumlu olduğu mükellefler. */
  companyIds: string[];
  createdAt: string;
}

export interface OfficeInfo {
  name: string;
  plan: Plan;
  trialEndsAt: string | null;
  usage: { users: number; companies: number };
  authMode: "optional" | "required";
}

export const authMode = (): "optional" | "required" => (process.env.AUTH_MODE === "required" ? "required" : "optional");

const SESSION_DAYS = 30;
const MIN_PASSWORD = 8;

// ------------------------------------------------------------------ şifre ve oturum

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

function verifyPassword(password: string, stored: string | null): boolean {
  const [scheme, saltHex, hashHex] = (stored ?? "").split(":");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

const tokenHash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

function createSession(userId: string): string {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(new Date().toISOString());
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(tokenHash(token), userId, expires);
  return token;
}

// ------------------------------------------------------------------ okuma

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  password_hash: string | null;
  created_at: string;
}

function toUser(r: UserRow): OfficeUser {
  const companyIds = (db.prepare("SELECT company_id FROM company_assignments WHERE user_id = ? ORDER BY company_id").all(r.id) as Array<{
    company_id: string;
  }>).map((a) => a.company_id);
  return { id: r.id, name: r.name, email: r.email, role: r.role, isDemo: r.password_hash === null, companyIds, createdAt: r.created_at };
}

export function listUsers(): OfficeUser[] {
  const order = "CASE role WHEN 'owner' THEN 0 WHEN 'smmm' THEN 1 ELSE 2 END, created_at, id";
  return (db.prepare(`SELECT * FROM users ORDER BY ${order}`).all() as UserRow[]).map(toUser);
}

const userRow = (id: string) => db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;

export function getUser(id: string): OfficeUser | undefined {
  const row = userRow(id);
  return row && toUser(row);
}

interface OfficeRow {
  name: string;
  plan: string;
  trial_ends_at: string | null;
}

export function officeInfo(): OfficeInfo {
  const row = (db.prepare("SELECT name, plan, trial_ends_at FROM office WHERE id = 1").get() as OfficeRow | undefined) ?? {
    name: "Büro",
    plan: "trial",
    trial_ends_at: null,
  };
  const count = (from: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${from}`).get() as { n: number }).n;
  // Örnek (şifresiz) profiller deneme turu için kalır ama kayıttan sonra paketin kullanıcı sınırına sayılmaz; yoksa
  // 3 kişilik deneme paketi kayıt anında dolar ve büro tek bir çalışan bile ekleyemez.
  const users = hasRegisteredOffice() ? count("users WHERE password_hash IS NOT NULL") : count("users");
  return {
    name: row.name,
    plan: planById(row.plan) ?? PLANS[0],
    trialEndsAt: row.plan === "trial" ? row.trial_ends_at : null,
    usage: { users, companies: count("companies") },
    authMode: authMode(),
  };
}

/** Kayıt olmuş (şifreli) bir büro sahibi var mı? Yoksa kurulum yalnız örnek verilerle deneme modundadır. */
export function hasRegisteredOffice(): boolean {
  return !!db.prepare("SELECT 1 FROM users WHERE role = 'owner' AND password_hash IS NOT NULL").get();
}

/** Yeni mükellef eklenmeden önce: paketin mükellef sınırı. */
export function assertCompanyCapacity(): void {
  const { plan, usage } = officeInfo();
  if (usage.companies >= plan.maxCompanies) {
    throw new HttpError(409, `${plan.name} paketinde en fazla ${plan.maxCompanies} mükellef olabilir. Paketinizi yükseltin.`);
  }
}

// ------------------------------------------------------------------ istek bağlamı

const USER_KEY = Symbol("officeUser");
type WithUser = Request & { [USER_KEY]?: OfficeUser };

/** İsteği yapan kullanıcı. Deneme modunda token yoksa büro sahibi örnek profili. */
export function currentUser(req: Request): OfficeUser {
  const user = (req as WithUser)[USER_KEY];
  if (!user) throw new HttpError(401, "Oturum açmanız gerekiyor.");
  return user;
}

const PUBLIC_PATHS = [/^\/api\/health$/, /^\/api\/auth\//, /^\/api\/plans$/, /^\/api\/webhook\/whatsapp$/];

/** Authorization: Bearer <token> → kullanıcı. Geçersiz/süresi dolmuş token her modda 401 (istemci tokenı silsin). */
export function authMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization ?? "";
  const match = /^Bearer\s+([A-Za-z0-9_-]{20,200})$/.exec(header.trim());
  if (match) {
    const row = db
      .prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?")
      .get(tokenHash(match[1]), new Date().toISOString()) as UserRow | undefined;
    if (!row) return next(new HttpError(401, "Oturumunuzun süresi doldu; yeniden giriş yapın."));
    (req as WithUser)[USER_KEY] = toUser(row);
    return next();
  }
  if (header) return next(new HttpError(401, "Geçersiz oturum bilgisi."));
  if (authMode() === "optional") {
    const owner = db.prepare("SELECT * FROM users WHERE role = 'owner' ORDER BY created_at, id LIMIT 1").get() as UserRow | undefined;
    if (owner) (req as WithUser)[USER_KEY] = toUser(owner);
    return next();
  }
  if (PUBLIC_PATHS.some((p) => p.test(req.path)) || !req.path.startsWith("/api/")) return next();
  next(new HttpError(401, "Oturum açmanız gerekiyor."));
}

/** Kesin onay / ret / geri alma: yalnız büro sahibi ve mali müşavir (VUK Md. 227: son söz SMMM'de). */
export function requireDecisionRole(req: Request): OfficeUser {
  const user = currentUser(req);
  if (user.role === "staff") throw new HttpError(403, "Kesin onay ve ret yalnız mali müşavirlerdedir; elemanlar belgeyi inceleyip not düşebilir.");
  return user;
}

export function requireOwner(req: Request): OfficeUser {
  const user = currentUser(req);
  if (user.role !== "owner") throw new HttpError(403, "Bu işlemi yalnız büro sahibi yapabilir.");
  return user;
}

// ------------------------------------------------------------------ kayıt / giriş

const text = (v: unknown, field: string, max: number): string => {
  if (typeof v !== "string" || !v.trim()) throw badRequest(`${field} zorunludur.`);
  const t = v.trim();
  if (t.length > max) throw badRequest(`${field} en fazla ${max} karakter olabilir.`);
  return t;
};

function email(v: unknown): string {
  const e = text(v, "E-posta", 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw badRequest("Geçerli bir e-posta adresi girin.");
  return e;
}

function password(v: unknown): string {
  if (typeof v !== "string" || v.length < MIN_PASSWORD) throw badRequest(`Şifre en az ${MIN_PASSWORD} karakter olmalı.`);
  if (v.length > 200) throw badRequest("Şifre çok uzun.");
  return v;
}

function nextUserId(): string {
  const { maxId } = db.prepare("SELECT COALESCE(MAX(CAST(SUBSTR(id, 5) AS INTEGER)), 0) AS maxId FROM users").get() as { maxId: number };
  return `usr_${maxId + 1}`;
}

function emailTaken(e: string, exceptId?: string): boolean {
  const row = db.prepare("SELECT id FROM users WHERE email = ?").get(e) as { id: string } | undefined;
  return !!row && row.id !== exceptId;
}

export interface SessionResult {
  token: string;
  user: OfficeUser;
  office: OfficeInfo;
}

/**
 * POST /api/auth/register: bu kurulumdaki büroyu sahiplenir. Şifreli bir büro sahibi zaten varsa 409 (yeni kullanıcıları
 * büro sahibi ekler). Örnek mükellefler ve örnek profiller deneme turu için kalır; deneme süresi yeniden başlar.
 */
export function register(body: Record<string, unknown>): SessionResult {
  const officeName = text(body.officeName, "Büro adı", 120);
  const name = text(body.name, "Ad soyad", 80);
  const mail = email(body.email);
  const pass = password(body.password);
  if (hasRegisteredOffice()) {
    throw new HttpError(409, "Bu kurulumda büro zaten kayıtlı. Büro sahibinden sizi kullanıcı olarak eklemesini isteyin.");
  }
  if (emailTaken(mail)) throw new HttpError(409, "Bu e-posta ile kayıtlı bir kullanıcı var.");
  const id = nextUserId();
  const now = nowIso();
  const trialEnds = new Date(Date.now() + TRIAL_DAYS * 86_400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  db.transaction(() => {
    db.prepare("INSERT INTO users (id, name, email, role, password_hash, created_at) VALUES (?, ?, ?, 'owner', ?, ?)").run(id, name, mail, hashPassword(pass), now);
    db.prepare(
      `INSERT INTO office (id, name, plan, trial_ends_at, created_at) VALUES (1, ?, 'trial', ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, plan = 'trial', trial_ends_at = excluded.trial_ends_at`,
    ).run(officeName, trialEnds, now);
  })();
  return { token: createSession(id), user: getUser(id)!, office: officeInfo() };
}

// Basit kaba kuvvet koruması: e-posta başına 15 dakikada 10 hatalı deneme.
const failures = new Map<string, { count: number; until: number }>();

export function login(body: Record<string, unknown>): SessionResult {
  const mail = email(body.email);
  const pass = typeof body.password === "string" ? body.password : "";
  const f = failures.get(mail);
  if (f && f.count >= 10 && f.until > Date.now()) throw new HttpError(429, "Çok fazla hatalı deneme. 15 dakika sonra tekrar deneyin.");
  const row = db.prepare("SELECT * FROM users WHERE email = ?").get(mail) as UserRow | undefined;
  if (!row || !verifyPassword(pass, row.password_hash)) {
    const next = f && f.until > Date.now() ? f.count + 1 : 1;
    failures.set(mail, { count: next, until: Date.now() + 15 * 60_000 });
    throw new HttpError(401, "E-posta veya şifre hatalı.");
  }
  failures.delete(mail);
  return { token: createSession(row.id), user: toUser(row), office: officeInfo() };
}

/** POST /api/auth/demo-login: örnek profil seçimi (Netflix tarzı). Yalnız deneme modunda ve şifresiz profillerde. */
export function demoLogin(body: Record<string, unknown>): SessionResult {
  if (authMode() !== "optional") throw new HttpError(403, "Örnek profiller bu kurulumda kapalı.");
  const row = typeof body.userId === "string" ? userRow(body.userId) : undefined;
  if (!row) throw notFound("Profil bulunamadı.");
  if (row.password_hash !== null) throw new HttpError(403, "Bu profil şifreyle korunuyor; e-posta ve şifreyle giriş yapın.");
  return { token: createSession(row.id), user: toUser(row), office: officeInfo() };
}

export function logout(req: Request): void {
  const match = /^Bearer\s+(\S+)$/.exec((req.headers.authorization ?? "").trim());
  if (match) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash(match[1]));
}

// ------------------------------------------------------------------ kullanıcı yönetimi (büro sahibi)

function ownerCount(): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner'").get() as { n: number }).n;
}

function role(v: unknown): Role {
  if (!ROLES.includes(v as Role)) throw badRequest(`role şunlardan biri olmalı: ${ROLES.join(", ")}.`);
  return v as Role;
}

/** Yeni kullanıcı. Şifre verilmezse geçici şifre üretilir ve yalnız bu yanıtta döner. */
export function addUser(body: Record<string, unknown>): { user: OfficeUser; temporaryPassword: string | null } {
  const { plan, usage } = officeInfo();
  if (usage.users >= plan.maxUsers) {
    throw new HttpError(409, `${plan.name} paketinde en fazla ${plan.maxUsers} kullanıcı olabilir. Büro paketine geçerek kullanıcı ekleyebilirsiniz.`);
  }
  const name = text(body.name, "Ad soyad", 80);
  const mail = email(body.email);
  const r = role(body.role ?? "staff");
  if (emailTaken(mail)) throw new HttpError(409, "Bu e-posta ile kayıtlı bir kullanıcı var.");
  const temporaryPassword = body.password === undefined || body.password === null ? crypto.randomBytes(9).toString("base64url") : null;
  const pass = temporaryPassword ?? password(body.password);
  const id = nextUserId();
  db.prepare("INSERT INTO users (id, name, email, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, name, mail, r, hashPassword(pass), nowIso());
  return { user: getUser(id)!, temporaryPassword };
}

export function updateUser(id: string, body: Record<string, unknown>): OfficeUser {
  const row = userRow(id);
  if (!row) throw notFound(`Kullanıcı bulunamadı: ${id}`);
  const name = body.name === undefined ? row.name : text(body.name, "Ad soyad", 80);
  const r = body.role === undefined ? row.role : role(body.role);
  if (row.role === "owner" && r !== "owner" && ownerCount() <= 1) throw new HttpError(409, "Büroda en az bir büro sahibi kalmalı.");
  db.prepare("UPDATE users SET name = ?, role = ? WHERE id = ?").run(name, r, id);
  return getUser(id)!;
}

export function deleteUser(id: string, actor: OfficeUser): void {
  const row = userRow(id);
  if (!row) throw notFound(`Kullanıcı bulunamadı: ${id}`);
  if (id === actor.id) throw new HttpError(409, "Kendi hesabınızı silemezsiniz.");
  if (row.role === "owner" && ownerCount() <= 1) throw new HttpError(409, "Büroda en az bir büro sahibi kalmalı.");
  db.prepare("DELETE FROM users WHERE id = ?").run(id);
}

/** Kullanıcının sorumlu olduğu mükellefler (liste tümüyle değişir). */
export function setAssignments(userId: string, companyIds: unknown): OfficeUser {
  if (!userRow(userId)) throw notFound(`Kullanıcı bulunamadı: ${userId}`);
  if (!Array.isArray(companyIds) || companyIds.some((c) => typeof c !== "string")) throw badRequest("companyIds bir metin dizisi olmalı.");
  const ids = [...new Set(companyIds as string[])];
  const unknown = ids.filter((c) => !db.prepare("SELECT 1 FROM companies WHERE id = ?").get(c));
  if (unknown.length) throw badRequest(`Bilinmeyen mükellef: ${unknown.join(", ")}`);
  db.transaction(() => {
    db.prepare("DELETE FROM company_assignments WHERE user_id = ?").run(userId);
    const insert = db.prepare("INSERT INTO company_assignments (company_id, user_id) VALUES (?, ?)");
    for (const c of ids) insert.run(c, userId);
  })();
  return getUser(userId)!;
}

/** Paket seçimi (ödeme entegrasyonu yok: seçim kaydedilir). Mevcut kullanım yeni paketin sınırını aşıyorsa 409. */
export function choosePlan(planId: unknown): OfficeInfo {
  const plan = typeof planId === "string" ? planById(planId) : undefined;
  if (!plan || plan.kind === "trial") throw badRequest("Geçerli bir paket seçin.");
  if (plan.contactUs) throw new HttpError(409, `${plan.name} için fiyat görüşmeyle belirlenir; bizimle iletişime geçin.`);
  const { usage } = officeInfo();
  if (usage.users > plan.maxUsers) {
    throw new HttpError(409, `${plan.name} paketi ${plan.maxUsers} kullanıcılık; büroda ${usage.users} kullanıcı var. Önce kullanıcı sayısını azaltın ya da büro paketi seçin.`);
  }
  if (usage.companies > plan.maxCompanies) {
    throw new HttpError(409, `${plan.name} paketi ${plan.maxCompanies} mükellef içindir; portföyünüzde ${usage.companies} mükellef var.`);
  }
  db.prepare("UPDATE office SET plan = ?, trial_ends_at = NULL WHERE id = 1").run(plan.id);
  return officeInfo();
}
