import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeEInvoicesWithCore } from "../index.ts";
import type { CoreAnalyzeInput } from "../types.ts";
import { categorizeItem, EInvoiceError, looksLikeUblInvoice, parseUblInvoice, parseXml } from "./parseUblInvoice.ts";

// Sentetik UBL-TR fatura: kimlik numaraları ve adlar uydurmadır.
type Line = { name: string; qty: string; net: string; vat: string; rate: string; other?: string };
function ubl(opts: {
  profile?: string; type?: string; no?: string; date?: string; supplier?: string; buyer?: string; currency?: string;
  lines: Line[]; payable?: string; inclusive?: string; note?: string; paymentCode?: string;
}) {
  const sum = (key: "net" | "vat" | "other") => opts.lines.reduce((t, l) => t + Number(l[key] ?? 0), 0);
  const inclusive = opts.inclusive ?? (sum("net") + sum("vat") + sum("other")).toFixed(2);
  const line = (l: Line, i: number) => `
  <cac:InvoiceLine>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="C62">${l.qty}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="TRY">${l.net}</cbc:LineExtensionAmount>
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="TRY">${(Number(l.vat) + Number(l.other ?? 0)).toFixed(2)}</cbc:TaxAmount>
      ${l.other ? `<cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">${l.net}</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">${l.other}</cbc:TaxAmount><cbc:Percent>0</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:Name>ÖTV</cbc:Name><cbc:TaxTypeCode>0071</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>` : ""}
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="TRY">${l.net}</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="TRY">${l.vat}</cbc:TaxAmount>
        <cbc:Percent>${l.rate}</cbc:Percent>
        <cac:TaxCategory><cac:TaxScheme><cbc:Name>KDV</cbc:Name><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory>
      </cac:TaxSubtotal>
    </cac:TaxTotal>
    <cac:Item><cbc:Name>${l.name}</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="TRY">${l.net}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<?xml-stylesheet type="text/xsl" href="general.xslt"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <!-- sentetik test faturası -->
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>TR1.2</cbc:CustomizationID>
  <cbc:ProfileID>${opts.profile ?? "TICARIFATURA"}</cbc:ProfileID>
  <cbc:ID>${opts.no ?? "ABC2026000000123"}</cbc:ID>
  <cbc:UUID>3f2b8a10-1c2d-4e5f-8a9b-0c1d2e3f4a5b</cbc:UUID>
  <cbc:IssueDate>${opts.date ?? "2026-11-20"}</cbc:IssueDate>
  <cbc:InvoiceTypeCode>${opts.type ?? "SATIS"}</cbc:InvoiceTypeCode>
  ${opts.note ? `<cbc:Note>${opts.note}</cbc:Note>` : ""}
  <cbc:DocumentCurrencyCode>${opts.currency ?? "TRY"}</cbc:DocumentCurrencyCode>
  <cac:AdditionalDocumentReference><cbc:ID>x</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="application/xml">PHhzbDpzdHlsZXNoZWV0Lz4=</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="MERSISNO">0123456789000015</cbc:ID></cac:PartyIdentification>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">${opts.supplier ?? "1111111111"}</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>Örnek Akaryakıt &amp; Ticaret A.Ş.</cbc:Name></cac:PartyName>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">${opts.buyer ?? "2222222222"}</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>Deneme Yazılım Ltd. Şti.</cbc:Name></cac:PartyName>
  </cac:Party></cac:AccountingCustomerParty>
  ${opts.paymentCode ? `<cac:PaymentMeans><cbc:PaymentMeansCode>${opts.paymentCode}</cbc:PaymentMeansCode></cac:PaymentMeans>` : ""}
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="TRY">${(sum("vat") + sum("other")).toFixed(2)}</cbc:TaxAmount>
    ${opts.lines.map((l) => `<cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">${l.net}</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">${l.vat}</cbc:TaxAmount><cbc:Percent>${l.rate}</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:TaxTypeCode>0015</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal>`).join("")}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="TRY">${sum("net").toFixed(2)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="TRY">${sum("net").toFixed(2)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="TRY">${inclusive}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="TRY">${opts.payable ?? inclusive}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>${opts.lines.map(line).join("")}
</Invoice>`;
}

