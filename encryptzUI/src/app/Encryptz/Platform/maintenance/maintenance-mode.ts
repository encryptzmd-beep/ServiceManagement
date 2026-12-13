import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Observable, finalize } from 'rxjs';
import { MaintenanceInfo, PlatformConsoleApi, apiMessage } from '../platform-api';
import { ApiResult } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';
import { sendWithCode } from '../tenants/tenant-helpers';
import { when } from '../notices/notice-helpers';
import { TenantPickerComponent } from '../tenants/tenant-picker';
import { PAUSE_CHOICES, PauseChoice, choiceOf, modeOf, pauseState } from './maintenance-helpers';

/**
 * Maintenance mode (Databases, settings.manage), split from "Maintenance and backups" on 2026-12-13.
 * A strip says what is paused now; three cards choose who is paused (nobody, every tenant, chosen
 * tenants: the tenant list shows only with that choice). Every change asks for the e-mailed code.
 */
@Component({
  selector: 'app-maintenance-mode',
  standalone: true,
  imports: [FormsModule, RouterLink, TenantPickerComponent],
  templateUrl: './maintenance-mode.html',
  styleUrl: './maintenance.scss',
})
export class MaintenanceModeComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);

  readonly choices = PAUSE_CHOICES;
  info = signal<MaintenanceInfo | null>(null);
  loading = signal(true);
  error = signal('');
  saving = signal(false);
  formError = signal('');

  choice = signal<PauseChoice>('Nobody');
  message = signal('');

  readonly state = computed(() => { const i = this.info(); return i ? pauseState(i, when) : null; });
  /** The form differs from what is saved. */
  readonly changed = computed(() => {
    const i = this.info();
    return !!i && (this.choice() !== choiceOf(i.mode, i.scope) || this.message().trim() !== i.message);
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.maintenance().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success || !res.data) { this.error.set(res.message || 'Could not load maintenance mode.'); return; }
        this.info.set(res.data);
        this.choice.set(choiceOf(res.data.mode, res.data.scope));
        this.message.set(res.data.message);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load maintenance mode.')),
    });
  }

  save(): void {
    const i = this.info();
    if (!i) return;
    if (this.message().length > 400) { this.formError.set('The message is up to 400 characters.'); return; }
    if (this.choice() === 'Chosen' && !i.companies.length) { this.formError.set('Add at least one tenant first.'); return; }
    const m = modeOf(this.choice(), i.scope);
    this.send(() => this.api.saveMaintenance({ ...m, message: this.message().trim() }));
  }

  /** The red strip's button: saving resumes for everyone, the chosen list and the message are kept. */
  turnOff(): void {
    const i = this.info();
    if (!i) return;
    this.send(() => this.api.saveMaintenance({ mode: 'Off', scope: i.scope, message: i.message }));
  }

  setCompany(companyId: number, on: boolean): void {
    if (on && this.isChosen(companyId)) return;
    this.send(() => this.api.setMaintenanceCompany(companyId, on));
  }

  isChosen(companyId: number): boolean { return !!this.info()?.companies.some(c => c.companyId === companyId); }

  private send(call: () => Observable<ApiResult<number>>): void {
    if (this.saving()) return;
    this.formError.set('');
    void sendWithCode(this.stepUp, call, {
      ok: res => { this.toasts.flash(res.message || 'Saved.'); this.load(); },
      fail: message => this.formError.set(message),
      busy: b => this.saving.set(b),
    });
  }
}
