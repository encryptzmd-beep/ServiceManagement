import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../../Services/API/api-service';
import { EscapeClose } from '../escape-close';
import { DespatchCancelResult } from '../../../Models/SalesModels';
import { ApiResponse } from '../../../Models/ApiModels';

/** One thing a cancelled despatch takes back: the words, with the important one in bold. */
export interface CancelEffect { text: string; strong?: string; rest?: string; }

/**
 * Cancels a despatch saved by mistake (sales, spare part or repaired part), with a reason.
 * It asks the API first whether it can be cancelled and shows every reason when it cannot;
 * the API checks again when it is saved.
 */
@Component({
  selector: 'app-cancel-despatch',
  standalone: true,
  imports: [CommonModule, FormsModule, EscapeClose],
  templateUrl: './cancel-despatch.html',
  styleUrl: './cancel-despatch.scss',
})
export class CancelDespatchComponent implements OnInit {
  private api = inject(ApiService);

  kind = input.required<'sales' | 'service'>();
  despatchId = input.required<number>();
  despatchNo = input.required<string>();
  /** What it is: the bill and customer, or the part and job. */
  about = input('');
  effects = input<CancelEffect[]>([]);
  /** The message to show when it is cancelled. */
  cancelled = output<string>();
  closed = output<void>();

  checking = signal(true);
  saving = signal(false);
  /** Why it cannot be cancelled; empty = the question is asked. */
  refused = signal<string[]>([]);
  error = signal('');
  reason = '';

  ngOnInit(): void {
    const id = this.despatchId();
    (this.kind() === 'sales' ? this.api.checkCancelDespatch(id) : this.api.checkCancelServiceDespatch(id)).subscribe({
      next: r => { this.checking.set(false); if (!r?.success) this.refuse(r); },
      error: e => { this.checking.set(false); this.refuse(e?.error); },
    });
  }

  private refuse(r?: ApiResponse<DespatchCancelResult> | null): void {
    const reasons = r?.data?.reasons ?? [];
    this.refused.set(reasons.length ? reasons : [r?.message || 'The despatch could not be checked. Please try again.']);
  }

  save(): void {
    if (this.saving()) return;
    const reason = this.reason.trim();
    if (!reason) { this.error.set('Please enter the reason.'); return; }
    this.error.set('');
    this.saving.set(true);
    const id = this.despatchId();
    (this.kind() === 'sales' ? this.api.cancelDespatch(id, reason) : this.api.cancelServiceDespatch(id, reason)).subscribe({
      next: r => {
        this.saving.set(false);
        if (r?.success) this.cancelled.emit(r.message || `Despatch ${this.despatchNo()} cancelled.`);
        else this.failed(r);
      },
      error: e => { this.saving.set(false); this.failed(e?.error); },
    });
  }

  /** The work started while the window was open: the reasons take the place of the question. */
  private failed(r?: ApiResponse<DespatchCancelResult> | null): void {
    if (r?.data?.reasons?.length) this.refuse(r);
    else this.error.set(r?.message || 'The despatch could not be cancelled. Please try again.');
  }

  close(): void { if (!this.saving()) this.closed.emit(); }
}
