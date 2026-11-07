import React, { useState, useRef } from 'react';
import {
  Upload,
  FileText,
  FileImage,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Trash2,
  Plus,
  X,
  Building2,
  Layers,
  Table2,
  Sparkles,
} from 'lucide-react';
import {
  TaxInvoice,
  VoucherType,
  SupplyType,
  InvoiceLineItem,
  CompanyProfile,
} from '../types/tally';

export interface QueuedBillFile {
  id: string;
  file: File;
  status: 'queued' | 'extracting' | 'done' | 'error';
  extractedCount: number;
  extractedInvoices: TaxInvoice[];
  errorMessage?: string;
  previewUrl?: string;
}

interface QuickDraftBillRow {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  voucherType: VoucherType;
  supplierName: string;
  supplierGstin: string;
  supplierState: string;
  buyerName: string;
  buyerGstin: string;
  buyerState: string;
  supplyType: SupplyType;
  itemDescription: string;
  hsnSac: string;
  gstRate: number;
  quantity: number;
  unit: string;
  rateExclTax: number;
}

interface BulkBillUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  companies: CompanyProfile[];
  activeCompanyId: string;
  currentCompanyName: string;
  currentCompanyGstin: string;
  defaultRole: 'auto_by_company' | 'buyer_purchase' | 'supplier_sales';
  onBatchComplete: (
    invoices: TaxInvoice[],
    replaceExisting: boolean,
    companyUpdate?: {
      companyName: string;
      companyGstin: string;
      role: 'auto_by_company' | 'buyer_purchase' | 'supplier_sales';
    }
  ) => void;
}

export function resolveVoucherTypeForCompany(
  rawVoucherType: string | undefined,
  supplierName: string,
  supplierGstin: string,
  buyerName: string,
  buyerGstin: string,
  targetCompanyName: string,
  targetCompanyGstin: string,
  roleMode: 'auto_by_company' | 'buyer_purchase' | 'supplier_sales'
): VoucherType {
  if (rawVoucherType === 'Credit Note' || rawVoucherType === 'Debit Note') {
    return rawVoucherType;
  }

  if (roleMode === 'supplier_sales') return 'Sales';
  if (roleMode === 'buyer_purchase' && !targetCompanyGstin && !targetCompanyName) {
    return 'Purchase';
  }

  if (roleMode === 'auto_by_company' || targetCompanyGstin || targetCompanyName) {
    const cleanTargetGstin = (targetCompanyGstin || '').trim().toUpperCase();
    const cleanSupGstin = (supplierGstin || '').trim().toUpperCase();
    const cleanBuyGstin = (buyerGstin || '').trim().toUpperCase();

    if (cleanTargetGstin && cleanTargetGstin.length >= 10) {
      if (cleanSupGstin === cleanTargetGstin) return 'Sales';
      if (cleanBuyGstin === cleanTargetGstin) return 'Purchase';
    }

    const cleanTargetName = (targetCompanyName || '').trim().toLowerCase();
    const cleanSupName = (supplierName || '').trim().toLowerCase();
    const cleanBuyName = (buyerName || '').trim().toLowerCase();

    if (cleanTargetName && cleanTargetName.length >= 3) {
      if (
        cleanSupName.includes(cleanTargetName) ||
        cleanTargetName.includes(cleanSupName)
      ) {
        return 'Sales';
      }
      if (
        cleanBuyName.includes(cleanTargetName) ||
        cleanTargetName.includes(cleanBuyName)
      ) {
        return 'Purchase';
      }
    }
  }

  if (rawVoucherType === 'Sales' || rawVoucherType === 'Purchase') {
    return rawVoucherType;
  }
  return 'Purchase';
}

function createBlankQuickRow(
  index: number,
  targetCompanyName: string,
  targetCompanyGstin: string,
  roleMode: 'auto_by_company' | 'buyer_purchase' | 'supplier_sales'
): QuickDraftBillRow {
  const isSales = roleMode === 'supplier_sales';
  return {
    id: `qrow-${Date.now()}-${index}`,
    invoiceNumber: `INV/25-26/${101 + index}`,
    invoiceDate: '2025-04-15',
    voucherType: isSales ? 'Sales' : 'Purchase',
    supplierName: isSales
      ? targetCompanyName || 'Your Company Pvt Ltd'
      : 'Vendor Enterprise Pvt Ltd',
    supplierGstin: isSales ? targetCompanyGstin || '07AABCU9603R1ZM' : '27AAACR5055K1Z7',
    supplierState: isSales ? 'Delhi' : 'Maharashtra',
    buyerName: !isSales
      ? targetCompanyName || 'Your Company Pvt Ltd'
      : 'Customer Trading Co',
    buyerGstin: !isSales ? targetCompanyGstin || '07AABCU9603R1ZM' : '09AAACP1234F1Z2',
    buyerState: !isSales ? 'Delhi' : 'Uttar Pradesh',
    supplyType: 'Inter-State',
    itemDescription: 'COMMERCIAL GOODS / INVENTORY ITEM',
    hsnSac: '84713010',
    gstRate: 18,
    quantity: 5,
    unit: 'NOS',
    rateExclTax: 12000,
  };
}

