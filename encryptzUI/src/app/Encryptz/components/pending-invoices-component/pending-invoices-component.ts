import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { PendingInvoice, SalesDocument, SalesOrderFilter, hasInvoiceDocument } from '../../Models/ApiModels';
import { ApiService } from '../../Services/API/api-service';
import { AppToastComponent } from '../app-toast-component/app-toast-component';
import { ModuleRefusedComponent, isModuleRefusal } from '../shared/module-refused';
import { SalesDocumentsComponent } from '../shared/sales-documents/sales-documents';

/**
 * Sales › Pending Invoices: every sales order that has no invoice PDF attached yet, oldest first. The invoice is
 * attached right here with the same document list as the Sales Order screen; once it is there the order leaves the list.
 */
@Component({
  selector: 'app-pending-invoices',
  standalone: true,
  imports: [CommonModule, FormsModule, AppToastComponent, ModuleRefusedComponent, SalesDocumentsComponent],
  templateUrl: './pending-invoices-component.html',
  styleUrls: ['./pending-invoices-component.scss'],
})
export class PendingInvoicesComponent implements OnInit {
  private api = inject(ApiService);
  private router = inject(Router);

  orders = signal<PendingInvoice[]>([]);
  totalCount = signal(0);
  totalPages = signal(1);
  loading = signal(false);
  /** The API refused (403): the session was opened for another module. */
  refused = signal(false);
  /** The order whose documents are open for attaching. */
  openId = signal<number | null>(null);
  toast = signal<{ type: 'success' | 'error'; text: string } | null>(null);

  filter: SalesOrderFilter = { pageNumber: 1, pageSize: 20, searchTerm: '' };

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.api.getPendingInvoices({ ...this.filter, searchTerm: this.filter.searchTerm?.trim() || undefined }).subscribe({
      next: r => {
        this.loading.set(false);
        const items = r?.items ?? [];
        this.orders.set(items);
        const total = r?.totalCount > 0 ? r.totalCount : (items[0]?.totalCount ?? 0);
        this.totalCount.set(total);
        this.totalPages.set(Math.max(1, Math.ceil(total / this.filter.pageSize)));
        if (!items.some(o => o.salesOrderId === this.openId())) this.openId.set(null);
      },
      error: e => {
        this.loading.set(false);
        this.refused.set(isModuleRefusal(e));
        this.orders.set([]); this.totalCount.set(0); this.totalPages.set(1);
      },
    });
  }

  search(): void { this.filter.pageNumber = 1; this.load(); }
  prevPage(): void { if (this.filter.pageNumber > 1) { this.filter.pageNumber--; this.load(); } }
  nextPage(): void { if (this.filter.pageNumber < this.totalPages()) { this.filter.pageNumber++; this.load(); } }

  toggle(o: PendingInvoice): void { this.openId.set(this.openId() === o.salesOrderId ? null : o.salesOrderId); }
  open(o: PendingInvoice): void { this.router.navigate(['/sales/orders', o.salesOrderId]); }

  /** The document list of an order was read again: with an invoice there, the order leaves the list. */
  documentsChanged(o: PendingInvoice, docs: SalesDocument[]): void {
    if (!hasInvoiceDocument(docs)) return;
    this.orders.update(list => list.filter(x => x.salesOrderId !== o.salesOrderId));
    this.totalCount.update(n => Math.max(0, n - 1));
    this.openId.set(null);
    this.showToast('success', `Invoice attached: ${o.orderNo} is no longer pending`);
    // a page emptied by the attach shows the next orders
    if (!this.orders().length && this.totalCount() > 0) {
      if (this.filter.pageNumber > 1) this.filter.pageNumber--;
      this.load();
    }
  }

  waitClass(days: number): string { return days >= 7 ? 'is-late' : days >= 3 ? 'is-pending' : ''; }

  showToast(type: 'success' | 'error', text: string): void {
    this.toast.set({ type, text });
    setTimeout(() => this.toast.set(null), 3500);
  }
}
