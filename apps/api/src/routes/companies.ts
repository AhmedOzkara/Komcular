import { Router } from "express";
import { HttpError, badRequest } from "../http";
import { createCompany, findCompanyByVkn, getCompany, getCompanyProfile, listCompanies, updateCompany } from "../repo";
import { LEDGER_TYPES, VEHICLE_TYPES, type CompanyProfile, type LedgerType, type Vehicle, type VehicleType } from "../types";

export const companiesRouter = Router();

companiesRouter.get("/", (_req, res) => {
  res.json({ companies: listCompanies() });
});

/**
 * Yeni mükellef ekler (201) veya aynı VKN / id'ye sahip mükellefi günceller (200).
 * Güncellemede plakalar ve kart numaraları mevcut listeye eklenir (aynı plaka gelirse türü güncellenir).
 */
companiesRouter.post("/", (req, res) => {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw badRequest("JSON gövde bekleniyor.");
  const input = parseCompanyInput(body as Record<string, unknown>);

  const byId = input.id ? getCompanyProfile(input.id) : undefined;
  const byVkn = input.vkn ? findCompanyByVkn(input.vkn) : undefined;
  if (byId && byVkn && byId.id !== byVkn.id) {
    throw new HttpError(409, `Bu VKN başka bir mükellefe kayıtlı (${byVkn.id}).`);
  }
  const existing = byId ?? byVkn;

  if (existing) {
    if (input.vkn && input.vkn !== existing.vkn) throw badRequest("Kayıtlı mükellefin VKN'si değiştirilemez.");
    updateCompany({
      ...existing,
      name: input.name ?? existing.name,
      naceCode: input.naceCode ?? existing.naceCode,
      naceDescription: input.naceDescription ?? existing.naceDescription,
      ledgerType: input.ledgerType ?? existing.ledgerType,
      whatsappPhone: input.whatsappPhone !== undefined ? input.whatsappPhone : existing.whatsappPhone,
      companyCardLast4: [...new Set([...existing.companyCardLast4, ...(input.companyCardLast4 ?? [])])],
      vehicles: mergeVehicles(existing.vehicles, input.vehicles ?? []),
    });
    res.json({ company: getCompany(existing.id) });
    return;
  }

  if (input.id) throw new HttpError(404, `Güncellenecek mükellef bulunamadı: ${input.id}`);
  const missing = (["name", "vkn", "naceCode", "ledgerType"] as const).filter((k) => !input[k]);
  if (missing.length) throw badRequest(`Yeni mükellef için zorunlu alanlar eksik: ${missing.join(", ")}`);

  const profile: CompanyProfile = {
    id: uniqueCompanyId(input.name!, input.vkn!),
    name: input.name!,
    vkn: input.vkn!,
    naceCode: input.naceCode!,
    naceDescription: input.naceDescription ?? "",
    ledgerType: input.ledgerType!,
    whatsappPhone: input.whatsappPhone ?? null,
    companyCardLast4: [...new Set(input.companyCardLast4 ?? [])],
    vehicles: mergeVehicles([], input.vehicles ?? []),
  };
  createCompany(profile);
  res.status(201).json({ company: getCompany(profile.id) });
});

// ---------------------------------------------------------------- doğrulama

interface CompanyInput {
  id?: string;
  name?: string;
  vkn?: string;
  naceCode?: string;
  naceDescription?: string;
  ledgerType?: LedgerType;
  whatsappPhone?: string | null;
  companyCardLast4?: string[];
  vehicles?: Vehicle[];
}

