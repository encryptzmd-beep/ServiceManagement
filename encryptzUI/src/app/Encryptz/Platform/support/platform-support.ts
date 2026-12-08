import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PlatformConsoleApi, SupportQueue, apiMessage } from '../platform-api';
import { sinceText, supportStatusLabel } from './support-helpers';

/**
 * Support tickets (support.tickets, MainDB 54): the queue of the companies' Help requests. Active
 * (open and waiting on the customer) first, urgent before high before normal; filters by status,
 * by who has it, and a search by subject, company or ticket number.
 */
@Component({
  selector: 'app-platform-support',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './platform-support.html',
  styleUrls: ['../notices/notices.scss', './support.scss'],
})
export class PlatformSupportComponent implements OnInit {
  private api = inject(PlatformConsoleApi);

  queue = signal<SupportQueue | null>(null);
  status = signal('Active');
  assigned = signal('All');
  search = signal('');
  loading = signal(true);
  error = signal('');

  readonly label = supportStatusLabel;
  readonly since = sinceText;
  readonly tabs = [
    { key: 'Active', text: 'Active' }, { key: 'Open', text: 'Open' }, { key: 'WaitingOnCustomer', text: 'Waiting on customer' },
    { key: 'Resolved', text: 'Resolved' }, { key: 'Closed', text: 'Closed' }, { key: 'All', text: 'All' },
  ];

  ngOnInit(): void { this.load(); }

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

  count(key: string): number {
    const c = this.queue()?.counts;
    if (!c) return 0;
    return key === 'Open' ? c.open : key === 'WaitingOnCustomer' ? c.waitingOnCustomer : key === 'Active' ? c.open + c.waitingOnCustomer : 0;
  }
}
