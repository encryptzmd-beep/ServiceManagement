import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../Services/API/api-service';

/** 10 digits after dropping spaces, dashes, +91 / 91 or a leading 0 (the API checks the same). */
export function normaliseMobile(value: string): string | null {
  let d = (value ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.length === 10 ? d : null;
}

interface Form {
  mobile: string; fullName: string; email: string; category: string; subject: string;
  brandName: string; modelNumber: string; description: string; locationName: string;
}

const EMPTY: Form = {
  mobile: '', fullName: '', email: '', category: '', subject: '',
  brandName: '', modelNumber: '', description: '', locationName: '',
};

/** A product of the product master, as the Model suggestions show it. */
export interface ProductOption { name: string; brand: string; model: string; }

/**
 * The products that match what is typed in Model (name, model or brand; every word must match),
 * narrowed to the brand typed when it is a known brand. At most `limit`.
 */
export function matchProducts(list: ProductOption[], typed: string, brand: string, limit = 8): ProductOption[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const b = brand.trim().toLowerCase();
  const knownBrand = !!b && list.some(p => p.brand.toLowerCase() === b);
  return list
    .filter(p => !knownBrand || p.brand.toLowerCase() === b)
    .filter(p => {
      const hay = `${p.name} ${p.model} ${p.brand}`.toLowerCase();
      return words.every(w => hay.includes(w));
    })
    .slice(0, limit);
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Office staff register a complaint for a customer who phones in (Tickets › Register Ticket). */
@Component({
  selector: 'app-staff-complaint-register',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './staff-complaint-register-component.html',
  styleUrl: './staff-complaint-register-component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StaffComplaintRegisterComponent {
  private api = inject(ApiService);

  form = signal<Form>({ ...EMPTY });
  categories = signal<string[]>([]);
  /** null: not looked up yet (or the mobile is not complete). */
  customer = signal<{ found: boolean; customerName?: string | null } | null>(null);
  lookingUp = signal(false);
  saving = signal(false);
  error = signal('');
  done = signal<string | null>(null);
  photo = signal<{ base64: string; name: string; type: string } | null>(null);

  readonly isNew = computed(() => this.customer()?.found === false);

  /** The product master, for the Brand and Model suggestions. Anything else typed is kept as typed. */
  products = signal<ProductOption[]>([]);
  readonly brands = computed(() =>
    [...new Set(this.products().map(p => p.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b)));
  productOpen = signal(false);
  productActive = signal(-1);
  readonly productMatches = computed(() =>
    this.productOpen() ? matchProducts(this.products(), this.form().modelNumber, this.form().brandName) : []);
  private lookedUp = '';

  constructor() {
    this.api.getComplaintCategories().subscribe({
      next: (r: any) => this.categories.set(r?.data ?? []),
      error: () => this.categories.set([]),
    });
    // the staff list (ProductMaster/list): /customer/product-master is sent with the customer token,
    // and its 401 would sign the staff member out to the customer login
    this.api.getProductMasterList(undefined, 1000).subscribe({
      next: (r: any) => {
        const raw = Array.isArray(r?.data) ? r.data : Array.isArray(r) ? r : [];
        this.products.set(raw
          .filter((p: any) => p && p.isActive !== false && (p.productName || p.model))
          .map((p: any) => ({
            name: String(p.productName ?? '').trim(),
            brand: String(p.brand ?? '').trim(),
            model: String(p.model ?? '').trim(),
          })));
      },
      error: () => this.products.set([]),   // no suggestions; the fields still take what is typed
    });
  }

  /** Typing in Model opens the product suggestions. */
  onModelInput(value: string): void {
    this.set('modelNumber', value);
    this.productOpen.set(true);
    this.productActive.set(-1);
  }

  /** A product picked from the list fills Brand and Model; both can still be changed. */
  pickProduct(p: ProductOption): void {
    this.form.update(f => ({ ...f, brandName: p.brand || f.brandName, modelNumber: p.model || p.name }));
    this.closeProducts();
  }

  /** Brand · model under the product name in the suggestions. */
  productLine(p: ProductOption): string {
    return [p.brand, p.model].filter(Boolean).join(' · ');
  }

  closeProducts(): void {
    this.productOpen.set(false);
    this.productActive.set(-1);
  }

  /** Arrow keys move through the suggestions, Enter picks, Escape closes (what is typed stays). */
  onModelKey(event: KeyboardEvent): void {
    const list = this.productMatches();
    if (event.key === 'Escape') { this.closeProducts(); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.productOpen()) { this.productOpen.set(true); return; }
      if (!list.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.productActive.set((this.productActive() + step + list.length) % list.length);
      return;
    }
    if (event.key === 'Enter' && this.productOpen() && this.productActive() >= 0 && list[this.productActive()]) {
      event.preventDefault();
      this.pickProduct(list[this.productActive()]);
    }
  }

  set<K extends keyof Form>(key: K, value: string): void {
    this.form.update(f => ({ ...f, [key]: value }));
    this.error.set('');
    if (key === 'mobile') this.onMobile(value);
  }

  private onMobile(value: string): void {
    const m = normaliseMobile(value);
    if (!m) { this.customer.set(null); this.lookedUp = ''; this.lookingUp.set(false); return; }
    if (m === this.lookedUp) return;
    this.lookedUp = m;
    this.lookingUp.set(true);
    this.api.staffCustomerLookup(m).subscribe({
      next: (r: any) => {
        if (this.lookedUp !== m) return;
        this.lookingUp.set(false);
        this.customer.set({ found: !!r?.data?.found, customerName: r?.data?.customerName ?? null });
      },
      error: () => {
        if (this.lookedUp !== m) return;   // an older lookup
        this.lookingUp.set(false);
        this.customer.set({ found: false });
      },
    });
  }

  onPhoto(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type) || file.size > MAX_IMAGE_BYTES) {
      this.error.set('The photo must be a JPG, PNG or WEBP image of up to 5 MB');
      input.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result ?? '');
      this.photo.set({ base64: data.slice(data.indexOf(',') + 1), name: file.name, type: file.type });
    };
    reader.readAsDataURL(file);
  }

  removePhoto(): void { this.photo.set(null); }

  /** The first problem of the form, worded as the API words it. */
  problem(): string | null {
    const f = this.form();
    if (!normaliseMobile(f.mobile)) return 'Enter a valid 10-digit mobile number';
    if (this.isNew() && !f.fullName.trim()) return 'Enter the customer name';
    if (!f.subject.trim()) return 'Enter the subject';
    return null;
  }

  submit(event?: Event): void {
    event?.preventDefault();
    if (this.saving()) return;
    const problem = this.problem();
    if (problem) { this.error.set(problem); return; }

    const f = this.form();
    const p = this.photo();
    const t = (s: string) => s.trim() || undefined;
    this.saving.set(true);
    this.error.set('');
    this.api.staffRegisterComplaint({
      mobileNumber: normaliseMobile(f.mobile)!,
      fullName: t(f.fullName) ?? this.customer()?.customerName ?? undefined,
      email: t(f.email),
      subject: f.subject.trim(),
      category: t(f.category),
      brandName: t(f.brandName),
      modelNumber: t(f.modelNumber),
      description: t(f.description),
      locationName: t(f.locationName),
      imageBase64: p?.base64, imageName: p?.name, contentType: p?.type,
    }).subscribe({
      next: (r: any) => {
        this.saving.set(false);
        if (r?.success === false) { this.error.set(r?.message || 'The ticket could not be registered'); return; }
        this.done.set(r?.data?.complaintNumber ?? r?.data?.ComplaintNumber ?? 'Registered');
      },
      error: (err: any) => {
        this.saving.set(false);
        this.error.set(err?.error?.message || 'The ticket could not be registered. Try again');
      },
    });
  }

  another(): void {
    this.form.set({ ...EMPTY });
    this.customer.set(null);
    this.lookedUp = '';
    this.lookingUp.set(false);
    this.photo.set(null);
    this.closeProducts();
    this.error.set('');
    this.done.set(null);
  }
}
