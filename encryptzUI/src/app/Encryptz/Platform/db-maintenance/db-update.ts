import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DbUpdateDetail, PlatformConsoleApi, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { ToastService } from '../../Services/toast-service';
import { when } from '../scripts/script-helpers';
import { UPDATE_REFRESH_MS, cellLabel, cellTone, companyLines } from './db-maintenance-helpers';

/**
 * One update of DB maintenance (/platform/db-maintenance/updates/:id): a row per company, a column per
 * script in number order (Done, Failed, Not run, Had it), and how the company ended. Read again every
 * two seconds while it runs; Stop lets the databases already started finish.
 */
@Component({
  selector: 'app-db-update',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './db-update.html',
  styleUrls: ['../billing/billing.scss', './db-maintenance.scss'],
})
export class DbUpdateComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private route = inject(ActivatedRoute);
  private toasts = inject(ToastService);
  readonly session = inject(PlatformSessionService);

  detail = signal<DbUpdateDetail | null>(null);
  error = signal('');
  loading = signal(true);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private id = 0;

  readonly lines = computed(() => { const d = this.detail(); return d ? companyLines(d.scripts, d.cells) : []; });
  readonly counts = computed(() => {
    const l = this.lines();
    return { done: l.filter(x => x.result === 'Up to date').length, stopped: l.filter(x => x.result === 'Stopped').length,
             running: l.filter(x => x.result === 'Running' || x.result === 'Waiting').length };
  });

  constructor() { inject(DestroyRef).onDestroy(() => { if (this.timer) clearTimeout(this.timer); }); }

  ngOnInit(): void {
    this.id = Number(this.route.snapshot.paramMap.get('id')) || 0;
    this.load();
  }

  load(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.api.dbUpdate(this.id).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success || !res.data) { this.error.set(res.message || 'The update was not found.'); return; }
        this.detail.set(res.data);
        if (res.data.active > 0) this.timer = setTimeout(() => this.load(), UPDATE_REFRESH_MS);
      },
      error: err => { this.loading.set(false); this.error.set(apiMessage(err, 'Could not load the update.')); },
    });
  }

  stop(): void {
    this.api.stopDbUpdate(this.id).subscribe({
      next: res => { this.toasts.flash(res.message || 'Stopping.'); this.load(); },
      error: err => this.error.set(apiMessage(err, 'Could not stop.')),
    });
  }

  cell = cellLabel;
  tone = cellTone;
  time(v: string | null): string { return when(v); }
}
