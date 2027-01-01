import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input } from '@angular/core';
import { DECLARATION_TEXT, ResumeData, ResumeEntry, ResumeFact, ResumeTemplate, interestLines } from './resume-model';

interface PreviewSection {
  heading: string;
  entries?: ResumeEntry[];
  text?: string;
  tags?: string[];
  facts?: ResumeFact[];
  declaration?: { place: string; date: string };
}

/**
 * The resume as it will look in the PDF, drawn as a page that fits the width it is given.
 * Only a picture to choose by: the PDF is drawn separately (resume-pdf.ts) with the same layout.
 */
@Component({
  selector: 'app-resume-preview',
  standalone: true,
  template: `
    @let d = data();
    <div class="rp-page" [attr.data-template]="template()" aria-label="Preview of the resume">
      @switch (template()) {
        @case ('two-column') {
          <div class="rp-two">
            <aside>
              @if (photoUrl()) { <img class="rp-photo" [src]="photoUrl()" alt="" /> }
              @if (d.contact.length || d.links.length) {
                <h2>Contact</h2>
                @for (c of d.contact; track $index) { <p>{{ c }}</p> }
                @for (l of d.links; track $index) { <p>{{ l }}</p> }
              }
              @if (d.skills.length) {
                <h2>Skills</h2>
                @for (s of d.skills; track $index) { <p>{{ s }}</p> }
              }
              @if (d.languages.length) {
                <h2>Languages</h2>
                @for (l of d.languages; track $index) { <p>{{ l }}</p> }
              }
              @if (interestLines().length) {
                <h2>Interests</h2>
                @for (i of interestLines(); track $index) { <p>{{ i }}</p> }
              }
            </aside>
            <main>
              <h1>{{ d.name }}</h1>
              @if (d.headline) { <p class="rp-headline">{{ d.headline }}</p> }
              <ng-container *ngTemplateOutlet="body; context: { $implicit: sections(), join: false }" />
            </main>
          </div>
        }
        @case ('modern') {
          <header class="rp-band">
            <h1>{{ d.name }}</h1>
            @if (d.headline) { <p class="rp-headline">{{ d.headline }}</p> }
            @if (modernContact()) { <p class="rp-contact">{{ modernContact() }}</p> }
          </header>
          <div class="rp-body">
            <ng-container *ngTemplateOutlet="body; context: { $implicit: sections(), join: true }" />
          </div>
        }
        @default {
          <header class="rp-classic-head">
            <h1>{{ d.name }}</h1>
            @if (d.headline) { <p class="rp-headline">{{ d.headline }}</p> }
            @if (d.contact.length) { <p class="rp-contact">{{ d.contact.join(' | ') }}</p> }
            @if (d.links.length) { <p class="rp-contact">{{ d.links.join(' | ') }}</p> }
          </header>
          <ng-container *ngTemplateOutlet="body; context: { $implicit: sections(), join: false }" />
        }
      }
    </div>

    <ng-template #body let-sections let-join="join">
      @for (s of sections; track s.heading) {
        <section>
          <h2>{{ s.heading }}</h2>
          @if (s.text) { <p class="rp-text">{{ s.text }}</p> }
          @if (s.tags) { <p class="rp-tags">@for (t of s.tags; track $index) { <span>{{ t }}</span> }</p> }
          @for (e of s.entries ?? []; track $index) {
            <div class="rp-entry">
              <h3>{{ join && e.place ? e.title + ' · ' + e.place : e.title }}</h3>
              @if (!join && e.place) { <p>{{ e.place }}</p> }
              @if (e.dates) { <p class="rp-dates">{{ e.dates }}</p> }
              @if (e.text) { <p class="rp-text">{{ e.text }}</p> }
              @if (e.link) { <p class="rp-dates">{{ e.link }}</p> }
            </div>
          }
          @if (s.facts) {
            <table class="rp-facts">
              @for (f of s.facts; track $index) { <tr><td>{{ f.label }}</td><td>{{ f.value }}</td></tr> }
            </table>
          }
          @if (s.declaration; as decl) {
            <p class="rp-text">{{ declarationText }}</p>
            <div class="rp-sign">
              <div>@if (decl.place) { <p>Place: {{ decl.place }}</p> }<p>Date: {{ decl.date }}</p></div>
              <p class="rp-sign-name">{{ data().name }}</p>
            </div>
          }
        </section>
      }
    </ng-template>
  `,
  imports: [NgTemplateOutlet],
  styleUrl: './resume-preview.scss',
})
export class ResumePreviewComponent {
  readonly data = input.required<ResumeData>();
  readonly template = input<ResumeTemplate>('classic');
  /** The photo to show (two column only); '' for none. */
  readonly photoUrl = input('');

  readonly declarationText = DECLARATION_TEXT;
  readonly interestLines = computed(() => interestLines(this.data()));

  readonly modernContact = computed(() => {
    const d = this.data();
    return [...d.contact, ...d.links.map(l => l.replace(/^[^:]+:\s*/, ''))].join('  ·  ');
  });

  /** The sections in the order of the PDF; the two column layout has skills and interests at the side. */
  readonly sections = computed<PreviewSection[]>(() => {
    const d = this.data();
    const side = this.template() === 'two-column';
    const out: PreviewSection[] = [];
    if (d.summary) out.push({ heading: 'Professional Summary', text: d.summary });
    const words = (heading: string, list: string[]) => {
      if (side || !list.length) return;
      out.push(this.template() === 'modern' ? { heading, tags: list } : { heading, text: list.join(', ') });
    };
    if (d.experience.length) out.push({ heading: 'Work Experience', entries: d.experience });
    if (d.projects.length) out.push({ heading: 'Projects', entries: d.projects });
    if (d.education.length) out.push({ heading: 'Education', entries: d.education });
    words('Skills', d.skills);
    words('Languages', d.languages);
    if (d.certificates.length) out.push({ heading: 'Certifications', entries: d.certificates });
    if (d.achievements.length) out.push({ heading: 'Achievements', entries: d.achievements });
    if (!side && this.interestLines().length) out.push({ heading: 'Interests', text: this.interestLines().join('\n') });
    if (d.personal.length) out.push({ heading: 'Personal Details', facts: d.personal });
    if (d.declaration) out.push({ heading: 'Declaration', declaration: d.declaration });
    return out;
  });
}
