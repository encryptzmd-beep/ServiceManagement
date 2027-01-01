import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../Auth/auth-service';
import { FinanceService } from '../../Services/finance-service';
import { printCompanyOf } from '../shared/document-print/document-print';

/**
 * Every Finance print (approved mock docs/mockups/finance-print.html). The screen is never printed as it is:
 * Print builds a print document framed by the tenant's letterhead (Settings › Print: logo, name, address, GSTIN,
 * phone, e-mail, or the header image / text the tenant chose) and a footer on every page (printed by, when,
 * page X of Y). The header and table heads repeat on each page.
 */

export interface PrintColumn { title: string; right?: boolean; mono?: boolean; /** line: never broken over two lines; words: broken only between words. */ keep?: 'line' | 'words'; }
/** One table row; `cls` = 'group' (a band across the table), 'total', 'bold', 'l1', 'l2' … (indent). */
export interface PrintRow { cells: string[]; cls?: string; }
export type PrintBlock =
  | { kind: 'table'; heading?: string; columns: PrintColumn[]; rows: PrintRow[] }
  | { kind: 'fields'; heading?: string; fields: [string, string][] }
  | { kind: 'note'; text: string }
  /** A QR picture (a data:image URL made in the app) with its caption beside it. */
  | { kind: 'qr'; image: string; text: string };

export interface FinancePrintDoc {
  title: string;
  /** Right of the title: filters, status, "As on …". */
  subtitle?: string;
  landscape?: boolean;
  /** The branch the document is of, when it may not be the branch worked in (a transfer sent by another branch). */
  branchId?: number | null;
  blocks: PrintBlock[];
}

export type Letterhead = Record<string, string>;

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const lines = (v: string | undefined) => (v ?? '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
/** Only pictures the app itself stores (data: or http(s)) go into the print. */
const safeUrl = (v: string | undefined) => /^(data:image\/|https?:\/\/)/i.test((v ?? '').trim()) ? (v ?? '').trim() : '';

function mode(h: Letterhead, part: 'Header' | 'Footer'): 'none' | 'text' | 'image' {
  const m = (h[`Print.${part}Mode`] ?? '').toLowerCase();
  if (m === 'image' && safeUrl(h[`Print.${part}Image`])) return 'image';
  if (m === 'text' && lines(h[`Print.${part}Text`]).length) return 'text';
  return 'none';
}

function initials(name: string): string {
  return name.split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w)).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '•';
}

/**
 * Who the print is of: the branch that sells (legal name, address, GSTIN), else the tenant of Settings › Print. A branch without an
 * address or GSTIN never shows those of another branch; only the head office takes them from Settings › Print.
 */
export function printSeller(h: Letterhead, fallback: { name?: string | null; address?: string | null }): { name: string; branch: string; address: string; gstin: string } {
  const own = !h['Branch.Name'] || h['Branch.HeadOffice'] === '1';
  return {
    name: (h['Branch.LegalName'] || h['Print.CompanyName'] || fallback.name || '').trim(),
    branch: h['Branch.Name'] ?? '',
    address: h['Branch.Address'] || (own ? lines(h['Print.CompanyAddress']).join(', ') || (fallback.address ?? '') : ''),
    gstin: h['Branch.GSTIN'] || (own && h['Branch.Unregistered'] !== '1' ? h['Print.CompanyGSTIN'] ?? '' : ''),
  };
}

/** The letterhead at the top of every page. */
export function letterheadHtml(h: Letterhead, fallback: { name?: string | null; address?: string | null; phone?: string | null }): string {
  const hm = mode(h, 'Header');
  const { name, branch, address, gstin } = printSeller(h, fallback);
  if (hm === 'image') {
    // the picture is the tenant's: the branch is named under it
    const of = branch ? [branch, address, gstin ? 'GSTIN ' + gstin : ''].filter(Boolean).join(' · ') : '';
    return `<img class="banner" src="${esc(safeUrl(h['Print.HeaderImage']))}" alt="">${of ? `<div class="band">${esc(of)}</div>` : ''}`;
  }
  const phone = h['Print.CompanyPhone'] || fallback.phone || '';
  const logo = safeUrl(h['Print.CompanyLogo']);
  const facts = [
    gstin ? `GSTIN <b>${esc(gstin)}</b>` : '',
    phone ? esc(phone) : '',
    h['Print.CompanyEmail'] ? esc(h['Print.CompanyEmail']) : '',
  ].filter(Boolean).join('<br>');
  const band = hm === 'text' ? `<div class="band">${lines(h['Print.HeaderText']).map(esc).join('<br>')}</div>` : '';
  return `${band}<div class="lh">${logo ? `<img class="logo" src="${esc(logo)}" alt="">` : `<span class="logo txt">${esc(initials(name))}</span>`}
<div class="who"><div class="n">${esc(name)}</div><div class="a">${esc([branch, address].filter(Boolean).join(' · '))}</div></div><div class="facts">${facts}</div></div>`;
}

