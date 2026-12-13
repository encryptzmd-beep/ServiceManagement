import { describe, expect, it } from 'vitest';
import { stepIndex } from './picture-viewer';

describe('picture viewer', () => {
  it('steps through the pictures and wraps round', () => {
    expect(stepIndex(0, 1, 3)).toBe(1);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(0, 1, 1)).toBe(0);
    expect(stepIndex(0, 1, 0)).toBe(0);
  });
});
