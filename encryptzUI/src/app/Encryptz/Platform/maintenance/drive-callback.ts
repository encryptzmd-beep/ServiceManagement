import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { PlatformConsoleApi, apiMessage } from '../platform-api';
import { DRIVE_CALLBACK } from './backups';

/**
 * Where Google sends the platform user back after "Connect Google Drive" (MainDB 82). Hands the code
 * to the API (which keeps the sign-in, encrypted), then goes back to Backups › Settings, where the new
 * recovery key is shown once. A refusal or an error is shown here with a way back.
 */
@Component({
  selector: 'app-platform-drive-callback',
  standalone: true,
  imports: [RouterLink],
  template: `
    <section class="mt">
      <header class="mt-head"><div><h1>Google Drive</h1><p>Connecting the account that holds the backup copies.</p></div></header>
      @if (error()) {
        <p class="mt-error" role="alert">{{ error() }}</p>
        <p class="mt-muted" style="margin-top:12px"><a class="mt-link" routerLink="/platform/backups">Back to Backups</a></p>
      } @else {
        <p class="mt-muted">Connecting Google Drive…</p>
      }
    </section>`,
  styleUrl: './maintenance.scss',
})
export class PlatformDriveCallbackComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  error = signal('');

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    const denied = q.get('error');
    const code = q.get('code') ?? '';
    const state = q.get('state') ?? '';
    if (denied) { this.error.set(denied === 'access_denied' ? 'Google Drive was not connected: access was not allowed on Google\'s page.' : 'Google refused: ' + denied); return; }
    if (!code || !state) { this.error.set('Google sent no sign-in back. Press Connect Google Drive again.'); return; }
    this.api.finishBackupDrive({ code, state, redirectUri: window.location.origin + DRIVE_CALLBACK }).subscribe({
      next: res => {
        if (!res.success || !res.data) { this.error.set(res.message || 'Google Drive could not be connected.'); return; }
        void this.router.navigate(['/platform/backups'], { replaceUrl: true, state: { driveConnected: res.data } });
      },
      error: err => this.error.set(apiMessage(err, 'Google Drive could not be connected.')),
    });
  }
}
