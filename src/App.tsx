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
} from './utils/tallyXmlGenerator';
import {
  validateGstin,
  exportCaAuditWorkingPaperCsv,
} from './utils/caAuditEngine';

type ActiveSection =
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
  const [activeSection, setActiveSection] = useState<ActiveSection>('invoices');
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
  const [isImageScannerOpen, setIsImageScannerOpen] = useState<boolean>(false);
  const [isBulkModalOpen, setIsBulkModalOpen] = useState<boolean>(false);
  const [isDraggingOverTop, setIsDraggingOverTop] = useState<boolean>(false);
  const [imagePreviewZoom, setImagePreviewZoom] = useState<number>(1);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
  // so the user can pick ANY company found in their bills in 1 click!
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

  // Select or switch target company and auto-classify invoices (Seller=Sales, Buyer=Purchase)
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

    // Reclassify any loaded bills that match this company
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

    setIsExtracting(true);
    setExtractionError(null);
    const defaultVoucherType: VoucherType =
      tallyConfig.defaultRole === 'supplier_sales' ? 'Sales' : 'Purchase';

    try {
      const newlyExtracted: TaxInvoice[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setExtractionStatus(
          `Reading "${file.name}" (${i + 1} of ${files.length}) with Gemini AI...`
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

        if (i === 0) {
          const objectUrl = isImageFile
            ? fullDataUrl
            : URL.createObjectURL(file);
          setUploadedPreviewUrl(objectUrl);
          setUploadedPreviewMime(file.type || 'application/pdf');
        }

        const response = await fetch('/api/invoices/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mimeType: file.type || 'application/pdf',
            data: base64Data,
            fileName: file.name,
            defaultVoucherType,
            companyName: tallyConfig.companyName.trim(),
            companyGstin: (tallyConfig.companyGstin || '')
              .trim()
              .toUpperCase(),
          }),
        });

        const payload = await response.json();
        if (!response.ok) {
          throw new Error(
            payload.error || `Failed to extract invoices from ${file.name}`
          );
        }

        if (Array.isArray(payload.invoices)) {
          payload.invoices.forEach((raw: any, idx: number) => {
            const invId = `inv-${Date.now()}-${i}-${idx}`;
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
      }

      if (newlyExtracted.length > 0) {
        setInvoices((prev) => [...newlyExtracted, ...prev]);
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
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-8 px-6 py-3.5 bg-white border-b border-slate-200">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveSection('invoices');
          }}
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          TallyBridge
        </a>

        {/* Zone 2: 5 concise single-line text navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => setActiveSection('invoices')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
              activeSection === 'invoices'
                ? 'border-slate-900 text-slate-900 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Invoice Register
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('inspector')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
              activeSection === 'inspector'
                ? 'border-slate-900 text-slate-900 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Bill Inspector
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('audit')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
              activeSection === 'audit'
                ? 'border-slate-900 text-slate-900 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            CA Audit &amp; 2B
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('mapping')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
              activeSection === 'mapping'
                ? 'border-slate-900 text-slate-900 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            Ledger Mapping
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('xml')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 cursor-pointer ${
              activeSection === 'xml'
                ? 'border-slate-900 text-slate-900 font-semibold'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            XML &amp; Guide
          </button>
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            disabled={invoicesForXml.length === 0}
            onClick={() => handleDownloadXml()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
          className={`bg-white border rounded-xl p-5 transition-colors ${
            isDraggingOverTop
              ? 'border-emerald-600 bg-emerald-50/30'
              : 'border-slate-200'
          }`}
        >
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>Multi-Company Tally Prime XML Converter</span>
                <span aria-hidden="true">·</span>
                <span>Bulk PDF &amp; Image Bill Reader</span>
                <span aria-hidden="true">·</span>
                <span>Double-Entry Verified</span>
              </div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                {tallyConfig.companyName.trim()
                  ? `${tallyConfig.companyName.trim()} — GST Bills to Tally XML`
                  : 'Universal GST Sales & Purchase Bills to Tally Prime XML'}
              </h1>
              <p className="text-sm text-slate-600">
                Upload single or multiple GST bills (PDFs, multi-page PDFs, or
                camera photos) for{' '}
                <span className="font-semibold text-slate-800">
                  any company
                </span>
                . Switch target companies below to auto-classify Sales vs.
                Purchase vouchers and export ready-to-import Tally Prime XML.
              </p>
            </div>

            {/* Bulk Upload & Scanner Action Controls */}
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,image/png,image/jpeg,image/webp"
                multiple
                onChange={handleFileUpload}
                className="hidden"
              />

              <button
                type="button"
                disabled={isExtracting}
                onClick={() => setIsBulkModalOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Bulk Upload Multiple Bills</span>
              </button>

              <button
                type="button"
                disabled={isExtracting}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {isExtracting
                    ? 'Extracting Bills...'
                    : 'Quick Upload Files'}
                </span>
              </button>

              <button
                type="button"
                disabled={isExtracting}
                onClick={() => setIsImageScannerOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Scan Bill Photo</span>
              </button>

              <button
                type="button"
                onClick={handleStartFreshCompanyWorkspace}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Clear existing bills and start a fresh batch for a new company"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>New Company Batch</span>
              </button>
            </div>
          </div>

          {/* Multi-Company Switcher & Accounting Perspective Bar */}
          <div className="mt-5 pt-4 border-t border-slate-200 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Building2 className="w-4 h-4 text-slate-600" />
                <span>Target Tally Company:</span>
              </div>

              <select
                value={activeCompanyId}
                onChange={(e) => handleSelectCompanyProfile(e.target.value)}
                aria-label="Select Target Tally Company"
                className="px-3 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-slate-900"
              >
                {allAvailableCompanies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.gstin ? ` — GSTIN: ${c.gstin}` : ''}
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
                placeholder="Or type any Tally Company Name (<SVCURRENTCOMPANY>)"
                className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900 w-64"
              />

              <button
                type="button"
                onClick={() => setIsAddingCompany((prev) => !prev)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Company Profile</span>
              </button>

              {(tallyConfig.companyName.trim() ||
                tallyConfig.companyGstin?.trim()) && (
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={filterByActiveCompany}
                    onChange={(e) =>
                      setFilterByActiveCompany(e.target.checked)
                    }
                    className="rounded border-slate-300 text-slate-900"
                  />
                  <span>Show only bills for this company</span>
                </label>
              )}
            </div>

            {/* Accounting Role Segmented Control */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500">
                Voucher Perspective:
              </span>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => handleSwitchAllVoucherType('Purchase')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    tallyConfig.defaultRole === 'buyer_purchase'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Book as Purchase (Buyer)
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchAllVoucherType('Sales')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    tallyConfig.defaultRole === 'supplier_sales'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Book as Sales (Seller)
                </button>
                {(tallyConfig.companyName.trim() ||
                  tallyConfig.companyGstin?.trim()) && (
                  <button
                    type="button"
                    onClick={handleAutoDetectAllVouchersByCompany}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      tallyConfig.defaultRole === 'auto_by_company'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Auto-Classify for Company
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Inline Add New Company Form */}
          {isAddingCompany && (
            <form
              onSubmit={handleCreateCustomCompany}
              className="mt-4 p-4 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Company Name in Tally Prime *
                </label>
                <input
                  type="text"
                  required
                  value={newCompanyName}
                  onChange={(e) => setNewCompanyName(e.target.value)}
                  placeholder="e.g. Shree Balaji Traders Pvt Ltd"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Company GSTIN (For Auto Sales/Purchase)
                </label>
                <input
                  type="text"
                  value={newCompanyGstin}
                  onChange={(e) =>
                    setNewCompanyGstin(e.target.value.toUpperCase())
                  }
                  placeholder="e.g. 07AABCS1429B1Z1"
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Company State
                </label>
                <input
                  type="text"
                  value={newCompanyState}
                  onChange={(e) => setNewCompanyState(e.target.value)}
                  placeholder="e.g. Delhi"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
                >
                  Save &amp; Switch Company
                </button>
                <button
                  type="button"
                  onClick={() => setIsAddingCompany(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Extraction Progress or Error Banner */}
          {isExtracting && (
            <div className="mt-4 flex items-center gap-3 px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
              <RefreshCw className="w-4 h-4 animate-spin text-slate-900 shrink-0" />
              <span className="font-medium">{extractionStatus}</span>
            </div>
          )}

          {extractionError && (
            <div className="mt-4 flex items-center justify-between gap-3 px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{extractionError}</span>
              </div>
              <button
                type="button"
                onClick={() => setExtractionError(null)}
                className="text-xs font-semibold underline hover:text-red-950 whitespace-nowrap shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* 4-Column Financial KPI Strip */}
          <div className="mt-5 pt-5 border-t border-slate-200 grid grid-cols-2 lg:grid-cols-4 gap-6">
            <div>
              <div className="text-xs text-slate-500">
                Selected Vouchers for XML Export
              </div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                {summaryMetrics.count} / {companyScopedInvoices.length} Bills
              </div>
              <div className="mt-0.5 text-xs text-slate-500 font-mono tabular-nums">
                Total Quantity: {summaryMetrics.totalQty} Units
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500">Total Taxable Value</div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                {formatINR(summaryMetrics.totalTaxable)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                Across {summaryMetrics.distinctHsnCount || 1} Distinct HSN/SAC{' '}
                {summaryMetrics.distinctHsnCount === 1 ? 'Code' : 'Codes'}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500">
                Total GST Tax (IGST / CGST+SGST)
              </div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                {formatINR(summaryMetrics.totalTax)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {summaryMetrics.interStateCount} Inter-State ·{' '}
                {summaryMetrics.intraStateCount} Intra-State
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500">
                Grand Total Invoice Amount
              </div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
                {formatINR(summaryMetrics.totalGrand)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500 truncate">
                Target:{' '}
                {tallyConfig.companyName.trim() || 'Active Tally Company'}
              </div>
            </div>
          </div>
        </section>

        {/* Mobile Section Switcher */}
        <div className="flex md:hidden items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
          {(
            [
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
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                activeSection === key
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* SECTION 1: INVOICE REGISTER + QUICK INSPECTOR */}
        {activeSection === 'invoices' && (
          <div className="space-y-6">
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              {/* Table Toolbar */}
              <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3">
                  {/* Interactive Filter Tabs */}
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        ['ALL', `All Bills (${companyScopedInvoices.length})`],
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
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          voucherFilter === tabValue
                            ? 'bg-white text-slate-900 shadow-xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* Search Input */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search Inv No, Any Company, GSTIN, EWB..."
                      className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900 w-64"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAddBlankManualBill}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Blank Bill</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsBulkModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Export CA Excel / CSV</span>
                  </button>

                  {invoices.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setInvoices([]);
                        setActiveInvoiceId('');
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-red-700 hover:text-red-900 border border-red-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Clear All Bills
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleResetPreloaded}
                      className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Load Demo Bills
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setActiveSection('xml')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>Inspect Tally XML</span>
                  </button>
                </div>
              </div>

              {/* High-Density Financial Data Grid */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-500">
                      <th className="py-2.5 pl-5 pr-2 w-10">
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
                          className="rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                        />
                      </th>
                      <th className="py-2.5 px-3">Invoice No.</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Voucher Type</th>
                      <th className="py-2.5 px-3">
                        Seller &rarr; Buyer (Tally Party Ledger)
                      </th>
                      <th className="py-2.5 px-3">e-Way Bill &amp; Vehicle</th>
                      <th className="py-2.5 px-3 text-right">Qty</th>
                      <th className="py-2.5 px-3 text-right">Taxable Value</th>
                      <th className="py-2.5 px-3 text-right">GST Tax</th>
                      <th className="py-2.5 px-3 text-right">R/off</th>
                      <th className="py-2.5 px-3 text-right">Invoice Total</th>
                      <th className="py-2.5 pl-3 pr-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {filteredInvoices.length === 0 ? (
                      <tr>
                        <td
                          colSpan={12}
                          className="py-12 text-center text-slate-500"
                        >
                          <div className="max-w-md mx-auto space-y-3">
                            <p className="font-semibold text-slate-800">
                              No GST invoices in the current view
                            </p>
                            <p className="text-xs text-slate-500">
                              Upload multiple PDF or image bills for any company,
                              add manual rows, or load the sample dataset.
                            </p>
                            <div className="flex items-center justify-center gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => setIsBulkModalOpen(true)}
                                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer"
                              >
                                Bulk Upload Bills for Any Company
                              </button>
                              <button
                                type="button"
                                onClick={handleResetPreloaded}
                                className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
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
                                ? 'bg-slate-100/90'
                                : 'hover:bg-slate-50'
                            }`}
                          >
                            <td
                              className="py-2.5 pl-5 pr-2"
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
                                className="rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                              />
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                              {inv.invoiceNumber}
                              {inv.sourcePageNumber && (
                                <span className="ml-1.5 text-[11px] font-normal text-slate-400">
                                  · Pg {inv.sourcePageNumber}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {inv.invoiceDate}
                            </td>
                            <td
                              className="py-2.5 px-3 whitespace-nowrap"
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
                                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 underline decoration-slate-300 underline-offset-2 cursor-pointer"
                              >
                                <span>{inv.voucherType}</span>
                                <ArrowRightLeft className="w-3 h-3 text-slate-400" />
                              </button>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-medium text-slate-900 truncate max-w-[240px]">
                                Party: {partyInfo.partyName}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 truncate max-w-[240px]">
                                {inv.supplierName} &rarr; {inv.buyerName}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              <div>{inv.ewayBillNo || '—'}</div>
                              <div className="text-[11px] text-slate-400">
                                {inv.vehicleNo || 'No Vehicle'}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {totalQty} {primaryUnit}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatNumberIN(inv.taxableValue)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatNumberIN(
                                inv.igstAmount + inv.cgstAmount + inv.sgstAmount
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {inv.roundOff > 0
                                ? `+${inv.roundOff.toFixed(2)}`
                                : inv.roundOff.toFixed(2)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {formatINR(inv.totalAmount)}
                              <div className="text-[10px] font-normal text-emerald-700">
                                {balance.isBalanced
                                  ? 'Dr = Cr Balanced'
                                  : `Diff: ${balance.difference}`}
                              </div>
                            </td>
                            <td
                              className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveInvoiceId(inv.id);
                                    setActiveSection('inspector');
                                  }}
                                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDownloadXml([inv], 'combined')
                                  }
                                  className="px-2.5 py-1 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors cursor-pointer"
                                >
                                  XML
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteInvoice(inv.id)}
                                  className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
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
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-5">
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                      <div>
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span>Active Voucher Summary</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            {activeInvoice.invoiceDate}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{activeInvoice.supplyType}</span>
                        </div>
                        <h2 className="text-base font-bold text-slate-900 mt-0.5">
                          Invoice {activeInvoice.invoiceNumber} —{' '}
                          {activeInvoice.voucherType} Voucher
                        </h2>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setActiveSection('inspector')}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Open Full Editor
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadXml([activeInvoice], 'combined')
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Export Single XML</span>
                        </button>
                      </div>
                    </div>

                    {/* Line Items Table */}
                    <div>
                      <div className="text-xs font-semibold text-slate-700 mb-2">
                        Extracted Stock Items (ALLINVENTORYENTRIES.LIST)
                      </div>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                              <th className="py-2 px-3">#</th>
                              <th className="py-2 px-3">Stock Item Name</th>
                              <th className="py-2 px-3">HSN/SAC</th>
                              <th className="py-2 px-3 text-right">GST</th>
                              <th className="py-2 px-3 text-right">Qty</th>
                              <th className="py-2 px-3 text-right">
                                Rate (Incl. Tax)
                              </th>
                              <th className="py-2 px-3 text-right">
                                Rate (Taxable)
                              </th>
                              <th className="py-2 px-3 text-right">
                                Taxable Amount
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {activeInvoice.lineItems.map((item, idx) => (
                              <tr key={item.id}>
                                <td className="py-2 px-3 font-mono text-slate-400">
                                  {idx + 1}
                                </td>
                                <td className="py-2 px-3 font-medium text-slate-900">
                                  {resolveStockItemName(item, tallyConfig)}
                                </td>
                                <td className="py-2 px-3 font-mono text-slate-600">
                                  {item.hsnSac}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                                  {item.gstRate}%
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                                  {item.quantity} {item.unit}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                                  {formatNumberIN(item.rateInclTax)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                                  {formatNumberIN(item.rateExclTax)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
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
                        <span className="text-xs font-semibold text-slate-700">
                          Tally Prime Double-Entry Ledger Allocation
                        </span>
                        <span className="text-xs font-mono text-emerald-700 font-medium">
                          Debit: {formatINR(activeBalance.totalDebit)} = Credit:{' '}
                          {formatINR(activeBalance.totalCredit)}
                        </span>
                      </div>
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                              <th className="py-2 px-3">Tally Ledger Name</th>
                              <th className="py-2 px-3">Ledger Role</th>
                              <th className="py-2 px-3">Dr / Cr</th>
                              <th className="py-2 px-3 text-right">
                                Tally XML AMOUNT Tag
                              </th>
                              <th className="py-2 px-3 text-right">
                                Debit (Dr)
                              </th>
                              <th className="py-2 px-3 text-right">
                                Credit (Cr)
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {activeBalance.entries.map((entry, idx) => (
                              <tr key={idx}>
                                <td className="py-2 px-3 font-medium text-slate-900">
                                  {entry.ledgerName}
                                </td>
                                <td className="py-2 px-3 text-slate-500">
                                  {entry.role}
                                </td>
                                <td className="py-2 px-3 font-mono font-semibold text-slate-700">
                                  {entry.isDebit ? 'Dr' : 'Cr'}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-500">
                                  {entry.tallySignedAmount.toFixed(2)}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                                  {entry.isDebit
                                    ? formatNumberIN(entry.amount)
                                    : '—'}
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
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
                  <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 font-mono">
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
                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200">
                    <div>
                      <div className="text-xs text-slate-500">
                        Source Document Verification
                      </div>
                      <h3 className="text-sm font-bold text-slate-900">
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
                      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                        <button
                          type="button"
                          onClick={() =>
                            setImagePreviewZoom((z) =>
                              Math.max(0.5, Number((z - 0.25).toFixed(2)))
                            )
                          }
                          className="p-1 text-slate-700 hover:bg-white rounded cursor-pointer"
                          title="Zoom Out"
                        >
                          <ZoomOut className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setImagePreviewZoom(1)}
                          className="px-2 py-0.5 text-xs font-mono text-slate-700 hover:bg-white rounded cursor-pointer"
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
                          className="p-1 text-slate-700 hover:bg-white rounded cursor-pointer"
                          title="Zoom In"
                        >
                          <ZoomIn className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      !uploadedPreviewUrl && (
                        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                          <button
                            type="button"
                            onClick={() =>
                              setPdfViewPage(
                                activeInvoice.sourcePageNumber || 1
                              )
                            }
                            className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                              pdfViewPage ===
                              (activeInvoice.sourcePageNumber || 1)
                                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                                : 'text-slate-600'
                            }`}
                          >
                            Tax Invoice (Pg{' '}
                            {activeInvoice.sourcePageNumber || 1})
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPdfViewPage(
                                (activeInvoice.sourcePageNumber || 1) + 1
                              )
                            }
                            className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                              pdfViewPage ===
                              (activeInvoice.sourcePageNumber || 1) + 1
                                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                                : 'text-slate-600'
                            }`}
                          >
                            e-Way Bill (Pg{' '}
                            {(activeInvoice.sourcePageNumber || 1) + 1})
                          </button>
                        </div>
                      )
                    )}
                  </div>

                  <div className="mt-3 flex-1 min-h-[420px] bg-slate-100 rounded-lg overflow-auto border border-slate-200 flex items-center justify-center">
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
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                  <div className="text-xs text-slate-500">
                    Interactive Voucher Editor
                  </div>
                  <h2 className="text-lg font-bold text-slate-900">
                    Edit Invoice {activeInvoice.invoiceNumber}
                  </h2>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={activeInvoice.id}
                    onChange={(e) => setActiveInvoiceId(e.target.value)}
                    aria-label="Select invoice to inspect"
                    className="px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900"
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{showSourcePdf ? 'Hide PDF' : 'Show PDF'}</span>
                  </button>
                </div>
              </div>

              {/* Core Voucher Metadata Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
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
                      <label className="block text-xs font-medium text-slate-700 mb-1">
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
                        className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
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
                        className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                  >
                    <option value="Inter-State">Inter-State (IGST)</option>
                    <option value="Intra-State">
                      Intra-State (CGST + SGST)
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                  />
                </div>
              </div>

              {/* Supplier & Buyer Details with CA Modulo-36 GSTIN Validation */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
                <div className="space-y-3">
                  <div className="text-xs font-semibold text-slate-900">
                    Supplier (Seller) Details
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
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
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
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
                        className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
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
                        className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500">
                    {validateGstin(activeInvoice.supplierGstin).message}
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="text-xs font-semibold text-slate-900">
                    Buyer (Bill To) Details
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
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
                      className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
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
                        className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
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
                        className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500">
                    {validateGstin(activeInvoice.buyerGstin).message}
                  </div>
                </div>
              </div>

              {/* Editable Line Items */}
              <div className="pt-2 border-t border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900">
                    Inventory Line Items (Multi-Rate GST &amp; Chassis/Batch
                    Ready)
                  </div>
                  <button
                    type="button"
                    onClick={handleAddLineItem}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Line Item</span>
                  </button>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                        <th className="py-2 px-2">Description of Goods</th>
                        <th className="py-2 px-1.5 w-20">HSN</th>
                        <th className="py-2 px-1.5 w-16">GST%</th>
                        <th className="py-2 px-1.5 w-14 text-right">Qty</th>
                        <th className="py-2 px-1.5 w-24 text-right">
                          Rate (Incl)
                        </th>
                        <th className="py-2 px-1.5 w-24 text-right">
                          Rate (Taxable)
                        </th>
                        <th className="py-2 px-1.5 w-24 text-right">Amount</th>
                        <th className="py-2 px-1.5 w-24">Chassis/Batch</th>
                        <th className="py-2 px-1 w-8"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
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
                              className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded"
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
                              className="w-full px-1.5 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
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
                              className="w-full px-1 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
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
                              className="w-full px-1.5 py-1 text-xs font-mono text-right bg-white border border-slate-200 rounded"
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
                              className="w-full px-1.5 py-1 text-xs font-mono text-right bg-white border border-slate-200 rounded"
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
                              className="w-full px-1.5 py-1 text-xs font-mono text-right bg-white border border-slate-200 rounded"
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
                              className="w-full px-1.5 py-1 text-xs font-mono font-semibold text-right bg-slate-50 border border-slate-200 rounded"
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
                              className="w-full px-1.5 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
                            />
                          </td>
                          <td className="p-1 text-center">
                            <button
                              type="button"
                              onClick={() => handleDeleteLineItem(item.id)}
                              disabled={activeInvoice.lineItems.length <= 1}
                              className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-30 cursor-pointer"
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
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-900 mb-1">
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
                    className="w-full px-2.5 py-1.5 text-xs font-mono font-bold bg-slate-50 border border-slate-900 rounded-lg"
                  />
                </div>
              </div>
            </div>

            {/* Right 5 Cols: Source PDF / Image + Controls */}
            <div className="lg:col-span-5 space-y-6">
              {showSourcePdf && (
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                    <span className="text-xs font-semibold text-slate-900">
                      {activeInvoice.sourceImageUrl
                        ? `Original Bill Image (${
                            activeInvoice.sourceFileName || 'Photo'
                          })`
                        : `Original Bill Scan (Pg ${pdfViewPage})`}
                    </span>
                    {activeInvoice.sourceImageUrl ||
                    (uploadedPreviewUrl &&
                      uploadedPreviewMime.startsWith('image/')) ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setImagePreviewZoom((z) =>
                              Math.max(0.5, Number((z - 0.25).toFixed(2)))
                            )
                          }
                          className="px-2 py-1 text-xs bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                        >
                          Zoom -
                        </button>
                        <button
                          type="button"
                          onClick={() => setImagePreviewZoom(1)}
                          className="px-2 py-1 text-xs font-mono bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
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
                          className="px-2 py-1 text-xs bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                        >
                          Zoom +
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setPdfViewPage((p) => Math.max(1, p - 1))
                          }
                          className="px-2 py-1 text-xs bg-slate-100 hover:bg-slate-200 rounded"
                        >
                          Prev Pg
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPdfViewPage((p) => Math.min(20, p + 1))
                          }
                          className="px-2 py-1 text-xs bg-slate-100 hover:bg-slate-200 rounded"
                        >
                          Next Pg
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="mt-3 h-[520px] bg-slate-100 rounded-lg overflow-auto border border-slate-200 flex items-center justify-center">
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
          <section className="bg-white border border-slate-200 rounded-xl p-6 max-w-4xl space-y-6">
            <div className="border-b border-slate-200 pb-4">
              <div className="text-xs text-slate-500">
                Tally Prime Chart of Accounts Configuration
              </div>
              <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                Ledger Names &amp; Master Auto-Creation Rules
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                Match these ledger names with any Tally Prime company, or keep{' '}
                <span className="font-semibold text-slate-900">
                  Include Master Definitions
                </span>{' '}
                enabled so Tally Prime automatically creates any missing
                Ledgers, Stock Items, HSN codes, and Units upon import.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1">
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
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  Tip: Specify the exact Tally company name or leave blank to
                  import into whichever company is currently active in Tally
                  Prime.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  When set, bills where this GSTIN is Seller become Sales, and
                  bills where this GSTIN is Buyer become Purchase.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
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
                    className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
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
                    className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 space-y-3">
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
                  className="mt-0.5 rounded border-slate-300 text-slate-900"
                />
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    Split Stock Items by Rate Tier (SKU Model Separation)
                  </div>
                  <div className="text-xs text-slate-500">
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
                  className="mt-0.5 rounded border-slate-300 text-slate-900"
                />
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    Auto-Split Sales/Purchase Ledgers by GST Slab (@ 5%, @ 12%,
                    @ 18%, @ 28%)
                  </div>
                  <div className="text-xs text-slate-500">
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
                  className="mt-0.5 rounded border-slate-300 text-slate-900"
                />
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    Include e-Invoice (IRN, Ack No, Ack Date) &amp; e-Way Bill
                    tags in Voucher XML
                  </div>
                  <div className="text-xs text-slate-500">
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
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div>
                <div className="text-xs text-slate-500">
                  Tally Prime ENVELOPE XML Generator · Target Company:{' '}
                  <span className="font-mono font-semibold text-slate-800">
                    {tallyConfig.companyName.trim() ||
                      'Any Open Tally Company'}
                  </span>
                </div>
                <h2 className="text-lg font-bold text-slate-900">
                  Ready-to-Import Tally Prime XML ({invoicesForXml.length}{' '}
                  {invoicesForXml.length === 1 ? 'Voucher' : 'Vouchers'})
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {/* Scope Selector */}
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setXmlScope('selected')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      xmlScope === 'selected'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600'
                    }`}
                  >
                    All Selected (
                    {selectedInvoices.length || companyScopedInvoices.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setXmlScope('active')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      xmlScope === 'active'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600'
                    }`}
                  >
                    Active Bill Only ({activeInvoice?.invoiceNumber || 'None'})
                  </button>
                </div>

                {/* XML Mode Selector */}
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setXmlExportMode('combined')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      xmlExportMode === 'combined'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600'
                    }`}
                  >
                    Masters + Vouchers (Recommended)
                  </button>
                  <button
                    type="button"
                    onClick={() => setXmlExportMode('vouchers_only')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      xmlExportMode === 'vouchers_only'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600'
                    }`}
                  >
                    Vouchers Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setXmlExportMode('masters_only')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      xmlExportMode === 'masters_only'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600'
                    }`}
                  >
                    Masters Only
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCopyXml}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  {copiedXml ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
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
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .XML File</span>
                </button>
              </div>
            </div>

            <div className="bg-slate-950 text-slate-100 p-5 overflow-x-auto max-h-[640px]">
              <pre className="text-xs font-mono leading-relaxed">
                <code>{generatedXml}</code>
              </pre>
            </div>
          </section>
        )}

        {/* SECTION 5: TALLY PRIME IMPORT GUIDE (shown under XML & Guide tab) */}
        {activeSection === 'xml' && (
          <section className="bg-white border border-slate-200 rounded-xl p-6 max-w-4xl space-y-6">
            <div className="border-b border-slate-200 pb-4">
              <div className="text-xs text-slate-500">
                Step-by-Step Tally Prime Integration for Any Company
              </div>
              <h2 className="text-lg font-bold text-slate-900 mt-0.5">
                How to Import Your Generated XML File into Tally Prime
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="space-y-2">
                <div className="text-sm font-bold text-slate-900">
                  01. Select or Enter Any Company
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Select your target company in the{' '}
                  <span className="font-semibold text-slate-900">
                    Target Tally Company
                  </span>{' '}
                  bar (or leave it blank to import directly into whichever
                  company is currently open in Tally Prime). If you provide your
                  company&apos;s GSTIN, bills are automatically classified as{' '}
                  <span className="font-semibold text-slate-900">Sales</span> or{' '}
                  <span className="font-semibold text-slate-900">Purchase</span>.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-sm font-bold text-slate-900">
                  02. Download Combined XML
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Click{' '}
                  <span className="font-semibold text-slate-900">
                    Download Tally XML
                  </span>{' '}
                  in the top bar. By default, the file includes both Master
                  definitions (Party Ledgers with GSTIN, Stock Items with HSN
                  codes, Units, GST Duty &amp; Round Off Ledgers) and the
                  balanced Inventory Vouchers.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-sm font-bold text-slate-900">
                  03. Import in Tally Prime (Alt + O)
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Open your company in Tally Prime. Press{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    Alt + O
                  </span>{' '}
                  (Import) &rarr; select{' '}
                  <span className="font-semibold text-slate-900">
                    Transactions
                  </span>{' '}
                  (or <span className="font-semibold text-slate-900">Masters</span>{' '}
                  if importing Masters first) &rarr; choose{' '}
                  <span className="font-mono text-slate-900">
                    XML (Data Interchange)
                  </span>{' '}
                  and select the downloaded `.xml` file.
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 flex items-center justify-between">
              <div className="text-xs text-slate-500">
                Need to verify any error log in Tally Prime? Check{' '}
                <span className="font-mono text-slate-700">
                  Alt + O &rarr; Exceptions / Tally.imp
                </span>
                .
              </div>
              <button
                type="button"
                disabled={invoicesForXml.length === 0}
                onClick={() => handleDownloadXml()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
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
            setInvoices((prev) => [...mapped, ...prev]);
            setActiveInvoiceId(mapped[0].id);
            setActiveSection('inspector');
          }
        }}
      />

      {/* Quiet Footer */}
      <footer className="mt-auto border-t border-slate-200 bg-white px-6 py-4">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            TallyBridge — Multi-Company GST Sales &amp; Purchase Tax Invoice to
            Tally Prime XML Utility
          </span>
          <span>
            Supports Tally Prime Release 2.x, 3.x, 4.x &amp; 5.x XML Schema
          </span>
        </div>
      </footer>
    </div>
  );
}
