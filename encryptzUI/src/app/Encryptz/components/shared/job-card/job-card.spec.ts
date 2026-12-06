import { JobCard, buildJobCardPdf, cardDate, cardTime, customerAddress, jobCardFileName, jobCardMessage, jobCardSections, pdfText, visitWhen, warrantyText } from './job-card';
import { whatsAppNumber } from './job-card-service';

const card = (over: Partial<JobCard> = {}): JobCard => ({
  assignmentId: 41, complaintId: 12, complaintNumber: 'CMP-0012',
  subject: 'Treadmill belt slipping', description: 'Belt slips above 8 km/h', natureOfJob: 'Repair', priority: 'High',
  slaDeadline: '2026-11-29T18:00:00', complaintDate: '2026-11-26T10:15:00',
  scheduledDate: '2026-11-28T00:00:00', startTime: '14:30:00', endTime: '16:00:00', estimatedDuration: 90,
  notes: 'Carry a spare belt', assignmentRole: 'Primary',
  technicianName: 'Arjun Menon', technicianMobile: '98470 12345',
  customerName: 'Anil Kumar', customerMobile: '9846012345', customerAddress: 'TC 12/345, MG Road', landmark: 'St. Mary School',
  city: 'Kochi', state: 'Kerala', pinCode: '682016', latitude: 9.9312, longitude: 76.2673,
  productName: 'Treadmill T-10C', brand: 'Felix', model: 'T-10C', serialNumber: 'TM10C-0042',
  purchaseDate: '2026-03-10T00:00:00', warrantyExpiryDate: '2027-03-10T00:00:00',
  team: [
    { assignmentId: 41, technicianName: 'Arjun Menon', technicianMobile: '98470 12345', assignmentRole: 'Primary' },
    { assignmentId: 42, technicianName: 'Rahul Das', technicianMobile: '98460 54321', assignmentRole: 'Supporting' },
  ],
  ...over,
});

