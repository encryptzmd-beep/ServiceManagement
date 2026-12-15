import { statusText } from '../shared/sales-input-rules';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { AppRightDirective } from '../shared/app-right/app-right';
import { ApiService } from '../../Services/API/api-service';
import {
  ComplaintStatus,
  ComplaintFilter,
  ComplaintListItem,
  PRIORITIES,
  TicketJobType,
} from '../../Models/ApiModels';
import { ComplaintDetailPopupComponent, ComplaintPopupTab } from "../complaint-detail-popup-component/complaint-detail-popup-component";

import { AdSlotComponent } from '../ad-slot-component/ad-slot-component';
import { EscapeClose } from '../shared/escape-close';
import { ToastService } from '../../Services/toast-service';
import { RightsService } from '../../Services/rights-service';
import { CancelTicketDialog } from '../shared/cancel-ticket/cancel-ticket-dialog';

/** A ticket can be closed from the list once its work is completed (the same rule as the server). */
export function canCloseTicket(statusName: string | null | undefined): boolean {
  return ['workcompleted', 'pendingconfirmation'].includes(String(statusName ?? '').trim().toLowerCase());
}

@Component({
  selector: 'app-complaint-list',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, ComplaintDetailPopupComponent, AppRightDirective, AdSlotComponent, EscapeClose, CancelTicketDialog],
  templateUrl: './complaint-list-component.html',
  styleUrls: ['./complaint-list-component.scss'],
})
export class ComplaintListComponent implements OnInit {
  readonly statusText = statusText;
  private api = inject(ApiService);
  complaints = signal<ComplaintListItem[]>([]);
  totalPages = signal(1);
  showFilters = signal(true);
  /** Status filter options: the statuses of this tenant database. */
  statuses = signal<ComplaintStatus[]>([]);
  priorities = PRIORITIES;
  filter: ComplaintFilter = { pageNumber: 1, pageSize: 20, priority: '' };
  error = signal('');
  private seq = 0;

  // ── tabs: an installation (raised by a despatch) is no complaint, so the list is called Tickets ──
  jobType = signal<TicketJobType | undefined>(undefined);
  private counts = signal<{ all?: number | null; installation?: number | null; service?: number | null }>({});
  readonly tabs = computed(() => [
    { key: 'Installation' as TicketJobType | undefined, label: 'Installation', title: 'Installation Tickets', icon: 'construction', count: this.counts().installation },
    { key: 'Service' as TicketJobType | undefined, label: 'Service', title: 'Service Tickets', icon: 'build', count: this.counts().service },
    { key: undefined as TicketJobType | undefined, label: 'All', title: 'All Tickets', icon: 'list_alt', count: this.counts().all },
  ]);
  readonly currentTab = computed(() => this.tabs().find(t => t.key === this.jobType())!);

