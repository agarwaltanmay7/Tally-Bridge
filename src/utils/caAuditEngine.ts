import { TaxInvoice, Gstr2bRecord } from '../types/tally';

export const GST_STATE_CODES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
};

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Validates 15-character Indian GSTIN format, extracts State Code & PAN,
 * and computes the official GSTN Modulo-36 Checksum digit.
 */
export function validateGstin(gstinRaw: string): {
  isValidFormat: boolean;
  isValidChecksum: boolean;
  stateCode: string;
  stateName: string;
  pan: string;
  expectedCheckChar?: string;
  message: string;
} {
  const gstin = (gstinRaw || '').trim().toUpperCase();
  if (!gstin) {
    return {
      isValidFormat: false,
      isValidChecksum: false,
      stateCode: '',
      stateName: 'Unregistered',
      pan: '',
      message: 'Unregistered / Missing GSTIN',
    };
  }

  const regex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
  const isValidFormat = regex.test(gstin);
  const stateCode = gstin.slice(0, 2);
  const stateName = GST_STATE_CODES[stateCode] || `State (${stateCode})`;
  const pan = gstin.length >= 12 ? gstin.slice(2, 12) : '';

  if (!isValidFormat) {
    return {
      isValidFormat: false,
      isValidChecksum: false,
      stateCode,
      stateName,
      pan,
      message: 'Invalid 15-char GSTIN structure',
    };
  }

  // Official Modulo-36 Checksum calculation
  let factor = 1;
  let total = 0;
  const codePointCount = 36;

  for (let i = 0; i < 14; i++) {
    const codePoint = GSTIN_CHARS.indexOf(gstin[i]);
    let digit = factor * codePoint;
    factor = factor === 2 ? 1 : 2;
    digit = Math.floor(digit / codePointCount) + (digit % codePointCount);
    total += digit;
  }

  const remainder = total % codePointCount;
  const checkCodePoint = (codePointCount - remainder) % codePointCount;
  const expectedCheckChar = GSTIN_CHARS[checkCodePoint];
  const isValidChecksum = gstin[14] === expectedCheckChar;

  return {
    isValidFormat: true,
    isValidChecksum,
    stateCode,
    stateName,
    pan,
    expectedCheckChar,
    message: isValidChecksum
      ? `Valid GSTIN (${stateName} · PAN: ${pan})`
      : `Checksum warning: 15th char is '${gstin[14]}', expected '${expectedCheckChar}'`,
  };
}

export interface InvoiceAuditFinding {
  invoiceId: string;
  invoiceNumber: string;
  severity: 'pass' | 'warning' | 'error';
  category:
    | 'GSTIN_CHECKSUM'
    | 'SUPPLY_TYPE_TAX_HEAD'
    | 'DUPLICATE_INVOICE'
    | 'MATH_ROUNDING'
    | 'FY_BOUNDARY';
  message: string;
}

