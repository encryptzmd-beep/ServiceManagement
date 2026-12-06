import { describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApiService } from '../../Services/API/api-service';
import { DialogService } from '../../Services/dialog-service';
import { DespatchEntryComponent } from './despatch-entry-component';

// "New technician" on the despatch page: the technician added is chosen where it was clicked
describe('despatch: new technician', () => {
  const after = [
    { technicianId: 4, profileId: 40, fullName: 'Ramesh Nair', mobileNumber: '9847000001', isActive: true },
    { technicianId: 9, profileId: 90, fullName: 'Sajith Kumar', mobileNumber: '+91 98470 55512', isActive: true },
  ];

  function make(): DespatchEntryComponent {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ApiService, useValue: { getTechnicians: () => of({ success: true, data: after }) } },
        { provide: DialogService, useValue: {} },
        { provide: ActivatedRoute, useValue: { snapshot: { data: { mode: 'view' }, paramMap: convertToParamMap({}) } } },
      ],
    });
    return TestBed.runInInjectionContext(() => new DespatchEntryComponent());
  }

  it('from the assign dialog: reloads the list and picks the new technician', () => {
    const c = make();
    c.quickAddFor.set('assign');
    c.onTechnicianAdded({ profileId: 90, fullName: 'Sajith Kumar', mobileNumber: '9847055512' });
    expect(c.quickAddFor()).toBeNull();
    expect(c.technicians().length).toBe(2);
    expect(c.assignTechId).toBe(9);
  });

  it('from the despatch form: picks the new technician for the installation job', () => {
    const c = make();
    c.quickAddFor.set('create');
    c.onTechnicianAdded({ profileId: 0, fullName: 'Sajith Kumar', mobileNumber: '9847055512' });
    expect(c.technicianId).toBe(9);
  });
});
