import { TestBed } from '@angular/core/testing';
import { DOCUMENT } from '@angular/common';
import { SHARE_IMAGE, SITE_URL, SeoService } from './seo-service';

describe('SeoService: the picture of a shared link', () => {
  const setUp = () => {
    TestBed.configureTestingModule({ providers: [{ provide: SITE_URL, useValue: 'https://jobs.encryptz.in' }] });
    const seo = TestBed.inject(SeoService);
    const head = TestBed.inject(DOCUMENT).head;
    const content = (selector: string) => head.querySelector(`meta[${selector}]`)?.getAttribute('content') ?? null;
    return { seo, content };
  };

  afterEach(() => TestBed.inject(SeoService).clear());

  it('a job page shows the share card as a large picture', () => {
    const { seo, content } = setUp();
    seo.set({ title: 'Accountant in Kochi', description: 'A job', path: '/jobs/12/accountant-kochi' });

    expect(content('property="og:image"')).toBe('https://jobs.encryptz.in/share-card.jpg');
    expect(content('property="og:image:type"')).toBe('image/jpeg');
    expect(content('property="og:image:width"')).toBe('1200');
    expect(content('property="og:image:height"')).toBe('630');
    expect(content('name="twitter:card"')).toBe('summary_large_image');
    expect(content('name="twitter:image"')).toBe('https://jobs.encryptz.in/share-card.jpg');
  });

  it('search engines keep the logo', () => {
    const { seo } = setUp();
    expect((seo.organization() as { logo: string }).logo).toBe('https://jobs.encryptz.in/logo.png');
    expect(SHARE_IMAGE.path).toBe('/share-card.jpg');
  });

  it('leaving the page removes the picture tags', () => {
    const { seo, content } = setUp();
    seo.set({ title: 'Accountant in Kochi', description: 'A job', path: '/jobs/12/accountant-kochi' });
    seo.clear();

    for (const key of ['og:image', 'og:image:type', 'og:image:width', 'og:image:height']) {
      expect(content(`property="${key}"`)).toBeNull();
    }
  });
});
