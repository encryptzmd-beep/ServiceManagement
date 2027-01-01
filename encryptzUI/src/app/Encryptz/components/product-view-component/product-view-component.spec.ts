import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { FinanceService } from '../../Services/finance-service';

import { ProductViewComponent } from './product-view-component';

describe('ProductViewComponent', () => {
  let component: ProductViewComponent;
  let fixture: ComponentFixture<ProductViewComponent>;
  let finance: { itemLink: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    finance = { itemLink: vi.fn(() => of({ success: true, message: '', data: null })) };
    await TestBed.configureTestingModule({
      imports: [ProductViewComponent],
      providers: [provideRouter([]), { provide: FinanceService, useValue: finance }],
    }).compileComponents();

    fixture = TestBed.createComponent(ProductViewComponent);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  const show = (id: number) => {
    fixture.componentRef.setInput('product', { productMasterId: id, productName: 'Split AC 1.5 ton', productCode: 'SAC-15', isActive: true } as any);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };

  it('shows the Finance item of the product; nothing when Finance is off or the call fails', () => {
    finance.itemLink.mockReturnValueOnce(of({ success: true, message: '', data: { itemId: 11, name: 'Split AC 1.5 ton', code: 'SAC-15', groupName: 'Split', unitSymbol: 'NOS', hsnCode: '8415', taxability: 1, isActive: true, gstText: '28%' } }));
    let el = show(5);
    expect(finance.itemLink).toHaveBeenCalledWith({ productMasterId: 5 });
    expect(el.textContent).toContain('Finance item');
    expect(el.textContent).toContain('8415 · 28%');
    expect(el.textContent).toContain('Open in Finance');

    finance.itemLink.mockReturnValueOnce(throwError(() => ({ status: 403 })));
    el = show(6);
    expect(el.textContent).not.toContain('Finance item');
  });
});