function blockHtml(b: PrintBlock): string {
  const head = 'heading' in b && b.heading ? `<div class="sec">${esc(b.heading)}</div>` : '';
  if (b.kind === 'note') return `<div class="note">${esc(b.text)}</div>`;
  if (b.kind === 'qr') {
    const src = /^data:image\//i.test(b.image) ? b.image : '';
    return `<div class="qr">${src ? `<img src="${esc(src)}" alt="">` : ''}<div>${esc(b.text)}</div></div>`;
  }
  if (b.kind === 'fields') {
    return `${head}<dl>${b.fields.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v || '—')}</dd>`).join('')}</dl>`;
  }
  // an amount or a date is never broken over two lines; the text columns give way
  const cls = (c: PrintColumn, v: string) => [c.right ? 'r' : '', c.mono ? 'mono' : '', c.keep === 'words' ? 'wd' : '', c.keep === 'line' || /^\d\d-\d\d-\d{4}$/.test(v) || (c.mono && /^\S{1,16}$/.test(v)) ? 'nw' : ''].filter(Boolean).join(' ');
  const th = b.columns.map(c => `<th${c.right ? ' class="r"' : ''}>${esc(c.title)}</th>`).join('');
  const body = b.rows.map(r => r.cls === 'group'
    ? `<tr class="grp"><td colspan="${b.columns.length}">${esc(r.cells[0])}</td></tr>`
    : `<tr${r.cls ? ` class="${esc(r.cls)}"` : ''}>${r.cells.map((v, i) => `<td${cls(b.columns[i] ?? { title: '' }, v) ? ` class="${cls(b.columns[i] ?? { title: '' }, v)}"` : ''}>${esc(v || (r.cls === 'total' ? '' : '—'))}</td>`).join('')}</tr>`).join('\n');
  return `${head}<table class="data"><thead><tr>${th}</tr></thead><tbody>${body || `<tr><td colspan="${b.columns.length}" class="empty">Nothing to print.</td></tr>`}</tbody></table>`;
}

export interface PrintWho { name?: string | null; address?: string | null; phone?: string | null; printedBy: string; printedAt: Date; }

/** The whole print document (A4). */
export function financePrintHtml(doc: FinancePrintDoc, h: Letterhead, who: PrintWho): string {
  return financePrintManyHtml([doc], h, who);
}

/** Several documents in one print (the Voucher Register's bulk print): each starts on a new page, in the letterhead. */
export function financePrintManyHtml(docs: FinancePrintDoc[], h: Letterhead, who: PrintWho): string {
  const doc = docs[0] ?? { title: 'Print', blocks: [] };
  const at = who.printedAt.toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
    .replace(/\//g, '-').replace(',', '');
  const fm = mode(h, 'Footer');
  const footBand = fm === 'image' ? `<img class="fbanner" src="${esc(safeUrl(h['Print.FooterImage']))}" alt="">`
    : fm === 'text' ? `<div class="fband">${lines(h['Print.FooterText']).map(esc).join(' · ')}</div>` : '';
  const left = `Printed by ${who.printedBy || 'Unknown'} · ${at}`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(docs.length > 1 ? `${docs.length} documents` : doc.title)}</title>
<style>
@page { size: A4${doc.landscape ? ' landscape' : ''}; margin: 12mm 11mm 14mm;
  @bottom-left { content: "${left.replace(/"/g, "'")}"; font: 7.5pt Arial, sans-serif; color: #6b7280; }
  @bottom-center { content: "Encryptz ERP"; font: 7.5pt Arial, sans-serif; color: #6b7280; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 7.5pt Arial, sans-serif; color: #6b7280; } }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font: 9pt Arial, sans-serif; color: #111827; }
table.frame { width: 100%; border-collapse: collapse; }
table.frame + table.frame { page-break-before: always; break-before: page; }
table.frame > thead td, table.frame > tfoot td { padding: 0; }
.banner, .fbanner { display: block; width: 100%; max-height: 110px; object-fit: contain; }
.band, .fband { text-align: center; font-size: 8.5pt; color: #374151; padding: 2px 0 6px; }
.fband { padding: 6px 0 0; border-top: 1px solid #cbd5e1; }
.lh { display: flex; gap: 12px; align-items: center; padding-bottom: 8px; border-bottom: 2px solid #1b4a7a; margin-bottom: 10px; }
.logo { width: 46px; height: 46px; object-fit: contain; flex: none; }
.logo.txt { border-radius: 8px; background: #0f2d4a; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 13pt; }
.who .n { font-size: 13pt; font-weight: 700; color: #0f2d4a; } .who .a { font-size: 8pt; color: #4b5563; }
.facts { margin-left: auto; text-align: right; font-size: 8pt; color: #4b5563; } .facts b { color: #111827; }
.tt { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin: 0 0 8px; }
.tt h1 { margin: 0; font-size: 12pt; color: #0f2d4a; } .tt .f { font-size: 8pt; color: #4b5563; text-align: right; }
.sec { font-size: 9pt; font-weight: 700; color: #1b4a7a; margin: 10px 0 5px; border-bottom: 1px solid #e5e7eb; padding-bottom: 3px; }
dl { display: grid; grid-template-columns: 110px 1fr 110px 1fr; gap: 5px 10px; margin: 0 0 8px; font-size: 8.5pt; }
dt { color: #6b7280; } dd { margin: 0; font-weight: 600; }
table.data { width: 100%; border-collapse: collapse; margin-bottom: 6px; }
table.data th { background: #1b4a7a; color: #fff; padding: 5px 6px; text-align: left; font-size: 8pt; }
table.data th.r { text-align: right; }
table.data td { padding: 4px 6px; border-bottom: 1px solid #e5e7eb; font-size: 8.5pt; word-break: break-word; }
table.data td.r, table.data td.nw { white-space: nowrap; } table.data td.wd { word-break: normal; }
table.data tbody tr:nth-child(even) td { background: #f8fafc; }
table.data tr { page-break-inside: avoid; }
.r { text-align: right; } .mono { font-family: Consolas, monospace; font-size: 8pt; }
tr.total td { font-weight: 700; border-top: 1.5px solid #1b4a7a; background: #fff !important; }
tr.bold td:first-child { font-weight: 700; }
tr.l1 td:first-child { padding-left: 18px; } tr.l2 td:first-child { padding-left: 32px; } tr.l3 td:first-child { padding-left: 46px; } tr.l4 td:first-child { padding-left: 60px; }
tr.grp td { background: #eef3f9 !important; font-weight: 700; color: #1b4a7a; }
td.empty { text-align: center; color: #6b7280; padding: 14px; }
.note { font-size: 8pt; color: #4b5563; margin-top: 6px; }
.qr { display: flex; gap: 10px; align-items: center; margin-top: 8px; font-size: 8.5pt; page-break-inside: avoid; }
.qr img { width: 92px; height: 92px; flex: none; }
</style></head>
<body>
${docs.map(d => `<table class="frame">
<thead><tr><td>${letterheadHtml(h, who)}</td></tr></thead>
<tfoot><tr><td>${footBand}</td></tr></tfoot>
<tbody><tr><td>
<div class="tt"><h1>${esc(d.title)}</h1>${d.subtitle ? `<div class="f">${esc(d.subtitle)}</div>` : ''}</div>
${d.blocks.map(blockHtml).join('\n')}
</td></tr></tbody>
</table>`).join('\n')}
</body></html>`;
}

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** What a form field shows: the typed value, the chosen option, the pressed segment, Yes/No for a tick. */
function fieldValue(box: Element): string {
  const ctl = box.querySelector('input:not([type="radio"]), select, textarea, .seg, .inp.ro') as HTMLElement | null;
  if (!ctl) return '';
  if (ctl instanceof HTMLSelectElement) return text(ctl.selectedOptions[0]);
  if (ctl instanceof HTMLInputElement) return ctl.type === 'checkbox' ? (ctl.checked ? 'Yes' : 'No') : ctl.value;
  if (ctl instanceof HTMLTextAreaElement) return ctl.value;
  if (ctl.classList.contains('seg')) return text(ctl.querySelector('.on'));
  return text(ctl);
}

