import { ResumeData } from './resume-model';
import {
  applyChoices, changeCount, contentOf, freshChoices, setEdit, setHidden, setOn, undoEdit,
} from './resume-choices';

const data = (): ResumeData => ({
  name: 'Anjali Menon',
  headline: 'Accountant',
  contact: ['anjali@example.invalid', 'Kochi'],
  links: ['linkedin.com/in/anjali'],
  summary: 'Five years in accounts.',
  experience: [{ title: 'Accountant', place: 'Acme', dates: '2020 – Present', text: 'Books' }],
  projects: [{ title: 'Billing app', place: 'Lead', dates: '', text: '', link: 'github.com/x' }],
  education: [{ title: 'B.Com', place: 'MG University', dates: '2016 – 2019 · 78%', text: '' }],
  skills: ['Tally', 'GST', 'Excel'],
  languages: ['Malayalam (Native)'],
  certificates: [],
  achievements: [{ title: 'Best Employee', place: '', dates: '2023', text: '' }],
  interests: ['Reading'],
  hobbies: ['Cricket'],
  personal: [{ label: 'Nationality', value: 'Indian' }, { label: 'Address', value: 'Kakkanad' }],
  declaration: { place: 'Kochi', date: '16 Dec 2026' },
});

describe('resume choices', () => {
  it('starts with everything on except the personal details and the declaration', () => {
    const out = applyChoices(data(), freshChoices(), true);
    expect(out.experience.length).toBe(1);
    expect(out.personal).toEqual([]);
    expect(out.declaration).toBeNull();
    expect(out.showPhoto).toBe(true);
    expect(changeCount(freshChoices())).toBe(0);
  });

  it('switching personal on adds the details and the declaration, with the place changed', () => {
    let c = setOn(freshChoices(), 'personal', true);
    c = { ...c, place: ' Ernakulam ' };
    const out = applyChoices(data(), c);
    expect(out.personal.map(f => f.value)).toEqual(['Indian', 'Kakkanad']);
    expect(out.declaration).toEqual({ place: 'Ernakulam', date: '16 Dec 2026' });
    expect(changeCount(c)).toBe(1);
  });

  it('hides lines and switches sections off; the name cannot be switched off', () => {
    let c = setHidden(freshChoices(), 'skills:1', true);
    c = setOn(c, 'contact', false);
    c = setOn(c, 'header', false);
    c = setOn(c, 'photo', false);
    const out = applyChoices(data(), c, true);
    expect(out.skills).toEqual(['Tally', 'Excel']);
    expect(out.contact).toEqual([]);
    expect(out.links).toEqual([]);
    expect(out.name).toBe('Anjali Menon');
    expect(out.showPhoto).toBe(false);
    expect(changeCount(c)).toBe(3);
  });

  it('changes words; the same words as the profile, or Undo, take the change away', () => {
    const d = data();
    let c = setEdit(freshChoices(), 'headline', 'Senior Accountant', d.headline);
    c = setEdit(c, 'experience:0', { ...d.experience[0], text: 'Books and GST' }, d.experience[0]);
    let out = applyChoices(d, c);
    expect(out.headline).toBe('Senior Accountant');
    expect(out.experience[0].text).toBe('Books and GST');
    expect(d.headline).toBe('Accountant');

    c = setEdit(c, 'headline', 'Accountant', d.headline);
    c = undoEdit(c, 'experience:0');
    out = applyChoices(d, c);
    expect(changeCount(c)).toBe(0);
    expect(out.experience[0].text).toBe('Books');
  });

  it('lists the sections with something in them, the photo only where the template shows it', () => {
    const ids = contentOf(data(), false).map(s => s.id);
    expect(ids).not.toContain('certificates');
    expect(ids).not.toContain('photo');
    expect(ids).toContain('personal');
    expect(contentOf(data(), true).map(s => s.id)).toContain('photo');
    expect(contentOf(data(), false)[0].lines[0]).toEqual(expect.objectContaining({ key: 'name', fixed: true }));
  });
});
