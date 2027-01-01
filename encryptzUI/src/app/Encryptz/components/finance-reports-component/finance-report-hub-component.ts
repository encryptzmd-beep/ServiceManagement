import { ChangeDetectionStrategy, Component, HostListener, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FinanceMe } from '../../Models/FinanceModels';
import { FinanceService } from '../../Services/finance-service';
import { TransactionToolbarComponent } from '../shared/transaction-toolbar/transaction-toolbar';
import { ACCOUNTS_HUB, HubTile, REGISTERS_HUB, hubFor } from './report-hub-rules';

/**
 * Finance › Reports › Accounts (Ctrl+R) and Registers (page 20): a page of tiles, as Tally's Display More Reports menus.
 * The arrows move, Enter or the tile's letter opens it; a tile the caller has no right to is not shown; Soon tiles are greyed.
 */
@Component({
  selector: 'app-finance-report-hub',
  standalone: true,
  imports: [TransactionToolbarComponent],
  templateUrl: './finance-report-hub-component.html',
  styleUrls: ['../finance-shell-component/finance-page.scss', './finance-report-hub-component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceReportHubComponent {
  private api = inject(FinanceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  readonly kind: 'accounts' | 'registers' = this.route.snapshot.data['hub'] === 'registers' ? 'registers' : 'accounts';
  readonly title = this.kind === 'accounts' ? 'Accounts' : 'Registers';
  readonly loading = signal(true);
  readonly error = signal('');
  readonly me = signal<FinanceMe | null>(null);
  readonly cursor = signal(0);

  readonly sections = computed(() => hubFor(this.kind === 'accounts' ? ACCOUNTS_HUB : REGISTERS_HUB, this.me()));
  readonly tiles = computed<HubTile[]>(() => this.sections().flatMap(s => s.tiles));

  constructor() { this.init(); }

  private async init(): Promise<void> {
    const me = await firstValueFrom(this.api.me()).catch(() => null);
    this.me.set(me?.data ?? null);
    const need = this.kind === 'accounts' ? me?.data?.accounts?.view : me?.data?.voucherRegister?.view;
    if (!me?.success || !need) {
      this.error.set(`You do not have View on Finance › ${this.kind === 'accounts' ? 'Accounts' : 'Voucher Register'}. Ask the owner to tick it in Users & Roles.`);
    }
    const first = this.tiles().findIndex(t => !!t.path);
    this.cursor.set(Math.max(0, first));
    this.loading.set(false);
  }

  indexOf(t: HubTile): number { return this.tiles().indexOf(t); }

  open(t: HubTile | undefined = this.tiles()[this.cursor()]): void {
    if (!t?.path) return;
    this.router.navigate([t.path], { queryParams: { ...(t.query ?? {}), back: this.router.url, backName: this.title } });
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (e.defaultPrevented || this.loading() || this.error()) return;
    const t = e.target as HTMLElement | null;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName ?? '')) return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const tiles = this.tiles();
    const n = tiles.length;
    const cols = window.innerWidth <= 600 ? 1 : 3;
    const fire = (run: () => void) => { e.preventDefault(); run(); };
    const move = (to: number) => fire(() => this.cursor.set(Math.max(0, Math.min(n - 1, to))));
    if (e.key === 'ArrowRight') return move(this.cursor() + 1);
    if (e.key === 'ArrowLeft') return move(this.cursor() - 1);
    if (e.key === 'ArrowDown') return move(this.cursor() + cols);
    if (e.key === 'ArrowUp') return move(this.cursor() - cols);
    if (e.key === 'Enter') return fire(() => this.open());
    if (e.key.length === 1 && !e.shiftKey) {
      const hit = tiles.find(x => x.path && x.key === e.key.toUpperCase());
      if (hit) return fire(() => this.open(hit));
    }
  }
}
