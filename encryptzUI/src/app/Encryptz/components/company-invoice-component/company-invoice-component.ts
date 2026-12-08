import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { CompanyEntitlementApi } from '../../Auth/company-entitlement';
import { apiErrorMessage } from '../../Auth/api-error';
import { Invoice } from '../../Platform/platform-api';
import { InvoiceDocumentComponent } from '../shared/invoice-document/invoice-document';

/**
 * One invoice of the selected company (/company/invoices/:id), for its administrators to read and
 * print. The API gives only the company's own invoices.
 */
@Component({
  selector: 'app-company-invoice',
  standalone: true,
  imports: [RouterLink, InvoiceDocumentComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ci-bar">
      <a class="ci-btn" routerLink="/company/subscription"><span class="material-icons" aria-hidden="true">arrow_back</span> Subscription</a>
      @if (invoice()) {
        <button class="ci-btn ci-primary" type="button" (click)="print()"><span class="material-icons" aria-hidden="true">print</span> Print</button>
      }
    </div>
    @if (loading()) { <p class="ci-msg">Loading the invoice...</p> }
    @else if (error()) { <p class="ci-msg ci-error" role="alert">{{ error() }}</p> }
    @else if (invoice(); as inv) { <app-invoice-document [invoice]="inv" /> }
  `,
  styles: [`
    :host { display: block; min-height: 100vh; padding: 16px; background: #f5f7fa; }
    .ci-bar { max-width: 860px; margin: 0 auto 12px; display: flex; gap: 8px; }
    .ci-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border: 1px solid #dce3ec; border-radius: 8px;
              background: #fff; color: #1b4a7a; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; text-decoration: none; }
    .ci-btn .material-icons { font-size: 18px; }
    .ci-primary { margin-left: auto; background: #1b4a7a; border-color: #1b4a7a; color: #fff; }
    .ci-msg { max-width: 860px; margin: 0 auto; color: #5a6a7e; }
    .ci-error { color: #b42318; }
    @media (max-width: 560px) { :host { padding: 8px 0; } .ci-bar { padding: 0 8px; } }
    @media print { :host { padding: 0; background: #fff; } .ci-bar { display: none; } }
  `],
})
export class CompanyInvoiceComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private api = inject(CompanyEntitlementApi);

  invoice = signal<Invoice | null>(null);
  loading = signal(true);
  error = signal('');

  ngOnInit(): void {
    const id = Number(this.route.snapshot.paramMap.get('id')) || 0;
    this.api.invoice<Invoice>(id).subscribe({
      next: res => {
        this.loading.set(false);
        if (res.success && res.data) this.invoice.set(res.data);
        else this.error.set(res.message || 'The invoice was not found');
      },
      error: err => { this.loading.set(false); this.error.set(apiErrorMessage(err, 'The invoice could not be read')); },
    });
  }

  print(): void { window.print(); }
}
