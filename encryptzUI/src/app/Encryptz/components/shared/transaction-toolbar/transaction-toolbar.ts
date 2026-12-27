import { ChangeDetectionStrategy, Component, HostListener, computed, input, output } from '@angular/core';

export type TransactionMode = 'new' | 'view' | 'edit';

/**
 * The toolbar of a document screen (Sales Order, Quotation):
 * New · Edit (Discard while editing) · Save · Print · Cancel (void) · Previous · Next · Find.
 * The screen decides what is allowed; the toolbar only shows it and reports what was pressed.
 */
@Component({
  selector: 'app-transaction-toolbar',
  standalone: true,
  templateUrl: './transaction-toolbar.html',
  styleUrl: './transaction-toolbar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransactionToolbarComponent {
  mode = input<TransactionMode>('new');
  /** The document number, e.g. SO-0012. */
  label = input('');
  status = input('');
  /** The user may create documents of this kind. */
  canNew = input(true);
  canEdit = input(false);
  canSave = input(true);
  canCancel = input(false);
  /** The word of the edit button, e.g. "Revise" for a sent quotation. */
  editLabel = input('Edit');
  previousId = input<number | null>(null);
  nextId = input<number | null>(null);
  busy = input(false);
  /** Offer the PDF download of a saved document. */
  canPdf = input(false);
  pdfBusy = input(false);
  /** Finance screens: the Tally-style keys work and are shown on the buttons. Off elsewhere (no change for them). */
  keys = input(false);
  /** The word of the cancel button, e.g. "Deactivate". */
  cancelLabel = input('Cancel');
  /** The key of the cancel button (Alt+ a letter); Recurring uses Alt+X for Pause. */
  cancelKey = input('Alt+D');
  /** Print is offered (off on pages with nothing to print). */
  canPrint = input(true);
  /** Off on a page with nothing to find (Finance Closing Stock): the button is grey. */
  canFind = input(true);
  /** A small line above the label (Finance: the breadcrumb). */
  caption = input('');
  /** Discard is offered (off when nothing has changed). */
  canDiscard = input(true);
  /** Back to the list (Finance): shown first when on; Alt+← presses it. */
  canBack = input(false);
  /** The words of the Back tip, e.g. "Back to invoices". */
  backLabel = input("Back");

  newDoc = output<void>();
  edit = output<void>();
  discard = output<void>();
  save = output<void>();
  print = output<void>();
  downloadPdf = output<void>();
  cancelDoc = output<void>();
  previous = output<void>();
  next = output<void>();
  find = output<void>();
  back = output<void>();

  readonly saveOn = computed(() => !this.busy() && this.mode() !== 'view' && this.canSave());
  readonly editOn = computed(() => !this.busy() && this.canEdit());
  readonly printOn = computed(() => !this.busy() && this.canPrint() && this.mode() !== 'new');
  /** The PDF is of what is saved, so not while it is being changed. */
  readonly pdfOn = computed(() => !this.busy() && !this.pdfBusy() && this.mode() === 'view');
  readonly cancelOn = computed(() => !this.busy() && this.mode() === 'view' && this.canCancel());
  readonly previousOn = computed(() => !this.busy() && this.previousId() != null);
  readonly nextOn = computed(() => !this.busy() && this.nextId() != null);

  /** The key of each button, shown when keys() is on. */
  static readonly KEYS = { new: 'Alt+N', edit: 'Alt+E', save: 'Ctrl+A', print: 'Alt+P', cancel: 'Alt+D', previous: 'PgUp', next: 'PgDn', find: 'Ctrl+F', back: 'Alt+←' } as const;
  readonly k = TransactionToolbarComponent.KEYS;

  /** Title with the key, e.g. "Save (Ctrl+A)". */
  tip(text: string, key: keyof typeof TransactionToolbarComponent.KEYS): string {
    return this.keys() ? `${text} (${key === 'cancel' ? this.cancelKey() : TransactionToolbarComponent.KEYS[key]})` : text;
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (!this.keys() || this.busy() || e.defaultPrevented) return;
    const key = e.key.toLowerCase();
    const fire = (ok: boolean, run: () => void) => { e.preventDefault(); if (ok) run(); };
    if (e.ctrlKey && !e.altKey && key === 'a') return fire(this.saveOn(), () => this.save.emit());
    if (e.ctrlKey && !e.altKey && key === 'f' && this.canFind()) return fire(true, () => this.find.emit());
    if (e.altKey && !e.ctrlKey && e.key === 'ArrowLeft' && this.canBack()) return fire(true, () => this.back.emit());
    if (e.altKey && !e.ctrlKey) {
      if (key === 'n') return fire(this.canNew(), () => this.newDoc.emit());
      if (key === 'e') return fire(this.mode() === 'view' && this.editOn(), () => this.edit.emit());
      if (key === 'p') return fire(this.printOn(), () => this.print.emit());
      if (key === this.cancelKey().slice(-1).toLowerCase()) return fire(this.cancelOn(), () => this.cancelDoc.emit());
    }
    // PgUp / PgDn move between records, but not while typing in a field
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement | null)?.tagName ?? '');
    if (!typing && !e.ctrlKey && !e.altKey && key === 'pageup') return fire(this.previousOn(), () => this.previous.emit());
    if (!typing && !e.ctrlKey && !e.altKey && key === 'pagedown') return fire(this.nextOn(), () => this.next.emit());
  }
}
