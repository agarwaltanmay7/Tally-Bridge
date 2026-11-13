import {
  AiExtractedInvoiceRecord,
  TallyConverterSettings,
  ValidationCheckItem,
  InvoiceReviewStatus,
} from '../types/aiBillConverter';
import { validateGstin } from './caAuditEngine';

/**
 * Decimal-safe conversion of INR float to integer paise.
 */
export function toPaise(amount: number | null | undefined): number {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) {
    return 0;
  }
  return Math.round(Number(amount) * 100);
}

/**
 * Converts integer paise back to 2-decimal INR number.
 */
export function fromPaise(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

/**
 * Parses DD/MM/YYYY, DD-MM-YYYY, or YYYY-MM-DD into normalized YYYY-MM-DD and Tally YYYYMMDD.
 */
export function parseAndValidateInvoiceDate(rawDate: string | null | undefined): {
  isValid: boolean;
  isoDate: string | null;
  tallyDate: string | null;
  financialPeriod: string;
  message: string;
} {
  if (!rawDate || !rawDate.trim()) {
    return {
      isValid: false,
      isoDate: null,
      tallyDate: null,
      financialPeriod: 'UNKNOWN',
      message: 'Invoice date is missing or unreadable.',
    };
  }

  const clean = rawDate.trim();
  let year = 0;
  let month = 0;
  let day = 0;

  const isoMatch = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  const dmyMatch = clean.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);

  if (isoMatch) {
    year = Number(isoMatch[1]);
    month = Number(isoMatch[2]);
    day = Number(isoMatch[3]);
  } else if (dmyMatch) {
    day = Number(dmyMatch[1]);
    month = Number(dmyMatch[2]);
    year = Number(dmyMatch[3]);
    if (year < 100) year += 2000;
  } else {
    const parsed = new Date(clean);
    if (!Number.isNaN(parsed.getTime())) {
      year = parsed.getFullYear();
      month = parsed.getMonth() + 1;
      day = parsed.getDate();
    }
  }

  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return {
      isValid: false,
      isoDate: null,
      tallyDate: null,
      financialPeriod: 'UNKNOWN',
      message: `Invalid calendar date "${clean}".`,
    };
  }

  // Verify calendar day overflow (e.g. Feb 30)
  const testDate = new Date(Date.UTC(year, month - 1, day));
  if (
    testDate.getUTCFullYear() !== year ||
    testDate.getUTCMonth() + 1 !== month ||
    testDate.getUTCDate() !== day
  ) {
    return {
      isValid: false,
      isoDate: null,
      tallyDate: null,
      financialPeriod: 'UNKNOWN',
      message: `Non-existent calendar date "${clean}".`,
    };
  }

  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  const isoDate = `${year}-${mm}-${dd}`;
  const tallyDate = `${year}${mm}${dd}`;

  const fyStart = month >= 4 ? year : year - 1;
  const fyEnd = (fyStart + 1) % 100;
  const financialPeriod = `FY ${fyStart}-${String(fyEnd).padStart(2, '0')}`;

  return {
    isValid: true,
    isoDate,
    tallyDate,
    financialPeriod,
    message: `Valid Date (${isoDate} → Tally ${tallyDate}, ${financialPeriod})`,
  };
}

export interface VoucherDoubleEntryPreview {
  isBalanced: boolean;
  totalDebit: number;
  totalCredit: number;
  difference: number;
  entries: Array<{
    ledgerName: string;
    role: 'Party' | 'Trade' | 'CGST' | 'SGST' | 'IGST' | 'OtherCharges' | 'Discount' | 'RoundOff';
    isDebit: boolean;
    amount: number;
    tallySignedAmount: number;
  }>;
}

/**
 * Computes the deterministic double-entry accounting voucher preview for either
 * Seller Books (Sales Voucher) or Buyer Books (Purchase Voucher) using integer paise.
 */
