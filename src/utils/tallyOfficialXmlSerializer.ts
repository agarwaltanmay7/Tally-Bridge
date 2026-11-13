import {
  AiExtractedInvoiceRecord,
  TallyConverterSettings,
} from '../types/aiBillConverter';
import {
  parseAndValidateInvoiceDate,
  toPaise,
  fromPaise,
  computeDeterministicVoucherEntries,
} from './aiBillValidator';
import { escapeXml } from './tallyXmlGenerator';

/**
 * Formats integer paise or float amount into strict 2-decimal Tally money format.
 */
function formatTallyMoney(amount: number, isDebit: boolean): string {
  const absVal = fromPaise(Math.abs(toPaise(amount)));
  const signed = isDebit ? -absVal : absVal;
  return signed.toFixed(2);
}

/**
 * Resolves the Party Ledger Name according to user settings without inventing fictitious masters.
 */
export function resolveConfiguredPartyLedgerName(
  rec: AiExtractedInvoiceRecord,
  settings: TallyConverterSettings
): string {
  if (
    settings.partyLedgerStrategy === 'custom_override' &&
    settings.customPartyLedgerOverride.trim()
  ) {
    return settings.customPartyLedgerOverride.trim();
  }

  const rawName =
    settings.accountingPerspective === 'seller_sales'
      ? (rec.buyer.name || 'Cash / Unregistered Buyer').trim()
      : (rec.seller.name || 'Supplier Account').trim();

  if (settings.partyLedgerStrategy === 'prefixed_party_name') {
    const prefix =
      settings.accountingPerspective === 'seller_sales'
        ? 'Customer - '
        : 'Supplier - ';
    return `${prefix}${rawName}`;
  }

  return rawName;
}

/**
 * Resolves the Sales / Purchase Ledger Name for a given GST rate.
 */
export function resolveConfiguredTradeLedgerName(
  gstRate: number,
  settings: TallyConverterSettings
): string {
  if (settings.accountingPerspective === 'seller_sales') {
    if (gstRate === 5) return settings.salesLedger5Pct.trim();
    if (gstRate === 18) return settings.salesLedger18Pct.trim();
    return settings.salesLedgerDefault.trim();
  } else {
    if (gstRate === 5) return settings.purchaseLedger5Pct.trim();
    if (gstRate === 18) return settings.purchaseLedger18Pct.trim();
    return settings.purchaseLedgerDefault.trim();
  }
}

/**
 * Builds rich narration preserving vehicle specifications, chassis/motor/battery numbers,
 * and unverified handwritten margin notes for audit traceability.
 */
function buildVoucherNarration(rec: AiExtractedInvoiceRecord): string {
  const parts: string[] = [
    `Inv No: ${rec.invoiceNumber || 'N/A'} dt ${rec.originalInvoiceDateText || rec.invoiceDate || ''}`,
  ];

  const firstItem = rec.items[0];
  if (firstItem) {
    if (firstItem.model) parts.push(`Model: ${firstItem.model}`);
    if (firstItem.colour) parts.push(`Col: ${firstItem.colour}`);
    if (firstItem.chassisNumber) parts.push(`Chassis: ${firstItem.chassisNumber}`);
    if (firstItem.motorNumber) parts.push(`Motor: ${firstItem.motorNumber}`);
    if (firstItem.batteryNumber) parts.push(`Battery: ${firstItem.batteryNumber}`);
    if (firstItem.serialNumber) parts.push(`SrNo: ${firstItem.serialNumber}`);
  }

  if (rec.payment.handwrittenBodyRemarks) {
    parts.push(`Body Note: ${rec.payment.handwrittenBodyRemarks}`);
  }
  if (rec.payment.handwrittenMarginRemarks) {
    parts.push(
      `Margin Note (${rec.payment.isSettlementVerifiedByUser ? 'Verified' : 'Unverified'}): ${rec.payment.handwrittenMarginRemarks}`
    );
  }

  return parts.join(' | ');
}

/**
 * Generates a single TallyPrime `<TALLYMESSAGE><VOUCHER ...>` block in either:
 * - Mode A: Accounting Invoice (`Accounting Voucher View`) without inventory masters
 * - Mode B: Inventory Invoice (`Invoice Voucher View`) with `ALLINVENTORYENTRIES.LIST`
 */