/**
 * Reads a settings screen into print blocks, card by card: each card's title, its fields as label and value,
 * and its tables as rows. Buttons, hints and icons are left out, so the screen itself is never printed.
 */
export function screenToBlocks(root: Element): PrintBlock[] {
  const out: PrintBlock[] = [];
  const cards = Array.from(root.querySelectorAll('.card')).filter(c => !c.closest('.history') && !c.classList.contains('history'));
  for (const card of cards.length ? cards : [root]) {
    const heading = text(card.querySelector('h3, h2'))?.replace(/\b(Close|Edit|History)\b/g, '').trim() || undefined;
    const fields: [string, string][] = [];
    card.querySelectorAll('label.f').forEach(l => {
      const box = l.parentElement;
      if (!box || l.closest('table')) return;
      const name = text(l).replace(/\*/g, '').replace(/\b(Alt|Ctrl)\+\w\b/g, '').trim();
      if (name) fields.push([name, fieldValue(box)]);
    });
    if (fields.length) out.push({ kind: 'fields', heading, fields });
    card.querySelectorAll('table').forEach((t, i) => {
      const heads = Array.from(t.querySelectorAll('thead th')).map(th => text(th));
      if (!heads.length) return;
      const rows = Array.from(t.querySelectorAll('tbody tr')).map(tr => ({ cells: Array.from(tr.querySelectorAll('td')).map(td => {
        const ctl = td.querySelector('input, select, .seg');
        return ctl ? fieldValue(td) : text(td);
      }) })).filter(r => r.cells.length === heads.length);
      out.push({ kind: 'table', heading: fields.length || i ? undefined : heading, columns: heads.map(h => ({ title: h })), rows });
    });
  }
  return out;
}

