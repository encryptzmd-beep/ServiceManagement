import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../Auth/api-error';
import {
  CALLBACK_HOURS, CALLBACK_TIMES, CallbackWhen, CompanySupportAccessApi, CompanySupportApi, SupportAccessView, SupportProduct,
  SupportTicketDetail, SupportTicketRow, callbackWhenShort, callbackWhenText, supportFilesProblem, supportModeText, supportStatusText, tidyPhone,
} from '../../Services/company-support-service';
import { AuthService } from '../../Auth/auth-service';
import { PickedPicturesComponent, PictureViewerComponent, ViewerPicture } from '../picture-viewer/picture-viewer';
import { HELP_TABS, HelpTab, agoText, firstHelpTab, firstName, helpCounts, helpRows, lastAuthor } from './help-list';
import { CompanyNoticeService } from '../../Services/company-notice-service';

/**
 * Help (/company/support): a member of the selected company asks the Encryptz team for help and
 * follows the answers. ?ticket=<id> opens one request (the link of the bell), ?new=1 the form,
 * ?callback=1 the call back form (MainDB 78). A product is required on both.
 * A member sees the requests they raised; the company's administrators see all of them.
 */
@Component({
  selector: 'app-company-support',
  standalone: true,
  imports: [FormsModule, DatePipe, RouterLink, NgTemplateOutlet, PickedPicturesComponent, PictureViewerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './company-support-component.html',
  styleUrl: './company-support-component.scss',
})
export class CompanySupportComponent implements OnInit {
  private api = inject(CompanySupportApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private cdr = inject(ChangeDetectorRef);
  private accessApi = inject(CompanySupportAccessApi);
  private notices = inject(CompanyNoticeService);
  private auth = inject(AuthService);

  // the list (redesigned 2026-12-13): tabs, search, the last message of each request
  readonly tabs = HELP_TABS;
  readonly lastAuthor = lastAuthor;
  readonly whenShort = callbackWhenShort;
  readonly name = computed(() => firstName(this.auth.userName()));
  tab = signal<HelpTab>('Active');
  search = signal('');

  readonly statusText = supportStatusText;
  readonly modeText = supportModeText;

  // support access (MainDB 55): every member sees it; the administrators give and end it
  access = signal<SupportAccessView | null>(null);
  accessOpen = signal(false);
  accessBusy = signal(false);
  accessMessage = signal('');
  accessMode: 'ReadOnly' | 'Full' = 'ReadOnly';
  accessHours = 2;
  readonly hourChoices = [1, 2, 4, 8, 24];

  view = signal<'list' | 'new' | 'ticket'>('list');
  /** Which form the new view shows (MainDB 78). */
  mode = signal<'request' | 'callback'>('request');
  readonly callbackTimes = CALLBACK_TIMES;
  readonly whenText = callbackWhenText;
  readonly hours = CALLBACK_HOURS;
  // the call back
  phone = '';
  when: CallbackWhen = 'Asap';
  note = '';
  private phoneRead = false;
  rows = signal<SupportTicketRow[]>([]);
  products = signal<SupportProduct[]>([]);
  ticket = signal<SupportTicketDetail | null>(null);
  loading = signal(true);
  error = signal('');
  busy = signal(false);
  message = signal('');
  /** fileId → object URL of the screenshot. */
  pictures = signal<Record<number, string>>({});

  // the new request
  moduleId: number | null = null;
  subject = '';
  body = '';
  files = signal<File[]>([]);

  // the reply
  reply = '';
  replyFiles = signal<File[]>([]);

  readonly canReply = computed(() => this.ticket()?.status !== 'Closed');
  readonly counts = computed(() => helpCounts(this.rows()));
  readonly shown = computed(() => helpRows(this.rows(), this.tab(), this.search()));
  ago(iso: string): string { return agoText(iso); }

  constructor() {
    this.destroyRef.onDestroy(() => this.dropPictures());
  }

  ngOnInit(): void {
    this.api.products().subscribe({ next: r => this.products.set(r.success ? r.data ?? [] : []) });
    this.readAccess();
    this.route.queryParamMap.subscribe(q => {
      if (q.get('access') === '1') this.accessOpen.set(true);
      const id = Number(q.get('ticket')) || 0;
      if (id > 0) this.open(id);
      else if (q.get('new') === '1' || q.get('callback') === '1') {
        this.view.set('new'); this.message.set(''); this.error.set('');
        this.mode.set(q.get('callback') === '1' ? 'callback' : 'request');
        if (this.mode() === 'callback') this.readPhone();
      }
      else this.list();
    });
  }

  go(params: Record<string, string | number | null>): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: params });
  }

  back(): void {
    if (window.history.length > 1) window.history.back();
    else this.router.navigateByUrl('/select-company');
  }

  list(): void {
    this.view.set('list');
    this.ticket.set(null);
    this.dropPictures();
    this.loading.set(true);
    this.api.mine().subscribe({
      next: r => { this.loading.set(false); this.error.set(r.success ? '' : r.message || 'The requests could not be read'); this.rows.set(r.data ?? []); this.tab.set(firstHelpTab(this.rows())); },
      error: e => { this.loading.set(false); this.error.set(apiErrorMessage(e, 'The requests could not be read')); },
    });
  }

  open(id: number): void {
    this.view.set('ticket');
    this.loading.set(true);
    this.error.set('');
    this.api.get(id).subscribe({
      next: r => {
        this.loading.set(false);
        if (!r.success || !r.data) { this.ticket.set(null); this.error.set(r.message || 'Request not found.'); return; }
        this.dropPictures();
        this.ticket.set(r.data);
        r.data.files.forEach(f => this.api.file(f.fileId).subscribe({
          next: blob => this.pictures.update(p => ({ ...p, [f.fileId]: URL.createObjectURL(blob) })),
        }));
      },
      error: e => { this.loading.set(false); this.error.set(apiErrorMessage(e, 'The request could not be read')); },
    });
  }

  /** The pictures of a message, open large at the one pressed. */
  viewing = signal<{ items: ViewerPicture[]; start: number } | null>(null);
  viewPictures(messageId: number, fileId: number): void {
    const shown = this.filesOf(messageId).filter(f => this.pictures()[f.fileId]);
    this.viewing.set({ items: shown.map(f => ({ url: this.pictures()[f.fileId], name: f.fileName })), start: Math.max(0, shown.findIndex(f => f.fileId === fileId)) });
  }

  filesOf(messageId: number) { return (this.ticket()?.files ?? []).filter(f => f.messageId === messageId); }

  pick(event: Event, target: 'new' | 'reply'): void {
    const input = event.target as HTMLInputElement;
    const list = target === 'new' ? this.files : this.replyFiles;
    const all = [...list(), ...Array.from(input.files ?? [])].slice(0, 3);
    input.value = '';
    const problem = supportFilesProblem(all);
    this.error.set(problem);
    if (!problem) list.set(all);
  }

  unpick(index: number, target: 'new' | 'reply'): void {
    (target === 'new' ? this.files : this.replyFiles).update(l => l.filter((_, i) => i !== index));
  }

  /** The person's mobile, once, to start the call back form with. */
  private readPhone(): void {
    if (this.phoneRead) return;
    this.phoneRead = true;
    this.api.callbackPhone().subscribe({ next: r => { if (r.success && r.data && !this.phone) { this.phone = r.data; this.cdr.markForCheck(); } } });
  }

  /** Ask the team to call back (MainDB 78). */
  requestCall(): void {
    if (this.busy()) return;
    if (!this.moduleId) { this.error.set('Pick the product.'); return; }
    const phone = tidyPhone(this.phone);
    if (!phone) { this.error.set('Enter the phone number to call, for example +91 98470 12345.'); return; }
    if (this.subject.trim().length < 3) { this.error.set('Write what the call is about.'); return; }
    this.busy.set(true);
    this.error.set('');
    this.api.callback({ moduleId: this.moduleId, subject: this.subject.trim(), phone, when: this.when, note: this.note.trim() }).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.error.set(r.message || 'The call back could not be asked for'); return; }
        this.subject = ''; this.note = ''; this.moduleId = null; this.when = 'Asap';
        this.message.set(r.message || 'We will call you.');
        this.go({ ticket: r.data ?? null });
      },
      error: e => { this.busy.set(false); this.error.set(apiErrorMessage(e, 'The call back could not be asked for')); },
    });
  }

  send(): void {
    if (this.busy()) return;
    if (!this.moduleId) { this.error.set('Pick the product.'); return; }
    if (this.subject.trim().length < 3 || this.body.trim().length < 3) { this.error.set('Write a short subject and what happened.'); return; }
    this.busy.set(true);
    this.error.set('');
    this.api.create(this.moduleId, this.subject.trim(), this.body.trim(), this.files()).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.error.set(r.message || 'The request could not be sent'); return; }
        this.subject = ''; this.body = ''; this.moduleId = null; this.files.set([]);
        this.message.set(r.message || 'Sent.');
        this.go({ ticket: r.data ?? null });
      },
      error: e => { this.busy.set(false); this.error.set(apiErrorMessage(e, 'The request could not be sent')); },
    });
  }

  sendReply(): void {
    const t = this.ticket();
    if (!t || this.busy() || !this.reply.trim()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.reply(t.ticketId, this.reply.trim(), this.replyFiles()).subscribe({
      next: r => {
        this.busy.set(false);
        if (!r.success) { this.error.set(r.message || 'The reply could not be sent'); return; }
        this.reply = ''; this.replyFiles.set([]);
        this.open(t.ticketId);
      },
      error: e => { this.busy.set(false); this.error.set(apiErrorMessage(e, 'The reply could not be sent')); },
    });
  }

  solved(): void {
    const t = this.ticket();
    if (!t || this.busy()) return;
    this.busy.set(true);
    this.api.close(t.ticketId).subscribe({
      next: r => { this.busy.set(false); if (r.success) this.open(t.ticketId); else this.error.set(r.message || 'Could not close it'); },
      error: e => { this.busy.set(false); this.error.set(apiErrorMessage(e, 'Could not close it')); },
    });
  }

  readAccess(): void {
    this.accessApi.get().subscribe({ next: r => this.access.set(r.success ? r.data ?? null : null), error: () => this.access.set(null) });
  }

  /** Gives Encryptz support access; from a ticket, the ticket says so. */
  giveAccess(ticketId: number | null = null): void {
    if (this.accessBusy()) return;
    this.accessBusy.set(true);
    this.accessMessage.set('');
    this.error.set('');
    this.accessApi.grant({ mode: this.accessMode, hours: this.accessHours, ticketId }).subscribe({
      next: r => {
        this.accessBusy.set(false);
        if (!r.success) { this.error.set(r.message || 'Access could not be given'); return; }
        this.accessMessage.set(r.message || 'Access given.');
        this.readAccess();
        this.notices.readSupportAccess();
        if (ticketId) this.open(ticketId);
      },
      error: e => { this.accessBusy.set(false); this.error.set(apiErrorMessage(e, 'Access could not be given')); },
    });
  }

  endAccess(): void {
    if (this.accessBusy()) return;
    this.accessBusy.set(true);
    this.accessApi.end().subscribe({
      next: r => {
        this.accessBusy.set(false);
        if (!r.success) { this.error.set(r.message || 'Could not end it'); return; }
        this.accessMessage.set(r.message || 'Access ended.');
        this.readAccess();
        this.notices.readSupportAccess();
      },
      error: e => { this.accessBusy.set(false); this.error.set(apiErrorMessage(e, 'Could not end it')); },
    });
  }

  private dropPictures(): void {
    Object.values(this.pictures()).forEach(u => URL.revokeObjectURL(u));
    this.pictures.set({});
  }
}
