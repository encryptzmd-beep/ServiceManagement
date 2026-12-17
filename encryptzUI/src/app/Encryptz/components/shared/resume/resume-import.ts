import { JobEducation, JobExperience, JobLanguage, JobLanguageLevel, JobProfilePage, JOB_LANGUAGE_LEVELS } from '../../../Services/jobs-service';

/** What the API read from a resume (ResumeReadDto). A proposal: nothing is saved until the person saves. */
export interface ResumeRead {
  fileName: string;
  fullName: string;
  headline: string;
  summary: string;
  city: string;
  email: string;
  phone: string;
  /** ISO date, or null. */
  dateOfBirth?: string | null;
  experienceYears?: number | null;
  experience: ResumeReadExperience[];
  education: ResumeReadEducation[];
  skills: string[];
  languages: { name: string; level: string }[];
  links: string[];
  /** Fields the reader was not sure of ('headline'). */
  unsure: string[];
}

export interface ResumeReadExperience {
  title: string;
  organisation: string;
  /** ISO date (first day of the month), or null when not found. */
  startMonth?: string | null;
  endMonth?: string | null;
  isCurrent: boolean;
  description: string;
  unsure: boolean;
}

export interface ResumeReadEducation {
  course: string;
  institution: string;
  fieldOfStudy: string;
  startYear?: number | null;
  endYear?: number | null;
  grade: string;
  unsure: boolean;
}

// ── the plan the person checks ────────────────────────────────────────────────

export type AboutKey = 'fullName' | 'headline' | 'summary' | 'city' | 'contactEmail' | 'contactPhone' | 'dateOfBirth';

export const ABOUT_LABELS: Record<AboutKey, string> = {
  fullName: 'Full name', headline: 'Headline', summary: 'Summary', city: 'City',
  contactEmail: 'E-mail', contactPhone: 'Mobile', dateOfBirth: 'Date of birth',
};

export interface AboutRow {
  key: AboutKey;
  label: string;
  /** On the profile now ('' when empty). */
  now: string;
  /** What will be saved; starts as the resume's value, the person may change it. */
  value: string;
  /** Taken when ticked. */
  take: boolean;
  unsure: boolean;
}

export interface ExperienceRow {
  title: string;
  organisation: string;
  /** 'YYYY-MM' for <input type=month>; '' when not found (the person must fill it). */
  start: string;
  end: string;
  current: boolean;
  description: string;
  take: boolean;
  /** The same job is already on the profile. */
  have: boolean;
  unsure: boolean;
  editing: boolean;
}

export interface EducationRow {
  course: string;
  institution: string;
  fieldOfStudy: string;
  startYear: number | null;
  endYear: number | null;
  grade: string;
  take: boolean;
  have: boolean;
  unsure: boolean;
  editing: boolean;
}

export interface NamedRow { name: string; take: boolean; have: boolean }
export interface LanguageRow extends NamedRow { level: JobLanguageLevel }

export interface ImportPlan {
  /** 'first': an empty profile, everything is taken. 'update': a profile with data, nothing on it changes without a tick. */
  mode: 'first' | 'update';
  fileName: string;
  about: AboutRow[];
  experience: ExperienceRow[];
  education: EducationRow[];
  skills: NamedRow[];
  languages: LanguageRow[];
  links: NamedRow[];
}

const norm = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const month = (iso: string | null | undefined) => (iso ? iso.slice(0, 7) : '');

/**
 * The plan the review screen shows. In 'first' mode every value the resume has is taken (the
 * profile only holds the account's name, e-mail and phone). In 'update' mode a field is taken
 * only where the profile is empty, and an entry the profile already has is shown but not taken.
 */
