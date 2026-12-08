import { adFrameSrc } from '../components/ad-slot-component/ad-slot-component';
import { adsFor, isAdsUrl } from './company-notice-service';

describe('company notices: ads', () => {
  const ent = { adModules: ['SERVICE'], adsFrameUrl: 'https://ads.encryptz.in/slot.html' };

  it('shows an ad only for a module whose plan has ads, once the ads page is set', () => {
    expect(adsFor(ent, 'service')).toBe(true);
    expect(adsFor(ent, 'CRM')).toBe(false);
    expect(adsFor({ ...ent, adsFrameUrl: '' }, 'SERVICE')).toBe(false);
    expect(adsFor({ adModules: [], adsFrameUrl: ent.adsFrameUrl }, 'SERVICE')).toBe(false);   // Unassigned: none
    expect(adsFor(null, 'SERVICE')).toBe(false);
  });

  it('frames only the ads address, and sends it only the place and the module', () => {
    expect(isAdsUrl('https://ads.encryptz.in.evil.example.invalid/x')).toBe(false);
    expect(isAdsUrl('https://ads.encryptz.in/x')).toBe(true);
    expect(adFrameSrc('https://example.invalid/slot.html', 'list', 'SERVICE')).toBeNull();
    expect(adFrameSrc('https://ads.encryptz.in/slot.html', 'dashboard', 'service')).toBe('https://ads.encryptz.in/slot.html?place=dashboard&module=SERVICE');
  });
});
