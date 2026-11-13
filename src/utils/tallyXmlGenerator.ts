import {
  TaxInvoice,
  TallyLedgerConfig,
  VoucherBalanceResult,
  AccountingEntryPreview,
  InvoiceLineItem,
} from '../types/tally';

export function escapeXml(unsafe: string | number | undefined | null): string {
  if (unsafe === undefined || unsafe === null) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Converts YYYY-MM-DD or DD-MMM-YY into Tally Prime's YYYYMMDD date string.
 */
export function toTallyDate(dateStr: string): string {
  if (!dateStr) return '20250401';
  const clean = dateStr.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return clean.replace(/-/g, '');
  }
  const parsed = new Date(clean);
  if (!isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}${m}${d}`;
  }
  return '20250401';
}

/**
 * Resolves the Stock Item Name in Tally Prime.
 * If config.splitStockItemsByRate is enabled, appends the unit price tier (e.g. "ELECTRIC SCOOTY - 31000")
 * so different scooter models billed under the same generic name don't merge in Tally inventory valuation.
 */
export function resolveStockItemName(
  item: InvoiceLineItem,
  config: TallyLedgerConfig
): string {
  const baseName = item.description.trim() || 'GOODS ITEM';
  if (!config.splitStockItemsByRate) {
    return baseName;
  }
  const tierPrice = Math.round(item.rateInclTax || item.rateExclTax || 0);
  if (tierPrice <= 0) return baseName;
  return `${baseName} (${tierPrice})`;
}

export function getPartyDetailsForVoucher(invoice: TaxInvoice) {
  const isOutwardOrSalesReturn =
    invoice.voucherType === 'Sales' || invoice.voucherType === 'Credit Note';
  if (isOutwardOrSalesReturn) {
    return {
      partyName: invoice.buyerName.trim(),
      partyGstin: invoice.buyerGstin.trim(),
      partyState: invoice.buyerState.trim() || invoice.placeOfSupply.trim(),
      partyAddress: invoice.buyerAddress.trim(),
      parentGroup: 'Sundry Debtors',
    };
  }
  return {
    partyName: invoice.supplierName.trim(),
    partyGstin: invoice.supplierGstin.trim(),
    partyState: invoice.supplierState.trim(),
    partyAddress: invoice.supplierAddress.trim(),
    parentGroup: 'Sundry Creditors',
  };
}

export function getTradeLedgerName(
  invoice: TaxInvoice,
  config: TallyLedgerConfig,
  itemGstRate?: number
): string {
  if (invoice.voucherType === 'Credit Note') {
    return (config.creditNoteLedger || 'Sales Return').trim();
  }
  if (invoice.voucherType === 'Debit Note') {
    return (config.debitNoteLedger || 'Purchase Return').trim();
  }

  const isInterState = invoice.supplyType === 'Inter-State';
  let baseLedger = '';
  if (invoice.voucherType === 'Sales') {
    baseLedger = isInterState
      ? config.salesInterStateLedger.trim()
      : config.salesIntraStateLedger.trim();
  } else {
    baseLedger = isInterState
      ? config.purchaseInterStateLedger.trim()
      : config.purchaseIntraStateLedger.trim();
  }

  if (
    config.autoSplitLedgersByGstRate &&
    itemGstRate !== undefined &&
    itemGstRate > 0
  ) {
    // Replace "@ X%" in ledger name if present, or append "@ X%"
    if (/@\s*\d+(\.\d+)?%/.test(baseLedger)) {
      return baseLedger.replace(/@\s*\d+(\.\d+)?%/, `@ ${itemGstRate}%`);
    }
    return `${baseLedger} @ ${itemGstRate}%`;
  }

  return baseLedger;
}

/**
 * Determines whether the Party Ledger is Debited (true) or Credited (false).
 * - Sales: Party is Debited
 * - Debit Note (Purchase Return): Supplier Party is Debited
 * - Purchase: Supplier Party is Credited
 * - Credit Note (Sales Return): Buyer Party is Credited
 */
export function isPartyDebitedForVoucher(invoice: TaxInvoice): boolean {
  return (
    invoice.voucherType === 'Sales' || invoice.voucherType === 'Debit Note'
  );
}

/**
 * Computes and verifies double-entry accounting balance (Dr == Cr) and Tally signed amounts.
 * In Tally XML:
 * - Debit: ISDEEMEDPOSITIVE = Yes, AMOUNT is NEGATIVE (-ve)
 * - Credit: ISDEEMEDPOSITIVE = No, AMOUNT is POSITIVE (+ve)
 */
export function verifyVoucherBalance(
  invoice: TaxInvoice,
  config: TallyLedgerConfig
): VoucherBalanceResult {
  const entries: AccountingEntryPreview[] = [];
  const partyIsDebit = isPartyDebitedForVoucher(invoice);
  const { partyName } = getPartyDetailsForVoucher(invoice);

  // 1. Party Ledger Entry
  const totalAmt = Number(invoice.totalAmount.toFixed(2));
  entries.push({
    ledgerName: partyName,
    role: 'Party',
    isDebit: partyIsDebit,
    amount: totalAmt,
    tallySignedAmount: partyIsDebit ? -totalAmt : totalAmt,
  });

  // 2. Inventory / Trade Ledger Total (grouped by rate ledger)
  const tradeLedgerGroups = new Map<string, number>();
  for (const item of invoice.lineItems) {
    const ledgerName = getTradeLedgerName(invoice, config, item.gstRate);
    const prev = tradeLedgerGroups.get(ledgerName) || 0;
    tradeLedgerGroups.set(ledgerName, prev + Number(item.amount || 0));
  }

  for (const [ledgerName, rawSum] of tradeLedgerGroups.entries()) {
    const itemsTotal = Number(rawSum.toFixed(2));
    const itemIsDebit = !partyIsDebit;
    entries.push({
      ledgerName,
      role: 'Sales/Purchase',
      isDebit: itemIsDebit,
      amount: itemsTotal,
      tallySignedAmount: itemIsDebit ? -itemsTotal : itemsTotal,
    });
  }

  // 3. Additional Charges: Freight, Discount, TCS
  const freight = Number((invoice.freightAmount || 0).toFixed(2));
  if (freight > 0) {
    const isDebit = !partyIsDebit;
    entries.push({
      ledgerName: (config.freightLedger || 'Freight & Forwarding').trim(),
      role: 'Additional',
      isDebit,
      amount: freight,
      tallySignedAmount: isDebit ? -freight : freight,
    });
  }

  const discount = Number((invoice.discountAmount || 0).toFixed(2));
  if (discount > 0) {
    // Discount reduces bill value, so its Dr/Cr is opposite to Trade/Inventory ledger
    const isDebit = partyIsDebit;
    entries.push({
      ledgerName: (config.discountLedger || 'Trade Discount').trim(),
      role: 'Additional',
      isDebit,
      amount: discount,
      tallySignedAmount: isDebit ? -discount : discount,
    });
  }

  // 4. Tax Ledgers
  const igst = Number((invoice.igstAmount || 0).toFixed(2));
  const cgst = Number((invoice.cgstAmount || 0).toFixed(2));
  const sgst = Number((invoice.sgstAmount || 0).toFixed(2));

  const pushTaxEntry = (ledgerName: string, taxAmt: number) => {
    if (taxAmt <= 0) return;
    const taxIsDebit = !partyIsDebit;
    entries.push({
      ledgerName,
      role: 'Tax',
      isDebit: taxIsDebit,
      amount: taxAmt,
      tallySignedAmount: taxIsDebit ? -taxAmt : taxAmt,
    });
  };

  pushTaxEntry(config.igstLedger.trim(), igst);
  pushTaxEntry(config.cgstLedger.trim(), cgst);
  pushTaxEntry(config.sgstLedger.trim(), sgst);

  // 5. TCS / TDS Ledger
  const tcs = Number((invoice.tcsAmount || 0).toFixed(2));
  if (tcs > 0) {
    const isDebit = !partyIsDebit;
    entries.push({
      ledgerName: (config.tcsLedger || 'TCS @ 0.1% u/s 206C(1H)').trim(),
      role: 'Tax',
      isDebit,
      amount: tcs,
      tallySignedAmount: isDebit ? -tcs : tcs,
    });
  }

  // 6. Round Off Ledger
  const roundOff = Number((invoice.roundOff || 0).toFixed(2));
  if (Math.abs(roundOff) > 0.0001) {
    const absRound = Math.abs(roundOff);
    const isDebit = partyIsDebit ? roundOff < 0 : roundOff > 0;
    entries.push({
      ledgerName: config.roundOffLedger.trim(),
      role: 'RoundOff',
      isDebit,
      amount: absRound,
      tallySignedAmount: isDebit ? -absRound : absRound,
    });
  }

  const totalDebit = Number(
    entries
      .filter((e) => e.isDebit)
      .reduce((sum, e) => sum + e.amount, 0)
      .toFixed(2)
  );
  const totalCredit = Number(
    entries
      .filter((e) => !e.isDebit)
      .reduce((sum, e) => sum + e.amount, 0)
      .toFixed(2)
  );
  const difference = Number(Math.abs(totalDebit - totalCredit).toFixed(2));

  return {
    isBalanced: difference < 0.01,
    totalDebit,
    totalCredit,
    difference,
    entries,
  };
}

export interface XmlMastersSummary {
  partyLedgers: Array<{
    name: string;
    parentGroup: string;
    gstin: string;
    state: string;
  }>;
  tradeLedgers: Array<{ name: string; parentGroup: string }>;
  taxAndAdditionalLedgers: Array<{ name: string; parentGroup: string }>;
  stockItems: Array<{
    name: string;
    unit: string;
    hsnSac: string;
    gstRate: number;
  }>;
  units: string[];
  voucherCount: number;
  purchaseVoucherCount: number;
  salesVoucherCount: number;
}

export function getXmlMastersSummary(
  invoices: TaxInvoice[],
  config: TallyLedgerConfig
): XmlMastersSummary {
  const units = new Set<string>();
  const stockItems = new Map<
    string,
    { name: string; unit: string; hsnSac: string; gstRate: number }
  >();
  const partyLedgers = new Map<
    string,
    {
      name: string;
      parentGroup: string;
      gstin: string;
      state: string;
    }
  >();
  const tradeLedgers = new Map<string, { name: string; parentGroup: string }>();

  let purchaseVoucherCount = 0;
  let salesVoucherCount = 0;

  for (const inv of invoices) {
    if (inv.voucherType === 'Sales' || inv.voucherType === 'Credit Note') {
      salesVoucherCount++;
    } else {
      purchaseVoucherCount++;
    }

    const party = getPartyDetailsForVoucher(inv);
    if (party.partyName && !partyLedgers.has(party.partyName)) {
      partyLedgers.set(party.partyName, {
        name: party.partyName,
        parentGroup: party.parentGroup,
        gstin: party.partyGstin,
        state: party.partyState,
      });
    }

    const tradeParent =
      inv.voucherType === 'Sales' || inv.voucherType === 'Credit Note'
        ? 'Sales Accounts'
        : 'Purchase Accounts';

    for (const item of inv.lineItems) {
      const tlName = getTradeLedgerName(inv, config, item.gstRate);
      if (!tradeLedgers.has(tlName)) {
        tradeLedgers.set(tlName, {
          name: tlName,
          parentGroup: tradeParent,
        });
      }

      const unitCode = (item.unit || 'PCS').trim().toUpperCase();
      units.add(unitCode);
      const itemName = resolveStockItemName(item, config);
      if (itemName && !stockItems.has(itemName)) {
        stockItems.set(itemName, {
          name: itemName,
          unit: unitCode,
          hsnSac: item.hsnSac.trim(),
          gstRate: item.gstRate || 5,
        });
      }
    }
  }

  const taxAndAdditionalLedgers = [
    { name: config.igstLedger.trim(), parentGroup: 'Duties & Taxes (IGST)' },
    { name: config.cgstLedger.trim(), parentGroup: 'Duties & Taxes (CGST)' },
    { name: config.sgstLedger.trim(), parentGroup: 'Duties & Taxes (SGST)' },
    {
      name: config.roundOffLedger.trim(),
      parentGroup: 'Indirect Expenses (Round Off)',
    },
  ].filter((l) => Boolean(l.name));

  return {
    partyLedgers: Array.from(partyLedgers.values()),
    tradeLedgers: Array.from(tradeLedgers.values()),
    taxAndAdditionalLedgers,
    stockItems: Array.from(stockItems.values()),
    units: Array.from(units),
    voucherCount: invoices.length,
    purchaseVoucherCount,
    salesVoucherCount,
  };
}

/**
 * Generates Master XML blocks (UNIT, STOCKGROUP, STOCKITEM, LEDGER) for all referenced entities
 * so Tally Prime imports the XML cleanly without missing-master errors.
 */
function generateMastersXmlMessages(
  invoices: TaxInvoice[],
  config: TallyLedgerConfig
): string {
  const units = new Set<string>();
  const stockItems = new Map<
    string,
    { name: string; unit: string; hsnSac: string; gstRate: number }
  >();
  const partyLedgers = new Map<
    string,
    {
      name: string;
      parentGroup: string;
      gstin: string;
      state: string;
      address: string;
    }
  >();
  const tradeLedgers = new Map<string, { name: string; parentGroup: string }>();

  for (const inv of invoices) {
    const party = getPartyDetailsForVoucher(inv);
    if (party.partyName && !partyLedgers.has(party.partyName)) {
      partyLedgers.set(party.partyName, {
        name: party.partyName,
        parentGroup: party.parentGroup,
        gstin: party.partyGstin,
        state: party.partyState,
        address: party.partyAddress,
      });
    }

    const tradeParent =
      inv.voucherType === 'Sales' || inv.voucherType === 'Credit Note'
        ? 'Sales Accounts'
        : 'Purchase Accounts';

    for (const item of inv.lineItems) {
      const tlName = getTradeLedgerName(inv, config, item.gstRate);
      if (!tradeLedgers.has(tlName)) {
        tradeLedgers.set(tlName, {
          name: tlName,
          parentGroup: tradeParent,
        });
      }

      const unitCode = (item.unit || 'PCS').trim().toUpperCase();
      units.add(unitCode);
      const itemName = resolveStockItemName(item, config);
      if (itemName && !stockItems.has(itemName)) {
        stockItems.set(itemName, {
          name: itemName,
          unit: unitCode,
          hsnSac: item.hsnSac.trim(),
          gstRate: item.gstRate || 5,
        });
      }
    }
  }

  const messages: string[] = [];

  // 0. Custom Stock Group (if not Primary)
  const customStockGroup = (config.stockGroup || 'Primary').trim();
  if (
    customStockGroup &&
    customStockGroup.toLowerCase() !== 'primary' &&
    customStockGroup !== '&#4; Primary'
  ) {
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <STOCKGROUP NAME="${escapeXml(customStockGroup)}" ACTION="Create">
            <NAME.LIST TYPE="String">
              <NAME>${escapeXml(customStockGroup)}</NAME>
            </NAME.LIST>
            <PARENT>&#4; Primary</PARENT>
          </STOCKGROUP>
        </TALLYMESSAGE>`);
  }

  // 1. Units of Measure
  for (const unit of units) {
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <UNIT NAME="${escapeXml(unit)}" ACTION="Create">
            <NAME>${escapeXml(unit)}</NAME>
            <ISSIMPLEUNIT>Yes</ISSIMPLEUNIT>
            <DECIMALPLACES>2</DECIMALPLACES>
          </UNIT>
        </TALLYMESSAGE>`);
  }

  // 2. Stock Items with GST & HSN metadata
  const stockParentXml =
    !customStockGroup || customStockGroup.toLowerCase() === 'primary'
      ? '&#4; Primary'
      : escapeXml(customStockGroup);

  for (const item of stockItems.values()) {
    const halfRate = Number((item.gstRate / 2).toFixed(2));
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <STOCKITEM NAME="${escapeXml(item.name)}" ACTION="Create">
            <NAME.LIST TYPE="String">
              <NAME>${escapeXml(item.name)}</NAME>
            </NAME.LIST>
            <PARENT>${stockParentXml}</PARENT>
            <BASEUNITS>${escapeXml(item.unit)}</BASEUNITS>
            <GSTAPPLICABLE>&#4; Applicable</GSTAPPLICABLE>
            <GSTTYPEOFSUPPLY>Goods</GSTTYPEOFSUPPLY>
            <HSNDETAILS.LIST>
              <APPLICABLEFROM>20250401</APPLICABLEFROM>
              <HSNCODE>${escapeXml(item.hsnSac)}</HSNCODE>
              <SRCOFHSNDETAILS>Specify Details Here</SRCOFHSNDETAILS>
            </HSNDETAILS.LIST>
            <GSTDETAILS.LIST>
              <APPLICABLEFROM>20250401</APPLICABLEFROM>
              <CALCULATIONTYPE>On Value</CALCULATIONTYPE>
              <HSNCODE>${escapeXml(item.hsnSac)}</HSNCODE>
              <TAXABILITY>Taxable</TAXABILITY>
              <STATEWISEDETAILS.LIST>
                <STATENAME>&#4; Any</STATENAME>
                <RATEDETAILS.LIST>
                  <GSTRATEDUTYHEAD>Central Tax</GSTRATEDUTYHEAD>
                  <GSTRATEVALUATIONTYPE>Based on Value</GSTRATEVALUATIONTYPE>
                  <GSTRATE>${halfRate}</GSTRATE>
                </RATEDETAILS.LIST>
                <RATEDETAILS.LIST>
                  <GSTRATEDUTYHEAD>State Tax</GSTRATEDUTYHEAD>
                  <GSTRATEVALUATIONTYPE>Based on Value</GSTRATEVALUATIONTYPE>
                  <GSTRATE>${halfRate}</GSTRATE>
                </RATEDETAILS.LIST>
                <RATEDETAILS.LIST>
                  <GSTRATEDUTYHEAD>Integrated Tax</GSTRATEDUTYHEAD>
                  <GSTRATEVALUATIONTYPE>Based on Value</GSTRATEVALUATIONTYPE>
                  <GSTRATE>${item.gstRate}</GSTRATE>
                </RATEDETAILS.LIST>
              </STATEWISEDETAILS.LIST>
            </GSTDETAILS.LIST>
          </STOCKITEM>
        </TALLYMESSAGE>`);
  }

  // 3. Party Ledgers (Sundry Debtors / Sundry Creditors)
  for (const party of partyLedgers.values()) {
    const regType = party.gstin ? 'Regular' : 'Unregistered';
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(party.name)}" ACTION="Create">
            <NAME.LIST TYPE="String">
              <NAME>${escapeXml(party.name)}</NAME>
            </NAME.LIST>
            <PARENT>${escapeXml(party.parentGroup)}</PARENT>
            <ISBILLWISEON>Yes</ISBILLWISEON>
            <AFFECTSSTOCK>No</AFFECTSSTOCK>
            <COUNTRYNAME>India</COUNTRYNAME>
            <LEDSTATENAME>${escapeXml(party.state)}</LEDSTATENAME>
            <GSTREGISTRATIONTYPE>${regType}</GSTREGISTRATIONTYPE>
            <PARTYGSTIN>${escapeXml(party.gstin)}</PARTYGSTIN>
            <ADDRESS.LIST TYPE="String">
              <ADDRESS>${escapeXml(party.address)}</ADDRESS>
            </ADDRESS.LIST>
          </LEDGER>
        </TALLYMESSAGE>`);
  }

  // 4. Sales / Purchase Trade Ledgers
  for (const tl of tradeLedgers.values()) {
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(tl.name)}" ACTION="Create">
            <NAME.LIST TYPE="String">
              <NAME>${escapeXml(tl.name)}</NAME>
            </NAME.LIST>
            <PARENT>${escapeXml(tl.parentGroup)}</PARENT>
            <AFFECTSSTOCK>Yes</AFFECTSSTOCK>
            <ISGSTAPPLICABLE>Yes</ISGSTAPPLICABLE>
            <GSTAPPLICABLE>&#4; Applicable</GSTAPPLICABLE>
            <GSTTYPEOFSUPPLY>Goods</GSTTYPEOFSUPPLY>
          </LEDGER>
        </TALLYMESSAGE>`);
  }

  // 5. GST Duty & Tax Ledgers
  const dutyLedgers = [
    { name: config.igstLedger.trim(), dutyHead: 'IGST' },
    { name: config.cgstLedger.trim(), dutyHead: 'CGST' },
    { name: config.sgstLedger.trim(), dutyHead: 'SGST/UTGST' },
  ];

  for (const dl of dutyLedgers) {
    if (!dl.name) continue;
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(dl.name)}" ACTION="Create">
            <NAME.LIST TYPE="String">
              <NAME>${escapeXml(dl.name)}</NAME>
            </NAME.LIST>
            <PARENT>Duties &amp; Taxes</PARENT>
            <TAXTYPE>GST</TAXTYPE>
            <GSTDUTYHEAD>${escapeXml(dl.dutyHead)}</GSTDUTYHEAD>
            <AFFECTSSTOCK>No</AFFECTSSTOCK>
          </LEDGER>
        </TALLYMESSAGE>`);
  }

  // 6. Additional Expense / Income / TCS / Round Off Ledgers
  const extraLedgers = [
    { name: (config.freightLedger || '').trim(), parent: 'Direct Expenses' },
    { name: (config.discountLedger || '').trim(), parent: 'Indirect Expenses' },
    { name: (config.tcsLedger || '').trim(), parent: 'Duties & Taxes' },
    { name: (config.roundOffLedger || '').trim(), parent: 'Indirect Expenses' },
  ];

  for (const el of extraLedgers) {
    if (!el.name) continue;
    messages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(el.name)}" ACTION="Create">
            <NAME.LIST TYPE="String">
              <NAME>${escapeXml(el.name)}</NAME>
            </NAME.LIST>
            <PARENT>${escapeXml(el.parent)}</PARENT>
            <AFFECTSSTOCK>No</AFFECTSSTOCK>
          </LEDGER>
        </TALLYMESSAGE>`);
  }

  return messages.join('\n');
}

