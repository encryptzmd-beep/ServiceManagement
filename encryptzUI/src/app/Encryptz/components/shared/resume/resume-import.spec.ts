import { JobProfilePage } from '../../../Services/jobs-service';
import {
  CandidateFields, ResumeRead, changeCountOf, educationOf, experienceOf, fillCandidate, importPlan, languagesOf, linksOf, planProblem, profileOf,
} from './resume-import';

function page(over: Partial<JobProfilePage> = {}): JobProfilePage {
  return {
    profile: { fullName: 'Anjali Menon', headline: '', summary: '', city: '', contactEmail: 'anjali@example.invalid', contactPhone: '', dateOfBirth: null, isVisible: false },
    experience: [], education: [], skills: [], certificates: [], languages: [], socialLinks: [], completeness: 10,
    ...over,
  };
}

function read(over: Partial<ResumeRead> = {}): ResumeRead {
  return {
    fileName: 'Anjali_CV.pdf', fullName: 'Anjali Menon', headline: 'Senior Accountant', summary: 'Chartered accountant.',
    city: 'Kochi', email: 'anjali.menon@example.invalid', phone: '+91 98470 12345', dateOfBirth: '1995-03-12T00:00:00',
    experienceYears: 8.5,
    experience: [
      { title: 'Senior Accountant', organisation: 'Malabar Traders Pvt Ltd', startMonth: '2021-06-01T00:00:00', endMonth: null, isCurrent: true, description: 'GST returns', unsure: false },
      { title: 'Audit Assistant', organisation: 'Varghese & Co', startMonth: '2018-07-01T00:00:00', endMonth: '2021-05-01T00:00:00', isCurrent: false, description: '', unsure: false },
    ],
    education: [{ course: 'B.Com', institution: "St. Teresa's College", fieldOfStudy: '', startYear: 2012, endYear: 2015, grade: '82%', unsure: false }],
    skills: ['Tally Prime', 'GST'],
    languages: [{ name: 'English', level: 'Fluent' }, { name: 'Malayalam', level: 'Native' }],
    links: ['https://linkedin.com/in/anjali-menon'],
    unsure: ['headline'],
    ...over,
  };
}