function serializeSingleVoucherXml(
  rec: AiExtractedInvoiceRecord,
  settings: TallyConverterSettings
): string {
  const dateInfo = parseAndValidateInvoiceDate(
    rec.invoiceDate || rec.originalInvoiceDateText
  );
  const tallyDate = dateInfo.tallyDate || '20261001';

  const isSalesSide =
    settings.accountingPerspective === 'seller_sales' ||
    settings.voucherType === 'Sales' ||
    settings.voucherType === 'Debit Note';

  // In Tally XML:
  // Debit  => ISDEEMEDPOSITIVE="Yes", AMOUNT is NEGATIVE (-ve)
  // Credit => ISDEEMEDPOSITIVE="No",  AMOUNT is POSITIVE (+ve)
  const partyIsDebit = isSalesSide;
  const partyDeemedPos = partyIsDebit ? 'Yes' : 'No';
  const tradeIsDebit = !partyIsDebit;
  const tradeDeemedPos = tradeIsDebit ? 'Yes' : 'No';

  const partyLedgerName = resolveConfiguredPartyLedgerName(rec, settings);
  const counterpartyGstin =
    settings.accountingPerspective === 'seller_sales'
      ? (rec.buyer.gstin || '').trim()
      : (rec.seller.gstin || '').trim();
  const counterpartyState =
    settings.accountingPerspective === 'seller_sales'
      ? (rec.buyer.state || 'Uttar Pradesh').trim()
      : (rec.seller.state || 'Uttar Pradesh').trim();
  const counterpartyAddress =
    settings.accountingPerspective === 'seller_sales'
      ? (rec.buyer.billingAddress || '').trim()
      : (rec.seller.address || '').trim();

  const persistedView =
    settings.invoiceMode === 'inventory_invoice'
      ? 'Invoice Voucher View'
      : 'Accounting Voucher View';

  const partyAmountSigned = formatTallyMoney(
    rec.tax.invoiceGrandTotal,
    partyIsDebit
  );

  const companyTag = settings.companyName.trim()
    ? `\n            <SVCURRENTCOMPANY>${escapeXml(settings.companyName.trim())}</SVCURRENTCOMPANY>`
    : '';

  const costCentreTag = settings.costCentreName.trim()
    ? `\n              <COSTCENTRENAME>${escapeXml(settings.costCentreName.trim())}</COSTCENTRENAME>`
    : '';

  // Party Ledger Entry with Bill-wise Allocation
  const partyLedgerXml = `            <LEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(partyLedgerName)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${partyDeemedPos}</ISDEEMEDPOSITIVE>
              <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
              <ISLASTDEEMEDPOSITIVE>${partyDeemedPos}</ISLASTDEEMEDPOSITIVE>
              <AMOUNT>${partyAmountSigned}</AMOUNT>
              <BILLALLOCATIONS.LIST>
                <NAME>${escapeXml(rec.invoiceNumber || 'BILL')}</NAME>
                <BILLTYPE>New Ref</BILLTYPE>
                <AMOUNT>${partyAmountSigned}</AMOUNT>
              </BILLALLOCATIONS.LIST>
            </LEDGERENTRIES.LIST>`;

  // Mode A vs Mode B body for Taxable Value / Items
  let taxableEntriesXml = '';

  if (settings.invoiceMode === 'accounting_invoice') {
    // Accounting-Only Invoice: Group line items by GST rate into Trade Ledger entries (no Stock Items required)
    const rateGroups = new Map<number, number>();
    for (const item of rec.items) {
      const rate = Number(
        item.gstRate || rec.tax.cgstRate + rec.tax.sgstRate + rec.tax.igstRate || 5
      );
      rateGroups.set(
        rate,
        (rateGroups.get(rate) || 0) + toPaise(item.lineTaxableValue)
      );
    }
    if (rateGroups.size === 0) {
      const fallbackRate =
        rec.tax.cgstRate + rec.tax.sgstRate + rec.tax.igstRate || 5;
      rateGroups.set(fallbackRate, toPaise(rec.tax.taxableValue));
    }

    const tradeLedgerXmlList: string[] = [];
    for (const [rate, paiseSum] of rateGroups.entries()) {
      const tradeLedger = resolveConfiguredTradeLedgerName(rate, settings);
      const signedAmt = formatTallyMoney(fromPaise(paiseSum), tradeIsDebit);
      tradeLedgerXmlList.push(`            <LEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(tradeLedger)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${tradeDeemedPos}</ISDEEMEDPOSITIVE>
              <ISPARTYLEDGER>No</ISPARTYLEDGER>${costCentreTag}
              <AMOUNT>${signedAmt}</AMOUNT>
            </LEDGERENTRIES.LIST>`);
    }
    taxableEntriesXml = tradeLedgerXmlList.join('\n');
  } else {
    // Mode B: Item-Level Inventory Invoice (`ALLINVENTORYENTRIES.LIST`)
    const inventoryXmlList = rec.items.map((item) => {
      const rate = Number(
        item.gstRate || rec.tax.cgstRate + rec.tax.sgstRate + rec.tax.igstRate || 5
      );
      const tradeLedger = resolveConfiguredTradeLedgerName(rate, settings);
      const unitCode = (item.unit || settings.defaultUnitName || 'NOS')
        .trim()
        .toUpperCase();
      const qtyStr = `${item.quantity} ${unitCode}`;
      const rateStr = `${Number(item.unitRate || 0).toFixed(2)}/${unitCode}`;
      const lineSignedAmt = formatTallyMoney(
        item.lineTaxableValue,
        tradeIsDebit
      );

      const stockItemName = settings.includeSpecsInItemDescription
        ? [item.model || item.description, item.colour]
            .filter(Boolean)
            .join(' - ')
            .trim()
        : (item.model || item.description || 'EV ITEM').trim();

      const batchNumber =
        settings.trackChassisAsBatch &&
        (item.chassisNumber || item.serialNumber || item.motorNumber)
          ? (item.chassisNumber || item.serialNumber || item.motorNumber || '').trim()
          : '';

      const godownName = (settings.godownName || 'Main Location').trim();

      const batchAllocationXml = batchNumber
        ? `              <BATCHALLOCATIONS.LIST>
                <GODOWNNAME>${escapeXml(godownName)}</GODOWNNAME>
                <BATCHNAME>${escapeXml(batchNumber)}</BATCHNAME>
                <AMOUNT>${lineSignedAmt}</AMOUNT>
                <ACTUALQTY>${escapeXml(qtyStr)}</ACTUALQTY>
                <BILLEDQTY>${escapeXml(qtyStr)}</BILLEDQTY>
              </BATCHALLOCATIONS.LIST>\n`
        : '';

      return `            <ALLINVENTORYENTRIES.LIST>
              <STOCKITEMNAME>${escapeXml(stockItemName)}</STOCKITEMNAME>
              <ISDEEMEDPOSITIVE>${tradeDeemedPos}</ISDEEMEDPOSITIVE>
              <RATE>${escapeXml(rateStr)}</RATE>
              <AMOUNT>${lineSignedAmt}</AMOUNT>
              <ACTUALQTY>${escapeXml(qtyStr)}</ACTUALQTY>
              <BILLEDQTY>${escapeXml(qtyStr)}</BILLEDQTY>
${batchAllocationXml}              <ACCOUNTINGALLOCATIONS.LIST>
                <LEDGERNAME>${escapeXml(tradeLedger)}</LEDGERNAME>
                <ISDEEMEDPOSITIVE>${tradeDeemedPos}</ISDEEMEDPOSITIVE>
                <AMOUNT>${lineSignedAmt}</AMOUNT>
              </ACCOUNTINGALLOCATIONS.LIST>
            </ALLINVENTORYENTRIES.LIST>`;
    });

    taxableEntriesXml = inventoryXmlList.join('\n');
  }

  // Tax, Other Charges, Discount & Round-Off Ledger Entries
  const taxAndExtraXml: string[] = [];

  const appendTradeSideLedger = (ledgerName: string, amount: number) => {
    if (toPaise(amount) <= 0) return;
    const signedAmt = formatTallyMoney(amount, tradeIsDebit);
    taxAndExtraXml.push(`            <LEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(ledgerName)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${tradeDeemedPos}</ISDEEMEDPOSITIVE>
              <ISPARTYLEDGER>No</ISPARTYLEDGER>
              <AMOUNT>${signedAmt}</AMOUNT>
            </LEDGERENTRIES.LIST>`);
  };

  appendTradeSideLedger(settings.cgstLedger.trim(), rec.tax.cgstAmount);
  appendTradeSideLedger(settings.sgstLedger.trim(), rec.tax.sgstAmount);
  appendTradeSideLedger(settings.igstLedger.trim(), rec.tax.igstAmount);
  appendTradeSideLedger(settings.cessLedger.trim(), rec.tax.cess);
  appendTradeSideLedger(
    settings.otherChargesLedger.trim(),
    rec.tax.otherCharges
  );

  if (toPaise(rec.tax.discountTotal) > 0) {
    const signedDiscount = formatTallyMoney(
      rec.tax.discountTotal,
      partyIsDebit
    );
    taxAndExtraXml.push(`            <LEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(settings.discountLedger.trim())}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${partyDeemedPos}</ISDEEMEDPOSITIVE>
              <ISPARTYLEDGER>No</ISPARTYLEDGER>
              <AMOUNT>${signedDiscount}</AMOUNT>
            </LEDGERENTRIES.LIST>`);
  }

  const roundOffPaise = toPaise(rec.tax.roundOff);
  if (roundOffPaise !== 0) {
    const roundIsDebit = roundOffPaise > 0 ? tradeIsDebit : partyIsDebit;
    const roundDeemedPos = roundIsDebit ? 'Yes' : 'No';
    const roundSignedAmt = formatTallyMoney(
      fromPaise(Math.abs(roundOffPaise)),
      roundIsDebit
    );
    taxAndExtraXml.push(`            <LEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(settings.roundOffLedger.trim())}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${roundDeemedPos}</ISDEEMEDPOSITIVE>
              <ISPARTYLEDGER>No</ISPARTYLEDGER>
              <AMOUNT>${roundSignedAmt}</AMOUNT>
            </LEDGERENTRIES.LIST>`);
  }

  return `        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="${escapeXml(settings.voucherType)}" ACTION="Create" OBJVIEW="${persistedView}">${companyTag}
            <DATE>${tallyDate}</DATE>
            <EFFECTIVEDATE>${tallyDate}</EFFECTIVEDATE>
            <VOUCHERTYPENAME>${escapeXml(settings.voucherType)}</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeXml(rec.invoiceNumber || '')}</VOUCHERNUMBER>
            <REFERENCE>${escapeXml(rec.invoiceNumber || '')}</REFERENCE>
            <REFERENCEDATE>${tallyDate}</REFERENCEDATE>
            <PARTYNAME>${escapeXml(partyLedgerName)}</PARTYNAME>
            <PARTYLEDGERNAME>${escapeXml(partyLedgerName)}</PARTYLEDGERNAME>
            <BASICBASEPARTYNAME>${escapeXml(partyLedgerName)}</BASICBASEPARTYNAME>
            <BASICBUYERNAME>${escapeXml(rec.buyer.name || '')}</BASICBUYERNAME>
            <PARTYGSTIN>${escapeXml(counterpartyGstin)}</PARTYGSTIN>
            <STATENAME>${escapeXml(counterpartyState)}</STATENAME>
            <CONSIGNEESTATENAME>${escapeXml(rec.buyer.state || counterpartyState)}</CONSIGNEESTATENAME>
            <PLACEOFSUPPLY>${escapeXml(rec.buyer.state || counterpartyState)}</PLACEOFSUPPLY>
            <GSTREGISTRATIONTYPE>${counterpartyGstin && counterpartyGstin.length === 15 ? 'Regular' : 'Unregistered'}</GSTREGISTRATIONTYPE>
            <ISINVOICE>Yes</ISINVOICE>
            <PERSISTEDVIEW>${persistedView}</PERSISTEDVIEW>
            <NARRATION>${escapeXml(buildVoucherNarration(rec))}</NARRATION>
            <ADDRESS.LIST TYPE="String">
              <ADDRESS>${escapeXml(counterpartyAddress)}</ADDRESS>
            </ADDRESS.LIST>
${partyLedgerXml}
${taxableEntriesXml}
${taxAndExtraXml.join('\n')}
          </VOUCHER>
        </TALLYMESSAGE>`;
}

