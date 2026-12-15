import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Who posted a job (PersonalDB 30): the company itself, or a recruitment agency for a client. */
export type JobPostedVia = 'Employer' | 'Recruiter' | '' | null | undefined;

/** The words of each kind; nothing is shown when it is not known. */
export function jobSourceLabel(via: JobPostedVia): string {
  return via === 'Employer' ? 'Direct employer' : via === 'Recruiter' ? 'Recruiter' : '';
}

/**
 * Says on Job Portal who posted a job: "Direct employer" (posted from HR & Payroll) or
 * "Recruiter" (posted from Job Consultancy). A small capsule after the company name.
 */
@Component({
  selector: 'app-job-source',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (label(); as text) {
      <span class="js-badge" [class.employer]="isEmployer()" [title]="isEmployer() ? 'The company posted this job itself' : 'A recruitment agency posted this job for a client'">{{ text }}</span>
    }
  `,
  styleUrl: './job-source-component.scss',
})
export class JobSourceComponent {
  readonly postedVia = input<JobPostedVia>('');

  readonly label = computed(() => jobSourceLabel(this.postedVia()));
  readonly isEmployer = computed(() => this.postedVia() === 'Employer');
}
