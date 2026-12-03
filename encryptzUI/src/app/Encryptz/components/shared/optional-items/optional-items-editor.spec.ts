import { TestBed } from '@angular/core/testing';
import { OptionalItemsEditorComponent, optionalItemRows, optionalItemsProblem, optionalItemsText } from './optional-items-editor';

describe('additional parts', () => {
  it('reads and writes Description | Price | Quantity, one part per line', () => {
    const text = 'Outdoor Stand 1 Ton | 1200 | 1 Nos\nCopper Piping | 1800 | 2 Mtr';
    expect(optionalItemRows(text)).toEqual([
      { description: 'Outdoor Stand 1 Ton', price: '1200', qty: '1 Nos' },
      { description: 'Copper Piping', price: '1800', qty: '2 Mtr' },
    ]);
    expect(optionalItemsText(optionalItemRows(text))).toBe(text);
  });

  it('keeps a bar or a line break typed in a box from splitting the part', () => {
    expect(optionalItemsText([{ description: 'Stand | big\nand wide', price: '1,200', qty: '' }])).toBe('Stand big and wide | 1,200');
  });

  it('drops a row with neither a description nor a price', () => {
    expect(optionalItemsText([{ description: '', price: '', qty: '1 Nos' }, { description: 'Stand', price: '500', qty: '1 Nos' }]))
      .toBe('Stand | 500 | 1 Nos');
  });

  it('asks for the description and the price of each part', () => {
    expect(optionalItemsProblem('')).toBeNull();
    expect(optionalItemsProblem('Stand | 500 | 1 Nos')).toBeNull();
    expect(optionalItemsProblem(' | 500')).toBe('Additional part 1 needs a description');
    expect(optionalItemsProblem('Stand | 500\nPipe | abc')).toBe('Additional part 2 needs a price');
  });

  describe('the editor', () => {
    const create = (value: string, disabled = false) => {
      const f = TestBed.createComponent(OptionalItemsEditorComponent);
      f.componentRef.setInput('value', value);
      f.componentRef.setInput('disabled', disabled);
      f.detectChanges();
      return f;
    };

    it('shows a row per part with its amount', () => {
      const el = create('Copper Piping | 1800 | 2 Mtr').nativeElement as HTMLElement;
      expect(el.querySelectorAll('.oi-row').length).toBe(1);
      expect((el.querySelector('.oi-desc') as HTMLInputElement).value).toBe('Copper Piping');
      expect(el.querySelector('.oi-row .oi-amt')!.textContent).toContain('3,600.00');
    });

    it('adds, changes and removes a part', () => {
      const f = create('');
      const c = f.componentInstance;
      c.add();
      c.change(0, 'description', 'Outdoor Stand');
      c.change(0, 'price', '1200');
      expect(c.value()).toBe('Outdoor Stand | 1200 | 1 Nos');
      c.remove(0);
      expect(c.value()).toBe('');
    });

    it('cannot be changed when the quotation is not being edited', () => {
      const el = create('Stand | 500 | 1 Nos', true).nativeElement as HTMLElement;
      expect((el.querySelector('.oi-desc') as HTMLInputElement).disabled).toBe(true);
      expect(el.querySelector('.oi-add')).toBeNull();
      expect(el.querySelector('.oi-remove')).toBeNull();
    });
  });
});
