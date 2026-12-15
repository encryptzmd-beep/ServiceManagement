import { JobCardActionsComponent } from '../shared/job-card/job-card-actions';
import { UppercaseInputDirective } from '../shared/uppercase-input';
import { AppToastComponent } from '../app-toast-component/app-toast-component';
import { AppRightDirective } from '../shared/app-right/app-right';
// complaint-detail-popup.component.ts  (v5)
// Changes vs v4:
//   • Removed "Request New Spare" button + form (spare tab is list-only now)
//   • Customer tab: "View Full Profile" button emits customerRequested event
//     so the parent dashboard can route to the customer details screen
//   • Product tab: same form fields in BOTH modes (linked / not linked).
//     When no product is linked and user fills ProductName, save creates
//     a new Products row and maps Complaints.ProductId to it.
//   • Kept: DBNull sanitizer, Leaflet maps, Mark Complete flow, event
//     delegation for assign/reassign/unassign.

import { CommonModule } from '@angular/common';
import {
  AfterViewChecked, Component, computed, ElementRef, EventEmitter,
  inject, Input, OnDestroy, OnInit, Output, signal, ViewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../Services/API/api-service';
import { AuthService } from '../../Auth/auth-service';
import { LeafletLoaderService } from '../../Services/leaflet-loader-service';
import { statusIdByName } from '../../Models/ApiModels';
import { SerialNumbersComponent, serialsProblem } from '../shared/serial-numbers/serial-numbers';
import { DEFAULT_PHOTO_CATEGORIES, photoCategoriesOf } from '../work-orders-component/completion-photos';
import { firstValueFrom } from 'rxjs';
import { Router } from '@angular/router';
import { environment } from '../../../../environments/environment';
import { DialogService } from '../../Services/dialog-service';
import { statusText } from '../shared/sales-input-rules';
import { activeOnly } from '../shared/active-technicians';
import { CancelTicketDialog } from '../shared/cancel-ticket/cancel-ticket-dialog';

/** The API's refusal when "Resolve needs a technician" is on (ComplaintResolveRules.NoTechnicianWork). */
export const NO_TECHNICIAN_WORK =
  'No technician has worked on this ticket. Assign a technician and complete the job first.';

declare var L: any;

export type ComplaintPopupTab = 'overview' | 'customer' | 'product' | 'location' | 'assignments' | 'spare' | 'repair' | 'comments' | 'images' | 'payment';

@Component({
  selector: 'app-complaint-detail-popup',
  standalone: true,
  imports: [UppercaseInputDirective, AppToastComponent, AppRightDirective, CommonModule, FormsModule, SerialNumbersComponent, JobCardActionsComponent, CancelTicketDialog],
  templateUrl: './complaint-detail-popup-component.html',
  styleUrls: ['./complaint-detail-popup-component.scss']
})
export class ComplaintDetailPopupComponent implements OnInit, AfterViewChecked, OnDestroy {
  private dialog = inject(DialogService);
  @Input() complaintId!: number;

  @Output() closed             = new EventEmitter<void>();
  @Output() refreshed          = new EventEmitter<void>();
  @Output() assignRequested    = new EventEmitter<any>();
  @Output() reassignRequested  = new EventEmitter<any>();
  @Output() unassignRequested  = new EventEmitter<any>();
  @Output() customerRequested  = new EventEmitter<number>();   // NEW

  @ViewChild('customerMap') customerMapRef?: ElementRef<HTMLDivElement>;
  @ViewChild('locationMap') locationMapRef?: ElementRef<HTMLDivElement>;

  private api = inject(ApiService);
  private router = inject(Router);
  private leaflet = inject(LeafletLoaderService);

  // ── state ────────────────────────────────────────────
  loading        = signal(true);
  saving         = signal(false);
  savingSpare    = signal(false);
  savingComment  = signal(false);
  savingComplete = signal(false);
activeTab = signal<ComplaintPopupTab>('overview');

  repairParts      = signal<any[]>([]);
  repairLoading    = signal(false);
  private repairLoaded = false;

  complaintData = signal<any>(null);

  /** A job raised by a despatch is an installation, not a complaint: the wording follows it. */
  isInstallation(): boolean {
    return String(this.complaintData()?.NatureOfJob ?? '').trim().toLowerCase() === 'installation';
  }
  jobTitle(): string { return this.isInstallation() ? 'Installation' : 'Ticket'; }
  jobNoun(): string { return this.isInstallation() ? 'installation job' : 'ticket'; }

  /** Work can still be done: not completed, closed or cancelled (by name, the ids differ between databases). */
  jobOpen(): boolean {
    return !['workcompleted', 'closed', 'cancelled'].includes(String(this.complaintData()?.StatusName ?? '').trim().toLowerCase());
  }
  statusText = statusText;

  customerData  = signal<any>(null);
  productData   = signal<any>(null);
  assignments   = signal<any[]>([]);
  spareParts    = signal<any[]>([]);
  comments      = signal<any[]>([]);
  complaintImages = signal<any[]>([]);
  imagesLoading   = signal(false);
  photoCount      = signal(0);
  lightboxImage   = signal<any>(null);
  private imagesLoaded = false;

  // ── Payment ──────────────────────────────────────────
  payments        = signal<any[]>([]);
  upiConfigs      = signal<any[]>([]);
  defaultCharge   = signal<number>(0);
  savingPayment   = signal(false);
  showPayForm     = signal(false);
  private paymentSetupLoaded = false;

  payForm: any = {
    paymentType: 'ServiceCharge',
    serviceChargeAmount: 0,
    sparePartsAmount: 0,
    discountAmount: 0,
    totalAmount: 0,
    amountPaid: 0,
    paymentMethod: 'Cash',
    upiIdUsed: '',
    transactionReference: '',
    remarks: ''
  };

  complaintOnlyImages = computed(() => this.complaintImages().filter(img => {
    const t = this._imageType(img);
    return !t || t === 'complaint' || t === 'customer';
  }));
  spareImages = computed(() => this.complaintImages().filter(img =>
    this._imageType(img).includes('spare')
  ));
  repairImages = computed(() => this.complaintImages().filter(img =>
    this._imageType(img).includes('repair')
  ));
  completionImages = computed(() => this.complaintImages().filter(img => {
    const t = this._imageType(img);
    return t && !t.includes('spare') && !t.includes('repair') && t !== 'complaint' && t !== 'customer';
  }));

  editing = { complaint: false, customer: false, product: false, location: false };
  editData: any = { complaint: {}, customer: {}, product: {}, location: {} };

  hasProduct = computed(() => {
    const p = this.productData();
    return !!(p && (p.HasProductRecord === true || p.HasProductRecord === 1 || p.ProductId));
  });

  // ── spare inline edit (EDIT existing only — no Add)
  editingSpareId: number | null = null;
  editSpare: any = {};

  // ── mark complete
  completingAssignmentId: number | null = null;
  completeForm: any = { WorkDone: '', PartsUsed: '', CompletionRemarks: '' };

  // ── comments
  newComment = '';
  isInternalComment = false;

  // ── toast
  toastMessage = signal('');
  toastType    = signal<'success'|'error'>('success');
  showToast    = signal(false);
  @Input() viewOnly = false;

  // ── map state (Leaflet)
  private customerMap: any = null;
  private customerMarker: any = null;
  private locationMap: any = null;
  private locationMarker: any = null;
  customerSearchResults: any[] = [];
  locationSearchResults: any[] = [];
  private searchTimeout: any = null;
  isSearching = false;
  private readonly DEFAULT_LAT = 9.9312;
  private readonly DEFAULT_LNG = 76.2673;

  /** The tab to open on, e.g. 'assignments' from the Tickets list's job card button. */
  @Input() initialTab: ComplaintPopupTab | null = null;

  ngOnInit() {
    if (this.initialTab) this.activeTab.set(this.initialTab);
    this.loadAllData();
  }

  ngAfterViewChecked() {
    if (this.editing.customer && this.customerMapRef?.nativeElement && !this.customerMap) {
      setTimeout(() => this.leaflet.load().then(() => this.initCustomerMap()).catch(() => {}), 50);
    }
    if (this.editing.location && this.locationMapRef?.nativeElement && !this.locationMap) {
      setTimeout(() => this.leaflet.load().then(() => this.initLocationMap()).catch(() => {}), 50);
    }
  }

  ngOnDestroy() { this.destroyMaps(); }

  // ───────────────────────── LOAD ─────────────────────────
  loadAllData() {
    this.loading.set(true);
    this.api.getCompleteComplaintDetails(this.complaintId).subscribe({
      next: (response: any) => {
        const d = response?.data ?? [];
        this.complaintData.set(this._sanitize(d[0]?.[0]));
        this.customerData.set(this._sanitize(d[1]?.[0]));
        this.productData.set(this._sanitize(d[2]?.[0]));
        this.assignments.set(Array.isArray(d[3]) ? d[3].map((x: any) => this._sanitize(x)) : []);
        this.spareParts.set(Array.isArray(d[4]) ? d[4].map((x: any) => this._sanitize(x)) : []);
        // The list is built from timeline remarks, assignment notes, work done and completion
        // remarks. A field saved as an empty string (not NULL) came through as a comment with
        // no text: counted in the badge, blank in the list.
        this.comments.set(Array.isArray(d[5])
          ? d[5].map((x: any) => this._sanitize(x)).filter((c: any) => String(c?.Comment ?? '').trim() !== '')
          : []);
        this.loading.set(false);
        this.loadPayments();
        this.loadPhotoCount();
      },
      error: () => { this.loading.set(false); this.showMessage('Failed to load the details', 'error'); }
    });
  }

  openImagesTab() {
    this.activeTab.set('images');
    this.loadImages();
    this.loadPhotoCategories();
  }

  /**
   * The back office does the technician's part of the job (spare or repair request, hold, payment,
   * photos, completion) on the Work Orders screen, opened on that technician.
   */
  workAsTechnician(a: any): void {
    const technicianId = Number(a?.TechnicianId);
    if (!technicianId) return;
    this.closed.emit();
    this.router.navigate(['/technicians/work-orders'], {
      queryParams: { technicianId, technicianName: a.TechnicianName || null },
    });
  }

  // ═══════════════ WORK PHOTOS FROM THE BACK OFFICE ═══════════════
  // A technician without a login (no email) cannot upload from the field: the back office
  // adds the photos here. They are saved like the technician's own (technician/{id}/upload-image).

  /** The technicians on this job (removed assignments left out). */
  photoTechnicians = computed(() => {
    const seen = new Map<number, string>();
    for (const a of this.assignments()) {
      const id = Number(a.TechnicianId);
      if (!id || String(a.Status ?? '').toLowerCase() === 'removed' || seen.has(id)) continue;
      seen.set(id, a.TechnicianName || 'Technician');
    }
    return [...seen].map(([id, name]) => ({ id, name }));
  });
  /** The technician chosen for the upload (the first one by default). */
  photoTechnicianId = signal<number | null>(null);
  photoType = signal('After');
  photoCategories = signal<string[]>(DEFAULT_PHOTO_CATEGORIES);
  photoUploading = signal(false);
  private photoCategoriesLoaded = false;

  /** The photo types of Settings › Service Workflow, as the technician sees them. */
  private loadPhotoCategories(): void {
    if (this.photoCategoriesLoaded || this.viewOnly) return;
    const assignment = this.assignments().find(a => String(a.Status ?? '').toLowerCase() !== 'removed');
    if (!assignment?.AssignmentId) return;
    this.photoCategoriesLoaded = true;
    this.api.getCompletionRules(assignment.AssignmentId).subscribe({
      next: (r: any) => {
        const list = photoCategoriesOf(r?.data ?? null);
        this.photoCategories.set(list);
        if (!list.includes(this.photoType())) this.photoType.set(list.includes('After') ? 'After' : list[0]);
      },
      error: () => {},
    });
  }

  async uploadWorkPhotos(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length || this.photoUploading() || this.viewOnly) return;

    const technicians = this.photoTechnicians();
    const technicianId = technicians.some(t => t.id === this.photoTechnicianId()) ? this.photoTechnicianId()! : technicians[0]?.id;
    if (!technicianId) { this.showMessage('Assign a technician first', 'error'); return; }

    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    const tooBig = files.find(f => f.size > 10 * 1024 * 1024);
    if (files.some(f => !allowed.includes(f.type))) { this.showMessage('Only JPG, PNG and WEBP photos can be uploaded', 'error'); return; }
    if (tooBig) { this.showMessage(`${tooBig.name} is larger than 10 MB`, 'error'); return; }

    this.photoUploading.set(true);
    let done = 0;
    const failed: string[] = [];
    for (const file of files) {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('complaintId', String(this.complaintId));
      fd.append('imageType', this.photoType());
      try {
        const r: any = await firstValueFrom(this.api.uploadServiceImage(technicianId, fd));
        if (r?.success === false) failed.push(file.name); else done++;
      } catch {
        failed.push(file.name);
      }
    }
    this.photoUploading.set(false);
    this.loadImages(true);
    this.refreshed.emit();
    if (failed.length) this.showMessage(`${done} uploaded; ${failed.length} failed: ${failed.join(', ')}`, 'error');
    else this.showMessage(`${done} photo${done === 1 ? '' : 's'} uploaded`, 'success');
  }

  openRepairTab() {
    this.activeTab.set('repair');
    if (!this.repairLoaded) this.loadRepairParts();
  }

  loadRepairParts() {
    this.repairLoading.set(true);
    this.repairLoaded = true;
    this.api.getRepairPartsByComplaint(this.complaintId).subscribe({
      next: (res: any) => {
        const list = res?.data ?? res ?? [];
        this.repairParts.set(list);
        this.repairLoading.set(false);
      },
      error: () => { this.repairLoading.set(false); }
    });
  }

  repairStatusColor(s: string): string {
    const map: Record<string, string> = {
      requested: '#6366f1', receivedathq: '#0ea5e9', underrepair: '#d97706',
      repaired: '#16a34a', dispatched: '#7c3aed', delivered: '#2563eb', resolved: '#15803d'
    };
    return map[(s ?? '').toLowerCase()] ?? '#6b7280';
  }

  loadPhotoCount(): void {
    this.api.getComplaintImageCount(this.complaintId).subscribe({
      next: (res: any) => {
        const count = typeof res?.data === 'number' ? res.data : 0;
        this.photoCount.set(count);
      },
      error: () => {}
    });
  }

  loadImages(force = false) {
    if (this.imagesLoading()) return;
    if (this.imagesLoaded && !force) return;
    this.imagesLoading.set(true);
    this.api.getComplaintAllImages(this.complaintId).subscribe({
      next: (res: any) => {
        const rows = Array.isArray(res?.data) ? res.data : [];
        const images = rows.map((x: any) => this._normalizeImage(this._sanitize(x)));
        this.complaintImages.set(images);
        this.photoCount.set(images.length);   // sync badge with actual loaded count
        this.imagesLoaded = true;
        this.imagesLoading.set(false);
      },
      error: () => {
        this.imagesLoading.set(false);
        this.showMessage('Failed to load photos', 'error');
      }
    });
  }

  loadPayments() {
    this.api.getComplaintPayments(this.complaintId).subscribe({
      next: (res: any) => {
        const rows = Array.isArray(res?.data) ? res.data : Array.isArray(res) ? res : [];
        // The payments API answers camelCase (paymentId, amountPaid, …) while this popup
        // reads the PascalCase names of the complaint-detail data set (PaymentId, AmountPaid, …):
        // every field came out empty. Both spellings are kept on the row.
        const pascal = (row: any) => Object.fromEntries(
          Object.entries(row ?? {}).flatMap(([k, v]) => [[k, v], [k.charAt(0).toUpperCase() + k.slice(1), v]]));
        this.payments.set(rows.map((x: any) => this._sanitize(pascal(x))));
      },
      error: () => {}
    });
  }

  loadPaymentSetup() {
    if (this.paymentSetupLoaded) return;
    this.paymentSetupLoaded = true;
    this.api.getDefaultServiceCharge().subscribe({
      next: (res: any) => { this.defaultCharge.set(Number(res?.data ?? res ?? 0) || 0); },
      error: () => {}
    });
    this.api.getUPIConfigurations().subscribe({
      next: (res: any) => { this.upiConfigs.set(Array.isArray(res?.data) ? res.data : []); },
      error: () => {}
    });
  }

  private _sanitize(raw: any): any {
    if (!raw || typeof raw !== 'object') return raw;
    const out: any = {};
    for (const k of Object.keys(raw)) {
      const v = raw[k];
      if (v === null || v === undefined) { out[k] = null; continue; }
      if (typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
        if (Object.keys(v).length === 0) { out[k] = null; continue; }
        out[k] = v; continue;
      }
      if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) &&
          (k.endsWith('Date') || k.endsWith('Expiry') || k === 'PreferredDate')) {
        out[k] = v.split('T')[0]; continue;
      }
      out[k] = v;
    }
    return out;
  }
