import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { LegacyPlatformAdmin, PlatformConsoleApi, PlatformPermission, PlatformUser, SavePlatformUser, apiMessage, legacyAdminsToAdd, needsStepUp } from '../platform-api';
import { PlatformSessionService } from '../platform-session';
import { PlatformStepUpService } from '../platform-step-up';
import { ToastService } from '../../Services/toast-service';

interface PermissionGroup {
  name: string;
  items: PlatformPermission[];
}

/** Groups the permissions in the order the server sorts them. */
export function groupPermissions(list: PlatformPermission[]): PermissionGroup[] {
  const groups: PermissionGroup[] = [];
  for (const p of [...list].sort((a, b) => a.sortOrder - b.sortOrder)) {
    let g = groups.find(x => x.name === p.groupName);
    if (!g) groups.push(g = { name: p.groupName, items: [] });
    g.items.push(p);
  }
  return groups;
}

/** The form's checks before the API's own. Null when it can be saved. */
export function platformUserProblem(f: SavePlatformUser): string | null {
  if (!f.fullName.trim()) return 'Enter the name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return 'Enter a valid e-mail.';
  if (!f.isAdmin && f.permissions.length === 0) return 'Give at least one permission, or make the user an administrator.';
  return null;
}

/**
 * Platform users: the platform staff, what each may do, and their invitation. Saving needs
 * the step-up code. A new user gets an e-mail to set the password. The own account cannot
 * lose its administrator or active status, and one active administrator always remains
 * (the API refuses both too).
 */
@Component({
  selector: 'app-platform-users',
  standalone: true,
  imports: [FormsModule, DatePipe],
  templateUrl: './platform-users.html',
  styleUrl: './platform-users.scss',
})
export class PlatformUsersComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private session = inject(PlatformSessionService);
  private stepUp = inject(PlatformStepUpService);
  private toasts = inject(ToastService);

  users = signal<PlatformUser[]>([]);
  permissions = signal<PlatformPermission[]>([]);
  loading = signal(true);
  error = signal('');
  search = signal('');

  /** The user being added (id 0) or edited; null when the form is closed. */
  form = signal<SavePlatformUser | null>(null);
  saving = signal(false);
  formError = signal('');
  inviting = signal<number | null>(null);
  /** Administrators of the old Platform Admin, to add here (the move to the console). */
  private legacy = signal<LegacyPlatformAdmin[]>([]);
  readonly legacyToAdd = computed(() => legacyAdminsToAdd(this.legacy(), this.users()));

  readonly myId = computed(() => this.session.me()?.platformUserId ?? 0);
  readonly groups = computed(() => groupPermissions(this.permissions()));
  readonly shown = computed(() => {
    const q = this.search().trim().toLowerCase();
    return q ? this.users().filter(u => `${u.fullName} ${u.email} ${u.mobileNumber}`.toLowerCase().includes(q)) : this.users();
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.api.users().pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not load the platform users.'); return; }
        this.users.set(res.data.users ?? []);
        this.permissions.set(res.data.permissions ?? []);
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the platform users.')),
    });
    // a failure only hides the list of old administrators
    this.api.legacyAdmins().subscribe({
      next: res => this.legacy.set(res.success ? res.data ?? [] : []),
      error: () => this.legacy.set([]),
    });
  }

  /** Opens the form filled in from an administrator of the old Platform Admin; saving sends the invite. */
  addLegacy(a: LegacyPlatformAdmin): void {
    this.formError.set('');
    this.form.set({ platformUserId: 0, fullName: a.fullName, email: a.email, mobileNumber: a.mobileNumber || '', isAdmin: true, isActive: true, permissions: [] });
  }

  add(): void {
    this.formError.set('');
    this.form.set({ platformUserId: 0, fullName: '', email: '', mobileNumber: '', isAdmin: false, isActive: true, permissions: [] });
  }

  edit(u: PlatformUser): void {
    this.formError.set('');
    this.form.set({
      platformUserId: u.platformUserId, fullName: u.fullName, email: u.email, mobileNumber: u.mobileNumber,
      isAdmin: u.isAdmin, isActive: u.isActive, permissions: [...u.permissions],
    });
  }

  close(): void {
    if (!this.saving()) this.form.set(null);
  }

  patch(change: Partial<SavePlatformUser>): void {
    const f = this.form();
    if (f) this.form.set({ ...f, ...change });
  }

  isGranted(key: string): boolean {
    return this.form()?.permissions.includes(key) ?? false;
  }

  toggle(key: string, on: boolean): void {
    const f = this.form();
    if (!f) return;
    const set = new Set(f.permissions);
    if (on) set.add(key); else set.delete(key);
    this.patch({ permissions: [...set] });
  }

  toggleGroup(group: PermissionGroup, on: boolean): void {
    const f = this.form();
    if (!f) return;
    const set = new Set(f.permissions);
    group.items.forEach(p => on ? set.add(p.permissionKey) : set.delete(p.permissionKey));
    this.patch({ permissions: [...set] });
  }

  groupState(group: PermissionGroup): 'all' | 'some' | 'none' {
    const n = group.items.filter(p => this.isGranted(p.permissionKey)).length;
    return n === 0 ? 'none' : n === group.items.length ? 'all' : 'some';
  }

  async save(): Promise<void> {
    const f = this.form();
    if (!f || this.saving()) return;
    this.formError.set('');

    const problem = platformUserProblem(f);
    if (problem) { this.formError.set(problem); return; }

    if (!(await this.stepUp.ensure())) return;
    this.send({ ...f, fullName: f.fullName.trim(), email: f.email.trim(), mobileNumber: f.mobileNumber?.trim() || null,
                permissions: f.isAdmin ? [] : f.permissions }, true);
  }

  private send(body: SavePlatformUser, retryOnStepUp: boolean): void {
    this.saving.set(true);
    this.api.saveUser(body).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.formError.set(res.message || 'Could not save.'); return; }
        this.toasts.flash(res.message || 'Saved.');
        this.form.set(null);
        this.load();
      },
      error: async err => {
        if (needsStepUp(err) && retryOnStepUp) {
          this.stepUp.expired();
          if (await this.stepUp.ensure()) this.send(body, false);
          return;
        }
        this.formError.set(apiMessage(err, 'Could not save.'));
      },
    });
  }

  invite(u: PlatformUser): void {
    if (this.inviting() !== null) return;
    this.inviting.set(u.platformUserId);
    this.api.resendInvite(u.platformUserId).pipe(finalize(() => this.inviting.set(null))).subscribe({
      next: res => this.toasts.flash(res.message || (res.success ? 'Invitation sent.' : 'Could not send.'), res.success ? 'success' : 'error'),
      error: err => this.toasts.flash(apiMessage(err, 'Could not send the invitation.'), 'error'),
    });
  }

  permissionName(key: string): string {
    return this.permissions().find(p => p.permissionKey === key)?.name ?? key;
  }
}