describe('Fill the profile from a resume', () => {
  it('first visit: takes everything the resume found, the resume value over the account one', () => {
    const plan = importPlan(page(), read(), 'first');

    const about = Object.fromEntries(plan.about.map(r => [r.key, r]));
    expect(about['headline'].value).toBe('Senior Accountant');
    expect(about['headline'].unsure).toBe(true);
    expect(about['contactEmail'].value).toBe('anjali.menon@example.invalid');
    expect(about['dateOfBirth'].value).toBe('1995-03-12');
    expect(plan.about.every(r => r.take)).toBe(true);

    expect(plan.experience.map(e => [e.start, e.end, e.current])).toEqual([['2021-06', '', true], ['2018-07', '2021-05', false]]);
    expect(plan.experience.every(e => e.take && !e.have)).toBe(true);
    expect(changeCountOf(plan)).toBe(7 + 2 + 1 + 2 + 2 + 1);
  });

  it('update: an empty field is ticked, a field with another value is not, an entry already there is not taken again', () => {
    const p = page({
      profile: { ...page().profile, city: 'Thrissur', dateOfBirth: '1995-03-12' },
      experience: [{ experienceId: 4, organisation: 'Varghese & Co', title: 'Audit assistant', startMonth: '2018-07-01', endMonth: '2021-05-01', description: '' }],
      skills: [{ skillId: 1, skillName: 'tally prime', rating: 4, subSkills: [] }],
      languages: [{ name: 'English', level: 'Fluent' }],
    });
    const plan = importPlan(p, read(), 'update');

    const about = Object.fromEntries(plan.about.map(r => [r.key, r]));
    expect(about['headline'].take).toBe(true);
    expect(about['city'].take).toBe(false);
    expect(about['city'].now).toBe('Thrissur');
    // same value as the profile: not offered at all
    expect(about['fullName']).toBeUndefined();
    expect(about['dateOfBirth']).toBeUndefined();

    expect(plan.experience.map(e => [e.have, e.take])).toEqual([[false, true], [true, false]]);
    expect(plan.skills.map(s => [s.name, s.have])).toEqual([['Tally Prime', true], ['GST', false]]);
    expect(languagesOf(p, plan).map(l => l.name)).toEqual(['English', 'Malayalam']);
    expect(linksOf(p, plan)).toEqual(['https://linkedin.com/in/anjali-menon']);
  });

  it('only the ticked fields reach the saved profile', () => {
    const p = page({ profile: { ...page().profile, city: 'Thrissur', dateOfBirth: '1995-03-12' } });
    const plan = importPlan(p, read(), 'update');
    plan.about.find(r => r.key === 'headline')!.value = 'Chief Accountant';

    const saved = profileOf(p, plan);
    expect(saved.headline).toBe('Chief Accountant');
    expect(saved.city).toBe('Thrissur');
    expect(saved.dateOfBirth).toBe('1995-03-12');
  });

  it('asks for what the API needs before saving', () => {
    const today = new Date(2026, 11, 17);

    const noBirth = importPlan(page(), read({ dateOfBirth: null }), 'first');
    expect(planProblem(noBirth, today)).toBe('Enter your date of birth');

    const plan = importPlan(page(), read(), 'first');
    expect(planProblem(plan, today)).toBeNull();

    plan.experience[0].start = '';
    expect(planProblem(plan, today)).toBe('Enter the start month of Senior Accountant');
    plan.experience[0].start = '2027-02';
    expect(planProblem(plan, today)).toBe('The start of Senior Accountant cannot be in the future');
    plan.experience[0].start = '2021-06';

    plan.education[0].institution = '';
    expect(planProblem(plan, today)).toBe('Enter the course and the institution of B.Com');
  });

  it('turns the rows into the entries the API takes', () => {
    const plan = importPlan(page(), read(), 'first');
    expect(experienceOf(plan.experience[0])).toEqual({
      experienceId: 0, title: 'Senior Accountant', organisation: 'Malabar Traders Pvt Ltd', description: 'GST returns', startMonth: '2021-06-01', endMonth: null,
    });
    expect(experienceOf(plan.experience[1]).endMonth).toBe('2021-05-01');
    expect(educationOf(plan.education[0])).toEqual({
      educationId: 0, course: 'B.Com', institution: "St. Teresa's College", fieldOfStudy: '', startYear: 2012, endYear: 2015, grade: '82%',
    });
  });
});

describe('Fill a candidate form from a resume', () => {
  const empty = (): CandidateFields => ({ fullName: '', headline: '', email: '', phone: '', city: '', experience: '', skills: '' });

  it('fills the empty fields', () => {
    const form = empty();
    const { filled, suggestions } = fillCandidate(form, read());

    expect(form.fullName).toBe('Anjali Menon');
    expect(form.phone).toBe('+91 98470 12345');
    expect(form.experience).toBe('8.5');
    expect(form.skills).toBe('Tally Prime, GST');
    expect(filled).toContain('email');
    expect(Object.keys(suggestions).length).toBe(0);
  });

  it('keeps what is typed, offers the other value, adds only new skills', () => {
    const form = { ...empty(), fullName: 'Anjali Menon', city: 'Calicut', experience: '4', skills: 'GST, Excel' };
    const { filled, suggestions } = fillCandidate(form, read());

    expect(form.city).toBe('Calicut');
    expect(suggestions.city).toBe('Kochi');
    expect(suggestions.experience).toBe('8.5');
    expect(suggestions.fullName).toBeUndefined();
    expect(form.skills).toBe('GST, Excel, Tally Prime');
    expect(filled).not.toContain('city');
  });
});
