/** Finance › Gateway, the Finance home (page 60). Money is Dr +, Cr −. */
export interface GatewayCash { ledgerId: number; name: string | null; balance: number; lowest: number; first: string; }
export interface GatewayMoney { on: string; branchName: string | null; cash: number; cashLedgers: number; bank: number; bankLedgers: number; belowZero: GatewayCash[]; }
export interface GatewayBills { count: number; amount: number; first: string | null; days: number; }
export interface GatewayDues { on: string; receive: number; receiveOverdue: number; pay: number; payOverdue: number; customersLate: GatewayBills; suppliersLate: GatewayBills; suppliersSoon: GatewayBills; }
export interface GatewayOpenings { difference: number; }
export interface GatewayRecurring { count: number; name: string | null; amount: number; first: string | null; }
export interface GatewayReorder { count: number; name: string | null; }
export interface GatewayBatches { soon: number; expired: number; days: number; }
export interface GatewayStockCost { items: number; }
export interface GatewayVoucher {
  voucherId: number; voucherTypeId: number; typeName: string | null; voucherNo: string | null; voucherDate: string | null; amount: number; status: number;
  withItems: boolean; name: string | null; createdBy: string | null; createdAt: string | null;
}
/** The parts of the page; each is asked by itself. */
export interface GatewayParts {
  money: GatewayMoney; dues: GatewayDues; openings: GatewayOpenings; recurring: GatewayRecurring; reorder: GatewayReorder; batches: GatewayBatches; 'stock-cost': GatewayStockCost; recent: GatewayVoucher[];
}
