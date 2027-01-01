import { Injectable } from '@angular/core';
import type { jsPDF } from 'jspdf';
import { DECLARATION_TEXT, ResumeData, ResumeEntry, ResumeFact, ResumeTemplate, interestLines, resumeFileName } from './resume-model';

/*
 * The resume is drawn as text (not as a picture of the page), so it can be selected,
 * searched and read by the software job sites use to read resumes (ATS).
 * A4 portrait, millimetres. A job, course or certificate is never cut by a page end.
 */

type Rgb = [number, number, number];
type FontName = 'helvetica' | 'times';

const PAGE_W = 210;
const PAGE_H = 297;
const MM_PER_PT = 0.3528;

const NAVY: Rgb = [27, 74, 122];
const SIDE: Rgb = [15, 45, 74];
const RED: Rgb = [212, 43, 43];
const INK: Rgb = [17, 17, 17];
const TEXT: Rgb = [40, 40, 40];
const GREY: Rgb = [100, 100, 100];
const WHITE: Rgb = [255, 255, 255];
const SIDE_TEXT: Rgb = [228, 236, 245];
const SIDE_RULE: Rgb = [110, 140, 172];
const MAIN_RULE: Rgb = [204, 214, 226];
const TAG_LINE: Rgb = [201, 214, 230];

/** The characters the built-in PDF fonts can show beyond Latin-1. */
const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';

/**
 * The text as the built-in PDF fonts can draw it: the rupee sign as "Rs.", tabs as spaces,
 * any other character the fonts do not have as "?" (it would otherwise come out garbled).
 */
export function pdfText(value: string): string {
  return Array.from(value.replace(/₹\s?/g, 'Rs. ').replace(/\t/g, ' ').replace(/\r\n?/g, '\n'))
    .map(ch => {
      const code = ch.codePointAt(0)!;
      if (ch === '\n' || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) return ch;
      return WIN_ANSI_EXTRA.includes(ch) ? ch : '?';
    })
    .join('');
}

interface Style {
  font: FontName;
  bold?: boolean;
  size: number;
  color: Rgb;
  /** Extra space between letters, mm (spaced capitals of the headings). */
  spacing?: number;
}

/** The height of one line of a style, mm. */
const lineHeight = (s: Style) => s.size * MM_PER_PT * 1.32;

/** A column of text that runs on to the next page when it is full. */
class Flow {
  y: number;
  page = 1;

  constructor(
    readonly pdf: jsPDF,
    public x: number,
    public w: number,
    private top: number,
    private bottom: number,
    private onNewPage: (pdf: jsPDF) => void,
    startY = top,
  ) {
    this.y = startY;
  }

  /** Goes to the next page when h does not fit here (unless this page is still empty). */
  need(h: number): void {
    if (this.y + h > this.bottom && this.y > this.top + 0.01) this.next();
  }

  next(): void {
    this.page++;
    if (this.pdf.getNumberOfPages() < this.page) {
      this.pdf.addPage('a4', 'portrait');
      this.onNewPage(this.pdf);
    }
    this.pdf.setPage(this.page);
    this.y = this.top;
  }

  /** The page this column writes on is the current page of the PDF. */
  resume(): void {
    this.pdf.setPage(this.page);
  }

  setStyle(s: Style): void {
    this.pdf.setFont(s.font, s.bold ? 'bold' : 'normal');
    this.pdf.setFontSize(s.size);
    this.pdf.setTextColor(...s.color);
  }

  /** The lines a text takes in this column (or in width w). */
  lines(text: string, s: Style, w = this.w): string[] {
    this.setStyle(s);
    return pdfText(text).split('\n').flatMap(part => part.trim() ? this.pdf.splitTextToSize(part, w) as string[] : ['']);
  }

  height(text: string, s: Style, w = this.w): number {
    return text ? this.lines(text, s, w).length * lineHeight(s) : 0;
  }

