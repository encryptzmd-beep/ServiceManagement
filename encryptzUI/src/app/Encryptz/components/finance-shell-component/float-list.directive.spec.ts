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
});
