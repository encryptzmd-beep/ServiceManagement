import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { SerialNumbersComponent, joinSerials, serialsProblem, splitSerials } from './serial-numbers';

@Component({
  standalone: true,
  imports: [SerialNumbersComponent],
  template: `<app-serial-numbers [value]="value()" (valueChange)="value.set($event)" [duplicate]="dup()" />`,
})
class HostComponent {
  value = signal('');
  dup = signal<string | null>(null);
}

describe('serial numbers', () => {
  afterEach(() => TestBed.resetTestingModule());

  const create = (value = '') => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.value.set(value);
    fixture.detectChanges();
    return fixture;
  };
  const boxes = (f: any) => [...f.nativeElement.querySelectorAll('input.sn-input')] as HTMLInputElement[];
  const type = (f: any, box: HTMLInputElement, text: string) => {
    box.value = text;
    box.dispatchEvent(new Event('input'));
    f.detectChanges();
  };
  const addButton = (f: any) => f.nativeElement.querySelector('.sn-add') as HTMLButtonElement;

  it('splits and joins the serials of one unit', () => {
    expect(splitSerials(' IDU-1 / ODU-2 /  ')).toEqual(['IDU-1', 'ODU-2']);
    expect(joinSerials(['IDU-1', ' ', 'ODU-2 '])).toBe('IDU-1 / ODU-2');
    expect(splitSerials(null)).toEqual([]);
  });

  it('refuses serials too long together for the field', () => {
    expect(serialsProblem('A'.repeat(50) + ' / ' + 'B'.repeat(47))).toBeNull();
    expect(serialsProblem('A'.repeat(50) + ' / ' + 'B'.repeat(48))).toContain('too long');
  });

  it('shows one box per saved serial', () => {
    const f = create('IDU-48213 / ODU-77120');
    expect(boxes(f).map(b => b.value)).toEqual(['IDU-48213', 'ODU-77120']);
  });

  it('adds a box for another serial and saves them joined', () => {
    const f = create();
    type(f, boxes(f)[0], 'IDU-48213');
    addButton(f).click();
    f.detectChanges();
    expect(boxes(f).length).toBe(2);
    type(f, boxes(f)[1], 'ODU-77120');
    expect(f.componentInstance.value()).toBe('IDU-48213 / ODU-77120');
  });

  it('removes a serial', () => {
    const f = create('IDU-48213 / ODU-77120');
    (f.nativeElement.querySelectorAll('.sn-remove')[0] as HTMLButtonElement).click();
    f.detectChanges();
    expect(f.componentInstance.value()).toBe('ODU-77120');
    expect(f.nativeElement.querySelector('.sn-remove')).toBeNull();   // the last box cannot be removed
  });

  it('keeps "/" out of a serial, as it separates them', () => {
    const f = create();
    type(f, boxes(f)[0], 'AB/12');
    expect(f.componentInstance.value()).toBe('AB-12');
  });

  it('marks the box of a serial entered twice', () => {
    const f = create('IDU-1 / ODU-2');
    f.componentInstance.dup.set('odu-2');
    f.detectChanges();
    expect(boxes(f).map(b => b.classList.contains('dup'))).toEqual([false, true]);
  });
});
