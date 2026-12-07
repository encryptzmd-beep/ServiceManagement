import { ProductMasterDTO } from '../../Models/ApiModels';
import { CrmProductDto } from '../../Models/CrmModels';
import { AutocompleteOption } from '../autocomplete-component/autocomplete-component';
import { productRateLabels } from '../shared/product-rates';

/** The product master as autocomplete choices: name, "code · brand · model", and the sales rate with the MRP under it at the right. */
export function salesProductOptions(products: ProductMasterDTO[]): AutocompleteOption<number>[] {
  return products.map(p => {
    const rates = productRateLabels(p);
    return {
      value: p.productMasterId,
      label: p.productName,
      sub: [p.productCode, p.brand, p.model].map(v => (v ?? '').trim()).filter(Boolean).join(' · '),
      aside: rates.rate,
      asideSub: rates.mrp,
    };
  });
}

/**
 * Spare parts as autocomplete choices beside the products. A spare part has no product master id, so
 * its value is minus its spare part id (product ids are positive): see {@link spareIdOf}.
 */
export function spareProductOptions(spares: CrmProductDto[]): AutocompleteOption<number>[] {
  return spares.filter(s => !!s.sparePartId).map(s => {
    const rates = productRateLabels(s);
    return {
      value: -Number(s.sparePartId),
      label: s.productName,
      sub: ['Spare part', (s.productCode ?? '').trim(), 'Stock ' + Number(s.stockQuantity ?? 0)].filter(Boolean).join(' · '),
      aside: rates.rate,
      asideSub: rates.mrp,
    };
  });
}

/** The spare part id of an autocomplete value (negative), or null for a product. */
export function spareIdOf(value: number): number | null {
  return value < 0 ? -value : null;
}

/**
 * Products and spare parts as one list by name: a spare part sits among the products, not at the end.
 * A product comes before a spare part of the same name.
 */
export function productAndSpareOptions(products: ProductMasterDTO[], spares: CrmProductDto[]): AutocompleteOption<number>[] {
  const all = [...salesProductOptions(products), ...spareProductOptions(spares)];
  const name = (o: AutocompleteOption<number>) => (o.label ?? '').trim();
  return all
    .map((o, i) => ({ o, i }))
    .sort((a, b) => name(a.o).localeCompare(name(b.o), undefined, { sensitivity: 'base' })
      || (a.o.value < 0 ? 1 : 0) - (b.o.value < 0 ? 1 : 0) || a.i - b.i)
    .map(x => x.o);
}
