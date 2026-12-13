import { AppToastComponent } from '../app-toast-component/app-toast-component';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CertificateReview, PersonReview, PersonReviewShow, PlatformService, PostingReview, RejectionReview } from '../../Services/platform-service';
import { VerifiedBadgeComponent } from '../verified-badge-component/verified-badge-component';
import { DialogService } from '../../Services/dialog-service';
import { salaryLabel } from '../../Services/job-labels';

type Filter = 'all' | 'certificates' | 'postings' | 'people' | 'rejections';

/** One thing that waits: a certificate or a job, in one list. */
export type ReviewItem =
  | { kind: 'certificate'; key: string; at: string; item: CertificateReview }
  | { kind: 'posting'; key: string; at: string; item: PostingReview };

/**
 * Platform Admin, Verification: everything that waits for a platform administrator in one
 * list, oldest first: certificates people uploaded and jobs companies want to publish.
 * Approving needs one click; refusing needs a reason, which the person or the company reads.
 * People are a list of their own (they do not wait): the administrator verifies a person,
 * which gives the Verified tick, or takes the tick away with a reason the person reads.
 * Rejections are a list to read: every application a company rejected, with the skills the
 * job asked for and the reason the company gave.
 */
@Component({
  selector: 'app-verification-panel',
  standalone: true,
  imports: [AppToastComponent, CommonModule, FormsModule, VerifiedBadgeComponent],
  templateUrl: './verification-panel-component.html',
  styleUrl: './verification-panel-component.scss',
})
export class VerificationPanelComponent implements OnInit {
  private api = inject(PlatformService);
  private dialog = inject(DialogService);

  loading = signal(true);
  error = signal('');
  certificates = signal<CertificateReview[]>([]);
  postings = signal<PostingReview[]>([]);
  filter = signal<Filter>('all');

  /** The item whose refusal is being written, and the reason typed so far. */
  refusing = signal<string | null>(null);
  reason = '';
  busy = signal<string | null>(null);
  itemError = signal<{ key: string; text: string } | null>(null);
  toast = signal<{ text: string; ok: boolean } | null>(null);

  readonly items = computed<ReviewItem[]>(() => {
    const certificates: ReviewItem[] = this.certificates().map(c => ({ kind: 'certificate', key: `c${c.certificateId}`, at: c.submittedAt, item: c }));
    const postings: ReviewItem[] = this.postings().map(p => ({ kind: 'posting', key: `p${p.postingId}`, at: p.submittedAt, item: p }));
    if (this.filter() === 'people' || this.filter() === 'rejections') return [];
    const shown = this.filter() === 'certificates' ? certificates : this.filter() === 'postings' ? postings : [...certificates, ...postings];
    const q = this.queueQuery().trim().toLowerCase();
    const found = q ? shown.filter(e => this.searchText(e).includes(q)) : shown;
    return found.sort((a, b) => a.at.localeCompare(b.at));
  });

  /** What is typed in the search of the waiting list (searched on this page: the list is short). */
  queueQuery = signal('');
  /** The job descriptions shown in full. */
  expanded = signal<Set<string>>(new Set());
  /** Something is being read: the Refresh of the console header waits for it. */
  readonly anyLoading = computed(() => this.loading() || this.peopleLoading() || this.rejectionsLoading());

  /** People to verify: the page shown, what is searched and which of them. */
  people = signal<PersonReview[]>([]);
  peopleTotal = signal(0);
  peopleLoading = signal(false);
  peopleError = signal('');
  peopleShow = signal<PersonReviewShow>('waiting');
  peoplePage = signal(1);
  peoplePageSize = signal(20);
  peopleQuery = '';
  private peopleLoaded = false;

  /** The rejections companies made: the page shown and what is searched. */
  rejections = signal<RejectionReview[]>([]);
  rejectionsTotal = signal(0);
  rejectionsLoading = signal(false);
  rejectionsError = signal('');
  rejectionsPage = signal(1);
  rejectionsPageSize = signal(20);
  rejectionsQuery = '';
  private rejectionsLoaded = false;

  get rejectionsLastPage(): number {
    return Math.max(1, Math.ceil(this.rejectionsTotal() / this.rejectionsPageSize()));
  }

  get peopleLastPage(): number {
    return Math.max(1, Math.ceil(this.peopleTotal() / this.peoplePageSize()));
  }

  ngOnInit(): void {
    this.load();
  }

  showFilter(filter: Filter): void {
    this.filter.set(filter);
    this.cancelRefusal();
    if (filter === 'people' && !this.peopleLoaded) this.loadPeople(1);
    if (filter === 'rejections' && !this.rejectionsLoaded) this.loadRejections(1);
  }

  refresh(): void {
    if (this.filter() === 'people') this.loadPeople(this.peoplePage());
    else if (this.filter() === 'rejections') this.loadRejections(this.rejectionsPage());
    else this.load();
  }

