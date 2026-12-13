/**
 * Downloads of the report pages: Excel (exceljs; Summary and Details sheets), PDF (jspdf) and Print (a hidden
 * frame, so the browser print dialog opens with no new window). All three have the same layout: the company
 * header (logo, name, address, GSTIN, phone, e-mail), the report title and sub title (period and filters),
 * the view on screen (the summary table, or the records group by group), and a footer with who made it, when,
 * and the page number.
 */

export interface ReportCompanyInfo { name: string; address?: string | null; gstin?: string | null; email?: string | null; phone?: string | null; }

export interface ReportDoc {
  company: ReportCompanyInfo;
  /** PNG data URL of the logo, or null to leave it out. */
  logo: string | null;
  /** "Ticket report" */
  report: string;
  /** "Support tickets by tenant" */
  title: string;
  /** "Period: 01-12-2026 to 13-12-2026 · Sales partner: All partners · Application: All applications" */
  subtitle: string;
  /** "13-12-2026 22:50" */
  generatedAt: string;
  generatedBy: string;
  /** Without the extension. */
  fileName: string;
  /** "Summary" or "Details": the sheet name in Excel. */
  view: string;
  /** The tables in order: the summary (one block, Total last) or one block per group of records. */
  blocks: ReportBlock[];
}

export interface ReportBlock {
  /** "Summary", or "Felix Fitness: 14 tickets" */
  heading: string;
  /** Header row first. */
  rows: string[][];
  /** The last row is a total (bold). */
  total: boolean;
}

/** The widest table of the document, in columns. */
const widest = (doc: ReportDoc) => Math.max(0, ...doc.blocks.map(b => b.rows[0]?.length ?? 0));

const NAVY = '1B4A7A';

/** The company's contact line: "GSTIN 32ABCDE1234F1Z5 · Phone 0484 2345678 · info@encryptz.in". */
export function contactLine(c: ReportCompanyInfo): string {
  return [c.gstin ? `GSTIN ${c.gstin}` : '', c.phone ? `Phone ${c.phone}` : '', c.email ?? ''].filter(Boolean).join(' · ');
}

/** The footer: "Encryptz platform console · Generated 13-12-2026 22:50 by Platform Administrator · Confidential". */
export function footerText(doc: ReportDoc): string {
  return `${doc.company.name} platform console · Generated ${doc.generatedAt} by ${doc.generatedBy} · Confidential`;
}

const isNumber = (v: string) => /^-?\d+(\.\d+)?$/.test(v);
const numberLike = (v: string) => !v || isNumber(v) || /^[\d.]+ d$|^\d+%$|^—$/.test(v);

/** Which columns hold figures (right-aligned): every row below the header is a number, "1.6 d", "30%" or empty. */
export function numericColumns(rows: string[][]): boolean[] {
  return (rows[0] ?? []).map((_, i) => rows.length > 1 && rows.slice(1).every(r => numberLike(r[i] ?? '')));
}

/** A cell for Excel: whole numbers and decimals as numbers, the rest as text. */
export function excelCell(v: string): string | number {
  return isNumber(v) ? Number(v) : v;
}

let logoCache: Promise<string | null> | null = null;

/** The platform logo (public/logo.png) as a small PNG data URL; null when it cannot be read. */
export function loadLogo(src = 'logo.png'): Promise<string | null> {
  logoCache ??= (async () => {
    try {
      const blob = await (await fetch(src)).blob();
      const img = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 128;
      canvas.getContext('2d')!.drawImage(img, 0, 0, 128, 128);
      return canvas.toDataURL('image/png');
    } catch {
      return null;
    }
  })();
  return logoCache;
}

// ── Excel ─────────────────────────────────────────────────────────────────────────────────

export async function downloadExcel(doc: ReportDoc, load: () => Promise<any> = () => import('exceljs')): Promise<void> {
  const mod = await load();
  const Workbook = (mod.default ?? mod).Workbook ?? mod.Workbook;
  const wb = new Workbook();
  wb.creator = doc.generatedBy;
  const logo = doc.logo ? wb.addImage({ base64: doc.logo, extension: 'png' }) : null;
  addSheet(wb, doc.view, doc, logo);
  const buffer = await wb.xlsx.writeBuffer();
  save(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), doc.fileName + '.xlsx');
}

