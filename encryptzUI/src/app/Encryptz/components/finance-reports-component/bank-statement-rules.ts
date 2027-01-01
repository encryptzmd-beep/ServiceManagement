import { BankImportLine, BankTemplate } from '../../Models/BankRecModels';
import { cellText, workbook } from '../crm-leads-component/crm-lead-excel';

/** The file of a bank, read with its template (Bank Reconciliation, page 56). Everything but readFile is pure. */
export type Sheet = string[][];
export const DATE_ORDERS = [{ id: 1, name: 'Day, month, year (31-12-2026)' }, { id: 2, name: 'Month, day, year (12-31-2026)' }, { id: 3, name: 'Year, month, day (2026-12-31)' }];
export const AMOUNT_KINDS = [{ id: 1, name: 'Withdrawn and Deposited apart' }, { id: 2, name: 'One amount, with Dr / Cr' }, { id: 3, name: 'One amount, minus is withdrawn' }];
export const MOST_BYTES = 10_000_000;

export type Column = 'colDate' | 'colText' | 'colRef' | 'colOut' | 'colIn' | 'colAmount' | 'colSide' | 'colBalance';
/** The columns a template asks for, by the way amounts are written. */
export function columnsOf(kind: number): { key: Column; name: string; must: boolean }[] {
  return [{ key: 'colDate', name: 'Date', must: true }, { key: 'colText', name: 'Description', must: true }, { key: 'colRef', name: 'Cheque no / reference', must: false },
    ...(kind === 1 ? [{ key: 'colOut', name: 'Withdrawn', must: true }, { key: 'colIn', name: 'Deposited', must: true }] : [{ key: 'colAmount', name: 'Amount', must: true }]) as { key: Column; name: string; must: boolean }[],
    ...(kind === 2 ? [{ key: 'colSide', name: 'Dr / Cr', must: false }] : []) as { key: Column; name: string; must: boolean }[], { key: 'colBalance', name: 'Balance', must: false }];
}
export const newTemplate = (): BankTemplate => ({ templateId: 0, name: '', dateOrder: 1, amountKind: 1, colDate: null, colText: null, colRef: null, colOut: null, colIn: null, colAmount: null, colSide: null, colBalance: null, accounts: [] });

// ── the file ──

