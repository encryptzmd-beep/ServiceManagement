import { placeList } from './float-list.directive';

describe('placeList (picker list outside a sideways-scrolling box)', () => {
  function make(rect: Partial<DOMRect>): HTMLElement {
    const cell = document.createElement('td');
    const input = document.createElement('input');
    input.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}), ...rect }) as DOMRect;
    const list = document.createElement('div');
    cell.append(input, list);
    return list;
  }

  it('opens fixed under the input, at least 460px wide', () => {
    const list = make({ left: 245, top: 405, bottom: 431, width: 470 });
    placeList(list, 1568, 733);
    expect(list.style.position).toBe('fixed');
    expect(list.style.top).toBe('435px');
    expect(list.style.left).toBe('245px');
    expect(list.style.width).toBe('470px');
    expect(list.style.maxHeight).toBe('290px');
  });

  it('opens above when there is no room below', () => {
    const list = make({ left: 245, top: 640, bottom: 666, width: 300 });
    placeList(list, 1568, 733);
    expect(list.style.top).toBe('auto');
    expect(list.style.bottom).toBe('97px');
    expect(list.style.width).toBe('460px');
  });

  it('stays inside a 390px phone screen', () => {
    const list = make({ left: 200, top: 300, bottom: 330, width: 150 });
    placeList(list, 390, 800);
    expect(list.style.width).toBe('374px');
    expect(list.style.left).toBe('8px');
  });

  it('under a button when the list has no input next to it (the GST rate box), as narrow as the list asks', () => {
    const cell = document.createElement('div'), button = document.createElement('button'), list = document.createElement('div');
    button.getBoundingClientRect = () => ({ left: 700, top: 463, right: 780, bottom: 495, width: 80, height: 32, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    list.dataset['min'] = '330';
    cell.append(button, list);
    placeList(list, 1484, 950);
    expect(list.style.top).toBe('499px');
    expect(list.style.width).toBe('330px');
  });

  it('in a dialog moved with a transform the place counts from the dialog', () => {
    const list = make({ left: 355, top: 151, bottom: 187, width: 473 }), dialog = document.createElement('div');
    dialog.style.transform = 'translateX(-50%)';
    dialog.getBoundingClientRect = () => ({ left: 337, top: 76, right: 1097, bottom: 260 }) as DOMRect;
    dialog.append(list.parentElement!);
    document.body.append(dialog);
    placeList(list, 1440, 950);
    dialog.remove();
    expect([list.style.left, list.style.top]).toEqual(['18px', '115px']);
  });
});
