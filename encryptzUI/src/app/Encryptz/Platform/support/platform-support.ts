import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { SupportNewTicketComponent } from './new-ticket/support-new-ticket';
import { callbackWhenShort } from '../../Services/company-support-service';
import { PlatformConsoleApi, SupportQueue, apiMessage } from '../platform-api';
import { QueueTile, channelText, nameInitials, queueTiles, sinceText, supportStatusLabel } from './support-helpers';

/**
 * Support tickets (support.tickets, MainDB 54): the queue of the companies' Help requests. Active
 * (open and waiting on the customer) first, urgent before high before normal; filters by status,
 * by who has it, and a search by subject, company or ticket number.
 */
@Component({
  selector: 'app-platform-support',
  standalone: true,
  imports: [FormsModule, RouterLink, SupportNewTicketComponent],
  templateUrl: './platform-support.html',
  styleUrls: ['../notices/notices.scss', './support.scss'],
})
export class PlatformSupportComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private router = inject(Router);
  /** The New ticket dialog is open (MainDB 78). */
  creating = signal(false);
  readonly whenShort = callbackWhenShort;
  readonly channelText = channelText;

  queue = signal<SupportQueue | null>(null);
  status = signal('Active');
  assigned = signal('All');
  search = signal('');
  loading = signal(true);
  error = signal('');

  readonly label = supportStatusLabel;
  readonly since = sinceText;
  readonly initials = nameInitials;
  readonly assignees = [{ key: 'All', text: "Everyone's" }, { key: 'Me', text: 'Mine' }, { key: 'None', text: "Nobody's" }];
  readonly tiles = computed(() => queueTiles(this.queue()?.counts));
  readonly tabs = [
    { key: 'Active', text: 'Active' }, { key: 'Open', text: 'Open' }, { key: 'WaitingOnCustomer', text: 'Waiting on customer' },
    { key: 'Resolved', text: 'Resolved' }, { key: 'Closed', text: 'Closed' }, { key: 'All', text: 'All' },
  ];

  ngOnInit(): void { this.load(); }

  /** The dialog closed: open the new ticket, or stay on the list. */
  created(ticketId: number | null): void {
    this.creating.set(false);
    if (ticketId) this.router.navigate(['/platform/support', ticketId]);
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.supportQueue({ status: this.status(), assigned: this.assigned(), search: this.search() }).subscribe({
      next: res => {
        this.loading.set(false);
        if (res.success && res.data) this.queue.set(res.data);
        else this.error.set(res.message || 'The tickets could not be loaded.');
      },
      error: err => { this.loading.set(false); this.error.set(apiMessage(err, 'The tickets could not be loaded.')); },
    });
  }

  show(status: string): void { this.status.set(status); this.load(); }
  setAssigned(v: string): void { this.assigned.set(v); this.load(); }

  /** A figure picks its view: Active, Mine, Nobody's (both on the Active tab) or Waiting on customer. */
  pickTile(key: QueueTile['key']): void {
    if (key === 'Me' || key === 'None') { this.status.set('Active'); this.assigned.set(key); }
    else { this.status.set(key); this.assigned.set('All'); }
    this.load();
  }

  tileOn(key: QueueTile['key']): boolean {
    if (key === 'Me' || key === 'None') return this.status() === 'Active' && this.assigned() === key;
    return this.status() === key && this.assigned() === 'All';
  }

  count(key: string): number {
    const c = this.queue()?.counts;
    if (!c) return 0;
    return key === 'Open' ? c.open : key === 'WaitingOnCustomer' ? c.waitingOnCustomer : key === 'Active' ? c.open + c.waitingOnCustomer : 0;
  }
}