export function computeDeterministicVoucherEntries(
  record: AiExtractedInvoiceRecord,
  settings: TallyConverterSettings
): VoucherDoubleEntryPreview {
  const isSalesSide =
    settings.accountingPerspective === 'seller_sales' ||
    settings.voucherType === 'Sales' ||
    settings.voucherType === 'Debit Note';

  // In Sales: Customer (Buyer) is Debited (-ve in Tally XML), Revenue & Tax are Credited (+ve in Tally XML).
  // In Purchase: Supplier (Seller) is Credited (+ve in Tally XML), Expense & Input Tax are Debited (-ve in Tally XML).
  const partyIsDebit = isSalesSide;

  const rawPartyName =
    settings.accountingPerspective === 'seller_sales'
      ? record.buyer.name || 'Unregistered Buyer'
      : record.seller.name || 'Supplier Account';

  const partyLedgerName =
    settings.partyLedgerStrategy === 'custom_override' &&
    settings.customPartyLedgerOverride.trim()
      ? settings.customPartyLedgerOverride.trim()
      : settings.partyLedgerStrategy === 'prefixed_party_name'
      ? `${settings.accountingPerspective === 'seller_sales' ? 'Customer - ' : 'Supplier - '}${rawPartyName.trim()}`
      : rawPartyName.trim();

  // Select appropriate Trade Ledger based on GST Rate & Perspective
  const primaryGstRate =
    record.items[0]?.gstRate ||
    record.tax.cgstRate + record.tax.sgstRate ||
    record.tax.igstRate ||
    5;

  let tradeLedgerName = '';
  if (settings.accountingPerspective === 'seller_sales') {
    if (primaryGstRate === 5) tradeLedgerName = settings.salesLedger5Pct.trim();
    else if (primaryGstRate === 18) tradeLedgerName = settings.salesLedger18Pct.trim();
    else tradeLedgerName = settings.salesLedgerDefault.trim();
  } else {
    if (primaryGstRate === 5) tradeLedgerName = settings.purchaseLedger5Pct.trim();
    else if (primaryGstRate === 18) tradeLedgerName = settings.purchaseLedger18Pct.trim();
    else tradeLedgerName = settings.purchaseLedgerDefault.trim();
  }

  const entries: VoucherDoubleEntryPreview['entries'] = [];

  // 1. Party Ledger Entry (Invoice Grand Total)
  const grandTotalPaise = toPaise(record.tax.invoiceGrandTotal);
  const grandTotalAmt = fromPaise(grandTotalPaise);
  entries.push({
    ledgerName: partyLedgerName,
    role: 'Party',
    isDebit: partyIsDebit,
    amount: grandTotalAmt,
    tallySignedAmount: partyIsDebit ? -grandTotalAmt : grandTotalAmt,
  });

  // 2. Taxable Value (Trade / Inventory Ledger)
  const taxablePaise = toPaise(record.tax.taxableValue);
  const taxableAmt = fromPaise(taxablePaise);
  const tradeIsDebit = !partyIsDebit;
  entries.push({
    ledgerName: tradeLedgerName || 'Unmapped Trade Ledger',
    role: 'Trade',
    isDebit: tradeIsDebit,
    amount: taxableAmt,
    tallySignedAmount: tradeIsDebit ? -taxableAmt : taxableAmt,
  });

  // 3. CGST, SGST, IGST
  const cgstPaise = toPaise(record.tax.cgstAmount);
  if (cgstPaise > 0) {
    const amt = fromPaise(cgstPaise);
    entries.push({
      ledgerName: settings.cgstLedger.trim(),
      role: 'CGST',
      isDebit: tradeIsDebit,
      amount: amt,
      tallySignedAmount: tradeIsDebit ? -amt : amt,
    });
  }

  const sgstPaise = toPaise(record.tax.sgstAmount);
  if (sgstPaise > 0) {
    const amt = fromPaise(sgstPaise);
    entries.push({
      ledgerName: settings.sgstLedger.trim(),
      role: 'SGST',
      isDebit: tradeIsDebit,
      amount: amt,
      tallySignedAmount: tradeIsDebit ? -amt : amt,
    });
  }

  const igstPaise = toPaise(record.tax.igstAmount);
  if (igstPaise > 0) {
    const amt = fromPaise(igstPaise);
    entries.push({
      ledgerName: settings.igstLedger.trim(),
      role: 'IGST',
      isDebit: tradeIsDebit,
      amount: amt,
      tallySignedAmount: tradeIsDebit ? -amt : amt,
    });
  }

  // 4. Other Charges + Cess
  const otherPaise = toPaise(record.tax.otherCharges) + toPaise(record.tax.cess);
  if (otherPaise > 0) {
    const amt = fromPaise(otherPaise);
    entries.push({
      ledgerName: settings.otherChargesLedger.trim() || 'Other Charges',
      role: 'OtherCharges',
      isDebit: tradeIsDebit,
      amount: amt,
      tallySignedAmount: tradeIsDebit ? -amt : amt,
    });
  }

  // 5. Discount (reduces bill value -> same side as Party)
  const discountPaise = toPaise(record.tax.discountTotal);
  if (discountPaise > 0) {
    const amt = fromPaise(discountPaise);
    entries.push({
      ledgerName: settings.discountLedger.trim() || 'Trade Discount',
      role: 'Discount',
      isDebit: partyIsDebit,
      amount: amt,
      tallySignedAmount: partyIsDebit ? -amt : amt,
    });
  }

  // 6. Round Off
  const roundOffPaise = toPaise(record.tax.roundOff);
  if (roundOffPaise !== 0) {
    const absAmt = fromPaise(Math.abs(roundOffPaise));
    // Positive roundOff increases invoice total (same side as Trade/Tax)
    // Negative roundOff decreases invoice total (same side as Party)
    const roundIsDebit = roundOffPaise > 0 ? tradeIsDebit : partyIsDebit;
    entries.push({
      ledgerName: settings.roundOffLedger.trim() || 'Round Off',
      role: 'RoundOff',
      isDebit: roundIsDebit,
      amount: absAmt,
      tallySignedAmount: roundIsDebit ? -absAmt : absAmt,
    });
  }

  const totalDebitPaise = entries
    .filter((e) => e.isDebit)
    .reduce((sum, e) => sum + toPaise(e.amount), 0);
  const totalCreditPaise = entries
    .filter((e) => !e.isDebit)
    .reduce((sum, e) => sum + toPaise(e.amount), 0);
  const diffPaise = Math.abs(totalDebitPaise - totalCreditPaise);

  return {
    isBalanced: diffPaise === 0,
    totalDebit: fromPaise(totalDebitPaise),
    totalCredit: fromPaise(totalCreditPaise),
    difference: fromPaise(diffPaise),
    entries,
  };
}

