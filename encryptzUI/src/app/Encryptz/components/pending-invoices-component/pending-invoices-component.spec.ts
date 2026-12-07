import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { hasInvoiceDocument } from '../../Models/ApiModels';
import { ApiService } from '../../Services/API/api-service';
import { PendingInvoicesComponent } from './pending-invoices-component';

const order = (id: number, o: any = {}) => ({ salesOrderId: id, orderNo: `SO-000${id}`, orderDate: '2026-12-01', status: 'Sales Order',
  customerId: 1, customerName: 'Rahul Menon Test', customerMobile: '9000001207', city: 'Kochi', grandTotal: 400, lineCount: 1,
  daysWaiting: 6, invoiceReplaced: false, totalCount: 2, ...o });

function make(items = [order(18), order(19)]) {
  const api = { getPendingInvoices: vi.fn(() => of({ items, totalCount: items.length, pageNumber: 1, pageSize: 20, totalPages: 1 })) };
  TestBed.configureTestingModule({
    imports: [PendingInvoicesComponent],
    providers: [provideRouter([]), { provide: ApiService, useValue: api }],
  });
  const f = TestBed.createComponent(PendingInvoicesComponent);
  f.detectChanges();
  return { f, c: f.componentInstance, api };
}

describe('hasInvoiceDocument', () => {
  it('counts only a document of type Invoice', () => {
    expect(hasInvoiceDocument([{ documentType: 'Invoice' }])).toBe(true);
    expect(hasInvoiceDocument([{ documentType: 'Invoice (replaced)' }, { documentType: 'E-Way Bill' }])).toBe(false);
    expect(hasInvoiceDocument(null)).toBe(false);
  });
});

describe('PendingInvoicesComponent', () => {
  it('lists the orders waiting for their invoice', () => {
    const { f, api } = make();
    expect(api.getPendingInvoices).toHaveBeenCalled();
    const text = f.nativeElement.textContent as string;
    expect(text).toContain('SO-00018');
    expect(text).toContain('SO-00019');
    expect(text).toContain('2 order(s)');
  });

  it('takes an order off the list once its invoice is attached', () => {
    const { f, c } = make();
    c.openId.set(18);
    c.documentsChanged(c.orders()[0], [{ documentType: 'E-Way Bill' } as any]);
    expect(c.orders().length).toBe(2);      // another document: still waiting

    c.documentsChanged(c.orders()[0], [{ documentType: 'Invoice' } as any]);
    f.detectChanges();
    expect(c.orders().map(o => o.salesOrderId)).toEqual([19]);
    expect(c.totalCount()).toBe(1);
    expect(c.openId()).toBeNull();
    expect(c.toast()?.text).toContain('SO-00018');
  });

  it('marks a reopened order and a long wait', () => {
    const { f, c } = make([order(20, { invoiceReplaced: true, daysWaiting: 9 })]);
    expect(f.nativeElement.textContent).toContain('Reopened · new invoice needed');
    expect(c.waitClass(9)).toBe('is-late');
    expect(c.waitClass(3)).toBe('is-pending');
    expect(c.waitClass(0)).toBe('');
  });
});
