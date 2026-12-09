import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ApiService } from '../../Services/API/api-service';
import { SettingsComponent } from './settings-component';

describe('SettingsComponent (Service Workflow numbers)', () => {
  let saved: any[][];
  let answer: any;
  let rows: any[];

  const create = () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [SettingsComponent],
      providers: [{
        provide: ApiService, useValue: {
          getAll: () => of(rows.map(r => ({ ...r }))),
          bulkUpdate: (u: any[]) => { saved.push(u); return of(answer); },
          getDefaultServiceCharge: () => of({ data: 0 }),
          getUPIConfigurations: () => of({ data: [] }),
        }
      }],
    });
    const f = TestBed.createComponent(SettingsComponent);
    f.componentInstance.activeGroup.set('ServiceWorkflow');
    f.detectChanges();
    return f;
  };
  const page = (f: any) => f.nativeElement as HTMLElement;
  const numberBox = (f: any) => page(f).querySelector<HTMLInputElement>('input[type=number]')!;
  const type = async (f: any, value: string) => {
    const box = numberBox(f);
    box.value = value;
    box.dispatchEvent(new Event('input'));
    f.detectChanges();
    await f.whenStable();
  };
  const save = (f: any) => { page(f).querySelector<HTMLButtonElement>('.page-header .fx-btn-new')!.click(); f.detectChanges(); };

  beforeEach(() => {
    saved = [];
    answer = { success: true, message: 'Settings updated successfully' };
    rows = [
      { settingId: 7, settingKey: 'Service.MinCompletionPhotos', settingValue: '', settingGroup: 'ServiceWorkflow', dataType: 'int', description: '', isEditable: true },
      { settingId: 8, settingKey: 'Service.PhotoCategories', settingValue: '', settingGroup: 'ServiceWorkflow', dataType: 'string', description: '', isEditable: true },
    ];
  });

  it('shows the default the system uses when a value is blank', async () => {
    const f = create();
    await f.whenStable();
    f.detectChanges();
    expect(numberBox(f).placeholder).toBe('Default: 1');
    expect(page(f).querySelector<HTMLInputElement>('input[type=text]')!.placeholder).toBe('Default: Before,After,Part,Signature,Other');
  });

  it('saves 0 as the text "0" (no photo needed)', async () => {
    const f = create();
    await f.whenStable();
    f.detectChanges();
    await type(f, '0');
    save(f);
    expect(saved).toEqual([[{ settingId: 7, settingValue: '0' }]]);
    expect(f.componentInstance.saveError()).toBe('');
    expect(f.componentInstance.saveSuccess()).toBe(true);
  });

  it('refuses a blank number instead of storing it', async () => {
    rows[0].settingValue = '1';
    const f = create();
    await f.whenStable();
    f.detectChanges();
    await type(f, '');
    save(f);
    expect(saved).toEqual([]);
    expect(f.componentInstance.saveError()).toBe('Min Completion Photos must be a whole number of 0 or more');
  });

  it('shows the API refusal instead of "saved"', async () => {
    answer = { success: false, message: 'MinCompletionPhotos must be a whole number of 0 or more' };
    const f = create();
    await f.whenStable();
    f.detectChanges();
    await type(f, '2');
    save(f);
    expect(saved.length).toBe(1);
    expect(f.componentInstance.saveSuccess()).toBe(false);
    expect(f.componentInstance.saveError()).toBe('MinCompletionPhotos must be a whole number of 0 or more');
  });
});
