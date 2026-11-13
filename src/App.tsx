import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Upload,
  Download,
  Check,
  Copy,
  Plus,
  Trash2,
  Search,
  RefreshCw,
  AlertCircle,
  ArrowRightLeft,
  Eye,
  Code2,
  FileSpreadsheet,
  Camera,
  ZoomIn,
  ZoomOut,
  Building2,
  Layers,
  FolderPlus,
} from 'lucide-react';
import ImageBillScannerModal from './components/ImageBillScannerModal';
import BulkBillUploadModal, {
  resolveVoucherTypeForCompany,
} from './components/BulkBillUploadModal';
import CaAuditAndReconPanel from './components/CaAuditAndReconPanel';
import {
  TaxInvoice,
  TallyLedgerConfig,
  VoucherType,
  SupplyType,
  InvoiceLineItem,
  CompanyProfile,
} from './types/tally';
import {
  PRELOADED_INVOICES,
  DEFAULT_TALLY_CONFIG,
  DEFAULT_COMPANY_PROFILES,
} from './data/preloadedInvoices';
import {
  generateTallyPrimeXml,
  verifyVoucherBalance,
  XmlExportMode,
  getPartyDetailsForVoucher,
  resolveStockItemName,
  getXmlMastersSummary,
} from './utils/tallyXmlGenerator';
import {
  validateGstin,
  exportCaAuditWorkingPaperCsv,
} from './utils/caAuditEngine';
import { safeFetchInvoiceExtraction } from './utils/safeFetchJson';
import AiBillToTallyConverter from './components/AiBillToTallyConverter';

type ActiveSection =
  | 'ai_converter'
  | 'invoices'
  | 'inspector'
  | 'audit'
  | 'mapping'
  | 'xml';

const SAMPLE_PDF_URL = '/assets/aistudio/Sales_Bill__N_S_ba49e135.pdf';