// ─────────── Images ───────────
// ─────────── Images ───────────
private _normalizeImage(raw: any): any {
  if (!raw || typeof raw !== 'object') return raw;
  const image = {
    ...raw,
    ImageId: raw.ImageId ?? raw.imageId,
    ImagePath: raw.ImagePath ?? raw.imagePath,
    ImageData: raw.ImageData ?? raw.imageData,
    ImageName: raw.ImageName ?? raw.imageName,
    ContentType: raw.ContentType ?? raw.contentType,
    ImageType: raw.ImageType ?? raw.imageType,
    UploadedAt: raw.UploadedAt ?? raw.uploadedAt,
    UploadedByName: raw.UploadedByName ?? raw.uploadedByName
  };

  if (!image.ImageName) {
    const type = String(image.ImageType || '').toLowerCase();
    image.ImageName = type.includes('repair') ? 'Repair Image' : 'Untitled';
  }
  if (!image.ContentType) image.ContentType = 'image/jpeg';
  return image;
}

private _imageType(img: any): string {
  return String(img?.ImageType ?? img?.imageType ?? '').toLowerCase().trim();
}

private _isCompletionImage(img: any): boolean {
  const t = this._imageType(img);
  if (!t || t.includes('spare') || t.includes('repair') || t === 'complaint' || t === 'customer') return false;
  return t.includes('complet') || ['before', 'after', 'part', 'signature', 'other', 'service'].includes(t);
}

