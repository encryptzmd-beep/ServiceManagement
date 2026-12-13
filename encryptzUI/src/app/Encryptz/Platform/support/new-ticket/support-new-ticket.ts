import { Component, DestroyRef, EventEmitter, OnInit, Output, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subject, debounceTime, distinctUntilChanged, switchMap } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  PlatformConsoleApi, SupportAssignee, SupportClient, SupportClientPerson, SupportClientProduct, SupportCreateForClient, apiMessage,
} from '../../platform-api';
import { PlatformSessionService } from '../../platform-session';
import { supportFilesProblem } from '../../../Services/company-support-service';
import { nameInitials } from '../support-helpers';
import { PickedPicturesComponent } from '../../../components/picture-viewer/picture-viewer';

export type SupportChannel = SupportCreateForClient['channel'];

/** What is still missing before the ticket can be created, in the order of the form; '' when nothing. */
export function newTicketMissing(t: {
  client: SupportClient | null; userId: number | null; moduleId: number | null; subject: string; body: string;
}): string {
  if (!t.client) return 'Pick the client.';
  if (!t.userId) return 'Pick the person the ticket is for.';
  if (!t.moduleId) return 'Pick the product the problem is in.';
  if (t.subject.trim().length < 3) return 'Write a short subject.';
  if (t.body.trim().length < 3) return 'Write what the client said.';
  return '';
}

/**
 * New ticket for a client (MainDB 78; support.tickets): the team writes a ticket down for a client
 * who phoned, e-mailed or messaged them. The ticket belongs to the person picked (they see it under
 * Help); a product is required.
 */
@Component({
  selector: 'app-support-new-ticket',
  standalone: true,
  imports: [FormsModule, PickedPicturesComponent],
  templateUrl: './support-new-ticket.html',
  styleUrls: ['./support-new-ticket.scss'],
})
export class SupportNewTicketComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private session = inject(PlatformSessionService);
  private destroyRef = inject(DestroyRef);

  /** The new ticket's id, or null when the dialog is closed without one. */
  @Output() closed = new EventEmitter<number | null>();

  readonly channels: { key: SupportChannel; text: string }[] = [
    { key: 'Phone', text: 'Phone' }, { key: 'Email', text: 'E-mail' }, { key: 'WhatsApp', text: 'WhatsApp' }, { key: 'Other', text: 'Other' },
  ];
  readonly priorities: SupportCreateForClient['priority'][] = ['Normal', 'High', 'Urgent'];
  readonly initials = nameInitials;
  /** The signed-in platform user, to label "Me" in Has it. */
  readonly assignedToMe = computed(() => this.session.me()?.platformUserId ?? 0);

  term = signal('');
  clients = signal<SupportClient[]>([]);
  searching = signal(false);
  client = signal<SupportClient | null>(null);
  people = signal<SupportClientPerson[]>([]);
  products = signal<SupportClientProduct[]>([]);
  loadingClient = signal(false);
  assignees = signal<SupportAssignee[]>([]);

  userId = signal<number | null>(null);
  moduleId = signal<number | null>(null);
  channel = signal<SupportChannel>('Phone');
  priority = signal<SupportCreateForClient['priority']>('Normal');
  assignedTo = signal<number | null>(null);
  subject = signal('');
  body = signal('');
  files = signal<File[]>([]);
  saving = signal(false);
  error = signal('');

  private terms = new Subject<string>();

  readonly missing = computed(() => newTicketMissing({
    client: this.client(), userId: this.userId(), moduleId: this.moduleId(), subject: this.subject(), body: this.body(),
  }));

  ngOnInit(): void {
    this.assignedTo.set(this.session.me()?.platformUserId ?? null);
    this.api.supportAssignees().subscribe({ next: r => this.assignees.set(r.success ? r.data ?? [] : []) });
    this.terms.pipe(
      debounceTime(250), distinctUntilChanged(),
      switchMap(t => { this.searching.set(true); return this.api.supportClients(t); }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: r => { this.searching.set(false); this.clients.set(r.success ? r.data ?? [] : []); },
      error: () => { this.searching.set(false); this.clients.set([]); },
    });
    this.terms.next('');
  }

  onTerm(value: string): void { this.term.set(value); this.terms.next(value.trim()); }

  pickClient(c: SupportClient): void {
    this.client.set(c);
    this.userId.set(null);
    this.moduleId.set(null);
    this.people.set([]);
    this.products.set([]);
    this.error.set('');
    this.loadingClient.set(true);
    let left = 2;
    const done = () => { if (--left === 0) this.loadingClient.set(false); };
    this.api.supportClientPeople(c.companyId).subscribe({
      next: r => {
        const list = r.success ? r.data ?? [] : [];
        this.people.set(list);
        if (list.length) this.userId.set(list[0].userId);   // administrators come first
        done();
      },
      error: () => done(),
    });
    this.api.supportClientProducts(c.companyId).subscribe({
      next: r => {
        const list = r.success ? r.data ?? [] : [];
        this.products.set(list);
        if (list.length === 1) this.moduleId.set(list[0].moduleId);
        done();
      },
      error: () => done(),
    });
  }

  changeClient(): void {
    this.client.set(null);
    this.people.set([]);
    this.products.set([]);
    this.userId.set(null);
    this.moduleId.set(null);
  }

  pickFiles(event: Event): void {
    const input = event.target as HTMLInputElement;
    const next = [...this.files(), ...Array.from(input.files ?? [])];
    input.value = '';
    const problem = supportFilesProblem(next);
    if (problem) { this.error.set(problem); return; }
    this.error.set('');
    this.files.set(next);
  }

  unpick(i: number): void { this.files.update(list => list.filter((_, n) => n !== i)); }

  create(): void {
    if (this.saving()) return;
    const missing = this.missing();
    if (missing) { this.error.set(missing); return; }
    this.saving.set(true);
    this.error.set('');
    this.api.supportCreateForClient({
      companyId: this.client()!.companyId, userId: this.userId()!, moduleId: this.moduleId()!,
      subject: this.subject().trim(), body: this.body().trim(), channel: this.channel(), priority: this.priority(),
      assignedTo: this.assignedTo(),
    }, this.files()).subscribe({
      next: r => {
        this.saving.set(false);
        if (r.success && r.data) this.closed.emit(r.data);
        else this.error.set(r.message || 'The ticket was not created.');
      },
      error: e => { this.saving.set(false); this.error.set(apiMessage(e, 'The ticket was not created.')); },
    });
  }

  cancel(): void { this.closed.emit(null); }
}
