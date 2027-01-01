import { Injectable, signal } from '@angular/core';

export type DialogKind = 'info' | 'success' | 'warning' | 'danger';

export interface DialogOptions {
  /** heading; defaults by kind */
  title?: string;
  message: string;
  kind?: DialogKind;
  /** label of the primary button */
  okText?: string;
  /** label of the secondary button; used by confirm() and prompt() */
  cancelText?: string;
}

export interface PromptOptions extends DialogOptions {
  /** the text box: its label, hint and starting value */
  label?: string;
  placeholder?: string;
  value?: string;
  /** OK stays off until something is typed */
  required?: boolean;
  maxLength?: number;
}

interface DialogState extends PromptOptions {
  mode: 'alert' | 'confirm' | 'prompt';
  resolve: (value: boolean) => void;
}

/**
 * In-app replacement for the browser's alert() / confirm() / prompt() boxes (never use the browser's: a test fails on them).
 *   await this.dialog.confirm({ message: 'Delete this bill?', kind: 'danger', okText: 'Delete' })
 *   this.dialog.alert('Saved');                          // fire-and-forget
 *   this.dialog.alert({ message: 'Failed', kind: 'danger' })
 *   const reason = await this.dialog.prompt({ message: 'Why is it rejected?', label: 'Reason' });   // null = cancelled
 * The box itself is <app-dialog>, placed once in the root template.
 */
@Injectable({ providedIn: 'root' })
export class DialogService {
  readonly state = signal<DialogState | null>(null);
  private queue: DialogState[] = [];

  confirm(options: DialogOptions | string): Promise<boolean> {
    const o = typeof options === 'string' ? { message: options } : options;
    return new Promise<boolean>(resolve => this.push({ kind: 'warning', okText: 'Yes', cancelText: 'No', ...o, mode: 'confirm', resolve }));
  }

  alert(options: DialogOptions | string): Promise<void> {
    const o = typeof options === 'string' ? { message: options } : options;
    return new Promise<void>(resolve => this.push({ kind: 'info', okText: 'OK', ...o, mode: 'alert', resolve: () => resolve() }));
  }

  /** A box with a text box: the text typed (trimmed), or null when cancelled. */
  prompt(options: PromptOptions | string): Promise<string | null> {
    const o = typeof options === 'string' ? { message: options } : options;
    return new Promise<string | null>(resolve => {
      const st: DialogState = { kind: 'info', okText: 'OK', cancelText: 'Cancel', ...o, value: o.value ?? '', mode: 'prompt',
        resolve: ok => resolve(ok ? (st.value ?? '').trim() : null) };
      this.push(st);
    });
  }

  /** The prompt's text box, as it is typed. */
  setValue(v: string): void { const c = this.state(); if (c) c.value = v; }

  /** called by the component */
  close(result: boolean): void {
    const current = this.state();
    if (!current) return;
    this.state.set(null);
    current.resolve(result);
    const next = this.queue.shift();
    if (next) this.state.set(next);
  }

  private push(s: DialogState): void {
    if (this.state()) this.queue.push(s);
    else this.state.set(s);
  }
}