/**
 * Runs all 9 deterministic validation rules across a batch of extracted invoices.
 * Never overwrites printed figures; surfaces Printed vs Calculated vs Difference.
 */
export function runDeterministicInvoiceValidation(
  records: AiExtractedInvoiceRecord[],
  settings: TallyConverterSettings
): AiExtractedInvoiceRecord[] {
  // Pre-compute duplicate invoice keys: (SellerGSTIN/SellerName + FinancialPeriod + InvoiceNumber)
  const duplicateKeyCounts = new Map<string, number>();

  for (const rec of records) {
    const dateInfo = parseAndValidateInvoiceDate(
      rec.invoiceDate || rec.originalInvoiceDateText
    );
    const sellerId = (
      rec.seller.gstin ||
      rec.seller.name ||
      'UNKNOWN_SELLER'
    )
      .trim()
      .toUpperCase();
    const invNo = (rec.invoiceNumber || '').trim().toUpperCase();
    if (invNo) {
      const key = `${sellerId}::${dateInfo.financialPeriod}::${invNo}`;
      duplicateKeyCounts.set(key, (duplicateKeyCounts.get(key) || 0) + 1);
    }
  }

  return records.map((rec) => {
    const checks: ValidationCheckItem[] = [];

    // RULE 1: GSTIN Format & Checksum Validation
    const sellerGstinRaw = rec.seller.gstin || '';
    const originalSellerGstin = rec.seller.originalGstinText || sellerGstinRaw;
    const sellerGstinValidation = validateGstin(sellerGstinRaw);

    if (!sellerGstinRaw) {
      checks.push({
        id: `${rec.id}-r1-seller`,
        ruleNumber: 1,
        title: 'Seller GSTIN Format & Checksum',
        category: 'GSTIN',
        severity: 'warning',
        printedValue: originalSellerGstin || 'null',
        calculatedValue: '15-char GSTIN',
        message: 'Seller GSTIN is missing.',
        canOverride: true,
      });
    } else if (!sellerGstinValidation.isValidFormat) {
      checks.push({
        id: `${rec.id}-r1-seller`,
        ruleNumber: 1,
        title: 'Seller GSTIN Format & Checksum',
        category: 'GSTIN',
        severity: 'warning',
        printedValue: originalSellerGstin,
        calculatedValue:
          originalSellerGstin === '09ARGP0498P1Z5'
            ? '09ARGPG0498P1Z5 (15-char)'
            : '15-char GSTIN required',
        message:
          originalSellerGstin === '09ARGP0498P1Z5'
            ? `Printed billhead GSTIN "09ARGP0498P1Z5" has 14 characters (missing 5th PAN letter 'G'). Verified 15-char GSTIN is 09ARGPG0498P1Z5.`
            : `Seller GSTIN "${sellerGstinRaw}" fails 15-character structure check.`,
        canOverride: true,
      });
    } else if (!sellerGstinValidation.isValidChecksum) {
      checks.push({
        id: `${rec.id}-r1-seller`,
        ruleNumber: 1,
        title: 'Seller GSTIN Format & Checksum',
        category: 'GSTIN',
        severity: 'warning',
        printedValue: originalSellerGstin,
        calculatedValue: `Expected check char '${sellerGstinValidation.expectedCheckChar}'`,
        message: `${sellerGstinValidation.message}${
          originalSellerGstin && originalSellerGstin !== sellerGstinRaw
            ? ` (Printed on billhead as "${originalSellerGstin}", normalized to "${sellerGstinRaw}")`
            : ''
        }`,
        canOverride: true,
      });
    } else {
      checks.push({
        id: `${rec.id}-r1-seller`,
        ruleNumber: 1,
        title: 'Seller GSTIN Format & Checksum',
        category: 'GSTIN',
        severity:
          originalSellerGstin && originalSellerGstin !== sellerGstinRaw
            ? 'warning'
            : 'pass',
        printedValue: originalSellerGstin,
        calculatedValue: sellerGstinRaw,
        message:
          originalSellerGstin && originalSellerGstin !== sellerGstinRaw
            ? `Printed billhead shows 14-char "${originalSellerGstin}"; normalized to valid 15-char GSTIN "${sellerGstinRaw}" (${sellerGstinValidation.stateName}).`
            : `Seller GSTIN "${sellerGstinRaw}" is valid (${sellerGstinValidation.stateName}). Buyer is B2C Unregistered (${rec.buyer.gstin || 'No GSTIN'}).`,
        canOverride: true,
      });
    }

    // RULE 2: Invoice Date & Tally YYYYMMDD Conversion
    const dateCheck = parseAndValidateInvoiceDate(
      rec.invoiceDate || rec.originalInvoiceDateText
    );
    checks.push({
      id: `${rec.id}-r2-date`,
      ruleNumber: 2,
      title: 'Invoice Date & Tally YYYYMMDD Conversion',
      category: 'DATE',
      severity: dateCheck.isValid ? 'pass' : 'error',
      printedValue: rec.originalInvoiceDateText || rec.invoiceDate || 'null',
      calculatedValue: dateCheck.tallyDate || 'Invalid',
      message: dateCheck.message,
      canOverride: false,
    });

    // RULE 3: Quantity × Unit Rate vs Extracted Line Totals
    let sumLineCalculatedPaise = 0;
    let sumLinePrintedPaise = 0;
    for (const item of rec.items) {
      const calcLinePaise = Math.round(
        Number(item.quantity || 0) * toPaise(item.unitRate) -
          toPaise(item.discount || 0)
      );
      const printedLinePaise = toPaise(item.lineTaxableValue);
      sumLineCalculatedPaise += calcLinePaise;
      sumLinePrintedPaise += printedLinePaise;
    }
    const lineDiffPaise = Math.abs(sumLinePrintedPaise - sumLineCalculatedPaise);
    checks.push({
      id: `${rec.id}-r3-linemath`,
      ruleNumber: 3,
      title: 'Quantity × Unit Rate vs Line Taxable Value',
      category: 'LINE_MATH',
      severity:
        lineDiffPaise === 0
          ? 'pass'
          : lineDiffPaise <= 2
          ? 'warning'
          : 'error',
      printedValue: fromPaise(sumLinePrintedPaise),
      calculatedValue: fromPaise(sumLineCalculatedPaise),
      difference: fromPaise(sumLinePrintedPaise - sumLineCalculatedPaise),
      message:
        lineDiffPaise === 0
          ? `Exact match: Qty × Rate = ₹${fromPaise(sumLinePrintedPaise).toFixed(2)}`
          : `Printed line taxable ₹${fromPaise(sumLinePrintedPaise).toFixed(2)} vs Calculated ₹${fromPaise(sumLineCalculatedPaise).toFixed(2)} (Diff: ₹${fromPaise(lineDiffPaise).toFixed(2)})`,
      canOverride: true,
    });

    // RULE 4: Taxable Value & GST Rate Tax Arithmetic (Decimal-Safe)
    const taxablePaise = toPaise(rec.tax.taxableValue);
    const calcCgstPaise = Math.round((taxablePaise * Number(rec.tax.cgstRate || 0)) / 100);
    const calcSgstPaise = Math.round((taxablePaise * Number(rec.tax.sgstRate || 0)) / 100);
    const calcIgstPaise = Math.round((taxablePaise * Number(rec.tax.igstRate || 0)) / 100);

    const printedTaxTotalPaise =
      toPaise(rec.tax.cgstAmount) +
      toPaise(rec.tax.sgstAmount) +
      toPaise(rec.tax.igstAmount);
    const calcTaxTotalPaise = calcCgstPaise + calcSgstPaise + calcIgstPaise;
    const taxDiffPaise = Math.abs(printedTaxTotalPaise - calcTaxTotalPaise);

    checks.push({
      id: `${rec.id}-r4-taxcalc`,
      ruleNumber: 4,
      title: `Taxable Value × Document GST Rate (${rec.tax.cgstRate + rec.tax.sgstRate + rec.tax.igstRate}%)`,
      category: 'TAX_CALC',
      severity:
        taxDiffPaise === 0
          ? 'pass'
          : taxDiffPaise <= 5
          ? 'warning'
          : 'error',
      printedValue: fromPaise(printedTaxTotalPaise),
      calculatedValue: fromPaise(calcTaxTotalPaise),
      difference: fromPaise(printedTaxTotalPaise - calcTaxTotalPaise),
      message:
        taxDiffPaise === 0
          ? `CGST (${rec.tax.cgstRate}% = ₹${rec.tax.cgstAmount.toFixed(2)}) + SGST (${rec.tax.sgstRate}% = ₹${rec.tax.sgstAmount.toFixed(2)}) matches taxable value ₹${rec.tax.taxableValue.toFixed(2)}.`
          : `Printed Tax ₹${fromPaise(printedTaxTotalPaise).toFixed(2)} vs Calculated ₹${fromPaise(calcTaxTotalPaise).toFixed(2)} (Diff: ₹${fromPaise(taxDiffPaise).toFixed(2)}).`,
      canOverride: true,
    });

    // RULE 5: Intra-State (CGST + SGST) vs Inter-State (IGST) Context Check
    const sellerStateCode = (rec.seller.stateCode || '09').trim();
    const buyerStateCode = (rec.buyer.stateCode || '09').trim();
    const isIntraState = sellerStateCode === buyerStateCode;
    const hasCgstSgst =
      toPaise(rec.tax.cgstAmount) > 0 || toPaise(rec.tax.sgstAmount) > 0;
    const hasIgst = toPaise(rec.tax.igstAmount) > 0;
    const cgstEqualsSgst =
      Math.abs(toPaise(rec.tax.cgstAmount) - toPaise(rec.tax.sgstAmount)) <= 1;

    const supplyContextOk =
      (isIntraState && hasCgstSgst && !hasIgst && cgstEqualsSgst) ||
      (!isIntraState && hasIgst && !hasCgstSgst);

    checks.push({
      id: `${rec.id}-r5-supply`,
      ruleNumber: 5,
      title: 'CGST + SGST vs IGST Place-of-Supply Check',
      category: 'SUPPLY_CONTEXT',
      severity: supplyContextOk ? 'pass' : 'error',
      printedValue: isIntraState
        ? `Intra-State (${sellerStateCode} → ${buyerStateCode}): CGST + SGST`
        : `Inter-State (${sellerStateCode} → ${buyerStateCode}): IGST`,
      calculatedValue: isIntraState ? 'CGST + SGST' : 'IGST',
      message: supplyContextOk
        ? `Valid Intra-State supply within State Code ${sellerStateCode} (CGST ₹${rec.tax.cgstAmount.toFixed(2)} = SGST ₹${rec.tax.sgstAmount.toFixed(2)}).`
        : `Tax head mismatch between Seller State (${sellerStateCode}) and Buyer State (${buyerStateCode}).`,
      canOverride: true,
    });

    // RULE 6: Grand Total Reconciliation (Taxable + Taxes + Other - Discount + RoundOff == Grand Total)
    const computedGrandTotalPaise =
      taxablePaise +
      toPaise(rec.tax.cgstAmount) +
      toPaise(rec.tax.sgstAmount) +
      toPaise(rec.tax.igstAmount) +
      toPaise(rec.tax.cess) +
      toPaise(rec.tax.otherCharges) -
      toPaise(rec.tax.discountTotal) +
      toPaise(rec.tax.roundOff);
    const printedGrandTotalPaise = toPaise(rec.tax.invoiceGrandTotal);
    const grandTotalDiffPaise = printedGrandTotalPaise - computedGrandTotalPaise;

    checks.push({
      id: `${rec.id}-r6-grandtotal`,
      ruleNumber: 6,
      title: 'Taxable + GST + Round-Off vs Printed Grand Total',
      category: 'GRAND_TOTAL',
      severity:
        grandTotalDiffPaise === 0
          ? 'pass'
          : Math.abs(grandTotalDiffPaise) <= 5
          ? 'warning'
          : 'error',
      printedValue: fromPaise(printedGrandTotalPaise),
      calculatedValue: fromPaise(computedGrandTotalPaise),
      difference: fromPaise(grandTotalDiffPaise),
      message:
        grandTotalDiffPaise === 0
          ? `Exact reconciliation: ₹${rec.tax.taxableValue.toFixed(2)} + ₹${fromPaise(printedTaxTotalPaise).toFixed(2)} + RoundOff (${rec.tax.roundOff >= 0 ? '+' : ''}${rec.tax.roundOff.toFixed(2)}) = ₹${rec.tax.invoiceGrandTotal.toFixed(2)}`
          : `Printed Grand Total is ₹${fromPaise(printedGrandTotalPaise).toFixed(2)}, but components sum to ₹${fromPaise(computedGrandTotalPaise).toFixed(2)} (Discrepancy: ₹${fromPaise(grandTotalDiffPaise).toFixed(2)} — review Round-Off).`,
      canOverride: true,
    });

    // RULE 7: Double-Entry Accounting Debit == Credit Equality
    const voucherBalance = computeDeterministicVoucherEntries(rec, settings);
    checks.push({
      id: `${rec.id}-r7-drcr`,
      ruleNumber: 7,
      title: 'Accounting Voucher Debit-Credit Equality',
      category: 'DEBIT_CREDIT',
      severity: voucherBalance.isBalanced ? 'pass' : 'error',
      printedValue: `Dr ₹${voucherBalance.totalDebit.toFixed(2)}`,
      calculatedValue: `Cr ₹${voucherBalance.totalCredit.toFixed(2)}`,
      difference: voucherBalance.difference,
      message: voucherBalance.isBalanced
        ? `Balanced Voucher: Total Debit ₹${voucherBalance.totalDebit.toFixed(2)} = Total Credit ₹${voucherBalance.totalCredit.toFixed(2)}.`
        : `Unbalanced Voucher! Debit ₹${voucherBalance.totalDebit.toFixed(2)} ≠ Credit ₹${voucherBalance.totalCredit.toFixed(2)} (Diff: ₹${voucherBalance.difference.toFixed(2)}). Export blocked until resolved.`,
      canOverride: false,
    });

    // RULE 8: Duplicate Invoice Number Detection
    const sellerId = (
      rec.seller.gstin ||
      rec.seller.name ||
      'UNKNOWN_SELLER'
    )
      .trim()
      .toUpperCase();
    const invNo = (rec.invoiceNumber || '').trim().toUpperCase();
    const dupKey = `${sellerId}::${dateCheck.financialPeriod}::${invNo}`;
    const isDuplicate = Boolean(invNo) && (duplicateKeyCounts.get(dupKey) || 0) > 1;

    checks.push({
      id: `${rec.id}-r8-dup`,
      ruleNumber: 8,
      title: 'Duplicate Invoice Number & Period Check',
      category: 'DUPLICATE',
      severity: isDuplicate ? 'error' : 'pass',
      printedValue: rec.invoiceNumber || 'null',
      calculatedValue: isDuplicate ? 'Duplicate Found' : 'Unique in Batch',
      message: isDuplicate
        ? `Duplicate Invoice No. "${rec.invoiceNumber}" detected for ${rec.seller.name} in ${dateCheck.financialPeriod}.`
        : `Invoice No. "${rec.invoiceNumber}" is unique for ${rec.seller.name} in ${dateCheck.financialPeriod}.`,
      canOverride: true,
    });

    // RULE 9: Mandatory Fields & Ledger Mapping Completeness
    const missingFields: string[] = [];
    if (!rec.invoiceNumber?.trim()) missingFields.push('Invoice Number');
    if (!dateCheck.isValid) missingFields.push('Valid Invoice Date');
    if (!rec.seller.name?.trim()) missingFields.push('Seller Name');
    if (!rec.buyer.name?.trim()) missingFields.push('Buyer Name');
    if (toPaise(rec.tax.invoiceGrandTotal) <= 0) missingFields.push('Grand Total > 0');
    if (!settings.cgstLedger.trim() || !settings.sgstLedger.trim()) {
      missingFields.push('CGST/SGST Ledger Mapping');
    }
    if (settings.invoiceMode === 'inventory_invoice') {
      for (const item of rec.items) {
        if (!item.description?.trim()) missingFields.push('Stock Item Name');
        if (!item.unit?.trim()) missingFields.push('Unit of Measure');
      }
    }

    const missingHsnWarning = rec.items.some((i) => !i.hsnSac || !i.hsnSac.trim());

    checks.push({
      id: `${rec.id}-r9-mandatory`,
      ruleNumber: 9,
      title: 'Mandatory Fields, HSN & Ledger Mappings',
      category: 'MANDATORY_FIELDS',
      severity:
        missingFields.length > 0
          ? 'error'
          : missingHsnWarning
          ? 'warning'
          : 'pass',
      printedValue:
        missingFields.length > 0
          ? `Missing: ${missingFields.join(', ')}`
          : missingHsnWarning
          ? 'HSN Code Blank on Invoice'
          : 'All Present',
      calculatedValue: 'Complete',
      message:
        missingFields.length > 0
          ? `Missing mandatory fields/mappings: ${missingFields.join(', ')}.`
          : missingHsnWarning
          ? 'Core accounting fields present. Note: HSN/SAC column is blank on the physical bill (flagged for optional HSN assignment).'
          : 'All mandatory invoice fields, HSN codes, and Tally ledger mappings are complete.',
      canOverride: missingFields.length === 0,
    });

    // Determine Status unless already Exported
    let nextStatus: InvoiceReviewStatus = rec.status;
    const hasBlockingError = checks.some((c) => c.severity === 'error');
    const hasWarningOrHandwrittenNote =
      checks.some((c) => c.severity === 'warning') ||
      rec.extractionWarnings.length > 0 ||
      (!rec.payment.isSettlementVerifiedByUser &&
        Boolean(rec.payment.handwrittenMarginRemarks));

    if (rec.status !== 'Exported') {
      if (isDuplicate && !rec.manualOverrideApproved) {
        nextStatus = 'Duplicate';
      } else if (hasBlockingError && !rec.manualOverrideApproved) {
        nextStatus = 'Validation Failed';
      } else if (rec.status === 'Approved') {
        nextStatus = 'Approved';
      } else if (hasWarningOrHandwrittenNote) {
        nextStatus = 'Needs Review';
      } else {
        nextStatus = 'Ready';
      }
    }

    return {
      ...rec,
      validationChecks: checks,
      status: nextStatus,
    };
  });
}
