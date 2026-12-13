import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { CALLBACK_HOURS, callbackWhenText } from '../../Services/company-support-service';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PlatformConsoleApi, SupportAssignee, SupportHistoryItem, SupportTicketDetail, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { TenantSupportAccessComponent } from '../tenants/tenant-support-access';
import { PickedPicturesComponent, PictureViewerComponent, ViewerPicture } from '../../components/picture-viewer/picture-viewer';
import { HistoryLine, SUPPORT_PRIORITIES, channelText, SUPPORT_STATUSES, historyLine, matchAssignees, nameInitials, supportFilesProblem, supportStatusLabel } from './support-helpers';

/** A conversation entry: a message, or a hand-over shown as a small line between messages. */
type ConvItem =
  | { kind: 'msg'; at: string; key: string; m: SupportTicketDetail['messages'][number] }
  | { kind: 'event'; at: string; key: string; line: HistoryLine };

/**
 * One support ticket (support.tickets): the conversation with the internal notes marked, a reply to
 * the customer (which sets Waiting on customer or Resolved) or a note for the team; status and
 * priority saved at once; hand-over to another person with a note; and the ticket's history
 * (MainDB 76).
 */
@Component({
  selector: 'app-platform-support-ticket',
  standalone: true,
  imports: [FormsModule, RouterLink, DatePipe, TenantSupportAccessComponent, PickedPicturesComponent, PictureViewerComponent],
  templateUrl: './platform-support-ticket.html',
  styleUrls: ['../notices/notices.scss', './support.scss'],
})
export class PlatformSupportTicketComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private route = inject(ActivatedRoute);
  readonly session = inject(PlatformSessionService);

  // ── MainDB 78: call backs ──
  readonly channelText = channelText;
  readonly whenText = callbackWhenText;
  readonly hours = CALLBACK_HOURS;
  /** "in the afternoon" → "In the afternoon". */
  capFirst(text: string): string { return text ? text[0].toUpperCase() + text.slice(1) : text; }
  /** The Log the call panel is open; what was agreed; the status after the call. */
  logOpen = signal(false);
  callNote = '';
  callAfter: 'Resolved' | 'WaitingOnCustomer' = 'Resolved';
  /** The number for a tel: link: digits and a leading +. */
  telOf(phone: string | null | undefined): string { return (phone ?? '').replace(/[^0-9+]/g, ''); }

  ticket = signal<SupportTicketDetail | null>(null);
  history = signal<SupportHistoryItem[]>([]);
  assignees = signal<SupportAssignee[]>([]);
  loading = signal(true);
  error = signal('');
  ok = signal('');
  busy = signal(false);
  view = signal<'conv' | 'history'>('conv');
  /** fileId → object URL of the screenshot. */
  pictures = signal<Record<number, string>>({});

  readonly statuses = SUPPORT_STATUSES;
  readonly priorities = SUPPORT_PRIORITIES;
  readonly label = supportStatusLabel;
  readonly initials = nameInitials;
  readonly line = historyLine;

  // the reply
  body = '';
  kind: 'reply' | 'note' = 'reply';
  after: 'WaitingOnCustomer' | 'Resolved' = 'WaitingOnCustomer';
  files = signal<File[]>([]);

  // the hand-over panel
  assignOpen = signal(false);
  assignPick: number | null = null;
  assignNote = '';
  assignSearch = signal('');
  /** The people that match the search (Nobody is always offered). */
  assignMatches = computed(() => matchAssignees(this.assignees(), this.assignSearch()));

  private id = 0;

  /** Messages, with each hand-over as a small line between them, oldest first. */
  conversation = computed<ConvItem[]>(() => {
    const t = this.ticket();
    if (!t) return [];
    const items: ConvItem[] = t.messages.map(m => ({ kind: 'msg' as const, at: m.createdAt, key: 'm' + m.messageId, m }));
    this.history().forEach((h, i) => {
      if (h.kind === 'Assigned') items.push({ kind: 'event', at: h.at, key: 'e' + i, line: historyLine(h) });
    });
    return items.sort((a, b) => a.at.localeCompare(b.at) || (a.kind === 'event' ? -1 : 1));
  });

  /** The person who has the ticket, with their open tickets and since when. */
  holder = computed(() => {
    const t = this.ticket();
    if (!t?.assignedTo) return null;
    const p = this.assignees().find(a => a.platformUserId === t.assignedTo);
    const since = this.history().find(h => h.kind === 'Assigned' && h.toValue === String(t.assignedTo))?.at ?? null;
    return { name: t.assignedToName ?? p?.fullName ?? '', open: p?.openTickets ?? null, since };
  });

  isMine = computed(() => !!this.ticket()?.assignedTo && this.ticket()!.assignedTo === this.session.me()?.platformUserId);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.dropPictures());
  }

  ngOnInit(): void {
    this.id = Number(this.route.snapshot.paramMap.get('id')) || 0;
    this.loadAssignees();
    this.load();
  }

  private loadAssignees(): void {
    this.api.supportAssignees().subscribe({ next: r => this.assignees.set(r.success ? r.data ?? [] : []) });
  }

  load(): void {
    this.loading.set(true);
    this.api.supportTicket(this.id).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success || !res.data) { this.error.set(res.message || 'Ticket not found.'); return; }
        const t = res.data;
        this.ticket.set(t);
        if (t.status === 'Closed') this.kind = 'note';
        this.dropPictures();
        t.files.forEach(f => this.api.supportFile(f.fileId).subscribe({
          next: blob => this.pictures.update(p => ({ ...p, [f.fileId]: URL.createObjectURL(blob) })),
        }));
      },
      error: err => { this.loading.set(false); this.error.set(apiMessage(err, 'The ticket could not be loaded.')); },
    });
    this.api.supportHistory(this.id).subscribe({ next: r => this.history.set(r.success ? r.data ?? [] : []) });
  }

  /** The pictures of a message, open large at the one pressed. */
  viewing = signal<{ items: ViewerPicture[]; start: number } | null>(null);
  viewPictures(messageId: number, fileId: number): void {
    const shown = this.filesOf(messageId).filter(f => this.pictures()[f.fileId]);
    this.viewing.set({ items: shown.map(f => ({ url: this.pictures()[f.fileId], name: f.fileName })), start: Math.max(0, shown.findIndex(f => f.fileId === fileId)) });
  }

  filesOf(messageId: number) { return (this.ticket()?.files ?? []).filter(f => f.messageId === messageId); }

  pick(event: Event): void {
    const input = event.target as HTMLInputElement;
    const all = [...this.files(), ...Array.from(input.files ?? [])].slice(0, 3);
    input.value = '';
    const problem = supportFilesProblem(all);
    this.error.set(problem);
    if (!problem) this.files.set(all);
  }

  unpick(i: number): void { this.files.update(l => l.filter((_, j) => j !== i)); }

  send(): void {
    if (this.busy() || !this.body.trim()) return;
    this.busy.set(true);
    this.error.set(''); this.ok.set('');
    this.api.supportReply(this.id, this.body.trim(), this.kind === 'note', this.after, this.files()).subscribe({
      next: res => {
        this.busy.set(false);
        if (!res.success) { this.error.set(res.message || 'Not sent.'); return; }
        this.ok.set(res.message || 'Sent.');
        this.body = ''; this.files.set([]); this.after = 'WaitingOnCustomer';
        this.load();
      },
      error: err => { this.busy.set(false); this.error.set(apiMessage(err, 'Not sent.')); },
    });
  }

  /** The call back is made: what was agreed goes to the client, and the call is logged. */
  logCall(): void {
    if (this.busy() || !this.callNote.trim()) return;
    this.busy.set(true);
    this.error.set(''); this.ok.set('');
    this.api.supportLogCall(this.id, { body: this.callNote.trim(), status: this.callAfter }).subscribe({
      next: res => {
        this.busy.set(false);
        if (!res.success) { this.error.set(res.message || 'Not saved.'); return; }
        this.ok.set(res.message || 'Call logged.');
        this.callNote = ''; this.logOpen.set(false);
        this.load();
      },
      error: err => { this.busy.set(false); this.error.set(apiMessage(err, 'Not saved.')); },
    });
  }

  /** Status and priority are saved at once (and written in the history). */
  setStatus(status: string): void { this.update(status, this.ticket()?.priority ?? 'Normal'); }
  setPriority(priority: string): void { this.update(this.ticket()?.status ?? 'Open', priority); }

  private update(status: string, priority: string): void {
    const t = this.ticket();
    if (!t || this.busy() || (status === t.status && priority === (t.priority ?? 'Normal'))) return;
    this.busy.set(true);
    this.error.set(''); this.ok.set('');
    this.api.supportUpdate(this.id, { status, priority, assignedTo: t.assignedTo }).subscribe({
      next: res => {
        this.busy.set(false);
        if (!res.success) { this.error.set(res.message || 'Not saved.'); return; }
        this.ok.set(res.message || 'Saved.');
        this.load();
      },
      error: err => { this.busy.set(false); this.error.set(apiMessage(err, 'Not saved.')); },
    });
  }

  openAssign(): void {
    this.assignPick = this.ticket()?.assignedTo ?? null;
    this.assignNote = '';
    this.assignSearch.set('');
    this.loadAssignees();
    this.assignOpen.set(true);
  }

  takeIt(): void {
    const me = this.session.me()?.platformUserId;
    if (me) this.assign(me, null);
  }

  confirmAssign(): void { this.assign(this.assignPick, this.assignNote.trim() || null); }

  private assign(to: number | null, note: string | null): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(''); this.ok.set('');
    this.api.supportAssign(this.id, { assignedTo: to, note }).subscribe({
      next: res => {
        this.busy.set(false);
        if (!res.success) { this.error.set(res.message || 'Not assigned.'); return; }
        this.ok.set(res.message || 'Assigned.');
        this.assignOpen.set(false);
        this.loadAssignees();
        this.load();
      },
      error: err => { this.busy.set(false); this.error.set(apiMessage(err, 'Not assigned.')); },
    });
  }

  private dropPictures(): void {
    Object.values(this.pictures()).forEach(u => URL.revokeObjectURL(u));
    this.pictures.set({});
  }
}
