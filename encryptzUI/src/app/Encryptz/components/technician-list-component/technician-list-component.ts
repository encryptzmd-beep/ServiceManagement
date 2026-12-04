import { AppRightDirective } from '../shared/app-right/app-right';
import { Component, computed, inject, signal } from '@angular/core';
import { ApiService } from '../../Services/API/api-service';
import { Technician, TechnicianFilter, TechnicianListItem } from '../../Models/ApiModels';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DialogService } from '../../Services/dialog-service';
import { normalizeMobile } from '../shared/sales-input-rules';

@Component({
  selector: 'app-technician-list-component',
    imports: [AppRightDirective, CommonModule,FormsModule],
  templateUrl: './technician-list-component.html',
  styleUrl: './technician-list-component.scss',
})
export class TechnicianListComponent {
  private dialog = inject(DialogService);
   technicians = signal<TechnicianListItem[]>([]);
  selectedTech = signal<TechnicianListItem | null>(null);
  loading = signal(true);
  totalCount = signal(0);
  showCreateModal = false;
  showEditModal = false;
  searchTimeout: any;

  filter: TechnicianFilter = { pageNumber: 1, pageSize: 12, sortBy: 'FullName', sortDir: 'ASC' };

  // Stats computed from current page of technicians
  availableCount = computed(() => this.technicians().filter(t => t.isActive && t.availabilityStatus === 1).length);
  onJobCount = computed(() => this.technicians().filter(t => t.isActive && t.availabilityStatus === 2).length);
  onLeaveCount = computed(() => this.technicians().filter(t => t.isActive && t.availabilityStatus === 3).length);
  inactiveCount = computed(() => this.technicians().filter(t => !t.isActive).length);
 formData: any = {
  fullName: '', email: '', mobileNumber: '', specialization: '',
  experienceYears: 0, certificationDetails: '', maxDailyAssignments: 5,
  joinDate: '', availabilityStatus: 1
};

  constructor(private techService: ApiService) {}

  ngOnInit() { this.loadData(); this.loadAttendanceRules(); }

  // ── Attendance check-in required per technician (by TechnicianId: the list rows carry no userId) ──
  /** null until loaded; stays null when the call fails (e.g. script 19 not run): the switch is then hidden. */
  attendanceRules = signal<Map<number, boolean> | null>(null);
  attendanceSaving = signal(false);

  loadAttendanceRules() {
    this.techService.getAttendanceRules().subscribe({
      next: (r: any) => {
        const rows: any[] = Array.isArray(r?.data) ? r.data : [];
        this.attendanceRules.set(new Map(rows.map(x => [Number(x.technicianId), x.attendanceRequired !== false])));
      },
      error: () => this.attendanceRules.set(null)
    });
  }

  /** Not in the list (no technician row yet) counts as required, like the API. */
  attendanceRequiredOf(technicianId: number): boolean {
    return this.attendanceRules()?.get(technicianId) ?? true;
  }

  setAttendanceRequired(t: TechnicianListItem, event: Event) {
    const input = event.target as HTMLInputElement;
    const required = input.checked;
    this.attendanceSaving.set(true);
    this.techService.setAttendanceRequired(t.technicianId, required).subscribe({
      next: () => {
        const m = new Map(this.attendanceRules() ?? []);
        m.set(t.technicianId, required);
        this.attendanceRules.set(m);
        this.attendanceSaving.set(false);
      },
      error: (err) => {
        input.checked = !required;   // put the switch back
        this.attendanceSaving.set(false);
        this.dialog.alert({ message: err?.error?.message || 'The setting could not be saved', kind: 'danger' });
      }
    });
  }

  totalPages = () => Math.ceil(this.totalCount() / this.filter.pageSize);

  loadData() {
    this.loading.set(true);
    this.techService.getAllTechnicianFilter(this.filter).subscribe({
      next: (res) => { this.technicians.set(res.items); this.totalCount.set(res.totalCount); this.loading.set(false); },
      error: () => { this.loading.set(false); }
    });
  }

  onSearch() {
    clearTimeout(this.searchTimeout);
    this.searchTimeout = setTimeout(() => { this.filter.pageNumber = 1; this.loadData(); }, 400);
  }

  viewDetail(tech: TechnicianListItem) { this.selectedTech.set(tech); }
editTech(tech: TechnicianListItem) {
  this.formData = {
    profileId: tech.profileId,
    specialization: tech.specialization,
    experienceYears: tech.experienceYears,
    certificationDetails: null,   // keep the saved one
    maxDailyAssignments: tech.maxDailyAssignments,
    availabilityStatus:
      !tech.isActive ? 4 :
      tech.availabilityStatus === 0 ? 2 :
      tech.availabilityStatus
  };

  this.showEditModal = true;
}

