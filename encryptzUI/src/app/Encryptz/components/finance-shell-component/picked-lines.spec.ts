import { PickedLines } from './picked-lines';

describe('PickedLines (late item defaults fill only what the user has not changed)', () => {
  const line = () => ({ itemId: 5, rate: 0, unitId: 1 as number | null });

  it('an untouched line takes the unit and the rate', () => {
    const p = new PickedLines(); const l = line();
    p.mark(l);
    expect(p.take(l, 5)).toEqual({ unit: true, rate: true });
  });

  it('a typed rate (0 too) and a changed unit stay', () => {
    const p = new PickedLines(); const l = line();
    p.mark(l);
    p.rateTyped(l);
    l.unitId = 2;
    expect(p.take(l, 5)).toEqual({ unit: false, rate: false });
    const m = line(); p.mark(m); m.rate = 99;
    expect(p.take(m, 5).rate).toBe(false);
  });

  it('a line with a rate from before the pick keeps it', () => {
    const p = new PickedLines(); const l = { ...line(), rate: 150 };
    p.mark(l);
    expect(p.take(l, 5)).toEqual({ unit: true, rate: false });
  });

  it('another item picked since, a line never marked, or a mark used up takes nothing', () => {
    const p = new PickedLines(); const l = line();
    p.mark(l);
    l.itemId = 6;
    expect(p.take(l, 5)).toEqual({ unit: false, rate: false });
    expect(p.take(line(), 5)).toEqual({ unit: false, rate: false });
    const m = line(); p.mark(m); p.take(m, 5);
    expect(p.take(m, 5)).toEqual({ unit: false, rate: false });
  });
});