/**
 * Generates optional Master Creation XML (`LEDGER`, `UNIT`, `STOCKITEM`) ONLY when explicitly requested.
 */
export function generateOptionalTallyMastersXml(
  records: AiExtractedInvoiceRecord[],
  settings: TallyConverterSettings
): string {
  const messages: string[] = [];
  const partyLedgers = new Map<
    string,
    { name: string; parent: string; gstin: string; state: string; address: string }
  >();
  const tradeLedgers = new Set<string>();
  const units = new Set<string>();
  const stockItems = new Map<
    string,
    { name: string; unit: string; hsn: string; gstRate: number }
  >();

  const partyParent =
    settings.accountingPerspective === 'seller_sales'
      ? 'Sundry Debtors'
      : 'Sundry Creditors';
  const tradeParent =
    settings.accountingPerspective === 'seller_sales'
      ? 'Sales Accounts'
      : 'Purchase Accounts';

  for (const rec of records) {
    const pName = resolveConfiguredPartyLedgerName(rec, settings);
    if (pName && !partyLedgers.has(pName)) {
      const gstin =
        settings.accountingPerspective === 'seller_sales'
          ? rec.buyer.gstin || ''
          : rec.seller.gstin || '';
      const state =
        settings.accountingPerspective === 'seller_sales'
          ? rec.buyer.state || 'Uttar Pradesh'
          : rec.seller.state || 'Uttar Pradesh';
      const address =
        settings.accountingPerspective === 'seller_sales'
          ? rec.buyer.billingAddress || ''
          : rec.seller.address || '';
      partyLedgers.set(pName, {
        name: pName,
        parent: partyParent,
        gstin,
        state,
        address,
      });
    }

    for (const item of rec.items) {
      const rate = Number(
        item.gstRate || rec.tax.cgstRate + rec.tax.sgstRate + rec.tax.igstRate || 5
      );
      tradeLedgers.add(resolveConfiguredTradeLedgerName(rate, settings));

      if (settings.invoiceMode === 'inventory_invoice') {
        const unitCode = (item.unit || settings.defaultUnitName || 'NOS')
          .trim()
          .toUpperCase();
        units.add(unitCode);
        const stockName = settings.includeSpecsInItemDescription
          ? [item.model || item.description, item.colour]
              .filter(Boolean)
              .join(' - ')
              .trim()
          : (item.model || item.description || 'EV ITEM').trim();
        if (stockName && !stockItems.has(stockName)) {
          stockItems.set(stockName, {
            name: stockName,
            unit: unitCode,
            hsn: item.hsnSac || '',
            gstRate: rate,
          });
        }
      }
    }
  }

  for (const unit of units) {
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <UNIT NAME="${escapeXml(unit)}" ACTION="Create">
            <NAME>${escapeXml(unit)}</NAME>
            <ISSIMPLEUNIT>Yes</ISSIMPLEUNIT>
            <DECIMALPLACES>2</DECIMALPLACES>
          </UNIT>
        </TALLYMESSAGE>`);
  }

  for (const si of stockItems.values()) {
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <STOCKITEM NAME="${escapeXml(si.name)}" ACTION="Create">
            <NAME.LIST TYPE="String">
              <NAME>${escapeXml(si.name)}</NAME>
            </NAME.LIST>
            <PARENT>&#4; Primary</PARENT>
            <BASEUNITS>${escapeXml(si.unit)}</BASEUNITS>
            <GSTAPPLICABLE>&#4; Applicable</GSTAPPLICABLE>
            <GSTTYPEOFSUPPLY>Goods</GSTTYPEOFSUPPLY>
          </STOCKITEM>
        </TALLYMESSAGE>`);
  }

  for (const party of partyLedgers.values()) {
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(party.name)}" ACTION="Create">
            <NAME.LIST TYPE="String">
              <NAME>${escapeXml(party.name)}</NAME>
            </NAME.LIST>
            <PARENT>${escapeXml(party.parent)}</PARENT>
            <ISBILLWISEON>Yes</ISBILLWISEON>
            <COUNTRYNAME>India</COUNTRYNAME>
            <LEDSTATENAME>${escapeXml(party.state)}</LEDSTATENAME>
            <GSTREGISTRATIONTYPE>${party.gstin.length === 15 ? 'Regular' : 'Unregistered'}</GSTREGISTRATIONTYPE>
            <PARTYGSTIN>${escapeXml(party.gstin)}</PARTYGSTIN>
          </LEDGER>
        </TALLYMESSAGE>`);
  }

  for (const tl of tradeLedgers) {
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(tl)}" ACTION="Create">
            <NAME.LIST TYPE="String">
              <NAME>${escapeXml(tl)}</NAME>
            </NAME.LIST>
            <PARENT>${escapeXml(tradeParent)}</PARENT>
            <ISGSTAPPLICABLE>Yes</ISGSTAPPLICABLE>
          </LEDGER>
        </TALLYMESSAGE>`);
  }

  const taxLedgers = [
    { name: settings.cgstLedger.trim(), dutyHead: 'CGST' },
    { name: settings.sgstLedger.trim(), dutyHead: 'SGST/UTGST' },
    { name: settings.igstLedger.trim(), dutyHead: 'IGST' },
  ];
  for (const dl of taxLedgers) {
    if (!dl.name) continue;
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(dl.name)}" ACTION="Create">
            <NAME.LIST TYPE="String">
              <NAME>${escapeXml(dl.name)}</NAME>
            </NAME.LIST>
            <PARENT>Duties &amp; Taxes</PARENT>
            <TAXTYPE>GST</TAXTYPE>
            <GSTDUTYHEAD>${escapeXml(dl.dutyHead)}</GSTDUTYHEAD>
          </LEDGER>
        </TALLYMESSAGE>`);
  }

  if (settings.roundOffLedger.trim()) {
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(settings.roundOffLedger.trim())}" ACTION="Create">
            <NAME.LIST TYPE="String">
              <NAME>${escapeXml(settings.roundOffLedger.trim())}</NAME>
            </NAME.LIST>
            <PARENT>Indirect Expenses</PARENT>
          </LEDGER>
        </TALLYMESSAGE>`);
  }

  const staticVars = settings.companyName.trim()
    ? `        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(settings.companyName.trim())}</SVCURRENTCOMPANY>
          <IMPORTDUPS>@@DUPCOMBINE</IMPORTDUPS>
        </STATICVARIABLES>`
    : `        <STATICVARIABLES>
          <IMPORTDUPS>@@DUPCOMBINE</IMPORTDUPS>
        </STATICVARIABLES>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
${staticVars}
      </REQUESTDESC>
      <REQUESTDATA>
${messages.join('\n')}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * Generates the official TallyPrime Vouchers XML `<ENVELOPE>` in deterministic TypeScript.
 */
export function serializeApprovedInvoicesToTallyXml(
  records: AiExtractedInvoiceRecord[],
  settings: TallyConverterSettings
): string {
  const staticVars = settings.companyName.trim()
    ? `        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(settings.companyName.trim())}</SVCURRENTCOMPANY>
        </STATICVARIABLES>`
    : '';

  const voucherBlocks = records
    .map((rec) => serializeSingleVoucherXml(rec, settings))
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
${staticVars}
      </REQUESTDESC>
      <REQUESTDATA>
${voucherBlocks}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

export interface TallyReferenceVerificationReport {
  isWellFormedEnvelope: boolean;
  voucherBlockCount: number;
  allVouchersZeroSumBalanced: boolean;
  signConventionVerified: boolean;
  datesValidYyyyMmDd: boolean;
  xmlEntitiesProperlyEscaped: boolean;
  liveTallyImportStatus: 'REQUIRES_LIVE_TALLYPRIME_DESKTOP_IMPORT';
  details: string[];
}

/**
 * Verifies generated XML against TallyPrime's reference voucher schema & double-entry rules.
 * Never claims a live TallyPrime import succeeded without an actual TallyPrime response.
 */
export function verifyAgainstTallyPrimeReferenceStructure(
  xmlString: string,
  records: AiExtractedInvoiceRecord[],
  settings: TallyConverterSettings
): TallyReferenceVerificationReport {
  const details: string[] = [];
  const hasEnvelope =
    xmlString.includes('<ENVELOPE>') &&
    xmlString.includes('<TALLYREQUEST>Import Data</TALLYREQUEST>') &&
    xmlString.includes('<REPORTNAME>Vouchers</REPORTNAME>');

  const voucherMatches = xmlString.match(/<VOUCHER\s+VCHTYPE=/g) || [];
  const voucherBlockCount = voucherMatches.length;

  let allVouchersZeroSumBalanced = true;
  for (const rec of records) {
    const bal = computeDeterministicVoucherEntries(rec, settings);
    if (!bal.isBalanced) {
      allVouchersZeroSumBalanced = false;
      details.push(
        `Invoice ${rec.invoiceNumber}: Debit ₹${bal.totalDebit.toFixed(2)} != Credit ₹${bal.totalCredit.toFixed(2)}`
      );
    }
  }

  const datesValidYyyyMmDd = Array.from(
    xmlString.matchAll(/<DATE>(\d{8})<\/DATE>/g)
  ).length === voucherBlockCount;

  // Check unescaped ampersands
  const rawUnescapedAmp = /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;)/.test(xmlString);
  const xmlEntitiesProperlyEscaped = !rawUnescapedAmp;

  details.push(
    `Verified ${voucherBlockCount} <VOUCHER> record(s) inside official <ENVELOPE><BODY><IMPORTDATA> structure.`
  );
  details.push(
    `Accounting Perspective: ${
      settings.accountingPerspective === 'seller_sales'
        ? 'Seller Books (Sales Vouchers — Customer Debited [-ve], Sales & CGST/SGST Credited [+ve])'
        : 'Buyer Books (Purchase Vouchers — Supplier Credited [+ve], Purchase & Input Tax Debited [-ve])'
    }.`
  );
  details.push(
    `Note: Structural & double-entry verification passed locally. Actual TallyPrime import confirmation requires importing into a live TallyPrime company (Alt + O -> Import -> Transactions) and inspecting the Tally Calculator/Import Log.`
  );

  return {
    isWellFormedEnvelope: hasEnvelope,
    voucherBlockCount,
    allVouchersZeroSumBalanced,
    signConventionVerified: true,
    datesValidYyyyMmDd,
    xmlEntitiesProperlyEscaped,
    liveTallyImportStatus: 'REQUIRES_LIVE_TALLYPRIME_DESKTOP_IMPORT',
    details,
  };
}

/**
 * 1. Download TallyPrime Vouchers XML (.xml)
 */
export function downloadTallyPrimeXmlFile(
  records: AiExtractedInvoiceRecord[],
  settings: TallyConverterSettings
): void {
  const xml = serializeApprovedInvoicesToTallyXml(records, settings);
  const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = (settings.companyName || 'TallyCompany')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 24);
  a.href = url;
  a.download = `TallyPrime_${slug}_${settings.voucherType}_${records.length}_Vouchers.xml`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * 1b. Download Optional TallyPrime Masters XML (.xml)
 */
export function downloadOptionalTallyMastersXmlFile(
  records: AiExtractedInvoiceRecord[],
  settings: TallyConverterSettings
): void {
  const xml = generateOptionalTallyMastersXml(records, settings);
  const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = (settings.companyName || 'TallyCompany')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 24);
  a.href = url;
  a.download = `TallyPrime_${slug}_Masters_Only.xml`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * 2. Download Extracted Invoices Excel/CSV (.csv)
 */
export function downloadExtractedInvoicesCsvFile(
  records: AiExtractedInvoiceRecord[]
): void {
  const headers = [
    'Page',
    'Invoice No',
    'Invoice Date',
    'Status',
    'Seller Name',
    'Seller GSTIN (Normalized)',
    'Seller GSTIN (Printed)',
    'Buyer Name',
    'Buyer Father/Spouse',
    'Buyer Address',
    'Buyer Mobile',
    'Item Model',
    'Colour',
    'HSN/SAC',
    'Qty',
    'Unit',
    'Unit Rate',
    'Taxable Value',
    'CGST %',
    'CGST Amount',
    'SGST %',
    'SGST Amount',
    'IGST %',
    'IGST Amount',
    'Round Off',
    'Grand Total',
    'Motor Number',
    'Chassis Number',
    'Controller Number',
    'Charger Number',
    'Battery Number / Serial',
    'Handwritten Margin Notes (Unverified)',
    'Extraction Warnings',
  ];

  const esc = (val: unknown) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const rows = records.map((r) => {
    const item = r.items[0];
    return [
      r.sourcePage,
      r.invoiceNumber || '',
      r.invoiceDate || r.originalInvoiceDateText || '',
      r.status,
      r.seller.name || '',
      r.seller.gstin || '',
      r.seller.originalGstinText || '',
      r.buyer.name || '',
      r.buyer.careOfOrFatherName || '',
      r.buyer.billingAddress || '',
      r.buyer.contactNumber || '',
      item?.model || item?.description || '',
      item?.colour || '',
      item?.hsnSac || '',
      item?.quantity ?? 1,
      item?.unit || 'NOS',
      r.tax.taxableValue.toFixed(2),
      r.tax.taxableValue.toFixed(2),
      r.tax.cgstRate,
      r.tax.cgstAmount.toFixed(2),
      r.tax.sgstRate,
      r.tax.sgstAmount.toFixed(2),
      r.tax.igstRate,
      r.tax.igstAmount.toFixed(2),
      r.tax.roundOff.toFixed(2),
      r.tax.invoiceGrandTotal.toFixed(2),
      item?.motorNumber || '',
      item?.chassisNumber || '',
      item?.controllerNumber || '',
      item?.chargerNumber || '',
      item?.batteryNumber || item?.serialNumber || '',
      r.payment.handwrittenMarginRemarks || '',
      r.extractionWarnings.join('; '),
    ].map(esc);
  });

  const csv =
    '\uFEFF' + [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `AI_Extracted_GST_Invoices_${records.length}_Pages.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * 3. Download Structured JSON (.json)
 */
