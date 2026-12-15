import { DOCUMENT } from '@angular/common';
import { Injectable, InjectionToken, inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';

/**
 * The public address of the site (https://www.example.com, no slash at the end), for canonical
 * links and the addresses in JSON-LD. In the browser it is where the page is; the page server
 * takes SITE_URL, else the address the request came to (app.config.server.ts).
 */
export const SITE_URL = new InjectionToken<string>('SITE_URL', {
  providedIn: 'root',
  factory: () => inject(DOCUMENT).location?.origin ?? '',
});

export const SITE_NAME = 'Encryptz Jobs';

/** The picture a shared link shows (public/share-card.jpg). The logo stays for search engines (organization()). */
export const SHARE_IMAGE = { path: '/share-card.jpg', width: 1200, height: 630 } as const;

export interface SeoPage {
  title: string;
  description: string;
  /** The address of the page relative to the site ("/jobs/12/accountant-kochi"). */
  path: string;
  /** false: search engines must not index the page (a job that is gone). */
  index?: boolean;
  /** schema.org data for the page, written as JSON-LD. */
  jsonLd?: object | object[];
}

/**
 * Title, description, canonical address, Open Graph / Twitter cards and JSON-LD of a public
 * page. The page server writes them into the HTML, so search engines and link previews
 * (WhatsApp, LinkedIn) see them without running the app.
 */
@Injectable({ providedIn: 'root' })
export class SeoService {
  private title = inject(Title);
  private meta = inject(Meta);
  private doc = inject(DOCUMENT);
  private site = inject(SITE_URL).replace(/\/+$/, '');

  /** Encryptz as a schema.org Organization: who publishes the job pages (name and logo in search results). */
  organization(): object {
    return {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      '@id': this.url('/jobs#organization'),
      name: SITE_NAME,
      url: this.url('/jobs'),
      logo: this.url('/logo.png'),
    };
  }

  url(path: string): string {
    return `${this.site}${path.startsWith('/') ? path : '/' + path}`;
  }

  set(page: SeoPage): void {
    const url = this.url(page.path);
    // text people typed may hold markup ('<b>', '<img ...>'): previews show the words only (PUB-007)
    const description = page.description.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);

    this.title.setTitle(page.title);
    this.tag('name', 'description', description);
    this.tag('name', 'robots', page.index === false ? 'noindex, follow' : 'index, follow, max-image-preview:large, max-snippet:-1');

    this.tag('property', 'og:type', 'website');
    this.tag('property', 'og:site_name', SITE_NAME);
    this.tag('property', 'og:title', page.title);
    this.tag('property', 'og:description', description);
    this.tag('property', 'og:url', url);
    this.tag('property', 'og:locale', 'en_IN');
    // the picture of a shared link (WhatsApp, Facebook, LinkedIn): 1200 x 630, under 300 KB or WhatsApp leaves it out
    this.tag('property', 'og:image', this.url(SHARE_IMAGE.path));
    this.tag('property', 'og:image:type', 'image/jpeg');
    this.tag('property', 'og:image:width', String(SHARE_IMAGE.width));
    this.tag('property', 'og:image:height', String(SHARE_IMAGE.height));
    this.tag('property', 'og:image:alt', SITE_NAME);
    this.tag('name', 'twitter:card', 'summary_large_image');
    this.tag('name', 'twitter:title', page.title);
    this.tag('name', 'twitter:description', description);
    this.tag('name', 'twitter:image', this.url(SHARE_IMAGE.path));

    this.canonical(url);
    this.jsonLd(page.jsonLd);
  }

  /** Leaving a public page: nothing of it stays for the next page of the app. */
  clear(): void {
    for (const selector of ['name="description"', 'name="robots"', 'property="og:type"', 'property="og:site_name"', 'property="og:title"',
      'property="og:description"', 'property="og:url"', 'property="og:image"', 'property="og:image:type"', 'property="og:image:width"', 'property="og:image:height"', 'property="og:locale"', 'property="og:image:alt"',
      'name="twitter:card"', 'name="twitter:title"', 'name="twitter:description"', 'name="twitter:image"']) {
      this.meta.removeTag(selector);
    }
    this.doc.head.querySelector('link[rel="canonical"]')?.remove();
    this.doc.head.querySelector('script[data-seo="ld"]')?.remove();
  }

  private tag(attr: 'name' | 'property', key: string, content: string): void {
    this.meta.updateTag({ [attr]: key, content }, `${attr}="${key}"`);
  }

  private canonical(url: string): void {
    let link = this.doc.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
      link = this.doc.createElement('link');
      link.setAttribute('rel', 'canonical');
      this.doc.head.appendChild(link);
    }
    link.setAttribute('href', url);
  }

  /** A data block (not a script that runs): the Content Security Policy does not stop it. */
  private jsonLd(data: object | object[] | undefined): void {
    let script = this.doc.head.querySelector<HTMLScriptElement>('script[data-seo="ld"]');
    if (!data) { script?.remove(); return; }
    if (!script) {
      script = this.doc.createElement('script');
      script.setAttribute('type', 'application/ld+json');
      script.setAttribute('data-seo', 'ld');
      this.doc.head.appendChild(script);
    }
    // "</" would end the block early: a job description is typed by a company
    script.textContent = JSON.stringify(data).replace(/</g, '\\u003c');
  }
}