export function importPlan(page: JobProfilePage, read: ResumeRead, mode: 'first' | 'update'): ImportPlan {
  const p = page.profile;
  const fromResume: Record<AboutKey, string> = {
    fullName: read.fullName, headline: read.headline, summary: read.summary, city: read.city,
    contactEmail: read.email, contactPhone: read.phone, dateOfBirth: (read.dateOfBirth ?? '').slice(0, 10),
  };
  const onProfile: Record<AboutKey, string> = {
    fullName: p.fullName ?? '', headline: p.headline ?? '', summary: p.summary ?? '', city: p.city ?? '',
    contactEmail: p.contactEmail ?? '', contactPhone: p.contactPhone ?? '', dateOfBirth: (p.dateOfBirth ?? '').slice(0, 10),
  };

  const about: AboutRow[] = (Object.keys(ABOUT_LABELS) as AboutKey[]).map(key => {
    const now = onProfile[key];
    const found = fromResume[key];
    const value = found || now;
    // the same value is no change; an empty field takes what the resume found
    const take = mode === 'first' ? value.length > 0 : found.length > 0 && now.length === 0;
    return { key, label: ABOUT_LABELS[key], now, value, take, unsure: read.unsure.includes(key) };
  }).filter(r => mode === 'first' || (r.value.length > 0 && norm(r.value) !== norm(r.now)) || (r.key === 'dateOfBirth' && !r.now));

  const experience = read.experience.map<ExperienceRow>(e => {
    const have = page.experience.some(x => norm(x.organisation) === norm(e.organisation) && norm(x.title) === norm(e.title));
    return {
      title: e.title, organisation: e.organisation, start: month(e.startMonth), end: e.isCurrent ? '' : month(e.endMonth),
      current: e.isCurrent, description: e.description, take: !have, have, unsure: e.unsure || !e.startMonth, editing: false,
    };
  });

  const education = read.education.map<EducationRow>(e => {
    const have = page.education.some(x => norm(x.course) === norm(e.course) && norm(x.institution) === norm(e.institution));
    return {
      course: e.course, institution: e.institution, fieldOfStudy: e.fieldOfStudy, startYear: e.startYear ?? null,
      endYear: e.endYear ?? null, grade: e.grade, take: !have, have, unsure: e.unsure, editing: false,
    };
  });

  const skillNames = new Set(page.skills.map(s => norm(s.skillName)));
  const skills = read.skills.map<NamedRow>(name => { const have = skillNames.has(norm(name)); return { name, take: !have, have }; });

  const langNames = new Set((page.languages ?? []).map(l => norm(l.name)));
  const languages = read.languages.map<LanguageRow>(l => {
    const have = langNames.has(norm(l.name));
    const level = (JOB_LANGUAGE_LEVELS as string[]).includes(l.level) ? (l.level as JobLanguageLevel) : 'Fluent';
    return { name: l.name, level, take: !have, have };
  });

  const linkUrls = new Set((page.socialLinks ?? []).map(l => l.url.toLowerCase().replace(/\/+$/, '')));
  const links = read.links.map<NamedRow>(url => { const have = linkUrls.has(url.toLowerCase().replace(/\/+$/, '')); return { name: url, take: !have, have }; });

  return { mode, fileName: read.fileName, about, experience, education, skills, languages, links };
}

/** How many things will change when the plan is saved. */
export function changeCountOf(plan: ImportPlan): number {
  const taken = <T extends { take: boolean; have?: boolean }>(rows: T[]) => rows.filter(r => r.take && !r.have).length;
  return plan.about.filter(r => r.take).length + taken(plan.experience) + taken(plan.education)
    + taken(plan.skills) + taken(plan.languages) + taken(plan.links);
}

/** The first thing the person must still fix before the plan can be saved, or null. */
export function planProblem(plan: ImportPlan, today: Date): string | null {
  const about = (k: AboutKey) => plan.about.find(r => r.key === k);
  const aboutTaken = plan.about.some(r => r.take);
  const dob = about('dateOfBirth');
  // a saved profile needs a date of birth
  if ((aboutTaken || plan.mode === 'first') && dob && !dob.value && !dob.now) return 'Enter your date of birth';
  const name = about('fullName');
  if (plan.mode === 'first' && name && !name.value.trim()) return 'Enter your full name';

  const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  for (const e of plan.experience.filter(x => x.take && !x.have)) {
    const what = e.title || e.organisation || 'a job';
    if (!e.title.trim() || !e.organisation.trim()) return `Enter the title and the organisation of ${what}`;
    if (!e.start) return `Enter the start month of ${what}`;
    if (e.start > thisMonth) return `The start of ${what} cannot be in the future`;
    if (!e.current && e.end && e.end < e.start) return `The end of ${what} cannot be before the start`;
  }
  for (const e of plan.education.filter(x => x.take && !x.have)) {
    if (!e.course.trim() || !e.institution.trim()) return `Enter the course and the institution of ${e.course || e.institution || 'an education entry'}`;
  }
  return null;
}

