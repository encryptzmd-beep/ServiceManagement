import { AppToastComponent } from '../app-toast-component/app-toast-component';
import { statusText } from '../shared/sales-input-rules';
import { Component, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { ApiService } from '../../Services/API/api-service';
import { AssignedTech, Complaint, TimelineItem } from '../../Models/ApiModels';
import { FormsModule } from '@angular/forms';


const PAGE_SIZE = 10;

interface OpenTimeline {
  state: 'loading' | 'ready' | 'error';
  lines: TimelineItem[];
  technicians: AssignedTech[];
  serialNumber?: string;
}

@Component({
  selector: 'app-complaint-tracking',
  standalone: true,
  imports: [AppToastComponent, CommonModule, RouterModule,FormsModule],
  templateUrl: './complaint-tracking-component.html',
  styleUrls: ['./complaint-tracking-component.scss'],
})
export class ComplaintTrackingComponent implements OnInit {
  readonly statusText = statusText;
  private api = inject(ApiService);

  complaints = signal<Complaint[]>([]);
  /** The counts of all complaints, not only of the ones on the screen; a cancelled one is in the total only. */
  total = signal(0);
  openCount = signal(0);
  closedCount = signal(0);
  listState = signal<'loading' | 'ready' | 'error'>('loading');
  moreState = signal<'ready' | 'loading' | 'error'>('ready');
  /** A page asked for before the last reload is not used any more. */
  private listRead = 0;
  confirming = signal(false);
  /** The opened timelines, by complaint. */
  timelines = signal<Record<number, OpenTimeline | undefined>>({});

  // Confirmation dialog signals
  confirmVisible = signal(false);
  confirmMessage = signal('');
  confirmAction: (() => void) | null = null;

  // Edit Modal signals
  showEditModal = signal(false);
  editingComplaint = signal<Complaint | null>(null);
  editForm = { subject: '', description: '', priority: '' };
  saving = signal(false);

  // Toast signals
  toastVisible = signal(false);
  toastMessage = signal('');
  toastType = signal<'success' | 'error'>('success');
  private toastTimeoutId: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    this.loadComplaints();
  }

  /** Reads the list again from the top, with as many complaints as were shown (the API gives 100 at most). */
  loadComplaints(): void {
    const read = ++this.listRead;
    const size = Math.min(100, Math.max(1, Math.ceil(this.complaints().length / PAGE_SIZE)) * PAGE_SIZE);
    this.listState.set('loading');
    this.moreState.set('ready');
    this.api.getMyComplaints(undefined, 1, size).subscribe({
      next: (res) => {
        if (read !== this.listRead) return;
        if (!res.success || !res.data) { this.listState.set('error'); return; }
        this.timelines.set({});
        this.complaints.set(res.data.items);
        this.setCounts(res.data);
        this.listState.set('ready');
      },
      error: () => { if (read === this.listRead) this.listState.set('error'); },
    });
  }

  /** Adds the next page below; opened timelines stay open. */
  showMore(): void {
    if (this.moreState() === 'loading') return;
    const read = this.listRead;
    this.moreState.set('loading');
    this.api.getMyComplaints(undefined, Math.floor(this.complaints().length / PAGE_SIZE) + 1, PAGE_SIZE).subscribe({
      next: (res) => {
        if (read !== this.listRead) return;
        if (!res.success || !res.data) { this.moreState.set('error'); return; }
        // a complaint registered meanwhile moves the pages: one that is shown already is not added again
        const shown = new Set(this.complaints().map(c => c.complaintId));
        const added = (res.data.items as Complaint[]).filter(c => !shown.has(c.complaintId));
        this.moreState.set('ready');
        if (!added.length) { this.loadComplaints(); return; }
        this.complaints.update(all => [...all, ...added]);
        this.setCounts(res.data);
      },
      error: () => { if (read === this.listRead) this.moreState.set('error'); },
    });
  }

  private setCounts(page: { totalCount: number; openCount: number; closedCount: number }): void {
    this.total.set(page.totalCount);
    this.openCount.set(page.openCount);
    this.closedCount.set(page.closedCount);
  }

  toggleTimeline(complaintId: number): void {
    if (this.timelines()[complaintId]) {
      this.setTimeline(complaintId, undefined);
      return;
    }
    this.loadTimeline(complaintId);
  }

  /** Read again at every opening, so a step added meanwhile is there. */
  loadTimeline(complaintId: number): void {
    const opened: OpenTimeline = { state: 'loading', lines: [], technicians: [] };
    this.setTimeline(complaintId, opened);
    // closed or opened again while it was read: this answer is not needed any more
    const show = (t: OpenTimeline) => { if (this.timelines()[complaintId] === opened) this.setTimeline(complaintId, t); };
    this.api.getComplaintDetail(complaintId).subscribe({
      next: (res) => show(res.success && res.data
        ? { state: 'ready', lines: res.data.timeline ?? [], technicians: res.data.technicians ?? [], serialNumber: res.data.serialNumber }
        : { ...opened, state: 'error' }),
      error: () => show({ ...opened, state: 'error' }),
    });
  }

  private setTimeline(complaintId: number, value: OpenTimeline | undefined): void {
    this.timelines.update(all => ({ ...all, [complaintId]: value }));
  }

  confirmClosure(complaintId: number): void {
    this.confirming.set(true);
    this.api.confirmMyComplaintClosure(complaintId).subscribe({
      next: (res) => {
        this.confirming.set(false);
        if (res.success) this.loadComplaints();
      },
      error: () => this.confirming.set(false),
    });
  }

  editComplaint(complaint: Complaint): void {
    this.editingComplaint.set(complaint);
    this.editForm = {
      subject: complaint.subject,
      description: complaint.description || '',
      priority: complaint.priority
    };
    this.showEditModal.set(true);
  }

  saveComplaint(): void {
    const complaint = this.editingComplaint();
    if (!complaint) return;

    this.saving.set(true);
    this.api.updateMyComplaint(complaint.complaintId, this.editForm).subscribe({
      next: (res) => {
        this.saving.set(false);
        if (res.success) {
          this.showToast('Complaint updated successfully', 'success');
          this.showEditModal.set(false);
          this.loadComplaints();
        } else {
          this.showToast(res.message || 'Failed to update complaint', 'error');
        }
      },
      error: () => {
        this.saving.set(false);
        this.showToast('Error updating complaint', 'error');
      }
    });
  }

  closeEditModal(): void {
    this.showEditModal.set(false);
    this.editingComplaint.set(null);
  }

  deleteComplaint(complaint: Complaint): void {
    this.openConfirm(
      `Are you sure you want to delete complaint "${complaint.complaintNumber} - ${complaint.subject}"? This action cannot be undone.`,
      () => {
        this.api.deleteMyComplaint(complaint.complaintId).subscribe({
          next: (res) => {
            if (res.success) {
              this.showToast('Complaint deleted successfully', 'success');
              this.loadComplaints();
            } else {
              this.showToast(res.message || 'Failed to delete complaint', 'error');
            }
          },
          error: (err) => {
            console.error('Error deleting complaint:', err);
            this.showToast('Error deleting complaint', 'error');
          }
        });
      }
    );
  }

  openConfirm(message: string, action: () => void): void {
    this.confirmMessage.set(message);
    this.confirmAction = action;
    this.confirmVisible.set(true);
  }

  cancelConfirm(): void {
    this.confirmVisible.set(false);
    this.confirmMessage.set('');
    this.confirmAction = null;
  }

  proceedConfirm(): void {
    const action = this.confirmAction;
    this.cancelConfirm();
    if (action) {
      action();
    }
  }

  showToast(message: string, type: 'success' | 'error' = 'success'): void {
    this.toastMessage.set(message);
    this.toastType.set(type);
    this.toastVisible.set(true);

    if (this.toastTimeoutId) {
      clearTimeout(this.toastTimeoutId);
    }

    this.toastTimeoutId = setTimeout(() => {
      this.toastVisible.set(false);
      this.toastTimeoutId = null;
    }, 3500);
  }

  hideToast(): void {
    this.toastVisible.set(false);
    if (this.toastTimeoutId) {
      clearTimeout(this.toastTimeoutId);
      this.toastTimeoutId = null;
    }
  }
}
