import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { AdsInfo, PlatformConsoleApi, apiMessage } from '../platform-api';
import { ToastService } from '../../Services/toast-service';
import { ADS_ORIGIN, adsUrlProblem } from './notice-helpers';

/**
 * Ads (ads.manage): the page the ad slots load, on the separate ads address the app may frame.
 * Ads show only to tenants on a plan with "Show ads" (Plans and prices) and only once this
 * address is set; empty turns them off everywhere.
 */
@Component({
  selector: 'app-platform-ads',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './platform-ads.html',
  styleUrl: './notices.scss',
})
export class PlatformAdsComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private toasts = inject(ToastService);

  info = signal<AdsInfo | null>(null);
  frameUrl = signal('');
  loading = signal(true);
  error = signal('');
  saving = signal(false);
  formError = signal('');

  readonly origin = ADS_ORIGIN;

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.ads().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success || !res.data) { this.error.set(res.message || 'Could not load the ads settings.'); return; }
        this.info.set(res.data);
        this.frameUrl.set(res.data.frameUrl);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the ads settings.')),
    });
  }

  save(): void {
    if (this.saving()) return;
    const url = this.frameUrl().trim();
    const problem = adsUrlProblem(url);
    if (problem) { this.formError.set(problem); return; }
    this.formError.set('');
    this.saving.set(true);
    this.api.saveAds(url).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.formError.set(res.message || 'Could not save.'); return; }
        this.toasts.flash(res.message || (url ? 'Saved: ads show within 30 seconds.' : 'Saved: ads are off.'));
        this.load();
      },
      error: err => this.formError.set(apiMessage(err, 'Could not save.')),
    });
  }
}
