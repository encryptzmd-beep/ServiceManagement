// Encryptz/Auth/google-sign-in.ts
import { Injectable, NgZone, inject } from '@angular/core';

/** The part of Google Identity Services (accounts.google.com/gsi/client) this app uses. */
interface GoogleIdApi {
  initialize(config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    ux_mode?: 'popup' | 'redirect';
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
}

declare global {
  interface Window { google?: { accounts?: { id?: GoogleIdApi } } }
}

const SCRIPT_URL = 'https://accounts.google.com/gsi/client';

/**
 * "Continue with Google": loads Google's script once, on demand (only where the button is shown,
 * only when Platform console › Settings › GoogleClientId is set), and draws Google's own button.
 * The credential (a Google ID token) is checked by the API, never trusted here.
 */
@Injectable({ providedIn: 'root' })
export class GoogleSignInService {
  private zone = inject(NgZone);
  private loading?: Promise<GoogleIdApi>;

  private load(): Promise<GoogleIdApi> {
    if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
    this.loading ??= new Promise<GoogleIdApi>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.onload = () => window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error('Google sign-in did not load'));
      script.onerror = () => { this.loading = undefined; reject(new Error('Google sign-in could not be loaded')); };
      document.head.appendChild(script);
    });
    return this.loading;
  }

  /**
   * Draws the Google button in host; onCredential gets the ID token after the person picks an account.
   * Resolves false when Google's script cannot be loaded (blocked, offline).
   */
  async renderButton(host: HTMLElement, clientId: string, onCredential: (credential: string) => void,
                     text: 'continue_with' | 'signin_with' | 'signup_with' = 'continue_with'): Promise<boolean> {
    try {
      const id = await this.load();
      id.initialize({
        client_id: clientId,
        ux_mode: 'popup',
        auto_select: false,
        cancel_on_tap_outside: true,
        callback: res => this.zone.run(() => { if (res.credential) onCredential(res.credential); }),
      });
      host.innerHTML = '';
      id.renderButton(host, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        shape: 'rectangular',
        text,
        logo_alignment: 'center',
        width: Math.max(200, Math.min(400, Math.floor(host.clientWidth || 320))),
      });
      return true;
    } catch {
      return false;
    }
  }
}