export function runCaStatutoryAudit(invoices: TaxInvoice[]): {
  findings: InvoiceAuditFinding[];
  duplicateIds: Set<string>;
  partyTurnoverMap: Array<{
    partyName: string;
    partyGstin: string;
    pan: string;
    voucherCount: number;
    taxableTurnover: number;
    totalTax: number;
    grossTotal: number;
    exceeds50Lakh194Q: boolean;
    percentOf50Lakh: number;
  }>;
} {
  const findings: InvoiceAuditFinding[] = [];
  const duplicateIds = new Set<string>();
  const seenKeys = new Map<string, string>();

  // 1. Check each invoice
  for (const inv of invoices) {
    const supValidation = validateGstin(inv.supplierGstin);
    const buyValidation = validateGstin(inv.buyerGstin);

    if (!supValidation.isValidFormat) {
      findings.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        severity: 'error',
        category: 'GSTIN_CHECKSUM',
        message: `Supplier GSTIN (${inv.supplierGstin || 'Blank'}): ${supValidation.message}`,
      });
    } else if (!supValidation.isValidChecksum) {
      findings.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        severity: 'warning',
        category: 'GSTIN_CHECKSUM',
        message: `Supplier GSTIN (${inv.supplierGstin}): ${supValidation.message}`,
      });
    }

    if (inv.buyerGstin && !buyValidation.isValidFormat) {
      findings.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        severity: 'error',
        category: 'GSTIN_CHECKSUM',
        message: `Buyer GSTIN (${inv.buyerGstin}): ${buyValidation.message}`,
      });
    } else if (inv.buyerGstin && !buyValidation.isValidChecksum) {
      findings.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        severity: 'warning',
        category: 'GSTIN_CHECKSUM',
        message: `Buyer GSTIN (${inv.buyerGstin}): ${buyValidation.message}`,
      });
    }

    // 2. State Code vs Supply Type (Inter-State IGST vs Intra-State CGST+SGST)
    if (supValidation.stateCode && buyValidation.stateCode) {
      const isDifferentState =
        supValidation.stateCode !== buyValidation.stateCode;
      if (isDifferentState && inv.supplyType !== 'Inter-State') {
        findings.push({
          invoiceId: inv.id,
          invoiceNumber: inv.invoiceNumber,
          severity: 'error',
          category: 'SUPPLY_TYPE_TAX_HEAD',
          message: `Supplier state (${supValidation.stateCode}) != Buyer state (${buyValidation.stateCode}), so Supply Type must be Inter-State (IGST).`,
        });
      } else if (!isDifferentState && inv.supplyType !== 'Intra-State') {
        findings.push({
          invoiceId: inv.id,
          invoiceNumber: inv.invoiceNumber,
          severity: 'error',
          category: 'SUPPLY_TYPE_TAX_HEAD',
          message: `Supplier and Buyer are in the same state (${supValidation.stateCode}), so Supply Type must be Intra-State (CGST + SGST).`,
        });
      }
    }

    // 3. Duplicate Invoice Check (Supplier GSTIN + Invoice Number)
    const dupKey = `${(inv.supplierGstin || inv.supplierName).toUpperCase()}__${inv.invoiceNumber.trim().toUpperCase()}`;
    if (seenKeys.has(dupKey)) {
      duplicateIds.add(inv.id);
      const firstId = seenKeys.get(dupKey)!;
      duplicateIds.add(firstId);
      findings.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        severity: 'error',
        category: 'DUPLICATE_INVOICE',
        message: `Duplicate Invoice Number "${inv.invoiceNumber}" for supplier ${inv.supplierName}. Prevent double booking in Tally.`,
      });
    } else {
      seenKeys.set(dupKey, inv.id);
    }

    // 4. Financial Year Check (FY 2025-26: 2025-04-01 to 2026-03-31)
    if (
      inv.invoiceDate < '2025-04-01' ||
      inv.invoiceDate > '2026-03-31'
    ) {
      findings.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        severity: 'warning',
        category: 'FY_BOUNDARY',
        message: `Invoice date (${inv.invoiceDate}) falls outside FY 2025-26 (01-Apr-2025 to 31-Mar-2026). Ensure Tally period is open.`,
      });
    }
  }

  // Compute Party-wise Cumulative Turnover for Section 194Q (TDS) / 206C(1H) (TCS) ₹50 Lakh limit
  const partyMap = new Map<
    string,
    {
      partyName: string;
      partyGstin: string;
      pan: string;
      voucherCount: number;
      taxableTurnover: number;
      totalTax: number;
      grossTotal: number;
    }
  >();

  for (const inv of invoices) {
    const isSales =
      inv.voucherType === 'Sales' || inv.voucherType === 'Credit Note';
    const partyName = isSales ? inv.buyerName : inv.supplierName;
    const partyGstin = isSales ? inv.buyerGstin : inv.supplierGstin;
    const gstInfo = validateGstin(partyGstin);
    const key = partyGstin || partyName;

    const existing = partyMap.get(key) || {
      partyName,
      partyGstin,
      pan: gstInfo.pan || 'N/A',
      voucherCount: 0,
      taxableTurnover: 0,
      totalTax: 0,
      grossTotal: 0,
    };

    const sign =
      inv.voucherType === 'Credit Note' || inv.voucherType === 'Debit Note'
        ? -1
        : 1;

    existing.voucherCount += 1;
    existing.taxableTurnover = Number(
      (existing.taxableTurnover + sign * Number(inv.taxableValue || 0)).toFixed(
        2
      )
    );
    existing.totalTax = Number(
      (
        existing.totalTax +
        sign *
          (Number(inv.igstAmount || 0) +
            Number(inv.cgstAmount || 0) +
            Number(inv.sgstAmount || 0))
      ).toFixed(2)
    );
    existing.grossTotal = Number(
      (existing.grossTotal + sign * Number(inv.totalAmount || 0)).toFixed(2)
    );
    partyMap.set(key, existing);
  }

  const THRESHOLD_50_LAKH = 5000000;
  const partyTurnoverMap = Array.from(partyMap.values()).map((p) => ({
    ...p,
    exceeds50Lakh194Q: p.taxableTurnover > THRESHOLD_50_LAKH,
    percentOf50Lakh: Math.min(
      100,
      Number(((p.taxableTurnover / THRESHOLD_50_LAKH) * 100).toFixed(1))
    ),
  }));

  return {
    findings,
    duplicateIds,
    partyTurnoverMap,
  };
}

/**
 * Generates sample GSTR-2B portal records from the loaded invoices so the user can test
 * 2B reconciliation immediately, or compare against uploaded GST portal JSON/CSV.
 */
export function buildSampleGstr2bFromInvoices(
  invoices: TaxInvoice[]
): Gstr2bRecord[] {
  return invoices.map((inv) => ({
    supplierGstin: inv.supplierGstin,
    supplierName: inv.supplierName,
    invoiceNumber: inv.invoiceNumber,
    invoiceDate: inv.invoiceDate,
    taxableValue: inv.taxableValue,
    igstAmount: inv.igstAmount,
    cgstAmount: inv.cgstAmount,
    sgstAmount: inv.sgstAmount,
    totalAmount: inv.totalAmount,
    irn: inv.irn,
    itcAvailable: 'Yes',
  }));
}