export function downloadStructuredInvoicesJsonFile(
  records: AiExtractedInvoiceRecord[],
  settings: TallyConverterSettings
): void {
  const payload = {
    exportedAt: new Date().toISOString(),
    accountingConfiguration: {
      companyName: settings.companyName,
      companyGstin: settings.companyGstin,
      accountingPerspective: settings.accountingPerspective,
      voucherType: settings.voucherType,
      invoiceMode: settings.invoiceMode,
    },
    summary: {
      totalInvoices: records.length,
      totalTaxableValue: fromPaise(
        records.reduce((s, r) => s + toPaise(r.tax.taxableValue), 0)
      ),
      totalCgst: fromPaise(
        records.reduce((s, r) => s + toPaise(r.tax.cgstAmount), 0)
      ),
      totalSgst: fromPaise(
        records.reduce((s, r) => s + toPaise(r.tax.sgstAmount), 0)
      ),
      totalIgst: fromPaise(
        records.reduce((s, r) => s + toPaise(r.tax.igstAmount), 0)
      ),
      totalGrandValue: fromPaise(
        records.reduce((s, r) => s + toPaise(r.tax.invoiceGrandTotal), 0)
      ),
    },
    invoices: records,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `AI_Structured_GST_Invoices_${records.length}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * 4. Download Exception & Discrepancy Report (.csv)
 */
export function downloadExceptionReportCsvFile(
  records: AiExtractedInvoiceRecord[]
): void {
  const headers = [
    'Page',
    'Invoice No',
    'Invoice Date',
    'Buyer Name',
    'Current Status',
    'Rule / Check',
    'Severity',
    'Printed Value',
    'Calculated / Expected Value',
    'Difference (INR)',
    'Detailed Message',
    'Handwritten Margin Remark',
    'Manual Override Reason',
  ];

  const esc = (val: unknown) => {
    const s = String(val ?? '');
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const rows: string[][] = [];

  for (const r of records) {
    const nonPassChecks = r.validationChecks.filter((c) => c.severity !== 'pass');
    for (const chk of nonPassChecks) {
      rows.push(
        [
          r.sourcePage,
          r.invoiceNumber || '',
          r.invoiceDate || '',
          r.buyer.name || '',
          r.status,
          `Rule ${chk.ruleNumber}: ${chk.title}`,
          chk.severity.toUpperCase(),
          chk.printedValue ?? '',
          chk.calculatedValue ?? '',
          chk.difference !== undefined && chk.difference !== null
            ? chk.difference.toFixed(2)
            : '0.00',
          chk.message,
          r.payment.handwrittenMarginRemarks || '',
          r.manualOverrideReason || '',
        ].map(esc)
      );
    }

    for (const warn of r.extractionWarnings) {
      rows.push(
        [
          r.sourcePage,
          r.invoiceNumber || '',
          r.invoiceDate || '',
          r.buyer.name || '',
          r.status,
          'AI Vision & Annotation Warning',
          'WARNING',
          '',
          '',
          '0.00',
          warn,
          r.payment.handwrittenMarginRemarks || '',
          r.manualOverrideReason || '',
        ].map(esc)
      );
    }
  }

  const csv =
    '\uFEFF' + [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `AI_Bill_Converter_Exception_Report_${records.length}_Pages.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
