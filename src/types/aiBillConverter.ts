export type InvoiceDocumentType =
  | 'Tax Invoice'
  | 'Bill of Supply'
  | 'Credit Note'
  | 'Debit Note';

export type InvoiceReviewStatus =
  | 'Ready'
  | 'Needs Review'
  | 'Validation Failed'
  | 'Duplicate'
  | 'Approved'
  | 'Exported';

export type PageProcessingStage =
  | 'uploading'
  | 'reading'
  | 'extracting'
  | 'validating'
  | 'reviewing'
  | 'ready'
  | 'failed';

export type PaymentVerificationStatus =
  | 'Unverified Margin Note'
  | 'Financed / EMI Note'
  | 'Partial / Pending Note'
  | 'Verified Settlement'
  | 'Unpaid / Credit';

export interface BoundingBoxRegion {
  /** Normalized 0-100 percentage coordinates relative to the invoice page image */
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}

export interface FieldEvidence {
  fieldKey: string;
  label: string;
  originalExtractedText: string | null;
  normalizedValue: string | number | null;
  confidenceScore: number; // 0.0 to 1.0
  isHandwritten: boolean;
  alternativeReadings?: string[];
  sourceRegion?: BoundingBoxRegion;
  validationStatus: 'valid' | 'warning' | 'error';
  warnings: string[];
}

export interface AiInvoiceLineItem {
  id: string;
  description: string;
  model: string | null;
  variant: string | null;
  colour: string | null;
  quantity: number;
  unit: string;
  unitRate: number;
  lineTaxableValue: number;
  hsnSac: string | null;
  gstRate: number; // e.g., 5 or 18
  discount: number;
  serialNumber: string | null;
  chassisNumber: string | null;
  motorNumber: string | null;
  batteryNumber: string | null;
  controllerNumber: string | null;
  chargerNumber: string | null;
  otherSpecifications: string | null;
}

export interface ValidationCheckItem {
  id: string;
  ruleNumber: number;
  title: string;
  category:
    | 'GSTIN'
    | 'DATE'
    | 'LINE_MATH'
    | 'TAX_CALC'
    | 'SUPPLY_CONTEXT'
    | 'GRAND_TOTAL'
    | 'DEBIT_CREDIT'
    | 'DUPLICATE'
    | 'MANDATORY_FIELDS';
  severity: 'pass' | 'warning' | 'error';
  printedValue?: string | number | null;
  calculatedValue?: string | number | null;
  difference?: number | null;
  message: string;
  canOverride: boolean;
}

export interface AuditTrailEntry {
  id: string;
  timestamp: string;
  action: string;
  field?: string;
  previousValue?: string;
  newValue?: string;
  note?: string;
}

export interface AiExtractedInvoiceRecord {
  id: string;
  selected: boolean;

  // A. Invoice Header
  invoiceNumber: string | null;
  originalInvoiceNumberText: string | null;
  invoiceDate: string | null; // YYYY-MM-DD normalized
  originalInvoiceDateText: string | null; // e.g., "04/10/2026"
  documentType: InvoiceDocumentType;
  currency: string;
  originalFileName: string;
  sourcePage: number;
  totalPagesInFile: number;
  sourcePageImageUrl: string;
  imageRotationDeg?: number;

  // B. Seller Details
  seller: {
    name: string | null;
    address: string | null;
    gstin: string | null;
    originalGstinText: string | null;
    state: string | null;
    stateCode: string | null;
    contactNumber: string | null;
  };

  // C. Buyer Details
  buyer: {
    name: string | null;
    careOfOrFatherName: string | null;
    billingAddress: string | null;
    shippingAddress: string | null;
    gstin: string | null;
    state: string | null;
    stateCode: string | null;
    contactNumber: string | null;
    uniqueIdNumber: string | null;
  };

  // D. Line Items & Vehicle Specifications
  items: AiInvoiceLineItem[];

  // E. Tax & Totals (Printed values preserved as extracted from document)
  tax: {
    taxableValue: number;
    cgstRate: number;
    cgstAmount: number;
    sgstRate: number;
    sgstAmount: number;
    igstRate: number;
    igstAmount: number;
    cess: number;
    otherCharges: number;
    discountTotal: number;
    roundOff: number;
    invoiceGrandTotal: number;
    amountInWords: string | null;
  };

  // F. Payment & Handwritten Annotations
  payment: {
    paymentStatus: PaymentVerificationStatus;
    paymentMethod: string | null;
    handwrittenMarginRemarks: string | null;
    handwrittenBodyRemarks: string | null;
    warrantyNotesHindi: string | null;
    isSettlementVerifiedByUser: boolean;
  };

  // G. Evidence, Confidence & Validation
  overallConfidence: number;
  fieldEvidence: Record<string, FieldEvidence>;
  extractionWarnings: string[];
  validationChecks: ValidationCheckItem[];
  status: InvoiceReviewStatus;
  manualOverrideApproved: boolean;
  manualOverrideReason: string;
  auditTrail: AuditTrailEntry[];
}

export interface PageProcessingTask {
  id: string;
  fileName: string;
  pageNumber: number;
  totalPages: number;
  stage: PageProcessingStage;
  progressPercent: number;
  retryCount: number;
  error?: string;
  previewImageUrl?: string;
  extractedInvoiceId?: string;
}

export type AccountingPerspective = 'seller_sales' | 'buyer_purchase';
export type TallyInvoiceExportMode = 'accounting_invoice' | 'inventory_invoice';

export interface TallyConverterSettings {
  companyName: string;
  companyGstin: string;
  companyState: string;
  companyStateCode: string;
  tallyVersionProfile:
    | 'TallyPrime 4.x / 5.x (GST Ready)'
    | 'TallyPrime 3.x'
    | 'Tally.ERP 9';
  accountingPerspective: AccountingPerspective;
  voucherType: 'Sales' | 'Purchase' | 'Credit Note' | 'Debit Note';
  invoiceMode: TallyInvoiceExportMode;

  // Ledger mappings
  salesLedger5Pct: string;
  salesLedger18Pct: string;
  salesLedgerDefault: string;
  purchaseLedger5Pct: string;
  purchaseLedger18Pct: string;
  purchaseLedgerDefault: string;
  cgstLedger: string;
  sgstLedger: string;
  igstLedger: string;
  cessLedger: string;
  otherChargesLedger: string;
  discountLedger: string;
  roundOffLedger: string;

  // Customer / Supplier mapping
  partyLedgerStrategy: 'exact_party_name' | 'prefixed_party_name' | 'custom_override';
  customPartyLedgerOverride: string;

  // Inventory mappings (used only when invoiceMode === 'inventory_invoice')
  defaultUnitName: string;
  stockGroupName: string;
  godownName: string;
  costCentreName: string;
  trackChassisAsBatch: boolean;
  includeSpecsInItemDescription: boolean;

  // Master & Duplicate preferences
  exportMastersSeparately: boolean;
  duplicateHandling: 'block_export' | 'flag_for_review' | 'tally_dupcombine';
}