export default function BulkBillUploadModal({
  isOpen,
  onClose,
  companies,
  currentCompanyName,
  currentCompanyGstin,
  defaultRole,
  onBatchComplete,
}: BulkBillUploadModalProps) {
  const [activeTab, setActiveTab] = useState<'files' | 'spreadsheet'>('files');
  const [queuedFiles, setQueuedFiles] = useState<QueuedBillFile[]>([]);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isProcessingBatch, setIsProcessingBatch] = useState<boolean>(false);
  const [replaceExisting, setReplaceExisting] = useState<boolean>(false);

  // Target Company Context for this batch
  const [targetCompanyName, setTargetCompanyName] = useState<string>(
    currentCompanyName || ''
  );
  const [targetCompanyGstin, setTargetCompanyGstin] = useState<string>(
    currentCompanyGstin || ''
  );
  const [batchRole, setBatchRole] = useState<
    'auto_by_company' | 'buyer_purchase' | 'supplier_sales'
  >(defaultRole);

  // Quick Spreadsheet Multi-Bill Entry State
  const [quickRows, setQuickRows] = useState<QuickDraftBillRow[]>(() => [
    createBlankQuickRow(0, currentCompanyName, currentCompanyGstin, defaultRole),
    createBlankQuickRow(1, currentCompanyName, currentCompanyGstin, defaultRole),
    createBlankQuickRow(2, currentCompanyName, currentCompanyGstin, defaultRole),
  ]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleAddFiles = (fileList: FileList | File[]) => {
    const incoming: QueuedBillFile[] = [];
    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      const isPdf =
        f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');
      const isImg = f.type.startsWith('image/');
      if (!isPdf && !isImg) continue;

      incoming.push({
        id: `qfile-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        file: f,
        status: 'queued',
        extractedCount: 0,
        extractedInvoices: [],
      });
    }
    if (incoming.length > 0) {
      setQueuedFiles((prev) => [...prev, ...incoming]);
    }
  };

  const extractSingleQueuedFile = async (
    qItem: QueuedBillFile
  ): Promise<QueuedBillFile> => {
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = reader.result as string;
          const base64 = result.includes(',') ? result.split(',')[1] : result;
          resolve(base64);
        };
        reader.onerror = () =>
          reject(new Error(`Failed to read ${qItem.file.name}`));
        reader.readAsDataURL(qItem.file);
      });

      const isImageFile = (qItem.file.type || '').startsWith('image/');
      const fullDataUrl = isImageFile
        ? `data:${qItem.file.type || 'image/jpeg'};base64,${base64Data}`
        : URL.createObjectURL(qItem.file);

      const fallbackVoucher: VoucherType =
        batchRole === 'supplier_sales' ? 'Sales' : 'Purchase';

      const response = await fetch('/api/invoices/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mimeType: qItem.file.type || 'application/pdf',
          data: base64Data,
          fileName: qItem.file.name,
          defaultVoucherType: fallbackVoucher,
          companyName: targetCompanyName.trim(),
          companyGstin: targetCompanyGstin.trim().toUpperCase(),
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(
          payload.error || `Extraction failed for ${qItem.file.name}`
        );
      }

      const rawList = Array.isArray(payload.invoices) ? payload.invoices : [];
      const mappedInvoices: TaxInvoice[] = rawList.map(
        (raw: any, idx: number) => {
          const invId = `inv-batch-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 6)}-${idx}`;
          const lineItems: InvoiceLineItem[] = Array.isArray(raw.lineItems)
            ? raw.lineItems.map((li: any, lIdx: number) => ({
                id: `${invId}-li-${lIdx}`,
                description: String(li.description || 'GOODS ITEM').trim(),
                hsnSac: String(li.hsnSac || '').trim(),
                gstRate: Number(li.gstRate ?? 18),
                quantity: Number(li.quantity ?? 1),
                unit: String(li.unit || 'PCS')
                  .trim()
                  .toUpperCase(),
                rateInclTax: Number(
                  li.rateInclTax ??
                    Number(
                      (
                        Number(li.rateExclTax || 0) *
                        (1 + Number(li.gstRate ?? 18) / 100)
                      ).toFixed(2)
                    )
                ),
                rateExclTax: Number(li.rateExclTax ?? 0),
                amount: Number(li.amount ?? 0),
                batchOrChassisNo: li.batchOrChassisNo
                  ? String(li.batchOrChassisNo)
                  : undefined,
              }))
            : [];

          const supplierName = String(raw.supplierName || 'Supplier Party');
          const supplierGstin = String(raw.supplierGstin || '').toUpperCase();
          const buyerName = String(raw.buyerName || 'Buyer Party');
          const buyerGstin = String(raw.buyerGstin || '').toUpperCase();

          const resolvedVoucherType = resolveVoucherTypeForCompany(
            raw.voucherType,
            supplierName,
            supplierGstin,
            buyerName,
            buyerGstin,
            targetCompanyName,
            targetCompanyGstin,
            batchRole
          );

          return {
            id: invId,
            invoiceNumber: String(raw.invoiceNumber || `INV-${idx + 1}`),
            invoiceDate: String(raw.invoiceDate || '2025-04-01'),
            voucherType: resolvedVoucherType,
            originalInvoiceNo: raw.originalInvoiceNo
              ? String(raw.originalInvoiceNo)
              : undefined,
            originalInvoiceDate: raw.originalInvoiceDate
              ? String(raw.originalInvoiceDate)
              : undefined,
            supplierName,
            supplierGstin,
            supplierState: String(raw.supplierState || ''),
            supplierStateCode: String(raw.supplierStateCode || ''),
            supplierAddress: String(raw.supplierAddress || ''),
            buyerName,
            buyerGstin,
            buyerState: String(raw.buyerState || ''),
            buyerStateCode: String(raw.buyerStateCode || ''),
            buyerAddress: String(raw.buyerAddress || ''),
            placeOfSupply: String(raw.placeOfSupply || raw.buyerState || ''),
            irn: String(raw.irn || '').replace(/[^a-zA-Z0-9]/g, ''),
            ackNo: String(raw.ackNo || ''),
            ackDate: String(raw.ackDate || ''),
            ewayBillNo: String(raw.ewayBillNo || ''),
            ewayBillDate: String(raw.ewayBillDate || ''),
            vehicleNo: String(raw.vehicleNo || ''),
            referenceNo: String(raw.referenceNo || ''),
            termsOfDelivery: String(raw.termsOfDelivery || ''),
            supplyType:
              raw.supplyType === 'Intra-State' ? 'Intra-State' : 'Inter-State',
            lineItems,
            taxableValue: Number(raw.taxableValue ?? 0),
            igstAmount: Number(raw.igstAmount ?? 0),
            cgstAmount: Number(raw.cgstAmount ?? 0),
            sgstAmount: Number(raw.sgstAmount ?? 0),
            freightAmount: Number(raw.freightAmount ?? 0),
            discountAmount: Number(raw.discountAmount ?? 0),
            tcsAmount: Number(raw.tcsAmount ?? 0),
            roundOff: Number(raw.roundOff ?? 0),
            totalAmount: Number(raw.totalAmount ?? 0),
            sourceFileName: qItem.file.name,
            sourcePageNumber: idx * 2 + 1,
            sourceImageUrl: isImageFile ? fullDataUrl : undefined,
            sourceMimeType: qItem.file.type || 'application/pdf',
            selected: true,
          };
        }
      );

      if (mappedInvoices.length === 0) {
        return {
          ...qItem,
          status: 'error',
          errorMessage: 'No valid GST invoices detected in this file.',
        };
      }

      return {
        ...qItem,
        status: 'done',
        extractedCount: mappedInvoices.length,
        extractedInvoices: mappedInvoices,
        previewUrl: fullDataUrl,
      };
    } catch (err: any) {
      return {
        ...qItem,
        status: 'error',
        errorMessage: err?.message || 'Failed to extract file',
      };
    }
  };

  const handleRunBatchExtraction = async () => {
    const pending = queuedFiles.filter(
      (f) => f.status === 'queued' || f.status === 'error'
    );
    if (pending.length === 0) return;

    setIsProcessingBatch(true);

    // Process up to 2 files concurrently for fast multi-file throughput
    const concurrency = 2;
    const queueIds = pending.map((p) => p.id);
    const updatedMap = new Map<string, QueuedBillFile>();

    let cursor = 0;
    const worker = async () => {
      while (cursor < queueIds.length) {
        const idx = cursor++;
        const targetId = queueIds[idx];
        const currentObj = queuedFiles.find((f) => f.id === targetId);
        if (!currentObj) continue;

        setQueuedFiles((prev) =>
          prev.map((item) =>
            item.id === targetId
              ? { ...item, status: 'extracting', errorMessage: undefined }
              : item
          )
        );

        const finishedObj = await extractSingleQueuedFile(currentObj);
        updatedMap.set(targetId, finishedObj);

        setQueuedFiles((prev) =>
          prev.map((item) => (item.id === targetId ? finishedObj : item))
        );
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, queueIds.length) }, () =>
        worker()
      )
    );

    setIsProcessingBatch(false);
  };

  const allExtractedInvoices = queuedFiles.flatMap((f) => f.extractedInvoices);

  const handleCommitExtractedBatch = () => {
    if (allExtractedInvoices.length === 0) return;
    onBatchComplete(allExtractedInvoices, replaceExisting, {
      companyName: targetCompanyName.trim(),
      companyGstin: targetCompanyGstin.trim().toUpperCase(),
      role: batchRole,
    });
    setQueuedFiles([]);
    onClose();
  };

  const handleCommitSpreadsheetRows = () => {
    const builtInvoices: TaxInvoice[] = quickRows.map((row, idx) => {
      const invId = `inv-quick-${Date.now()}-${idx}`;
      const taxableValue = Number(
        (Number(row.quantity || 1) * Number(row.rateExclTax || 0)).toFixed(2)
      );
      const totalTax = Number(
        ((taxableValue * Number(row.gstRate || 0)) / 100).toFixed(2)
      );
      const igstAmount = row.supplyType === 'Inter-State' ? totalTax : 0;
      const cgstAmount =
        row.supplyType === 'Intra-State' ? Number((totalTax / 2).toFixed(2)) : 0;
      const sgstAmount =
        row.supplyType === 'Intra-State' ? Number((totalTax / 2).toFixed(2)) : 0;

      const exactTotal = taxableValue + igstAmount + cgstAmount + sgstAmount;
      const roundedTotal = Math.round(exactTotal);
      const roundOff = Number((roundedTotal - exactTotal).toFixed(2));

      return {
        id: invId,
        invoiceNumber: row.invoiceNumber.trim() || `INV-${idx + 1}`,
        invoiceDate: row.invoiceDate || '2025-04-15',
        voucherType: row.voucherType,
        supplierName: row.supplierName.trim() || 'Supplier Party',
        supplierGstin: row.supplierGstin.trim().toUpperCase(),
        supplierState: row.supplierState.trim() || 'Delhi',
        supplierStateCode: row.supplierGstin.slice(0, 2) || '07',
        supplierAddress: row.supplierState.trim(),
        buyerName: row.buyerName.trim() || 'Buyer Party',
        buyerGstin: row.buyerGstin.trim().toUpperCase(),
        buyerState: row.buyerState.trim() || 'Maharashtra',
        buyerStateCode: row.buyerGstin.slice(0, 2) || '27',
        buyerAddress: row.buyerState.trim(),
        placeOfSupply: row.buyerState.trim() || 'Maharashtra',
        irn: '',
        ackNo: '',
        ackDate: '',
        ewayBillNo: '',
        ewayBillDate: '',
        vehicleNo: '',
        referenceNo: '',
        termsOfDelivery: '',
        supplyType: row.supplyType,
        lineItems: [
          {
            id: `${invId}-li-1`,
            description: row.itemDescription.trim() || 'GOODS ITEM',
            hsnSac: row.hsnSac.trim() || '84713010',
            gstRate: Number(row.gstRate || 18),
            quantity: Number(row.quantity || 1),
            unit: (row.unit || 'NOS').trim().toUpperCase(),
            rateExclTax: Number(row.rateExclTax || 0),
            rateInclTax: Number(
              (
                Number(row.rateExclTax || 0) *
                (1 + Number(row.gstRate || 0) / 100)
              ).toFixed(2)
            ),
            amount: taxableValue,
          },
        ],
        taxableValue,
        igstAmount,
        cgstAmount,
        sgstAmount,
        roundOff,
        totalAmount: roundedTotal,
        sourceFileName: 'Bulk Spreadsheet Entry',
        selected: true,
      };
    });

    onBatchComplete(builtInvoices, replaceExisting, {
      companyName: targetCompanyName.trim(),
      companyGstin: targetCompanyGstin.trim().toUpperCase(),
      role: batchRole,
    });
    onClose();
  };

  const handleLoadMultiCompanySampleRows = () => {
    const sampleCompany =
      targetCompanyName.trim() || 'Apex Industrial Solutions Pvt Ltd';
    const sampleGstin = targetCompanyGstin.trim() || '27AABCA1234F1Z5';
    setTargetCompanyName(sampleCompany);
    setTargetCompanyGstin(sampleGstin);

    setQuickRows([
      {
        id: `sample-row-1-${Date.now()}`,
        invoiceNumber: 'AIS/25-26/001',
        invoiceDate: '2025-04-10',
        voucherType: 'Purchase',
        supplierName: 'Bharat Heavy Electricals & Switchgear Ltd',
        supplierGstin: '07AAACB4321D1Z3',
        supplierState: 'Delhi',
        buyerName: sampleCompany,
        buyerGstin: sampleGstin,
        buyerState: 'Maharashtra',
        supplyType: 'Inter-State',
        itemDescription: '3-PHASE INDUSTRIAL SERVO STABILIZER 50KVA',
        hsnSac: '85044040',
        gstRate: 18,
        quantity: 4,
        unit: 'NOS',
        rateExclTax: 68500,
      },
      {
        id: `sample-row-2-${Date.now()}`,
        invoiceNumber: 'AIS/25-26/002',
        invoiceDate: '2025-04-18',
        voucherType: 'Purchase',
        supplierName: 'Kabra Cables & Conductors Pvt Ltd',
        supplierGstin: '27AAACK8821B1Z9',
        supplierState: 'Maharashtra',
        buyerName: sampleCompany,
        buyerGstin: sampleGstin,
        buyerState: 'Maharashtra',
        supplyType: 'Intra-State',
        itemDescription: 'ARMOURED COPPER POWER CABLE 4C X 25 SQMM',
        hsnSac: '85446090',
        gstRate: 18,
        quantity: 250,
        unit: 'MTR',
        rateExclTax: 480,
      },
      {
        id: `sample-row-3-${Date.now()}`,
        invoiceNumber: 'AIS/SALE/25-26/101',
        invoiceDate: '2025-04-22',
        voucherType: 'Sales',
        supplierName: sampleCompany,
        supplierGstin: sampleGstin,
        supplierState: 'Maharashtra',
        buyerName: 'Zenith Precision Manufacturing Co',
        buyerGstin: '24AAACZ9910L1Z2',
        buyerState: 'Gujarat',
        supplyType: 'Inter-State',
        itemDescription: '3-PHASE INDUSTRIAL SERVO STABILIZER 50KVA',
        hsnSac: '85044040',
        gstRate: 18,
        quantity: 2,
        unit: 'NOS',
        rateExclTax: 82000,
      },
    ]);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl max-w-6xl w-full overflow-hidden shadow-xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <div className="text-xs text-slate-500">
              Multi-Company Batch Processor · Any Industry · Any GST Bill Format
            </div>
            <h2 className="text-lg font-bold text-slate-900">
              Add Multiple GST Bills at Once (Bulk PDF / Image Queue &amp; Fast
              Grid)
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Target Company & Batch Settings Strip */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 grid grid-cols-1 md:grid-cols-12 gap-4 items-end shrink-0">
          <div className="md:col-span-4">
            <label className="block text-xs font-semibold text-slate-800 mb-1">
              Target Tally Company Name (Any Company)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={targetCompanyName}
                onChange={(e) => setTargetCompanyName(e.target.value)}
                list="company-presets-list"
                placeholder="Type any company name or leave blank for active Tally company"
                className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
              />
              <datalist id="company-presets-list">
                {companies
                  .filter((c) => c.tallyCompanyName)
                  .map((c) => (
                    <option key={c.id} value={c.tallyCompanyName}>
                      {c.name} {c.gstin ? `(${c.gstin})` : ''}
                    </option>
                  ))}
              </datalist>
            </div>
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-semibold text-slate-800 mb-1">
              Your Company GSTIN (Optional Auto-Detect)
            </label>
            <input
              type="text"
              value={targetCompanyGstin}
              onChange={(e) =>
                setTargetCompanyGstin(e.target.value.toUpperCase())
              }
              placeholder="e.g. 27AABCA1234F1Z5"
              className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-semibold text-slate-800 mb-1">
              Voucher Type Classification
            </label>
            <select
              value={batchRole}
              onChange={(e) =>
                setBatchRole(
                  e.target.value as
                    | 'auto_by_company'
                    | 'buyer_purchase'
                    | 'supplier_sales'
                )
              }
              className="w-full px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg"
            >
              <option value="auto_by_company">
                Auto-Detect (Seller=Sales, Buyer=Purchase)
              </option>
              <option value="buyer_purchase">Book All as Purchase</option>
              <option value="supplier_sales">Book All as Sales</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-800 py-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={replaceExisting}
                onChange={(e) => setReplaceExisting(e.target.checked)}
                className="rounded border-slate-300 text-slate-900"
              />
              <span>Start Fresh Batch (Replace Existing Bills)</span>
            </label>
          </div>
        </div>

        {/* Mode Tabs */}
        <div className="px-6 pt-3 border-b border-slate-200 flex items-center justify-between gap-4 bg-white shrink-0">
          <div className="flex items-center gap-6 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveTab('files')}
              className={`pb-3 border-b-2 inline-flex items-center gap-2 cursor-pointer ${
                activeTab === 'files'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Layers className="w-4 h-4" />
              <span>
                1. Bulk File Upload Queue (Multiple PDFs &amp; Images)
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('spreadsheet')}
              className={`pb-3 border-b-2 inline-flex items-center gap-2 cursor-pointer ${
                activeTab === 'spreadsheet'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Table2 className="w-4 h-4" />
              <span>
                2. Fast Multi-Bill Spreadsheet Entry ({quickRows.length} Bills)
              </span>
            </button>
          </div>

          <div className="pb-2 text-[11px] text-slate-500 hidden sm:block">
            Tip: Provide your Company Name or GSTIN above so Sales vs. Purchase
            is auto-detected per bill.
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {activeTab === 'files' ? (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,image/png,image/jpeg,image/webp"
                multiple
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    handleAddFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
                className="hidden"
              />

              {/* Multi-File Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (
                    e.dataTransfer.files &&
                    e.dataTransfer.files.length > 0
                  ) {
                    handleAddFiles(e.dataTransfer.files);
                  }
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-xl p-6 text-center transition-colors cursor-pointer ${
                  isDragging
                    ? 'border-emerald-600 bg-emerald-50/50'
                    : 'border-slate-300 hover:border-slate-400 bg-slate-50/60'
                }`}
              >
                <Upload className="w-8 h-8 text-slate-600 mx-auto mb-2" />
                <div className="text-sm font-bold text-slate-900">
                  Drop multiple GST Bill PDFs or Images here, or click to browse
                </div>
                <p className="text-xs text-slate-500 mt-1 max-w-xl mx-auto">
                  Select 5, 10, or 20+ PDF/Image files at once, or upload a
                  multi-page PDF containing multiple invoices from any company.
                  Gemini AI reads every file in parallel.
                </p>
              </div>

              {/* Queued Files Table */}
              {queuedFiles.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-slate-900">
                      Batch File Queue ({queuedFiles.length}{' '}
                      {queuedFiles.length === 1 ? 'File' : 'Files'} ·{' '}
                      {allExtractedInvoices.length} GST Bills Extracted)
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        disabled={isProcessingBatch}
                        onClick={() => setQueuedFiles([])}
                        className="text-xs text-red-600 hover:underline disabled:opacity-50 cursor-pointer"
                      >
                        Clear Queue
                      </button>
                      <button
                        type="button"
                        disabled={
                          isProcessingBatch ||
                          queuedFiles.every((f) => f.status === 'done')
                        }
                        onClick={handleRunBatchExtraction}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${
                            isProcessingBatch ? 'animate-spin' : ''
                          }`}
                        />
                        <span>
                          {isProcessingBatch
                            ? 'Extracting Batch with Gemini AI...'
                            : 'Run AI Extraction on Queued Files'}
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                          <th className="py-2 px-3">#</th>
                          <th className="py-2 px-3">File Name</th>
                          <th className="py-2 px-3">Type / Size</th>
                          <th className="py-2 px-3">Extraction Status</th>
                          <th className="py-2 px-3">Detected Parties / Bills</th>
                          <th className="py-2 px-3 text-right">Remove</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {queuedFiles.map((qf, idx) => (
                          <tr key={qf.id}>
                            <td className="py-2.5 px-3 font-mono text-slate-400">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-slate-900 flex items-center gap-2">
                              {qf.file.type.startsWith('image/') ? (
                                <FileImage className="w-4 h-4 text-slate-500 shrink-0" />
                              ) : (
                                <FileText className="w-4 h-4 text-slate-500 shrink-0" />
                              )}
                              <span className="truncate max-w-[240px]">
                                {qf.file.name}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-500">
                              {(qf.file.size / 1024).toFixed(1)} KB
                            </td>
                            <td className="py-2.5 px-3">
                              {qf.status === 'queued' && (
                                <span className="text-slate-600 font-medium">
                                  Queued — Ready to Extract
                                </span>
                              )}
                              {qf.status === 'extracting' && (
                                <span className="inline-flex items-center gap-1.5 text-slate-900 font-semibold">
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-700" />
                                  Reading with Gemini AI...
                                </span>
                              )}
                              {qf.status === 'done' && (
                                <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Extracted {qf.extractedCount}{' '}
                                  {qf.extractedCount === 1 ? 'Bill' : 'Bills'}
                                </span>
                              )}
                              {qf.status === 'error' && (
                                <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                                  <AlertCircle className="w-3.5 h-3.5" />
                                  {qf.errorMessage || 'Error'}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600">
                              {qf.extractedInvoices.length > 0 ? (
                                <div className="truncate max-w-[260px] font-mono text-[11px]">
                                  {qf.extractedInvoices
                                    .map(
                                      (inv) =>
                                        `${inv.invoiceNumber} (${inv.voucherType}: ${inv.supplierName} → ${inv.buyerName})`
                                    )
                                    .join(', ')}
                                </div>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                type="button"
                                disabled={qf.status === 'extracting'}
                                onClick={() =>
                                  setQueuedFiles((prev) =>
                                    prev.filter((item) => item.id !== qf.id)
                                  )
                                }
                                className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Tab 2: Fast Multi-Bill Spreadsheet Entry */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    Enter or Paste Multiple Bills for Any Company
                  </div>
                  <p className="text-xs text-slate-500">
                    Add as many invoice rows as you need at once. Each row
                    creates a balanced Tally Prime Inventory Voucher.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleLoadMultiCompanySampleRows}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      Load Sample Multi-Bill Batch (Apex Industrial Solutions)
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setQuickRows((prev) => [
                        ...prev,
                        createBlankQuickRow(
                          prev.length,
                          targetCompanyName,
                          targetCompanyGstin,
                          batchRole
                        ),
                      ])
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Another Bill Row</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <th className="py-2 px-2">Invoice No</th>
                      <th className="py-2 px-2">Date</th>
                      <th className="py-2 px-2">Type</th>
                      <th className="py-2 px-2">Supplier Name &amp; GSTIN</th>
                      <th className="py-2 px-2">Buyer Name &amp; GSTIN</th>
                      <th className="py-2 px-2">Supply</th>
                      <th className="py-2 px-2">Item &amp; HSN</th>
                      <th className="py-2 px-2 text-right">GST%</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-right">Taxable Rate</th>
                      <th className="py-2 px-2 w-8"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {quickRows.map((row, idx) => (
                      <tr key={row.id}>
                        <td className="p-1.5">
                          <input
                            type="text"
                            value={row.invoiceNumber}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, invoiceNumber: e.target.value }
                                    : r
                                )
                              )
                            }
                            className="w-28 px-2 py-1 text-xs font-mono border border-slate-200 rounded"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="date"
                            value={row.invoiceDate}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, invoiceDate: e.target.value }
                                    : r
                                )
                              )
                            }
                            className="w-28 px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                          />
                        </td>
                        <td className="p-1.5">
                          <select
                            value={row.voucherType}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        voucherType: e.target
                                          .value as VoucherType,
                                      }
                                    : r
                                )
                              )
                            }
                            className="px-1.5 py-1 text-xs border border-slate-200 rounded"
                          >
                            <option value="Purchase">Purchase</option>
                            <option value="Sales">Sales</option>
                            <option value="Debit Note">Debit Note</option>
                            <option value="Credit Note">Credit Note</option>
                          </select>
                        </td>
                        <td className="p-1.5 space-y-1">
                          <input
                            type="text"
                            value={row.supplierName}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, supplierName: e.target.value }
                                    : r
                                )
                              )
                            }
                            placeholder="Supplier Name"
                            className="w-36 px-2 py-1 text-xs border border-slate-200 rounded block"
                          />
                          <input
                            type="text"
                            value={row.supplierGstin}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        supplierGstin:
                                          e.target.value.toUpperCase(),
                                      }
                                    : r
                                )
                              )
                            }
                            placeholder="Supplier GSTIN"
                            className="w-36 px-2 py-0.5 text-[11px] font-mono border border-slate-200 rounded block"
                          />
                        </td>
                        <td className="p-1.5 space-y-1">
                          <input
                            type="text"
                            value={row.buyerName}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, buyerName: e.target.value }
                                    : r
                                )
                              )
                            }
                            placeholder="Buyer Name"
                            className="w-36 px-2 py-1 text-xs border border-slate-200 rounded block"
                          />
                          <input
                            type="text"
                            value={row.buyerGstin}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        buyerGstin:
                                          e.target.value.toUpperCase(),
                                      }
                                    : r
                                )
                              )
                            }
                            placeholder="Buyer GSTIN"
                            className="w-36 px-2 py-0.5 text-[11px] font-mono border border-slate-200 rounded block"
                          />
                        </td>
                        <td className="p-1.5">
                          <select
                            value={row.supplyType}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        supplyType: e.target
                                          .value as SupplyType,
                                      }
                                    : r
                                )
                              )
                            }
                            className="px-1.5 py-1 text-xs border border-slate-200 rounded"
                          >
                            <option value="Inter-State">IGST (Inter)</option>
                            <option value="Intra-State">CGST+SGST</option>
                          </select>
                        </td>
                        <td className="p-1.5 space-y-1">
                          <input
                            type="text"
                            value={row.itemDescription}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, itemDescription: e.target.value }
                                    : r
                                )
                              )
                            }
                            placeholder="Stock Item"
                            className="w-40 px-2 py-1 text-xs border border-slate-200 rounded block"
                          />
                          <input
                            type="text"
                            value={row.hsnSac}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, hsnSac: e.target.value }
                                    : r
                                )
                              )
                            }
                            placeholder="HSN Code"
                            className="w-40 px-2 py-0.5 text-[11px] font-mono border border-slate-200 rounded block"
                          />
                        </td>
                        <td className="p-1.5">
                          <select
                            value={row.gstRate}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, gstRate: Number(e.target.value) }
                                    : r
                                )
                              )
                            }
                            className="px-1 py-1 text-xs font-mono border border-slate-200 rounded"
                          >
                            <option value={0}>0%</option>
                            <option value={5}>5%</option>
                            <option value={12}>12%</option>
                            <option value={18}>18%</option>
                            <option value={28}>28%</option>
                          </select>
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            value={row.quantity}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? { ...r, quantity: Number(e.target.value) }
                                    : r
                                )
                              )
                            }
                            className="w-16 px-1.5 py-1 text-xs font-mono text-right border border-slate-200 rounded"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            value={row.rateExclTax}
                            onChange={(e) =>
                              setQuickRows((prev) =>
                                prev.map((r, i) =>
                                  i === idx
                                    ? {
                                        ...r,
                                        rateExclTax: Number(e.target.value),
                                      }
                                    : r
                                )
                              )
                            }
                            className="w-24 px-1.5 py-1 text-xs font-mono text-right border border-slate-200 rounded"
                          />
                        </td>
                        <td className="p-1 text-center">
                          <button
                            type="button"
                            disabled={quickRows.length <= 1}
                            onClick={() =>
                              setQuickRows((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="text-xs text-slate-600 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-slate-500" />
            <span>
              Target Tally XML Company:{' '}
              <strong className="text-slate-900 font-mono">
                {targetCompanyName.trim() ||
                  'Any Open Tally Company (Universal)'}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              Cancel
            </button>

            {activeTab === 'files' ? (
              allExtractedInvoices.length > 0 &&
              queuedFiles.every(
                (f) => f.status === 'done' || f.status === 'error'
              ) ? (
                <button
                  type="button"
                  onClick={handleCommitExtractedBatch}
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    Import {allExtractedInvoices.length} Extracted Bills to
                    Register
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={queuedFiles.length === 0 || isProcessingBatch}
                  onClick={handleRunBatchExtraction}
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      isProcessingBatch ? 'animate-spin' : ''
                    }`}
                  />
                  <span>
                    {isProcessingBatch
                      ? 'Extracting Files...'
                      : `Extract All ${queuedFiles.length || ''} Queued Files`}
                  </span>
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={handleCommitSpreadsheetRows}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  Add {quickRows.length} Bills to Register &amp; Generate Tally
                  XML
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
