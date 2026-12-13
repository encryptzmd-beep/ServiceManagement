import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { DbScriptDetail, PlatformConsoleApi, SaveDbScript, apiMessage } from '../platform-api';
import { ToastService } from '../../Services/toast-service';
import { DialogService } from '../../Services/dialog-service';
import { draftProblem, hasNumber } from './script-helpers';

const EMPTY: SaveDbScript = { scriptId: 0, scriptKey: '', title: '', description: null, body: '', runOrder: 0, rowVer: null };

/** The form has changes that are not saved yet (what Cancel asks about). */
export function draftChanged(saved: Pick<SaveDbScript, 'title' | 'description' | 'body'> | null, form: SaveDbScript): boolean {
  const s = saved ?? EMPTY;
  return s.title.trim() !== form.title.trim() || (s.description ?? '').trim() !== (form.description ?? '').trim() || s.body !== form.body;
}

/**
 * New script and Edit draft, as a popup over the page (2026-12-13). A draft has no number: it gets the
 * next one when it is published (MainDB 80). Closing with unsaved changes asks first; a click on the
 * backdrop does not close it, so a script being written is never lost by accident.
 */
@Component({
  selector: 'app-script-editor',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './script-editor.html',
  styleUrls: ['../billing/billing.scss', './scripts.scss', './script-editor.scss'],
})
export class ScriptEditorComponent implements OnInit {
  private api = inject(PlatformConsoleApi);
  private toasts = inject(ToastService);
  private dialog = inject(DialogService);

  /** 0 = a new script. */
  readonly scriptId = input(0);
  /** Saved: the script's id. */
  readonly saved = output<number>();
  readonly deleted = output<number>();
  readonly closed = output<void>();

  detail = signal<DbScriptDetail | null>(null);
  form = signal<SaveDbScript>({ ...EMPTY });
  loading = signal(false);
  saving = signal(false);
  error = signal('');

  readonly isNew = computed(() => this.scriptId() === 0);
  readonly numbered = computed(() => hasNumber(this.form().runOrder));
  readonly changed = computed(() => draftChanged(this.detail(), this.form()));

  ngOnInit(): void {
    if (this.isNew()) return;
    this.loading.set(true);
    this.api.dbScript(this.scriptId()).pipe(finalize(() => this.loading.set(false))).subscribe({
      next: res => {
        if (!res.success || !res.data) { this.error.set(res.message || 'The script was not found.'); return; }
        const d = res.data;
        if (d.status !== 'Draft') { this.error.set('Only a draft can be changed. A published script is never changed: a fix is a new script.'); return; }
        this.detail.set(d);
        this.form.set({ scriptId: d.scriptId, scriptKey: d.scriptKey, title: d.title, description: d.description, body: d.body, runOrder: d.runOrder, rowVer: d.rowVer });
      },
      error: err => this.error.set(apiMessage(err, 'Could not load the script.')),
    });
  }

  set(change: Partial<SaveDbScript>): void { this.form.set({ ...this.form(), ...change }); }

  save(): void {
    if (this.saving() || this.loading()) return;
    if (!this.isNew() && !this.detail()) return;
    const f = this.form();
    const body: SaveDbScript = { ...f, title: f.title.trim(), description: f.description?.trim() || null };
    const problem = draftProblem(body);
    if (problem) { this.error.set(problem); return; }
    this.error.set('');
    this.saving.set(true);
    this.api.saveDbScript(body).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not save.'); return; }
        this.toasts.flash(res.message || 'Saved.');
        this.saved.emit(res.data || this.scriptId());
      },
      error: err => this.error.set(apiMessage(err, 'Could not save.')),
    });
  }

  async remove(): Promise<void> {
    const d = this.detail();
    if (!d || this.saving()) return;
    const ok = await this.dialog.confirm({
      title: 'Delete this draft?', kind: 'danger', okText: 'Delete draft', cancelText: 'Cancel',
      message: `"${d.title}" and its test runs are deleted. This cannot be undone.`,
    });
    if (!ok) return;
    this.saving.set(true);
    this.api.deleteDbScript(d.scriptId, d.rowVer).pipe(finalize(() => this.saving.set(false))).subscribe({
      next: res => {
        if (!res.success) { this.error.set(res.message || 'Could not delete.'); return; }
        this.toasts.flash(res.message || 'Draft deleted.');
        this.deleted.emit(d.scriptId);
      },
      error: err => this.error.set(apiMessage(err, 'Could not delete.')),
    });
  }

  /** Cancel, the close button and Escape: unsaved changes are asked about first. */
  async close(): Promise<void> {
    if (this.saving()) return;
    if (this.changed()) {
      const ok = await this.dialog.confirm({
        title: 'Discard the changes?', kind: 'warning', okText: 'Discard', cancelText: 'Keep writing',
        message: 'What you wrote here is not saved.',
      });
      if (!ok) return;
    }
    this.closed.emit();
  }
}