function addSheet(wb: any, name: string, doc: ReportDoc, logo: number | null): void {
  const cols = Math.max(1, widest(doc));
  const ws = wb.addWorksheet(name, { pageSetup: { orientation: cols > 6 ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const indent = logo !== null ? 5 : 0;
  const line = (text: string, font: object, height?: number) => {
    const r = ws.addRow([text]);
    ws.mergeCells(r.number, 1, r.number, cols);
    r.getCell(1).font = font;
    r.getCell(1).alignment = { indent, vertical: 'middle' };
    if (height) r.height = height;
    return r;
  };
  line(doc.company.name, { bold: true, size: 15, color: { argb: 'FF' + NAVY } }, 22);
  line(doc.company.address ?? '', { size: 10, color: { argb: 'FF5A6A7E' } });
  line(contactLine(doc.company), { size: 10, color: { argb: 'FF5A6A7E' } });
  if (logo !== null) ws.addImage(logo, { tl: { col: 0.1, row: 0.15 }, ext: { width: 52, height: 52 } });
  const rule = ws.addRow([]);
  for (let i = 1; i <= cols; i++) rule.getCell(i).border = { bottom: { style: 'medium', color: { argb: 'FF' + NAVY } } };
  ws.addRow([]);
  const title = ws.addRow([`${doc.report}: ${doc.title}`]);
  ws.mergeCells(title.number, 1, title.number, cols);
  title.getCell(1).font = { bold: true, size: 13, color: { argb: 'FF1A2332' } };
  const sub = ws.addRow([doc.subtitle]);
  ws.mergeCells(sub.number, 1, sub.number, cols);
  sub.getCell(1).font = { size: 10, color: { argb: 'FF5A6A7E' } };
  ws.addRow([]);

  let firstHead = 0;
  for (const b of doc.blocks) {
    const rows = b.rows;
    const h = ws.addRow([b.heading]);
    h.getCell(1).font = { bold: true, size: 11, color: { argb: 'FF1A2332' } };
    const num = numericColumns(rows);
    const head = ws.addRow(rows[0]);
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    head.eachCell((c: any, i: number) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + NAVY } };
      c.alignment = { horizontal: num[i - 1] ? 'right' : 'left' };
    });
    firstHead ||= head.number;
    rows.slice(1).forEach((r, k) => {
      const row = ws.addRow(r.map(excelCell));
      row.eachCell({ includeEmpty: true }, (c: any, i: number) => {
        c.border = { bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } } };
        if (num[i - 1]) c.alignment = { horizontal: 'right' };
      });
      if (b.total && k === rows.length - 2) {
        row.font = { bold: true };
        row.eachCell({ includeEmpty: true }, (c: any) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F7FA' } }; });
      }
    });
    ws.addRow([]);
  }
  const foot = ws.addRow([footerText(doc)]);
  ws.mergeCells(foot.number, 1, foot.number, cols);
  foot.getCell(1).font = { italic: true, size: 9, color: { argb: 'FF8A9AB0' } };

  const all = doc.blocks.flatMap(b => b.rows);
  for (let i = 0; i < cols; i++) {
    const longest = all.reduce((m, r) => Math.max(m, (r[i] ?? '').length), 6);
    ws.getColumn(i + 1).width = Math.min(longest + 3, 60);
  }
  if (doc.blocks.length === 1 && firstHead) ws.views = [{ state: 'frozen', ySplit: firstHead }];
  ws.headerFooter.oddFooter = `&L${footerText(doc).replace(/&/g, '&&')}&RPage &P of &N`;
}

