import { Router } from "express";
import { EXPORT_FORMATS, buildExport, type ExportFormat } from "../export";
import { badRequest, notFound } from "../http";
import { getCompanyProfile } from "../repo";

export const exportRouter = Router();

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// GET /api/export?companyId=cmp_teknoyildiz&format=luca_csv[&includePreApproved=true][&skipUnbalanced=true][&period=2026-12]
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
  const flag = (v: unknown) => ["true", "1"].includes(text(v) ?? "");
  const includePreApproved = flag(req.query.includePreApproved);
  // Müşavir bilerek seçerse Borç = Alacak denetiminden geçmeyen fişler atlanır; atlananlar başlıklarda bildirilir.
  const skipUnbalanced = flag(req.query.skipUnbalanced);
  // İsteğe bağlı dönem (YYYY-AA): yalnız o ayın belgeleri aktarılır. Verilmezse tüm dönemler (eski davranış).
  const period = text(req.query.period);
  if (period && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw badRequest('period "2026-12" biçiminde olmalı.');

  const file = buildExport(company, format, { includePreApproved, skipUnbalanced, period });
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${file.fileName}"`);
  res.setHeader("Cache-Control", "no-store"); // mali veri: tarayıcı/proxy önbelleğine yazılmasın
  if (file.skipped.length > 0) {
    res.setHeader("X-Export-Skipped-Count", String(file.skipped.length));
    res.setHeader("X-Export-Skipped-Ids", file.skipped.map((s) => s.id).join(","));
  }
  res.send(file.body);
});
