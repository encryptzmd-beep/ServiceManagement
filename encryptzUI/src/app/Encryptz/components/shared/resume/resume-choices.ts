import { ResumeData, ResumeEntry, ResumeFact } from './resume-model';

/*
 * What the person changes in Create resume before the download: a section switched off,
 * one line hidden, the words of one line changed. Only this resume: the profile is not changed
 * and nothing is saved. The resume shown and downloaded is applyChoices(profile resume, choices).
 */

/** The sections of the Content tab, in the order of the resume. */
export type ResumeSection =
  | 'header' | 'contact' | 'summary' | 'experience' | 'projects' | 'education' | 'skills'
  | 'languages' | 'certificates' | 'achievements' | 'interests' | 'photo' | 'personal';

/** The lists whose lines are words (one text each). */
type TextList = 'contact' | 'links' | 'skills' | 'languages' | 'interests' | 'hobbies';
/** The lists whose lines are entries (title, place, dates, text). */
export type EntryList = 'experience' | 'projects' | 'education' | 'certificates' | 'achievements';

const TEXT_LISTS: TextList[] = ['contact', 'links', 'skills', 'languages', 'interests', 'hobbies'];
const ENTRY_LISTS: EntryList[] = ['experience', 'projects', 'education', 'certificates', 'achievements'];

export interface ResumeChoices {
  /** The sections switched off. */
  off: ResumeSection[];
  /** The hidden lines: "experience:1", "contact:2", "personal:0". */
  hidden: string[];
  /** Changed words by line: "name", "headline", "summary", "skills:3" (text) or "experience:0" (an entry). */
  edits: Record<string, string | ResumeEntry>;
  /** The place under the declaration. */
  place?: string;
}

/** The start: everything on except the personal details and the declaration. */
export function freshChoices(): ResumeChoices {
  return { off: ['personal'], hidden: [], edits: {} };
}

/** How many things differ from the profile (for "3 changes for this resume only"). */
export function changeCount(c: ResumeChoices): number {
  const offByDefault = freshChoices().off;
  const switched = c.off.filter(s => !offByDefault.includes(s)).length + offByDefault.filter(s => !c.off.includes(s)).length;
  return switched + c.hidden.length + Object.keys(c.edits).length;
}

export function isOn(c: ResumeChoices, section: ResumeSection): boolean {
  return !c.off.includes(section);
}

export function setOn(c: ResumeChoices, section: ResumeSection, on: boolean): ResumeChoices {
  // the name cannot go: a resume needs it
  if (section === 'header') return c;
  const off = c.off.filter(s => s !== section);
  return { ...c, off: on ? off : [...off, section] };
}

export function isHidden(c: ResumeChoices, key: string): boolean {
  return c.hidden.includes(key);
}

export function setHidden(c: ResumeChoices, key: string, hidden: boolean): ResumeChoices {
  const rest = c.hidden.filter(k => k !== key);
  return { ...c, hidden: hidden ? [...rest, key] : rest };
}

/** Changes the words of a line; the same words as the profile take the change away. */
export function setEdit(c: ResumeChoices, key: string, value: string | ResumeEntry, original: string | ResumeEntry): ResumeChoices {
  const edits = { ...c.edits };
  if (same(value, original)) delete edits[key]; else edits[key] = typeof value === 'string' ? value : { ...value };
  return { ...c, edits };
}

export function undoEdit(c: ResumeChoices, key: string): ResumeChoices {
  const edits = { ...c.edits };
  delete edits[key];
  return { ...c, edits };
}

function same(a: string | ResumeEntry, b: string | ResumeEntry): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  return a.title === b.title && a.place === b.place && a.dates === b.dates && a.text === b.text && (a.link ?? '') === (b.link ?? '');
}

/** The resume as it will be shown and downloaded: switched-off sections and hidden lines out, changed words in. */
export function applyChoices(d: ResumeData, c: ResumeChoices, hasPhoto = false): ResumeData & { showPhoto: boolean } {
  const text = (key: string, value: string) => {
    const e = c.edits[key];
    return typeof e === 'string' ? e.trim() : value;
  };
  const texts = (list: TextList) => d[list]
    .map((v, i) => ({ v: text(`${list}:${i}`, v), key: `${list}:${i}` }))
    .filter(x => x.v && !isHidden(c, x.key))
    .map(x => x.v);
  const entries = (list: EntryList) => d[list]
    .map((e, i) => ({ e: entryOf(c.edits[`${list}:${i}`], e), key: `${list}:${i}` }))
    .filter(x => x.e.title && !isHidden(c, x.key))
    .map(x => x.e);

  const on = (s: ResumeSection) => isOn(c, s);
  const personal: ResumeFact[] = on('personal')
    ? d.personal
        .map((f, i) => ({ ...f, value: text(`personal:${i}`, f.value), key: `personal:${i}` }))
        .filter(f => f.value && !isHidden(c, f.key))
        .map(({ label, value }) => ({ label, value }))
    : [];

  return {
    name: text('name', d.name) || d.name,
    headline: text('headline', d.headline),
    contact: on('contact') ? texts('contact') : [],
    links: on('contact') ? texts('links') : [],
    summary: on('summary') ? text('summary', d.summary) : '',
    experience: on('experience') ? entries('experience') : [],
    projects: on('projects') ? entries('projects') : [],
    education: on('education') ? entries('education') : [],
    skills: on('skills') ? texts('skills') : [],
    languages: on('languages') ? texts('languages') : [],
    certificates: on('certificates') ? entries('certificates') : [],
    achievements: on('achievements') ? entries('achievements') : [],
    interests: on('interests') ? texts('interests') : [],
    hobbies: on('interests') ? texts('hobbies') : [],
    personal,
    declaration: on('personal') && d.declaration
      ? { place: (c.place ?? d.declaration.place).trim(), date: d.declaration.date }
      : null,
    showPhoto: hasPhoto && on('photo'),
  };
}

