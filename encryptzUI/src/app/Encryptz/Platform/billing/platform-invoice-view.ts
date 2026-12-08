import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Location } from '@angular/common';
import { finalize } from 'rxjs';
import { Invoice, PlatformConsoleApi, apiMessage } from '../platform-api';
import { InvoiceDocumentComponent } from '../../components/shared/invoice-document/invoice-document';

/**
 * One invoice of the console on a page of its own (no sidebar), to read or print (invoices.view).
 */
@Component({
  selector: 'app-platform-invoice-view',
  standalone: true,
  imports: [RouterLink, InvoiceDocumentComponent],
  template: `
    <div class="pv-bar">
      <button class="pv-btn" type="button" (click)="back()"><span class="material-icons" aria-hidden="true">arrow_back</span> Back</button>
      @if (invoice(); as inv) {
        <a class="pv-btn" [routerLink]="['/platform/tenants', inv.companyId]">Tenant</a>
        <button class="pv-btn pv-primary" type="button" (click)="print()"><span class="material-icons" aria-hidden="true">print</span> Print</button>
      }
    </div>
    @if (loading()) { <p class="pv-msg">Loading…</p> }
    @else if (error()) { <p class="pv-msg pv-error" role="alert">{{ error() }}</p> }
    @else if (invoice(); as inv) { <app-invoice-document [invoice]="inv" /> }
  `,
  styles: [`
    :host { display: block; min-height: 100vh; padding: 16px; background: #f5f7fa; }
    .pv-bar { max-width: 860px; margin: 0 auto 12px; display: flex; gap: 8px; flex-wrap: wrap; }
    .pv-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border: 1px solid #dce3ec; border-radius: 8px;
              background: #fff; color: #1b4a7a; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; text-decoration: none; }
    .pv-btn .material-icons { font-size: 18px; }
    .pv-primary { margin-left: auto; background: #1b4a7a; border-color: #1b4a7a; color: #fff; }
    .pv-msg { max-width: 860px; margin: 0 auto; color: #5a6a7e; }
    .pv-error { color: #b42318; }
    @media (max-width: 560px) { :host { padding: 8px 0; } .pv-bar { padding: 0 8px; } }
    @media print { :host { padding: 0; background: #fff; } .pv-bar { display: none; } }
  `],
})
export class PlatformInvoiceViewComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private api = inject(PlatformConsoleApi);
  private location = inject(Location);

  invoice = signal<Invoice | null>(null);
  loading = signal(true);
  error = signal('');

  ngOnInit(): void {
    const id = Number(this.route.snapshot.paramMap.get('id')) || 0;
    this.api.invoice(id).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => res.success && res.data ? this.invoice.set(res.data) : this.error.set(res.message || 'The invoice was not found.'),
      error: err => this.error.set(apiMessage(err, 'Could not load the invoice.')),
    });
  }

  print(): void { window.print(); }
  back(): void { this.location.back(); }
}
