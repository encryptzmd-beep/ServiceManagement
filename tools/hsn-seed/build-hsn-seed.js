#!/usr/bin/env node
/*
 * Builds EncryptzAPI/Database/MainDB/110_Hsn_Sac_Seed.sql: the standard HSN / SAC list with GST rates
 * prepared from the CBIC rate notifications. Every rate is seeded as NOT verified: a platform admin checks
 * each one in the platform console (HSN / SAC) and marks it verified.
 *
 *   node tools/hsn-seed/build-hsn-seed.js <HSN_SAC.xlsx> <9-2025-CTR.pdf> <10-2025-CTR.pdf> [--report]
 *
 * Sources (download them first; the files are read, never run):
 *   HSN_SAC.xlsx      GST portal HSN / SAC directory, https://tutorial.gst.gov.in/downloads/HSN_SAC.xlsx
 *   9/2025-CT(Rate)   goods rate schedules from 22-09-2025 (CBIC taxinformation 1010436)
 *   10/2025-CT(Rate)  exempt goods from 22-09-2025 (CBIC taxinformation 1010437)
 *
 * How a goods code gets its rate: the schedule entries whose code is the longest prefix of it (an
 * "Except" entry is left out); two or more different rates at that length become rates "by description"
 * pointing at the schedule rows; no entry at all = 18 % (the "goods not specified elsewhere" entry of
 * Schedule II); an exemption of 10/2025 at the same or a longer prefix adds a 0 % rate. Services take the
 * general 18 % rate. Later amendments (19/2025, 1/2026 …) are not read: the platform admin adds them.
 * Needs pdftotext (Git for Windows has it) and exceljs (encryptzUI/node_modules).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'EncryptzAPI', 'Database', 'MainDB', '110_Hsn_Sac_Seed.sql');
const FROM = '2025-09-22';
const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7 };

/** pdftotext -layout of a PDF. */
function pdfText(file) {
  return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

/** "0507 (Except 050790)", "0802, 0813", "2202 99 90" → { codes, except }. */
function parseCodes(chunk) {
  const except = [];
  const body = chunk.replace(/\(\s*except([^)]*)\)/gi, (_, x) => { except.push(...digitsList(x)); return ' '; });
  return { codes: digitsList(body), except };
}
function digitsList(s) {
  return s.split(/,|\bor\b|\band\b|;/i)
    .map(p => p.replace(/[^0-9 ]/g, ' ').trim().replace(/\s+/g, ''))
    .filter(c => [2, 4, 6, 8].includes(c.length));
}

/**
 * The entries of a rate notification: { sch, sno, rate (full GST %), codes, except }.
 * `rateOf` turns the schedule number into the full GST rate; null = the notification has no schedules
 * (10/2025: one list, rate 0).
 */
function parseEntries(text, rateOf) {
  const out = [];
  let sch = rateOf ? 0 : 1;
  let rate = rateOf ? null : 0;
  let skip = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\f/g, '');
    const h = rateOf && /Schedule\s*(VII|VI|IV|V|III|II|I)\s*[-–]\s*([\d.]+)\s*%/.exec(line);
    if (h) { sch = ROMAN[h[1]]; rate = rateOf(+h[2]); skip = false; continue; }
    if (/^\s*List\s+\d/.test(line) || /^\s*Explanation/i.test(line) || /^\s*ANNEXURE/i.test(line)) { skip = true; continue; }
    if (skip || rate == null) continue;
    const m = /^\s*(\d{1,4})\.\s+(.+)$/.exec(line);
    if (!m) continue;
    const chunk = m[2].split(/\s{2,}/)[0];
    if (!/^\d/.test(chunk.trim())) continue;
    const { codes, except } = parseCodes(chunk);
    if (codes.length) out.push({ sch, sno: +m[1], rate, codes, except });
  }
  return out;
}

/** The rates of one goods code from the entries (longest prefix wins). */
function ratesOf(code, entries, exempt) {
  const match = list => {
    let best = 0, hits = [];
    for (const e of list) for (const c of e.codes) {
      if (!code.startsWith(c) || e.except.some(x => code.startsWith(x))) continue;
      if (c.length > best) { best = c.length; hits = [e]; } else if (c.length === best && !hits.includes(e)) hits.push(e);
    }
    return { best, hits };
  };
  const g = match(entries);
  const x = match(exempt);
  const rows = [];
  const exemptOnly = x.hits.length && x.best > g.best;          // the exemption is the more exact entry
  if (!exemptOnly) {
    if (!g.hits.length) rows.push({ rate: 18, src: '9/2025-CT(R) Sch II, goods not specified elsewhere' });
    for (const e of g.hits) rows.push({ rate: e.rate, src: `9/2025-CT(R) Sch ${Object.keys(ROMAN)[e.sch - 1]} S.No ${e.sno}` });
  }
  if (x.hits.length && x.best >= g.best) for (const e of x.hits) rows.push({ rate: 0, src: `10/2025-CT(R) S.No ${e.sno} (exempt)` });
  // one row per distinct rate (sources joined)
  const by = new Map();
  for (const r of rows) by.set(r.rate, by.has(r.rate) ? `${by.get(r.rate)}; ${r.src}` : r.src);
  return [...by].map(([rate, src]) => ({ rate, src: src.length > 200 ? src.slice(0, 197) + '...' : src }));
}

