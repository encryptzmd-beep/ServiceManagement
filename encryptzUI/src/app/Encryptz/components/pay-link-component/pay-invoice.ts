import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../Auth/api-error';
import { Invoice } from '../../Platform/platform-api';
import { OnlinePaymentService } from '../../Services/online-payment';
import { InvoiceDocumentComponent } from '../shared/invoice-document/invoice-document';

/**
 * The invoice of a payment just made, to read and print: /payment-invoice/:key for the person who paid while
 * signed in, /pay/:token/invoice/:key for a payment link. The API gives it only to the one who paid.
 */
@Component({
  selector: 'app-pay-invoice',
  standalone: true,
  imports: [RouterLink, InvoiceDocumentComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ci-bar">
      @if (!token) { <a class="ci-btn" routerLink="/select-company"><span class="material-icons" aria-hidden="true">arrow_back</span> My applications</a> }
      @if (invoice()) { <button class="ci-btn ci-primary" type="button" (click)="print()"><span class="material-icons" aria-hidden="true">print</span> Print</button> }
    </div>
    @if (error()) { <p class="ci-msg" role="alert">{{ error() }}</p> }
    @else if (invoice(); as inv) { <app-invoice-document [invoice]="inv" /> }
    @else { <p class="ci-msg">Loading the invoice…</p> }
  `,
  styles: [`
    :host { display: block; min-height: 100vh; padding: 16px; background: #f5f7fa; }
    .ci-bar { max-width: 860px; margin: 0 auto 12px; display: flex; gap: 8px; }
    .ci-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border: 1px solid #dce3ec; border-radius: 8px;
              background: #fff; color: #1b4a7a; font: inherit; font-size: 14px; font-weight: 600; cursor: pointer; text-decoration: none; }
    .ci-btn .material-icons { font-size: 18px; }
    .ci-primary { margin-left: auto; background: #1b4a7a; border-color: #1b4a7a; color: #fff; }
    .ci-msg { max-width: 860px; margin: 0 auto; color: #5a6a7e; }
    @media (max-width: 560px) { :host { padding: 8px 0; } .ci-bar { padding: 0 8px; } .ci-msg { padding: 0 8px; } }
    @media print { :host { padding: 0; background: #fff; } .ci-bar { display: none; } }
  `],
})
export class PayInvoiceComponent implements OnInit {
  private params = inject(ActivatedRoute).snapshot.paramMap;
  private payments = inject(OnlinePaymentService);
  readonly token = this.params.get('token') ?? '';
  readonly invoice = signal<Invoice | null>(null);
  readonly error = signal('');

  ngOnInit(): void {
    const key = this.params.get('key') ?? '';
    (this.token ? this.payments.linkInvoice<Invoice>(this.token, key) : this.payments.invoice<Invoice>(key)).subscribe({
      next: res => { if (res.success && res.data) this.invoice.set(res.data); else this.error.set(res.message || 'The invoice was not found'); },
      error: err => this.error.set(apiErrorMessage(err, 'The invoice could not be read')),
    });
  }

  print(): void { window.print(); }
}
