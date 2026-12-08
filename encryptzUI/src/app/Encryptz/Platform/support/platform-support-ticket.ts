import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { PlatformConsoleApi, SupportAssignee, SupportTicketDetail, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { TenantSupportAccessComponent } from '../tenants/tenant-support-access';
import { SUPPORT_PRIORITIES, SUPPORT_STATUSES, supportFilesProblem, supportStatusLabel } from './support-helpers';

/**
 * One support ticket (support.tickets): the conversation with the internal notes marked, a reply to
 * the customer (which sets Waiting on customer or Resolved) or a note for the team, and the status,
 * priority and the person it is assigned to.
 */
@Component({
  selector: 'app-platform-support-ticket',
  standalone: true,
  imports: [FormsModule, RouterLink, DatePipe, TenantSupportAccessComponent],
  templateUrl: './platform-support-ticket.html',
  styleUrls: ['../notices/notices.scss', './support.scss'],
})
export class PlatformSupportTicketComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private route = inject(ActivatedRoute);
  readonly session = inject(PlatformSessionService);

  ticket = signal<SupportTicketDetail | null>(null);
  assignees = signal<SupportAssignee[]>([]);
  loading = signal(true);
  error = signal('');
  ok = signal('');
  busy = signal(false);
  /** fileId → object URL of the screenshot. */
  pictures = signal<Record<number, string>>({});

  readonly statuses = SUPPORT_STATUSES;
  readonly priorities = SUPPORT_PRIORITIES;
  readonly label = supportStatusLabel;

  // the reply
  body = '';
  kind: 'reply' | 'note' = 'reply';
  after: 'WaitingOnCustomer' | 'Resolved' = 'WaitingOnCustomer';
  files = signal<File[]>([]);

  // status, priority, assignee
  status = '';
  priority = '';
  assignedTo: number | null = null;

  private id = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.dropPictures());
  }

  ngOnInit(): void {
    this.id = Number(this.route.snapshot.paramMap.get('id')) || 0;
    this.api.supportAssignees().subscribe({ next: r => this.assignees.set(r.success ? r.data ?? [] : []) });
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.api.supportTicket(this.id).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success || !res.data) { this.error.set(res.message || 'Ticket not found.'); return; }
        const t = res.data;
        this.ticket.set(t);
        this.status = t.status; this.priority = t.priority ?? 'Normal'; this.assignedTo = t.assignedTo;
        this.dropPictures();
        t.files.forEach(f => this.api.supportFile(f.fileId).subscribe({
          next: blob => this.pictures.update(p => ({ ...p, [f.fileId]: URL.createObjectURL(blob) })),
        }));
      },
      error: err => { this.loading.set(false); this.error.set(apiMessage(err, 'The ticket could not be loaded.')); },
    });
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
        this.body = ''; this.files.set([]);
        this.load();
      },
      error: err => { this.busy.set(false); this.error.set(apiMessage(err, 'Not sent.')); },
    });
  }

  save(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(''); this.ok.set('');
    this.api.supportUpdate(this.id, { status: this.status, priority: this.priority, assignedTo: this.assignedTo }).subscribe({
      next: res => {
        this.busy.set(false);
        if (!res.success) { this.error.set(res.message || 'Not saved.'); return; }
        this.ok.set(res.message || 'Saved.');
        this.load();
      },
      error: err => { this.busy.set(false); this.error.set(apiMessage(err, 'Not saved.')); },
    });
  }

  takeIt(): void {
    const me = this.session.me()?.platformUserId;
    if (me) { this.assignedTo = me; this.save(); }
  }

  private dropPictures(): void {
    Object.values(this.pictures()).forEach(u => URL.revokeObjectURL(u));
    this.pictures.set({});
  }
}
