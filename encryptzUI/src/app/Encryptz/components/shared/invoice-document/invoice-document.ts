import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { Invoice } from '../../../Platform/platform-api';
import { MODE_LABEL, amountInWords, stateName } from '../../../Platform/billing/billing-helpers';

/**
 * One GST tax invoice of the platform, as printed: seller and buyer with their GSTIN and state
 * (the place of supply), lines with SAC code and CGST + SGST or IGST, totals and the amount in
 * words. Shown by the platform console and by the company's own billing page; both print it.
 */
@Component({
  selector: 'app-invoice-document',
  standalone: true,
  imports: [DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let inv = invoice();
    <article class="iv" aria-label="Tax invoice {{ inv.invoiceNo }}">
      <header class="iv-top">
        <div class="iv-seller">
          <strong>{{ inv.sellerName }}</strong>
          <span class="iv-pre">{{ inv.sellerAddress }}</span>
          <span>GSTIN {{ inv.sellerGstin }} · {{ state(inv.sellerStateCode) }} ({{ inv.sellerStateCode }})</span>
          @if (inv.sellerEmail || inv.sellerPhone) { <span>{{ inv.sellerEmail }}@if (inv.sellerEmail && inv.sellerPhone) { · }{{ inv.sellerPhone }}</span> }
        </div>
        <div class="iv-title">
          <h1>Tax invoice</h1>
          <dl>
            <dt>Invoice no.</dt><dd>{{ inv.invoiceNo }}</dd>
            <dt>Date</dt><dd>{{ inv.invoiceDate.slice(0, 10) }}</dd>
          </dl>
        </div>
      </header>

      <section class="iv-parties">
        <div>
          <h2>Bill to</h2>
          <strong>{{ inv.buyerName }}</strong>
          @if (inv.buyerAddress) { <span class="iv-pre">{{ inv.buyerAddress }}</span> }
          @if (inv.buyerGstin) { <span>GSTIN {{ inv.buyerGstin }}</span> } @else { <span>Unregistered</span> }
        </div>
        <div>
          <h2>Place of supply</h2>
          <span>{{ state(inv.buyerStateCode) }} ({{ inv.buyerStateCode }})</span>
          <span>{{ inv.isInterState ? 'Inter-state: IGST' : 'Within the state: CGST + SGST' }}</span>
        </div>
      </section>

      <div class="iv-scroll">
        <table class="iv-lines">
          <thead>
            <tr>
              <th>#</th><th>Description</th><th>SAC</th><th class="n">Qty</th><th class="n">Taxable (₹)</th><th class="n">GST %</th>
              @if (inv.isInterState) { <th class="n">IGST (₹)</th> } @else { <th class="n">CGST (₹)</th><th class="n">SGST (₹)</th> }
              <th class="n">Total (₹)</th>
            </tr>
          </thead>
          <tbody>
            @for (l of inv.lines; track l.lineNum) {
              <tr>
                <td>{{ l.lineNum }}</td><td>{{ l.description }}</td><td>{{ l.sacCode }}</td><td class="n">{{ l.quantity }}</td>
                <td class="n">{{ l.taxable | number: '1.2-2' }}</td><td class="n">{{ l.gstPercent | number: '1.0-2' }}</td>
                @if (inv.isInterState) { <td class="n">{{ l.igst | number: '1.2-2' }}</td> }
                @else { <td class="n">{{ l.cgst | number: '1.2-2' }}</td><td class="n">{{ l.sgst | number: '1.2-2' }}</td> }
                <td class="n">{{ l.total | number: '1.2-2' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>

      <section class="iv-sum">
        <p class="iv-words">{{ words() }}</p>
        <dl>
          <dt>Taxable value</dt><dd>₹{{ inv.taxable | number: '1.2-2' }}</dd>
          @if (inv.isInterState) { <dt>IGST</dt><dd>₹{{ inv.igst | number: '1.2-2' }}</dd> }
          @else { <dt>CGST</dt><dd>₹{{ inv.cgst | number: '1.2-2' }}</dd><dt>SGST</dt><dd>₹{{ inv.sgst | number: '1.2-2' }}</dd> }
          <dt class="iv-total">Total</dt><dd class="iv-total">₹{{ inv.total | number: '1.2-2' }}</dd>
        </dl>
      </section>

      <footer class="iv-foot">
        <span>Paid on {{ inv.paidOn.slice(0, 10) }} by {{ mode() }}{{ inv.reference ? ' (ref. ' + inv.reference + ')' : '' }}.</span>
        <span>Tax is not payable on reverse charge. This is a computer-generated invoice and needs no signature.</span>
      </footer>
    </article>
  `,
  styles: [`
    :host { display: block; }
    .iv { max-width: 860px; margin: 0 auto; padding: 28px; background: #fff; color: #1a2332; border: 1px solid #e2e8f0;
          border-radius: 12px; font-size: 13px; line-height: 1.45; }
    .iv-top { display: flex; justify-content: space-between; gap: 20px; flex-wrap: wrap; padding-bottom: 14px; border-bottom: 2px solid #1b4a7a; }
    .iv-seller, .iv-parties > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .iv-seller strong { font-size: 17px; color: #1b4a7a; }
    .iv-pre { white-space: pre-line; overflow-wrap: anywhere; }
    .iv-title h1 { margin: 0 0 6px; font-size: 20px; text-transform: uppercase; letter-spacing: .04em; color: #1b4a7a; text-align: right; }
    dl { display: grid; grid-template-columns: auto auto; gap: 2px 12px; margin: 0; }
    dt { color: #5a6a7e; }
    dd { margin: 0; font-weight: 600; text-align: right; }
    .iv-parties { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; padding: 14px 0; }
    .iv-parties h2 { margin: 0 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #5a6a7e; }
    .iv-scroll { overflow-x: auto; }
    .iv-lines { width: 100%; min-width: 620px; border-collapse: collapse; }
    .iv-lines th { padding: 7px 8px; background: #e8eef5; color: #1b4a7a; font-size: 12px; text-align: left; }
    .iv-lines td { padding: 7px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    .n { text-align: right !important; white-space: nowrap; }
    .iv-sum { display: flex; justify-content: space-between; gap: 20px; flex-wrap: wrap; padding-top: 14px; }
    .iv-words { flex: 1 1 280px; margin: 0; font-style: italic; color: #33415c; }
    .iv-sum dl { min-width: 240px; }
    .iv-total { padding-top: 6px; border-top: 1px solid #1a2332; font-size: 15px; color: #1a2332; font-weight: 700; }
    .iv-foot { display: flex; flex-direction: column; gap: 2px; margin-top: 18px; padding-top: 10px; border-top: 1px solid #e2e8f0;
               font-size: 12px; color: #5a6a7e; }
    @media (max-width: 560px) {
      .iv { padding: 16px; border-radius: 0; border-left: 0; border-right: 0; }
      .iv-parties { grid-template-columns: 1fr; }
      .iv-title h1 { text-align: left; }
      .iv-sum dl { min-width: 0; width: 100%; }
    }
    @media print {
      .iv { border: 0; border-radius: 0; padding: 0; max-width: none; }
      .iv-lines { min-width: 0; }
      .iv-lines th { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  `],
})
export class InvoiceDocumentComponent {
  readonly invoice = input.required<Invoice>();
  readonly words = computed(() => amountInWords(this.invoice().total));
  readonly mode = computed(() => MODE_LABEL[this.invoice().mode] ?? this.invoice().mode);
  state(code: string): string { return stateName(code); }
}