  /** Writes a text line by line; a long text goes on over the page end. */
  write(text: string, s: Style, align: 'left' | 'center' = 'left'): void {
    if (!text) return;
    const lh = lineHeight(s);
    for (const line of this.lines(text, s)) {
      this.need(lh);
      this.setStyle(s);
      const x = align === 'center' ? this.x + this.w / 2 : this.x;
      this.pdf.text(line, x, this.y, { baseline: 'top', align, charSpace: s.spacing ?? 0 });
      this.y += lh;
    }
  }

  gap(mm: number): void {
    this.y += mm;
  }
}

/** The styles and spacing of a one-page layout. */
interface Look {
  title: Style;
  place: Style;
  dates: Style;
  text: Style;
  entryGap: number;
}

function entryHeight(flow: Flow, e: ResumeEntry, look: Look, title = e.title): number {
  return flow.height(title, look.title) + flow.height(e.place, look.place)
    + flow.height(e.dates, look.dates) + (e.text ? 1 + flow.height(e.text, look.text) : 0)
    + flow.height(e.link ?? '', look.dates);
}

/** One job, course or certificate, kept on one page when it fits on one. */
function writeEntry(flow: Flow, e: ResumeEntry, look: Look, joinPlace: boolean): void {
  const title = joinPlace && e.place ? `${e.title} · ${e.place}` : e.title;
  flow.need(entryHeight(flow, { ...e, place: joinPlace ? '' : e.place }, look, title));
  flow.write(title, look.title);
  if (!joinPlace) flow.write(e.place, look.place);
  flow.write(e.dates, look.dates);
  if (e.text) { flow.gap(1); flow.write(e.text, look.text); }
  flow.write(e.link ?? '', look.dates);
  flow.gap(look.entryGap);
}

/** The entries of a section: used to keep a heading on the page of its first entry. */
interface Section {
  heading: string;
  /** The height of what follows the heading on its page. */
  first: (flow: Flow) => number;
  body: (flow: Flow) => void;
}

function sectionsOf(data: ResumeData, look: Look, opts: { joinPlace: boolean; skillTags?: boolean; side?: boolean }): Section[] {
  const out: Section[] = [];
  const entries = (heading: string, rows: ResumeEntry[]) => {
    if (!rows.length) return;
    out.push({
      heading,
      first: f => entryHeight(f, rows[0], look),
      body: f => rows.forEach(r => writeEntry(f, r, look, opts.joinPlace)),
    });
  };
  const paragraph = (heading: string, text: string) => {
    if (!text) return;
    out.push({ heading, first: f => Math.min(f.height(text, look.text), 3 * lineHeight(look.text)), body: f => { f.write(text, look.text); f.gap(look.entryGap); } });
  };

  const tagsOr = (heading: string, words: string[]) => {
    if (!words.length) return;
    if (opts.skillTags) out.push({ heading, first: () => 7, body: f => writeTags(f, words) });
    else paragraph(heading, words.join(', '));
  };

  paragraph('Professional Summary', data.summary);
  entries('Work Experience', data.experience);
  entries('Projects', data.projects);
  entries('Education', data.education);
  if (!opts.side) {
    tagsOr('Skills', data.skills);
    tagsOr('Languages', data.languages);
  }
  entries('Certifications', data.certificates);
  entries('Achievements', data.achievements);
  if (!opts.side) paragraph('Interests', interestLines(data).join('\n'));
  if (data.personal.length) {
    out.push({ heading: 'Personal Details', first: f => factHeight(f, data.personal[0], look), body: f => writeFacts(f, data.personal, look) });
  }
  if (data.declaration) {
    const decl = data.declaration;
    out.push({
      heading: 'Declaration',
      first: f => f.height(DECLARATION_TEXT, look.text) + 14,
      body: f => writeDeclaration(f, data.name, decl, look),
    });
  }
  return out;
}

const FACT_LABEL_W = 32;