const q = s => "N'" + String(s).replace(/'/g, "''") + "'";
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();

async function main() {
  const [xlsx, pdf9, pdf10] = process.argv.slice(2).filter(a => !a.startsWith('--'));
  if (!xlsx || !pdf9 || !pdf10) { console.error('Usage: build-hsn-seed.js <HSN_SAC.xlsx> <9-2025.pdf> <10-2025.pdf> [--report]'); process.exit(2); }
  const ExcelJS = require(path.join(ROOT, 'encryptzUI', 'node_modules', 'exceljs'));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(xlsx);
  const codes = new Map();
  for (const [sheet, kind] of [['HSN_MSTR', 'G'], ['SAC_MSTR', 'S']]) {
    const ws = wb.getWorksheet(sheet);
    if (!ws) throw new Error(`Sheet ${sheet} not found in ${xlsx}`);
    ws.eachRow((row, n) => {
      if (n === 1) return;
      let code = clean(row.getCell(1).text).replace(/\D/g, '');
      const desc = clean(row.getCell(2).text);
      if (kind === 'G' && code.length % 2 === 1) code = '0' + code;          // a lost leading zero
      if (!code || !desc || code.length > 8 || codes.has(code)) return;
      codes.set(code, { kind, desc: desc.slice(0, 2000) });
    });
  }

  const t9 = pdfText(pdf9);
  if (!/9\/2025-Central Tax \(Rate\)/i.test(t9)) throw new Error(`${pdf9} is not notification 9/2025-Central Tax (Rate).`);
  const t10 = pdfText(pdf10);
  if (!/10\/2025-Central Tax \(Rate\)/i.test(t10)) throw new Error(`${pdf10} is not notification 10/2025-Central Tax (Rate).`);
  const entries = parseEntries(t9, cgst => +(cgst * 2).toFixed(3));
  const exempt = parseEntries(t10, null);

  const rates = [];
  const stat = { goods: 0, services: 0, multi: 0, residual: 0, exempt: 0 };
  for (const [code, c] of codes) {
    if (c.kind === 'S') {
      stat.services++;
      if (code.length >= 4) rates.push({ code, rate: 18, src: '11/2017-CT(R) as amended by 15/2025: general rate for services' });
      continue;
    }
    stat.goods++;
    if (code.length < 4) continue;                                           // a chapter: no rate of its own
    const rs = ratesOf(code, entries, exempt);
    if (rs.length > 1) stat.multi++;
    if (rs.some(r => r.src.includes('not specified'))) stat.residual++;
    if (rs.some(r => r.rate === 0)) stat.exempt++;
    for (const r of rs) rates.push({ code, rate: r.rate, src: r.src, multi: rs.length > 1 });
  }

  if (process.argv.includes('--report')) {
    console.log(JSON.stringify({ codes: codes.size, ...stat, entries: entries.length, exemptEntries: exempt.length, rates: rates.length,
      bySchedule: entries.reduce((a, e) => (a[e.rate] = (a[e.rate] || 0) + 1, a), {}) }, null, 1));
  }

  const L = [];
  L.push(`/* =============================================================================
   MainDB 110: standard HSN / SAC list with GST rates (seed). GENERATED by
   tools/hsn-seed/build-hsn-seed.js from the GST portal HSN / SAC directory and CBIC notifications
   9/2025-CT(Rate) (goods) and 10/2025-CT(Rate) (exempt goods), rates from ${FROM}.
   Every rate is NOT verified: a platform admin checks each in the platform console.
   Safe to re-run: a code already present is left as it is; rates are added only to a code with none.
   Needs MainDB 109.
   ============================================================================= */
SET NOCOUNT ON;
IF OBJECT_ID('dbo.HsnSac') IS NULL OR OBJECT_ID('dbo.HsnSacRate') IS NULL
    THROW 50001, 'Run MainDB 109_Hsn_Sac_Master.sql first.', 1;
GO
`);
  const list = [...codes];
  for (let i = 0; i < list.length; i += 900) {
    L.push('INSERT INTO dbo.HsnSac (Code, Kind, Description)\nSELECT v.Code, v.Kind, v.Description FROM (VALUES');
    L.push(list.slice(i, i + 900).map(([code, c]) => `(${q(code)}, '${c.kind}', ${q(c.desc)})`).join(',\n'));
    L.push(') v (Code, Kind, Description)\nWHERE NOT EXISTS (SELECT 1 FROM dbo.HsnSac h WHERE h.Code = v.Code);\nGO\n');
  }
  for (let i = 0; i < rates.length; i += 900) {
    L.push(`INSERT INTO dbo.HsnSacRate (HsnSacId, FromDate, CondType, CondText, GstRate, Source, IsVerified)
SELECT h.HsnSacId, '${FROM}', v.CondType, v.CondText, v.GstRate, v.Source, 0 FROM (VALUES`);
    L.push(rates.slice(i, i + 900).map(r => `(${q(r.code)}, ${r.multi ? 3 : 0}, ${r.multi ? q('As described in ' + r.src.split(';')[0]) : 'NULL'}, ${r.rate}, ${q(r.src)})`).join(',\n'));
    L.push(`) v (Code, CondType, CondText, GstRate, Source)
JOIN dbo.HsnSac h ON h.Code = v.Code
WHERE NOT EXISTS (SELECT 1 FROM dbo.HsnSacRate r WHERE r.HsnSacId = h.HsnSacId AND r.CreatedBy IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM dbo.HsnSacRate r WHERE r.HsnSacId = h.HsnSacId AND r.Source = v.Source AND r.GstRate = v.GstRate);
GO
`);
  }
  L.push(`PRINT 'HSN / SAC seed: ${codes.size} codes, ${rates.length} rates (not verified).';\nGO\n`);
  fs.writeFileSync(OUT, L.join('\n').replace(/\r\n/g, '\n'));
  console.log(`Wrote ${path.relative(ROOT, OUT)}: ${codes.size} codes, ${rates.length} rates.`);
}

if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); });
module.exports = { parseCodes, parseEntries, ratesOf };