function save(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ── PDF ───────────────────────────────────────────────────────────────────────────────────

/** Widths in mm of the columns of a table that fills `width`, from the longest text in each. */
export function columnWidths(rows: string[][], width: number): number[] {
  const n = rows[0]?.length ?? 0;
  const len = Array.from({ length: n }, (_, i) => Math.min(40, Math.max(4, ...rows.map(r => (r[i] ?? '').length))));
  const sum = len.reduce((a, b) => a + b, 0) || 1;
  return len.map(l => (l / sum) * width);
}

export async function downloadPdf(doc: ReportDoc, load: () => Promise<any> = () => import('jspdf')): Promise<void> {
  const { jsPDF } = await load();
  const wide = widest(doc) > 6;
  const pdf = new jsPDF({ orientation: wide ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
  const pageW = pdf.internal.pageSize.getWidth(), pageH = pdf.internal.pageSize.getHeight();
  const left = 12, width = pageW - 24, bottom = pageH - 16;
  let y = 12;

  // company header
  const textX = doc.logo ? left + 17 : left;
  if (doc.logo) pdf.addImage(doc.logo, 'PNG', left, y, 14, 14);
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(15); pdf.setTextColor(27, 74, 122);
  pdf.text(doc.company.name, textX, y + 5);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.5); pdf.setTextColor(90, 106, 126);
  if (doc.company.address) pdf.text(pdf.splitTextToSize(doc.company.address, width * 0.6)[0], textX, y + 9.5);
  const contact = contactLine(doc.company);
  if (contact) pdf.text(contact, textX, y + 13.5);
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(10); pdf.setTextColor(212, 43, 43);
  pdf.text(doc.report.toUpperCase(), left + width, y + 5, { align: 'right' });
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.5); pdf.setTextColor(90, 106, 126);
  pdf.text(`Generated ${doc.generatedAt}`, left + width, y + 9.5, { align: 'right' });
  y += 17;
  pdf.setDrawColor(27, 74, 122); pdf.setLineWidth(0.6); pdf.line(left, y, left + width, y); pdf.setLineWidth(0.2);
  y += 8;

  // title and sub title
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(13); pdf.setTextColor(26, 35, 50);
  pdf.text(doc.title, left, y); y += 5.5;
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9); pdf.setTextColor(90, 106, 126);
  for (const l of pdf.splitTextToSize(doc.subtitle, width)) { pdf.text(l, left, y); y += 4.5; }
  y += 4;

  const newPage = () => {
    pdf.addPage(); y = 12;
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9); pdf.setTextColor(27, 74, 122);
    pdf.text(`${doc.company.name} · ${doc.title}`, left, y);
    pdf.setDrawColor(226, 232, 240); pdf.line(left, y + 2, left + width, y + 2);
    y += 9;
  };

  const section = (heading: string) => {
    if (y > bottom - 20) newPage();
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(10.5); pdf.setTextColor(26, 35, 50);
    pdf.text(heading, left, y); y += 5;
  };

  const table = (rows: string[][], boldLast: boolean) => {
    const widths = columnWidths(rows, width);
    const right = numericColumns(rows);
    const line = (r: string[], head: boolean, bold: boolean) => {
      if (y > bottom - 4) { newPage(); if (!head) line(rows[0], true, false); }
      if (head) { pdf.setFillColor(27, 74, 122); pdf.rect(left, y - 4.2, width, 6.2, 'F'); pdf.setTextColor(255, 255, 255); }
      else if (bold) { pdf.setFillColor(245, 247, 250); pdf.rect(left, y - 4.2, width, 6.2, 'F'); pdf.setTextColor(26, 35, 50); }
      else pdf.setTextColor(26, 35, 50);
      pdf.setFont('helvetica', head || bold ? 'bold' : 'normal'); pdf.setFontSize(8.5);
      let x = left;
      r.forEach((v, i) => {
        const w = widths[i];
        const t = pdf.splitTextToSize(v ?? '', w - 2)[0] ?? '';
        if (right[i]) pdf.text(t, x + w - 1, y, { align: 'right' }); else pdf.text(t, x + 1, y);
        x += w;
      });
      if (!head) { pdf.setDrawColor(226, 232, 240); pdf.line(left, y + 2, left + width, y + 2); }
      y += 6;
    };
    line(rows[0], true, false);
    rows.slice(1).forEach((r, i) => line(r, false, boldLast && i === rows.length - 2));
  };

  doc.blocks.forEach((b, i) => {
    if (i > 0) y += 5;
    section(b.heading);
    table(b.rows, b.total);
  });

  // footer on every page
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    pdf.setDrawColor(226, 232, 240); pdf.line(left, pageH - 11, left + width, pageH - 11);
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7.5); pdf.setTextColor(138, 154, 176);
    pdf.text(footerText(doc), left, pageH - 7);
    pdf.text(`Page ${i} of ${pages}`, left + width, pageH - 7, { align: 'right' });
  }
  pdf.save(doc.fileName + '.pdf');
}

