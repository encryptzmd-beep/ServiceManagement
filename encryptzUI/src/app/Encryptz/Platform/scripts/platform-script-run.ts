import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DbScriptRunDetail, PlatformConsoleApi, apiMessage } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { ToastService } from '../../Services/toast-service';
import { duration, modeLabel, runActive, targetClass, when } from './script-helpers';
import { DialogService } from '../../Services/dialog-service';

/** How often an unfinished run is read again. */
export const RUN_REFRESH_MS = 2000;

/**
 * One run of a script (/platform/scripts/runs/:runId): each company database and how it went.
 * While the run is queued or running the page reads it again every two seconds. Stop finishes the
 * databases already started and starts no more.
 */
@Component({
  selector: 'app-platform-script-run',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './platform-script-run.html',
  styleUrls: ['../billing/billing.scss', './scripts.scss'],
})
export class PlatformScriptRunComponent implements OnInit {
  private ask = inject(DialogService);
  private api = inject(PlatformConsoleApi);
  private route = inject(ActivatedRoute);
  private toasts = inject(ToastService);
  readonly session = inject(PlatformSessionService);

  runId = 0;
  run = signal<DbScriptRunDetail | null>(null);
  loading = signal(true);
  error = signal('');
  stopping = signal(false);
  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly canStop = computed(() => { this.session.me(); return this.session.has('scripts.run'); });
  readonly active = computed(() => runActive(this.run()?.status));

  constructor() {
    inject(DestroyRef).onDestroy(() => this.clear());
  }

  ngOnInit(): void {
    this.route.paramMap.subscribe(p => {
      this.runId = Number(p.get('runId')) || 0;
      this.run.set(null);
      this.loading.set(true);
      this.load();
    });
  }

  load(): void {
    this.clear();
    this.api.dbScriptRun(this.runId).subscribe({
      next: res => {
        this.loading.set(false);
        if (!res.success || !res.data) { this.error.set(res.message || 'The run was not found.'); return; }
        this.error.set('');
        this.run.set(res.data);
        if (runActive(res.data.status)) this.timer = setTimeout(() => this.load(), RUN_REFRESH_MS);
      },
      error: err => {
        this.loading.set(false);
        this.error.set(apiMessage(err, 'Could not load the run.'));
        this.timer = setTimeout(() => this.load(), RUN_REFRESH_MS * 5);
      },
    });
  }

  async stop(): Promise<void> {
    if (this.stopping() || !(await this.ask.confirm('Stop this run? Databases already started finish; no new one starts.'))) return;
    this.stopping.set(true);
    this.api.stopDbScriptRun(this.runId).subscribe({
      next: res => {
        this.stopping.set(false);
        if (!res.success) { this.error.set(res.message || 'Could not stop.'); return; }
        this.toasts.flash(res.message || 'Stopping.');
        this.load();
      },
      error: err => { this.stopping.set(false); this.error.set(apiMessage(err, 'Could not stop.')); },
    });
  }

  private clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  mode(m: string): string { return modeLabel(m); }
  badge(status: string | null): string { return 'bl-badge ' + targetClass(status); }
  time(v: string | null): string { return when(v); }
  took(ms: number | null): string { return duration(ms); }
}
