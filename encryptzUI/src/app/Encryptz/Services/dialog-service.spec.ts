import { DialogService } from './dialog-service';

describe('DialogService', () => {
  it('prompt gives the typed text, trimmed, or null when cancelled', async () => {
    const d = new DialogService();
    const p1 = d.prompt({ message: 'Why is it rejected?', label: 'Reason' });
    expect(d.state()?.mode).toBe('prompt');
    d.setValue('  Not our customer  ');
    d.close(true);
    expect(await p1).toBe('Not our customer');

    const p2 = d.prompt('Why?');
    d.setValue('typed');
    d.close(false);
    expect(await p2).toBeNull();
  });

  it('shows one box at a time: the next waits in the queue', async () => {
    const d = new DialogService();
    const a = d.confirm('First?');
    const b = d.confirm('Second?');
    expect(d.state()?.message).toBe('First?');
    d.close(true);
    expect(d.state()?.message).toBe('Second?');
    d.close(false);
    expect(await a).toBe(true);
    expect(await b).toBe(false);
  });
});