function factHeight(flow: Flow, f: ResumeFact, look: Look): number {
  return flow.height(f.value, look.text, flow.w - FACT_LABEL_W) + 0.8;
}

/** The personal details: the label in a column of its own, the value beside it. */
function writeFacts(flow: Flow, facts: ResumeFact[], look: Look): void {
  const label: Style = { ...look.dates, size: look.text.size };
  const lh = lineHeight(look.text);
  for (const f of facts) {
    const lines = flow.lines(f.value, look.text, flow.w - FACT_LABEL_W);
    flow.need(lines.length * lh);
    flow.setStyle(label);
    flow.pdf.text(pdfText(f.label), flow.x, flow.y, { baseline: 'top' });
    flow.setStyle(look.text);
    lines.forEach((line, i) => flow.pdf.text(line, flow.x + FACT_LABEL_W, flow.y + i * lh, { baseline: 'top' }));
    flow.gap(lines.length * lh + 0.8);
  }
  flow.gap(look.entryGap);
}

/** "I hereby declare ...", then the place and date at the left and the name at the right. */
function writeDeclaration(flow: Flow, name: string, decl: { place: string; date: string }, look: Look): void {
  flow.write(DECLARATION_TEXT, look.text);
  const lh = lineHeight(look.text);
  flow.gap(4);
  flow.need(2 * lh);
  flow.setStyle(look.text);
  if (decl.place) flow.pdf.text(pdfText(`Place: ${decl.place}`), flow.x, flow.y, { baseline: 'top' });
  flow.pdf.text(pdfText(`Date: ${decl.date}`), flow.x, flow.y + lh, { baseline: 'top' });
  flow.setStyle(look.title);
  flow.pdf.text(pdfText(name), flow.x + flow.w, flow.y + lh, { baseline: 'top', align: 'right' });
  flow.gap(2 * lh + look.entryGap);
}

/** The skills as small framed words, as many to a line as fit. */
function writeTags(flow: Flow, skills: string[]): void {
  const s: Style = { font: 'helvetica', size: 8.5, color: NAVY };
  const h = 5.4;
  const pad = 2;
  let x = flow.x;
  flow.need(h);
  for (const skill of skills) {
    flow.setStyle(s);
    const text = (flow.lines(skill, s, flow.w - 2 * pad)[0] ?? '');
    const w = flow.pdf.getTextWidth(text) + 2 * pad;
    if (x > flow.x && x + w > flow.x + flow.w) { x = flow.x; flow.gap(h + 1.6); flow.need(h); }
    const pdf = flow.pdf;
    pdf.setDrawColor(...TAG_LINE);
    pdf.setLineWidth(0.25);
    pdf.roundedRect(x, flow.y, w, h, 0.8, 0.8, 'S');
    flow.setStyle(s);
    pdf.text(text, x + pad, flow.y + 1.25, { baseline: 'top' });
    x += w + 1.8;
  }
  flow.gap(h + 3);
}

function writeSections(flow: Flow, sections: Section[], heading: (flow: Flow, text: string) => void, headingHeight: number, before: number): void {
  sections.forEach((s, i) => {
    if (i > 0 || flow.y > 30) flow.gap(before);
    flow.need(headingHeight + s.first(flow));
    heading(flow, s.heading);
    s.body(flow);
  });
}

// ── Classic: serif, centred name, ruled headings, no colour ───────────────────

