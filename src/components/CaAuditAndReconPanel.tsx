import React, { useState, useMemo, useRef } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Upload,
  ShieldCheck,
  Layers,
  Scale,
  RefreshCw,
} from 'lucide-react';
import {
  TaxInvoice,
  TallyLedgerConfig,
  Gstr2bRecord,
} from '../types/tally';
import {
  runCaStatutoryAudit,
  validateGstin,
  buildSampleGstr2bFromInvoices,
  reconcileWithGstr2b,
  exportCaAuditWorkingPaperCsv,
} from '../utils/caAuditEngine';
import { resolveStockItemName } from '../utils/tallyXmlGenerator';

interface CaAuditAndReconPanelProps {
  invoices: TaxInvoice[];
  tallyConfig: TallyLedgerConfig;
  setTallyConfig: React.Dispatch<React.SetStateAction<TallyLedgerConfig>>;
  onSelectInvoiceForEdit: (invoiceId: string) => void;
}

function formatINR(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

export default function CaAuditAndReconPanel({
  invoices,
  tallyConfig,
  setTallyConfig,
  onSelectInvoiceForEdit,
}: CaAuditAndReconPanelProps) {
  const [gstr2bRecords, setGstr2bRecords] = useState<Gstr2bRecord[]>(() =>
    buildSampleGstr2bFromInvoices(invoices)
  );
  const [reconModeLabel, setReconModeLabel] = useState<string>(
    'Matched GST Portal GSTR-2B Baseline'
  );
  const gstrFileRef = useRef<HTMLInputElement | null>(null);

  const auditResult = useMemo(() => runCaStatutoryAudit(invoices), [invoices]);

  const reconRows = useMemo(
    () => reconcileWithGstr2b(invoices, gstr2bRecords),
    [invoices, gstr2bRecords]
  );

  // Unique Stock Items preview under current SKU splitting configuration
  const distinctStockSkus = useMemo(() => {
    const map = new Map<
      string,
      { skuName: string; hsn: string; gstRate: number; totalQty: number; totalVal: number }
    >();
    for (const inv of invoices) {
      for (const item of inv.lineItems) {
        const skuName = resolveStockItemName(item, tallyConfig);
        const prev = map.get(skuName) || {
          skuName,
          hsn: item.hsnSac,
          gstRate: item.gstRate,
          totalQty: 0,
          totalVal: 0,
        };
        prev.totalQty += Number(item.quantity || 0);
        prev.totalVal = Number(
          (prev.totalVal + Number(item.amount || 0)).toFixed(2)
        );
        map.set(skuName, prev);
      }
    }
    return Array.from(map.values());
  }, [invoices, tallyConfig]);

  const handleSimulate2bDiscrepancy = () => {
    const simulated = buildSampleGstr2bFromInvoices(invoices)
      .filter((_, idx) => idx !== invoices.length - 1) // Drop last invoice to simulate Missing in GSTR-2B
      .map((rec, idx) => {
        if (idx === 1) {
          // Introduce a ₹450 tax mismatch on 2nd invoice
          return {
            ...rec,
            igstAmount: Number((rec.igstAmount - 450).toFixed(2)),
          };
        }
        return rec;
      });
    setGstr2bRecords(simulated);
    setReconModeLabel(
      'Simulated Portal Audit (1 Value Mismatch + 1 Missing in GSTR-2B)'
    );
  };

  const handleReset2bBaseline = () => {
    setGstr2bRecords(buildSampleGstr2bFromInvoices(invoices));
    setReconModeLabel('Matched GST Portal GSTR-2B Baseline');
  };

  const handleUploadGstr2bFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        const json = JSON.parse(text);
        const parsedRecords: Gstr2bRecord[] = [];

        // Support either simple array of records or standard GST portal B2B JSON structure
        if (Array.isArray(json)) {
          json.forEach((r: any) => {
            parsedRecords.push({
              supplierGstin: String(r.supplierGstin || r.ctin || ''),
              supplierName: String(r.supplierName || r.trdnm || ''),
              invoiceNumber: String(r.invoiceNumber || r.inum || ''),
              invoiceDate: String(r.invoiceDate || r.dt || ''),
              taxableValue: Number(r.taxableValue ?? r.txval ?? 0),
              igstAmount: Number(r.igstAmount ?? r.iamt ?? 0),
              cgstAmount: Number(r.cgstAmount ?? r.camt ?? 0),
              sgstAmount: Number(r.sgstAmount ?? r.samt ?? 0),
              totalAmount: Number(r.totalAmount ?? r.val ?? 0),
              itcAvailable: 'Yes',
            });
          });
        } else if (json?.data?.docdata?.b2b) {
          for (const supplier of json.data.docdata.b2b) {
            for (const inv of supplier.inv || []) {
              parsedRecords.push({
                supplierGstin: String(supplier.ctin || ''),
                supplierName: String(supplier.trdnm || ''),
                invoiceNumber: String(inv.inum || ''),
                invoiceDate: String(inv.dt || ''),
                taxableValue: Number(inv.txval ?? 0),
                igstAmount: Number(inv.igst ?? inv.iamt ?? 0),
                cgstAmount: Number(inv.cgst ?? inv.camt ?? 0),
                sgstAmount: Number(inv.sgst ?? inv.samt ?? 0),
                totalAmount: Number(inv.val ?? 0),
                itcAvailable: 'Yes',
              });
            }
          }
        }

        if (parsedRecords.length > 0) {
          setGstr2bRecords(parsedRecords);
          setReconModeLabel(`Uploaded GSTR-2B: ${file.name}`);
        }
      }
    } catch {
      // ignore invalid file
    } finally {
      if (gstrFileRef.current) gstrFileRef.current.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. CA Statutory Audit Header & Excel Working Paper Export */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>Chartered Accountant Compliance Suite</span>
              <span aria-hidden="true">·</span>
              <span>GSTIN Modulo-36 Verification</span>
              <span aria-hidden="true">·</span>
              <span>Section 194Q / 206C(1H) Monitor</span>
            </div>
            <h2 className="text-lg font-bold text-slate-900 mt-0.5">
              Pre-Import GST Audit, SKU Valuation &amp; GSTR-2B Reconciliation
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => exportCaAuditWorkingPaperCsv(invoices)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export CA Audit Excel / CSV ({invoices.length} Bills)</span>
            </button>
          </div>
        </div>

        {/* Statutory Audit Findings List */}
        <div className="mt-5 grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Card 1: GSTIN Checksum & State Code Audit */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">
                GSTIN Checksum &amp; State Code Audit
              </span>
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
            </div>
            {invoices.length === 0 ? (
              <div className="text-xs text-slate-500">
                Upload bills to run Modulo-36 GSTIN verification.
              </div>
            ) : (
              <>
                <div className="text-xs text-slate-600 space-y-1 font-mono max-h-20 overflow-y-auto">
                  {Array.from(
                    new Set(
                      invoices
                        .flatMap((inv) => [inv.supplierGstin, inv.buyerGstin])
                        .filter(Boolean)
                    )
                  )
                    .slice(0, 4)
                    .map((gstin) => {
                      const check = validateGstin(gstin);
                      return (
                        <div key={gstin} className="truncate">
                          {gstin} ({check.stateName || 'India'}) ·{' '}
                          {check.isValidChecksum ? 'Valid' : 'Check'}
                        </div>
                      );
                    })}
                </div>
                <div className="text-[11px] text-emerald-700 font-medium pt-1">
                  {
                    invoices.filter((i) => i.supplyType === 'Inter-State')
                      .length
                  }{' '}
                  Inter-State (IGST) ·{' '}
                  {
                    invoices.filter((i) => i.supplyType === 'Intra-State')
                      .length
                  }{' '}
                  Intra-State (CGST+SGST)
                </div>
              </>
            )}
          </div>

          {/* Card 2: Duplicate Invoice & FY 2025-26 Guard */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">
                Duplicate Voucher &amp; FY Period Check
              </span>
              {auditResult.findings.length === 0 ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600" />
              )}
            </div>
            {auditResult.findings.length === 0 ? (
              <p className="text-xs text-slate-600">
                All {invoices.length} invoices have unique voucher numbers and
                pass statutory GSTIN and Financial Year checks.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-24 overflow-y-auto">
                {auditResult.findings.map((f, idx) => (
                  <div
                    key={idx}
                    className="text-xs text-amber-800 flex items-start justify-between gap-2"
                  >
                    <span>{f.message}</span>
                    <button
                      type="button"
                      onClick={() => onSelectInvoiceForEdit(f.invoiceId)}
                      className="underline font-semibold shrink-0 cursor-pointer"
                    >
                      Inspect
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Card 3: Section 194Q (TDS) / 206C(1H) (TCS) ₹50L Tracker */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-900">
                Sec 194Q TDS / 206C(1H) ₹50L Threshold
              </span>
              <Scale className="w-4 h-4 text-slate-700" />
            </div>
            {auditResult.partyTurnoverMap.length === 0 ? (
              <div className="text-xs text-slate-500">
                No party turnover recorded yet.
              </div>
            ) : (
              auditResult.partyTurnoverMap.slice(0, 1).map((pt) => (
                <div key={pt.partyGstin} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800 truncate">
                      {pt.partyName} (PAN: {pt.pan})
                    </span>
                    <span className="font-mono font-semibold text-slate-900">
                      {formatINR(pt.taxableTurnover)} / ₹50,00,000
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full ${
                        pt.exceeds50Lakh194Q ? 'bg-amber-600' : 'bg-emerald-600'
                      }`}
                      style={{ width: `${pt.percentOf50Lakh}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {pt.exceeds50Lakh194Q
                      ? 'Exceeds ₹50L: Deduct 0.1% TDS u/s 194Q on excess'
                      : `${pt.percentOf50Lakh}% of ₹50L limit utilized (${formatINR(
                          5000000 - pt.taxableTurnover
                        )} remaining)`}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {/* 2. CA Inventory Valuation & Rate-Tier SKU Splitter */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <div className="text-xs text-slate-500">
              Tally Prime Stock Valuation &amp; GST Slab Routing
            </div>
            <h3 className="text-base font-bold text-slate-900">
              Smart Stock Item SKU Splitting (By Rate Tier)
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              When identical stock item names are billed at different unit
              prices across invoices, enabling rate-tier splitting creates
              separate Tally Stock Item SKUs for each price variant instead of
              averaging their inventory cost together.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <label className="inline-flex items-center gap-2.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200/70 rounded-lg cursor-pointer">
              <input
                type="checkbox"
                checked={tallyConfig.splitStockItemsByRate}
                onChange={(e) =>
                  setTallyConfig((prev) => ({
                    ...prev,
                    splitStockItemsByRate: e.target.checked,
                  }))
                }
                className="rounded border-slate-300 text-slate-900"
              />
              <span className="text-xs font-semibold text-slate-900">
                Split Stock Items by Price Tier ({distinctStockSkus.length} SKUs)
              </span>
            </label>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                <th className="py-2 px-3">Generated Tally Stock Item Name</th>
                <th className="py-2 px-3">HSN/SAC Code</th>
                <th className="py-2 px-3 text-right">GST Slab</th>
                <th className="py-2 px-3 text-right">Total Qty</th>
                <th className="py-2 px-3 text-right">Total Taxable Value</th>
                <th className="py-2 px-3 text-right">Avg Taxable Rate / PCS</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {distinctStockSkus.map((sku) => (
                <tr key={sku.skuName}>
                  <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                    {sku.skuName}
                  </td>
                  <td className="py-2 px-3 font-mono text-slate-600">
                    {sku.hsn}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                    {sku.gstRate}%
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                    {sku.totalQty} PCS
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">
                    {formatINR(sku.totalVal)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                    {formatINR(sku.totalVal / (sku.totalQty || 1))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. GSTR-2B Reconciliation & ITC Eligibility Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">
              Input Tax Credit (ITC) Verification · {reconModeLabel}
            </div>
            <h3 className="text-base font-bold text-slate-900">
              GSTR-2B Portal vs. Scanned Bills Reconciliation
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={gstrFileRef}
              type="file"
              accept=".json"
              onChange={handleUploadGstr2bFile}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => gstrFileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload GSTR-2B JSON</span>
            </button>

            <button
              type="button"
              onClick={handleSimulate2bDiscrepancy}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              Simulate 2B Mismatch Demo
            </button>

            <button
              type="button"
              onClick={handleReset2bBaseline}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Reset 2B</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Invoice No.</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Supplier GSTIN</th>
                <th className="py-2.5 px-3 text-right">Books Taxable</th>
                <th className="py-2.5 px-3 text-right">Books IGST</th>
                <th className="py-2.5 px-3 text-right">GSTR-2B IGST</th>
                <th className="py-2.5 px-3 text-right">ITC Difference</th>
                <th className="py-2.5 px-4">2B Reconciliation Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {reconRows.map((row) => (
                <tr key={row.invoiceId} className="hover:bg-slate-50">
                  <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">
                    {row.invoiceNumber}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-600">
                    {row.invoiceDate}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-600">
                    {row.supplierGstin}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                    {formatINR(row.booksTaxable)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                    {formatINR(row.booksTax)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                    {row.portalTax !== null ? formatINR(row.portalTax) : 'Not Filed'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {row.taxDifference === 0
                      ? '0.00'
                      : formatINR(row.taxDifference)}
                  </td>
                  <td className="py-2.5 px-4 font-medium">
                    {row.status === 'MATCHED' && (
                      <span className="text-emerald-700">
                        Matched · 100% ITC Eligible
                      </span>
                    )}
                    {row.status === 'VALUE_MISMATCH' && (
                      <span className="text-amber-700">
                        Tax Value Mismatch vs GSTR-2B
                      </span>
                    )}
                    {row.status === 'MISSING_IN_2B' && (
                      <span className="text-red-700">
                        Missing in GSTR-2B (Hold ITC)
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
