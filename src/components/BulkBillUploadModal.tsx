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
  Layers,
  Table2,
  Sparkles,
  FolderUp,
  FileSpreadsheet,
  Download,
  Check,
} from 'lucide-react';
import {
  TaxInvoice,
  VoucherType,
  SupplyType,
  InvoiceLineItem,
  CompanyProfile,
  TallyLedgerConfig,
} from '../types/tally';
import { generateTallyPrimeXml } from '../utils/tallyXmlGenerator';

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
  inlineMode?: boolean;
  onClose: () => void;
  companies: CompanyProfile[];
  activeCompanyId: string;
  currentCompanyName: string;
  currentCompanyGstin: string;
  defaultRole: 'auto_by_company' | 'buyer_purchase' | 'supplier_sales';
  tallyConfig?: TallyLedgerConfig;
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
  if (
    roleMode === 'buyer_purchase' &&
    !targetCompanyGstin &&
    !targetCompanyName
  ) {
    return 'Purchase';
  }

  if (
    roleMode === 'auto_by_company' ||
    targetCompanyGstin ||
    targetCompanyName
  ) {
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
    supplierGstin: isSales
      ? targetCompanyGstin || '07AABCU9603R1ZM'
      : '27AAACR5055K1Z7',
    supplierState: isSales ? 'Delhi' : 'Maharashtra',
    buyerName: !isSales
      ? targetCompanyName || 'Your Company Pvt Ltd'
      : 'Customer Trading Co',
    buyerGstin: !isSales
      ? targetCompanyGstin || '07AABCU9603R1ZM'
      : '09AAACP1234F1Z2',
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

const SAMPLE_CSV_TEXT = `Invoice No,Invoice Date,Voucher Type,Supplier Name,Supplier GSTIN,Supplier State,Buyer Name,Buyer GSTIN,Buyer State,Supply Type,Item Description,HSN Code,GST Rate,Quantity,Unit,Taxable Rate
PUR/25-26/401,2025-04-05,Purchase,Shree Krishna Steel Rolling Mills,27AAACS8912B1Z4,Maharashtra,Apex Industrial Solutions Pvt Ltd,27AABCA1234F1Z5,Maharashtra,Intra-State,COLD ROLLED STEEL COIL 2MM,72091600,18,12,MTS,54000
PUR/25-26/402,2025-04-09,Purchase,Hindustan Copper & Alloys Ltd,08AAACH1120E1Z1,Rajasthan,Apex Industrial Solutions Pvt Ltd,27AABCA1234F1Z5,Maharashtra,Inter-State,ELECTROLYTIC COPPER BUSBAR,74071020,18,450,KGS,820
PUR/25-26/403,2025-04-12,Purchase,Precision Bearings India Pvt Ltd,24AAACP5543K1Z8,Gujarat,Apex Industrial Solutions Pvt Ltd,27AABCA1234F1Z5,Maharashtra,Inter-State,HEAVY DUTY SPHERICAL ROLLER BEARING,84823000,18,30,NOS,4650
SAL/25-26/901,2025-04-16,Sales,Apex Industrial Solutions Pvt Ltd,27AABCA1234F1Z5,Maharashtra,Reliance Infrastructure Projects,27AAACR5055K1Z7,Maharashtra,Intra-State,INDUSTRIAL POWER CONTROL PANEL 250KVA,85371000,18,2,NOS,485000
SAL/25-26/902,2025-04-19,Sales,Apex Industrial Solutions Pvt Ltd,27AABCA1234F1Z5,Maharashtra,Northern Grid Power Corp,07AAACN3312M1Z9,Delhi,Inter-State,3-PHASE SERVO VOLTAGE STABILIZER 100KVA,85044040,18,5,NOS,125000`;

function parseCsvOrTsvTextToInvoices(
  rawText: string,
  targetCompanyName: string,
  targetCompanyGstin: string,
  batchRole: 'auto_by_company' | 'buyer_purchase' | 'supplier_sales'
): TaxInvoice[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const delimiter = lines[0].includes('\t') ? '\t' : ',';
  const splitLine = (line: string): string[] => {
    if (delimiter === '\t') return line.split('\t').map((c) => c.trim());
    const result: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  };

  const headers = splitLine(lines[0]).map((h) =>
    h.toLowerCase().replace(/[^a-z0-9]/g, '')
  );

  const findCol = (candidates: string[], fallbackIdx: number): number => {
    const idx = headers.findIndex((h) =>
      candidates.some((cand) => h.includes(cand))
    );
    return idx >= 0 ? idx : fallbackIdx;
  };

  const colInvNo = findCol(['invoiceno', 'invno', 'billno', 'voucherno'], 0);
  const colDate = findCol(['invoicedate', 'date', 'billdate'], 1);
  const colType = findCol(['vouchertype', 'type', 'entrytype'], 2);
  const colSupName = findCol(['suppliername', 'sellername', 'vendor', 'partyname'], 3);
  const colSupGstin = findCol(['suppliergstin', 'sellergstin', 'vendorgstin', 'partygstin'], 4);
  const colSupState = findCol(['supplierstate', 'sellerstate'], 5);
  const colBuyName = findCol(['buyername', 'customername', 'consignee'], 6);
  const colBuyGstin = findCol(['buyergstin', 'customergstin'], 7);
  const colBuyState = findCol(['buyerstate', 'customerstate', 'placeofsupply'], 8);
  const colSupply = findCol(['supplytype', 'interintra'], 9);
  const colItem = findCol(['itemdescription', 'description', 'stockitem', 'item'], 10);
  const colHsn = findCol(['hsncode', 'hsn', 'sac'], 11);
  const colGst = findCol(['gstrate', 'taxrate', 'gst'], 12);
  const colQty = findCol(['quantity', 'qty'], 13);
  const colUnit = findCol(['unit', 'uom'], 14);
  const colRate = findCol(['taxablerate', 'rate', 'price'], 15);

  const invoiceMap = new Map<string, TaxInvoice>();

  for (let r = 1; r < lines.length; r++) {
    const cols = splitLine(lines[r]);
    if (cols.length < 3) continue;

    const invNo = (cols[colInvNo] || `BULK-INV-${r}`).trim();
    const invDate = (cols[colDate] || '2025-04-15').trim();
    const rawType = (cols[colType] || '').trim();
    const supplierName = (cols[colSupName] || 'Supplier Party').trim();
    const supplierGstin = (cols[colSupGstin] || '').trim().toUpperCase();
    const supplierState = (cols[colSupState] || 'Maharashtra').trim();
    const buyerName = (
      cols[colBuyName] ||
      targetCompanyName ||
      'Buyer Party'
    ).trim();
    const buyerGstin = (cols[colBuyGstin] || targetCompanyGstin || '')
      .trim()
      .toUpperCase();
    const buyerState = (cols[colBuyState] || 'Maharashtra').trim();
    const rawSupply = (cols[colSupply] || '').trim();

    const itemDesc = (cols[colItem] || 'COMMERCIAL GOODS').trim();
    const hsnSac = (cols[colHsn] || '84713010').trim();
    const gstRate = Number(cols[colGst] ?? 18) || 18;
    const qty = Number(cols[colQty] ?? 1) || 1;
    const unit = (cols[colUnit] || 'NOS').trim().toUpperCase();
    const rateExcl = Number(cols[colRate] ?? 1000) || 0;
    const lineAmount = Number((qty * rateExcl).toFixed(2));
    const rateIncl = Number((rateExcl * (1 + gstRate / 100)).toFixed(2));

    const supplyType: SupplyType =
      rawSupply.toLowerCase().includes('intra') ||
      (supplierState &&
        buyerState &&
        supplierState.toLowerCase() === buyerState.toLowerCase()) ||
      (supplierGstin.length >= 2 &&
        buyerGstin.length >= 2 &&
        supplierGstin.slice(0, 2) === buyerGstin.slice(0, 2))
        ? 'Intra-State'
        : 'Inter-State';

    const voucherType = resolveVoucherTypeForCompany(
      rawType,
      supplierName,
      supplierGstin,
      buyerName,
      buyerGstin,
      targetCompanyName,
      targetCompanyGstin,
      batchRole
    );

    const existing = invoiceMap.get(invNo);
    const lineItemObj: InvoiceLineItem = {
      id: `csv-li-${Date.now()}-${r}`,
      description: itemDesc,
      hsnSac,
      gstRate,
      quantity: qty,
      unit,
      rateExclTax: rateExcl,
      rateInclTax: rateIncl,
      amount: lineAmount,
    };

    if (existing) {
      existing.lineItems.push(lineItemObj);
    } else {
      invoiceMap.set(invNo, {
        id: `inv-csv-${Date.now()}-${r}`,
        invoiceNumber: invNo,
        invoiceDate: invDate,
        voucherType,
        supplierName,
        supplierGstin,
        supplierState,
        supplierStateCode: supplierGstin.slice(0, 2) || '27',
        supplierAddress: supplierState,
        buyerName,
        buyerGstin,
        buyerState,
        buyerStateCode: buyerGstin.slice(0, 2) || '27',
        buyerAddress: buyerState,
        placeOfSupply: buyerState,
        irn: '',
        ackNo: '',
        ackDate: '',
        ewayBillNo: '',
        ewayBillDate: '',
        vehicleNo: '',
        referenceNo: '',
        termsOfDelivery: '',
        supplyType,
        lineItems: [lineItemObj],
        taxableValue: 0,
        igstAmount: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        roundOff: 0,
        totalAmount: 0,
        sourceFileName: 'Bulk CSV / Excel Import',
        selected: true,
      });
    }
  }

  // Finalize totals for each grouped invoice
  const results: TaxInvoice[] = [];
  for (const inv of invoiceMap.values()) {
    const taxableValue = Number(
      inv.lineItems.reduce((sum, li) => sum + li.amount, 0).toFixed(2)
    );
    const totalTaxRaw = inv.lineItems.reduce(
      (sum, li) => sum + (li.amount * li.gstRate) / 100,
      0
    );
    const igstAmount =
      inv.supplyType === 'Inter-State' ? Number(totalTaxRaw.toFixed(2)) : 0;
    const cgstAmount =
      inv.supplyType === 'Intra-State'
        ? Number((totalTaxRaw / 2).toFixed(2))
        : 0;
    const sgstAmount =
      inv.supplyType === 'Intra-State'
        ? Number((totalTaxRaw / 2).toFixed(2))
        : 0;
    const exactSum = Number(
      (taxableValue + igstAmount + cgstAmount + sgstAmount).toFixed(2)
    );
    const roundedTotal = Math.round(exactSum);
    const roundOff = Number((roundedTotal - exactSum).toFixed(2));

    results.push({
      ...inv,
      taxableValue,
      igstAmount,
      cgstAmount,
      sgstAmount,
      roundOff,
      totalAmount: roundedTotal,
    });
  }

  return results;
}

export default function BulkBillUploadModal({
  isOpen,
  inlineMode = false,
  onClose,
  companies,
  currentCompanyName,
  currentCompanyGstin,
  defaultRole,
  tallyConfig,
  onBatchComplete,
}: BulkBillUploadModalProps) {
  const [activeTab, setActiveTab] = useState<'files' | 'csv' | 'spreadsheet'>(
    'files'
  );
  const [queuedFiles, setQueuedFiles] = useState<QueuedBillFile[]>([]);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isProcessingBatch, setIsProcessingBatch] = useState<boolean>(false);
  const [autoExtractOnDrop, setAutoExtractOnDrop] = useState<boolean>(true);
  const [replaceExisting, setReplaceExisting] = useState<boolean>(true);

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

  // Bulk CSV / Excel Paste State
  const [csvText, setCsvText] = useState<string>(SAMPLE_CSV_TEXT);
  const csvFileInputRef = useRef<HTMLInputElement | null>(null);

  // Quick Spreadsheet Multi-Bill Entry State
  const [quickRows, setQuickRows] = useState<QuickDraftBillRow[]>(() => [
    createBlankQuickRow(0, currentCompanyName, currentCompanyGstin, defaultRole),
    createBlankQuickRow(1, currentCompanyName, currentCompanyGstin, defaultRole),
    createBlankQuickRow(2, currentCompanyName, currentCompanyGstin, defaultRole),
  ]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen && !inlineMode) return null;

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

  const runExtractionOnQueueItems = async (itemsToProcess: QueuedBillFile[]) => {
    if (itemsToProcess.length === 0) return;
    setIsProcessingBatch(true);

    // Process up to 3 files concurrently for high-speed bulk throughput
    const concurrency = 3;
    let cursor = 0;

    const worker = async () => {
      while (cursor < itemsToProcess.length) {
        const idx = cursor++;
        const currentObj = itemsToProcess[idx];
        if (!currentObj) continue;

        setQueuedFiles((prev) =>
          prev.map((item) =>
            item.id === currentObj.id
              ? { ...item, status: 'extracting', errorMessage: undefined }
              : item
          )
        );

        const finishedObj = await extractSingleQueuedFile(currentObj);

        setQueuedFiles((prev) =>
          prev.map((item) => (item.id === currentObj.id ? finishedObj : item))
        );
      }
    };

    await Promise.all(
      Array.from(
        { length: Math.min(concurrency, itemsToProcess.length) },
        () => worker()
      )
    );

    setIsProcessingBatch(false);
  };

  const handleAddFiles = (fileList: FileList | File[]) => {
    const incoming: QueuedBillFile[] = [];
    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      const lowerName = f.name.toLowerCase();
      const isPdf =
        f.type === 'application/pdf' || lowerName.endsWith('.pdf');
      const isImg =
        f.type.startsWith('image/') ||
        lowerName.endsWith('.jpg') ||
        lowerName.endsWith('.jpeg') ||
        lowerName.endsWith('.png') ||
        lowerName.endsWith('.webp');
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
      if (autoExtractOnDrop) {
        runExtractionOnQueueItems(incoming);
      }
    }
  };

  const handleRunBatchExtraction = async () => {
    const pending = queuedFiles.filter(
      (f) => f.status === 'queued' || f.status === 'error'
    );
    await runExtractionOnQueueItems(pending);
  };

  const allExtractedInvoices = queuedFiles.flatMap((f) => f.extractedInvoices);
  const completedFilesCount = queuedFiles.filter(
    (f) => f.status === 'done'
  ).length;
  const progressPercent =
    queuedFiles.length > 0
      ? Math.round((completedFilesCount / queuedFiles.length) * 100)
      : 0;

  const parsedCsvInvoices = parseCsvOrTsvTextToInvoices(
    csvText,
    targetCompanyName,
    targetCompanyGstin,
    batchRole
  );

  const handleDirectDownloadXmlForList = (list: TaxInvoice[]) => {
    if (!tallyConfig || list.length === 0) return;
    const effectiveConfig: TallyLedgerConfig = {
      ...tallyConfig,
      companyName: targetCompanyName.trim() || tallyConfig.companyName,
      companyGstin:
        targetCompanyGstin.trim().toUpperCase() || tallyConfig.companyGstin,
      defaultRole: batchRole,
    };
    const xmlContent = generateTallyPrimeXml(list, effectiveConfig, 'combined');
    const blob = new Blob([xmlContent], {
      type: 'application/xml;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const companySlug = effectiveConfig.companyName.trim()
      ? `${effectiveConfig.companyName.trim().replace(/[^a-zA-Z0-9_-]/g, '_')}_`
      : '';
    a.href = url;
    a.download = `TallyPrime_Bulk_${companySlug}${list.length}_Vouchers.xml`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadSampleCsvTemplate = () => {
    const blob = new Blob([SAMPLE_CSV_TEXT], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'TallyBridge_Bulk_Bills_Template.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCommitExtractedBatch = (alsoDownloadXml = false) => {
    if (allExtractedInvoices.length === 0) return;
    if (alsoDownloadXml) {
      handleDirectDownloadXmlForList(allExtractedInvoices);
    }
    onBatchComplete(allExtractedInvoices, replaceExisting, {
      companyName: targetCompanyName.trim(),
      companyGstin: targetCompanyGstin.trim().toUpperCase(),
      role: batchRole,
    });
    setQueuedFiles([]);
    if (!inlineMode) onClose();
  };

  const handleCommitCsvBatch = (alsoDownloadXml = false) => {
    if (parsedCsvInvoices.length === 0) return;
    if (alsoDownloadXml) {
      handleDirectDownloadXmlForList(parsedCsvInvoices);
    }
    onBatchComplete(parsedCsvInvoices, replaceExisting, {
      companyName: targetCompanyName.trim(),
      companyGstin: targetCompanyGstin.trim().toUpperCase(),
      role: batchRole,
    });
    if (!inlineMode) onClose();
  };

  const buildSpreadsheetInvoices = (): TaxInvoice[] => {
    return quickRows.map((row, idx) => {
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
  };

  const handleCommitSpreadsheetRows = (alsoDownloadXml = false) => {
    const builtInvoices = buildSpreadsheetInvoices();
    if (alsoDownloadXml) {
      handleDirectDownloadXmlForList(builtInvoices);
    }
    onBatchComplete(builtInvoices, replaceExisting, {
      companyName: targetCompanyName.trim(),
      companyGstin: targetCompanyGstin.trim().toUpperCase(),
      role: batchRole,
    });
    if (!inlineMode) onClose();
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

  const innerContent = (
    <div
      className={
        inlineMode
          ? 'apple-card overflow-hidden flex flex-col'
          : 'bg-white/95 backdrop-blur-2xl border border-black/[0.08] rounded-[24px] max-w-6xl w-full overflow-hidden shadow-[0_24px_60px_-15px_rgba(0,0,0,0.2)] flex flex-col max-h-[92vh]'
      }
    >
      {/* Header */}
      <div className="px-6 py-4 border-b border-black/[0.06] flex items-center justify-between gap-4 shrink-0">
        <div>
          <div className="text-xs text-[#6E6E73]">
            Bulk Bill Upload Studio · Parallel Gemini AI OCR · Folder Upload ·
            CSV / Excel Paste
          </div>
          <h2 className="text-lg font-semibold text-[#1D1D1F]">
            Bulk Upload Purchase &amp; Sales Bills to Tally Prime XML
          </h2>
        </div>

        {!inlineMode && (
          <button
            type="button"
            onClick={onClose}
            className="apple-btn-secondary p-2 text-[#6E6E73] hover:text-[#1D1D1F] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Target Company & Batch Settings Strip */}
      <div className="px-6 py-4 bg-[#F5F5F7]/80 border-b border-black/[0.06] grid grid-cols-1 md:grid-cols-12 gap-4 items-end shrink-0">
        <div className="md:col-span-4">
          <label className="block text-xs font-medium text-[#1D1D1F] mb-1">
            Target Tally Company Name (Any Company)
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={targetCompanyName}
              onChange={(e) => setTargetCompanyName(e.target.value)}
              list="company-presets-list"
              placeholder="Type any company name or leave blank for active Tally company"
              className="apple-input w-full px-3 py-1.5 text-xs bg-white"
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
          <label className="block text-xs font-medium text-[#1D1D1F] mb-1">
            Your Company GSTIN (Optional Auto-Detect)
          </label>
          <input
            type="text"
            value={targetCompanyGstin}
            onChange={(e) =>
              setTargetCompanyGstin(e.target.value.toUpperCase())
            }
            placeholder="e.g. 27AABCA1234F1Z5"
            className="apple-input w-full px-3 py-1.5 text-xs font-mono bg-white"
          />
        </div>

        <div className="md:col-span-3">
          <label className="block text-xs font-medium text-[#1D1D1F] mb-1">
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
            className="apple-input w-full px-2.5 py-1.5 text-xs font-medium bg-white"
          >
            <option value="auto_by_company">
              Auto-Detect (Seller=Sales, Buyer=Purchase)
            </option>
            <option value="buyer_purchase">Book All as Purchase</option>
            <option value="supplier_sales">Book All as Sales</option>
          </select>
        </div>

        <div className="md:col-span-2">
          <label className="flex items-center gap-2 text-xs font-medium text-[#1D1D1F] py-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
              className="rounded"
            />
            <span>Start Fresh Batch</span>
          </label>
        </div>
      </div>

      {/* Mode Segmented Switcher */}
      <div className="px-6 py-3 border-b border-black/[0.06] flex flex-wrap items-center justify-between gap-4 bg-white shrink-0">
        <div className="apple-segmented inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('files')}
            className={`px-3.5 py-1.5 text-xs inline-flex items-center gap-2 transition-all cursor-pointer ${
              activeTab === 'files'
                ? 'apple-segment-active font-medium'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>
              1. Bulk Files &amp; Folder Queue ({queuedFiles.length} Files)
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('csv')}
            className={`px-3.5 py-1.5 text-xs inline-flex items-center gap-2 transition-all cursor-pointer ${
              activeTab === 'csv'
                ? 'apple-segment-active font-medium'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>
              2. Bulk CSV / Excel Import ({parsedCsvInvoices.length} Bills)
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('spreadsheet')}
            className={`px-3.5 py-1.5 text-xs inline-flex items-center gap-2 transition-all cursor-pointer ${
              activeTab === 'spreadsheet'
                ? 'apple-segment-active font-medium'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            <Table2 className="w-3.5 h-3.5" />
            <span>3. Multi-Bill Spreadsheet ({quickRows.length} Rows)</span>
          </button>
        </div>

        <label className="inline-flex items-center gap-1.5 text-xs text-[#6E6E73] cursor-pointer">
          <input
            type="checkbox"
            checked={autoExtractOnDrop}
            onChange={(e) => setAutoExtractOnDrop(e.target.checked)}
            className="rounded"
          />
          <span>Auto-extract immediately when files are dropped</span>
        </label>
      </div>

      {/* Body */}
      <div className="p-6 overflow-y-auto flex-1 space-y-5">
        {activeTab === 'files' && (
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
            <input
              ref={folderInputRef}
              type="file"
              {...({ webkitdirectory: '', directory: '' } as any)}
              multiple
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  handleAddFiles(e.target.files);
                  e.target.value = '';
                }
              }}
              className="hidden"
            />

            {/* Multi-File & Folder Dropzone */}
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
              className={`border-2 border-dashed rounded-2xl p-6 text-center transition-all ${
                isDragging
                  ? 'border-[#0071E3] bg-[#0071E3]/[0.04]'
                  : 'border-black/[0.12] hover:border-[#0071E3]/60 bg-[#F5F5F7]/70'
              }`}
            >
              <div className="w-11 h-11 rounded-2xl bg-[#0071E3]/10 text-[#0071E3] flex items-center justify-center mx-auto mb-3">
                <Upload className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold text-[#1D1D1F]">
                Drop 10, 20, or 50+ Purchase &amp; Sales Bill PDFs or Photos Here
              </div>
              <p className="text-xs text-[#6E6E73] mt-1 max-w-xl mx-auto">
                Upload individual PDF/Image bills, a multi-page PDF containing
                dozens of invoices, or an entire folder of monthly GST bills.
                Gemini AI extracts all bills in parallel.
              </p>

              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="apple-btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Select Multiple Bill Files (PDF / JPG / PNG)</span>
                </button>

                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="apple-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  <FolderUp className="w-3.5 h-3.5 text-[#0071E3]" />
                  <span>Upload Entire Folder of Bills</span>
                </button>
              </div>
            </div>

            {/* Queued Files Progress & Table */}
            {queuedFiles.length > 0 && (
              <div className="space-y-3">
                {/* Batch Progress Bar */}
                <div className="apple-subcard p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[#1D1D1F]">
                      Bulk Extraction Queue: {completedFilesCount} /{' '}
                      {queuedFiles.length}{' '}
                      {queuedFiles.length === 1 ? 'File' : 'Files'} Completed ·{' '}
                      <span className="text-[#1D8348]">
                        {allExtractedInvoices.length} GST Bills Ready for Tally
                        XML
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        disabled={isProcessingBatch}
                        onClick={() => setQueuedFiles([])}
                        className="text-xs text-[#FF3B30] hover:underline disabled:opacity-50 cursor-pointer"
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
                        className="apple-btn-dark inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium disabled:opacity-40 cursor-pointer"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${
                            isProcessingBatch ? 'animate-spin' : ''
                          }`}
                        />
                        <span>
                          {isProcessingBatch
                            ? 'Extracting in Parallel...'
                            : 'Extract Pending / Failed Files'}
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="w-full h-2 bg-black/[0.06] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0071E3] transition-all duration-300"
                      style={{ width: `${progressPercent}%` }}
                    />
                  </div>
                </div>

                <div className="border border-black/[0.06] rounded-2xl overflow-hidden bg-white">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F5F5F7] border-b border-black/[0.06] text-[11px] font-medium text-[#6E6E73]">
                        <th className="py-2.5 px-3">#</th>
                        <th className="py-2.5 px-3">File Name</th>
                        <th className="py-2.5 px-3">Size</th>
                        <th className="py-2.5 px-3">Extraction Status</th>
                        <th className="py-2.5 px-3">
                          Extracted Vouchers &amp; Parties
                        </th>
                        <th className="py-2.5 px-3 text-right">Remove</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05]">
                      {queuedFiles.map((qf, idx) => (
                        <tr key={qf.id}>
                          <td className="py-2.5 px-3 font-mono text-[#86868B]">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-[#1D1D1F] flex items-center gap-2">
                            {qf.file.type.startsWith('image/') ? (
                              <FileImage className="w-4 h-4 text-[#0071E3] shrink-0" />
                            ) : (
                              <FileText className="w-4 h-4 text-[#0071E3] shrink-0" />
                            )}
                            <span className="truncate max-w-[240px]">
                              {qf.file.name}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[#6E6E73]">
                            {(qf.file.size / 1024).toFixed(1)} KB
                          </td>
                          <td className="py-2.5 px-3">
                            {qf.status === 'queued' && (
                              <span className="text-[#6E6E73] font-medium">
                                Queued — Waiting
                              </span>
                            )}
                            {qf.status === 'extracting' && (
                              <span className="inline-flex items-center gap-1.5 text-[#0071E3] font-semibold">
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                Extracting Bill...
                              </span>
                            )}
                            {qf.status === 'done' && (
                              <span className="inline-flex items-center gap-1 text-[#1D8348] font-semibold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Extracted {qf.extractedCount}{' '}
                                {qf.extractedCount === 1 ? 'Bill' : 'Bills'}
                              </span>
                            )}
                            {qf.status === 'error' && (
                              <span className="inline-flex items-center gap-1 text-[#FF3B30] font-medium">
                                <AlertCircle className="w-3.5 h-3.5" />
                                {qf.errorMessage || 'Error'}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-[#6E6E73]">
                            {qf.extractedInvoices.length > 0 ? (
                              <div className="truncate max-w-[300px] font-mono text-[11px]">
                                {qf.extractedInvoices
                                  .map(
                                    (inv) =>
                                      `${inv.invoiceNumber} (${inv.voucherType}: ₹${inv.totalAmount.toLocaleString('en-IN')})`
                                  )
                                  .join(' · ')}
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
                              className="p-1 text-[#86868B] hover:text-[#FF3B30] disabled:opacity-30 cursor-pointer"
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
        )}

        {activeTab === 'csv' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#1D1D1F]">
                  Bulk Import from CSV / Excel or Copy-Paste Rows
                </div>
                <p className="text-xs text-[#6E6E73]">
                  Upload a `.csv` file or paste rows directly from Excel /
                  Google Sheets. Rows sharing the same Invoice Number are
                  automatically grouped into a multi-item Tally voucher.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={csvFileInputRef}
                  type="file"
                  accept=".csv,.tsv,.txt"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      setCsvText(String(reader.result || ''));
                    };
                    reader.readAsText(file);
                    e.target.value = '';
                  }}
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => csvFileInputRef.current?.click()}
                  className="apple-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload .CSV File</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadSampleCsvTemplate}
                  className="apple-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download CSV Template</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCsvText(SAMPLE_CSV_TEXT)}
                  className="apple-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#0071E3]" />
                  <span>Load Sample 5-Bill CSV</span>
                </button>
              </div>
            </div>

            <textarea
              rows={7}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Paste comma-separated (CSV) or tab-separated (Excel) bill rows here..."
              className="apple-input w-full p-3 text-xs font-mono leading-relaxed"
            />

            {/* Live Parsed Preview */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#1D1D1F]">
                  Live Parsed Bills Preview ({parsedCsvInvoices.length}{' '}
                  {parsedCsvInvoices.length === 1 ? 'Voucher' : 'Vouchers'}{' '}
                  Ready)
                </span>
                <span className="font-mono text-[#1D8348] font-medium">
                  Total Batch Value: ₹
                  {parsedCsvInvoices
                    .reduce((s, i) => s + i.totalAmount, 0)
                    .toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>

              <div className="border border-black/[0.06] rounded-2xl overflow-x-auto bg-white max-h-56">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F5F5F7] border-b border-black/[0.06] text-[11px] font-medium text-[#6E6E73]">
                      <th className="py-2 px-3">Invoice No</th>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Voucher Type</th>
                      <th className="py-2 px-3">Seller &rarr; Buyer</th>
                      <th className="py-2 px-3">Stock Items</th>
                      <th className="py-2 px-3 text-right">Taxable</th>
                      <th className="py-2 px-3 text-right">GST</th>
                      <th className="py-2 px-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {parsedCsvInvoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="py-2 px-3 font-mono font-semibold text-[#1D1D1F]">
                          {inv.invoiceNumber}
                        </td>
                        <td className="py-2 px-3 font-mono text-[#6E6E73]">
                          {inv.invoiceDate}
                        </td>
                        <td className="py-2 px-3 font-medium text-[#0071E3]">
                          {inv.voucherType} ({inv.supplyType})
                        </td>
                        <td className="py-2 px-3 truncate max-w-[220px]">
                          {inv.supplierName} &rarr; {inv.buyerName}
                        </td>
                        <td className="py-2 px-3 font-mono text-[#6E6E73]">
                          {inv.lineItems.length}{' '}
                          {inv.lineItems.length === 1 ? 'Item' : 'Items'} (
                          {inv.lineItems[0]?.description})
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {inv.taxableValue.toLocaleString('en-IN')}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {(
                            inv.igstAmount +
                            inv.cgstAmount +
                            inv.sgstAmount
                          ).toLocaleString('en-IN')}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-[#1D8348]">
                          ₹{inv.totalAmount.toLocaleString('en-IN')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'spreadsheet' && (
          /* Tab 3: Fast Multi-Bill Spreadsheet Entry */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#1D1D1F]">
                  Enter Multiple Bills Side-by-Side for Any Company
                </div>
                <p className="text-xs text-[#6E6E73]">
                  Add as many invoice rows as you need at once. Each row creates
                  a balanced Tally Prime Inventory Voucher.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleLoadMultiCompanySampleRows}
                  className="apple-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#0071E3]" />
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
                  className="apple-btn-primary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Another Bill Row</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto border border-black/[0.06] rounded-2xl bg-white">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F5F5F7] border-b border-black/[0.06] text-[11px] font-medium text-[#6E6E73]">
                    <th className="py-2.5 px-2">Invoice No</th>
                    <th className="py-2.5 px-2">Date</th>
                    <th className="py-2.5 px-2">Type</th>
                    <th className="py-2.5 px-2">Supplier Name &amp; GSTIN</th>
                    <th className="py-2.5 px-2">Buyer Name &amp; GSTIN</th>
                    <th className="py-2.5 px-2">Supply</th>
                    <th className="py-2.5 px-2">Item &amp; HSN</th>
                    <th className="py-2.5 px-2 text-right">GST%</th>
                    <th className="py-2.5 px-2 text-right">Qty</th>
                    <th className="py-2.5 px-2 text-right">Taxable Rate</th>
                    <th className="py-2.5 px-2 w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/[0.05]">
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
                          className="apple-input w-28 px-2 py-1 text-xs font-mono"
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
                          className="apple-input w-28 px-1.5 py-1 text-xs font-mono"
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
                          className="apple-input px-1.5 py-1 text-xs"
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
                          className="apple-input w-36 px-2 py-1 text-xs block"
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
                          className="apple-input w-36 px-2 py-0.5 text-[11px] font-mono block"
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
                          className="apple-input w-36 px-2 py-1 text-xs block"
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
                                      buyerGstin: e.target.value.toUpperCase(),
                                    }
                                  : r
                              )
                            )
                          }
                          placeholder="Buyer GSTIN"
                          className="apple-input w-36 px-2 py-0.5 text-[11px] font-mono block"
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
                                      supplyType: e.target.value as SupplyType,
                                    }
                                  : r
                              )
                            )
                          }
                          className="apple-input px-1.5 py-1 text-xs"
                        >
                          <option value="Inter-State">Inter (IGST)</option>
                          <option value="Intra-State">Intra (CGST+SGST)</option>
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
                          className="apple-input w-40 px-2 py-1 text-xs block"
                        />
                        <input
                          type="text"
                          value={row.hsnSac}
                          onChange={(e) =>
                            setQuickRows((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, hsnSac: e.target.value } : r
                              )
                            )
                          }
                          placeholder="HSN Code"
                          className="apple-input w-40 px-2 py-0.5 text-[11px] font-mono block"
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
                          className="apple-input px-1 py-1 text-xs font-mono"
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
                          className="apple-input w-16 px-1.5 py-1 text-xs font-mono text-right"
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
                          className="apple-input w-24 px-1.5 py-1 text-xs font-mono text-right"
                        />
                      </td>
                      <td className="p-1.5 text-center">
                        <button
                          type="button"
                          disabled={quickRows.length <= 1}
                          onClick={() =>
                            setQuickRows((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="p-1 text-[#86868B] hover:text-[#FF3B30] disabled:opacity-30 cursor-pointer"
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
      <div className="px-6 py-4 bg-[#F5F5F7]/80 border-t border-black/[0.06] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="text-xs text-[#6E6E73]">
          {activeTab === 'files' &&
            `${allExtractedInvoices.length} GST Vouchers extracted from ${queuedFiles.length} file(s)`}
          {activeTab === 'csv' &&
            `${parsedCsvInvoices.length} GST Vouchers parsed from CSV / Excel`}
          {activeTab === 'spreadsheet' &&
            `${quickRows.length} GST Vouchers ready in spreadsheet grid`}
          {targetCompanyName.trim()
            ? ` · Target Company: ${targetCompanyName.trim()}`
            : ' · Universal Tally Import'}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!inlineMode && (
            <button
              type="button"
              onClick={onClose}
              className="apple-btn-secondary px-4 py-2 text-xs font-medium cursor-pointer"
            >
              Cancel
            </button>
          )}

          {activeTab === 'files' && (
            <>
              <button
                type="button"
                disabled={allExtractedInvoices.length === 0 || isProcessingBatch}
                onClick={() => handleCommitExtractedBatch(false)}
                className="apple-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 text-[#1D8348]" />
                <span>
                  Add {allExtractedInvoices.length} Bills to Register
                </span>
              </button>
              <button
                type="button"
                disabled={allExtractedInvoices.length === 0 || isProcessingBatch}
                onClick={() => handleCommitExtractedBatch(true)}
                className="apple-btn-primary inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  Add &amp; Download Tally XML ({allExtractedInvoices.length}{' '}
                  Bills)
                </span>
              </button>
            </>
          )}

          {activeTab === 'csv' && (
            <>
              <button
                type="button"
                disabled={parsedCsvInvoices.length === 0}
                onClick={() => handleCommitCsvBatch(false)}
                className="apple-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 text-[#1D8348]" />
                <span>
                  Import {parsedCsvInvoices.length} CSV Bills to Register
                </span>
              </button>
              <button
                type="button"
                disabled={parsedCsvInvoices.length === 0}
                onClick={() => handleCommitCsvBatch(true)}
                className="apple-btn-primary inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  Import &amp; Download Tally XML ({parsedCsvInvoices.length}{' '}
                  Bills)
                </span>
              </button>
            </>
          )}

          {activeTab === 'spreadsheet' && (
            <>
              <button
                type="button"
                onClick={() => handleCommitSpreadsheetRows(false)}
                className="apple-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 text-[#1D8348]" />
                <span>Add {quickRows.length} Bills to Register</span>
              </button>
              <button
                type="button"
                onClick={() => handleCommitSpreadsheetRows(true)}
                className="apple-btn-primary inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  Add &amp; Download Tally XML ({quickRows.length} Bills)
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );

  if (inlineMode) {
    return innerContent;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-md p-4 overflow-y-auto">
      {innerContent}
    </div>
  );
}