// ── Print ─────────────────────────────────────────────────────────────────────────────────

const esc = (v: string) => (v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cssString = (v: string) => '"' + (v ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ') + '"';

function htmlTable(rows: string[][], boldLast: boolean): string {
  const num = numericColumns(rows);
  const cell = (tag: string, v: string, i: number) => `<${tag}${num[i] ? ' class="n"' : ''}>${esc(v)}</${tag}>`;
  return `<table><thead><tr>${rows[0].map((v, i) => cell('th', v, i)).join('')}</tr></thead><tbody>`
    + rows.slice(1).map((r, k) => `<tr${boldLast && k === rows.length - 2 ? ' class="t"' : ''}>${r.map((v, i) => cell('td', v, i)).join('')}</tr>`).join('')
    + '</tbody></table>';
}

/** The printable page: company header, title and sub title, the blocks of the view on screen (the summary, or the records group by group), and a footer on every page. */
export function printHtml(doc: ReportDoc): string {
  const wide = widest(doc) > 6;
  const contact = contactLine(doc.company);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(doc.title)}</title><style>
@page { ${wide ? 'size: A4 landscape; ' : 'size: A4; '}margin: 12mm 10mm 16mm;
  @bottom-left { content: ${cssString(footerText(doc))}; font: 7.5pt Arial, sans-serif; color: #8a9ab0; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 7.5pt Arial, sans-serif; color: #8a9ab0; } }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font-family: Arial, sans-serif; font-size: 9.5pt; color: #1a2332; margin: 0; }
.hd { display: flex; align-items: center; gap: 12px; padding-bottom: 8px; border-bottom: 2px solid #1b4a7a; }
.hd img { width: 48px; height: 48px; }
.co { flex: 1; } .co b { display: block; font-size: 16pt; color: #1b4a7a; } .co span { display: block; font-size: 8.5pt; color: #5a6a7e; margin-top: 1px; }
.rp { text-align: right; } .rp b { display: block; font-size: 10pt; color: #d42b2b; letter-spacing: .04em; } .rp span { font-size: 8.5pt; color: #5a6a7e; }
h1 { font-size: 14pt; margin: 14px 0 2px; } .sub { color: #5a6a7e; font-size: 9pt; margin-bottom: 12px; }
h2 { font-size: 10.5pt; margin: 14px 0 6px; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; } tr { page-break-inside: avoid; }
th { background: #1b4a7a; color: #fff; text-align: left; padding: 5px 6px; font-size: 8.5pt; }
td { padding: 4px 6px; border-bottom: 1px solid #e2e8f0; }
.n { text-align: right; } tr.t td { font-weight: 700; border-top: 1.5px solid #9fb0c4; background: #f5f7fa; }
</style></head><body>
<div class="hd">${doc.logo ? `<img src="${doc.logo}" alt="">` : ''}
  <div class="co"><b>${esc(doc.company.name)}</b>${doc.company.address ? `<span>${esc(doc.company.address)}</span>` : ''}${contact ? `<span>${esc(contact)}</span>` : ''}</div>
  <div class="rp"><b>${esc(doc.report.toUpperCase())}</b><span>Generated ${esc(doc.generatedAt)}</span></div></div>
<h1>${esc(doc.title)}</h1><div class="sub">${esc(doc.subtitle)}</div>
${doc.blocks.map(b => `<h2>${esc(b.heading)}</h2>${htmlTable(b.rows, b.total)}`).join('\n')}
</body></html>`;
}

/**
 * Prints the report from a hidden frame on the page: the browser print dialog opens at once (choose a
 * printer or Save as PDF), with no new window and nothing for a pop-up blocker to stop.
 */
export function printReport(doc: ReportDoc): boolean {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const w = frame.contentWindow;
  if (!w) { frame.remove(); return false; }
  w.document.open();
  w.document.write(printHtml(doc));
  w.document.close();
  setTimeout(() => {
    w.focus();
    w.print();
    setTimeout(() => frame.remove(), 1000);
  }, 300);
  return true;
}