/** CSV or tab separated text, with quoted cells. */
export function textToSheet(text: string): Sheet {
  const t = text.replace(/^\uFEFF/, ''), head = t.split(/\r?\n/).slice(0, 40).join('\n');
  const many = (c: string) => head.split(c).length;
  const sep = ['\t', ';', '|'].reduce((a, b) => many(b) > many(a) ? b : a, ',');
  const rows: Sheet = [];
  let row: string[] = [], cell = '', quoted = false;
  const end = () => { row.push(cell.trim()); cell = ''; };
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) { if (c !== '"') cell += c; else if (t[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { cell = ''; quoted = true; }
    else if (c === sep) end();
    else if (c === '\n') { end(); rows.push(row); row = []; }
    else if (c !== '\r') cell += c;
  }
  end();
  if (row.some(x => x)) rows.push(row);
  return rows;
}
/** Some banks give a web page with the name .xls. */
export function htmlToSheet(html: string): Sheet {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return Array.from(doc.querySelectorAll('tr')).filter(r => !r.querySelector('tr')).map(r => Array.from(r.querySelectorAll('td, th')).flatMap(c => [(c.textContent ?? '').replace(/\s+/g, ' ').trim(), ...Array(Math.min(20, Math.max(1, Number(c.getAttribute('colspan')) || 1)) - 1).fill('')]));
}

export async function readFile(file: File): Promise<{ sheet: Sheet; problem: string }> {
  const no = (problem: string) => ({ sheet: [] as Sheet, problem });
  if (file.size > MOST_BYTES) return no('The file is bigger than 10 MB. Download the statement for a shorter period.');
  try {
    const buffer = await file.arrayBuffer(), b = new Uint8Array(buffer.slice(0, 8));
    if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return no('This is a PDF. Download the statement from net banking as Excel or CSV.');
    if (b[0] === 0xd0 && b[1] === 0xcf) return no('This is an Excel file of the old kind (.xls), or it has a password. Open it in Excel, save it as .xlsx and choose that file.');
    let sheet: Sheet = [];
    if (b[0] === 0x50 && b[1] === 0x4b) {
      const wb = await workbook();
      await wb.xlsx.load(buffer);
      for (const ws of wb.worksheets) {      // the first sheet with something in it
        ws.eachRow({ includeEmpty: true }, (r: any, n: number) => { const cells: string[] = []; r.eachCell({ includeEmpty: true }, (c: any, i: number) => { cells[i - 1] = c.isMerged && c.master !== c ? '' : cellText(c.value).replace(/\s+/g, ' '); }); sheet[n - 1] = Array.from(cells, x => x ?? ''); });
        sheet = Array.from(sheet, r => r ?? []);
        if (sheet.some(r => r.some(c => c))) break;
        sheet = [];
      }
    } else {
      let text = new TextDecoder('utf-8').decode(buffer);
      if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) text = new TextDecoder(b[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(buffer);
      sheet = /<(table|html)[\s>]/i.test(text.slice(0, 5000)) ? htmlToSheet(text) : text.includes('\u0000') ? [] : textToSheet(text);
    }
    return sheet.length ? { sheet, problem: '' } : no('There is nothing to read in this file. Use an Excel (.xlsx) or CSV file.');
  } catch { return no('This file could not be read. Use an Excel (.xlsx) or CSV file.'); }
}

// ── titles ──

const plain = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
/** The titles of a row; the second of the same name gets (2). */
export function titlesOf(row: string[] | undefined): string[] {
  const seen = new Map<string, number>();
  return (row ?? []).map(c => { const t = (c ?? '').replace(/\s+/g, ' ').trim().slice(0, 96); if (!t) return ''; const n = (seen.get(t.toLowerCase()) ?? 0) + 1; seen.set(t.toLowerCase(), n); return n > 1 ? `${t} (${n})` : t; });
}
const TITLE = [/date/i, /particular|narration|description|remark|detail|transaction/i, /withdraw|debit|\bdr\b|amount/i, /deposit|credit|\bcr\b|amount/i, /balance/i];
/** The row that looks most like titles; -1 = none. */
export function guessTitleRow(sheet: Sheet): number {
  let best = -1, most = 2;
  sheet.slice(0, 100).forEach((r, i) => { const cells = r.filter(c => c && c.length <= 60); const n = cells.length < 3 ? 0 : TITLE.filter(t => cells.some(c => t.test(c) && !/\d{4}/.test(c))).length; if (n > most) { most = n; best = i; } });
  return best;
}
/** What each column may be, from its title. */
export function guessColumns(titles: string[]): Pick<BankTemplate, 'amountKind' | Column> {
  const find = (...tests: RegExp[]): string | null => { for (const t of tests) { const f = titles.find(x => x && t.test(x)); if (f) return f; } return null; };
  const colOut = find(/withdraw/i, /debit/i, /\bdr\b(?!.*\bcr\b)/i, /paid out/i), colIn = find(/deposit/i, /credit/i, /\bcr\b(?!.*\bdr\b)/i, /paid in/i), colAmount = find(/^(?!.*balance).*amount/i);
  const side = find(/dr\s*[\/|.-]?\s*cr/i, /debit\s*\/\s*credit/i, /^type$/i), apart = !!colOut && !!colIn && colOut !== colIn && colOut !== side;
  return {
    amountKind: apart || !colAmount ? 1 : side ? 2 : 3, colDate: find(/tran\w*\s*date|txn\s*date/i, /^date/i, /date/i), colText: find(/particular|narration|description/i, /remark|detail/i),
    colRef: find(/ch(e|)q|cheque/i, /ref/i, /utr/i), colOut: apart ? colOut : null, colIn: apart ? colIn : null, colAmount: apart ? null : colAmount, colSide: apart ? null : side, colBalance: find(/balance/i),
  };
}

// ── cells ──

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** yyyy-mm-dd, or null. A month in letters, and a date cell of Excel, are read whatever the order. */
export function readDate(text: string, order: number): string | null {
  const t = text.trim(); let m: RegExpExecArray | null, y = 0, mo = 0, d = 0;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})(?!\d)/.exec(t))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(\d{1,2})[\s\-\/.,]*([A-Za-z]{3,9})[\s\-\/.,']*(\d{4}|\d{2})(?!\d)/.exec(t))) [y, mo, d] = [+m[3], MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]];
  else if ((m = /^([A-Za-z]{3,9})[\s\-\/.]*(\d{1,2})[\s\-\/.,]+(\d{4}|\d{2})(?!\d)/.exec(t))) [y, mo, d] = [+m[3], MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]];
  else if ((m = /^(\d{1,4})[\-\/.\s](\d{1,2})[\-\/.\s](\d{1,4})(?!\d)/.exec(t))) [y, mo, d] = order === 3 ? [+m[1], +m[2], +m[3]] : order === 2 ? [+m[3], +m[1], +m[2]] : [+m[3], +m[2], +m[1]];
  else if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(t)) && order === 3) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else return null;
  if (y < 100) y += 2000;
  const day = new Date(Date.UTC(y, mo - 1, d));
  return y >= 2000 && y < 2100 && mo >= 1 && day.getUTCMonth() === mo - 1 && day.getUTCDate() === d ? day.toISOString().slice(0, 10) : null;
}
/** The number of a cell; side = D or C when Dr / Cr is written with it. null = not an amount. Nothing written = 0. */
export function readAmount(text: string | undefined): { value: number; side: '' | 'D' | 'C' } | null {
  let t = (text ?? '').replace(/₹|\bRs\.?|\bINR\b/gi, '').trim();
  if (!t || /^[-–—]+$/.test(t)) return { value: 0, side: '' };
  const s = /\(?\b(dr|cr|d|c)\b\.?\)?$/i.exec(t) ?? /(dr|cr)\.?$/i.exec(t);
  if (s) t = t.slice(0, s.index).trim();
  const minus = /^\(.*\)$/.test(t) || /^[-–]/.test(t) || /-$/.test(t);
  t = t.replace(/[(),\s+–-]/g, '');
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
  return { value: Math.round(+t * 100) / 100 * (minus ? -1 : 1) || 0, side: s ? (s[1][0].toUpperCase() as 'D' | 'C') : '' };
}

