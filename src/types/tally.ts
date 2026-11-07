export type VoucherType = 'Sales' | 'Purchase' | 'Credit Note' | 'Debit Note';
export type SupplyType = 'Inter-State' | 'Intra-State';

export interface CompanyProfile {
  id: string;
  name: string;
  tallyCompanyName: string; // Populates <SVCURRENTCOMPANY> in Tally XML if set
  gstin: string;
  stateName: string;
  defaultRole: 'auto_by_company' | 'buyer_purchase' | 'supplier_sales';
}

export interface InvoiceLineItem {
  id: string;
  description: string;
  hsnSac: string;
  gstRate: number;
  quantity: number;
  unit: string;
  rateInclTax: number;
  rateExclTax: number;
  amount: number;
  batchOrChassisNo?: string;
}

export interface TaxInvoice {
  id: string;
  companyId?: string;
  invoiceNumber: string;
  invoiceDate: string; // YYYY-MM-DD
  voucherType: VoucherType;
  originalInvoiceNo?: string; // For Credit Note / Debit Note
  originalInvoiceDate?: string; // YYYY-MM-DD
  supplierName: string;
  supplierGstin: string;
  supplierState: string;
  supplierStateCode: string;
  supplierAddress: string;
  buyerName: string;
  buyerGstin: string;
  buyerState: string;
  buyerStateCode: string;
  buyerAddress: string;
  placeOfSupply: string;
  irn: string;
  ackNo: string;
  ackDate: string; // YYYY-MM-DD
  ewayBillNo: string;
  ewayBillDate: string; // YYYY-MM-DD
  vehicleNo: string;
  referenceNo: string;
  termsOfDelivery: string;
  supplyType: SupplyType;
  lineItems: InvoiceLineItem[];
  taxableValue: number;
  igstAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  freightAmount?: number;
  discountAmount?: number;
  tcsAmount?: number;
  roundOff: number;
  totalAmount: number;
  sourceFileName?: string;
  sourcePageNumber?: number;
  sourceImageUrl?: string;
  sourceMimeType?: string;
  selected: boolean;
}

export interface TallyLedgerConfig {
  companyName: string;
  companyGstin?: string;
  defaultRole: 'auto_by_company' | 'buyer_purchase' | 'supplier_sales';
  salesInterStateLedger: string;
  salesIntraStateLedger: string;
  purchaseInterStateLedger: string;
  purchaseIntraStateLedger: string;
  creditNoteLedger: string;
  debitNoteLedger: string;
  igstLedger: string;
  cgstLedger: string;
  sgstLedger: string;
  freightLedger: string;
  discountLedger: string;
  tcsLedger: string;
  roundOffLedger: string;
  stockGroup: string;
  splitStockItemsByRate: boolean;
  autoSplitLedgersByGstRate: boolean;
  includeMastersInXml: boolean;
  includeEwayAndEinvoice: boolean;
}

export interface AccountingEntryPreview {
  ledgerName: string;
  role: 'Party' | 'Sales/Purchase' | 'Tax' | 'Additional' | 'RoundOff';
  isDebit: boolean;
  amount: number; // positive absolute value for display
  tallySignedAmount: number; // negative for Debit, positive for Credit
}

export interface VoucherBalanceResult {
  isBalanced: boolean;
  totalDebit: number;
  totalCredit: number;
  difference: number;
  entries: AccountingEntryPreview[];
}

export interface Gstr2bRecord {
  supplierGstin: string;
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: string;
  taxableValue: number;
  igstAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  totalAmount: number;
  irn?: string;
  itcAvailable: 'Yes' | 'No';
}
