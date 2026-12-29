import { financePrintHtml, letterheadHtml, printSeller, screenToBlocks } from './finance-print';

const who = { name: 'Login Tenant', address: 'Koratty', phone: '0480 1', printedBy: 'Leo Joseph', printedAt: new Date(2026, 11, 18, 17, 42) };
const doc = {
  title: 'Ledgers', subtitle: 'Type: Parties',
  blocks: [{ kind: 'table' as const, columns: [{ title: 'Ledger' }, { title: 'Balance', right: true }],
    rows: [{ cells: ['Kerala <Electricals>', '45,000.00 Cr'] }, { cls: 'total', cells: ['1 ledger · Total', '45,000.00 Cr'] }] }],
};

describe('Finance print frame', () => {
  it('prints a QR block only from a data:image picture, with its caption escaped', () => {
    const ok = financePrintHtml({ title: 'T', blocks: [{ kind: 'qr', image: 'data:image/png;base64,AAAA', text: 'Pay <now>' }] }, {}, who);
    expect(ok).toContain('<div class="qr"><img src="data:image/png;base64,AAAA"');
    expect(ok).toContain('Pay &lt;now&gt;');
    const bad = financePrintHtml({ title: 'T', blocks: [{ kind: 'qr', image: 'javascript:alert(1)', text: 'x' }] }, {}, who);
    expect(bad).not.toContain('javascript:');
  });
  it('frames the content in the letterhead from Settings › Print and a footer on every page', () => {
    const html = financePrintHtml(doc, {
      'Print.CompanyName': 'ZELOVA TECHNOLOGIES', 'Print.CompanyGSTIN': '32AABCZ1234F1ZT', 'Print.CompanyAddress': 'Infopark\nKoratty',
      'Print.CompanyEmail': 'accounts@zelova.in',
    }, who);
    expect(html).toContain('ZELOVA TECHNOLOGIES');
    expect(html).toContain('GSTIN <b>32AABCZ1234F1ZT</b>');
    expect(html).toContain('Infopark, Koratty');
    expect(html).toContain('<thead><tr><td><div class="lh">');      // the letterhead repeats on each page
    expect(html).toContain('counter(page)');
    expect(html).toContain('Printed by Leo Joseph · 18-12-2026 17:42');
    expect(html).toContain('Kerala &lt;Electricals&gt;');           // text is escaped, never HTML
    expect(html).toContain('<tr class="total">');
    expect(html).not.toContain('<script');
  });

  it('uses the login tenant when Settings › Print is blank, and the header image when chosen', () => {
    expect(letterheadHtml({}, who)).toContain('Login Tenant');
    expect(letterheadHtml({}, who)).toContain('class="logo txt">LT<');
    const img = letterheadHtml({ 'Print.HeaderMode': 'image', 'Print.HeaderImage': 'data:image/png;base64,AAA' }, who);
    expect(img).toContain('class="banner" src="data:image/png;base64,AAA"');
    expect(letterheadHtml({ 'Print.HeaderMode': 'image', 'Print.HeaderImage': 'javascript:alert(1)' }, who)).not.toContain('javascript');
  });

  it('shows the legal name, address and GSTIN of the branch that sells, never those of another branch', () => {
    const tenant = { 'Print.CompanyName': 'ZELOVA', 'Print.CompanyAddress': 'Koratty', 'Print.CompanyGSTIN': '32AABCZ1234F1ZT' };
    const kovai = letterheadHtml({ ...tenant, 'Branch.Name': 'Coimbatore', 'Branch.LegalName': 'Zelova Technologies Pvt Ltd', 'Branch.Address': 'Avinashi Road', 'Branch.GSTIN': '33AABCZ1234F1ZR', 'Branch.HeadOffice': '0' }, who);
    expect(kovai).toContain('Zelova Technologies Pvt Ltd');
    expect(kovai).toContain('Coimbatore · Avinashi Road');
    expect(kovai).toContain('GSTIN <b>33AABCZ1234F1ZR</b>');
    expect(kovai).not.toContain('Koratty');
    // nothing filled in for a branch: its name only; the head office takes Settings › Print
    expect(printSeller({ ...tenant, 'Branch.Name': 'Aluva', 'Branch.HeadOffice': '0' }, who)).toEqual({ name: 'ZELOVA', branch: 'Aluva', address: '', gstin: '' });
    expect(printSeller({ ...tenant, 'Branch.Name': 'Koratty', 'Branch.HeadOffice': '1' }, who)).toEqual({ name: 'ZELOVA', branch: 'Koratty', address: 'Koratty', gstin: '32AABCZ1234F1ZT' });
    expect(printSeller({ ...tenant, 'Branch.Name': 'Koratty', 'Branch.HeadOffice': '1', 'Branch.Unregistered': '1' }, who).gstin).toBe('');
    const img = letterheadHtml({ 'Print.HeaderMode': 'image', 'Print.HeaderImage': 'data:image/png;base64,AAA', 'Branch.Name': 'Aluva', 'Branch.GSTIN': '32AABCZ1234F1ZT' }, who);
    expect(img).toContain('<div class="band">Aluva · GSTIN 32AABCZ1234F1ZT</div>');
  });

  it('reads a settings screen into fields and tables, never its HTML', () => {
    const root = document.createElement('div');
    root.innerHTML = `
      <div class="card"><h3>Numbers and dates</h3>
        <div><label class="f">Quantity decimals</label><span class="seg"><button>2</button><button class="on">3</button></span></div>
        <div><label class="f">Books start date *</label><input value="2026-04-01"></div>
        <div><label class="f">Finance</label><select><option>Off</option><option selected>On</option></select></div>
        <button>Save</button>
        <table><thead><tr><th>Year</th><th>From</th></tr></thead><tbody><tr><td>2026-27</td><td>01-04-2026</td></tr></tbody></table>
      </div>`;
    const blocks = screenToBlocks(root);
    expect(blocks[0]).toEqual({ kind: 'fields', heading: 'Numbers and dates', fields: [
      ['Quantity decimals', '3'], ['Books start date', '2026-04-01'], ['Finance', 'On']] });
    expect(blocks[1]).toEqual({ kind: 'table', heading: undefined, columns: [{ title: 'Year' }, { title: 'From' }], rows: [{ cells: ['2026-27', '01-04-2026'] }] });
  });
});

describe('print tables', () => {
  it('never break an amount or a date over two lines', () => {
    const html = financePrintHtml({ title: 'T', blocks: [{ kind: 'table', columns: [{ title: 'Date' }, { title: 'Party' }, { title: 'Value', right: true }],
      rows: [{ cells: ['23-12-2026', 'Anand Hardware Stores', '1,84,977.86'] }] }] }, {}, { printedBy: 'Nisha', printedAt: new Date() });
    expect(html).toContain('<td class="nw">23-12-2026</td>');
    expect(html).toContain('<td>Anand Hardware Stores</td>');
    expect(html).toContain('<td class="r">1,84,977.86</td>');
    expect(html).toContain('table.data td.r, table.data td.nw { white-space: nowrap; }');
  });
});
