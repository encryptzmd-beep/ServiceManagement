import { describe, expect, it } from 'vitest';
import { downloadName } from './sales-documents';

describe('sales documents: the name a download is saved under', () => {
  it('keeps the name the file was attached with', () => {
    expect(downloadName('INV-2026-0147 Rahul Traders.pdf')).toBe('INV-2026-0147 Rahul Traders.pdf');
    expect(downloadName('Bill.PDF')).toBe('Bill.PDF');
  });

  it('adds .pdf when the name has none', () => {
    expect(downloadName('Delivery note 12')).toBe('Delivery note 12.pdf');
  });

  it('replaces characters a file name cannot hold', () => {
    expect(downloadName('SO/12:final?.pdf')).toBe('SO_12_final_.pdf');
    expect(downloadName('a\\b.pdf')).toBe('a_b.pdf');
  });

  it('never saves without a name', () => {
    expect(downloadName('')).toBe('document.pdf');
    expect(downloadName(null)).toBe('document.pdf');
    expect(downloadName('   ')).toBe('document.pdf');
  });
});