getImageSrc(img: any): string {
  if (!img) return '';

  const path = String(img.ImagePath ?? img.imagePath ?? '').trim();
  if (path) {
    if (path.startsWith('data:')) return path;
    if (/^https?:\/\//i.test(path)) return path;
    if (this._looksLikeImagePath(path)) return this._toAbsoluteImagePath(path);
  }

  const raw = img.ImageData ?? img.imageData ?? path;
  if (raw === null || raw === undefined || raw === '') return '';

  let b64 = '';

  // Case A: came back as a byte array (e.g. [255,216,255,...])
  if (Array.isArray(raw)) {
    try {
      const bytes = new Uint8Array(raw);
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
      }
      b64 = btoa(binary);
    } catch { return ''; }
  }
  // Case B: came back as a {type:'Buffer', data:[...]} style object
  else if (typeof raw === 'object' && Array.isArray((raw as any).data)) {
    return this.getImageSrc({ ...img, ImageData: (raw as any).data });
  }
  // Case C: came back as a string (normal happy path)
  else {
    b64 = String(raw).replace(/[\s\r\n]+/g, ''); // strip whitespace/newlines
  }

  if (!b64) return '';
  if (b64.startsWith('data:')) return b64;

  const ct = String(img.ContentType ?? img.contentType ?? '').trim()
              || this._detectImageMime(b64)
              || 'image/jpeg';
  return `data:${ct};base64,${b64}`;
}

private _detectImageMime(b64: string): string {
  // Magic-byte prefixes as they appear at the start of a base64 string
  const h = b64.substring(0, 16);
  if (h.startsWith('/9j/'))         return 'image/jpeg';  // FF D8 FF
  if (h.startsWith('iVBORw0KGgo'))  return 'image/png';   // 89 50 4E 47
  if (h.startsWith('R0lGOD'))       return 'image/gif';   // 47 49 46
  if (h.startsWith('UklGR'))        return 'image/webp';  // RIFF....WEBP
  if (h.startsWith('Qk'))           return 'image/bmp';   // BM
  return 'image/jpeg';
}