/**
 * Generates Voucher XML `<TALLYMESSAGE>` blocks for Tally Prime.
 */
function generateVouchersXmlMessages(
  invoices: TaxInvoice[],
  config: TallyLedgerConfig
): string {
  const voucherMessages: string[] = [];

  for (const inv of invoices) {
    const partyIsDebit = isPartyDebitedForVoucher(inv);
    const tallyDate = toTallyDate(inv.invoiceDate);
    const { partyName, partyGstin, partyState, partyAddress } =
      getPartyDetailsForVoucher(inv);

    // Party amount sign: Debit (-ve) when partyIsDebit, Credit (+ve) otherwise
    const partyAmountSigned = partyIsDebit
      ? (-Math.abs(inv.totalAmount)).toFixed(2)
      : Math.abs(inv.totalAmount).toFixed(2);
    const partyDeemedPositive = partyIsDebit ? 'Yes' : 'No';

    // Inventory & Trade Ledger sign: opposite of Party
    const itemDeemedPositive = partyIsDebit ? 'No' : 'Yes';

    // Build Narration with IRN, Ack No, e-Way Bill, and Vehicle details
    const narrationParts: string[] = [
      `GST ${inv.voucherType} Inv No: ${inv.invoiceNumber} dt ${inv.invoiceDate}`,
    ];
    if (inv.originalInvoiceNo) {
      narrationParts.push(
        `Orig Inv: ${inv.originalInvoiceNo} dt ${inv.originalInvoiceDate || inv.invoiceDate}`
      );
    }
    if (inv.ewayBillNo) narrationParts.push(`EWB: ${inv.ewayBillNo}`);
    if (inv.vehicleNo) narrationParts.push(`Vehicle: ${inv.vehicleNo}`);
    if (inv.irn) narrationParts.push(`IRN: ${inv.irn}`);
    if (inv.ackNo) narrationParts.push(`Ack: ${inv.ackNo}`);
    if (inv.termsOfDelivery) narrationParts.push(`Terms: ${inv.termsOfDelivery}`);

    // Build Inventory Entries (ALLINVENTORYENTRIES.LIST)
    const inventoryXml = inv.lineItems
      .map((item) => {
        const lineAmtSigned = partyIsDebit
          ? Math.abs(item.amount).toFixed(2)
          : (-Math.abs(item.amount)).toFixed(2);
        const unit = (item.unit || 'PCS').trim().toUpperCase();
        const qtyStr = `${item.quantity} ${unit}`;
        const rateStr = `${item.rateExclTax.toFixed(2)}/${unit}`;
        const stockName = resolveStockItemName(item, config);
        const tradeLedgerName = getTradeLedgerName(inv, config, item.gstRate);

        const batchXml = item.batchOrChassisNo?.trim()
          ? `              <BATCHALLOCATIONS.LIST>
                <GODOWNNAME>Main Location</GODOWNNAME>
                <BATCHNAME>${escapeXml(item.batchOrChassisNo.trim())}</BATCHNAME>
                <AMOUNT>${lineAmtSigned}</AMOUNT>
                <ACTUALQTY>${escapeXml(qtyStr)}</ACTUALQTY>
                <BILLEDQTY>${escapeXml(qtyStr)}</BILLEDQTY>
              </BATCHALLOCATIONS.LIST>\n`
          : '';

        return `            <ALLINVENTORYENTRIES.LIST>
              <STOCKITEMNAME>${escapeXml(stockName)}</STOCKITEMNAME>
              <ISDEEMEDPOSITIVE>${itemDeemedPositive}</ISDEEMEDPOSITIVE>
              <RATE>${escapeXml(rateStr)}</RATE>
              <AMOUNT>${lineAmtSigned}</AMOUNT>
              <ACTUALQTY>${escapeXml(qtyStr)}</ACTUALQTY>
              <BILLEDQTY>${escapeXml(qtyStr)}</BILLEDQTY>
${batchXml}              <ACCOUNTINGALLOCATIONS.LIST>
                <LEDGERNAME>${escapeXml(tradeLedgerName)}</LEDGERNAME>
                <ISDEEMEDPOSITIVE>${itemDeemedPositive}</ISDEEMEDPOSITIVE>
                <AMOUNT>${lineAmtSigned}</AMOUNT>
              </ACCOUNTINGALLOCATIONS.LIST>
            </ALLINVENTORYENTRIES.LIST>`;
      })
      .join('\n');

    // Build Additional, Tax & Round Off Ledger Entries (LEDGERENTRIES.LIST)
    const additionalLedgerEntries: string[] = [];

    const appendSameSideAsTradeLedgerXml = (
      ledgerName: string,
      amount: number | undefined
    ) => {
      if (!amount || Math.abs(amount) < 0.001) return;
      const signedAmt = partyIsDebit
        ? Math.abs(amount).toFixed(2)
        : (-Math.abs(amount)).toFixed(2);
      const deemedPos = partyIsDebit ? 'No' : 'Yes';
      additionalLedgerEntries.push(`            <LEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(ledgerName)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${deemedPos}</ISDEEMEDPOSITIVE>
              <ISPARTYLEDGER>No</ISPARTYLEDGER>
              <AMOUNT>${signedAmt}</AMOUNT>
            </LEDGERENTRIES.LIST>`);
    };

    // Freight
    appendSameSideAsTradeLedgerXml(
      (config.freightLedger || 'Freight & Forwarding').trim(),
      inv.freightAmount
    );

    // Discount (reduces bill total -> same side as Party!)
    if (inv.discountAmount && Math.abs(inv.discountAmount) >= 0.001) {
      const signedDisc = partyIsDebit
        ? (-Math.abs(inv.discountAmount)).toFixed(2)
        : Math.abs(inv.discountAmount).toFixed(2);
      additionalLedgerEntries.push(`            <LEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml((config.discountLedger || 'Trade Discount').trim())}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${partyDeemedPositive}</ISDEEMEDPOSITIVE>
              <ISPARTYLEDGER>No</ISPARTYLEDGER>
              <AMOUNT>${signedDisc}</AMOUNT>
            </LEDGERENTRIES.LIST>`);
    }

    // GST Tax Ledgers
    appendSameSideAsTradeLedgerXml(config.igstLedger.trim(), inv.igstAmount);
    appendSameSideAsTradeLedgerXml(config.cgstLedger.trim(), inv.cgstAmount);
    appendSameSideAsTradeLedgerXml(config.sgstLedger.trim(), inv.sgstAmount);

    // TCS / TDS Ledger
    appendSameSideAsTradeLedgerXml(
      (config.tcsLedger || 'TCS @ 0.1% u/s 206C(1H)').trim(),
      inv.tcsAmount
    );

    // Round Off
    if (Math.abs(inv.roundOff || 0) >= 0.001) {
      const roundOffVal = Number(inv.roundOff.toFixed(2));
      const isRoundDebit = partyIsDebit ? roundOffVal < 0 : roundOffVal > 0;
      const signedRound = isRoundDebit
        ? (-Math.abs(roundOffVal)).toFixed(2)
        : Math.abs(roundOffVal).toFixed(2);
      const roundDeemedPos = isRoundDebit ? 'Yes' : 'No';

      additionalLedgerEntries.push(`            <LEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(config.roundOffLedger.trim())}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${roundDeemedPos}</ISDEEMEDPOSITIVE>
              <ISPARTYLEDGER>No</ISPARTYLEDGER>
              <AMOUNT>${signedRound}</AMOUNT>
            </LEDGERENTRIES.LIST>`);
    }

    const creditDebitOriginalNoteXml =
      (inv.voucherType === 'Credit Note' || inv.voucherType === 'Debit Note') &&
      inv.originalInvoiceNo
        ? `            <ORIGINALINVOICENO>${escapeXml(inv.originalInvoiceNo)}</ORIGINALINVOICENO>
            <ORIGINALINVOICEDATE>${toTallyDate(inv.originalInvoiceDate || inv.invoiceDate)}</ORIGINALINVOICEDATE>\n`
        : '';

    const eInvoiceAndEwayXml = config.includeEwayAndEinvoice
      ? `            <IRN>${escapeXml(inv.irn)}</IRN>
            <IRNACKNO>${escapeXml(inv.ackNo)}</IRNACKNO>
            <IRNACKDATE>${inv.ackDate ? toTallyDate(inv.ackDate) : ''}</IRNACKDATE>
            <TEMPGSTEWAYBILLNUMBER>${escapeXml(inv.ewayBillNo)}</TEMPGSTEWAYBILLNUMBER>
            <TEMPGSTEWAYBILLDATE>${inv.ewayBillDate ? toTallyDate(inv.ewayBillDate) : ''}</TEMPGSTEWAYBILLDATE>
            <BASICSHIPVEHICLENO>${escapeXml(inv.vehicleNo)}</BASICSHIPVEHICLENO>`
      : '';

    const companyTag = config.companyName.trim()
      ? `\n            <SVCURRENTCOMPANY>${escapeXml(config.companyName.trim())}</SVCURRENTCOMPANY>`
      : '';

    voucherMessages.push(`        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="${escapeXml(inv.voucherType)}" ACTION="Create" OBJVIEW="Invoice Voucher View">${companyTag}
            <DATE>${tallyDate}</DATE>
            <EFFECTIVEDATE>${tallyDate}</EFFECTIVEDATE>
            <VOUCHERTYPENAME>${escapeXml(inv.voucherType)}</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeXml(inv.invoiceNumber)}</VOUCHERNUMBER>
            <REFERENCE>${escapeXml(inv.referenceNo || inv.invoiceNumber)}</REFERENCE>
            <REFERENCEDATE>${tallyDate}</REFERENCEDATE>
${creditDebitOriginalNoteXml}            <PARTYNAME>${escapeXml(partyName)}</PARTYNAME>
            <PARTYLEDGERNAME>${escapeXml(partyName)}</PARTYLEDGERNAME>
            <BASICBASEPARTYNAME>${escapeXml(partyName)}</BASICBASEPARTYNAME>
            <BASICBUYERNAME>${escapeXml(inv.buyerName)}</BASICBUYERNAME>
            <PARTYGSTIN>${escapeXml(partyGstin)}</PARTYGSTIN>
            <CONSIGNEEGSTIN>${escapeXml(inv.buyerGstin)}</CONSIGNEEGSTIN>
            <STATENAME>${escapeXml(partyState)}</STATENAME>
            <CONSIGNEESTATENAME>${escapeXml(inv.buyerState)}</CONSIGNEESTATENAME>
            <PLACEOFSUPPLY>${escapeXml(inv.placeOfSupply || inv.buyerState)}</PLACEOFSUPPLY>
            <GSTREGISTRATIONTYPE>${partyGstin ? 'Regular' : 'Unregistered'}</GSTREGISTRATIONTYPE>
            <ISINVOICE>Yes</ISINVOICE>
            <PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW>
            <NARRATION>${escapeXml(narrationParts.join(' | '))}</NARRATION>
            <ADDRESS.LIST TYPE="String">
              <ADDRESS>${escapeXml(partyAddress)}</ADDRESS>
            </ADDRESS.LIST>
${eInvoiceAndEwayXml}
            <LEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(partyName)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${partyDeemedPositive}</ISDEEMEDPOSITIVE>
              <ISPARTYLEDGER>Yes</ISPARTYLEDGER>
              <ISLASTDEEMEDPOSITIVE>${partyDeemedPositive}</ISLASTDEEMEDPOSITIVE>
              <AMOUNT>${partyAmountSigned}</AMOUNT>
              <BILLALLOCATIONS.LIST>
                <NAME>${escapeXml(inv.invoiceNumber)}</NAME>
                <BILLTYPE>New Ref</BILLTYPE>
                <AMOUNT>${partyAmountSigned}</AMOUNT>
              </BILLALLOCATIONS.LIST>
            </LEDGERENTRIES.LIST>
${inventoryXml}
${additionalLedgerEntries.join('\n')}
          </VOUCHER>
        </TALLYMESSAGE>`);
  }

  return voucherMessages.join('\n');
}

