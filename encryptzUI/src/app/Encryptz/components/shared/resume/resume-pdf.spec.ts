import { jsPDF } from 'jspdf';
import type { JobProfilePage } from '../../../Services/jobs-service';
import { ResumeData, ResumeTemplate, isResumeTemplate, resumeFileName, resumeOf } from './resume-model';
import { buildResumePdf, pdfText } from './resume-pdf';

/** A 1×1 PNG: the photo of the two column layout. */
const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function page(): JobProfilePage {
  return {
    profile: {
      fullName: ' Anjali Menon ', headline: 'Senior Accountant, 6 years', summary: 'Closes the books every month.',
      city: 'Kochi', contactEmail: 'anjali.menon@example.com', contactPhone: '', isVisible: true,
    },
    interests: { interests: ['Reading'], hobbies: ['Cricket'] },
    socialLinks: [
      { platform: 'LinkedIn', url: 'https://www.linkedin.com/in/anjalimenon/' },
      { platform: 'Website', url: 'javascript:alert(1)' },
    ],
    experience: [
      { experienceId: 1, organisation: 'Malabar Traders', title: 'Senior Accountant', startMonth: '2022-04-01', endMonth: null, description: 'GST returns' },
      { experienceId: 2, organisation: 'Periyar Services', title: 'Accountant', startMonth: '2019-06-01', endMonth: '2022-03-01', description: '' },
    ],
    education: [{ educationId: 1, institution: "St. Albert's College", course: 'B.Com', fieldOfStudy: 'Finance', startYear: 2016, endYear: 2019 }],
    skills: [{ skillId: 1, skillName: 'Tally Prime', rating: 5, subSkills: [{ name: 'GST', rating: 4 }] }, { skillId: 2, skillName: 'MS Excel', rating: 3, subSkills: [] }],
    certificates: [{ certificateId: 1, title: 'Tally Prime Professional', issuer: 'Tally Education', issuedOn: '2021-08-12', status: 'Uploaded', fileId: 0, fileName: '', sizeBytes: 0 }],
    completeness: 90,
  };
}

/** The drawing commands of each page, as text. */
function pages(pdf: jsPDF): string[] {
  const all = (pdf as any).internal.pages as (string[] | undefined)[];
  return all.slice(1).map(p => (p ?? []).join('\n'));
}

/** A profile long enough for two pages: twelve jobs with three lines each. */
function longData(): ResumeData {
  const data = resumeOf(page());
  data.experience = Array.from({ length: 12 }, (_, i) => ({
    title: `Job ${i + 1}-title`, place: `Employer ${i + 1}`, dates: `Jan 20${10 + i} – Dec 20${10 + i}`,
    text: 'Kept the ledgers, filed the returns and closed the books every month without delay for the owners.\nSecond line.\nThird line.',
  }));
  return data;
}

const TEMPLATES: ResumeTemplate[] = ['classic', 'modern', 'two-column'];

describe('resume of a profile', () => {
  it('takes the profile as the resume shows it: dates worded, unsafe links left out, skill names only', () => {
    const r = resumeOf(page());

    expect(r.name).toBe('Anjali Menon');
    expect(r.contact).toEqual(['Kochi', 'anjali.menon@example.com']);
    expect(r.links).toEqual(['LinkedIn: linkedin.com/in/anjalimenon']);
    expect(r.experience[0]).toEqual({ title: 'Senior Accountant', place: 'Malabar Traders', dates: 'Apr 2022 – Present', text: 'GST returns' });
    expect(r.experience[1].dates).toBe('Jun 2019 – Mar 2022');
    expect(r.education[0]).toEqual({ title: 'B.Com, Finance', place: "St. Albert's College", dates: '2016 – 2019', text: '' });
    expect(r.skills).toEqual(['Tally Prime', 'MS Excel']);
    expect(r.certificates[0].dates).toBe('12 Aug 2021');
    expect(r.interests).toEqual(['Reading']);
    expect(r.hobbies).toEqual(['Cricket']);
  });

  it('copes with a profile that has no lists of interests or links', () => {
    const p = { ...page(), interests: null, socialLinks: null };
    const r = resumeOf(p);

    expect(r.links).toEqual([]);
    expect(r.interests).toEqual([]);
  });

  it('names the file after the person, without characters a file name cannot hold', () => {
    expect(resumeFileName('Anjali Menon')).toBe('Anjali Menon - Resume.pdf');
    expect(resumeFileName('A/B: C')).toBe('A-B- C - Resume.pdf');
    expect(resumeFileName('  ')).toBe('Resume - Resume.pdf');
  });

  it('knows its three templates and nothing else', () => {
    expect(TEMPLATES.every(isResumeTemplate)).toBe(true);
    expect(isResumeTemplate('fancy')).toBe(false);
    expect(isResumeTemplate(null)).toBe(false);
  });
});

describe('resume PDF', () => {
  it('writes only characters the PDF fonts have', () => {
    expect(pdfText('₹6,00,000 – “ok” • fine')).toBe('Rs. 6,00,000 – “ok” • fine');
    expect(pdfText('Café\tnaïve')).toBe('Café naïve');
    expect(pdfText('അഞ്ജലി A')).toBe('?????? A');
  });

  for (const template of TEMPLATES) {
    it(`${template}: draws the profile as text on one A4 page`, () => {
      const pdf = buildResumePdf(jsPDF, resumeOf(page()), template, template === 'two-column' ? PHOTO : null, false);
      const [first, ...rest] = pages(pdf);

      expect(rest).toEqual([]);
      expect(pdf.internal.pageSize.getWidth()).toBeCloseTo(210, 0);
      for (const text of ['Anjali Menon', 'Senior Accountant', 'Malabar Traders', 'Tally Prime Professional', 'MS Excel', 'anjali.menon@example.com']) {
        expect(first).toContain(text);
      }
      expect(first).toContain('WORK EXPERIENCE');
      // the ratings stay on the profile
      expect(first).not.toContain('5/5');
    });

    it(`${template}: leaves a section without rows out`, () => {
      const data = { ...resumeOf(page()), certificates: [], experience: [] };
      const [first] = pages(buildResumePdf(jsPDF, data, template, null, false));

      expect(first).not.toContain('WORK EXPERIENCE');
      expect(first).not.toContain('CERTIFICATIONS');
      expect(first).toContain('EDUCATION');
    });

    it(`${template}: runs on to a second page and never cuts a job in two`, () => {
      const data = longData();
      const all = pages(buildResumePdf(jsPDF, data, template, null, false));

      expect(all.length).toBeGreaterThanOrEqual(2);
      for (const job of data.experience) {
        const holding = all.filter(p => p.includes(job.title));
        expect(holding.length).toBe(1);
        expect(holding[0]).toContain(job.place);
        expect(holding[0]).toContain('Third line.');
      }
    });
  }

  it('puts the photo in the two column layout only', () => {
    const two = pages(buildResumePdf(jsPDF, resumeOf(page()), 'two-column', PHOTO, false))[0];
    const classic = pages(buildResumePdf(jsPDF, resumeOf(page()), 'classic', PHOTO, false))[0];

    expect(two).toMatch(/\/I\d+ Do/);
    expect(classic).not.toMatch(/\/I\d+ Do/);
  });

  it('two column: draws the side column on every page', () => {
    const all = pages(buildResumePdf(jsPDF, longData(), 'two-column', null, false));

    // the navy side column is a filled rectangle from the top of the page
    for (const p of all) expect(p).toMatch(/0\. 841\.\d+ 192\.\d+ -841\.\d+ re\s+f/);
  });
});