const input = (vehicles: CoreAnalyzeInput["company"]["vehicles"] = []): CoreAnalyzeInput => ({
  imageBase64: "", mimeType: "application/xml", imageHash: "", existingFingerprints: [],
  company: {
    id: "test", name: "Deneme Yazılım", vkn: "2222222222", naceCode: "62.01", naceDescription: "Bilgisayar programlama",
    ledgerType: "bilanco", companyCardLast4: [], vehicles,
  },
});

test("UBL e-Fatura: satırlar, KDV, satıcı ve alıcı yapay zekâsız okunur", () => {
  const xml = ubl({ lines: [
    { name: "Kurşunsuz Benzin 95", qty: "40", net: "1500.00", vat: "300.00", rate: "20" },
    { name: "A4 Fotokopi Kağıdı", qty: "2", net: "250.00", vat: "50.00", rate: "20" },
  ], paymentCode: "42" });
  assert.equal(looksLikeUblInvoice(xml), true);
  const parsed = parseUblInvoice(xml);
  assert.equal(parsed.receipt.merchantName, "Örnek Akaryakıt & Ticaret A.Ş.");
  assert.equal(parsed.receipt.merchantVkn, "1111111111");
  assert.equal(parsed.buyerTaxId, "2222222222");
  assert.equal(parsed.receipt.documentType, "fatura");
  assert.equal(parsed.receipt.receiptNo, "ABC2026000000123");
  assert.equal(parsed.receipt.paymentMethod, "bank_transfer");
  assert.deepEqual(parsed.receipt.lineItems.map((l) => l.category), ["fuel", "office_supply"]);
  assert.equal(parsed.receipt.grandTotal, 2100);
  assert.deepEqual(parsed.lines, [{ net: 150000, vat: 30000, gross: 180000 }, { net: 25000, vat: 5000, gross: 30000 }]);

  const { results, errors } = analyzeEInvoicesWithCore(input(), [{ name: "f.xml", hash: "h1", xml }]);
  assert.deepEqual(errors, []);
  const [r] = results;
  assert.equal(r.extractionMethod, "xml");
  assert.equal(r.aiUsage, null);
  assert.equal(r.deductibleVat, 350);
  assert.equal(r.deductibleExpense, 1750);
  const debit = r.journalEntries.reduce((t, e) => t + e.debit, 0);
  const credit = r.journalEntries.reduce((t, e) => t + e.credit, 0);
  assert.equal(Math.round(debit * 100), Math.round(credit * 100));
  assert.ok(r.journalEntries.some((e) => e.accountCode === "102"));
});

test("UBL: notta plaka → kayıtlı binek araçta %70/%30, alkol satırı KKEG", () => {
  const xml = ubl({ note: "Araç plakası: 34 ABC 123", lines: [
    { name: "MOTORIN", qty: "30", net: "1000.00", vat: "200.00", rate: "20" },
  ], paymentCode: "10" });
  const [fuel] = analyzeEInvoicesWithCore(input([{ plate: "34ABC123", vehicleType: "binek" }]), [{ name: "a.xml", hash: "h2", xml }]).results;
  assert.equal(fuel.plateDetected, "34ABC123");
  assert.equal(fuel.deductibleExpense, 700);
  assert.equal(fuel.deductibleVat, 140);
  assert.equal(fuel.kkegTotal, 360);

  const dinner = ubl({ no: "ABC2026000000124", lines: [
    { name: "Akşam yemeği menü", qty: "2", net: "1000.00", vat: "100.00", rate: "10" },
    { name: "Rakı 35cl", qty: "1", net: "500.00", vat: "100.00", rate: "20" },
  ], paymentCode: "10" });
  const [r] = analyzeEInvoicesWithCore(input(), [{ name: "b.xml", hash: "h3", xml: dinner }]).results;
  assert.equal(r.kkegTotal, 600);
  assert.equal(r.deductibleVat, 100);
});