function drawClassic(pdf: jsPDF, data: ResumeData): void {
  const flow = new Flow(pdf, 18, PAGE_W - 36, 16, PAGE_H - 16, () => {});
  const look: Look = {
    title: { font: 'times', bold: true, size: 10.5, color: INK },
    place: { font: 'times', size: 10, color: TEXT },
    dates: { font: 'times', size: 9.5, color: GREY },
    text: { font: 'times', size: 10, color: TEXT },
    entryGap: 2.6,
  };

  flow.write(data.name, { font: 'times', bold: true, size: 20, color: INK }, 'center');
  flow.gap(0.8);
  flow.write(data.headline, { font: 'times', size: 12, color: TEXT }, 'center');
  flow.gap(0.8);
  const small: Style = { font: 'times', size: 9.5, color: GREY };
  flow.write(data.contact.join(' | '), small, 'center');
  flow.write(data.links.join(' | '), small, 'center');

  const head: Style = { font: 'times', bold: true, size: 11, color: INK, spacing: 0.35 };
  const hh = lineHeight(head) + 2.6;
  writeSections(flow, sectionsOf(data, look, { joinPlace: false }), (f, text) => {
    f.write(text.toUpperCase(), head);
    pdf.setDrawColor(...INK);
    pdf.setLineWidth(0.3);
    pdf.line(f.x, f.y + 0.4, f.x + f.w, f.y + 0.4);
    f.gap(2.2);
  }, hh, 4.5);
}

// ── Modern: navy band, navy headings with a red mark, skills as tags ─────────

function drawModern(pdf: jsPDF, data: ResumeData): void {
  const margin = 18;
  const band = new Flow(pdf, margin, PAGE_W - 2 * margin, 14, PAGE_H - 16, () => {});
  const nameStyle: Style = { font: 'helvetica', bold: true, size: 22, color: WHITE };
  const headStyle: Style = { font: 'helvetica', size: 12, color: [220, 232, 245] };
  const contactStyle: Style = { font: 'helvetica', size: 9, color: [205, 220, 238] };
  const contact = [...data.contact, ...data.links.map(l => l.replace(/^[^:]+:\s*/, ''))].join('  ·  ');

  const bandHeight = 14 + band.height(data.name, nameStyle) + (data.headline ? 1 + band.height(data.headline, headStyle) : 0)
    + (contact ? 2 + band.height(contact, contactStyle) : 0) + 9;
  pdf.setFillColor(...NAVY);
  pdf.rect(0, 0, PAGE_W, bandHeight, 'F');
  band.write(data.name, nameStyle);
  if (data.headline) { band.gap(1); band.write(data.headline, headStyle); }
  if (contact) { band.gap(2); band.write(contact, contactStyle); }

  const flow = new Flow(pdf, margin, PAGE_W - 2 * margin, 16, PAGE_H - 16, () => {}, bandHeight + 2);
  const look: Look = {
    title: { font: 'helvetica', bold: true, size: 10, color: INK },
    place: { font: 'helvetica', size: 9.5, color: TEXT },
    dates: { font: 'helvetica', size: 8.8, color: GREY },
    text: { font: 'helvetica', size: 9.5, color: TEXT },
    entryGap: 2.8,
  };
  const head: Style = { font: 'helvetica', bold: true, size: 10.5, color: NAVY, spacing: 0.3 };
  const lh = lineHeight(head);
  writeSections(flow, sectionsOf(data, look, { joinPlace: true, skillTags: true }), (f, text) => {
    pdf.setFillColor(...RED);
    pdf.rect(f.x, f.y - 0.2, 1, lh, 'F');
    f.x += 3;
    f.write(text.toUpperCase(), head);
    f.x -= 3;
    f.gap(1.8);
  }, lh + 1.8, 5);
}

// ── Two column: navy side column with the photo, contact and skills ──────────

const SIDE_W = 68;

function drawSideBackground(pdf: jsPDF): void {
  pdf.setFillColor(...SIDE);
  pdf.rect(0, 0, SIDE_W, PAGE_H, 'F');
}