@Injectable({ providedIn: 'root' })
export class FinancePrintService {
  private api = inject(FinanceService);
  private auth = inject(AuthService);

  /** Opens the print document in a new window and prints it once its pictures have loaded. */
  async print(make: FinancePrintDoc | (() => Promise<FinancePrintDoc>)): Promise<void> {
    return this.printMany(async () => [typeof make === 'function' ? await make() : make]);
  }

  /** Several documents in one print window, each from a new page (at least one). */
  async printMany(make: () => Promise<FinancePrintDoc[]>): Promise<void> {
    // the window is opened at once (inside the key press or click), so the browser does not block it
    const win = window.open('', '_blank', 'width=1100,height=900');
    if (!win) return;
    win.document.write('<p style="font:13px Arial;padding:20px">Preparing the print…</p>');
    let docs: FinancePrintDoc[];
    try { docs = await make(); } catch { win.close(); return; }
    if (!docs.length) { win.close(); return; }
    // read for each print: the branch may have been switched, or its GSTIN or address changed
    let letterhead: Letterhead = {};
    try {
      const r = await firstValueFrom(this.api.getPrintHeader(docs[0]!.branchId));
      if (r.success && r.data) letterhead = r.data;
    } catch { /* printed with the tenant's name only */ }
    const company = printCompanyOf(this.auth);
    const html = financePrintManyHtml(docs, letterhead, { ...company, printedBy: this.auth.userName(), printedAt: new Date() });
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    // printed from here: the window has the page's CSP, which blocks inline scripts
    win.onafterprint = () => win.close();
    const pictures = Array.from(win.document.images).filter(i => !i.complete)
      .map(i => new Promise(done => { i.onload = i.onerror = done; }));
    await Promise.race([Promise.all(pictures), new Promise(done => setTimeout(done, 3000))]);
    setTimeout(() => win.print(), 150);
  }
}
