import type { JobProfilePage } from '../../../Services/jobs-service';

/** The three layouts a resume can be made in. */
export type ResumeTemplate = 'classic' | 'modern' | 'two-column';

export interface ResumeTemplateInfo {
  id: ResumeTemplate;
  name: string;
  hint: string;
  /** Only this layout has a place for the photo. */
  photo: boolean;
}

export const RESUME_TEMPLATES: ResumeTemplateInfo[] = [
  { id: 'classic', name: 'Classic', hint: 'One column, plain. Best for job sites that read resumes by software.', photo: false },
  { id: 'modern', name: 'Modern', hint: 'Navy header and headings, one column.', photo: false },
  { id: 'two-column', name: 'Two column', hint: 'Contact and skills at the side, work and education in the main column.', photo: true },
];

export function isResumeTemplate(value: unknown): value is ResumeTemplate {
  return RESUME_TEMPLATES.some(t => t.id === value);
}

/** One job, project, course, certificate or achievement. Empty parts are ''. */
export interface ResumeEntry {
  title: string;
  place: string;
  dates: string;
  text: string;
  /** A project's link, shown without https:// ('' for none). */
  link?: string;
}

/** One line of the personal details: "Date of birth" / "12 May 1994". */
export interface ResumeFact {
  label: string;
  value: string;
}

/** What a resume shows, taken from the profile and already worded; a section with nothing is empty. */
export interface ResumeData {
  name: string;
  headline: string;
  /** City, e-mail, phone: the ones that are filled in. */
  contact: string[];
  /** "LinkedIn: linkedin.com/in/someone". */
  links: string[];
  summary: string;
  experience: ResumeEntry[];
  projects: ResumeEntry[];
  education: ResumeEntry[];
  /** Names only: a resume does not show the 1–5 ratings. */
  skills: string[];
  /** "Malayalam (Native)". */
  languages: string[];
  certificates: ResumeEntry[];
  achievements: ResumeEntry[];
  interests: string[];
  hobbies: string[];
  /** Date of birth, gender, ... that are filled in. Shown only when the person asks for them. */
  personal: ResumeFact[];
  /** The declaration at the end; null = none. */
  declaration: { place: string; date: string } | null;
}

export const DECLARATION_TEXT = 'I hereby declare that the information given above is true to the best of my knowledge and belief.';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const HTTPS_LINK = /^https:\/\/[^\s"<>]+$/i;

const clean = (value: string | null | undefined) => (value ?? '').trim();

// dates are taken as text: a Date object would shift them by the time zone
export function monthLabel(value: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})/.exec(value ?? '');
  return m && +m[2] >= 1 && +m[2] <= 12 ? `${MONTHS[+m[2] - 1]} ${m[1]}` : '';
}

export function dayLabel(value: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
  return m && +m[2] >= 1 && +m[2] <= 12 ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : '';
}

/** "16 Dec 2026" for a day (the declaration's date). */
export function todayLabel(today = new Date()): string {
  return `${today.getDate()} ${MONTHS[today.getMonth()]} ${today.getFullYear()}`;
}

/** "linkedin.com/in/someone": the address without https:// and www. */
export function shortLink(url: string): string {
  return url.replace(/^https:\/\/(www\.)?/i, '').replace(/\/$/, '');
}

/** "Apr 2022 – Present", "Jan 2023 – Mar 2023", "Apr 2022" (no end and not running), ''. */
function span(start: string | null | undefined, end: string | null | undefined, running: boolean): string {
  const from = monthLabel(start);
  if (!from) return '';
  if (end) return `${from} – ${monthLabel(end)}`;
  return running ? `${from} – Present` : from;
}

/** The resume of a profile page, in the order of the page. The personal details and the declaration are filled
 *  in but shown only when the person switches them on (resume-choices.ts). */
export function resumeOf(page: JobProfilePage, today = new Date()): ResumeData {
  const p = page.profile;
  const interests = page.interests ?? { interests: [], hobbies: [] };
  const details = page.personalDetails;

  const personal: ResumeFact[] = [
    { label: 'Date of birth', value: dayLabel(p.dateOfBirth) },
    { label: 'Gender', value: clean(details?.gender) },
    { label: 'Nationality', value: clean(details?.nationality) },
    { label: 'Marital status', value: clean(details?.maritalStatus) },
    { label: 'Address', value: clean(details?.address) },
  ].filter(f => f.value && f.value !== 'Prefer not to say');

  return {
    name: clean(p.fullName),
    headline: clean(p.headline),
    contact: [p.city, p.contactEmail, p.contactPhone].map(clean).filter(Boolean),
    links: (page.socialLinks ?? [])
      .filter(l => HTTPS_LINK.test(clean(l.url)))
      .map(l => `${l.platform}: ${shortLink(clean(l.url))}`),
    summary: clean(p.summary),
    experience: page.experience.map(e => ({
      title: clean(e.title),
      place: clean(e.organisation),
      dates: span(e.startMonth, e.endMonth, true),
      text: clean(e.description),
    })),
    projects: (page.projects ?? []).map(r => ({
      title: clean(r.title),
      place: clean(r.role),
      dates: span(r.startMonth, r.endMonth, true),
      text: clean(r.description),
      link: HTTPS_LINK.test(clean(r.url)) ? shortLink(clean(r.url)) : '',
    })),
    education: page.education.map(d => {
      const years = d.startYear && d.endYear ? `${d.startYear} – ${d.endYear}` : String(d.endYear || d.startYear || '');
      return {
        title: d.fieldOfStudy ? `${clean(d.course)}, ${clean(d.fieldOfStudy)}` : clean(d.course),
        place: clean(d.institution),
        dates: [years, clean(d.grade)].filter(Boolean).join(' · '),
        text: '',
      };
    }),
    skills: page.skills.map(s => clean(s.skillName)).filter(Boolean),
    languages: (page.languages ?? []).filter(l => clean(l.name)).map(l => `${clean(l.name)} (${l.level})`),
    certificates: page.certificates.map(c => ({
      title: clean(c.title),
      place: clean(c.issuer),
      dates: dayLabel(c.issuedOn),
      text: '',
    })),
    achievements: (page.achievements ?? []).map(a => ({
      title: clean(a.title),
      place: '',
      dates: a.year ? String(a.year) : '',
      text: clean(a.description),
    })),
    interests: interests.interests.map(clean).filter(Boolean),
    hobbies: interests.hobbies.map(clean).filter(Boolean),
    personal,
    declaration: { place: clean(p.city).split(',')[0].trim(), date: todayLabel(today) },
  };
}

/** "Anjali Menon - Resume.pdf", without characters a file name cannot hold. */
export function resumeFileName(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim();
  return `${safe || 'Resume'} - Resume.pdf`;
}

/** The interests and hobbies as resume lines: "Reading, cricket" and "Hobbies: Chess". */
export function interestLines(d: ResumeData): string[] {
  return [d.interests.join(', '), d.hobbies.length ? `Hobbies: ${d.hobbies.join(', ')}` : ''].filter(Boolean);
}
