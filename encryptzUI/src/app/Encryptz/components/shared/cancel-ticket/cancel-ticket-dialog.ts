import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../../Services/API/api-service';
import { CancelTicketResult } from '../../../Models/ApiModels';
import { EscapeClose } from '../escape-close';

/** The work already on a ticket, in words: "1 site visit, 2 photos". Empty when there is none. */
export function workDoneText(r: Pick<CancelTicketResult, 'visits' | 'photos' | 'parts' | 'payments'> | null | undefined): string {
  if (!r) return '';
  const n = (count: number, one: string, many: string) => count > 0 ? `${count} ${count === 1 ? one : many}` : '';
  return [
    n(r.visits, 'site visit', 'site visits'),
    n(r.photos, 'photo', 'photos'),
    n(r.parts, 'part request', 'part requests'),
    n(r.payments, 'payment', 'payments'),
  ].filter(Boolean).join(', ');
}

/**
 * Cancel a ticket: asks the server what cancelling would do, then asks for a reason (and a yes
 * when work has started). A ticket made by a despatch is refused: its despatch is cancelled instead.
 *
 *   <app-cancel-ticket-dialog [complaintId]="id" (cancelled)="reload($event)" (dismissed)="close()" />
 */
@Component({
  selector: 'app-cancel-ticket-dialog',
  standalone: true,
  imports: [FormsModule, EscapeClose],
  templateUrl: './cancel-ticket-dialog.html',
  styleUrls: ['./cancel-ticket-dialog.scss'],
})
export class CancelTicketDialog implements OnInit {
  private api = inject(ApiService);

  readonly complaintId = input.required<number>();
  /** the ticket number, shown while the check loads */
  readonly complaintNumber = input<string>('');
  /** the ticket number once it is cancelled */
  readonly cancelled = output<string>();
  readonly dismissed = output<void>();

  readonly check = signal<CancelTicketResult | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly tried = signal(false);
  reason = '';
  confirmed = false;

  readonly number = computed(() => this.check()?.complaintNumber || this.complaintNumber());
  readonly refused = computed(() => { const c = this.check(); return !!c && !c.success; });
  readonly workDone = computed(() => workDoneText(this.check()));

  ngOnInit(): void {
    this.api.cancelTicketCheck(this.complaintId()).subscribe({
      next: r => { this.check.set(r); this.loading.set(false); },
      error: err => {
        this.loading.set(false);
        this.error.set(err?.error?.message || (err?.status === 403 ? 'You cannot cancel tickets.' : 'The ticket could not be checked. Please try again.'));
      },
    });
  }

  canSubmit(): boolean {
    const c = this.check();
    return !!c && c.success && !this.saving() && this.reason.trim().length > 0 && (!c.workStarted || this.confirmed);
  }

  dismiss(): void { if (!this.saving()) this.dismissed.emit(); }

  submit(): void {
    this.tried.set(true);
    const c = this.check();
    if (!c || !c.success || this.saving()) return;
    if (!this.reason.trim()) { this.error.set('Please give a reason for cancelling.'); return; }
    if (c.workStarted && !this.confirmed) { this.error.set('Tick the box to confirm that work has started.'); return; }
    this.saving.set(true);
    this.error.set('');
    this.api.cancelTicket(this.complaintId(), this.reason, c.workStarted && this.confirmed).subscribe({
      next: r => {
        this.saving.set(false);
        if (!r?.success) { this.error.set(r?.message || 'The ticket could not be cancelled.'); return; }
        this.cancelled.emit(r.complaintNumber || this.number());
      },
      error: err => {
        this.saving.set(false);
        this.error.set(err?.error?.message || 'The ticket could not be cancelled. Please try again.');
      },
    });
  }
}