function drawTwoColumn(pdf: jsPDF, data: ResumeData, photo: string | null): void {
  drawSideBackground(pdf);

  // the main column first: it decides how many pages there are
  const main = new Flow(pdf, SIDE_W + 9, PAGE_W - SIDE_W - 9 - 16, 16, PAGE_H - 16, drawSideBackground);
  const look: Look = {
    title: { font: 'helvetica', bold: true, size: 10, color: INK },
    place: { font: 'helvetica', size: 9.5, color: TEXT },
    dates: { font: 'helvetica', size: 8.8, color: GREY },
    text: { font: 'helvetica', size: 9.5, color: TEXT },
    entryGap: 2.8,
  };
  main.write(data.name, { font: 'helvetica', bold: true, size: 20, color: SIDE });
  main.gap(0.6);
  main.write(data.headline, { font: 'helvetica', size: 11, color: GREY });

  const head: Style = { font: 'helvetica', bold: true, size: 10.5, color: NAVY, spacing: 0.3 };
  writeSections(main, sectionsOf(data, look, { joinPlace: false, side: true }), (f, text) => {
    f.write(text.toUpperCase(), head);
    pdf.setDrawColor(...MAIN_RULE);
    pdf.setLineWidth(0.3);
    pdf.line(f.x, f.y + 0.4, f.x + f.w, f.y + 0.4);
    f.gap(2.2);
  }, lineHeight(head) + 2.6, 5);

  // then the side column, from page 1
  const side = new Flow(pdf, 8, SIDE_W - 16, 16, PAGE_H - 16, drawSideBackground);
  side.resume();
  if (photo) {
    const size = 34;
    pdf.addImage(photo, 'PNG', (SIDE_W - size) / 2, side.y, size, size);
    side.gap(size + 7);
  }

  const sideHead: Style = { font: 'helvetica', bold: true, size: 9.5, color: WHITE, spacing: 0.3 };
  const sideText: Style = { font: 'helvetica', size: 8.8, color: SIDE_TEXT };
  const block = (heading: string, lines: string[]) => {
    if (!lines.length) return;
    side.need(lineHeight(sideHead) + 3 + lineHeight(sideText));
    side.write(heading.toUpperCase(), sideHead);
    pdf.setDrawColor(...SIDE_RULE);
    pdf.setLineWidth(0.25);
    pdf.line(side.x, side.y + 0.4, side.x + side.w, side.y + 0.4);
    side.gap(2.2);
    lines.forEach(l => side.write(l, sideText));
    side.gap(5);
  };
  block('Contact', [...data.contact, ...data.links]);
  block('Skills', data.skills);
  block('Languages', data.languages);
  block('Interests', interestLines(data));
}

/**
 * Draws the resume into a new A4 PDF. Pdf is the jsPDF class (loaded only when a resume is made);
 * photo is a PNG data address, used by the two column layout only.
 */
export function buildResumePdf(Pdf: typeof jsPDF, data: ResumeData, template: ResumeTemplate, photo: string | null, compress = true): jsPDF {
  const pdf = new Pdf({ orientation: 'portrait', unit: 'mm', format: 'a4', compress });
  pdf.setProperties({ title: `${pdfText(data.name)} - Resume`, subject: 'Resume', creator: 'Encryptz Jobs' });
  switch (template) {
    case 'modern': drawModern(pdf, data); break;
    case 'two-column': drawTwoColumn(pdf, data, photo); break;
    default: drawClassic(pdf, data); break;
  }
  return pdf;
}

/**
 * The photo cut to a circle, as a PNG data address; null when it cannot be read.
 * The middle square of the picture is used, so a tall or wide photo is not squeezed.
 */
export async function circlePhoto(url: string, px = 480): Promise<string | null> {
  if (!url) return null;
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = px;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.beginPath();
    ctx.arc(px / 2, px / 2, px / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, px, px);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

/** Makes the resume PDF in the browser and downloads it. Nothing is sent to the server. */
@Injectable({ providedIn: 'root' })
export class ResumePdfService {
  async download(data: ResumeData, template: ResumeTemplate, photoUrl: string | null): Promise<void> {
    // the library is large: it loads only when a resume is asked for
    const { jsPDF: Pdf } = await import('jspdf');
    const photo = template === 'two-column' && photoUrl ? await circlePhoto(photoUrl) : null;
    buildResumePdf(Pdf, data, template, photo).save(resumeFileName(data.name));
  }
}