// ── the lines ──

export interface ReadStatement {
  lines: BankImportLine[]; /** '' = read. */ problem: string; titleRow: number; /** Lines whose balance does not follow from the line before. */ broken: number; /** The first of them, as in the file. */ brokenAt: string; closing: number | null;
}
const cents = (n: number): number => Math.round(n * 100);
const follows = (a: BankImportLine, b: BankImportLine): boolean => a.balance === null || b.balance === null || cents(a.balance) + cents(b.deposited) - cents(b.withdrawn) === cents(b.balance);
const brokenIn = (l: BankImportLine[]): number => l.reduce((n, x, i) => n + (i && !follows(l[i - 1], x) ? 1 : 0), 0);

/** Finds the titles of the template in the file and reads the lines under them, oldest first. */
export function readStatement(sheet: Sheet, t: BankTemplate, titleRow?: number): ReadStatement {
  const no = (problem: string, row = -1): ReadStatement => ({ lines: [], problem, titleRow: row, broken: 0, brokenAt: '', closing: null });
  const used = columnsOf(t.amountKind).filter(c => t[c.key]);
  const missing = (row: string[]) => { const have = titlesOf(row).map(plain); return used.filter(c => !have.includes(plain(t[c.key]))); };
  let at = titleRow ?? -1;
  if (at < 0) at = sheet.slice(0, 200).findIndex(r => !missing(r).length);
  if (at < 0) {
    // name what is missing in the row that fits best
    let best = used; sheet.slice(0, 200).forEach(r => { const m = missing(r); if (m.length < best.length) best = m; });
    return no(best.length === used.length ? 'None of the columns of the template is in this file. It may be the file of another bank.'
      : `${best.length === 1 ? 'Column' : 'Columns'} ${best.map(c => `"${t[c.key]}"`).join(', ')} ${best.length === 1 ? 'is' : 'are'} not in this file. The bank may have changed its format, or this is the file of another bank.`);
  }
  const left = missing(sheet[at] ?? []);
  if (left.length) return no(`"${t[left[0].key]}" is not a title in row ${at + 1}.`, at);
  const titles = titlesOf(sheet[at]).map(plain), col = (k: Column) => t[k] ? titles.indexOf(plain(t[k])) : -1;
  const [cDate, cText, cRef, cOut, cIn, cAmount, cSide, cBalance] = (['colDate', 'colText', 'colRef', 'colOut', 'colIn', 'colAmount', 'colSide', 'colBalance'] as Column[]).map(col);
  const lines: (BankImportLine & { row: number })[] = [];
  for (let i = at + 1; i < sheet.length; i++) {
    const r = sheet[i] ?? [], cell = (c: number) => c < 0 ? '' : (r[c] ?? '').trim();
    const said = cell(cDate), text = cell(cText);
    if (!said) {      // the description goes on, or a total
      if (text && lines.length && lines[lines.length - 1].row === i - 1 && r.every((c, n) => n === cText || !c?.trim())) { const l = lines[lines.length - 1]; l.text = `${l.text} ${text}`.trim(); l.row = i; }
      continue;
    }
    const date = readDate(said, t.dateOrder);
    const amounts = cAmount >= 0 ? [cell(cAmount)] : [cell(cOut), cell(cIn)], values = amounts.map(readAmount);
    if (!date) {
      if (/\d/.test(said) && values.some(v => v?.value)) return no(`Row ${i + 1}: the date "${said.slice(0, 30)}" cannot be read. Choose how dates are written in the template.`, at);
      continue;      // a remark under the lines
    }
    const bad = values.findIndex(v => !v);
    if (bad >= 0) return no(`Row ${i + 1}: "${amounts[bad].slice(0, 30)}" is not an amount.`, at);
    let withdrawn = 0, deposited = 0;
    if (cAmount >= 0) {
      const v = values[0]!, mark = (cell(cSide) || v.side).trim().toUpperCase();
      if (!v.value) continue;
      let out = v.value < 0;
      if (t.amountKind === 2) {
        if (/^(D|W)/.test(mark)) out = true; else if (/^C/.test(mark)) out = false;
        else return no(`Row ${i + 1}: there is no Dr or Cr with the amount.`, at);
      }
      if (out) withdrawn = Math.abs(v.value); else deposited = Math.abs(v.value);
    } else {
      // some banks write a withdrawal with a minus; a reversal is on the other side
      withdrawn = Math.abs(values[0]!.value); deposited = values[1]!.value;
      if (deposited < 0) { withdrawn += -deposited; deposited = 0; }
      if (withdrawn && deposited) return no(`Row ${i + 1} has an amount withdrawn and an amount deposited.`, at);
      if (!withdrawn && !deposited) continue;      // opening balance
    }
    const b = cBalance >= 0 && cell(cBalance) ? readAmount(cell(cBalance)) : null;
    lines.push({ date, text, refNo: cell(cRef) || null, withdrawn, deposited, balance: b ? (b.side === 'D' ? -Math.abs(b.value) : b.value) : null, row: i });
  }
  if (!lines.length) return no('There are no lines under the titles.', at);
  // newest first in the file: turned round
  let list = lines; const first = lines[0].date, last = lines[lines.length - 1].date, turned = [...lines].reverse();
  if (first > last || (first === last && brokenIn(turned) < brokenIn(lines))) list = turned;
  const wrong = list.findIndex((x, i) => i > 0 && !follows(list[i - 1], x));
  return { lines: list.map(({ row: _, ...x }) => x), problem: '', titleRow: at, broken: brokenIn(list), brokenAt: wrong < 0 ? '' : `row ${list[wrong].row + 1}`, closing: list[list.length - 1].balance };
}