describe('job card', () => {
  const installation = (): JobCard => card({
    natureOfJob: 'Installation',
    subject: 'New Installation - Hamster 1.35 Ton HL18NG SAHYADRI 2026 (+1 more)',
    description: 'Installation of products despatched against bill INV-20261206-0004 (despatch DSP-20261206-0001, 06-Dec-2026).\n'
      + 'Hamster 1.35 Ton HL18NG SAHYADRI 2026 SAHYADRI | SN: AUTO-1 | Warranty 60 months till 06-Dec-2031\n'
      + 'Remarks: Call before coming',
    warrantyExpiryDate: '2031-12-06T00:00:00',
    products: [
      { productName: 'Hamster 1.35 Ton HL18NG SAHYADRI 2026', brand: 'Hamster', model: 'SAHYADRI', qty: 1, serialNumbers: 'AUTO-1' },
      { productName: 'Hamster 1.85 Ton HL25NG SAMUDRA 2026', brand: 'Hamster', model: 'SAMUDRA', qty: 2, serialNumbers: 'AUTO-2, AUTO-3' },
    ],
  });

  it('an installation lists every product with its quantity, without warranty or "+1 more"', () => {
    const sections = jobCardSections(installation());
    const products = sections.find(s => s.title === 'Products')!;
    expect(products.rows.map(r => r.value)).toEqual([
      'Hamster 1.35 Ton HL18NG SAHYADRI 2026 (Hamster / SAHYADRI) - Qty 1 - SN: AUTO-1',
      'Hamster 1.85 Ton HL25NG SAMUDRA 2026 (Hamster / SAMUDRA) - Qty 2 - SN: AUTO-2, AUTO-3',
    ]);
    const all = JSON.stringify(sections);
    expect(all).not.toContain('more)');
    expect(all).not.toMatch(/warranty/i);
    const ticket = sections.find(s => s.title === 'Ticket')!;
    expect(ticket.rows.find(r => r.label === 'Subject')!.value).toBe('New Installation');
    expect(ticket.rows.find(r => r.label === 'Description')!.value).toBe('Remarks: Call before coming');
    expect(jobCardMessage(installation())).toContain('- Hamster 1.85 Ton HL25NG SAMUDRA 2026 (Hamster / SAMUDRA) - Qty 2');
  });

  it('without the product list (script 42 not run) the products are read from the despatch lines of the ticket', () => {
    const c = card({
      natureOfJob: 'Installation', products: [],
      subject: 'New Installation - Hamster 2 Ton _ 5 Star (+1 more)',
      description: 'Installation of products despatched against bill INV-20261202-0015 (despatch DSP-20261202-0009, 02-Dec-2026).\n'
        + 'Hamster 2 Ton _ 5 Star H104 | SN: IDU-H104-8821 / ODU-H104-5530 | Warranty 12 months till 02-Dec-2027\n'
        + 'Hamster 2 Ton _ 5 Star H104 | SN: IDU-H104-8822 | Warranty 12 months till 02-Dec-2027',
    });
    const sections = jobCardSections(c);
    expect(sections.find(s => s.title === 'Products')!.rows.map(r => r.value)).toEqual([
      'Hamster 2 Ton _ 5 Star H104 - Qty 2 - SN: IDU-H104-8821 / ODU-H104-5530, IDU-H104-8822',
    ]);
    const all = JSON.stringify(sections);
    expect(all).not.toContain('more)');
    expect(all).not.toMatch(/warranty/i);
    expect(sections.find(s => s.title === 'Ticket')!.rows.find(r => r.label === 'Subject')!.value).toBe('New Installation');
    expect(jobCardFileName(c)).toBe('Anil Kumar_Installation_CMP-0012.pdf');
  });

  it('an installation shows the delivery address and the billing address apart', () => {
    const c = { ...installation(), deliveryAddress: 'Site 4, Kakkanad Infopark Phase 2, Kochi 682042', billingAddress: 'TC 12/345, MG Road, Kochi, Kerala, 682016' };
    const rows = jobCardSections(c).find(s => s.title === 'Customer')!.rows;
    expect(rows.find(r => r.label === 'Delivery address')!.value).toBe('Site 4, Kakkanad Infopark Phase 2, Kochi 682042');
    expect(rows.find(r => r.label === 'Billing address')!.value).toBe('TC 12/345, MG Road, Kochi, Kerala, 682016');
    expect(rows.find(r => r.label === 'Address')).toBeUndefined();
    expect(jobCardMessage(c)).toContain('Address: Site 4, Kakkanad Infopark Phase 2, Kochi 682042');
    // the same address twice is shown once
    const same = jobCardSections({ ...c, billingAddress: c.deliveryAddress }).find(s => s.title === 'Customer')!.rows;
    expect(same.find(r => r.label === 'Billing address')).toBeUndefined();
  });

  it('a service job goes to the ticket address and shows where the unit was delivered', () => {
    const c = card({ deliveryAddress: 'Godown 2, Aluva', billingAddress: 'TC 12/345, MG Road' });
    const sections = jobCardSections(c);
    expect(sections.find(s => s.title === 'Customer')!.rows.find(r => r.label === 'Address')!.value).toContain('TC 12/345, MG Road');
    expect(sections.find(s => s.title === 'Product')!.rows.find(r => r.label === 'Delivered to')!.value).toBe('Godown 2, Aluva');
  });

  it('a service job keeps its one product and warranty', () => {
    const sections = jobCardSections(card());
    expect(sections.find(s => s.title === 'Product')!.rows.some(r => r.label === 'Warranty')).toBe(true);
    expect(sections.find(s => s.title === 'Products')).toBeUndefined();
  });

  it('shows dates and times as the technician reads them', () => {
    expect(cardDate('2026-11-28T00:00:00')).toBe('28 Nov 2026');
    expect(cardTime('14:30:00')).toBe('02:30 PM');
    expect(cardTime('09:05')).toBe('09:05 AM');
    expect(visitWhen(card())).toBe('28 Nov 2026, 02:30 PM - 04:00 PM');
    expect(visitWhen(card({ startTime: null, timeSlot: 'morning' }))).toBe('28 Nov 2026, Morning (9 AM - 12 PM)');
  });

  it('tells in or out of warranty on the visit day', () => {
    expect(warrantyText(card())).toBe('In warranty (till 10 Mar 2027)');
    expect(warrantyText(card({ warrantyExpiryDate: '2026-11-01T00:00:00' }))).toBe('Out of warranty (till 1 Nov 2026)');
  });

  it('carries the job, the team, the customer and the product, and leaves blanks out', () => {
    const sections = jobCardSections(card({ customerEmail: null }));
    expect(sections.map(s => s.title)).toEqual(['Visit', 'Technicians', 'Customer', 'Product', 'Ticket']);
    const all = sections.flatMap(s => s.rows.map(r => `${r.label}: ${r.value}`));
    expect(all).toContain('Supporting: Rahul Das · 98460 54321');
    expect(all).toContain('Address: TC 12/345, MG Road, Near St. Mary School, Kochi, Kerala, 682016');
    expect(all).toContain('Serial number: TM10C-0042');
    expect(all).toContain('Instructions: Carry a spare belt');
    expect(all.some(r => r.startsWith('Email'))).toBe(false);
  });

  it('writes the address once, when the location address holds the city and the landmark says Near', () => {
    expect(customerAddress(card({
      customerAddress: '14 Temple Road, Edappally, Kochi, Kerala, 682024', landmark: 'Near Lulu Mall',
      city: 'Kochi', state: 'Kerala', pinCode: '682024',
    }))).toBe('14 Temple Road, Edappally, Kochi, Kerala, 682024, Near Lulu Mall');
  });

  it('names the file and the message after the job', () => {
    expect(jobCardFileName(card())).toBe('Anil Kumar_Service_CMP-0012.pdf');
    expect(jobCardFileName(card({ natureOfJob: 'Installation' }))).toBe('Anil Kumar_Installation_CMP-0012.pdf');
    expect(jobCardFileName(installation())).toBe('Anil Kumar_Installation_CMP-0012.pdf');
    expect(jobCardFileName(card({ customerName: 'A/B Traders' }))).toBe('A-B Traders_Service_CMP-0012.pdf');
    expect(jobCardFileName(card({ customerName: null }))).toBe('Service_CMP-0012.pdf');
    const text = jobCardMessage(card());
    expect(text).toContain('Job card CMP-0012 for Arjun Menon');
    expect(text).toContain('Map: https://www.google.com/maps?q=9.9312,76.2673');
  });

  it('keeps to characters the PDF font can print', () => {
    expect(pdfText('₹ 1,200 – paid')).toBe('Rs. 1,200 - paid');
  });

  it('draws an A4 PDF with the job and the boxes to fill in', async () => {
    const pdf = await buildJobCardPdf(card(), { name: 'Felix Fitness', address: 'Kaloor, Kochi', phone: '0484 2345678' },
      new Date(2026, 10, 27, 9, 30), false);
    const raw = pdf.output();
    expect(pdf.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    for (const t of ['JOB CARD', 'CMP-0012', 'Anil Kumar', 'TM10C-0042', 'Work done', 'Parts used / replaced', 'Technician signature'])
      expect(raw).toContain(t);
  });

  it('dials the technician on WhatsApp with the country code', () => {
    expect(whatsAppNumber('98470 12345')).toBe('919847012345');
    expect(whatsAppNumber('+91 98470 12345')).toBe('919847012345');
    expect(whatsAppNumber('098470 12345')).toBe('919847012345');
    expect(whatsAppNumber('12345')).toBe('');
  });
});
