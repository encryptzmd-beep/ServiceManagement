import { ProductMasterDTO } from '../../Models/ApiModels';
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
