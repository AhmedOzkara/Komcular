import { Router } from "express";
import {
  ROLE_LABEL,
  addUser,
  authMode,
  choosePlan,
  currentUser,
  deleteUser,
  demoLogin,
  listUsers,
  login,
  logout,
  officeInfo,
  register,
  requireOwner,
  setAssignments,
  updateUser,
} from "../office";
import { PLANS, PRICE_NOTE } from "../plans";

const body = (b: unknown) => (b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : {});

// ---------------------------------------------------------------- /api/auth

export const authRouter = Router();

// POST /api/auth/register { officeName, name, email, password } → büro sahibi + oturum
authRouter.post("/register", (req, res) => {
  res.status(201).json(register(body(req.body)));
});

// POST /api/auth/login { email, password }
authRouter.post("/login", (req, res) => {
  res.json(login(body(req.body)));
});

// POST /api/auth/demo-login { userId } → örnek profil (yalnız deneme modunda)
authRouter.post("/demo-login", (req, res) => {
  res.json(demoLogin(body(req.body)));
});

authRouter.post("/logout", (req, res) => {
  logout(req);
  res.json({ ok: true });
});

// GET /api/auth/me → oturumdaki kullanıcı (deneme modunda token yoksa büro sahibi örnek profili), büro ve profiller
authRouter.get("/me", (req, res) => {
  let user = null;
  try {
    user = currentUser(req);
  } catch {
    /* zorunlu modda oturum yok */
  }
  const office = officeInfo();
  // Profil seçici için yalnız örnek profiller listelenir (deneme modu); e-posta gösterilmez.
  const demoProfiles =
    authMode() === "optional" ? listUsers().filter((u) => u.isDemo).map(({ id, name, role }) => ({ id, name, role, roleLabel: ROLE_LABEL[role] })) : [];
  res.json({ user, office, demoProfiles, signedIn: !!req.headers.authorization });
});

// ---------------------------------------------------------------- /api/plans, /api/office

export const officeRouter = Router();

officeRouter.get("/plans", (_req, res) => {
  res.json({ plans: PLANS, priceNote: PRICE_NOTE });
});

officeRouter.get("/office", (req, res) => {
  const me = currentUser(req);
  res.json({ office: officeInfo(), users: listUsers(), me, roleLabels: ROLE_LABEL });
});

// POST /api/office/plan { planId } — ödeme entegrasyonu yok; seçim kaydedilir
officeRouter.post("/office/plan", (req, res) => {
  requireOwner(req);
  res.json({ office: choosePlan(body(req.body).planId) });
});

// POST /api/office/users { name, email, role, password? } → yeni kullanıcı (şifre yoksa geçici şifre bir kez döner)
officeRouter.post("/office/users", (req, res) => {
  requireOwner(req);
  res.status(201).json(addUser(body(req.body)));
});

officeRouter.patch("/office/users/:id", (req, res) => {
  requireOwner(req);
  res.json({ user: updateUser(req.params.id, body(req.body)) });
});

officeRouter.delete("/office/users/:id", (req, res) => {
  const actor = requireOwner(req);
  deleteUser(req.params.id, actor);
  res.json({ ok: true });
});

// PUT /api/office/users/:id/companies { companyIds } → sorumlu olduğu mükellefler
officeRouter.put("/office/users/:id/companies", (req, res) => {
  requireOwner(req);
  res.json({ user: setAssignments(req.params.id, body(req.body).companyIds) });
});
