import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output, signal, viewChild, AfterViewInit } from '@angular/core';
import { ApiService } from '../../../Services/API/api-service';
import { normalizeMobile } from '../sales-input-rules';

/** A technician just added here; the page that opened it picks them in its list. */
export interface QuickAddedTechnician {
  profileId: number;
  fullName: string;
  mobileNumber: string;
}

/**
 * "New technician" on top of another form (e.g. Assign Technician): the form below stays open with
 * everything typed in it. Without an email the technician gets no login, and the back office
 * updates their jobs (37_Technician_Without_Login.sql).
 */
@Component({
  selector: 'app-technician-quick-add',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tq-overlay" (click)="$event.stopPropagation()">
      <div class="tq-box" role="dialog" aria-modal="true" aria-labelledby="tq-title" (keydown.escape)="cancel()">
        <div class="tq-head">
          <h4 id="tq-title">New Technician</h4>
          <button type="button" class="tq-close" aria-label="Close" (click)="cancel()" [disabled]="saving()">
            <span class="material-icons" aria-hidden="true">close</span>
          </button>
        </div>
        <div class="tq-body">
          <label class="tq-field">Full name *
            <input #nameBox type="text" maxlength="150" autocomplete="off" [value]="fullName()" (input)="fullName.set(val($event))" />
          </label>
          <label class="tq-field">Mobile number *
            <input type="tel" inputmode="tel" maxlength="16" autocomplete="off" placeholder="10-digit mobile"
              [value]="mobile()" (input)="mobile.set(val($event))" />
          </label>
          <label class="tq-field">Specialization *
            <input type="text" maxlength="100" placeholder="AC Installation, Electrical..." [value]="specialization()" (input)="specialization.set(val($event))" />
          </label>
          <label class="tq-field"><span>Email <span class="tq-opt">(for login)</span></span>
            <input type="email" autocomplete="off" placeholder="tech@company.com" [value]="email()" (input)="email.set(val($event))" />
          </label>
          <p class="tq-note">
            @if (email().trim()) {
              The technician signs in with this email. It must be a registered user; otherwise a verification link is sent first.
            } @else {
              No email: the technician cannot sign in. You assign their jobs and update the status and photos from the ticket.
            }
          </p>
          @if (error()) { <p class="tq-error" role="alert">{{ error() }}</p> }
        </div>
        <div class="tq-foot">
          <button type="button" class="tq-btn" (click)="cancel()" [disabled]="saving()">Cancel</button>
          <button type="button" class="tq-btn primary" (click)="save()" [disabled]="saving()">
            {{ saving() ? 'Adding…' : 'Add technician' }}
          </button>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .tq-overlay {
      position: fixed; inset: 0; z-index: 2100;
      display: flex; align-items: center; justify-content: center; padding: 16px;
      background: rgba(15, 23, 42, 0.45);
    }
    .tq-box {
      width: min(440px, 100%); max-height: calc(100vh - 32px); overflow-y: auto;
      display: flex; flex-direction: column; border-radius: 12px; background: #fff;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.22);
    }
    .tq-head {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 14px 18px; border-bottom: 1px solid #e2e8f0;
      h4 { margin: 0; font-size: 16px; font-weight: 600; color: #1a2332; }
    }
    .tq-close {
      width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center;
      border: none; border-radius: 6px; background: none; color: #64748b; cursor: pointer;
      &:hover { background: #f1f5f9; }
    }
    .tq-body { display: flex; flex-direction: column; gap: 12px; padding: 16px 18px; }
    .tq-field {
      display: flex; flex-direction: column; gap: 5px;
      font-size: 12px; font-weight: 600; color: #5a6a7e;
      input {
        min-height: 40px; padding: 8px 12px; border: 1px solid #d8e0ea; border-radius: 9px;
        font: inherit; font-size: 14px; font-weight: 400; color: #1a2332;
        &:focus { outline: none; border-color: #4a7ab5; box-shadow: 0 0 0 3px rgba(74, 122, 181, 0.12); }
      }
    }
    .tq-opt { font-weight: 500; color: #94a3b8; }
    .tq-note { margin: 0; padding: 9px 11px; border-radius: 8px; background: #eef3f8; color: #1B4A7A; font-size: 12.5px; line-height: 1.4; }
    .tq-error { margin: 0; font-size: 12.5px; color: #b42318; }
    .tq-foot { display: flex; justify-content: flex-end; gap: 10px; padding: 12px 18px; border-top: 1px solid #e2e8f0; }
    .tq-btn {
      min-height: 40px; padding: 0 16px; border: 1px solid #e2e8f0; border-radius: 9px;
      background: #f5f7fa; color: #334155; font: inherit; font-size: 13.5px; font-weight: 500; cursor: pointer;
      &.primary { background: #1b4a7a; border-color: #1b4a7a; color: #fff; }
      &:disabled { opacity: 0.6; cursor: not-allowed; }
    }
    @media (max-width: 480px) {
      .tq-foot { flex-direction: column-reverse; }
      .tq-btn { width: 100%; }
    }
  `],
})
export class TechnicianQuickAddComponent implements AfterViewInit {
  private api = inject(ApiService);

  /** A name typed in the search of the page, to start with. */
  readonly initialName = input('');
  readonly added = output<QuickAddedTechnician>();
  readonly closed = output<void>();

  readonly fullName = signal('');
  readonly mobile = signal('');
  readonly specialization = signal('');
  readonly email = signal('');
  readonly saving = signal(false);
  readonly error = signal('');
  private nameBox = viewChild<ElementRef<HTMLInputElement>>('nameBox');

  ngAfterViewInit(): void {
    if (this.initialName()) this.fullName.set(this.initialName());
    this.nameBox()?.nativeElement.focus();
  }

  val(event: Event): string {
    this.error.set('');
    return (event.target as HTMLInputElement).value;
  }

  cancel(): void {
    if (!this.saving()) this.closed.emit();
  }

  save(): void {
    if (this.saving()) return;
    const fullName = this.fullName().trim();
    const specialization = this.specialization().trim();
    const email = this.email().trim();
    const mobile = normalizeMobile(this.mobile());
    if (!fullName) { this.error.set('Enter the name of the technician'); return; }
    if (!mobile) { this.error.set("Enter the technician's 10-digit mobile number"); return; }
    if (!specialization) { this.error.set('Enter the specialization'); return; }

    this.saving.set(true);
    this.error.set('');
    this.api.createTechnician({
      fullName, mobileNumber: mobile, specialization, email: email || undefined,
      experienceYears: 0, maxDailyAssignments: 5,
    }).subscribe({
      next: r => {
        this.saving.set(false);
        if (!r?.success || !r.data) { this.error.set(r?.message || 'The technician could not be added'); return; }
        this.added.emit({ profileId: r.data, fullName, mobileNumber: mobile });
      },
      error: e => {
        this.saving.set(false);
        this.error.set(e?.error?.message || 'The technician could not be added');
      },
    });
  }
}
