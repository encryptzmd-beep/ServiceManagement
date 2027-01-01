import { TestBed } from '@angular/core/testing';
import { Component, NO_ERRORS_SCHEMA } from '@angular/core';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';
import { FINANCE_PIN_KEY, FinanceShellComponent } from './finance-shell-component';
import { FINANCE_MENU, financeGroupOf, pageOwnsKey } from './finance-menu';
import { Router } from '@angular/router';
import { DialogService } from '../../Services/dialog-service';
import { vi } from 'vitest';
import { FINANCE_THEME_ATTR, FINANCE_THEME_KEY, financeTheme, nextTheme } from './finance-theme';

@Component({ selector: 'app-header', standalone: true, template: '' }) class FakeHeader {}
@Component({ selector: 'app-footer', standalone: true, template: '' }) class FakeFooter {}
@Component({ selector: 'app-platform-notices', standalone: true, template: '' }) class FakeNotices {}

describe('FinanceShellComponent', () => {
  let rights: any = {};
  let waiting = 0;
  let saveTheme = vi.fn((t: string) => of({ success: true, message: '', data: t }));
  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [FinanceShellComponent], providers: [provideRouter([]),
      { provide: FinanceService, useValue: { me: () => of({ success: true, message: '', data: { userId: 1, isOwner: false, enabled: true, ...rights } }), saveTheme: (t: string) => saveTheme(t), approvalCount: () => of({ success: true, message: '', data: waiting }) } }] });
    TestBed.overrideComponent(FinanceShellComponent, {
      set: { imports: [FakeHeader, FakeFooter, FakeNotices], schemas: [NO_ERRORS_SCHEMA] },
    });
    const f = TestBed.createComponent(FinanceShellComponent);
    f.detectChanges();
    return f;
  };

  beforeEach(() => {
    localStorage.removeItem(FINANCE_PIN_KEY); localStorage.removeItem(FINANCE_THEME_KEY); rights = {}; waiting = 0;
    document.documentElement.removeAttribute(FINANCE_THEME_ATTR);
    saveTheme = vi.fn((t: string) => of({ success: true, message: '', data: t }));
  });

  it('shows how many vouchers wait for the person, on Audit and beside Approvals; nothing when none do', () => {
    let f = create();
    expect(f.nativeElement.querySelector('.wt')).toBeNull();
    waiting = 4; f = create();
    const el = f.nativeElement as HTMLElement, badge = el.querySelector('.rail .wt')!;
    expect(badge.textContent).toBe('4'); expect(badge.closest('.ri')!.textContent).toContain('Audit');
    f.componentInstance.openGroup(FINANCE_MENU.find(g => g.id === 'audit')!); f.detectChanges();
    expect([...el.querySelectorAll('.fly .fi')].find(a => a.querySelector('.wt'))!.textContent).toContain('Approvals');
  });

  it('starts collapsed: icons only, no sub-menu open', () => {
    const f = create();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.ri').length).toBe(FINANCE_MENU.length + 2);   // the groups, Theme and the pin
    expect(el.querySelector('.fin-side.pinned')).toBeNull();
    expect(el.querySelector('.fly')).toBeNull();
  });

  it('clicking an icon opens its sub-menu; Esc closes it', () => {
    const f = create();
    const el = f.nativeElement as HTMLElement;
    const settings = Array.from(el.querySelectorAll('.ri')).find(b => b.textContent?.includes('Settings')) as HTMLButtonElement;
    settings.click();
    f.detectChanges();
    expect(el.querySelector('.fly')!.textContent).toContain('Finance Settings');
    // pages not built yet are shown, not linked
    expect(el.querySelector('.fly .soon')!.textContent).toContain('Print Templates');
    expect(el.querySelector('.fly .fh')!.textContent).toContain('1 of 5 ready');
    expect(el.querySelectorAll('.fly a.fi').length).toBe(1);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    f.detectChanges();
    expect(el.querySelector('.fly')).toBeNull();
  });

  it('Ctrl+P presses the page\'s Print button instead of printing the screen', () => {
    const f = create();
    const el = f.nativeElement as HTMLElement;
    const btn = document.createElement('button');
    btn.setAttribute('data-tb', 'print');
    let pressed = 0;
    btn.addEventListener('click', () => pressed++);
    el.appendChild(btn);
    const ev = new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, cancelable: true });
    document.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(pressed).toBe(1);
  });

  it('↑ ↓ and the mouse wheel never change a number box; other boxes and handled keys are left alone', async () => {
    const f = create(), el = f.nativeElement as HTMLElement;
    document.body.appendChild(el);
    const add = (type: string) => { const i = document.createElement('input'); i.type = type; el.appendChild(i); return i; };
    const press = (i: HTMLElement, key: string) => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }); i.dispatchEvent(e); return e.defaultPrevented; };
    const amount = add('number'), date = add('date'), text = add('text');
    expect([press(amount, 'ArrowUp'), press(amount, 'ArrowDown'), press(amount, 'ArrowLeft'), press(amount, '5')]).toEqual([true, true, false, false]);
    expect([press(date, 'ArrowDown'), press(text, 'ArrowDown')]).toEqual([false, false]);
    const wheel = (i: HTMLElement) => { const e = new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }); i.dispatchEvent(e); return e.defaultPrevented; };
    amount.focus();
    expect(wheel(amount)).toBe(false);          // the page still scrolls
    expect(amount.readOnly).toBe(true);         // while the browser looks at the wheel
    await new Promise(r => setTimeout(r));
    expect(amount.readOnly).toBe(false);
    f.destroy();
    document.body.appendChild(amount); amount.focus(); wheel(amount);
    expect(amount.readOnly).toBe(false);        // only while Finance is open
    amount.remove(); el.remove();
  });

  it('» pins the full menu and remembers it', () => {
    const f = create();
    f.componentInstance.togglePin();
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('.fin-side.pinned')).not.toBeNull();
    expect(localStorage.getItem(FINANCE_PIN_KEY)).toBe('1');
    expect(create().componentInstance.pinned()).toBe(true);
  });

  it('shows the Audit Trail link only with View on it', () => {
    const audit = (f: any) => {
      f.componentInstance.toggleGroup(FINANCE_MENU.find(g => g.id === 'audit')!);
      f.detectChanges();
      return Array.from((f.nativeElement as HTMLElement).querySelectorAll('.fm a.ti')).some(a => a.textContent?.includes('Audit Trail'));
    };
    expect(audit(create())).toBe(false);
    rights = { auditTrail: { view: true, create: false, edit: false } };
    const f = create();
    expect(audit(f)).toBe(true);
    expect(financeGroupOf('/finance/audit/trail')).toBe('audit');
  });

  it('F7 opens a new journal with View on it; Alt+L stays with a voucher page (its line narration)', () => {
    rights = { journal: { view: true, create: true, edit: true } };
    const f = create();
    const router = TestBed.inject(Router);
    const go = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7', cancelable: true }));
    expect(go).toHaveBeenCalledWith('/finance/vouchers/journal?open=new');
    expect(pageOwnsKey('/finance/vouchers/journal?open=3', 'Alt+L')).toBe(true);
    expect(pageOwnsKey('/finance/gst/gstr2b?m=202612', 'Alt+I')).toBe(true);
    expect(['Alt+I', 'F4', 'F5', 'F6', 'Alt+B'].map(k => pageOwnsKey('/finance/banking/reconciliation?b=28', k))).toEqual([true, true, true, true, false]);
    expect(pageOwnsKey('/finance/masters/groups', 'Alt+L')).toBe(false);
    f.destroy();
  });

  it('Alt+F7 opens a new stock journal, only with View on it', () => {
    const go = vi.fn();
    const press = (r: any) => { rights = r; const f = create(); vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockImplementation(go as any); document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F7', altKey: true, cancelable: true })); f.destroy(); };
    press({ journal: { view: true, create: true, edit: true } });
    expect(go).not.toHaveBeenCalled();
    press({ stockJournal: { view: true, create: true, edit: true } });
    expect(go).toHaveBeenCalledWith('/finance/inventory/stock-journal?open=new');
  });

  it('Ctrl+F8 opens a new credit note and Ctrl+F9 a debit note, each only with View on it', () => {
    rights = { creditNote: { view: true, create: true, edit: true } };
    const f = create();
    const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F8', ctrlKey: true, cancelable: true }));
    expect(go).toHaveBeenCalledWith('/finance/vouchers/credit-note?open=new');
    go.mockClear();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F9', ctrlKey: true, cancelable: true }));
    expect(go).not.toHaveBeenCalled();
    f.destroy();
  });

  describe('open menu', () => {
    const pinned = () => { localStorage.setItem(FINANCE_PIN_KEY, '1'); const f = create(); return { f, el: f.nativeElement as HTMLElement }; };

    it('shows every group with a tile, the pages ready (or soon), sections, and Theme and Collapse at the foot', () => {
      const { el } = pinned();
      expect(el.querySelector('.fin-side.full')).not.toBeNull();
      const groups = Array.from(el.querySelectorAll('.fm .fg')) as HTMLElement[];
      expect(groups.length).toBe(FINANCE_MENU.length);
      expect(groups.every(g => !!g.querySelector('.tile'))).toBe(true);
      expect(groups.find(g => g.textContent?.includes('Inventory'))!.querySelector('.cnt')!.textContent!.trim()).toBe('soon');
      expect(groups.find(g => g.textContent?.includes('Settings'))!.querySelector('.cnt')!.textContent!.trim()).toBe('1');
      expect(Array.from(el.querySelectorAll('.fm-sec')).map(s => s.textContent!.trim())).toEqual(['Books', 'Reports & returns']);
      expect(el.querySelector('.fm-foot')!.textContent).toContain('Theme');
      expect(el.querySelector('.fm-foot .pin')!.textContent).toContain('Collapse');
      expect(el.querySelectorAll('.fm a.ti').length).toBe(0);   // no group open on a page outside the menu
    });

    it('a click opens a group: its pages with their keys and one "coming soon" line; a second click closes it', () => {
      const { f, el } = pinned();
      const settings = Array.from(el.querySelectorAll('.fm .fg')).find(g => g.textContent?.includes('Settings')) as HTMLButtonElement;
      settings.click(); f.detectChanges();
      expect(settings.classList).toContain('open');
      expect(Array.from(el.querySelectorAll('.fm a.ti')).map(a => a.textContent!.trim())).toEqual(['Finance Settings']);
      const more = el.querySelector('.fm .more') as HTMLElement;
      expect(more.textContent).toContain('4 more coming soon');
      expect(more.title).toContain('Print Templates');
      settings.click(); f.detectChanges();
      expect(el.querySelectorAll('.fm a.ti').length).toBe(0);
    });

    it('opens the group of the page you are on', async () => {
      rights = { journal: { view: true, create: true, edit: true } };
      const f = create();
      const router = TestBed.inject(Router);
      router.resetConfig([{ path: '**', component: FakeFooter }]);
      await router.navigateByUrl('/finance/vouchers/journal');
      expect(f.componentInstance.isOpen(FINANCE_MENU.find(g => g.id === 'vouchers')!)).toBe(true);
    });

    it('Find a page lists the pages found; Enter opens the first, Esc clears the words', () => {
      rights = { journal: { view: true, create: true, edit: true }, ledgerReport: { view: true, create: false, edit: false } };
      const { f, el } = pinned();
      const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      f.componentInstance.query.set('led');
      f.detectChanges();
      const found = Array.from(el.querySelectorAll('.fm-list > a.ti')).map(a => a.textContent!.trim());
      expect(found[0]).toContain('Ledgers');
      expect(found.some(x => x.includes('Ledger') && x.includes('Reports'))).toBe(true);
      expect(el.querySelectorAll('.fm .fg').length).toBe(0);
      const input = el.querySelector('.fm-find input') as HTMLInputElement;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      expect(go).toHaveBeenCalledWith('/finance/masters/ledgers');
      f.componentInstance.query.set('zzz'); f.detectChanges();
      expect(el.querySelector('.fm-none')!.textContent).toContain('No page called "zzz"');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
      expect(f.componentInstance.query()).toBe('');
      // pages without View on them are not found
      expect(f.componentInstance.found().length).toBe(0);
      f.componentInstance.query.set('audit trail');
      expect(f.componentInstance.found().length).toBe(0);
    });

    it('on a phone Find a page opens Search everything', () => {
      const w = window.innerWidth; (window as any).innerWidth = 390;
      try {
        const f = create(); f.componentInstance.drawerOpen.set(true); f.detectChanges();
        ((f.nativeElement as HTMLElement).querySelector('.fm-find input') as HTMLInputElement).click();
        expect(f.componentInstance.searchOpen()).toBe(true); expect(f.componentInstance.drawerOpen()).toBe(false);
      } finally { (window as any).innerWidth = w; }
    });
  });

  describe('Search everything', () => {
    const open = () => {
      const f = create(), router = TestBed.inject(Router);
      router.resetConfig([{ path: '**', component: FakeFooter }]);
      const ev = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, cancelable: true });
      document.dispatchEvent(ev); f.detectChanges();
      return { f, router, ev, el: f.nativeElement as HTMLElement, ask: vi.spyOn(TestBed.inject(DialogService), 'confirm') };
    };

    it('Ctrl+K opens it over the page, and not over a question', () => {
      const { f, ev, el } = open();
      expect(ev.defaultPrevented).toBe(true); expect(el.querySelector('app-finance-search')).not.toBeNull(); expect(el.querySelector('.fin-side.full')).toBeNull();
      f.componentInstance.closeSearch(); f.detectChanges(); expect(el.querySelector('app-finance-search')).toBeNull();
      TestBed.inject(DialogService).confirm('Sure?'); f.componentInstance.openSearch(); expect(f.componentInstance.searchOpen()).toBe(false);
    });

    it('goes to what was found; something unsaved asks first', async () => {
      const { f, router, ask } = open(), c = f.componentInstance;
      let dirty = true; c.setPage({ dirty: () => dirty });
      ask.mockResolvedValueOnce(false);
      await c.goFound({ path: '/finance/vouchers/receipt', query: { open: 4 } });
      expect(router.url).toBe('/'); expect(c.searchOpen()).toBe(true);
      ask.mockResolvedValueOnce(true);
      await c.goFound({ path: '/finance/vouchers/receipt', query: { open: 4 } });
      expect(router.url).toBe('/finance/vouchers/receipt?open=4'); expect(c.searchOpen()).toBe(false); expect(c.outletOn()).toBe(true);
      dirty = false; ask.mockClear(); c.openSearch();
      await c.goFound({ path: '/finance/vouchers/receipt', query: { open: 5 } });
      expect(ask).not.toHaveBeenCalled(); expect(c.outletOn()).toBe(false);          // the same page: made new
      await new Promise(r => setTimeout(r)); expect(c.outletOn()).toBe(true);
    });

    it('a master without dirty() asks while its Save can be pressed', async () => {
      const { f, el, ask } = open(); ask.mockResolvedValue(false); f.componentInstance.setPage({});
      const save = document.createElement('button'); save.dataset['tb'] = 'save'; el.querySelector('.fin-main')!.appendChild(save);
      await f.componentInstance.goFound({ path: '/finance/reports/ledger' }); expect(ask).toHaveBeenCalledTimes(1);
      save.disabled = true; await f.componentInstance.goFound({ path: '/finance/reports/ledger' }); expect(ask).toHaveBeenCalledTimes(1);
    });
  });

  it('knows the group of a page', () => {
    expect(financeGroupOf('/finance/settings/general')).toBe('settings');
    expect(financeGroupOf('/finance/gateway')).toBe('gateway');
    // Alt+G opens the Gateway, but not where the page uses it itself
    expect(['/finance/masters/ledgers?open=12', '/finance/vouchers/purchase-order?open=4', '/finance/masters/items'].every(p => pageOwnsKey(p, 'Alt+G'))).toBe(true);
    expect(['/finance/reports/daybook', '/finance/vouchers/purchase', '/finance/vouchers/goods-received'].some(p => pageOwnsKey(p, 'Alt+G'))).toBe(false);
    expect(financeGroupOf('/finance/unknown')).toBeNull();
  });

  describe('theme chooser', () => {
    const themeButton = (el: HTMLElement) => el.querySelector('.ri.theme') as HTMLButtonElement;

    it('starts with Navy and sets it on the page', () => {
      create();
      expect(document.documentElement.getAttribute(FINANCE_THEME_ATTR)).toBe('navy');
    });

    it('opens with four themes, the chosen one ticked', () => {
      const f = create();
      const el = f.nativeElement as HTMLElement;
      themeButton(el).click();
      f.detectChanges();
      const ops = Array.from(el.querySelectorAll('.tp-op')) as HTMLElement[];
      expect(ops.map(o => o.dataset['theme'])).toEqual(['navy', 'teal', 'light', 'dark']);
      expect(el.querySelector('.tp-op.on')!.textContent).toContain('Navy');
    });

    it('a click changes the look at once, keeps it against the person and on this device', () => {
      const f = create();
      const el = f.nativeElement as HTMLElement;
      themeButton(el).click();
      f.detectChanges();
      (el.querySelector('.tp-op[data-theme="dark"]') as HTMLButtonElement).click();
      f.detectChanges();
      expect(document.documentElement.getAttribute(FINANCE_THEME_ATTR)).toBe('dark');
      expect(saveTheme).toHaveBeenCalledWith('dark');
      expect(localStorage.getItem(FINANCE_THEME_KEY)).toBe('dark');
      expect(el.querySelector('.tp-op.on')!.textContent).toContain('Dark');
    });

    it('choosing the theme already on saves nothing', () => {
      const f = create();
      const el = f.nativeElement as HTMLElement;
      themeButton(el).click();
      f.detectChanges();
      (el.querySelector('.tp-op[data-theme="navy"]') as HTMLButtonElement).click();
      expect(saveTheme).not.toHaveBeenCalled();
    });

    it("the person's theme from the server wins over this device's copy", () => {
      localStorage.setItem(FINANCE_THEME_KEY, 'teal');
      rights = { theme: 'light' };
      create();
      expect(document.documentElement.getAttribute(FINANCE_THEME_ATTR)).toBe('light');
      expect(localStorage.getItem(FINANCE_THEME_KEY)).toBe('light');
    });

    it('arrow keys move through the themes; Esc closes', () => {
      const f = create();
      const el = f.nativeElement as HTMLElement;
      themeButton(el).click();
      f.detectChanges();
      el.querySelector('.tp')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      f.detectChanges();
      expect(document.documentElement.getAttribute(FINANCE_THEME_ATTR)).toBe('teal');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      f.detectChanges();
      expect(el.querySelector('.tp')).toBeNull();
    });

    it('leaving Finance takes the theme off the page', () => {
      const f = create();
      f.destroy();
      expect(document.documentElement.hasAttribute(FINANCE_THEME_ATTR)).toBe(false);
    });

    it('an unknown value shows Navy; the keys go round', () => {
      expect(financeTheme('pink')).toBe('navy');
      expect(financeTheme(' DARK ')).toBe('dark');
      expect(nextTheme('dark', 1)).toBe('navy');
      expect(nextTheme('navy', -1)).toBe('dark');
    });
  });
});
