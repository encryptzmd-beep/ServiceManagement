import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FinanceAuditDto } from '../../Models/FinanceModels';

export interface HistoryChange { field: string; old: string; new: string; }

/** Fields shown before "Show N more". */
export const HISTORY_FIELDS = 4;

interface Entry {
  id: number; kind: 'c' | 'u' | 'd'; action: string; who: string; at: string;
  changes: HistoryChange[]; hidden: number;
}

/**
 * The History timeline of every Finance page (approved mock docs/mockups/finance-groups-ledgers.html, step 2c):
 * newest first, a coloured tag per action, who and when, the fields old → new. A "Created" entry lists only the
 * values entered. More than four fields fold under "Show N more".
 */
@Component({
  selector: 'app-finance-history',
  standalone: true,
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="hx">
      @for (e of entries(); track e.id) {
        <div class="he" [class.c]="e.kind === 'c'" [class.d]="e.kind === 'd'">
          <div class="hh"><span class="act">{{ e.action }}</span><span class="who">{{ e.who }}</span><span class="when">{{ e.at | date: 'dd-MM-yyyy HH:mm' }}</span></div>
          @if (e.changes.length) {
            <div class="hc">
              @for (c of e.changes; track $index) {
                <div class="hf"><span class="k">{{ c.field }}</span>
                  @if (e.kind === 'c' || c.old === '') { <b>{{ c.new }}</b> } @else { <span><s>{{ c.old }}</s><span class="ar">→</span><b>{{ c.new }}</b></span> }
                </div>
              }
              @if (e.hidden) { <button type="button" class="more" (click)="expand(e.id)">Show {{ e.hidden }} more ▾</button> }
            </div>
          }
        </div>
      } @empty { <div class="muted none">{{ empty() }}</div> }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .hx { position: relative; padding-left: 18px; }
    .hx:has(.he)::before { content: ""; position: absolute; left: 5px; top: 6px; bottom: 6px; width: 2px; background: var(--fin-line); }
    .none { margin-left: -18px; font-size: 12.5px; }
    .he { position: relative; margin-bottom: 14px; }
    .he:last-child { margin-bottom: 0; }
    .he::before { content: ""; position: absolute; left: -17px; top: 5px; width: 10px; height: 10px; border-radius: 50%; background: var(--fin-pri);
      border: 2px solid var(--fin-surface); box-shadow: 0 0 0 1px var(--fin-pri); }
    .he.c::before { background: var(--fin-success); box-shadow: 0 0 0 1px var(--fin-success); }
    .he.d::before { background: var(--fin-danger); box-shadow: 0 0 0 1px var(--fin-danger); }
    .hh { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; }
    .act { font-weight: 700; font-size: 11px; padding: 1px 7px; border-radius: 10px; background: var(--fin-tint); color: var(--fin-pri-ink); }
    .he.c .act { background: var(--fin-success-tint); color: var(--fin-success-ink); }
    .he.d .act { background: var(--fin-danger-tint); color: var(--fin-danger-ink); }
    .who { font-weight: 600; color: var(--fin-ink-2); }
    .when { color: var(--fin-subtle); margin-left: auto; }
    .hc { margin-top: 6px; background: var(--fin-surface-2); border: 1px solid var(--fin-line-2); border-radius: 8px; padding: 6px 10px; }
    .hf { display: grid; grid-template-columns: 86px minmax(0, 1fr); gap: 8px; padding: 3px 0; font-size: 12px; overflow-wrap: anywhere; }
    .k { color: var(--fin-muted); }
    s { color: var(--fin-subtle); }
    b { color: var(--fin-ink); }
    .ar { color: var(--fin-subtle); margin: 0 4px; }
    .more { background: none; border: 0; padding: 4px 0 0; font: inherit; font-size: 11.5px; color: var(--fin-pri-ink); font-weight: 600; cursor: pointer; }
    .more:hover { text-decoration: underline; }
  `],
})
export class FinanceHistoryComponent {
  /** The audit rows, newest first (as the API returns them). Action C created, U changed, D deactivated, X cancelled (a voucher). */
  readonly items = input<FinanceAuditDto[] | null>(null);
  /** Turns one audit row into fields with names, not ids. */
  readonly changesOf = input.required<(a: FinanceAuditDto) => HistoryChange[]>();
  readonly empty = input('No changes recorded yet.');

  private readonly open = signal<ReadonlySet<number>>(new Set());

  readonly entries = computed<Entry[]>(() => {
    const of = this.changesOf();
    const open = this.open();
    return (this.items() ?? []).map(a => {
      const kind = a.action === 'C' ? 'c' : a.action === 'D' || a.action === 'X' ? 'd' : 'u';
      let changes = of(a);
      if (kind === 'c') changes = changes.filter(c => c.new !== '—' && c.new !== '');
      const hidden = open.has(a.auditId) ? 0 : Math.max(0, changes.length - HISTORY_FIELDS);
      return {
        id: a.auditId, kind, action: kind === 'c' ? 'Created' : a.action === 'X' ? 'Cancelled' : kind === 'd' ? 'Deactivated' : 'Changed',
        who: a.userName || 'Unknown', at: a.at, changes: hidden ? changes.slice(0, HISTORY_FIELDS) : changes, hidden,
      };
    });
  });

  expand(id: number): void { this.open.set(new Set([...this.open(), id])); }
}
