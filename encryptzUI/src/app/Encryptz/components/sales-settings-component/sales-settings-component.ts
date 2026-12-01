import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CrmService } from '../../Services/crm-service';
import { CrmRefusedComponent } from '../crm-shell-component/crm-refused';
import { FORBIDDEN, refusalOf } from '../crm-shell-component/crm-ui';
import { AppRightDirective } from '../shared/app-right/app-right';
import {
  QUOTATION_PRICES_KEY, QUOTATION_PRICE_CHOICES, QUOTATION_VALIDITY_CHOICES, QUOTATION_VALIDITY_KEY,
} from '../shared/quotation-defaults';

/** /sales/settings (managers): what a new quotation starts with. */
@Component({
  selector: 'app-sales-settings',
  standalone: true,
  imports: [AppRightDirective, FormsModule, CrmRefusedComponent],
  templateUrl: './sales-settings-component.html',
  styleUrls: ['../crm-shell-component/crm-pages.scss', '../crm-settings-component/crm-settings-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SalesSettingsComponent {
  private crm = inject(CrmService);

  readonly forbidden = FORBIDDEN;
  error = signal('');
  notice = signal('');

  // ── quotation defaults: what a new quotation starts with ──
  readonly validityChoices = QUOTATION_VALIDITY_CHOICES;
  readonly priceChoices = QUOTATION_PRICE_CHOICES;
  validity = signal('none');
  prices = signal('exclusive');
  private savedDefaults = signal({ validity: 'none', prices: 'exclusive' });
  defaultsLoaded = signal(false);
  savingDefaults = signal(false);
  readonly defaultsChanged = computed(() =>
    this.validity() !== this.savedDefaults().validity || this.prices() !== this.savedDefaults().prices);

  constructor() { this.loadDefaults(); }

  loadDefaults(): void {
    this.crm.getPrintSettings().subscribe({
      next: res => {
        const d = res?.data ?? {};
        const validity = (d[QUOTATION_VALIDITY_KEY] || 'none').trim().toLowerCase();
        const prices = (d[QUOTATION_PRICES_KEY] || 'exclusive').trim().toLowerCase();
        this.savedDefaults.set({ validity, prices });
        this.validity.set(validity);
        this.prices.set(prices);
        this.defaultsLoaded.set(true);
      },
      error: err => { this.defaultsLoaded.set(true); this.error.set(refusalOf(err)); },
    });
  }

  saveDefaults(): void {
    this.savingDefaults.set(true);
    this.crm.saveQuotationDefaults({ validity: this.validity(), prices: this.prices() }).subscribe({
      next: res => {
        this.savingDefaults.set(false);
        if (!res.success) { this.error.set(res.message || 'It could not be saved'); return; }
        this.error.set('');
        this.notice.set('Quotation defaults saved');
        this.savedDefaults.set({ validity: this.validity(), prices: this.prices() });
      },
      error: err => { this.savingDefaults.set(false); this.error.set(err?.error?.message || refusalOf(err)); },
    });
  }
}