/** The profile as it is saved: the profile with the ticked fields of the plan. */
export function profileOf(page: JobProfilePage, plan: ImportPlan) {
  const p = page.profile;
  const v = (k: AboutKey, current: string | null | undefined) => {
    const row = plan.about.find(r => r.key === k);
    return row?.take ? row.value.trim() : (current ?? '');
  };
  return {
    fullName: v('fullName', p.fullName), headline: v('headline', p.headline), summary: v('summary', p.summary),
    city: v('city', p.city), contactEmail: v('contactEmail', p.contactEmail), contactPhone: v('contactPhone', p.contactPhone),
    dateOfBirth: v('dateOfBirth', (p.dateOfBirth ?? '').slice(0, 10)) || null,
  };
}

export function experienceOf(row: ExperienceRow): JobExperience {
  return {
    experienceId: 0, title: row.title.trim(), organisation: row.organisation.trim(), description: row.description.trim(),
    startMonth: `${row.start}-01`, endMonth: row.current || !row.end ? null : `${row.end}-01`,
  };
}

export function educationOf(row: EducationRow): JobEducation {
  return {
    educationId: 0, course: row.course.trim(), institution: row.institution.trim(), fieldOfStudy: row.fieldOfStudy.trim(),
    startYear: row.startYear || null, endYear: row.endYear || null, grade: row.grade.trim(),
  };
}

/** The profile's languages with the ticked new ones (the API saves the whole list). */
export function languagesOf(page: JobProfilePage, plan: ImportPlan): JobLanguage[] {
  return [...(page.languages ?? []), ...plan.languages.filter(l => l.take && !l.have).map(l => ({ name: l.name, level: l.level }))];
}

/** The profile's links with the ticked new ones. */
export function linksOf(page: JobProfilePage, plan: ImportPlan): string[] {
  return [...(page.socialLinks ?? []).map(l => l.url), ...plan.links.filter(l => l.take && !l.have).map(l => l.name)];
}

// ── a company's own candidate (Job Consultancy) ──────────────────────────────

/** The fields of the candidate form that a resume can fill. */
export interface CandidateFields {
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  city: string;
  /** Years as typed in the form ('' = not known). */
  experience: string;
  skills: string;
}

export type CandidateKey = keyof CandidateFields;

/**
 * Fills the empty fields of the form from the resume. A field that already has another value
 * is kept; the resume's value is returned as a suggestion the recruiter can take with "Use".
 * Skills the form does not list yet are added to the list.
 */
export function fillCandidate(form: CandidateFields, read: ResumeRead): {
  filled: CandidateKey[]; suggestions: Partial<Record<CandidateKey, string>>;
} {
  const filled: CandidateKey[] = [];
  const suggestions: Partial<Record<CandidateKey, string>> = {};

  const text: [CandidateKey, string][] = [
    ['fullName', read.fullName], ['headline', read.headline], ['email', read.email], ['phone', read.phone], ['city', read.city],
  ];
  for (const [key, found] of text) {
    if (!found) continue;
    const now = String(form[key] ?? '').trim();
    if (!now) { (form as any)[key] = found; filled.push(key); }
    else if (norm(now) !== norm(found)) suggestions[key] = found;
  }

  if (read.experienceYears != null) {
    const years = String(read.experienceYears);
    if (!String(form.experience ?? '').trim()) { form.experience = years; filled.push('experience'); }
    else if (Number(form.experience) !== read.experienceYears) suggestions.experience = years;
  }

  if (read.skills.length) {
    const list = (form.skills ?? '').split(',').map(s => s.trim()).filter(s => s.length > 0);
    const have = new Set(list.map(norm));
    const added = read.skills.filter(s => !have.has(norm(s)));
    if (added.length) {
      form.skills = [...list, ...added].join(', ').slice(0, 1000);
      filled.push('skills');
    }
  }

  return { filled, suggestions };
}
