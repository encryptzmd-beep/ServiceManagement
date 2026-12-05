import { Injectable, inject, signal } from '@angular/core';
import { PlatformSessionService } from './platform-session';

/**
 * Before a sensitive action the console asks for a fresh e-mailed code:
 *   if (!(await this.stepUp.ensure())) return;   // cancelled
 * The dialog (<app-platform-step-up>, in the console shell) sends the code, checks it and
 * resolves true. A still-valid step-up resolves at once without asking.
 */
@Injectable({ providedIn: 'root' })
export class PlatformStepUpService {
  private session = inject(PlatformSessionService);

  /** Shown while a code is asked for. */
  readonly asking = signal(false);
  private waiting: ((ok: boolean) => void)[] = [];

  ensure(): Promise<boolean> {
    if (this.session.stepUpToken()) return Promise.resolve(true);
    return new Promise<boolean>(resolve => {
      this.waiting.push(resolve);
      this.asking.set(true);
    });
  }

  /** The server refused the step-up token: ask again next time. */
  expired(): void {
    this.session.forgetStepUp();
  }

  /** Called by the dialog. */
  finish(ok: boolean): void {
    this.asking.set(false);
    const all = this.waiting;
    this.waiting = [];
    all.forEach(resolve => resolve(ok));
  }
}