test("UBL: ÖTV gider matrahına eklenir; mükerrer ve kendi satış faturası yakalanır", () => {
  const xml = ubl({ lines: [{ name: "Motorin", qty: "10", net: "600.00", vat: "200.00", rate: "20", other: "400.00" }], paymentCode: "10" });
  const parsed = parseUblInvoice(xml);
  assert.deepEqual(parsed.lines, [{ net: 100000, vat: 20000, gross: 120000 }]);

  const both = analyzeEInvoicesWithCore(input(), [
    { name: "a.xml", hash: "same", xml }, { name: "a-kopya.xml", hash: "same", xml },
  ]).results;
  assert.equal(both[1].status, "invalid");
  assert.ok(both[1].flags.some((f) => f.code === "DUPLICATE_RECEIPT"));

  const own = ubl({ supplier: "2222222222", buyer: "3333333333", lines: [{ name: "Yazılım lisansı", qty: "1", net: "100.00", vat: "20.00", rate: "20" }] });
  const [sale] = analyzeEInvoicesWithCore(input(), [{ name: "s.xml", hash: "h4", xml: own }]).results;
  assert.ok(sale.flags.some((f) => f.code === "OWN_SALES_INVOICE"));
  assert.notEqual(sale.status, "pre_approved");
});

test("UBL: belge düzeyinde iskontoda KDV gruplarına düşülür; e-Arşiv ve hatalar", () => {
  const xml = ubl({ profile: "EARSIVFATURA", lines: [{ name: "Toner", qty: "1", net: "1000.00", vat: "200.00", rate: "20" }], inclusive: "1100.00" })
    .replace(/<cac:TaxTotal>\s*<cbc:TaxAmount currencyID="TRY">200.00<\/cbc:TaxAmount>\s*<cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">1000.00/, '<cac:TaxTotal><cbc:TaxAmount currencyID="TRY">183.33</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">916.67')
    .replace('<cbc:TaxAmount currencyID="TRY">200.00</cbc:TaxAmount><cbc:Percent>20</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:TaxTypeCode>', '<cbc:TaxAmount currencyID="TRY">183.33</cbc:TaxAmount><cbc:Percent>20</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:TaxTypeCode>');
  const parsed = parseUblInvoice(xml);
  assert.equal(parsed.receipt.documentType, "e_arsiv");
  assert.deepEqual(parsed.lines, [{ net: 91667, vat: 18333, gross: 110000 }]);
  assert.equal(parsed.receipt.lineItems[0].category, "office_supply");

  assert.throws(() => parseUblInvoice(ubl({ currency: "USD", lines: [{ name: "x", qty: "1", net: "1.00", vat: "0.20", rate: "20" }] })), EInvoiceError);
  assert.throws(() => parseXml('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>'), /DTD/);
  assert.throws(() => parseXml("<a><b></a>"), EInvoiceError);
  const { results, errors } = analyzeEInvoicesWithCore(input(), [{ name: "bozuk.xml", hash: "h5", xml: "<Invoice><cbc:ID>1" }]);
  assert.equal(results.length, 0);
  assert.equal(errors[0].name, "bozuk.xml");
});

test("Kalem kategorisi: Türkçe karakterler ve kelime sınırı", () => {
  assert.equal(categorizeItem("Kurşunsuz benzin"), "fuel");
  assert.equal(categorizeItem("ŞARAP"), "alcohol");
  assert.equal(categorizeItem("Otopark ücreti"), "transport");
  assert.equal(categorizeItem("Danışmanlık hizmeti"), "other");
  assert.equal(categorizeItem("SUNUCU KİRALAMA"), "other");
});

test("XML ayrıştırıcı büyük girdide doğrusal kalır", () => {
  const big = `<r>${"<a x='1>2'>t&amp;</a>".repeat(50_000)}</r>`;
  const started = Date.now();
  const root = parseXml(big);
  assert.equal(root.children[0].children.length, 50_000);
  assert.equal(root.children[0].children[0].attrs.x, "1>2");
  assert.ok(Date.now() - started < 2000);
});
