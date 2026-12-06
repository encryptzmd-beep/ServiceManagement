import { Component, ElementRef, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { apiMessage } from '../platform-api';

/**
 * The "confirm it is you" box of the console: when a sensitive action asks for it, a code is
 * e-mailed at once and the user types it. Placed once in the console shell.
 */
@Component({
  selector: 'app-platform-step-up',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './platform-step-up.html',
  styleUrl: './platform-step-up.scss',
})
export class PlatformStepUpComponent {
  readonly stepUp = inject(PlatformStepUpService);
  private session = inject(PlatformSessionService);

  private input = viewChild<ElementRef<HTMLInputElement>>('codeInput');

  code = '';
  sending = signal(false);
  checking = signal(false);
  sentTo = signal('');
  error = signal('');

  constructor() {
    effect(() => {
      if (this.stepUp.asking()) untracked(() => this.start());
    });
  }

  private start(): void {
    this.code = '';
    this.error.set('');
    this.sentTo.set('');
    this.send();
  }

  send(): void {
    this.sending.set(true);
    this.error.set('');
    this.session.sendStepUp().pipe(finalize(() => this.sending.set(false))).subscribe({
      next: res => {
        if (res.success) { this.sentTo.set(res.data); setTimeout(() => this.input()?.nativeElement.focus()); }
        else this.error.set(res.message || 'Could not send the code.');
      },
      error: err => this.error.set(apiMessage(err, 'Could not send the code.')),
    });
  }

  confirm(): void {
    const code = this.code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(code)) { this.error.set('Enter the 6-digit code from the e-mail.'); return; }

    this.checking.set(true);
    this.error.set('');
    this.session.verifyStepUp(code).pipe(finalize(() => this.checking.set(false))).subscribe({
      next: res => res.success ? this.stepUp.finish(true) : this.error.set(res.message || 'The code is not right.'),
      error: err => this.error.set(apiMessage(err, 'Could not check the code.')),
    });
  }

  cancel(): void {
    this.stepUp.finish(false);
  }
}