const optionalString = (body: Record<string, unknown>, key: string, max = 200): string | undefined => {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw badRequest(`${key} metin olmalı.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw badRequest(`${key} en fazla ${max} karakter olabilir.`);
  return trimmed || undefined;
};

function parseCompanyInput(body: Record<string, unknown>): CompanyInput {
  const input: CompanyInput = {
    id: optionalString(body, "id", 80),
    name: optionalString(body, "name"),
    vkn: optionalString(body, "vkn", 11),
    naceCode: optionalString(body, "naceCode", 10),
    naceDescription: optionalString(body, "naceDescription"),
  };

  if (input.vkn && !/^\d{10,11}$/.test(input.vkn)) throw badRequest("vkn 10 haneli VKN veya 11 haneli TCKN olmalı.");
  if (input.naceCode && !/^\d{2}(\.\d{1,2}){0,2}$/.test(input.naceCode)) {
    throw badRequest('naceCode "62.01" biçiminde olmalı.');
  }

  if (body.ledgerType !== undefined) {
    if (!LEDGER_TYPES.includes(body.ledgerType as LedgerType)) throw badRequest('ledgerType "bilanco" veya "isletme" olmalı.');
    input.ledgerType = body.ledgerType as LedgerType;
  }

  if (body.whatsappPhone !== undefined) {
    const raw = optionalString(body, "whatsappPhone", 30);
    input.whatsappPhone = raw ? normalizePhone(raw) : null;
  }

  if (body.companyCardLast4 !== undefined) {
    const cards = body.companyCardLast4;
    if (!Array.isArray(cards) || cards.some((c) => typeof c !== "string" || !/^\d{4}$/.test(c))) {
      throw badRequest('companyCardLast4 4 haneli metinlerden oluşan bir dizi olmalı (ör. ["4821"]).');
    }
    input.companyCardLast4 = cards as string[];
  }

  if (body.vehicles !== undefined) {
    if (!Array.isArray(body.vehicles)) throw badRequest("vehicles bir dizi olmalı: [{ plate, vehicleType }].");
    input.vehicles = body.vehicles.map((v: unknown, i: number) => {
      const item = (v ?? {}) as Record<string, unknown>;
      const plate = typeof item.plate === "string" ? formatPlate(item.plate) : null;
      if (!plate) throw badRequest(`vehicles[${i}].plate geçersiz (ör. "34 TKN 01").`);
      if (!VEHICLE_TYPES.includes(item.vehicleType as VehicleType)) {
        throw badRequest(`vehicles[${i}].vehicleType "binek" veya "ticari" olmalı.`);
      }
      return { plate, vehicleType: item.vehicleType as VehicleType };
    });
  }

  return input;
}

/** "34tkn01" / "34 TKN 01" → "34 TKN 01"; geçersizse null. */
function formatPlate(raw: string): string | null {
  const match = raw.toUpperCase().replace(/\s+/g, "").match(/^(\d{2})([A-Z]{1,3})(\d{2,5})$/);
  return match ? `${match[1]} ${match[2]} ${match[3]}` : null;
}

function normalizePhone(raw: string): string {
  let digits = raw.replace(/[\s\-()]/g, "");
  if (/^0\d{10}$/.test(digits)) digits = `+9${digits}`;
  else if (/^5\d{9}$/.test(digits)) digits = `+90${digits}`;
  else if (/^\d{11,15}$/.test(digits)) digits = `+${digits}`;
  if (!/^\+\d{10,15}$/.test(digits)) throw badRequest('whatsappPhone geçersiz (ör. "+905551112233").');
  return digits;
}

function mergeVehicles(current: Vehicle[], incoming: Vehicle[]): Vehicle[] {
  const byPlate = new Map(current.map((v) => [v.plate, v]));
  for (const v of incoming) byPlate.set(v.plate, v);
  return [...byPlate.values()];
}

const TR_ASCII: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" };

function uniqueCompanyId(name: string, vkn: string): string {
  const slug =
    name
      .toLocaleLowerCase("tr-TR")
      .replace(/[çğıöşü]/g, (ch) => TR_ASCII[ch])
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .split(/[^a-z0-9]+/)
      .find(Boolean) ?? "mukellef";
  const candidates = [`cmp_${slug}`, `cmp_${slug}_${vkn.slice(-4)}`, `cmp_${slug}_${vkn}`];
  return candidates.find((id) => !getCompanyProfile(id)) ?? `cmp_${vkn}_${Date.now()}`;
}