  setTab(key: TicketJobType | undefined): void {
    if (key === this.jobType()) return;
    this.jobType.set(key);
    this.filter.jobType = key;
    this.filter.pageNumber = 1;
    this.load();
  }
  realTotal = signal(0);
  showDetailPopup = signal(false);
selectedComplaintId = signal<number | null>(null);

/** The popup's first tab: the Technicians tab (with the job cards) from the job card button. */
popupTab = signal<ComplaintPopupTab | null>(null);
private router = inject(Router);

openComplaintDetails(complaintId: number, event?: Event, tab: ComplaintPopupTab | null = null): void {
  event?.stopPropagation();
  this.popupTab.set(tab);
  this.selectedComplaintId.set(complaintId);
  this.showDetailPopup.set(true);
}

/** Work can still be assigned: not completed, closed or cancelled (by name, the ids differ between databases). */
isOpen(c: ComplaintListItem): boolean {
  return !['workcompleted', 'closed', 'cancelled'].includes(String(c.statusName ?? '').trim().toLowerCase());
}

/** The Assign screen, with this ticket already chosen. */
assignTechnician(c: ComplaintListItem, event?: Event): void {
  event?.stopPropagation();
  this.router.navigate(['/complaints/assign'], { queryParams: { complaintId: c.complaintId, complaintNumber: c.complaintNumber } });
}

// ── Close a ticket from the list ──
private toasts = inject(ToastService);
readonly canClose = (c: ComplaintListItem) => canCloseTicket(c.statusName);
/** The ticket being closed, with the optional remark; null when the box is shut. */
closing = signal<{ ticket: ComplaintListItem; remark: string } | null>(null);
closeSaving = signal(false);
closeError = signal('');

askClose(c: ComplaintListItem, event?: Event): void {
  event?.stopPropagation();
  this.closeError.set('');
  this.closing.set({ ticket: c, remark: '' });
}

cancelClose(): void { if (!this.closeSaving()) this.closing.set(null); }

confirmClose(): void {
  const box = this.closing();
  if (!box || this.closeSaving()) return;
  this.closeSaving.set(true);
  this.closeError.set('');
  this.api.closeTicket(box.ticket.complaintId, box.remark).subscribe({
    next: res => {
      this.closeSaving.set(false);
      if (!res?.success) { this.closeError.set(res?.message || 'The ticket could not be closed.'); return; }
      this.closing.set(null);
      this.toasts.flash(box.ticket.complaintNumber + ' closed');
      this.load();
    },
    error: err => {
      this.closeSaving.set(false);
      this.closeError.set(err?.error?.message || 'The ticket could not be closed. Please try again.');
    },
  });
}

// ── Cancel a ticket from the list: the dialog asks the reason (and a yes when work has started) ──
/** The ticket being cancelled; null when the box is shut. */
cancelling = signal<ComplaintListItem | null>(null);

askCancel(c: ComplaintListItem, event?: Event): void {
  event?.stopPropagation();
  this.cancelling.set(c);
}

onCancelled(number: string): void {
  this.cancelling.set(null);
  this.toasts.flash(number + ' cancelled');
  this.load();
}

// ── The ticket window: changes allowed with the edit right of Tickets, as on the dashboard ──
private rights = inject(RightsService);
readonly canEditTickets = computed(() => this.rights.can('edit', '/complaints/list'));

/** Assign or Reassign in the ticket window: the Assign screen with this ticket chosen. */
assignFromPopup(ctx: { complaintId?: number; complaintNumber?: string }): void {
  this.closeDetailPopup();
  if (!ctx?.complaintId) return;
  this.router.navigate(['/complaints/assign'], { queryParams: { complaintId: ctx.complaintId, complaintNumber: ctx.complaintNumber } });
}

/** Unassign in the ticket window: asks for a reason, then takes the technician off and puts the ticket on hold. */
unassigning = signal<{ assignmentId: number; complaintId: number | null; technicianName: string; complaintNumber: string; reason: string } | null>(null);
unassignSaving = signal(false);
unassignError = signal('');

askUnassign(ctx: any): void {
  const assignmentId = Number(ctx?.AssignmentId ?? ctx?.assignmentId ?? 0);
  if (!assignmentId) return;
  this.unassignError.set('');
  this.unassigning.set({
    assignmentId,
    complaintId: this.selectedComplaintId(),
    technicianName: ctx?.TechnicianName ?? ctx?.technicianName ?? 'the technician',
    complaintNumber: ctx?.complaintNumber ?? '',
    reason: '',
  });
}

cancelUnassign(): void { if (!this.unassignSaving()) this.unassigning.set(null); }

confirmUnassign(): void {
  const u = this.unassigning();
  if (!u || this.unassignSaving()) return;
  this.unassignSaving.set(true);
  this.unassignError.set('');
  this.api.unAssignTechnician({ assignmentId: u.assignmentId, reason: u.reason.trim() }).subscribe({
    next: r => {
      this.unassignSaving.set(false);
      if (!r?.success) { this.unassignError.set(r?.message || 'The technician could not be taken off.'); return; }
      // as on the dashboard: the work order waits on hold until a technician is assigned again
      if (u.complaintId) this.api.setComplaintHold(u.complaintId, u.reason.trim() || undefined).subscribe({ next: () => this.load(), error: () => this.load() });
      else this.load();
      this.unassigning.set(null);
      this.toasts.flash(u.technicianName + ' taken off ' + u.complaintNumber);
    },
    error: e => {
      this.unassignSaving.set(false);
      this.unassignError.set(e?.error?.message || 'The technician could not be taken off. Please try again.');
    },
  });
}

closeDetailPopup(): void {
  this.showDetailPopup.set(false);
  this.selectedComplaintId.set(null);
}

handleRefresh(): void {
  this.load();
}

  // Client-side search on current page
  searchTerm = signal<string>('');
  filteredComplaints = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    if (!term) return this.complaints();
    return this.complaints().filter(c =>
      (c.complaintNumber || '').toLowerCase().includes(term)
      || (c.subject || '').toLowerCase().includes(term)
      || (c.customerName || '').toLowerCase().includes(term)
      || (c.productName || '').toLowerCase().includes(term)
    );
  });

  totalCount    = computed(() => this.realTotal());
  breachedCount = computed(() => this.filteredComplaints().filter(c => c.isSLABreached).length);
  onTimeCount   = computed(() => this.filteredComplaints().filter(c => !c.isSLABreached).length);

  ngOnInit() {
    this.api.getComplaintStatuses().subscribe({
      next: list => this.statuses.set(list ?? []),
      error: () => this.statuses.set([]),
    });
    this.load();
  }

  load(): void {
    this.filter.pageNumber = this.filter.pageNumber || 1;
    const seq = ++this.seq;   // an older answer must not replace the list of the tab opened after it
    this.error.set('');
    this.api.getComplaints(this.filter).subscribe({ next: (res) => {
      if (seq !== this.seq) return;
      this.complaints.set(res.items);
      this.counts.set({ all: res.allCount, installation: res.installationCount, service: res.serviceCount });

      // SP embeds TotalCount on each row; use it when the top-level count is missing or 0
      const total = res.totalCount > 0
        ? res.totalCount
        : (res.items?.[0]?.totalCount ?? 0);

      const pages = res.totalPages > 0
        ? res.totalPages
        : Math.max(1, Math.ceil(total / this.filter.pageSize));

      this.totalPages.set(pages);
      this.realTotal.set(total);
    }, error: err => {
      if (seq !== this.seq) return;
      this.complaints.set([]);
      this.realTotal.set(0);
      this.totalPages.set(1);
      this.error.set(err?.error?.message || 'The tickets could not be read. Please try again.');
    } });
  }

  prevPage(): void {
    if (this.filter.pageNumber > 1) {
      this.filter.pageNumber--;
      this.load();
    }
  }
  nextPage(): void {
    if (this.filter.pageNumber < this.totalPages()) {
      this.filter.pageNumber++;
      this.load();
    }
  }
}