private _looksLikeImagePath(path: string): boolean {
  return path.startsWith('/')
    || path.includes('\\')
    || path.includes('/')
    || /\.(jpe?g|png|gif|webp|bmp)(\?.*)?$/i.test(path);
}

private _toAbsoluteImagePath(path: string): string {
  const cleanPath = path.replace(/\\/g, '/');
  if (cleanPath.startsWith('/')) return `${environment.apiUrl}${cleanPath}`;
  return `${environment.apiUrl}/${cleanPath.replace(/^\/+/, '')}`;
}

imageTypeClass(t: any): string {
  return 'it-' + String(t || 'other').toLowerCase().replace(/\s+/g, '');
}
openLightbox(img: any)  { this.lightboxImage.set(img); }
closeLightbox()          { this.lightboxImage.set(null); }
downloadImage(img: any) {
  const src = this.getImageSrc(img);
  if (!src) return;
  const a = document.createElement('a');
  a.href = src;
  a.download = img.ImageName || img.imageName || `complaint-image-${img.ImageId || img.imageId || ''}.jpg`;
  document.body.appendChild(a); a.click(); a.remove();
}
onImgError(ev: Event) {
  const t = ev.target as HTMLImageElement;
  t.style.display = 'none';
  (t.parentElement?.querySelector('.img-fail') as HTMLElement)?.style.setProperty('display', 'flex');
}
  // ───────────────────────── EDIT / SAVE ─────────────────────────
  startEdit(section: 'complaint'|'customer'|'product'|'location') {
      if (this.viewOnly) return;
    if (section === 'complaint') this.editData.complaint = this._sanitize({ ...(this.complaintData() || {}) });
    if (section === 'customer')  this.editData.customer  = this._sanitize({ ...(this.customerData()  || {}) });

    if (section === 'product') {
      const p = this.productData() || {};
      const c = this.complaintData() || {};
      const hasLinked = this.hasProduct();

      // Same shape in both modes so the form template stays identical
      this.editData.product = this._sanitize({
        __isProduct:        hasLinked,
        ProductName:        hasLinked ? p.ProductName  : '',
        SerialNumber:       hasLinked ? p.SerialNumber : '',
        ModelNumber:        p.ModelNumber     ?? c.ModelNumber ?? '',
        Brand:              p.Brand           ?? c.BrandName   ?? '',
        ProductCategory:    p.ProductCategory ?? c.Category    ?? '',
        PurchaseDate:       hasLinked ? p.PurchaseDate       : null,
        WarrantyExpiryDate: hasLinked ? p.WarrantyExpiryDate : null
      });
    }

    if (section === 'location') {
      const c = this.complaintData() || {};
      this.editData.location = this._sanitize({
        Latitude: c.Latitude, Longitude: c.Longitude,
        LocationAddress: c.LocationAddress, LocationName: c.LocationName
      });
    }
    (this.editing as any)[section] = true;
  }

  cancelEdit(section: 'complaint'|'customer'|'product'|'location') {
    (this.editing as any)[section] = false;
    if (section === 'customer') this.destroyCustomerMap();
    if (section === 'location') this.destroyLocationMap();
  }

  saveComplaint() {
    const e = this.editData.complaint;
    this.saving.set(true);
    this.api.updateComplaintDetails(this.complaintId, {
      subject: e.Subject, description: e.Description,
      natureOfJob: String(e.NatureOfJob || '').slice(0, 50),
      priority: e.Priority, category: e.Category,
      brandName: e.BrandName, modelNumber: e.ModelNumber,
      preferredDate: e.PreferredDate || null,
      preferredTimeSlot: e.PreferredTimeSlot
    }).subscribe({
      next: (r: any) => this._afterSave(r, `${this.jobTitle()} updated`, 'complaint'),
      error: () => this._afterError(`Error updating ${this.jobNoun()}`)
    });
  }

  saveCustomer() {
    const e = this.editData.customer;
    const cid = this.customerData()?.CustomerId;
    if (!cid) { this.showMessage('Customer id missing', 'error'); return; }
    this.saving.set(true);
    this.api.updateCustomerDetails(cid, {
      customerName: e.CustomerName, customerEmail: e.Email,
      customerMobile: e.MobileNumber, alternatePhone: e.AlternatePhone,
      customerAddress: e.Address, city: e.City, state: e.State,
      pinCode: e.PinCode, landmark: e.Landmark,
      customerLatitude:  e.Latitude  ? Number(e.Latitude)  : null,
      customerLongitude: e.Longitude ? Number(e.Longitude) : null
    }).subscribe({
      next: (r: any) => { this.destroyCustomerMap(); this._afterSave(r, 'Customer updated', 'customer'); },
      error: () => this._afterError('Error updating customer')
    });
  }

  /**
   * Product save branches:
   *   • Linked product    → UPDATE_PRODUCT (writes to Products row)
   *   • Not linked + ProductName → CREATE_PRODUCT  (INSERTs into Products,
   *                                                  UPDATEs Complaints.ProductId)
   *   • Not linked + no ProductName → blocks with message; we need a name
   *     to create a real master row.
   */
  saveProduct() {
    const e = this.editData.product;
    const tooLong = serialsProblem(e.SerialNumber);
    if (tooLong) { this.showMessage(tooLong, 'error'); return; }

    if (e.__isProduct) {
      const pid = this.productData()?.ProductId;
      if (!pid) { this.showMessage('Product id missing', 'error'); return; }
      this.saving.set(true);
      this.api.updateProductDetails(pid, {
        productName: e.ProductName,
        serialNumber: e.SerialNumber,
        productModelNumber: e.ModelNumber,
        productBrand: e.Brand,
        productCategory: e.ProductCategory,
        purchaseDate: e.PurchaseDate || null,
        warrantyExpiryDate: e.WarrantyExpiryDate || null
      }).subscribe({
        next: (r: any) => this._afterSave(r, 'Product updated', 'product'),
        error: () => this._afterError('Error updating product')
      });
      return;
    }

    // Fallback mode — create a new master Products row and link it
    if (!e.ProductName || !String(e.ProductName).trim()) {
      this.showMessage('Product name is required to create a product record', 'error');
      return;
    }
    this.saving.set(true);
    this.api.createProductAndLink(this.complaintId, {
      productName: e.ProductName,
      serialNumber: e.SerialNumber,
      productModelNumber: e.ModelNumber,
      productBrand: e.Brand,
      productCategory: e.ProductCategory,
      purchaseDate: e.PurchaseDate || null,
      warrantyExpiryDate: e.WarrantyExpiryDate || null
    }).subscribe({
      next: (r: any) => this._afterSave(r, 'Product created and linked', 'product'),
      error: () => this._afterError('Error creating product')
    });
  }

  saveLocation() {
    const e = this.editData.location;
    this.saving.set(true);
    this.api.updateLocationDetails(this.complaintId, {
      latitude:  e.Latitude  ? Number(e.Latitude)  : null,
      longitude: e.Longitude ? Number(e.Longitude) : null,
      locationAddress: e.LocationAddress,
      locationName: e.LocationName
    }).subscribe({
      next: (r: any) => { this.destroyLocationMap(); this._afterSave(r, 'Location updated', 'location'); },
      error: () => this._afterError('Error updating location')
    });
  }

  private _afterSave(r: any, okMsg: string, section: 'complaint'|'customer'|'product'|'location') {
    this.saving.set(false);
    const ok = r?.Success ?? r?.success;
    if (ok) {
      this.showMessage(okMsg, 'success');
      this.loadAllData();
      (this.editing as any)[section] = false;
      this.refreshed.emit();
    } else {
      this.showMessage(r?.Message || r?.message || 'Update failed', 'error');
    }
  }
  private _afterError(msg: string) { this.saving.set(false); this.showMessage(msg, 'error'); }

  // ═══════════════ CUSTOMER NAV ═══════════════
  viewCustomer() {
    const cid = this.customerData()?.CustomerId;
    if (!cid) return;
    this.customerRequested.emit(cid);
    this.close();
  }