export type XmlExportMode = 'combined' | 'vouchers_only' | 'masters_only';

export function generateTallyPrimeXml(
  invoices: TaxInvoice[],
  config: TallyLedgerConfig,
  mode: XmlExportMode = 'combined'
): string {
  const reportName = mode === 'vouchers_only' ? 'Vouchers' : 'All Masters';
  const staticVariablesXml = config.companyName.trim()
    ? `        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(config.companyName.trim())}</SVCURRENTCOMPANY>
          <IMPORTDUPS>@@DUPCOMBINE</IMPORTDUPS>
        </STATICVARIABLES>`
    : `        <STATICVARIABLES>
          <IMPORTDUPS>@@DUPCOMBINE</IMPORTDUPS>
        </STATICVARIABLES>`;

  const mastersPart =
    mode === 'combined' || mode === 'masters_only'
      ? generateMastersXmlMessages(invoices, config)
      : '';
  const vouchersPart =
    mode === 'combined' || mode === 'vouchers_only'
      ? generateVouchersXmlMessages(invoices, config)
      : '';

  const combinedBody = [mastersPart, vouchersPart].filter(Boolean).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>${reportName}</REPORTNAME>
${staticVariablesXml}
      </REQUESTDESC>
      <REQUESTDATA>
${combinedBody}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}
