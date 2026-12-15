import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { ComplaintDetailPopupComponent, NO_TECHNICIAN_WORK } from './complaint-detail-popup-component';

/** Mark Resolved asks for a reason and shows the API's refusal in its box (60_Complaint_Audit.sql). */
describe('ComplaintDetailPopupComponent · Mark Resolved', () => {
  let component: ComplaintDetailPopupComponent;
  let api: any;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ComplaintDetailPopupComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    component = TestBed.createComponent(ComplaintDetailPopupComponent).componentInstance;
    component.complaintId = 78;
    api = (component as any).api;
    api.getComplaintStatuses = () => of([{ statusId: 3, statusName: 'WorkCompleted' }]);
    api.updateComplaintStatus = vi.fn(() => of<any>({ Success: true }));
    (component as any).loadAllData = () => {};
  });

  it('opens the reason box when no technician job is open', () => {
    (component as any).assignments.set([{ Status: 'Completed' }]);
    component.markComplaintResolved();
    expect(component.resolveOpen()).toBe(true);
    expect(component.resolveReason()).toBe('');
  });

  it('does not open the box while a technician job is open', () => {
    (component as any).assignments.set([{ Status: 'Assigned' }]);
    component.markComplaintResolved();
    expect(component.resolveOpen()).toBe(false);
  });

  it('does not resolve without a reason', () => {
    component.markComplaintResolved();
    component.resolveReason.set('   ');
    component.confirmResolve();
    expect(api.updateComplaintStatus).not.toHaveBeenCalled();
    expect(component.resolveError()).toContain('Enter a reason');
  });

  it('sends the typed reason and closes the box', () => {
    component.markComplaintResolved();
    component.resolveReason.set('  Customer called: unit working after power reset. ');
    component.confirmResolve();
    expect(api.updateComplaintStatus).toHaveBeenCalledWith(78, 3, 'Customer called: unit working after power reset.');
    expect(component.resolveOpen()).toBe(false);
  });

  it('shows the refusal when no technician has worked on the ticket', () => {
    api.updateComplaintStatus.mockReturnValue(of({ Success: false, Message: NO_TECHNICIAN_WORK }));
    component.markComplaintResolved();
    component.resolveReason.set('Closed by phone');
    component.confirmResolve();
    expect(component.resolveOpen()).toBe(true);
    expect(component.resolveBlocked()).toBe(true);
  });
});