// ── Pagination per tab ────────────────────────────────
readonly TAB_PAGE_SIZE = 5;
readonly IMAGE_PAGE_SIZE = 8;

assignPage  = signal(1);
sparePage   = signal(1);
commentPage = signal(1);
imagePage   = signal(1);

pagedAssignments = computed(() => this._slice(this.assignments(),     this.assignPage(),  this.TAB_PAGE_SIZE));
pagedSpares      = computed(() => this._slice(this.spareParts(),      this.sparePage(),   this.TAB_PAGE_SIZE));
pagedComments    = computed(() => this._slice(this.comments(),        this.commentPage(), this.TAB_PAGE_SIZE));
pagedImages      = computed(() => this._slice(this.complaintImages(), this.imagePage(),   this.IMAGE_PAGE_SIZE));

assignTotalPages  = computed(() => Math.max(1, Math.ceil(this.assignments().length     / this.TAB_PAGE_SIZE)));
spareTotalPages   = computed(() => Math.max(1, Math.ceil(this.spareParts().length      / this.TAB_PAGE_SIZE)));
commentTotalPages = computed(() => Math.max(1, Math.ceil(this.comments().length        / this.TAB_PAGE_SIZE)));
imageTotalPages   = computed(() => Math.max(1, Math.ceil(this.complaintImages().length / this.IMAGE_PAGE_SIZE)));

private _slice<T>(arr: T[], page: number, size: number): T[] {
  const s = (page - 1) * size;
  return arr.slice(s, s + size);
}

