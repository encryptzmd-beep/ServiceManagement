import { describe, expect, it } from 'vitest';
import { ATTENTION_KEYS, SPLIT_KEYS, attentionItems, jobSplit, kpiCards, listSplit } from './attention';

const card = (key: string, value: number) => ({ key, label: key.toUpperCase(), value });
const all = (v: Record<string, number>) =>
  ['spare', 'total', 'new', 'inprogress', 'workcompleted', 'closed', 'sla', 'warranty', 'schedules', 'assignments', 'hold']
    .map(k => card(k, v[k] ?? 0));

describe('dashboard attention', () => {
  it('keeps only items that need attention', () => {
    const items = attentionItems(all({ sla: 3, new: 0, hold: 2, total: 50 }));
    expect(items.map(i => i.card.key)).toEqual(['sla', 'hold']);
    expect(items[0].card.value).toBe(3);
  });

  it('orders by urgency, most urgent first', () => {
    const items = attentionItems(all({ schedules: 6, spare: 4, hold: 2, new: 5, sla: 1 }));
    expect(items.map(i => i.card.key)).toEqual(['sla', 'new', 'hold', 'spare', 'schedules']);
    expect(items.map(i => i.tone)).toEqual(['red', 'orange', 'orange', 'amber', 'blue']);
    expect(items[1].hint).toBe('New, waiting for a technician');
  });

  it('is empty when all is clear', () => {
    expect(attentionItems(all({ total: 40, closed: 40 }))).toEqual([]);
  });

  it('the KPI tiles are the other cards, in their order', () => {
    expect(kpiCards(all({})).map(c => c.key)).toEqual(['total', 'inprogress', 'workcompleted', 'closed', 'warranty', 'assignments']);
    expect(ATTENTION_KEYS).toEqual(['sla', 'new', 'hold', 'spare', 'schedules']);
  });

  it('splits the active assignments by the job type of their ticket', () => {
    expect(listSplit([{ jobType: 'Service' }, { jobType: 'Installation' }, { jobType: 'Service' }])).toEqual({ service: 2, installation: 1 });
    expect(listSplit([])).toEqual({ service: 0, installation: 0 });
    // an API that does not send the job type yet: no split line
    expect(listSplit([{ jobType: 'Service' }, {}])).toBeUndefined();
  });

  it('splits Total, New, In Progress, Work Completed and Closed into service and installation tickets', () => {
    expect(SPLIT_KEYS).toEqual(['total', 'new', 'inprogress', 'workcompleted', 'closed']);
    expect(jobSplit({ installationCount: 2, serviceCount: 4 })).toEqual({ service: 4, installation: 2 });
    expect(jobSplit({ installationCount: 0, serviceCount: 0 })).toEqual({ service: 0, installation: 0 });
    // a company database without script 34 sends no counts: no split line
    expect(jobSplit({ installationCount: null, serviceCount: null })).toBeUndefined();
    expect(jobSplit({})).toBeUndefined();
    expect(jobSplit(null)).toBeUndefined();
  });
});
