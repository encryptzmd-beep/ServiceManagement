import { TestBed } from '@angular/core/testing';
import { JobSourceComponent, jobSourceLabel } from './job-source-component';

describe('JobSourceComponent', () => {
  const create = (postedVia: string) => {
    TestBed.configureTestingModule({ imports: [JobSourceComponent] });
    const f = TestBed.createComponent(JobSourceComponent);
    f.componentRef.setInput('postedVia', postedVia);
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  };

  it('names the two kinds, and nothing when it is not known', () => {
    expect(jobSourceLabel('Employer')).toBe('Direct employer');
    expect(jobSourceLabel('Recruiter')).toBe('Recruiter');
    expect(jobSourceLabel('')).toBe('');
    expect(jobSourceLabel(undefined)).toBe('');
  });

  it('a job of HR & Payroll shows "Direct employer" in a list', () => {
    const el = create('Employer');
    const badge = el.querySelector('.js-badge')!;
    expect(badge.textContent!.trim()).toBe('Direct employer');
    expect(badge.classList).toContain('employer');
  });

  it('a job of Job Consultancy shows "Recruiter"', () => {
    const badge = create('Recruiter').querySelector('.js-badge')!;
    expect(badge.textContent!.trim()).toBe('Recruiter');
    expect(badge.classList).not.toContain('employer');
  });

  it('shows nothing when who posted the job is not known', () => {
    const el = create('');
    expect(el.querySelector('.js-badge')).toBeNull();
  });
});
