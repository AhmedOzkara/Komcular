import { Router } from "express";
import { EXPORT_FORMATS, buildExport, type ExportFormat } from "../export";
import { badRequest, notFound } from "../http";
import { getCompanyProfile } from "../repo";

export const exportRouter = Router();

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// GET /api/export?companyId=cmp_teknoyildiz&format=luca_csv[&includePreApproved=true]
// Onaylı fişlerin yevmiye satırlarını indirilebilir dosya olarak döner (Content-Disposition: attachment).
exportRouter.get("/export", (req, res) => {
  const companyId = text(req.query.companyId);
  if (!companyId) throw badRequest("companyId zorunludur.");
  const company = getCompanyProfile(companyId);
  if (!company) throw notFound(`Mükellef bulunamadı: ${companyId}`);

  const format = text(req.query.format) as ExportFormat | undefined;
  if (!format || !EXPORT_FORMATS.includes(format)) {
    throw badRequest(`format şunlardan biri olmalı: ${EXPORT_FORMATS.join(", ")}`);
  }
  const includePreApproved = ["true", "1"].includes(text(req.query.includePreApproved) ?? "");

  const file = buildExport(company, format, { includePreApproved });
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
  res.setHeader("Cache-Control", "no-store"); // mali veri: tarayıcı/proxy önbelleğine yazılmasın
  res.send(file.body);
});