  loadRejections(page: number): void {
    this.rejectionsLoaded = true;
    this.rejectionsLoading.set(true);
    this.api.getRejections(this.rejectionsQuery.trim(), page).subscribe({
      next: res => {
        this.rejectionsLoading.set(false);
        if (!res.success || !res.data) { this.rejectionsError.set(res.message || 'The list could not be loaded'); return; }
        this.rejectionsError.set('');
        this.rejections.set(res.data.items ?? []);
        this.rejectionsTotal.set(res.data.total ?? 0);
        this.rejectionsPage.set(res.data.page || page);
        this.rejectionsPageSize.set(res.data.pageSize || 20);
      },
      error: () => { this.rejectionsLoading.set(false); this.rejectionsError.set('The list could not be loaded. Please try again.'); },
    });
  }

  /** The skills of a job as separate words. */
  skillList(skills: string): string[] {
    return (skills ?? '').split(/[,;\n]/).map(s => s.trim()).filter(Boolean).slice(0, 12);
  }

  loadPeople(page: number): void {
    this.peopleLoaded = true;
    this.peopleLoading.set(true);
    this.api.getPeopleForReview(this.peopleQuery.trim(), this.peopleShow(), page).subscribe({
      next: res => {
        this.peopleLoading.set(false);
        if (!res.success || !res.data) { this.peopleError.set(res.message || 'The list could not be loaded'); return; }
        this.peopleError.set('');
        this.people.set(res.data.items ?? []);
        this.peopleTotal.set(res.data.total ?? 0);
        this.peoplePage.set(res.data.page || page);
        this.peoplePageSize.set(res.data.pageSize || 20);
      },
      error: () => { this.peopleLoading.set(false); this.peopleError.set('The list could not be loaded. Please try again.'); },
    });
  }

  setPeopleShow(show: PersonReviewShow): void {
    this.peopleShow.set(show);
    this.cancelRefusal();
    this.loadPeople(1);
  }

  personKey(p: PersonReview): string {
    return `u${p.candidateKey}`;
  }

  /**
   * Asks first: the card leaves the list at once and the next one moves under the pointer,
   * so a double click verified the wrong person (QA BUG-034).
   */
  async verifyPerson(p: PersonReview): Promise<void> {
    if (this.busy()) return;
    const ok = await this.dialog.confirm({
      title: 'Verify this person?',
      message: `${p.fullName || 'This person'} gets the Verified tick on the profile, in searches and on the shared link. You can take it away later.`,
      okText: 'Verify',
      cancelText: 'Cancel',
    });
    if (ok) this.decidePerson(p, true, '');
  }

  startPersonRefusal(p: PersonReview): void {
    this.reason = '';
    this.itemError.set(null);
    this.refusing.set(this.personKey(p));
  }

  unverifyPerson(p: PersonReview): void {
    const reason = this.reason.trim();
    const key = this.personKey(p);
    if (!reason) { this.itemError.set({ key, text: 'Say why the tick is taken away. The person reads it' }); return; }
    if (reason.length > 500) { this.itemError.set({ key, text: 'The reason can have at most 500 characters' }); return; }
    this.decidePerson(p, false, reason);
  }

  private decidePerson(p: PersonReview, verify: boolean, note: string): void {
    const key = this.personKey(p);
    if (this.busy()) return;
    this.busy.set(key);
    this.itemError.set(null);

    this.api.decidePerson(p.candidateKey, verify, note).subscribe({
      next: res => {
        this.busy.set(null);
        if (!res.success) { this.itemError.set({ key, text: res.message || 'Could not save the decision' }); return; }
        this.refusing.set(null);
        this.reason = '';
        if (this.peopleShow() === 'all') {
          // the list keeps everybody: only the tick changes
          this.people.update(list => list.map(x => x.candidateKey !== p.candidateKey ? x
            : { ...x, verifiedAt: verify ? new Date().toISOString() : null, verifiedBy: verify ? 'you' : '' }));
        } else {
          this.people.update(list => list.filter(x => x.candidateKey !== p.candidateKey));
          this.peopleTotal.update(n => Math.max(0, n - 1));
        }
        this.notify(res.message, true);
      },
      error: () => { this.busy.set(null); this.itemError.set({ key, text: 'Could not save the decision. Please try again' }); },
    });
  }