function formatINR(value: number): string {
  const num = Number(value || 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

function formatNumberIN(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

export default function App() {
  const [invoices, setInvoices] = useState<TaxInvoice[]>(() => {
    try {
      const saved = localStorage.getItem('tallybridge_invoices_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return PRELOADED_INVOICES;
  });

  const [companies, setCompanies] = useState<CompanyProfile[]>(() => {
    try {
      const saved = localStorage.getItem('tallybridge_companies_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_COMPANY_PROFILES;
  });

  const [activeCompanyId, setActiveCompanyId] = useState<string>(
    'comp-universal'
  );
  const [filterByActiveCompany, setFilterByActiveCompany] =
    useState<boolean>(false);
  const [isAddingCompany, setIsAddingCompany] = useState<boolean>(false);
  const [newCompanyName, setNewCompanyName] = useState<string>('');
  const [newCompanyGstin, setNewCompanyGstin] = useState<string>('');
  const [newCompanyState, setNewCompanyState] = useState<string>('');

  const [tallyConfig, setTallyConfig] = useState<TallyLedgerConfig>(() => {
    try {
      const saved = localStorage.getItem('tallybridge_config_v1');
      if (saved) {
        return { ...DEFAULT_TALLY_CONFIG, ...JSON.parse(saved) };
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_TALLY_CONFIG;
  });

  const [activeInvoiceId, setActiveInvoiceId] = useState<string>(
    () => PRELOADED_INVOICES[0]?.id || ''
  );
  const [activeSection, setActiveSection] =
    useState<ActiveSection>('ai_converter');
  const [voucherFilter, setVoucherFilter] = useState<'ALL' | VoucherType>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [xmlExportMode, setXmlExportMode] = useState<XmlExportMode>('combined');
  const [xmlScope, setXmlScope] = useState<'selected' | 'active'>('selected');
  const [copiedXml, setCopiedXml] = useState<boolean>(false);
  const [showSourcePdf, setShowSourcePdf] = useState<boolean>(true);
  const [pdfViewPage, setPdfViewPage] = useState<number>(1);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(
    null
  );
  const [uploadedPreviewMime, setUploadedPreviewMime] = useState<string>('');

  // Extraction, Bulk Upload & Image Scanner state
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [extractionStatus, setExtractionStatus] = useState<string>('');
  const [extractionError, setExtractionError] = useState<string | null>(null);
  const [lastUploadedBatchCount, setLastUploadedBatchCount] =
    useState<number>(0);
  const [replaceOnDirectUpload, setReplaceOnDirectUpload] =
    useState<boolean>(true);
  const [isImageScannerOpen, setIsImageScannerOpen] = useState<boolean>(false);
  const [isBulkModalOpen, setIsBulkModalOpen] = useState<boolean>(false);
  const [isDraggingOverTop, setIsDraggingOverTop] = useState<boolean>(false);
  const [imagePreviewZoom, setImagePreviewZoom] = useState<number>(1);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('tallybridge_invoices_v1', JSON.stringify(invoices));
    } catch {
      // ignore quota errors
    }
  }, [invoices]);

  useEffect(() => {
    try {
      localStorage.setItem(
        'tallybridge_companies_v1',
        JSON.stringify(companies)
      );
    } catch {
      // ignore quota errors
    }
  }, [companies]);

  useEffect(() => {
    try {
      localStorage.setItem(
        'tallybridge_config_v1',
        JSON.stringify(tallyConfig)
      );
    } catch {
      // ignore quota errors
    }
  }, [tallyConfig]);

  // Automatically discover all distinct companies/parties present across uploaded bills
  const allAvailableCompanies = useMemo(() => {
    const map = new Map<string, CompanyProfile>();
    for (const c of companies) {
      map.set(c.id, c);
    }

    for (const inv of invoices) {
      const candidates = [
        {
          name: inv.buyerName?.trim(),
          gstin: inv.buyerGstin?.trim().toUpperCase(),
          state: inv.buyerState?.trim(),
        },
        {
          name: inv.supplierName?.trim(),
          gstin: inv.supplierGstin?.trim().toUpperCase(),
          state: inv.supplierState?.trim(),
        },
      ];

      for (const cand of candidates) {
        if (!cand.name) continue;
        const alreadyExists = Array.from(map.values()).some(
          (existing) =>
            (cand.gstin &&
              existing.gstin &&
              existing.gstin.toUpperCase() === cand.gstin) ||
            existing.name.toLowerCase() === cand.name.toLowerCase()
        );
        if (!alreadyExists) {
          const autoId = `auto-${(cand.gstin || cand.name)
            .replace(/[^a-zA-Z0-9]/g, '_')
            .toLowerCase()}`;
          map.set(autoId, {
            id: autoId,
            name: cand.name,
            tallyCompanyName: cand.name,
            gstin: cand.gstin || '',
            stateName: cand.state || '',
            defaultRole: 'auto_by_company',
          });
        }
      }
    }
    return Array.from(map.values());
  }, [companies, invoices]);

  // Invoices scoped to the active company (if company filter is enabled)
  const companyScopedInvoices = useMemo(() => {
    if (
      !filterByActiveCompany ||
      activeCompanyId === 'comp-universal' ||
      (!tallyConfig.companyName.trim() && !tallyConfig.companyGstin?.trim())
    ) {
      return invoices;
    }

    const targetName = tallyConfig.companyName.trim().toLowerCase();
    const targetGstin = (tallyConfig.companyGstin || '').trim().toUpperCase();

    return invoices.filter((inv) => {
      if (targetGstin) {
        if (
          inv.buyerGstin.trim().toUpperCase() === targetGstin ||
          inv.supplierGstin.trim().toUpperCase() === targetGstin
        ) {
          return true;
        }
      }
      if (targetName) {
        if (
          inv.buyerName.toLowerCase().includes(targetName) ||
          inv.supplierName.toLowerCase().includes(targetName) ||
          targetName.includes(inv.buyerName.toLowerCase()) ||
          targetName.includes(inv.supplierName.toLowerCase())
        ) {
          return true;
        }
      }
      return false;
    });
  }, [
    invoices,
    filterByActiveCompany,
    activeCompanyId,
    tallyConfig.companyName,
    tallyConfig.companyGstin,
  ]);

  const activeInvoice = useMemo(() => {
    return (
      companyScopedInvoices.find((inv) => inv.id === activeInvoiceId) ||
      companyScopedInvoices[0] ||
      invoices[0] ||
      null
    );
  }, [companyScopedInvoices, invoices, activeInvoiceId]);

  useEffect(() => {
    if (activeInvoice?.sourcePageNumber) {
      setPdfViewPage(activeInvoice.sourcePageNumber);
    }
  }, [activeInvoice?.id, activeInvoice?.sourcePageNumber]);

  const filteredInvoices = useMemo(() => {
    return companyScopedInvoices.filter((inv) => {
      if (voucherFilter !== 'ALL' && inv.voucherType !== voucherFilter) {
        return false;
      }
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.supplierName.toLowerCase().includes(q) ||
        inv.buyerName.toLowerCase().includes(q) ||
        inv.supplierGstin.toLowerCase().includes(q) ||
        inv.buyerGstin.toLowerCase().includes(q) ||
        inv.vehicleNo.toLowerCase().includes(q) ||
        inv.ewayBillNo.toLowerCase().includes(q)
      );
    });
  }, [companyScopedInvoices, voucherFilter, searchQuery]);

  const selectedInvoices = useMemo(
    () => companyScopedInvoices.filter((inv) => inv.selected),
    [companyScopedInvoices]
  );

  const summaryMetrics = useMemo(() => {
    const targetList =
      selectedInvoices.length > 0 ? selectedInvoices : companyScopedInvoices;
    const totalTaxable = targetList.reduce(
      (sum, inv) => sum + Number(inv.taxableValue || 0),
      0
    );
    const totalTax = targetList.reduce(
      (sum, inv) =>
        sum +
        Number(inv.igstAmount || 0) +
        Number(inv.cgstAmount || 0) +
        Number(inv.sgstAmount || 0),
      0
    );
    const totalGrand = targetList.reduce(
      (sum, inv) => sum + Number(inv.totalAmount || 0),
      0
    );
    const totalQty = targetList.reduce(
      (sum, inv) =>
        sum +
        inv.lineItems.reduce(
          (qSum, item) => qSum + Number(item.quantity || 0),
          0
        ),
      0
    );
    const distinctHsns = new Set(
      targetList.flatMap((inv) =>
        inv.lineItems.map((li) => li.hsnSac).filter(Boolean)
      )
    );
    const interStateCount = targetList.filter(
      (i) => i.supplyType === 'Inter-State'
    ).length;
    const intraStateCount = targetList.filter(
      (i) => i.supplyType === 'Intra-State'
    ).length;

    return {
      count: targetList.length,
      totalTaxable,
      totalTax,
      totalGrand,
      totalQty,
      distinctHsnCount: distinctHsns.size,
      interStateCount,
      intraStateCount,
    };
  }, [companyScopedInvoices, selectedInvoices]);

  const activeBalance = useMemo(() => {
    if (!activeInvoice) return null;
    return verifyVoucherBalance(activeInvoice, tallyConfig);
  }, [activeInvoice, tallyConfig]);

  const invoicesForXml = useMemo(() => {
    if (xmlScope === 'active' && activeInvoice) {
      return [activeInvoice];
    }
    return selectedInvoices.length > 0
      ? selectedInvoices
      : companyScopedInvoices;
  }, [xmlScope, activeInvoice, selectedInvoices, companyScopedInvoices]);

  const generatedXml = useMemo(() => {
    return generateTallyPrimeXml(invoicesForXml, tallyConfig, xmlExportMode);
  }, [invoicesForXml, tallyConfig, xmlExportMode]);

  const xmlMastersSummary = useMemo(() => {
    return getXmlMastersSummary(invoicesForXml, tallyConfig);
  }, [invoicesForXml, tallyConfig]);

  const handleSelectCompanyProfile = (companyId: string) => {
    setActiveCompanyId(companyId);
    const found = allAvailableCompanies.find((c) => c.id === companyId);
    if (!found) return;

    setTallyConfig((prev) => ({
      ...prev,
      companyName: found.tallyCompanyName,
      companyGstin: found.gstin,
      defaultRole: found.defaultRole,
    }));

    if (found.tallyCompanyName || found.gstin) {
      setInvoices((prev) =>
        prev.map((inv) => {
          const nextVoucherType = resolveVoucherTypeForCompany(
            inv.voucherType,
            inv.supplierName,
            inv.supplierGstin,
            inv.buyerName,
            inv.buyerGstin,
            found.tallyCompanyName,
            found.gstin,
            'auto_by_company'
          );
          return {
            ...inv,
            voucherType: nextVoucherType,
          };
        })
      );
    }
  };

  const handleCreateCustomCompany = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCompanyName.trim()) return;
    const created: CompanyProfile = {
      id: `comp-custom-${Date.now()}`,
      name: newCompanyName.trim(),
      tallyCompanyName: newCompanyName.trim(),
      gstin: newCompanyGstin.trim().toUpperCase(),
      stateName: newCompanyState.trim(),
      defaultRole: 'auto_by_company',
    };
    setCompanies((prev) => [...prev, created]);
    setActiveCompanyId(created.id);
    setTallyConfig((prev) => ({
      ...prev,
      companyName: created.tallyCompanyName,
      companyGstin: created.gstin,
      defaultRole: 'auto_by_company',
    }));

    setInvoices((prev) =>
      prev.map((inv) => ({
        ...inv,
        voucherType: resolveVoucherTypeForCompany(
          inv.voucherType,
          inv.supplierName,
          inv.supplierGstin,
          inv.buyerName,
          inv.buyerGstin,
          created.tallyCompanyName,
          created.gstin,
          'auto_by_company'
        ),
      }))
    );

    setNewCompanyName('');
    setNewCompanyGstin('');
    setNewCompanyState('');
    setIsAddingCompany(false);
  };

  const handleDownloadXml = (
    customInvoices?: TaxInvoice[],
    modeOverride?: XmlExportMode
  ) => {
    const target = customInvoices || invoicesForXml;
    const mode = modeOverride || xmlExportMode;
    const xmlContent = generateTallyPrimeXml(target, tallyConfig, mode);
    const blob = new Blob([xmlContent], {
      type: 'application/xml;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const companySlug = tallyConfig.companyName.trim()
      ? `${tallyConfig.companyName.trim().replace(/[^a-zA-Z0-9_-]/g, '_')}_`
      : '';
    const suffix =
      target.length === 1
        ? target[0].invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_')
        : `${target.length}_Vouchers`;
    a.href = url;
    a.download = `TallyPrime_${companySlug}${mode}_${suffix}.xml`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopyXml = async () => {
    try {
      await navigator.clipboard.writeText(generatedXml);
      setCopiedXml(true);
      setTimeout(() => setCopiedXml(false), 2000);
    } catch {
      // fallback ignored
    }
  };

  const handleSwitchAllVoucherType = (newType: VoucherType) => {
    setTallyConfig((prev) => ({
      ...prev,
      defaultRole: newType === 'Purchase' ? 'buyer_purchase' : 'supplier_sales',
    }));
    setInvoices((prev) =>
      prev.map((inv) => ({
        ...inv,
        voucherType: newType,
      }))
    );
  };

  const handleAutoDetectAllVouchersByCompany = () => {
    if (!tallyConfig.companyName.trim() && !tallyConfig.companyGstin?.trim()) {
      return;
    }
    setTallyConfig((prev) => ({
      ...prev,
      defaultRole: 'auto_by_company',
    }));
    setInvoices((prev) =>
      prev.map((inv) => ({
        ...inv,
        voucherType: resolveVoucherTypeForCompany(
          inv.voucherType,
          inv.supplierName,
          inv.supplierGstin,
          inv.buyerName,
          inv.buyerGstin,
          tallyConfig.companyName,
          tallyConfig.companyGstin || '',
          'auto_by_company'
        ),
      }))
    );
  };

  const processMultipleFilesDirectly = async (files: FileList | File[]) => {
    if (!files || files.length === 0) return;

    const validFiles: File[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const lower = f.name.toLowerCase();
      const isPdf = f.type === 'application/pdf' || lower.endsWith('.pdf');
      const isImg =
        f.type.startsWith('image/') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.png') ||
        lower.endsWith('.webp');
      if (isPdf || isImg) validFiles.push(f);
    }

    if (validFiles.length === 0) {
      setExtractionError(
        'No supported PDF or Image files (.pdf, .jpg, .png, .webp) were found in the selection.'
      );
      return;
    }

    setIsExtracting(true);
    setExtractionError(null);
    const defaultVoucherType: VoucherType =
      tallyConfig.defaultRole === 'supplier_sales' ? 'Sales' : 'Purchase';

    try {
      const newlyExtracted: TaxInvoice[] = [];
      let completedCount = 0;
      let cursor = 0;
      const concurrency = 3;

      const extractOneFile = async (file: File, fileIdx: number) => {
        setExtractionStatus(
          `Bulk reading ${validFiles.length} file(s) in parallel (${completedCount + 1}/${validFiles.length}: "${file.name}")...`
        );

        const base64Data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = reader.result as string;
            const base64 = result.includes(',') ? result.split(',')[1] : result;
            resolve(base64);
          };
          reader.onerror = () =>
            reject(new Error(`Failed to read ${file.name}`));
          reader.readAsDataURL(file);
        });

        const isImageFile = (file.type || '').startsWith('image/');
        const fullDataUrl = `data:${file.type || 'image/jpeg'};base64,${base64Data}`;

        if (fileIdx === 0) {
          const objectUrl = isImageFile
            ? fullDataUrl
            : URL.createObjectURL(file);
          setUploadedPreviewUrl(objectUrl);
          setUploadedPreviewMime(file.type || 'application/pdf');
        }

        const payload = await safeFetchInvoiceExtraction({
          mimeType: file.type || 'application/pdf',
          data: base64Data,
          fileName: file.name,
          defaultVoucherType,
          companyName: tallyConfig.companyName.trim(),
          companyGstin: (tallyConfig.companyGstin || '')
            .trim()
            .toUpperCase(),
        });

        if (Array.isArray(payload.invoices)) {
          payload.invoices.forEach((raw: any, idx: number) => {
            const invId = `inv-${Date.now()}-${fileIdx}-${idx}`;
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
              tallyConfig.companyName,
              tallyConfig.companyGstin || '',
              tallyConfig.defaultRole
            );

            newlyExtracted.push({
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
              placeOfSupply: String(
                raw.placeOfSupply || raw.buyerState || ''
              ),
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
              sourceFileName: file.name,
              sourcePageNumber: idx * 2 + 1,
              sourceImageUrl: isImageFile ? fullDataUrl : undefined,
              sourceMimeType: file.type || 'application/pdf',
              selected: true,
            });
          });
        }

        completedCount++;
        setExtractionStatus(
          `Extracted ${completedCount} of ${validFiles.length} file(s) (${newlyExtracted.length} GST bills ready)...`
        );
      };

      const worker = async () => {
        while (cursor < validFiles.length) {
          const idx = cursor++;
          await extractOneFile(validFiles[idx], idx);
        }
      };

      await Promise.all(
        Array.from(
          { length: Math.min(concurrency, validFiles.length) },
          () => worker()
        )
      );

      if (newlyExtracted.length > 0) {
        setInvoices((prev) =>
          replaceOnDirectUpload ? newlyExtracted : [...newlyExtracted, ...prev]
        );
        setReplaceOnDirectUpload(false);
        setLastUploadedBatchCount(newlyExtracted.length);
        setActiveInvoiceId(newlyExtracted[0].id);
        setActiveSection('invoices');
      } else {
        setExtractionError(
          'No valid GST Tax Invoices were detected in the uploaded file(s).'
        );
      }
    } catch (err: any) {
      setExtractionError(
        err?.message || 'Error extracting bill details. Please try again.'
      );
    } finally {
      setIsExtracting(false);
      setExtractionStatus('');
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      if (folderInputRef.current) {
        folderInputRef.current.value = '';
      }
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    await processMultipleFilesDirectly(e.target.files);
  };

  const handleAddBlankManualBill = () => {
    const isSales = tallyConfig.defaultRole === 'supplier_sales';
    const newInvId = `inv-manual-${Date.now()}`;
    const newBill: TaxInvoice = {
      id: newInvId,
      invoiceNumber: `INV/25-26/${invoices.length + 1}`,
      invoiceDate: new Date().toISOString().slice(0, 10),
      voucherType: isSales ? 'Sales' : 'Purchase',
      supplierName: isSales
        ? tallyConfig.companyName.trim() || 'Your Company Pvt Ltd'
        : 'Supplier Enterprise Pvt Ltd',
      supplierGstin: isSales
        ? (tallyConfig.companyGstin || '').trim()
        : '27AAACR5055K1Z7',
      supplierState: 'Maharashtra',
      supplierStateCode: '27',
      supplierAddress: '',
      buyerName: !isSales
        ? tallyConfig.companyName.trim() || 'Your Company Pvt Ltd'
        : 'Customer Enterprise Pvt Ltd',
      buyerGstin: !isSales
        ? (tallyConfig.companyGstin || '').trim()
        : '07AABCU9603R1ZM',
      buyerState: 'Delhi',
      buyerStateCode: '07',
      buyerAddress: '',
      placeOfSupply: 'Delhi',
      irn: '',
      ackNo: '',
      ackDate: '',
      ewayBillNo: '',
      ewayBillDate: '',
      vehicleNo: '',
      referenceNo: '',
      termsOfDelivery: '',
      supplyType: 'Inter-State',
      lineItems: [
        {
          id: `${newInvId}-li-1`,
          description: 'COMMERCIAL GOODS / INVENTORY ITEM',
          hsnSac: '84713010',
          gstRate: 18,
          quantity: 1,
          unit: 'NOS',
          rateInclTax: 11800,
          rateExclTax: 10000,
          amount: 10000,
        },
      ],
      taxableValue: 10000,
      igstAmount: 1800,
      cgstAmount: 0,
      sgstAmount: 0,
      roundOff: 0,
      totalAmount: 11800,
      sourceFileName: 'Manual Entry',
      selected: true,
    };

    setInvoices((prev) => [newBill, ...prev]);
    setActiveInvoiceId(newBill.id);
    setActiveSection('inspector');
  };

  const handleStartFreshCompanyWorkspace = () => {
    setInvoices([]);
    setActiveInvoiceId('');
    setUploadedPreviewUrl(null);
    setExtractionError(null);
    setIsBulkModalOpen(true);
  };

  const handleResetPreloaded = () => {
    const roleVoucherType: VoucherType =
      tallyConfig.defaultRole === 'supplier_sales' ? 'Sales' : 'Purchase';
    const resetList = PRELOADED_INVOICES.map((inv) => ({
      ...inv,
      voucherType: roleVoucherType,
    }));
    setUploadedPreviewUrl(null);
    setInvoices(resetList);
    setActiveInvoiceId(resetList[0].id);
    setExtractionError(null);
  };

  const updateActiveInvoice = (updater: (inv: TaxInvoice) => TaxInvoice) => {
    if (!activeInvoice) return;
    setInvoices((prev) =>
      prev.map((inv) => (inv.id === activeInvoice.id ? updater(inv) : inv))
    );
  };

  const recalculateInvoiceTotals = (
    lineItems: InvoiceLineItem[],
    supplyType: SupplyType,
    freightAmount = 0,
    discountAmount = 0,
    tcsAmount = 0
  ) => {
    const taxableValue = Number(
      lineItems
        .reduce((sum, item) => sum + Number(item.amount || 0), 0)
        .toFixed(2)
    );
    const totalGstRaw = lineItems.reduce(
      (sum, item) =>
        sum + (Number(item.amount || 0) * Number(item.gstRate || 0)) / 100,
      0
    );

    let igstAmount = 0;
    let cgstAmount = 0;
    let sgstAmount = 0;

    if (supplyType === 'Inter-State') {
      igstAmount = Number(totalGstRaw.toFixed(2));
    } else {
      cgstAmount = Number((totalGstRaw / 2).toFixed(2));
      sgstAmount = Number((totalGstRaw / 2).toFixed(2));
    }

    const exactSum = Number(
      (
        taxableValue +
        igstAmount +
        cgstAmount +
        sgstAmount +
        Number(freightAmount || 0) -
        Number(discountAmount || 0) +
        Number(tcsAmount || 0)
      ).toFixed(2)
    );
    const roundedTotal = Math.round(exactSum);
    const roundOff = Number((roundedTotal - exactSum).toFixed(2));

    return {
      taxableValue,
      igstAmount,
      cgstAmount,
      sgstAmount,
      roundOff,
      totalAmount: roundedTotal,
    };
  };

  const handleUpdateLineItem = (
    itemId: string,
    field: keyof InvoiceLineItem,
    rawVal: string | number
  ) => {
    updateActiveInvoice((inv) => {
      const updatedItems = inv.lineItems.map((item) => {
        if (item.id !== itemId) return item;
        const next = { ...item, [field]: rawVal };

        if (
          field === 'quantity' ||
          field === 'rateExclTax' ||
          field === 'gstRate'
        ) {
          const qty = Number(next.quantity || 0);
          const rateExcl = Number(next.rateExclTax || 0);
          next.amount = Number((qty * rateExcl).toFixed(2));
          next.rateInclTax = Number(
            (rateExcl * (1 + Number(next.gstRate || 0) / 100)).toFixed(2)
          );
        } else if (field === 'rateInclTax') {
          const qty = Number(next.quantity || 0);
          const rateIncl = Number(next.rateInclTax || 0);
          const gstFactor = 1 + Number(next.gstRate || 0) / 100;
          next.rateExclTax = Number((rateIncl / gstFactor).toFixed(2));
          next.amount = Number(((qty * rateIncl) / gstFactor).toFixed(2));
        }
        return next;
      });

      const totals = recalculateInvoiceTotals(
        updatedItems,
        inv.supplyType,
        inv.freightAmount,
        inv.discountAmount,
        inv.tcsAmount
      );
      return {
        ...inv,
        lineItems: updatedItems,
        ...totals,
      };
    });
  };

  const handleAddLineItem = () => {
    updateActiveInvoice((inv) => {
      const defaultItem = inv.lineItems[0];
      const newItem: InvoiceLineItem = {
        id: `${inv.id}-li-${Date.now()}`,
        description: defaultItem?.description || 'GOODS / SERVICE ITEM',
        hsnSac: defaultItem?.hsnSac || '84713010',
        gstRate: defaultItem?.gstRate ?? 18,
        quantity: 1,
        unit: defaultItem?.unit || 'PCS',
        rateInclTax: defaultItem?.rateInclTax || 1180,
        rateExclTax: defaultItem?.rateExclTax || 1000,
        amount: defaultItem?.rateExclTax || 1000,
        batchOrChassisNo: '',
      };
      const updatedItems = [...inv.lineItems, newItem];
      const totals = recalculateInvoiceTotals(
        updatedItems,
        inv.supplyType,
        inv.freightAmount,
        inv.discountAmount,
        inv.tcsAmount
      );
      return {
        ...inv,
        lineItems: updatedItems,
        ...totals,
      };
    });
  };

  const handleDeleteLineItem = (itemId: string) => {
    updateActiveInvoice((inv) => {
      if (inv.lineItems.length <= 1) return inv;
      const updatedItems = inv.lineItems.filter((i) => i.id !== itemId);
      const totals = recalculateInvoiceTotals(
        updatedItems,
        inv.supplyType,
        inv.freightAmount,
        inv.discountAmount,
        inv.tcsAmount
      );
      return {
        ...inv,
        lineItems: updatedItems,
        ...totals,
      };
    });
  };

  const handleDeleteInvoice = (invoiceId: string) => {
    setInvoices((prev) => {
      const next = prev.filter((i) => i.id !== invoiceId);
      if (activeInvoiceId === invoiceId) {
        setActiveInvoiceId(next[0]?.id || '');
      }
      return next;
    });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F5F7] text-[#1D1D1F]">
      {/* Apple Frosted Glass Global Top Bar (Strict 3-Zone Contract) */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-8 px-6 py-3 bg-white/75 backdrop-blur-2xl backdrop-saturate-180 border-b border-black/[0.06]">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveSection('invoices');
          }}
          className="text-lg font-semibold tracking-[-0.024em] text-[#1D1D1F] whitespace-nowrap shrink-0"
        >
          TallyBridge
        </a>

        {/* Zone 2: Apple Segmented Control Navigation */}
        <nav className="hidden md:flex items-center apple-segmented">
          <button
            type="button"
            onClick={() => setActiveSection('ai_converter')}
            className={`px-3.5 py-1 text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeSection === 'ai_converter'
                ? 'apple-segment-active font-medium'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            AI Bill to Tally XML
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('invoices')}
            className={`px-3.5 py-1 text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeSection === 'invoices'
                ? 'apple-segment-active font-medium'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            Invoice Register
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('inspector')}
            className={`px-3.5 py-1 text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeSection === 'inspector'
                ? 'apple-segment-active font-medium'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            Bill Inspector
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('audit')}
            className={`px-3.5 py-1 text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeSection === 'audit'
                ? 'apple-segment-active font-medium'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            CA Audit &amp; 2B
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('mapping')}
            className={`px-3.5 py-1 text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeSection === 'mapping'
                ? 'apple-segment-active font-medium'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            Ledger Mapping
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('xml')}
            className={`px-3.5 py-1 text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              activeSection === 'xml'
                ? 'apple-segment-active font-medium'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            XML &amp; Guide
          </button>
        </nav>

        {/* Zone 3: 1 primary Apple Blue Pill CTA */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            disabled={invoicesForXml.length === 0}
            onClick={() => handleDownloadXml()}
            className="apple-btn-primary inline-flex items-center gap-2 px-4 py-1.5 text-xs font-medium disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download Tally XML ({invoicesForXml.length})</span>
          </button>
        </div>
      </header>

      {/* Main Workspace Container */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-6 space-y-6">
        {/* Multi-Company Context & Universal Upload Strip */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingOverTop(true);
          }}
          onDragLeave={() => setIsDraggingOverTop(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingOverTop(false);
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              processMultipleFilesDirectly(e.dataTransfer.files);
            }
          }}
          className={`apple-card p-6 sm:p-7 transition-all ${
            isDraggingOverTop
              ? 'ring-2 ring-[#0071E3] bg-[#0071E3]/[0.02]'
              : ''
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex items-center gap-2 text-xs font-medium text-[#6E6E73]">
                <span>Tally Prime XML Studio</span>
                <span aria-hidden="true">·</span>
                <span>Multi-Company &amp; Bulk Bill Engine</span>
                <span aria-hidden="true">·</span>
                <span>Double-Entry Verified</span>
              </div>
              <h1 className="text-2xl sm:text-[28px] font-semibold tracking-[-0.025em] text-[#1D1D1F] leading-tight">
                {tallyConfig.companyName.trim()
                  ? `${tallyConfig.companyName.trim()}`
                  : 'GST Bills to Tally Prime XML.'}
              </h1>
              <p className="text-sm text-[#6E6E73] leading-relaxed">
                Drop single or multiple GST invoices (PDFs or photos) for{' '}
                <span className="font-medium text-[#1D1D1F]">any company</span>.
                Switch companies below to auto-classify Sales vs. Purchase
                vouchers and export ready-to-import Tally Prime XML.
              </p>
            </div>

            {/* Apple Pill Action Controls */}
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,image/png,image/jpeg,image/webp"
                multiple
                onChange={handleFileUpload}
                className="hidden"
              />
              <input
                ref={folderInputRef}
                type="file"
                {...({ webkitdirectory: '', directory: '' } as any)}
                multiple
                onChange={handleFileUpload}
                className="hidden"
              />

              <button
                type="button"
                disabled={isExtracting}
                onClick={() => setIsBulkModalOpen(true)}
                className="apple-btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Bulk Upload Studio (PDFs / Folder / CSV)</span>
              </button>

              <button
                type="button"
                disabled={isExtracting}
                onClick={() => fileInputRef.current?.click()}
                className="apple-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {isExtracting
                    ? 'Bulk Extracting...'
                    : 'Select Multiple Files'}
                </span>
              </button>

              <button
                type="button"
                disabled={isExtracting}
                onClick={() => folderInputRef.current?.click()}
                className="apple-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                title="Upload an entire folder of PDF/Image bills at once"
              >
                <FolderPlus className="w-3.5 h-3.5 text-[#0071E3]" />
                <span>Upload Folder</span>
              </button>

              <button
                type="button"
                disabled={isExtracting}
                onClick={() => setIsImageScannerOpen(true)}
                className="apple-btn-dark inline-flex items-center gap-2 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Scan Bill Photo</span>
              </button>
            </div>
          </div>

          {/* Multi-Company Switcher & Accounting Perspective Bar */}
          <div className="mt-5 apple-subcard p-3.5 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2 text-xs font-medium text-[#1D1D1F] pl-1">
                <Building2 className="w-4 h-4 text-[#0071E3]" />
                <span>Company:</span>
              </div>

              <select
                value={activeCompanyId}
                onChange={(e) => handleSelectCompanyProfile(e.target.value)}
                aria-label="Select Target Tally Company"
                className="px-3 py-1.5 text-xs font-medium bg-white border border-black/[0.08] rounded-xl text-[#1D1D1F] shadow-2xs focus:outline-none focus:border-[#0071E3]"
              >
                {allAvailableCompanies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.gstin ? ` (${c.gstin})` : ''}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={tallyConfig.companyName}
                onChange={(e) => {
                  const val = e.target.value;
                  setTallyConfig((prev) => ({
                    ...prev,
                    companyName: val,
                  }));
                }}
                placeholder="Or type any Tally Company Name..."
                className="px-3 py-1.5 text-xs bg-white border border-black/[0.08] rounded-xl text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] w-60"
              />

              <button
                type="button"
                onClick={() => setIsAddingCompany((prev) => !prev)}
                className="apple-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Company</span>
              </button>

              {(tallyConfig.companyName.trim() ||
                tallyConfig.companyGstin?.trim()) && (
                <label className="inline-flex items-center gap-1.5 text-xs text-[#6E6E73] pl-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={filterByActiveCompany}
                    onChange={(e) =>
                      setFilterByActiveCompany(e.target.checked)
                    }
                    className="rounded"
                  />
                  <span>Filter to this company</span>
                </label>
              )}
            </div>

            {/* Apple Segmented Accounting Role Control */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[#6E6E73]">Perspective:</span>
              <div className="apple-segmented inline-flex items-center">
                <button
                  type="button"
                  onClick={() => handleSwitchAllVoucherType('Purchase')}
                  className={`px-3 py-1 text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    tallyConfig.defaultRole === 'buyer_purchase'
                      ? 'apple-segment-active font-medium'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  Purchase (Buyer)
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchAllVoucherType('Sales')}
                  className={`px-3 py-1 text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    tallyConfig.defaultRole === 'supplier_sales'
                      ? 'apple-segment-active font-medium'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                  }`}
                >
                  Sales (Seller)
                </button>
                {(tallyConfig.companyName.trim() ||
                  tallyConfig.companyGstin?.trim()) && (
                  <button
                    type="button"
                    onClick={handleAutoDetectAllVouchersByCompany}
                    className={`px-3 py-1 text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                      tallyConfig.defaultRole === 'auto_by_company'
                        ? 'apple-segment-active font-medium'
                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                  >
                    Auto-Classify
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Inline Add New Company Form */}
          {isAddingCompany && (
            <form
              onSubmit={handleCreateCustomCompany}
              className="mt-4 apple-subcard p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-medium text-[#6E6E73] mb-1">
                  Company Name in Tally Prime *
                </label>
                <input
                  type="text"
                  required
                  value={newCompanyName}
                  onChange={(e) => setNewCompanyName(e.target.value)}
                  placeholder="e.g. Shree Balaji Traders Pvt Ltd"
                  className="apple-input w-full px-3 py-1.5 text-xs bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6E6E73] mb-1">
                  Company GSTIN (For Auto Sales/Purchase)
                </label>
                <input
                  type="text"
                  value={newCompanyGstin}
                  onChange={(e) =>
                    setNewCompanyGstin(e.target.value.toUpperCase())
                  }
                  placeholder="e.g. 07AABCS1429B1Z1"
                  className="apple-input w-full px-3 py-1.5 text-xs font-mono bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6E6E73] mb-1">
                  Company State
                </label>
                <input
                  type="text"
                  value={newCompanyState}
                  onChange={(e) => setNewCompanyState(e.target.value)}
                  placeholder="e.g. Delhi"
                  className="apple-input w-full px-3 py-1.5 text-xs bg-white"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="apple-btn-primary px-4 py-1.5 text-xs font-medium cursor-pointer"
                >
                  Save &amp; Switch
                </button>
                <button
                  type="button"
                  onClick={() => setIsAddingCompany(false)}
                  className="apple-btn-secondary px-3 py-1.5 text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Extraction Progress, Success, or Error Banner */}
          {isExtracting && (
            <div className="mt-4 flex items-center gap-3 px-4 py-3 bg-[#0071E3]/[0.06] border border-[#0071E3]/20 rounded-2xl text-xs text-[#1D1D1F]">
              <RefreshCw className="w-4 h-4 animate-spin text-[#0071E3] shrink-0" />
              <span className="font-medium">{extractionStatus}</span>
            </div>
          )}

          {lastUploadedBatchCount > 0 && !isExtracting && (
            <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 bg-[#34C759]/[0.1] border border-[#34C759]/30 rounded-2xl text-xs text-[#1D1D1F]">
              <div className="flex items-center gap-2.5">
                <div className="w-6 h-6 rounded-full bg-[#34C759] text-white flex items-center justify-center shrink-0">
                  <Check className="w-3.5 h-3.5" />
                </div>
                <div>
                  <span className="font-semibold text-[#1D8348]">
                    Extracted {lastUploadedBatchCount}{' '}
                    {lastUploadedBatchCount === 1 ? 'Bill' : 'Bills'} — Tally
                    Prime XML Ready!
                  </span>{' '}
                  <span className="text-[#6E6E73]">
                    All Party Ledgers, Stock Items (HSN), GST Ledgers, and
                    Double-Entry Vouchers are generated and balanced.
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDownloadXml()}
                  className="apple-btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    Download Tally XML ({invoicesForXml.length}{' '}
                    {invoicesForXml.length === 1 ? 'Entry' : 'Entries'})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSection('xml')}
                  className="apple-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium cursor-pointer"
                >
                  <Code2 className="w-3.5 h-3.5" />
                  <span>Preview XML</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLastUploadedBatchCount(0)}
                  className="text-xs text-[#86868B] hover:text-[#1D1D1F] px-1.5 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {extractionError && (
            <div className="mt-4 flex items-center justify-between gap-3 px-4 py-3 bg-[#FF3B30]/[0.08] border border-[#FF3B30]/20 rounded-2xl text-xs text-[#FF3B30]">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{extractionError}</span>
              </div>
              <button
                type="button"
                onClick={() => setExtractionError(null)}
                className="text-xs font-semibold underline whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* 3-Step Direct Bill-to-Tally Prime Pipeline */}
          <div className="mt-5 grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Step 1: Direct Bill Dropzone */}
            <div
              onClick={() => !isExtracting && fileInputRef.current?.click()}
              className="apple-subcard p-4 border-2 border-dashed border-[#0071E3]/30 hover:border-[#0071E3] hover:bg-[#0071E3]/[0.02] transition-all cursor-pointer flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#0071E3]">
                    <span>Step 1 · Bulk Upload Bills</span>
                  </span>
                  <span className="text-[11px] text-[#6E6E73]">
                    PDFs · Folder · CSV
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-2xl bg-[#0071E3]/10 text-[#0071E3] flex items-center justify-center shrink-0">
                    <Upload className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-[#1D1D1F]">
                      Drop Multiple Purchase or Sales Bills
                    </div>
                    <div className="text-xs text-[#6E6E73]">
                      Select 10+ PDF/Photo bills, a folder, or CSV/Excel
                    </div>
                  </div>
                </div>
              </div>

              <div
                className="mt-3 pt-2.5 border-t border-black/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E6E73]"
                onClick={(e) => e.stopPropagation()}
              >
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replaceOnDirectUpload}
                    onChange={(e) => setReplaceOnDirectUpload(e.target.checked)}
                    className="rounded"
                  />
                  <span>Fresh batch</span>
                </label>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => folderInputRef.current?.click()}
                    className="text-[#0071E3] font-medium hover:underline cursor-pointer"
                  >
                    Upload Folder
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => setIsBulkModalOpen(true)}
                    className="text-[#0071E3] font-semibold hover:underline cursor-pointer"
                  >
                    Bulk Studio / CSV
                  </button>
                </div>
              </div>
            </div>

            {/* Step 2: What This XML Automatically Enters in Tally Prime */}
            <div className="apple-subcard p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#1D8348]">
                    Step 2 · Auto-Created Tally Entries
                  </span>
                  <span className="text-[11px] font-mono text-[#1D8348] font-medium">
                    Dr = Cr Verified
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-white rounded-xl p-2.5 border border-black/[0.05]">
                    <div className="text-[11px] text-[#6E6E73]">
                      Vouchers to Post
                    </div>
                    <div className="font-mono font-semibold text-sm text-[#1D1D1F]">
                      {xmlMastersSummary.voucherCount} Entries
                    </div>
                    <div className="text-[10px] text-[#86868B]">
                      {xmlMastersSummary.purchaseVoucherCount} Purchase ·{' '}
                      {xmlMastersSummary.salesVoucherCount} Sales
                    </div>
                  </div>
                  <div className="bg-white rounded-xl p-2.5 border border-black/[0.05]">
                    <div className="text-[11px] text-[#6E6E73]">
                      Party Ledgers
                    </div>
                    <div className="font-mono font-semibold text-sm text-[#1D1D1F]">
                      {xmlMastersSummary.partyLedgers.length} Parties
                    </div>
                    <div className="text-[10px] text-[#86868B] truncate">
                      With GSTIN &amp; Bill-wise Ref
                    </div>
                  </div>
                  <div className="bg-white rounded-xl p-2.5 border border-black/[0.05]">
                    <div className="text-[11px] text-[#6E6E73]">
                      Stock Items &amp; HSN
                    </div>
                    <div className="font-mono font-semibold text-sm text-[#1D1D1F]">
                      {xmlMastersSummary.stockItems.length} Items
                    </div>
                    <div className="text-[10px] text-[#86868B]">
                      Auto-creates Units &amp; Slabs
                    </div>
                  </div>
                  <div className="bg-white rounded-xl p-2.5 border border-black/[0.05]">
                    <div className="text-[11px] text-[#6E6E73]">
                      Tax &amp; Trade Ledgers
                    </div>
                    <div className="font-mono font-semibold text-sm text-[#1D1D1F]">
                      {xmlMastersSummary.tradeLedgers.length +
                        xmlMastersSummary.taxAndAdditionalLedgers.length}{' '}
                      Ledgers
                    </div>
                    <div className="text-[10px] text-[#86868B]">
                      IGST, CGST, SGST, R/off
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Step 3: 1-Click Export & Import in Tally Prime */}
            <div className="apple-subcard p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#1D1D1F]">
                    Step 3 · Import Directly in Tally Prime
                  </span>
                  <span className="text-[11px] font-mono text-[#6E6E73]">
                    Alt + O
                  </span>
                </div>
                <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-[#1D8348]">
                  {formatINR(summaryMetrics.totalGrand)}
                </div>
                <p className="text-[11px] text-[#6E6E73] leading-relaxed mt-0.5">
                  In Tally Prime, press{' '}
                  <span className="font-mono font-semibold text-[#1D1D1F]">
                    Alt + O (Import) &rarr; Transactions
                  </span>{' '}
                  and select this XML file. It automatically creates missing
                  Ledgers/Items and books all entries.
                </p>
              </div>

              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  disabled={invoicesForXml.length === 0}
                  onClick={() => handleDownloadXml()}
                  className="apple-btn-primary flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    Download Tally XML ({invoicesForXml.length})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSection('xml')}
                  className="apple-btn-secondary inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium cursor-pointer"
                  title="Preview XML & Import Instructions"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>XML</span>
                </button>
              </div>
            </div>
          </div>

          {/* 4-Column Apple Card Financial KPI Strip */}
          <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="apple-subcard p-4">
              <div className="text-xs text-[#6E6E73]">
                Selected Vouchers for XML
              </div>
              <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#1D1D1F]">
                {summaryMetrics.count} / {companyScopedInvoices.length} Bills
              </div>
              <div className="mt-0.5 text-[11px] text-[#86868B] font-mono tabular-nums">
                Total Quantity: {summaryMetrics.totalQty} Units
              </div>
            </div>

            <div className="apple-subcard p-4">
              <div className="text-xs text-[#6E6E73]">Total Taxable Value</div>
              <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#1D1D1F]">
                {formatINR(summaryMetrics.totalTaxable)}
              </div>
              <div className="mt-0.5 text-[11px] text-[#86868B]">
                Across {summaryMetrics.distinctHsnCount || 1} Distinct HSN/SAC{' '}
                {summaryMetrics.distinctHsnCount === 1 ? 'Code' : 'Codes'}
              </div>
            </div>

            <div className="apple-subcard p-4">
              <div className="text-xs text-[#6E6E73]">
                Total GST Tax (IGST / CGST+SGST)
              </div>
              <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#1D1D1F]">
                {formatINR(summaryMetrics.totalTax)}
              </div>
              <div className="mt-0.5 text-[11px] text-[#86868B]">
                {summaryMetrics.interStateCount} Inter-State ·{' '}
                {summaryMetrics.intraStateCount} Intra-State
              </div>
            </div>

            <div className="apple-subcard p-4">
              <div className="text-xs text-[#6E6E73]">
                Grand Total Invoice Amount
              </div>
              <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-[#1D8348]">
                {formatINR(summaryMetrics.totalGrand)}
              </div>
              <div className="mt-0.5 text-[11px] text-[#86868B] truncate">
                Target:{' '}
                {tallyConfig.companyName.trim() || 'Active Tally Company'}
              </div>
            </div>
          </div>
        </section>

        {/* Mobile Section Switcher */}
        <div className="flex md:hidden items-center apple-segmented overflow-x-auto">
          {(
            [
              ['ai_converter', 'AI Bill to XML'],
              ['invoices', 'Register'],
              ['inspector', 'Inspector'],
              ['audit', 'CA Audit & 2B'],
              ['mapping', 'Ledgers'],
              ['xml', 'XML & Guide'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveSection(key)}
              className={`px-3 py-1.5 text-xs whitespace-nowrap shrink-0 ${
                activeSection === key
                  ? 'apple-segment-active font-medium'
                  : 'text-[#6E6E73]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* SECTION 0: AI BILL TO TALLY XML CONVERTER */}
        {activeSection === 'ai_converter' && <AiBillToTallyConverter />}

        {/* SECTION 1: INVOICE REGISTER + QUICK INSPECTOR */}
        {activeSection === 'invoices' && (
          <div className="space-y-6">
            <section className="apple-card overflow-hidden">
              {/* Table Toolbar */}
              <div className="px-6 py-4 border-b border-black/[0.06] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  {/* Apple Segmented Filter Tabs */}
                  <div className="apple-segmented inline-flex items-center">
                    {(
                      [
                        ['ALL', `All (${companyScopedInvoices.length})`],
                        [
                          'Purchase',
                          `Purchase (${
                            companyScopedInvoices.filter(
                              (i) => i.voucherType === 'Purchase'
                            ).length
                          })`,
                        ],
                        [
                          'Sales',
                          `Sales (${
                            companyScopedInvoices.filter(
                              (i) => i.voucherType === 'Sales'
                            ).length
                          })`,
                        ],
                      ] as const
                    ).map(([tabValue, label]) => (
                      <button
                        key={tabValue}
                        type="button"
                        onClick={() => setVoucherFilter(tabValue)}
                        className={`px-3 py-1 text-xs transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                          voucherFilter === tabValue
                            ? 'apple-segment-active font-medium'
                            : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* Apple Spotlight-style Search Input */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#86868B] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search Inv No, Company, GSTIN..."
                      className="apple-input pl-8 pr-3 py-1.5 text-xs w-64"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAddBlankManualBill}
                    className="apple-btn-secondary inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Blank Bill</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsBulkModalOpen(true)}
                    className="apple-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Add Multiple Bills</span>
                  </button>

                  <button
                    type="button"
                    disabled={invoicesForXml.length === 0}
                    onClick={() =>
                      exportCaAuditWorkingPaperCsv(invoicesForXml)
                    }
                    className="apple-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-[#1D8348]" />
                    <span>Export CA CSV</span>
                  </button>

                  {invoices.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setInvoices([]);
                        setActiveInvoiceId('');
                      }}
                      className="apple-btn-secondary px-3.5 py-1.5 text-xs font-medium text-[#FF3B30] whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Clear All
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleResetPreloaded}
                      className="apple-btn-secondary px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Load Demo Bills
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setActiveSection('xml')}
                    className="apple-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>Inspect XML</span>
                  </button>
                </div>
              </div>

              {/* Apple Numbers-Inspired Financial Data Grid */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-black/[0.06] bg-[#F5F5F7]/70 text-[11px] font-medium text-[#6E6E73]">
                      <th className="py-3 pl-6 pr-2 w-10">
                        <input
                          type="checkbox"
                          checked={
                            filteredInvoices.length > 0 &&
                            filteredInvoices.every((inv) => inv.selected)
                          }
                          onChange={(e) => {
                            const checked = e.target.checked;
                            const visibleIds = new Set(
                              filteredInvoices.map((f) => f.id)
                            );
                            setInvoices((prev) =>
                              prev.map((inv) =>
                                visibleIds.has(inv.id)
                                  ? { ...inv, selected: checked }
                                  : inv
                              )
                            );
                          }}
                          aria-label="Select all visible invoices"
                          className="rounded cursor-pointer"
                        />
                      </th>
                      <th className="py-3 px-3">Invoice No.</th>
                      <th className="py-3 px-3">Date</th>
                      <th className="py-3 px-3">Voucher Type</th>
                      <th className="py-3 px-3">
                        Seller &rarr; Buyer (Tally Party Ledger)
                      </th>
                      <th className="py-3 px-3">e-Way Bill &amp; Vehicle</th>
                      <th className="py-3 px-3 text-right">Qty</th>
                      <th className="py-3 px-3 text-right">Taxable Value</th>
                      <th className="py-3 px-3 text-right">GST Tax</th>
                      <th className="py-3 px-3 text-right">R/off</th>
                      <th className="py-3 px-3 text-right">Invoice Total</th>
                      <th className="py-3 pl-3 pr-6 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05] text-xs">
                    {filteredInvoices.length === 0 ? (
                      <tr>
                        <td
                          colSpan={12}
                          className="py-14 text-center text-[#6E6E73]"
                        >
                          <div className="max-w-md mx-auto space-y-3">
                            <p className="font-semibold text-[#1D1D1F] text-sm">
                              No GST invoices in the current view
                            </p>
                            <p className="text-xs text-[#6E6E73]">
                              Upload multiple PDF or image bills for any company,
                              add manual rows, or load the sample dataset.
                            </p>
                            <div className="flex items-center justify-center gap-2.5 pt-1">
                              <button
                                type="button"
                                onClick={() => setIsBulkModalOpen(true)}
                                className="apple-btn-primary px-4 py-2 text-xs font-medium cursor-pointer"
                              >
                                Bulk Upload Bills for Any Company
                              </button>
                              <button
                                type="button"
                                onClick={handleResetPreloaded}
                                className="apple-btn-secondary px-4 py-2 text-xs font-medium cursor-pointer"
                              >
                                Load Sample 10 Bills
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      filteredInvoices.map((inv) => {
                        const isSelectedRow = inv.id === activeInvoice?.id;
                        const partyInfo = getPartyDetailsForVoucher(inv);
                        const totalQty = inv.lineItems.reduce(
                          (acc, item) => acc + Number(item.quantity || 0),
                          0
                        );
                        const primaryUnit = inv.lineItems[0]?.unit || 'PCS';
                        const balance = verifyVoucherBalance(inv, tallyConfig);

                        return (
                          <tr
                            key={inv.id}
                            onClick={() => setActiveInvoiceId(inv.id)}
                            className={`transition-colors cursor-pointer ${
                              isSelectedRow
                                ? 'bg-[#0071E3]/[0.07]'
                                : 'hover:bg-[#F5F5F7]/70'
                            }`}
                          >
                            <td
                              className="py-3 pl-6 pr-2"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={inv.selected}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  setInvoices((prev) =>
                                    prev.map((item) =>
                                      item.id === inv.id
                                        ? { ...item, selected: checked }
                                        : item
                                    )
                                  );
                                }}
                                aria-label={`Select invoice ${inv.invoiceNumber}`}
                                className="rounded cursor-pointer"
                              />
                            </td>
                            <td className="py-3 px-3 font-mono font-semibold text-[#1D1D1F] whitespace-nowrap">
                              {inv.invoiceNumber}
                              {inv.sourcePageNumber && (
                                <span className="ml-1.5 text-[11px] font-normal text-[#86868B]">
                                  · Pg {inv.sourcePageNumber}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 font-mono tabular-nums text-[#6E6E73] whitespace-nowrap">
                              {inv.invoiceDate}
                            </td>
                            <td
                              className="py-3 px-3 whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  setInvoices((prev) =>
                                    prev.map((item) =>
                                      item.id === inv.id
                                        ? {
                                            ...item,
                                            voucherType:
                                              item.voucherType === 'Purchase'
                                                ? 'Sales'
                                                : 'Purchase',
                                          }
                                        : item
                                    )
                                  );
                                }}
                                title="Click to toggle between Purchase and Sales Voucher"
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#0071E3] hover:underline cursor-pointer"
                              >
                                <span>{inv.voucherType}</span>
                                <ArrowRightLeft className="w-3 h-3" />
                              </button>
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-medium text-[#1D1D1F] truncate max-w-[240px]">
                                {partyInfo.partyName}
                              </div>
                              <div className="text-[11px] text-[#86868B] truncate max-w-[240px]">
                                {inv.supplierName} &rarr; {inv.buyerName}
                              </div>
                            </td>
                            <td className="py-3 px-3 font-mono tabular-nums text-[#6E6E73] whitespace-nowrap">
                              <div>{inv.ewayBillNo || '—'}</div>
                              <div className="text-[11px] text-[#86868B]">
                                {inv.vehicleNo || 'No Vehicle'}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-[#1D1D1F] whitespace-nowrap">
                              {totalQty} {primaryUnit}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-[#1D1D1F] whitespace-nowrap">
                              {formatNumberIN(inv.taxableValue)}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-[#1D1D1F] whitespace-nowrap">
                              {formatNumberIN(
                                inv.igstAmount + inv.cgstAmount + inv.sgstAmount
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-[#6E6E73] whitespace-nowrap">
                              {inv.roundOff > 0
                                ? `+${inv.roundOff.toFixed(2)}`
                                : inv.roundOff.toFixed(2)}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#1D1D1F] whitespace-nowrap">
                              {formatINR(inv.totalAmount)}
                              <div className="text-[10px] font-normal text-[#1D8348]">
                                {balance.isBalanced
                                  ? 'Dr = Cr Balanced'
                                  : `Diff: ${balance.difference}`}
                              </div>
                            </td>
                            <td
                              className="py-3 pl-3 pr-6 text-right whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveInvoiceId(inv.id);
                                    setActiveSection('inspector');
                                  }}
                                  className="apple-btn-secondary px-3 py-1 text-xs font-medium cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDownloadXml([inv], 'combined')
                                  }
                                  className="apple-btn-dark px-3 py-1 text-xs font-medium cursor-pointer"
                                >
                                  XML
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteInvoice(inv.id)}
                                  className="p-1 text-[#86868B] hover:text-[#FF3B30] rounded cursor-pointer"
                                  title="Delete invoice"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Quick Split Preview of Currently Selected Invoice */}
            {activeInvoice && activeBalance && (
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                {/* Left 7 Cols: Line Items & Double-Entry Accounting Impact */}
                <div className="lg:col-span-7 apple-card p-6 flex flex-col justify-between space-y-5">
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] pb-4">
                      <div>
                        <div className="flex items-center gap-2 text-xs text-[#6E6E73]">
                          <span>Active Voucher Summary</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            {activeInvoice.invoiceDate}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{activeInvoice.supplyType}</span>
                        </div>
                        <h2 className="text-base font-semibold text-[#1D1D1F] mt-0.5">
                          Invoice {activeInvoice.invoiceNumber} —{' '}
                          {activeInvoice.voucherType} Voucher
                        </h2>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setActiveSection('inspector')}
                          className="apple-btn-secondary px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Open Full Editor
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadXml([activeInvoice], 'combined')
                          }
                          className="apple-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Export Single XML</span>
                        </button>
                      </div>
                    </div>

                    {/* Line Items Table */}
                    <div>
                      <div className="text-xs font-semibold text-[#1D1D1F] mb-2">
                        Extracted Stock Items (ALLINVENTORYENTRIES.LIST)
                      </div>
                      <div className="overflow-x-auto border border-black/[0.06] rounded-2xl">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-[#F5F5F7] border-b border-black/[0.06] text-[11px] font-medium text-[#6E6E73]">
                              <th className="py-2.5 px-3">#</th>
                              <th className="py-2.5 px-3">Stock Item Name</th>
                              <th className="py-2.5 px-3">HSN/SAC</th>
                              <th className="py-2.5 px-3 text-right">GST</th>
                              <th className="py-2.5 px-3 text-right">Qty</th>
                              <th className="py-2.5 px-3 text-right">
                                Rate (Incl. Tax)
                              </th>
                              <th className="py-2.5 px-3 text-right">
                                Rate (Taxable)
                              </th>
                              <th className="py-2.5 px-3 text-right">
                                Taxable Amount
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-black/[0.05]">
                            {activeInvoice.lineItems.map((item, idx) => (
                              <tr key={item.id}>
                                <td className="py-2.5 px-3 font-mono text-[#86868B]">
                                  {idx + 1}
                                </td>
                                <td className="py-2.5 px-3 font-medium text-[#1D1D1F]">
                                  {resolveStockItemName(item, tallyConfig)}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-[#6E6E73]">
                                  {item.hsnSac}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#6E6E73]">
                                  {item.gstRate}%
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-[#1D1D1F]">
                                  {item.quantity} {item.unit}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#86868B]">
                                  {formatNumberIN(item.rateInclTax)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#6E6E73]">
                                  {formatNumberIN(item.rateExclTax)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#1D1D1F]">
                                  {formatNumberIN(item.amount)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* Double Entry Accounting Table */}
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs font-semibold text-[#1D1D1F]">
                          Tally Prime Double-Entry Ledger Allocation
                        </span>
                        <span className="text-xs font-mono text-[#1D8348] font-medium">
                          Debit: {formatINR(activeBalance.totalDebit)} = Credit:{' '}
                          {formatINR(activeBalance.totalCredit)}
                        </span>
                      </div>
                      <div className="overflow-x-auto border border-black/[0.06] rounded-2xl">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-[#F5F5F7] border-b border-black/[0.06] text-[11px] font-medium text-[#6E6E73]">
                              <th className="py-2.5 px-3">Tally Ledger Name</th>
                              <th className="py-2.5 px-3">Ledger Role</th>
                              <th className="py-2.5 px-3">Dr / Cr</th>
                              <th className="py-2.5 px-3 text-right">
                                Tally XML AMOUNT Tag
                              </th>
                              <th className="py-2.5 px-3 text-right">
                                Debit (Dr)
                              </th>
                              <th className="py-2.5 px-3 text-right">
                                Credit (Cr)
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-black/[0.05]">
                            {activeBalance.entries.map((entry, idx) => (
                              <tr key={idx}>
                                <td className="py-2.5 px-3 font-medium text-[#1D1D1F]">
                                  {entry.ledgerName}
                                </td>
                                <td className="py-2.5 px-3 text-[#6E6E73]">
                                  {entry.role}
                                </td>
                                <td className="py-2.5 px-3 font-mono font-semibold text-[#1D1D1F]">
                                  {entry.isDebit ? 'Dr' : 'Cr'}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#6E6E73]">
                                  {entry.tallySignedAmount.toFixed(2)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-[#1D1D1F]">
                                  {entry.isDebit
                                    ? formatNumberIN(entry.amount)
                                    : '—'}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-[#1D1D1F]">
                                  {!entry.isDebit
                                    ? formatNumberIN(entry.amount)
                                    : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>

                  {/* e-Invoice & e-Way Metadata Footer */}
                  <div className="pt-3 border-t border-black/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs text-[#86868B] font-mono">
                    <span className="truncate max-w-md">
                      IRN: {activeInvoice.irn || 'N/A'}
                    </span>
                    <span>
                      Ack: {activeInvoice.ackNo || 'N/A'} · EWB:{' '}
                      {activeInvoice.ewayBillNo || 'N/A'} · Vehicle:{' '}
                      {activeInvoice.vehicleNo || 'N/A'}
                    </span>
                  </div>
                </div>

                {/* Right 5 Cols: Embedded Source Bill PDF or Image Viewer */}
                <div className="lg:col-span-5 apple-card p-6 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2 pb-4 border-b border-black/[0.06]">
                    <div>
                      <div className="text-xs text-[#6E6E73]">
                        Source Document Verification
                      </div>
                      <h3 className="text-sm font-semibold text-[#1D1D1F]">
                        {activeInvoice.sourceImageUrl
                          ? `Bill Image: ${
                              activeInvoice.sourceFileName || 'Scanned Photo'
                            }`
                          : uploadedPreviewUrl
                          ? activeInvoice.sourceFileName || 'Uploaded Document'
                          : `${
                              activeInvoice.sourceFileName ||
                              'Sales_Bill__N_S_ba49e135.pdf'
                            } (Page ${pdfViewPage})`}
                      </h3>
                    </div>

                    {activeInvoice.sourceImageUrl ||
                    (uploadedPreviewUrl &&
                      uploadedPreviewMime.startsWith('image/')) ? (
                      <div className="apple-segmented flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setImagePreviewZoom((z) =>
                              Math.max(0.5, Number((z - 0.25).toFixed(2)))
                            )
                          }
                          className="p-1 text-[#1D1D1F] hover:bg-white rounded-md cursor-pointer"
                          title="Zoom Out"
                        >
                          <ZoomOut className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setImagePreviewZoom(1)}
                          className="px-2 py-0.5 text-xs font-mono text-[#1D1D1F] hover:bg-white rounded-md cursor-pointer"
                        >
                          {Math.round(imagePreviewZoom * 100)}%
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setImagePreviewZoom((z) =>
                              Math.min(2.5, Number((z + 0.25).toFixed(2)))
                            )
                          }
                          className="p-1 text-[#1D1D1F] hover:bg-white rounded-md cursor-pointer"
                          title="Zoom In"
                        >
                          <ZoomIn className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      !uploadedPreviewUrl && (
                        <div className="apple-segmented flex items-center">
                          <button
                            type="button"
                            onClick={() =>
                              setPdfViewPage(
                                activeInvoice.sourcePageNumber || 1
                              )
                            }
                            className={`px-2.5 py-1 text-xs cursor-pointer ${
                              pdfViewPage ===
                              (activeInvoice.sourcePageNumber || 1)
                                ? 'apple-segment-active font-medium'
                                : 'text-[#6E6E73]'
                            }`}
                          >
                            Invoice (Pg {activeInvoice.sourcePageNumber || 1})
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPdfViewPage(
                                (activeInvoice.sourcePageNumber || 1) + 1
                              )
                            }
                            className={`px-2.5 py-1 text-xs cursor-pointer ${
                              pdfViewPage ===
                              (activeInvoice.sourcePageNumber || 1) + 1
                                ? 'apple-segment-active font-medium'
                                : 'text-[#6E6E73]'
                            }`}
                          >
                            e-Way Bill (Pg{' '}
                            {(activeInvoice.sourcePageNumber || 1) + 1})
                          </button>
                        </div>
                      )
                    )}
                  </div>

                  <div className="mt-4 flex-1 min-h-[420px] bg-[#F5F5F7] rounded-2xl overflow-auto border border-black/[0.06] flex items-center justify-center">
                    {activeInvoice.sourceImageUrl ||
                    (uploadedPreviewUrl &&
                      uploadedPreviewMime.startsWith('image/')) ? (
                      <img
                        src={
                          activeInvoice.sourceImageUrl ||
                          uploadedPreviewUrl ||
                          ''
                        }
                        alt="Uploaded GST Invoice"
                        referrerPolicy="no-referrer"
                        style={{
                          transform: `scale(${imagePreviewZoom})`,
                          transformOrigin: 'top center',
                        }}
                        className="w-full h-full object-contain max-h-[480px] transition-transform duration-150"
                      />
                    ) : (
                      <iframe
                        key={`${uploadedPreviewUrl || SAMPLE_PDF_URL}-${pdfViewPage}`}
                        src={`${
                          uploadedPreviewUrl || SAMPLE_PDF_URL
                        }#page=${pdfViewPage}&view=FitH`}
                        title="GST Invoice Document Preview"
                        className="w-full h-[460px] border-0"
                      />
                    )}
                  </div>
                </div>
              </section>
            )}
          </div>
        )}

        {/* SECTION 2: FULL BILL INSPECTOR & LINE-BY-LINE EDITOR */}
        {activeSection === 'inspector' && activeInvoice && activeBalance && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left 7 Cols: Editable Invoice Fields & Line Items */}
            <div className="lg:col-span-7 apple-card p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-black/[0.06]">
                <div>
                  <div className="text-xs text-[#6E6E73]">
                    Interactive Voucher Editor
                  </div>
                  <h2 className="text-lg font-semibold text-[#1D1D1F]">
                    Edit Invoice {activeInvoice.invoiceNumber}
                  </h2>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={activeInvoice.id}
                    onChange={(e) => setActiveInvoiceId(e.target.value)}
                    aria-label="Select invoice to inspect"
                    className="apple-input px-3 py-1.5 text-xs font-mono"
                  >
                    {companyScopedInvoices.map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.invoiceNumber} ({inv.invoiceDate}) —{' '}
                        {formatINR(inv.totalAmount)}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() =>
                      setShowSourcePdf((prevShow) => !prevShow)
                    }
                    className="apple-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{showSourcePdf ? 'Hide PDF' : 'Show PDF'}</span>
                  </button>
                </div>
              </div>

              {/* Core Voucher Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                    Invoice Number
                  </label>
                  <input
                    type="text"
                    value={activeInvoice.invoiceNumber}
                    onChange={(e) =>
                      updateActiveInvoice((inv) => ({
                        ...inv,
                        invoiceNumber: e.target.value,
                      }))
                    }
                    className="apple-input w-full px-3 py-2 text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                    Invoice Date (YYYY-MM-DD)
                  </label>
                  <input
                    type="date"
                    value={activeInvoice.invoiceDate}
                    onChange={(e) =>
                      updateActiveInvoice((inv) => ({
                        ...inv,
                        invoiceDate: e.target.value,
                      }))
                    }
                    className="apple-input w-full px-3 py-2 text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                    Tally Voucher Type
                  </label>
                  <select
                    value={activeInvoice.voucherType}
                    onChange={(e) =>
                      updateActiveInvoice((inv) => ({
                        ...inv,
                        voucherType: e.target.value as VoucherType,
                      }))
                    }
                    className="apple-input w-full px-3 py-2 text-xs font-medium"
                  >
                    <option value="Purchase">Purchase Voucher</option>
                    <option value="Sales">Sales Voucher</option>
                    <option value="Debit Note">
                      Debit Note (Purchase Return)
                    </option>
                    <option value="Credit Note">
                      Credit Note (Sales Return)
                    </option>
                  </select>
                </div>

                {(activeInvoice.voucherType === 'Credit Note' ||
                  activeInvoice.voucherType === 'Debit Note') && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                        Original Invoice No.
                      </label>
                      <input
                        type="text"
                        value={activeInvoice.originalInvoiceNo || ''}
                        onChange={(e) =>
                          updateActiveInvoice((inv) => ({
                            ...inv,
                            originalInvoiceNo: e.target.value,
                          }))
                        }
                        placeholder="e.g. INV/25-26/192"
                        className="apple-input w-full px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                        Original Invoice Date
                      </label>
                      <input
                        type="date"
                        value={
                          activeInvoice.originalInvoiceDate ||
                          activeInvoice.invoiceDate
                        }
                        onChange={(e) =>
                          updateActiveInvoice((inv) => ({
                            ...inv,
                            originalInvoiceDate: e.target.value,
                          }))
                        }
                        className="apple-input w-full px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                    GST Supply Type
                  </label>
                  <select
                    value={activeInvoice.supplyType}
                    onChange={(e) => {
                      const nextSupply = e.target.value as SupplyType;
                      updateActiveInvoice((inv) => {
                        const totals = recalculateInvoiceTotals(
                          inv.lineItems,
                          nextSupply,
                          inv.freightAmount,
                          inv.discountAmount,
                          inv.tcsAmount
                        );
                        return {
                          ...inv,
                          supplyType: nextSupply,
                          ...totals,
                        };
                      });
                    }}
                    className="apple-input w-full px-3 py-2 text-xs font-medium"
                  >
                    <option value="Inter-State">Inter-State (IGST)</option>
                    <option value="Intra-State">
                      Intra-State (CGST + SGST)
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                    e-Way Bill No.
                  </label>
                  <input
                    type="text"
                    value={activeInvoice.ewayBillNo}
                    onChange={(e) =>
                      updateActiveInvoice((inv) => ({
                        ...inv,
                        ewayBillNo: e.target.value,
                      }))
                    }
                    className="apple-input w-full px-3 py-2 text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                    Motor Vehicle No.
                  </label>
                  <input
                    type="text"
                    value={activeInvoice.vehicleNo}
                    onChange={(e) =>
                      updateActiveInvoice((inv) => ({
                        ...inv,
                        vehicleNo: e.target.value,
                      }))
                    }
                    className="apple-input w-full px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              {/* Supplier & Buyer Details with CA Modulo-36 GSTIN Validation */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-black/[0.06]">
                <div className="apple-subcard p-4 space-y-3">
                  <div className="text-xs font-semibold text-[#1D1D1F]">
                    Supplier (Seller) Details
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6E6E73] mb-1">
                      Supplier Name
                    </label>
                    <input
                      type="text"
                      value={activeInvoice.supplierName}
                      onChange={(e) =>
                        updateActiveInvoice((inv) => ({
                          ...inv,
                          supplierName: e.target.value,
                        }))
                      }
                      className="apple-input w-full px-3 py-1.5 text-xs bg-white"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#6E6E73] mb-1">
                        Supplier GSTIN
                      </label>
                      <input
                        type="text"
                        value={activeInvoice.supplierGstin}
                        onChange={(e) =>
                          updateActiveInvoice((inv) => ({
                            ...inv,
                            supplierGstin: e.target.value.toUpperCase(),
                          }))
                        }
                        className="apple-input w-full px-3 py-1.5 text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#6E6E73] mb-1">
                        Supplier State
                      </label>
                      <input
                        type="text"
                        value={activeInvoice.supplierState}
                        onChange={(e) =>
                          updateActiveInvoice((inv) => ({
                            ...inv,
                            supplierState: e.target.value,
                          }))
                        }
                        className="apple-input w-full px-3 py-1.5 text-xs bg-white"
                      />
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-[#6E6E73]">
                    {validateGstin(activeInvoice.supplierGstin).message}
                  </div>
                </div>

                <div className="apple-subcard p-4 space-y-3">
                  <div className="text-xs font-semibold text-[#1D1D1F]">
                    Buyer (Bill To) Details
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#6E6E73] mb-1">
                      Buyer Name
                    </label>
                    <input
                      type="text"
                      value={activeInvoice.buyerName}
                      onChange={(e) =>
                        updateActiveInvoice((inv) => ({
                          ...inv,
                          buyerName: e.target.value,
                        }))
                      }
                      className="apple-input w-full px-3 py-1.5 text-xs bg-white"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-[#6E6E73] mb-1">
                        Buyer GSTIN
                      </label>
                      <input
                        type="text"
                        value={activeInvoice.buyerGstin}
                        onChange={(e) =>
                          updateActiveInvoice((inv) => ({
                            ...inv,
                            buyerGstin: e.target.value.toUpperCase(),
                          }))
                        }
                        className="apple-input w-full px-3 py-1.5 text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#6E6E73] mb-1">
                        Place of Supply / State
                      </label>
                      <input
                        type="text"
                        value={activeInvoice.buyerState}
                        onChange={(e) =>
                          updateActiveInvoice((inv) => ({
                            ...inv,
                            buyerState: e.target.value,
                            placeOfSupply: e.target.value,
                          }))
                        }
                        className="apple-input w-full px-3 py-1.5 text-xs bg-white"
                      />
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-[#6E6E73]">
                    {validateGstin(activeInvoice.buyerGstin).message}
                  </div>
                </div>
              </div>

              {/* Editable Line Items */}
              <div className="pt-3 border-t border-black/[0.06] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-[#1D1D1F]">
                    Inventory Line Items (Multi-Rate GST &amp; Chassis/Batch
                    Ready)
                  </div>
                  <button
                    type="button"
                    onClick={handleAddLineItem}
                    className="apple-btn-secondary inline-flex items-center gap-1 px-3 py-1 text-xs font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Line Item</span>
                  </button>
                </div>

                <div className="overflow-x-auto border border-black/[0.06] rounded-2xl">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#F5F5F7] border-b border-black/[0.06] text-[11px] font-medium text-[#6E6E73]">
                        <th className="py-2.5 px-2.5">Description of Goods</th>
                        <th className="py-2.5 px-1.5 w-20">HSN</th>
                        <th className="py-2.5 px-1.5 w-16">GST%</th>
                        <th className="py-2.5 px-1.5 w-14 text-right">Qty</th>
                        <th className="py-2.5 px-1.5 w-24 text-right">
                          Rate (Incl)
                        </th>
                        <th className="py-2.5 px-1.5 w-24 text-right">
                          Rate (Taxable)
                        </th>
                        <th className="py-2.5 px-1.5 w-24 text-right">
                          Amount
                        </th>
                        <th className="py-2.5 px-1.5 w-24">Chassis/Batch</th>
                        <th className="py-2.5 px-1 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/[0.05]">
                      {activeInvoice.lineItems.map((item) => (
                        <tr key={item.id}>
                          <td className="p-1.5">
                            <input
                              type="text"
                              value={item.description}
                              onChange={(e) =>
                                handleUpdateLineItem(
                                  item.id,
                                  'description',
                                  e.target.value
                                )
                              }
                              className="apple-input w-full px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="text"
                              value={item.hsnSac}
                              onChange={(e) =>
                                handleUpdateLineItem(
                                  item.id,
                                  'hsnSac',
                                  e.target.value
                                )
                              }
                              className="apple-input w-full px-1.5 py-1 text-xs font-mono"
                            />
                          </td>
                          <td className="p-1.5">
                            <select
                              value={item.gstRate}
                              onChange={(e) =>
                                handleUpdateLineItem(
                                  item.id,
                                  'gstRate',
                                  Number(e.target.value)
                                )
                              }
                              className="apple-input w-full px-1 py-1 text-xs font-mono"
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
                              step="1"
                              value={item.quantity}
                              onChange={(e) =>
                                handleUpdateLineItem(
                                  item.id,
                                  'quantity',
                                  Number(e.target.value)
                                )
                              }
                              className="apple-input w-full px-1.5 py-1 text-xs font-mono text-right"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              step="0.01"
                              value={item.rateInclTax}
                              onChange={(e) =>
                                handleUpdateLineItem(
                                  item.id,
                                  'rateInclTax',
                                  Number(e.target.value)
                                )
                              }
                              className="apple-input w-full px-1.5 py-1 text-xs font-mono text-right"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              step="0.01"
                              value={item.rateExclTax}
                              onChange={(e) =>
                                handleUpdateLineItem(
                                  item.id,
                                  'rateExclTax',
                                  Number(e.target.value)
                                )
                              }
                              className="apple-input w-full px-1.5 py-1 text-xs font-mono text-right"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              step="0.01"
                              value={item.amount}
                              onChange={(e) =>
                                handleUpdateLineItem(
                                  item.id,
                                  'amount',
                                  Number(e.target.value)
                                )
                              }
                              className="apple-input w-full px-1.5 py-1 text-xs font-mono font-semibold text-right"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="text"
                              value={item.batchOrChassisNo || ''}
                              onChange={(e) =>
                                handleUpdateLineItem(
                                  item.id,
                                  'batchOrChassisNo',
                                  e.target.value
                                )
                              }
                              placeholder="Optional"
                              className="apple-input w-full px-1.5 py-1 text-xs font-mono"
                            />
                          </td>
                          <td className="p-1 text-center">
                            <button
                              type="button"
                              onClick={() => handleDeleteLineItem(item.id)}
                              disabled={activeInvoice.lineItems.length <= 1}
                              className="p-1 text-[#86868B] hover:text-[#FF3B30] disabled:opacity-30 cursor-pointer"
                              title="Remove item"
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

              {/* Additional Charges (Freight, Discount, TCS) & Totals Summary Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-black/[0.06]">
                <div>
                  <label className="block text-[11px] text-[#6E6E73] mb-1">
                    Taxable Value
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={activeInvoice.taxableValue}
                    onChange={(e) =>
                      updateActiveInvoice((inv) => ({
                        ...inv,
                        taxableValue: Number(e.target.value),
                      }))
                    }
                    className="apple-input w-full px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6E6E73] mb-1">
                    IGST Amount
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={activeInvoice.igstAmount}
                    onChange={(e) =>
                      updateActiveInvoice((inv) => ({
                        ...inv,
                        igstAmount: Number(e.target.value),
                      }))
                    }
                    className="apple-input w-full px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6E6E73] mb-1">
                    CGST + SGST
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={Number(
                      (
                        activeInvoice.cgstAmount + activeInvoice.sgstAmount
                      ).toFixed(2)
                    )}
                    onChange={(e) => {
                      const half = Number(
                        (Number(e.target.value) / 2).toFixed(2)
                      );
                      updateActiveInvoice((inv) => ({
                        ...inv,
                        cgstAmount: half,
                        sgstAmount: half,
                      }));
                    }}
                    className="apple-input w-full px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6E6E73] mb-1">
                    Freight / Other (+)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={activeInvoice.freightAmount || 0}
                    onChange={(e) => {
                      const freightVal = Number(e.target.value);
                      updateActiveInvoice((inv) => {
                        const totals = recalculateInvoiceTotals(
                          inv.lineItems,
                          inv.supplyType,
                          freightVal,
                          inv.discountAmount,
                          inv.tcsAmount
                        );
                        return {
                          ...inv,
                          freightAmount: freightVal,
                          ...totals,
                        };
                      });
                    }}
                    className="apple-input w-full px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6E6E73] mb-1">
                    Trade Discount (-)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={activeInvoice.discountAmount || 0}
                    onChange={(e) => {
                      const discVal = Number(e.target.value);
                      updateActiveInvoice((inv) => {
                        const totals = recalculateInvoiceTotals(
                          inv.lineItems,
                          inv.supplyType,
                          inv.freightAmount,
                          discVal,
                          inv.tcsAmount
                        );
                        return {
                          ...inv,
                          discountAmount: discVal,
                          ...totals,
                        };
                      });
                    }}
                    className="apple-input w-full px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6E6E73] mb-1">
                    TCS / TDS (+)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={activeInvoice.tcsAmount || 0}
                    onChange={(e) => {
                      const tcsVal = Number(e.target.value);
                      updateActiveInvoice((inv) => {
                        const totals = recalculateInvoiceTotals(
                          inv.lineItems,
                          inv.supplyType,
                          inv.freightAmount,
                          inv.discountAmount,
                          tcsVal
                        );
                        return {
                          ...inv,
                          tcsAmount: tcsVal,
                          ...totals,
                        };
                      });
                    }}
                    className="apple-input w-full px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#6E6E73] mb-1">
                    Round Off (+/-)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={activeInvoice.roundOff}
                    onChange={(e) =>
                      updateActiveInvoice((inv) => ({
                        ...inv,
                        roundOff: Number(e.target.value),
                      }))
                    }
                    className="apple-input w-full px-2.5 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-[#1D1D1F] mb-1">
                    Invoice Total
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={activeInvoice.totalAmount}
                    onChange={(e) =>
                      updateActiveInvoice((inv) => ({
                        ...inv,
                        totalAmount: Number(e.target.value),
                      }))
                    }
                    className="apple-input w-full px-2.5 py-1.5 text-xs font-mono font-bold text-[#1D8348]"
                  />
                </div>
              </div>
            </div>

            {/* Right 5 Cols: Source PDF / Image + Controls */}
            <div className="lg:col-span-5 space-y-6">
              {showSourcePdf && (
                <div className="apple-card p-6">
                  <div className="flex items-center justify-between pb-3 border-b border-black/[0.06]">
                    <span className="text-xs font-semibold text-[#1D1D1F]">
                      {activeInvoice.sourceImageUrl
                        ? `Original Bill Image (${
                            activeInvoice.sourceFileName || 'Photo'
                          })`
                        : `Original Bill Scan (Pg ${pdfViewPage})`}
                    </span>
                    {activeInvoice.sourceImageUrl ||
                    (uploadedPreviewUrl &&
                      uploadedPreviewMime.startsWith('image/')) ? (
                      <div className="apple-segmented flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setImagePreviewZoom((z) =>
                              Math.max(0.5, Number((z - 0.25).toFixed(2)))
                            )
                          }
                          className="px-2 py-1 text-xs rounded cursor-pointer"
                        >
                          Zoom -
                        </button>
                        <button
                          type="button"
                          onClick={() => setImagePreviewZoom(1)}
                          className="px-2 py-1 text-xs font-mono rounded cursor-pointer"
                        >
                          {Math.round(imagePreviewZoom * 100)}%
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setImagePreviewZoom((z) =>
                              Math.min(2.5, Number((z + 0.25).toFixed(2)))
                            )
                          }
                          className="px-2 py-1 text-xs rounded cursor-pointer"
                        >
                          Zoom +
                        </button>
                      </div>
                    ) : (
                      <div className="apple-segmented flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setPdfViewPage((p) => Math.max(1, p - 1))
                          }
                          className="px-2.5 py-1 text-xs rounded cursor-pointer"
                        >
                          Prev Pg
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPdfViewPage((p) => Math.min(20, p + 1))
                          }
                          className="px-2.5 py-1 text-xs rounded cursor-pointer"
                        >
                          Next Pg
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="mt-4 h-[520px] bg-[#F5F5F7] rounded-2xl overflow-auto border border-black/[0.06] flex items-center justify-center">
                    {activeInvoice.sourceImageUrl ||
                    (uploadedPreviewUrl &&
                      uploadedPreviewMime.startsWith('image/')) ? (
                      <img
                        src={
                          activeInvoice.sourceImageUrl ||
                          uploadedPreviewUrl ||
                          ''
                        }
                        alt="Uploaded Bill"
                        referrerPolicy="no-referrer"
                        style={{
                          transform: `scale(${imagePreviewZoom})`,
                          transformOrigin: 'top center',
                        }}
                        className="w-full h-full object-contain transition-transform duration-150"
                      />
                    ) : (
                      <iframe
                        key={`inspector-${
                          uploadedPreviewUrl || SAMPLE_PDF_URL
                        }-${pdfViewPage}`}
                        src={`${
                          uploadedPreviewUrl || SAMPLE_PDF_URL
                        }#page=${pdfViewPage}&view=FitH`}
                        title="Original Bill PDF"
                        className="w-full h-full border-0"
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* SECTION 2.5: CA STATUTORY AUDIT & GSTR-2B RECONCILIATION */}
        {activeSection === 'audit' && (
          <CaAuditAndReconPanel
            invoices={companyScopedInvoices}
            tallyConfig={tallyConfig}
            setTallyConfig={setTallyConfig}
            onSelectInvoiceForEdit={(invId) => {
              setActiveInvoiceId(invId);
              setActiveSection('inspector');
            }}
          />
        )}

        {/* SECTION 3: TALLY PRIME LEDGER & MASTER CONFIGURATION */}
        {activeSection === 'mapping' && (
          <section className="apple-card p-6 sm:p-7 max-w-4xl space-y-6">
            <div className="border-b border-black/[0.06] pb-4">
              <div className="text-xs text-[#6E6E73]">
                Tally Prime Chart of Accounts Configuration
              </div>
              <h2 className="text-lg font-semibold text-[#1D1D1F] mt-0.5">
                Ledger Names &amp; Master Auto-Creation Rules
              </h2>
              <p className="text-xs text-[#6E6E73] mt-1">
                Match these ledger names with any Tally Prime company, or keep{' '}
                <span className="font-semibold text-[#1D1D1F]">
                  Include Master Definitions
                </span>{' '}
                enabled so Tally Prime automatically creates any missing
                Ledgers, Stock Items, HSN codes, and Units upon import.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-medium text-[#1D1D1F] mb-1">
                  Target Tally Prime Company Name (&lt;SVCURRENTCOMPANY&gt;)
                </label>
                <input
                  type="text"
                  value={tallyConfig.companyName}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      companyName: e.target.value,
                    }))
                  }
                  placeholder="Leave blank to import into whichever company is open in Tally"
                  className="apple-input w-full px-3 py-2 text-xs"
                />
                <p className="mt-1 text-[11px] text-[#86868B]">
                  Specify the exact Tally company name or leave blank to import
                  into whichever company is currently active in Tally Prime.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#1D1D1F] mb-1">
                  Target Company GSTIN (For Auto-Classifying Sales vs Purchase)
                </label>
                <input
                  type="text"
                  value={tallyConfig.companyGstin || ''}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      companyGstin: e.target.value.toUpperCase(),
                    }))
                  }
                  placeholder="e.g. 27AABCA1234F1Z5"
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
                <p className="mt-1 text-[11px] text-[#86868B]">
                  When set, bills where this GSTIN is Seller become Sales, and
                  bills where this GSTIN is Buyer become Purchase.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  Inter-State Purchase Ledger Name (IGST)
                </label>
                <input
                  type="text"
                  value={tallyConfig.purchaseInterStateLedger}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      purchaseInterStateLedger: e.target.value,
                    }))
                  }
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  Inter-State Sales Ledger Name (IGST)
                </label>
                <input
                  type="text"
                  value={tallyConfig.salesInterStateLedger}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      salesInterStateLedger: e.target.value,
                    }))
                  }
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  Intra-State (Local) Purchase Ledger Name
                </label>
                <input
                  type="text"
                  value={tallyConfig.purchaseIntraStateLedger}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      purchaseIntraStateLedger: e.target.value,
                    }))
                  }
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  Intra-State (Local) Sales Ledger Name
                </label>
                <input
                  type="text"
                  value={tallyConfig.salesIntraStateLedger}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      salesIntraStateLedger: e.target.value,
                    }))
                  }
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  IGST Duty Ledger Name
                </label>
                <input
                  type="text"
                  value={tallyConfig.igstLedger}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      igstLedger: e.target.value,
                    }))
                  }
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  CGST Duty Ledger Name
                </label>
                <input
                  type="text"
                  value={tallyConfig.cgstLedger}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      cgstLedger: e.target.value,
                    }))
                  }
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  SGST / UTGST Duty Ledger Name
                </label>
                <input
                  type="text"
                  value={tallyConfig.sgstLedger}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      sgstLedger: e.target.value,
                    }))
                  }
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  Round Off Ledger Name
                </label>
                <input
                  type="text"
                  value={tallyConfig.roundOffLedger}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      roundOffLedger: e.target.value,
                    }))
                  }
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  Freight &amp; Forwarding Ledger Name
                </label>
                <input
                  type="text"
                  value={tallyConfig.freightLedger || ''}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      freightLedger: e.target.value,
                    }))
                  }
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  Trade Discount Ledger Name
                </label>
                <input
                  type="text"
                  value={tallyConfig.discountLedger || ''}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      discountLedger: e.target.value,
                    }))
                  }
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  TCS / TDS Ledger Name
                </label>
                <input
                  type="text"
                  value={tallyConfig.tcsLedger || ''}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      tcsLedger: e.target.value,
                    }))
                  }
                  className="apple-input w-full px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                  Debit Note / Credit Note Return Ledgers
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={tallyConfig.debitNoteLedger || 'Purchase Return'}
                    onChange={(e) =>
                      setTallyConfig((prev) => ({
                        ...prev,
                        debitNoteLedger: e.target.value,
                      }))
                    }
                    placeholder="Purchase Return"
                    className="apple-input w-full px-2.5 py-2 text-xs font-mono"
                  />
                  <input
                    type="text"
                    value={tallyConfig.creditNoteLedger || 'Sales Return'}
                    onChange={(e) =>
                      setTallyConfig((prev) => ({
                        ...prev,
                        creditNoteLedger: e.target.value,
                      }))
                    }
                    placeholder="Sales Return"
                    className="apple-input w-full px-2.5 py-2 text-xs font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-black/[0.06] space-y-3">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tallyConfig.splitStockItemsByRate}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      splitStockItemsByRate: e.target.checked,
                    }))
                  }
                  className="mt-0.5 rounded"
                />
                <div>
                  <div className="text-xs font-semibold text-[#1D1D1F]">
                    Split Stock Items by Rate Tier (SKU Model Separation)
                  </div>
                  <div className="text-xs text-[#6E6E73]">
                    Appends unit rate tier to identical item names billed at
                    different rates so Tally maintains separate inventory
                    valuation per price variant.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tallyConfig.autoSplitLedgersByGstRate}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      autoSplitLedgersByGstRate: e.target.checked,
                    }))
                  }
                  className="mt-0.5 rounded"
                />
                <div>
                  <div className="text-xs font-semibold text-[#1D1D1F]">
                    Auto-Split Sales/Purchase Ledgers by GST Slab (@ 5%, @ 12%,
                    @ 18%, @ 28%)
                  </div>
                  <div className="text-xs text-[#6E6E73]">
                    Automatically routes mixed-rate line items to their
                    matching GST rate ledger for clean GSTR-1 and GSTR-3B
                    reporting.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tallyConfig.includeEwayAndEinvoice}
                  onChange={(e) =>
                    setTallyConfig((prev) => ({
                      ...prev,
                      includeEwayAndEinvoice: e.target.checked,
                    }))
                  }
                  className="mt-0.5 rounded"
                />
                <div>
                  <div className="text-xs font-semibold text-[#1D1D1F]">
                    Include e-Invoice (IRN, Ack No, Ack Date) &amp; e-Way Bill
                    tags in Voucher XML
                  </div>
                  <div className="text-xs text-[#6E6E73]">
                    Populates IRN, IRNACKNO, TEMPGSTEWAYBILLNUMBER,
                    BASICSHIPVEHICLENO, and structured Voucher Narration.
                  </div>
                </div>
              </label>
            </div>
          </section>
        )}

        {/* SECTION 4: TALLY PRIME XML PREVIEW & DOWNLOAD */}
        {activeSection === 'xml' && (
          <section className="apple-card overflow-hidden">
            <div className="p-6 border-b border-black/[0.06] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div>
                <div className="text-xs text-[#6E6E73]">
                  Tally Prime ENVELOPE XML Generator · Target Company:{' '}
                  <span className="font-mono font-semibold text-[#1D1D1F]">
                    {tallyConfig.companyName.trim() ||
                      'Any Open Tally Company'}
                  </span>
                </div>
                <h2 className="text-lg font-semibold text-[#1D1D1F]">
                  Ready-to-Import Tally Prime XML ({invoicesForXml.length}{' '}
                  {invoicesForXml.length === 1 ? 'Voucher' : 'Vouchers'})
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {/* Scope Selector */}
                <div className="apple-segmented flex items-center">
                  <button
                    type="button"
                    onClick={() => setXmlScope('selected')}
                    className={`px-3 py-1 text-xs cursor-pointer ${
                      xmlScope === 'selected'
                        ? 'apple-segment-active font-medium'
                        : 'text-[#6E6E73]'
                    }`}
                  >
                    All Selected (
                    {selectedInvoices.length || companyScopedInvoices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setXmlScope('active')}
                    className={`px-3 py-1 text-xs cursor-pointer ${
                      xmlScope === 'active'
                        ? 'apple-segment-active font-medium'
                        : 'text-[#6E6E73]'
                    }`}
                  >
                    Active Bill ({activeInvoice?.invoiceNumber || 'None'})
                  </button>
                </div>

                {/* XML Mode Selector */}
                <div className="apple-segmented flex items-center">
                  <button
                    type="button"
                    onClick={() => setXmlExportMode('combined')}
                    className={`px-3 py-1 text-xs cursor-pointer ${
                      xmlExportMode === 'combined'
                        ? 'apple-segment-active font-medium'
                        : 'text-[#6E6E73]'
                    }`}
                  >
                    Masters + Vouchers
                  </button>
                  <button
                    type="button"
                    onClick={() => setXmlExportMode('vouchers_only')}
                    className={`px-3 py-1 text-xs cursor-pointer ${
                      xmlExportMode === 'vouchers_only'
                        ? 'apple-segment-active font-medium'
                        : 'text-[#6E6E73]'
                    }`}
                  >
                    Vouchers Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setXmlExportMode('masters_only')}
                    className={`px-3 py-1 text-xs cursor-pointer ${
                      xmlExportMode === 'masters_only'
                        ? 'apple-segment-active font-medium'
                        : 'text-[#6E6E73]'
                    }`}
                  >
                    Masters Only
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCopyXml}
                  className="apple-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium cursor-pointer"
                >
                  {copiedXml ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#1D8348]" />
                      <span>Copied XML</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy XML</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={invoicesForXml.length === 0}
                  onClick={() => handleDownloadXml()}
                  className="apple-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .XML File</span>
                </button>
              </div>
            </div>

            {/* macOS Sequoia Dark Code Viewer */}
            <div className="bg-[#1D1D1F] text-[#F5F5F7] p-6 overflow-x-auto max-h-[640px]">
              <pre className="text-xs font-mono leading-relaxed">
                <code>{generatedXml}</code>
              </pre>
            </div>
          </section>
        )}

        {/* SECTION 5: TALLY PRIME IMPORT GUIDE (shown under XML & Guide tab) */}
        {activeSection === 'xml' && (
          <section className="apple-card p-6 sm:p-7 max-w-4xl space-y-6">
            <div className="border-b border-black/[0.06] pb-4">
              <div className="text-xs text-[#6E6E73]">
                Step-by-Step Tally Prime Integration for Any Company
              </div>
              <h2 className="text-lg font-semibold text-[#1D1D1F] mt-0.5">
                How to Import Your Generated XML File into Tally Prime
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="apple-subcard p-4 space-y-2">
                <div className="text-sm font-semibold text-[#1D1D1F]">
                  01. Select or Enter Any Company
                </div>
                <p className="text-xs text-[#6E6E73] leading-relaxed">
                  Select your target company in the{' '}
                  <span className="font-medium text-[#1D1D1F]">Company</span>{' '}
                  bar (or leave it blank to import directly into whichever
                  company is currently open in Tally Prime). If you provide your
                  company&apos;s GSTIN, bills are automatically classified as{' '}
                  <span className="font-medium text-[#1D1D1F]">Sales</span> or{' '}
                  <span className="font-medium text-[#1D1D1F]">Purchase</span>.
                </p>
              </div>

              <div className="apple-subcard p-4 space-y-2">
                <div className="text-sm font-semibold text-[#1D1D1F]">
                  02. Download Combined XML
                </div>
                <p className="text-xs text-[#6E6E73] leading-relaxed">
                  Click{' '}
                  <span className="font-medium text-[#1D1D1F]">
                    Download Tally XML
                  </span>{' '}
                  in the top bar. By default, the file includes both Master
                  definitions (Party Ledgers with GSTIN, Stock Items with HSN
                  codes, Units, GST Duty &amp; Round Off Ledgers) and the
                  balanced Inventory Vouchers.
                </p>
              </div>

              <div className="apple-subcard p-4 space-y-2">
                <div className="text-sm font-semibold text-[#1D1D1F]">
                  03. Import in Tally Prime (Alt + O)
                </div>
                <p className="text-xs text-[#6E6E73] leading-relaxed">
                  Open your company in Tally Prime. Press{' '}
                  <span className="font-mono font-medium text-[#1D1D1F]">
                    Alt + O
                  </span>{' '}
                  (Import) &rarr; select{' '}
                  <span className="font-medium text-[#1D1D1F]">
                    Transactions
                  </span>{' '}
                  &rarr; choose{' '}
                  <span className="font-mono text-[#1D1D1F]">
                    XML (Data Interchange)
                  </span>{' '}
                  and select the downloaded `.xml` file.
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-black/[0.06] flex items-center justify-between">
              <div className="text-xs text-[#6E6E73]">
                Need to verify any error log in Tally Prime? Check{' '}
                <span className="font-mono text-[#1D1D1F]">
                  Alt + O &rarr; Exceptions / Tally.imp
                </span>
                .
              </div>
              <button
                type="button"
                disabled={invoicesForXml.length === 0}
                onClick={() => handleDownloadXml()}
                className="apple-btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs font-medium disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Combined Tally XML Now</span>
              </button>
            </div>
          </section>
        )}
      </main>

      {/* Bulk Multi-Bill Upload & Spreadsheet Modal */}
      <BulkBillUploadModal
        isOpen={isBulkModalOpen}
        onClose={() => setIsBulkModalOpen(false)}
        companies={allAvailableCompanies}
        activeCompanyId={activeCompanyId}
        currentCompanyName={tallyConfig.companyName}
        currentCompanyGstin={tallyConfig.companyGstin || ''}
        defaultRole={tallyConfig.defaultRole}
        tallyConfig={tallyConfig}
        onBatchComplete={(newInvoices, replaceExisting, companyUpdate) => {
          if (companyUpdate) {
            setTallyConfig((prev) => ({
              ...prev,
              companyName: companyUpdate.companyName,
              companyGstin: companyUpdate.companyGstin,
              defaultRole: companyUpdate.role,
            }));

            if (companyUpdate.companyName) {
              const exists = companies.some(
                (c) =>
                  c.name.toLowerCase() ===
                  companyUpdate.companyName.toLowerCase()
              );
              if (!exists) {
                const newComp: CompanyProfile = {
                  id: `comp-batch-${Date.now()}`,
                  name: companyUpdate.companyName,
                  tallyCompanyName: companyUpdate.companyName,
                  gstin: companyUpdate.companyGstin,
                  stateName: '',
                  defaultRole: companyUpdate.role,
                };
                setCompanies((prev) => [...prev, newComp]);
                setActiveCompanyId(newComp.id);
              }
            }
          }

          if (replaceExisting) {
            setInvoices(newInvoices);
          } else {
            setInvoices((prev) => [...newInvoices, ...prev]);
          }
          if (newInvoices.length > 0) {
            setActiveInvoiceId(newInvoices[0].id);
            setLastUploadedBatchCount(newInvoices.length);
            setReplaceOnDirectUpload(false);
          }
          setActiveSection('invoices');
        }}
      />

      {/* Dedicated Image Bill Scanner Modal */}
      <ImageBillScannerModal
        isOpen={isImageScannerOpen}
        onClose={() => setIsImageScannerOpen(false)}
        defaultVoucherType={
          tallyConfig.defaultRole === 'supplier_sales' ? 'Sales' : 'Purchase'
        }
        onExtractSuccess={(rawInvoices, primaryImageDataUrl, fileNameLabel) => {
          const mapped: TaxInvoice[] = rawInvoices.map(
            (raw: any, idx: number) => {
              const invId = `inv-img-${Date.now()}-${idx}`;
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
                tallyConfig.companyName,
                tallyConfig.companyGstin || '',
                tallyConfig.defaultRole
              );

              return {
                id: invId,
                invoiceNumber: String(raw.invoiceNumber || `IMG-INV-${idx + 1}`),
                invoiceDate: String(raw.invoiceDate || '2025-04-01'),
                voucherType: resolvedVoucherType,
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
                placeOfSupply: String(
                  raw.placeOfSupply || raw.buyerState || ''
                ),
                irn: String(raw.irn || '').replace(/[^a-zA-Z0-9]/g, ''),
                ackNo: String(raw.ackNo || ''),
                ackDate: String(raw.ackDate || ''),
                ewayBillNo: String(raw.ewayBillNo || ''),
                ewayBillDate: String(raw.ewayBillDate || ''),
                vehicleNo: String(raw.vehicleNo || ''),
                referenceNo: String(raw.referenceNo || ''),
                termsOfDelivery: String(raw.termsOfDelivery || ''),
                supplyType:
                  raw.supplyType === 'Intra-State'
                    ? 'Intra-State'
                    : 'Inter-State',
                lineItems,
                taxableValue: Number(raw.taxableValue ?? 0),
                igstAmount: Number(raw.igstAmount ?? 0),
                cgstAmount: Number(raw.cgstAmount ?? 0),
                sgstAmount: Number(raw.sgstAmount ?? 0),
                roundOff: Number(raw.roundOff ?? 0),
                totalAmount: Number(raw.totalAmount ?? 0),
                sourceFileName: fileNameLabel,
                sourceImageUrl: primaryImageDataUrl,
                sourceMimeType: 'image/jpeg',
                selected: true,
              };
            }
          );

          if (mapped.length > 0) {
            setInvoices((prev) =>
              replaceOnDirectUpload ? mapped : [...mapped, ...prev]
            );
            setReplaceOnDirectUpload(false);
            setLastUploadedBatchCount(mapped.length);
            setActiveInvoiceId(mapped[0].id);
            setActiveSection('invoices');
          }
        }}
      />

      {/* Quiet Cupertino Footer */}
      <footer className="mt-auto border-t border-black/[0.06] bg-white/60 backdrop-blur-md px-6 py-4">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#86868B]">
          <span>
            TallyBridge — Multi-Company GST Sales &amp; Purchase Tax Invoice to
            Tally Prime XML Studio
          </span>
          <span>
            Supports Tally Prime Release 2.x, 3.x, 4.x &amp; 5.x XML Schema
          </span>
        </div>
      </footer>
    </div>
  );
}