prevAssign()  { if (this.assignPage()  > 1) this.assignPage.set(this.assignPage()  - 1); }
nextAssign()  { if (this.assignPage()  < this.assignTotalPages())  this.assignPage.set(this.assignPage()  + 1); }
prevSpare()   { if (this.sparePage()   > 1) this.sparePage.set(this.sparePage()   - 1); }
nextSpare()   { if (this.sparePage()   < this.spareTotalPages())   this.sparePage.set(this.sparePage()   + 1); }
prevComment() { if (this.commentPage() > 1) this.commentPage.set(this.commentPage() - 1); }
nextComment() { if (this.commentPage() < this.commentTotalPages()) this.commentPage.set(this.commentPage() + 1); }
prevImage()   { if (this.imagePage()   > 1) this.imagePage.set(this.imagePage()   - 1); }
nextImage()   { if (this.imagePage()   < this.imageTotalPages())   this.imagePage.set(this.imagePage()   + 1); }
  // ═══════════════ ADD ANOTHER TECHNICIAN (in the window) ═══════════════
  /** The host lets this window add a technician itself (the Tickets list, which opens the ticket read-only). */
  @Input() allowAddTechnician = false;
  addingTech = signal(false);
  addTechSaving = signal(false);
  addTechList = signal<any[]>([]);
  addTechForm = { technicianId: null as number | null, role: 'Supporting', scheduledDate: '', notes: '' };

  /** The technicians already working on this ticket (not completed or removed) are not offered again. */
  addTechChoices = computed(() => {
    const busy = new Set(this.assignments()
      .filter(a => !['completed', 'removed'].includes(String(a.Status ?? '').toLowerCase()))
      .map(a => Number(a.TechnicianId)));
    return this.addTechList().filter(t => !busy.has(Number(t.technicianId)));
  });

  canAddTechnician(): boolean { return this.allowAddTechnician && this.jobOpen(); }

  openAddTechnician(): void {
    const active = this.assignments().some(a => !['completed', 'removed'].includes(String(a.Status ?? '').toLowerCase()));
    const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
    this.addTechForm = { technicianId: null, role: active ? 'Supporting' : 'Primary', scheduledDate: today, notes: '' };
    this.addingTech.set(true);
    if (!this.addTechList().length) {
      this.api.getTechnicians().subscribe({
        next: (d: any) => this.addTechList.set(activeOnly(d?.items || d?.data?.items || d || [])),
        error: () => this.showMessage('The technicians could not be loaded', 'error'),
      });
    }
  }

  cancelAddTechnician(): void { this.addingTech.set(false); }

  saveAddTechnician(): void {
    const c = this.complaintData();
    const f = this.addTechForm;
    if (!c || !f.technicianId) { this.showMessage('Choose a technician', 'error'); return; }
    this.addTechSaving.set(true);
    this.api.assignTechnician({
      complaintId: c.ComplaintId, technicianId: Number(f.technicianId), assignmentRole: f.role,
      priority: c.Priority || undefined, notes: f.notes.trim() || undefined, scheduledDate: f.scheduledDate || undefined,
    }).subscribe({
      next: (r: any) => {
        this.addTechSaving.set(false);
        if (r?.success === false || r?.Success === false) { this.showMessage(r?.message || r?.Message || 'The technician could not be added', 'error'); return; }
        this.showMessage(r?.message || 'Technician added', 'success');
        this.addingTech.set(false);
        this.loadAllData();
        this.refreshed.emit();
      },
      error: (e: any) => { this.addTechSaving.set(false); this.showMessage(e?.error?.message || 'The technician could not be added', 'error'); },
    });
  }

  // ═══════════════ TECHNICIAN DELEGATION ═══════════════

  requestNewAssign() {
    const c = this.complaintData(); if (!c) return;
    this.assignRequested.emit({
      complaintId: c.ComplaintId,
      complaintNumber: c.ComplaintNumber,
      subject: c.Subject,
      customerName: this.customerData()?.CustomerName,
      customerPhone: this.customerData()?.MobileNumber,
      priority: c.Priority
    });
    this.close();
  }
  requestReassign(a: any) {
    this.reassignRequested.emit({
      ...a,
      complaintId: this.complaintData()?.ComplaintId,
      complaintNumber: this.complaintData()?.ComplaintNumber,
      subject: this.complaintData()?.Subject,
      customerName: this.customerData()?.CustomerName,
      customerPhone: this.customerData()?.MobileNumber,
      priority: this.complaintData()?.Priority
    });
    this.close();
  }
  requestUnassign(a: any) {
    this.unassignRequested.emit({
      ...a,
      complaintNumber: this.complaintData()?.ComplaintNumber,
      complaintSubject: this.complaintData()?.Subject
    });
    this.close();
  }

  startAssignment(a: any) {
    this.api.updateAssignment(a.AssignmentId, { status: 'InProgress' }).subscribe({
      next: (r: any) => {
        if (r?.Success ?? r?.success) {
          this.showMessage('Work started', 'success');
          this.loadAllData();
          this.refreshed.emit();
        } else {
          this.showMessage(r?.Message || r?.message || 'Failed to start work', 'error');
        }
      },
      error: () => this.showMessage('Error starting work', 'error')
    });
  }

  // ═══════════════ MARK RESOLVED (with a reason) ═══════════════
  /** The Mark Resolved box is open. */
  resolveOpen = signal(false);
  /** The reason typed in it (required; saved on the timeline). */
  resolveReason = signal('');
  /** The API's refusal, shown in the box. */
  resolveError = signal('');
  /** Refused because no technician worked on it: the box only says why. */
  resolveBlocked = computed(() => this.resolveError() === NO_TECHNICIAN_WORK);

  markComplaintResolved() {
    if (this.assignments().some(a => !['completed', 'removed'].includes(String(a.Status ?? '').toLowerCase()))) {
      this.showMessage('Complete or remove the open technician assignment first', 'error');
      return;
    }
    this.resolveReason.set('');
    this.resolveError.set('');
    this.resolveOpen.set(true);
  }

  closeResolve() {
    if (this.saving()) return;
    this.resolveOpen.set(false);
  }

  confirmResolve() {
    const reason = this.resolveReason().trim();
    if (!reason) { this.resolveError.set(`Enter a reason to resolve the ${this.jobNoun()}.`); return; }
    this.saving.set(true);
    // the id of "WorkCompleted" is looked up: it used to be sent as 5, which is another
    // status ("Assigned") in this tenant's database
    this.api.getComplaintStatuses().subscribe({
      next: statuses => {
        const workCompleted = statusIdByName(statuses ?? [], 'WorkCompleted');
        if (workCompleted === undefined) {
          this.saving.set(false);
          this.showMessage("Status 'WorkCompleted' is not configured", 'error');
          return;
        }
        this.api.updateComplaintStatus(this.complaintId, workCompleted, reason).subscribe({
          next: (r: any) => {
            this.saving.set(false);
            if (r?.Success ?? r?.success) {
              this.resolveOpen.set(false);
              this.showMessage(this.isInstallation() ? 'Installation job completed' : 'Ticket resolved', 'success');
              this.loadAllData();
              this.refreshed.emit();
            } else {
              this.resolveError.set(r?.Message || r?.message || 'Failed to resolve');
            }
          },
          // a refusal comes back as 400 with the reason in the body
          error: (e: any) => {
            this.saving.set(false);
            this.resolveError.set(e?.error?.message || e?.error?.Message || `Error completing ${this.jobNoun()}`);
          }
        });
      },
      error: () => { this.saving.set(false); this.resolveError.set(`Error completing ${this.jobNoun()}`); }
    });
  }

  // ═══════════════ MARK COMPLETE ═══════════════
  startMarkComplete(a: any) {
      if (this.viewOnly) return;
    this.completingAssignmentId = a.AssignmentId;
    this.completeForm = {
      WorkDone: a.WorkDone || '',
      PartsUsed: a.PartsUsed || '',
      CompletionRemarks: a.CompletionRemarks || ''
    };
  }
  cancelMarkComplete() {
    this.completingAssignmentId = null;
    this.completeForm = { WorkDone: '', PartsUsed: '', CompletionRemarks: '' };
  }
  submitMarkComplete(a: any) {
    if (!this.completeForm.WorkDone?.trim()) {
      this.showMessage('Work done is required', 'error'); return;
    }
    this.savingComplete.set(true);
    this.api.updateAssignment(a.AssignmentId, {
      workDone:          this.completeForm.WorkDone,
      partsUsed:         this.completeForm.PartsUsed,
      completionRemarks: this.completeForm.CompletionRemarks,
      status:            'Completed'
    }).subscribe({
      next: (r: any) => {
        this.savingComplete.set(false);
        if (r?.Success ?? r?.success) {
          this.showMessage('Assignment marked complete', 'success');
          this.completingAssignmentId = null;
          this.loadAllData();
          this.refreshed.emit();
        } else {
          this.showMessage(r?.Message || r?.message || 'Failed to mark complete', 'error');
        }
      },
      // a refusal (e.g. too few photos, Settings › Service Workflow) comes back as a 400 with its message
      error: (e: any) => { this.savingComplete.set(false); this.showMessage(e?.error?.message || e?.error?.Message || 'Error marking complete', 'error'); }
    });
  }

  // ═══════════════ SPARE PARTS (edit existing only) ═══════════════
  startEditSpare(p: any) {
     if (this.viewOnly) return;
    this.editingSpareId = p.RequestId;
    this.editSpare = {
      Quantity: p.Quantity,
      UrgencyLevel: p.UrgencyLevel,
      Status: p.Status,
      Remarks: p.Remarks ?? ''
    };
  }
  cancelEditSpare() { this.editingSpareId = null; this.editSpare = {}; }
  saveEditSpare(p: any) {
    const q = Number(this.editSpare.Quantity);
    if (!q || q < 1) { this.showMessage('Quantity must be at least 1', 'error'); return; }
    this.savingSpare.set(true);
    this.api.updateSparePartRequest(p.RequestId, {
      spareQuantity: q, spareUrgency: this.editSpare.UrgencyLevel,
      spareRemarks: this.editSpare.Remarks, spareStatus: this.editSpare.Status
    }).subscribe({
      next: (r: any) => {
        this.savingSpare.set(false);
        if (r?.Success ?? r?.success) {
          this.showMessage('Spare updated', 'success');
          this.editingSpareId = null; this.editSpare = {};
          this.loadAllData();
        } else {
          this.showMessage(r?.Message || r?.message || 'Update failed', 'error');
        }
      },
      error: () => { this.savingSpare.set(false); this.showMessage('Error updating spare', 'error'); }
    });
  }
  async deleteSpare(requestId: number) {
      if (this.viewOnly) return;
    if (!(await this.dialog.confirm('Delete this spare part request?'))) return;
    this.savingSpare.set(true);
    this.api.deleteSparePartRequest(requestId).subscribe({
      next: (r: any) => {
        this.savingSpare.set(false);
        if (r?.Success ?? r?.success) { this.showMessage('Spare deleted', 'success'); this.loadAllData(); }
        else this.showMessage(r?.Message || r?.message || 'Delete failed', 'error');
      },
      error: () => { this.savingSpare.set(false); this.showMessage('Error deleting spare', 'error'); }
    });
  }

  // ───────────────────────── COMMENTS ─────────────────────────
  addComment() {
      if (this.viewOnly) return;
  if (!this.newComment.trim()) return;
    this.savingComment.set(true);
    this.api.addComment(this.complaintId, this.newComment, this.isInternalComment).subscribe({
      next: (r: any) => {
        this.savingComment.set(false);
        if (r?.Success ?? r?.success) {
          this.newComment = ''; this.isInternalComment = false;
          this.loadAllData();
          this.showMessage('Comment added', 'success');
        } else {
          this.showMessage(r?.Message || r?.message || 'Failed to add comment', 'error');
        }
      },
      error: () => { this.savingComment.set(false); this.showMessage('Error adding comment', 'error'); }
    });
  }

  // ═══════════════════════════════════════════════════════════════════
  // LEAFLET MAP
  // ═══════════════════════════════════════════════════════════════════
  private initCustomerMap() {
    if (typeof L === 'undefined' || !this.customerMapRef?.nativeElement) return;
    this.customerMap?.remove();
    const lat = Number(this.editData.customer?.Latitude)  || this.DEFAULT_LAT;
    const lng = Number(this.editData.customer?.Longitude) || this.DEFAULT_LNG;
    this.customerMap = this._buildMap(this.customerMapRef.nativeElement, lat, lng);
    this.customerMarker = this._buildMarker(this.customerMap, lat, lng,
      (la, lo, addr) => this._updateCustomerLoc(la, lo, addr));
  }
  private initLocationMap() {
    if (typeof L === 'undefined' || !this.locationMapRef?.nativeElement) return;
    this.locationMap?.remove();
    const lat = Number(this.editData.location?.Latitude)  || this.DEFAULT_LAT;
    const lng = Number(this.editData.location?.Longitude) || this.DEFAULT_LNG;
    this.locationMap = this._buildMap(this.locationMapRef.nativeElement, lat, lng);
    this.locationMarker = this._buildMarker(this.locationMap, lat, lng,
      (la, lo, addr) => this._updateServiceLoc(la, lo, addr));
  }
  private _buildMap(el: HTMLElement, lat: number, lng: number): any {
    const map = L.map(el).setView([lat, lng], 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      { attribution: '© OpenStreetMap', maxZoom: 19 }).addTo(map);
    setTimeout(() => map.invalidateSize(), 80);
    return map;
  }
  private _buildMarker(map: any, lat: number, lng: number,
                       onMove: (la: number, lo: number, addr?: string) => void): any {
    const icon = L.icon({
      iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
      shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
      iconSize: [25, 41], iconAnchor: [12, 41]
    });
    const marker = L.marker([lat, lng], { draggable: true, icon }).addTo(map);
    marker.on('dragend', (ev: any) => {
      const p = ev.target.getLatLng();
      this._reverseGeocode(p.lat, p.lng).then(addr => onMove(p.lat, p.lng, addr));
    });
    map.on('click', (ev: any) => {
      marker.setLatLng(ev.latlng);
      this._reverseGeocode(ev.latlng.lat, ev.latlng.lng).then(addr => onMove(ev.latlng.lat, ev.latlng.lng, addr));
    });
    return marker;
  }
  private _updateCustomerLoc(lat: number, lng: number, addr?: string) {
    this.editData.customer.Latitude = lat;
    this.editData.customer.Longitude = lng;
    if (addr) this.editData.customer.Address = addr;
  }
  private _updateServiceLoc(lat: number, lng: number, addr?: string) {
    this.editData.location.Latitude = lat;
    this.editData.location.Longitude = lng;
    if (addr) {
      this.editData.location.LocationAddress = addr;
      this.editData.location.LocationName = addr.split(',')[0]?.trim() || this.editData.location.LocationName;
    }
  }
  useCurrentLocationCustomer() { this._useCurrentLocation('customer'); }
  useCurrentLocationLocation() { this._useCurrentLocation('location'); }
  private _useCurrentLocation(section: 'customer'|'location') {
    if (!navigator.geolocation) { this.showMessage('Geolocation not supported', 'error'); return; }
    navigator.geolocation.getCurrentPosition(
      pos => {
        const { latitude: la, longitude: lo } = pos.coords;
        if (section === 'customer' && this.customerMap && this.customerMarker) {
          this.customerMap.setView([la, lo], 16);
          this.customerMarker.setLatLng([la, lo]);
          this._reverseGeocode(la, lo).then(addr => this._updateCustomerLoc(la, lo, addr));
        }
        if (section === 'location' && this.locationMap && this.locationMarker) {
          this.locationMap.setView([la, lo], 16);
          this.locationMarker.setLatLng([la, lo]);
          this._reverseGeocode(la, lo).then(addr => this._updateServiceLoc(la, lo, addr));
        }
      },
      err => this.showMessage('Cannot access location: ' + (err.message || 'denied'), 'error'),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }
  onCustomerSearchInput(event: Event) { this._debouncedSearch((event.target as HTMLInputElement).value, 'customer'); }
  onLocationSearchInput(event: Event) { this._debouncedSearch((event.target as HTMLInputElement).value, 'location'); }
  private _debouncedSearch(q: string, section: 'customer'|'location') {
    if (this.searchTimeout) clearTimeout(this.searchTimeout);
    if (!q || q.length < 3) {
      if (section === 'customer') this.customerSearchResults = [];
      else this.locationSearchResults = [];
      return;
    }
    this.searchTimeout = setTimeout(() => this._searchPlaces(q, section), 400);
  }
  private _searchPlaces(q: string, section: 'customer'|'location') {
    this.isSearching = true;
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q)}&limit=8&countrycodes=in&addressdetails=1`;
    fetch(url)
      .then(r => r.json())
      .then(data => {
        if (section === 'customer') this.customerSearchResults = Array.isArray(data) ? data : [];
        else this.locationSearchResults = Array.isArray(data) ? data : [];
        this.isSearching = false;
      })
      .catch(() => {
        this.isSearching = false;
        if (section === 'customer') this.customerSearchResults = [];
        else this.locationSearchResults = [];
      });
  }
  selectCustomerSearchResult(r: any) {
    const la = parseFloat(r.lat), lo = parseFloat(r.lon);
    if (this.customerMap && this.customerMarker) {
      this.customerMap.setView([la, lo], 16);
      this.customerMarker.setLatLng([la, lo]);
    }
    this._updateCustomerLoc(la, lo, r.display_name);
    this.customerSearchResults = [];
  }
  selectLocationSearchResult(r: any) {
    const la = parseFloat(r.lat), lo = parseFloat(r.lon);
    if (this.locationMap && this.locationMarker) {
      this.locationMap.setView([la, lo], 16);
      this.locationMarker.setLatLng([la, lo]);
    }
    this._updateServiceLoc(la, lo, r.display_name);
    this.locationSearchResults = [];
  }
  private _reverseGeocode(la: number, lo: number): Promise<string> {
    return fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${la}&lon=${lo}&zoom=18&addressdetails=1`)
      .then(r => r.json()).then(d => d?.display_name || '').catch(() => '');
  }
  private destroyCustomerMap() {
    try { this.customerMap?.remove(); } catch {}
    this.customerMap = null; this.customerMarker = null;
    this.customerSearchResults = [];
  }
  private destroyLocationMap() {
    try { this.locationMap?.remove(); } catch {}
    this.locationMap = null; this.locationMarker = null;
    this.locationSearchResults = [];
  }
  private destroyMaps() { this.destroyCustomerMap(); this.destroyLocationMap(); }

  // ═══════════════ PAYMENT ═══════════════
  openPayForm() {
    this.loadPaymentSetup();
    this.payForm.serviceChargeAmount = this.defaultCharge();
    this.payForm.sparePartsAmount    = 0;
    this.payForm.discountAmount      = 0;
    this.recalcTotal();
    this.payForm.amountPaid = this.payForm.totalAmount;
    this.showPayForm.set(true);
  }

  cancelPayForm() { this.showPayForm.set(false); this.resetPayForm(); }

  private resetPayForm() {
    this.payForm = {
      paymentType: 'ServiceCharge', serviceChargeAmount: 0, sparePartsAmount: 0,
      discountAmount: 0, totalAmount: 0, amountPaid: 0,
      paymentMethod: 'Cash', upiIdUsed: '', transactionReference: '', remarks: ''
    };
  }

  recalcTotal() {
    const t = (Number(this.payForm.serviceChargeAmount) || 0)
            + (Number(this.payForm.sparePartsAmount)    || 0)
            - (Number(this.payForm.discountAmount)      || 0);
    this.payForm.totalAmount = Math.max(0, t);
    this.payForm.amountPaid  = this.payForm.totalAmount;
  }

  onPayMethodChange() {
    if (this.payForm.paymentMethod !== 'UPI') this.payForm.upiIdUsed = '';
    if (this.payForm.paymentMethod === 'Cash')  this.payForm.transactionReference = '';
  }

  submitPayment() {
    if (this.payForm.amountPaid === null || this.payForm.amountPaid === undefined) {
      this.showMessage('Amount paid is required', 'error'); return;
    }
    this.savingPayment.set(true);
    this.api.recordComplaintPayment({
      complaintId:          this.complaintId,
      paymentType:          this.payForm.paymentType,
      serviceChargeAmount:  Number(this.payForm.serviceChargeAmount) || 0,
      sparePartsAmount:     Number(this.payForm.sparePartsAmount)    || 0,
      discountAmount:       Number(this.payForm.discountAmount)      || 0,
      totalAmount:          Number(this.payForm.totalAmount)         || 0,
      amountPaid:           Number(this.payForm.amountPaid)          || 0,
      paymentMethod:        this.payForm.paymentMethod,
      upiIdUsed:            this.payForm.upiIdUsed  || null,
      transactionReference: this.payForm.transactionReference || null,
      remarks:              this.payForm.remarks || null
    }).subscribe({
      next: (r: any) => {
        this.savingPayment.set(false);
        if (r?.Success ?? r?.success) {
          this.showMessage('Payment recorded', 'success');
          this.cancelPayForm();
          this.loadPayments();
        } else {
          this.showMessage(r?.Message || r?.message || 'Failed to record payment', 'error');
        }
      },
      // a refused payment comes back as 400 with the reason
      error: (err: any) => { this.savingPayment.set(false); this.showMessage(err?.error?.message || 'Error recording payment', 'error'); }
    });
  }

  payMethodIcon(m: any): string {
    const s = String(m || '').toLowerCase();
    if (s === 'cash') return 'payments';
    if (s === 'upi')  return 'qr_code';
    if (s === 'card') return 'credit_card';
    return 'account_balance';
  }

  payStatusClass(s: any): string {
    return 'pstat-' + String(s || 'pending').toLowerCase();
  }

  // ───────────────────────── UTIL ─────────────────────────
  display(v: any, fallback = '—'): string {
    if (v === null || v === undefined) return fallback;
    if (typeof v === 'object') return fallback;
    const s = String(v).trim();
    return s === '' ? fallback : s;
  }
  formatDate(d: any): string {
    if (!d || (typeof d === 'object' && !(d instanceof Date))) return '—';
    const dt = new Date(d); return isNaN(dt.getTime()) ? '—' : dt.toLocaleDateString('en-IN');
  }
  formatDateTime(d: any): string {
    if (!d || (typeof d === 'object' && !(d instanceof Date))) return '—';
    const dt = new Date(d); return isNaN(dt.getTime()) ? '—' : dt.toLocaleString('en-IN');
  }
  statusClass(id: any): string {
    const m: Record<number,string> = { 1:'status-new', 2:'status-progress', 3:'status-resolved', 4:'status-closed' };
    return m[Number(id)] || 'status-new';
  }
  priorityClass(p: any): string { return `priority-${String(p || 'medium').toLowerCase()}`; }
  assignStatusClass(s: any): string { return String(s || 'assigned').toLowerCase().replace(/\s+/g, ''); }
  isAssignmentActive(a: any): boolean {
    const s = String(a?.Status || '').toLowerCase();
    return s !== 'completed' && s !== 'removed';
  }
  isWarrantyExpired(): boolean {
    const e = this.productData()?.WarrantyExpiryDate;
    if (!e) return false;
    const dt = new Date(e); return !isNaN(dt.getTime()) && dt < new Date();
  }

  showMessage(msg: string, type: 'success'|'error') {
    this.toastMessage.set(msg); this.toastType.set(type);
    this.showToast.set(true);
    setTimeout(() => this.showToast.set(false), 2600);
  }
  refresh() { this.loadAllData(); this.refreshed.emit(); }
  close()   { this.destroyMaps(); this.closed.emit(); }

  // ── Cancel ticket: the shared dialog; the window stays open showing the ticket as Cancelled
  cancellingTicket = signal(false);
  onTicketCancelled(number: string) {
    this.cancellingTicket.set(false);
    this.showMessage(number + ' cancelled', 'success');
    this.refresh();
  }
}