  /**
   * Deactivate / activate from the card. Goes through the same update as Edit > Status "Inactive"
   * (sp_Technician_Update), which also turns the technician's company access off or on;
   * the delete API (sp_Technician_Delete) changes the profile only.
   */
  async setActive(tech: TechnicianListItem, active: boolean) {
    const ok = await this.dialog.confirm(active
      ? { message: `Activate ${tech.fullName}? They can be assigned jobs again.`, okText: 'Activate' }
      : { message: `Deactivate ${tech.fullName}? They will no longer be assigned jobs${tech.hasLogin === false ? '' : ' or be able to sign in'}.`, kind: 'danger', okText: 'Deactivate' });
    if (!ok) return;

    this.techService.updateTechnician({
      profileId: tech.profileId,
      specialization: tech.specialization,
      experienceYears: tech.experienceYears,
      certificationDetails: null,   // keep the saved one
      maxDailyAssignments: tech.maxDailyAssignments,
      availabilityStatus: active ? 1 : 4
    }).subscribe({
      next: () => this.loadData(),
      error: (err) => this.dialog.alert(err?.error?.message
        || (err?.status === 403 ? 'You do not have permission to change technicians' : 'Could not update technician'))
    });
  }

  saveTechnician() {
    if (this.showEditModal) {
      this.techService.updateTechnician(this.formData).subscribe({
        next: () => { this.closeModals(); this.loadData(); },
        error: (err) => this.dialog.alert(err?.error?.message
          || (err?.status === 403 ? 'You do not have permission to edit technicians' : 'Could not update technician'))
      });
    } else {
      // with an email the technician is a login user (main DB); without one they get no login
      // and the back office works their jobs, so the mobile number must be a real one
      if (!this.formData.email?.trim() && !normalizeMobile(this.formData.mobileNumber)) {
        this.dialog.alert("Without an email, enter the technician's 10-digit mobile number");
        return;
      }
      // a blank date input is '' and the API only takes a date or null
      const dto = { ...this.formData, joinDate: this.formData.joinDate || null };
      this.techService.createTechnician(dto).subscribe({
        next: () => { this.closeModals(); this.loadData(); },
        error: (err) => this.dialog.alert(err?.error?.message || 'Could not create technician')
      });
    }
  }

openCreate() {
  this.closeModals();          // resets the form
  this.showCreateModal = true;
}

closeModals() {
  this.showCreateModal = false;
  this.showEditModal = false;
  this.formData = {
    fullName: '', email: '', mobileNumber: '', specialization: '',
    experienceYears: 0, certificationDetails: '', maxDailyAssignments: 5,
    joinDate: '', availabilityStatus: 1
  };
}
getAvailableStatuses(currentStatus: number) {
  const statuses = [
    { value: 1, label: 'Available' },
    { value: 2, label: 'On Job' },
    { value: 3, label: 'On Leave' },
    { value: 4, label: 'Inactive' }
  ];

  // If currently inactive, allow reactivation by showing all statuses
  if (currentStatus === 4) {
    return statuses;
  }

  // Otherwise normal active users can still choose any status
  return statuses;
}
 // getStatusColor(s: number): string { return { 1: '#10b981', 2: '#f59e0b', 3: '#6366f1', 4: '#ef4444' }[s] || '#6b7280'; }
//  getStatusLabel(s: number): string { return { 1: 'Available', 2: 'On Job', 3: 'On Leave', 4: 'Inactive' }[s] || 'Unknown'; }
  getAvatarBg(name: string): string { const c = ['#4f46e5','#7c3aed','#ec4899','#f59e0b','#10b981','#06b6d4']; return c[name.charCodeAt(0) % c.length]; }
  getInitials(name: string): string { return name.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase(); }
getStatusColor(status: number, isActive: boolean = true): string {
  if (!isActive) return '#ef4444'; // Inactive

  switch (status) {
    case 1: return '#10b981'; // Available
    case 2: return '#f59e0b'; // On Job
    case 3: return '#6366f1'; // On Leave
    default: return '#6b7280';
  }
}

getStatusLabel(status: number, isActive: boolean = true): string {
  if (!isActive) return 'Inactive';

  switch (status) {
    case 1: return 'Available';
    case 2: return 'On Job';
    case 3: return 'On Leave';
    default: return 'Unknown';
  }
}
}