function entryOf(edit: string | ResumeEntry | undefined, original: ResumeEntry): ResumeEntry {
  if (!edit || typeof edit === 'string') return original;
  return {
    title: edit.title.trim(), place: edit.place.trim(), dates: edit.dates.trim(), text: edit.text.trim(),
    link: (edit.link ?? original.link ?? '').trim(),
  };
}

/** One line of the Content tab. */
export interface ContentLine {
  key: string;
  /** What the line shows in the list. */
  label: string;
  /** The words of the profile: a text or an entry. */
  original: string | ResumeEntry;
  /** A line that cannot be hidden (the name). */
  fixed?: boolean;
  /** Edited in a text area (the summary, an address). */
  long?: boolean;
}

/** One section of the Content tab. */
export interface ContentSection {
  id: ResumeSection;
  title: string;
  /** A note beside the title ("Two column"). */
  note?: string;
  lines: ContentLine[];
  /** The name and headline: always on. */
  fixed?: boolean;
}

const entryLabel = (e: ResumeEntry) => [e.title, e.place].filter(Boolean).join(' · ');

/**
 * The sections the Content tab lists for a resume: those with something in them (the photo
 * only when there is one and the template shows it).
 */
export function contentOf(d: ResumeData, photoPlace: boolean): ContentSection[] {
  const texts = (list: TextList): ContentLine[] => d[list].map((v, i) => ({ key: `${list}:${i}`, label: v, original: v }));
  const entries = (list: EntryList): ContentLine[] => d[list].map((e, i) => ({ key: `${list}:${i}`, label: entryLabel(e), original: e }));

  const all: ContentSection[] = [
    {
      id: 'header', title: 'Name and headline', fixed: true,
      lines: [
        { key: 'name', label: d.name, original: d.name, fixed: true },
        ...(d.headline ? [{ key: 'headline', label: d.headline, original: d.headline }] : []),
      ],
    },
    { id: 'contact', title: 'Contact', lines: [...texts('contact'), ...texts('links')] },
    { id: 'summary', title: 'Professional Summary', lines: d.summary ? [{ key: 'summary', label: d.summary, original: d.summary, long: true }] : [] },
    { id: 'experience', title: 'Work Experience', lines: entries('experience') },
    { id: 'projects', title: 'Projects', lines: entries('projects') },
    { id: 'education', title: 'Education', lines: entries('education') },
    { id: 'skills', title: 'Skills', lines: texts('skills') },
    { id: 'languages', title: 'Languages', lines: texts('languages') },
    { id: 'certificates', title: 'Certifications', lines: entries('certificates') },
    { id: 'achievements', title: 'Achievements', lines: entries('achievements') },
    { id: 'interests', title: 'Interests', lines: [...texts('interests'), ...texts('hobbies').map(l => ({ ...l, label: `Hobby: ${l.label}` }))] },
    ...(photoPlace ? [{ id: 'photo' as const, title: 'Photo', note: 'Two column', lines: [] }] : []),
    {
      id: 'personal', title: 'Personal details and declaration',
      lines: d.personal.map((f, i) => ({ key: `personal:${i}`, label: `${f.label}: ${f.value}`, original: f.value, long: f.label === 'Address' })),
    },
  ];

  return all.filter(s => s.fixed || s.id === 'photo' || s.id === 'personal' || s.lines.length > 0);
}

/** Whether a key is a line of the lists of words (as opposed to an entry). */
export function isTextKey(key: string): boolean {
  const list = key.split(':')[0];
  return ['name', 'headline', 'summary', 'personal'].includes(list) || (TEXT_LISTS as string[]).includes(list);
}

export function isEntryKey(key: string): boolean {
  return (ENTRY_LISTS as string[]).includes(key.split(':')[0]);
}