/** The account number written above the lines, when it is plainly another account than the ledger's; '' = nothing to say. */
export function otherAccount(sheet: Sheet, titleRow: number, accountNo: string | null): string {
  const mine = (accountNo ?? '').replace(/\D/g, '');
  if (mine.length < 6) return '';
  const said = sheet.slice(0, Math.max(0, titleRow)).filter(r => r.some(c => /a\/?c\b|account/i.test(c))).flatMap(r => r.flatMap(c => c.match(/[0-9xX*]{9,18}/g) ?? [])).filter(n => /\d{4}$/.test(n));
  return !said.length || said.some(n => n.slice(-4) === mine.slice(-4)) ? '' : said[0];
}

/** What a new voucher gets from a line: how it was paid and the number. */
export function instrumentIn(text: string, refNo: string | null): { type: number; no: string | null } {
  const t = text.toUpperCase(), type = /UPI/.test(t) ? 5 : /NEFT/.test(t) ? 2 : /RTGS/.test(t) ? 3 : /IMPS/.test(t) ? 4 : /CHQ|CHEQUE|CLG|CLEARING/.test(t) && !/CHARGE|BOOK/.test(t) ? 1 : 9;
  const long = type >= 2 && type <= 5 ? (t.match(/[A-Z0-9]{8,30}/g) ?? []).filter(x => (x.match(/\d/g) ?? []).length >= 6).sort((a, b) => b.length - a.length)[0] : undefined;
  const no = (refNo ?? '').trim().slice(0, 30) || long || null;
  return { type, no: no && /[1-9A-Z]/i.test(no) ? no : null };
}