export interface Gstr2bReconciliationRow {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  supplierName: string;
  supplierGstin: string;
  booksTaxable: number;
  booksTax: number;
  booksTotal: number;
  portalTaxable: number | null;
  portalTax: number | null;
  portalTotal: number | null;
  status: 'MATCHED' | 'VALUE_MISMATCH' | 'MISSING_IN_2B';
  taxDifference: number;
}

export function reconcileWithGstr2b(
  invoices: TaxInvoice[],
  portalRecords: Gstr2bRecord[]
): Gstr2bReconciliationRow[] {
  return invoices.map((inv) => {
    const booksTax = Number(
      (
        Number(inv.igstAmount || 0) +
        Number(inv.cgstAmount || 0) +
        Number(inv.sgstAmount || 0)
      ).toFixed(2)
    );

    const match = portalRecords.find(
      (r) =>
        r.invoiceNumber.trim().toUpperCase() ===
          inv.invoiceNumber.trim().toUpperCase() &&
        (!r.supplierGstin ||
          r.supplierGstin.trim().toUpperCase() ===
            inv.supplierGstin.trim().toUpperCase())
    );

    if (!match) {
      return {
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.invoiceDate,
        supplierName: inv.supplierName,
        supplierGstin: inv.supplierGstin,
        booksTaxable: inv.taxableValue,
        booksTax,
        booksTotal: inv.totalAmount,
        portalTaxable: null,
        portalTax: null,
        portalTotal: null,
        status: 'MISSING_IN_2B',
        taxDifference: booksTax,
      };
    }

    const portalTax = Number(
      (
        Number(match.igstAmount || 0) +
        Number(match.cgstAmount || 0) +
        Number(match.sgstAmount || 0)
      ).toFixed(2)
    );
    const diff = Number(Math.abs(booksTax - portalTax).toFixed(2));
    const taxableDiff = Number(
      Math.abs(inv.taxableValue - match.taxableValue).toFixed(2)
    );

    return {
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate,
      supplierName: inv.supplierName,
      supplierGstin: inv.supplierGstin,
      booksTaxable: inv.taxableValue,
      booksTax,
      booksTotal: inv.totalAmount,
      portalTaxable: match.taxableValue,
      portalTax,
      portalTotal: match.totalAmount,
      status: diff <= 1 && taxableDiff <= 1 ? 'MATCHED' : 'VALUE_MISMATCH',
      taxDifference: Number((booksTax - portalTax).toFixed(2)),
    };
  });
}

/**
 * Generates an Excel-compatible CA Working Paper & GSTR-1/2B Audit CSV file.
 */
export function exportCaAuditWorkingPaperCsv(invoices: TaxInvoice[]): void {
  const headers = [
    'Voucher Type',
    'Invoice No',
    'Invoice Date',
    'Supplier Name',
    'Supplier GSTIN',
    'Supplier State',
    'Buyer Name',
    'Buyer GSTIN',
    'Place of Supply',
    'Supply Type',
    'HSN/SAC Codes',
    'Total Quantity (PCS)',
    'Taxable Value (INR)',
    'IGST Amount (INR)',
    'CGST Amount (INR)',
    'SGST Amount (INR)',
    'Freight / Other (INR)',
    'Discount (INR)',
    'TCS / TDS (INR)',
    'Round Off (INR)',
    'Grand Total (INR)',
    'e-Way Bill No',
    'Vehicle No',
    'e-Invoice Ack No',
    'e-Invoice IRN',
  ];

  const escapeCsvCell = (val: string | number | undefined) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = invoices.map((inv) => {
    const hsns = Array.from(
      new Set(inv.lineItems.map((li) => li.hsnSac).filter(Boolean))
    ).join('; ');
    const totalQty = inv.lineItems.reduce(
      (s, li) => s + Number(li.quantity || 0),
      0
    );

    return [
      inv.voucherType,
      inv.invoiceNumber,
      inv.invoiceDate,
      inv.supplierName,
      inv.supplierGstin,
      inv.supplierState,
      inv.buyerName,
      inv.buyerGstin,
      inv.placeOfSupply,
      inv.supplyType,
      hsns,
      totalQty,
      inv.taxableValue.toFixed(2),
      inv.igstAmount.toFixed(2),
      inv.cgstAmount.toFixed(2),
      inv.sgstAmount.toFixed(2),
      Number(inv.freightAmount || 0).toFixed(2),
      Number(inv.discountAmount || 0).toFixed(2),
      Number(inv.tcsAmount || 0).toFixed(2),
      inv.roundOff.toFixed(2),
      inv.totalAmount.toFixed(2),
      inv.ewayBillNo,
      inv.vehicleNo,
      inv.ackNo,
      inv.irn,
    ].map(escapeCsvCell);
  });

  const csvContent =
    '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `CA_GST_Audit_Register_${invoices.length}_Bills.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