  load(): void {
    this.loading.set(true);
    this.api.getVerificationQueue().subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success || !res.data) { this.error.set(res.message || 'The list could not be loaded'); return; }
        this.error.set('');
        this.certificates.set(res.data.certificates ?? []);
        this.postings.set(res.data.postings ?? []);
      },
      error: () => { this.loading.set(false); this.error.set('The list could not be loaded. Please try again.'); },
    });
  }

  approve(entry: ReviewItem): void {
    this.decide(entry, true, '');
  }

  startRefusal(entry: ReviewItem): void {
    this.reason = '';
    this.itemError.set(null);
    this.refusing.set(entry.key);
  }

  cancelRefusal(): void {
    this.refusing.set(null);
    this.reason = '';
  }

  refuse(entry: ReviewItem): void {
    const reason = this.reason.trim();
    if (!reason) {
      this.itemError.set({ key: entry.key, text: entry.kind === 'certificate' ? 'Say why the certificate is not verified' : 'Say why the job is returned, so that the company can correct it' });
      return;
    }
    if (reason.length > 500) { this.itemError.set({ key: entry.key, text: 'The reason can have at most 500 characters' }); return; }
    this.decide(entry, false, reason);
  }

  private decide(entry: ReviewItem, approve: boolean, note: string): void {
    if (this.busy()) return;
    this.busy.set(entry.key);
    this.itemError.set(null);

    const call = entry.kind === 'certificate'
      ? this.api.decideCertificate(entry.item.certificateId, approve, note)
      : this.api.decidePosting(entry.item.postingId, approve, note);

    call.subscribe({
      next: res => {
        this.busy.set(null);
        if (!res.success) {
          this.itemError.set({ key: entry.key, text: res.message || 'Could not save the decision' });
          // decided elsewhere or changed meanwhile: show what waits now
          if ((res.message ?? '').includes('no longer waits')) this.load();
          return;
        }
        this.refusing.set(null);
        this.reason = '';
        this.drop(entry);
        this.notify(res.message, true);
      },
      error: () => { this.busy.set(null); this.itemError.set({ key: entry.key, text: 'Could not save the decision. Please try again' }); },
    });
  }

  private drop(entry: ReviewItem): void {
    if (entry.kind === 'certificate') this.certificates.update(list => list.filter(c => c.certificateId !== entry.item.certificateId));
    else this.postings.update(list => list.filter(p => p.postingId !== entry.item.postingId));
  }

  viewFile(c: CertificateReview): void {
    this.api.getCertificateFileForReview(c.certificateId).subscribe({
      next: blob => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = c.fileName || 'certificate';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: () => this.notify('The file could not be opened', false),
    });
  }

  // ── what the template shows ───────────────────────────────────────────────

  private searchText(e: ReviewItem): string {
    const i = e.item as Partial<CertificateReview & PostingReview>;
    return [i.title, i.issuer, i.personName, i.personHeadline, i.fileName, i.companyName, i.city, i.skills]
      .filter(Boolean).join(' ').toLowerCase();
  }

  toggleMore(key: string): void {
    this.expanded.update(set => {
      const next = new Set(set);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  /** Two letters for the avatar: Anil Kumar → AK, ZELOVA → ZE. */
  initials(name: string | null | undefined): string {
    const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
  }

  /** Whole days since the item was sent for review, by calendar date. */
  daysWaiting(value: string | null | undefined, today: Date = new Date()): number {
    if (!/^\d{4}-\d{2}-\d{2}/.test(value ?? '')) return 0;
    const [y, m, d] = (value as string).slice(0, 10).split('-').map(Number);
    const to = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    return Math.max(0, Math.round((to - Date.UTC(y, m - 1, d)) / 86400000));
  }

  waitingLabel(value: string | null | undefined): string {
    const days = this.daysWaiting(value);
    return days === 0 ? 'since today' : days === 1 ? 'waiting 1 day' : `waiting ${days} days`;
  }

  /** City · Full time · Hybrid · 1 – 3 years · pay · closes …, on one line. */
  postingFacts(p: PostingReview): string {
    return [p.city, p.employmentType, p.workMode, this.range(p.experienceMinYears, p.experienceMaxYears, 'years'),
      this.salaryLabel(p), p.closesOn ? `closes ${this.dayLabel(p.closesOn)}` : '']
      .filter(Boolean).join(' · ');
  }

  dayLabel(value: string | null | undefined): string {
    if (!/^\d{4}-\d{2}-\d{2}/.test(value ?? '')) return '';
    const [y, m, d] = (value as string).slice(0, 10).split('-').map(Number);
    return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
  }

  /** The same as on the job pages: ₹36,700 – ₹60,000 per month (QA BUG-035). */
  readonly salaryLabel = salaryLabel;

  range(min: number | null | undefined, max: number | null | undefined, unit: string): string {
    const one = (n: number) => `${n} ${n === 1 ? unit.replace(/s$/, '') : unit}`;
    if (min != null && max != null) return min === max ? one(min) : `${min} – ${max} ${unit}`;
    if (min != null) return `from ${one(min)}`;
    if (max != null) return `up to ${one(max)}`;
    return '';
  }

  private notify(text: string | undefined, ok: boolean): void {
    this.toast.set({ text: text || (ok ? 'Done' : 'Something went wrong'), ok });
    setTimeout(() => this.toast.set(null), 3500);
  }
}
