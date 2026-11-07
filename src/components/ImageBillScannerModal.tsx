import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Camera,
  Upload,
  ClipboardPaste,
  RotateCw,
  Contrast,
  Trash2,
  X,
  Check,
  RefreshCw,
  Image as ImageIcon,
  FileImage,
  ZoomIn,
  ZoomOut,
  AlertCircle,
} from 'lucide-react';

export interface StagedBillImage {
  id: string;
  name: string;
  originalDataUrl: string;
  processedDataUrl: string;
  mimeType: string;
  rotation: number; // 0, 90, 180, 270
  highContrast: boolean;
  width?: number;
  height?: number;
}

interface ImageBillScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultVoucherType: 'Purchase' | 'Sales';
  onExtractSuccess: (
    extractedRawInvoices: any[],
    primaryImageDataUrl: string,
    fileNameLabel: string
  ) => void;
}

/**
 * Applies rotation and optional high-contrast document scan enhancement via HTML5 Canvas.
 */
async function processImageCanvas(
  sourceDataUrl: string,
  rotation: number,
  highContrast: boolean
): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const isRotatedSideways = rotation % 180 !== 0;
      const targetW = isRotatedSideways ? img.height : img.width;
      const targetH = isRotatedSideways ? img.width : img.height;

      canvas.width = targetW;
      canvas.height = targetH;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ dataUrl: sourceDataUrl, width: img.width, height: img.height });
        return;
      }

      if (highContrast) {
        ctx.filter = 'contrast(1.38) brightness(1.06) saturate(0.15)';
      }

      ctx.translate(targetW / 2, targetH / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);

      resolve({
        dataUrl: canvas.toDataURL('image/jpeg', 0.92),
        width: targetW,
        height: targetH,
      });
    };
    img.onerror = () => reject(new Error('Failed to load image for processing'));
    img.src = sourceDataUrl;
  });
}

/**
 * Generates a realistic photographed paper GST Tax Invoice JPEG on a canvas
 * so users can test the Image Bill Reader immediately if they don't have a photo handy.
 */
function createSampleInvoicePhotoDataUrl(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 920;
  canvas.height = 1160;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Paper background with subtle warm ambient tint
  ctx.fillStyle = '#FCFBF7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer Invoice Border
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 2;
  ctx.strokeRect(40, 40, 840, 1080);

  // Header Title
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('TAX INVOICE (ORIGINAL FOR RECIPIENT)', 460, 78);

  ctx.beginPath();
  ctx.moveTo(40, 95);
  ctx.lineTo(880, 95);
  ctx.stroke();

  // Left Box: Supplier
  ctx.textAlign = 'left';
  ctx.font = 'bold 17px sans-serif';
  ctx.fillText('Evey E Vehicle Private Limited', 56, 128);
  ctx.font = '13px sans-serif';
  ctx.fillStyle = '#334155';
  ctx.fillText('PLOT NO.35, HSIIDC INDUSTRIAL AREA, DELHI PULL', 56, 150);
  ctx.fillText('HISAR ROAD, SIRSA, HARYANA - 125055', 56, 170);
  ctx.font = 'bold 13px monospace';
  ctx.fillStyle = '#0F172A';
  ctx.fillText('GSTIN/UIN : 06AAHCE4687P1ZV', 56, 194);
  ctx.fillText('State Name : Haryana, Code : 06', 56, 214);

  // Vertical divider in header
  ctx.beginPath();
  ctx.moveTo(480, 95);
  ctx.lineTo(480, 360);
  ctx.stroke();

  // Right Box: Invoice Meta
  ctx.font = 'bold 14px monospace';
  ctx.fillText('Invoice No.   : EVPL/25-26/3410', 496, 128);
  ctx.fillText('Dated         : 15-Mar-26', 496, 154);
  ctx.fillText('e-Way Bill No : 382199884412', 496, 180);
  ctx.fillText('Vehicle No.   : HR57A9012', 496, 206);
  ctx.fillText('Buyer Order   : PO-714 dt 15-Mar-26', 496, 232);
  ctx.fillText('Supply Type   : Inter-State (IGST)', 496, 258);

  ctx.beginPath();
  ctx.moveTo(40, 230);
  ctx.lineTo(480, 230);
  ctx.stroke();

  // Buyer Box
  ctx.font = 'bold 13px sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText('Buyer (Bill to):', 56, 252);
  ctx.font = 'bold 16px sans-serif';
  ctx.fillStyle = '#0F172A';
  ctx.fillText('N S ELECTRIC MOBILITY', 56, 274);
  ctx.font = '13px sans-serif';
  ctx.fillStyle = '#334155';
  ctx.fillText('SHOP NO 4, SITA NAGAR, RAM BAGH, AGRA, UP - 282006', 56, 296);
  ctx.font = 'bold 13px monospace';
  ctx.fillStyle = '#0F172A';
  ctx.fillText('GSTIN/UIN : 09ARGPG0498P1Z5', 56, 320);
  ctx.fillText('State Name : Uttar Pradesh, Code : 09 | Place of Supply : Uttar Pradesh', 56, 342);

  ctx.beginPath();
  ctx.moveTo(40, 360);
  ctx.lineTo(880, 360);
  ctx.stroke();

  // IRN Strip
  ctx.font = '12px monospace';
  ctx.fillStyle = '#1E293B';
  ctx.fillText(
    'IRN : 91a8f4bc7721e9045a1182c4490ef12a8834b190c2231a4478d9012e3341ab09   Ack No : 132626119044120',
    56,
    385
  );

  ctx.beginPath();
  ctx.moveTo(40, 400);
  ctx.lineTo(880, 400);
  ctx.stroke();

  // Table Header
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(41, 401, 838, 38);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('Sl', 54, 425);
  ctx.fillText('Description of Goods', 95, 425);
  ctx.fillText('HSN/SAC', 360, 425);
  ctx.fillText('GST', 455, 425);
  ctx.fillText('Quantity', 515, 425);
  ctx.fillText('Rate (Incl)', 605, 425);
  ctx.fillText('Rate (Taxable)', 700, 425);
  ctx.fillText('Amount', 810, 425);

  ctx.beginPath();
  ctx.moveTo(40, 440);
  ctx.lineTo(880, 440);
  ctx.stroke();

  // Line Item 1
  ctx.font = '14px monospace';
  ctx.fillText('1', 54, 475);
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('ELECTRIC SCOOTY PRO', 95, 475);
  ctx.font = '14px monospace';
  ctx.fillText('87116020', 360, 475);
  ctx.fillText('5%', 455, 475);
  ctx.fillText('5 PCS', 515, 475);
  ctx.fillText('31,500.00', 605, 475);
  ctx.fillText('30,000.00', 705, 475);
  ctx.fillText('1,50,000.00', 785, 475);

  // Line Item 2
  ctx.fillText('2', 54, 515);
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('ELECTRIC SCOOTY WW', 95, 515);
  ctx.font = '14px monospace';
  ctx.fillText('87116020', 360, 515);
  ctx.fillText('5%', 455, 515);
  ctx.fillText('3 PCS', 515, 515);
  ctx.fillText('21,000.00', 605, 515);
  ctx.fillText('20,000.00', 705, 515);
  ctx.fillText('60,000.00', 793, 515);

  ctx.beginPath();
  ctx.moveTo(40, 660);
  ctx.lineTo(880, 660);
  ctx.stroke();

  // Totals Section
  ctx.font = 'bold 14px monospace';
  ctx.fillText('Taxable Value :', 620, 695);
  ctx.fillText('2,10,000.00', 780, 695);

  ctx.fillText('IGST @ 5%     :', 620, 725);
  ctx.fillText('10,500.00', 788, 725);

  ctx.fillText('R/off         :', 620, 755);
  ctx.fillText('0.00', 825, 755);

  ctx.beginPath();
  ctx.moveTo(40, 775);
  ctx.lineTo(880, 775);
  ctx.stroke();

  ctx.font = 'bold 17px monospace';
  ctx.fillText('Total Quantity: 8 PCS', 95, 808);
  ctx.fillText('Grand Total : INR 2,20,500.00', 575, 808);

  ctx.beginPath();
  ctx.moveTo(40, 825);
  ctx.lineTo(880, 825);
  ctx.stroke();

  ctx.font = '13px sans-serif';
  ctx.fillText(
    'Amount Chargeable (in words): INR Two Lakh Twenty Thousand Five Hundred Only',
    56,
    858
  );

  return canvas.toDataURL('image/jpeg', 0.92);
}

export default function ImageBillScannerModal({
  isOpen,
  onClose,
  defaultVoucherType,
  onExtractSuccess,
}: ImageBillScannerModalProps) {
  const [stagedImages, setStagedImages] = useState<StagedBillImage[]>([]);
  const [activeImageId, setActiveImageId] = useState<string>('');
  const [combineImagesAsSingleBill, setCombineImagesAsSingleBill] =
    useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewZoom, setPreviewZoom] = useState<number>(1);

  // Camera state
  const [isCameraActive, setIsCameraActive] = useState<boolean>(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    setIsCameraActive(false);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [isOpen, stopCamera]);

  const addFilesToStage = useCallback(async (files: FileList | File[]) => {
    setErrorMsg(null);
    const added: StagedBillImage[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file.type.startsWith('image/')) continue;

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
        reader.readAsDataURL(file);
      });

      const id = `img-${Date.now()}-${i}`;
      added.push({
        id,
        name: file.name || `Bill_Photo_${i + 1}.jpg`,
        originalDataUrl: dataUrl,
        processedDataUrl: dataUrl,
        mimeType: file.type || 'image/jpeg',
        rotation: 0,
        highContrast: false,
      });
    }

    if (added.length > 0) {
      setStagedImages((prev) => [...prev, ...added]);
      setActiveImageId(added[0].id);
    } else {
      setErrorMsg('Please select image files (JPG, PNG, WEBP).');
    }
  }, []);

  // Global paste listener while modal is open
  useEffect(() => {
    if (!isOpen) return;
    const handleWindowPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) imageFiles.push(file);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        addFilesToStage(imageFiles);
      }
    };
    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [isOpen, addFilesToStage]);

  const handlePasteButtonClick = async () => {
    setErrorMsg(null);
    try {
      if (!navigator.clipboard?.read) {
        setErrorMsg(
          'Press Ctrl+V (or Cmd+V on Mac) anywhere in this window to paste a copied bill image.'
        );
        return;
      }
      const clipboardItems = await navigator.clipboard.read();
      const files: File[] = [];
      for (const item of clipboardItems) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          files.push(
            new File([blob], `Pasted_Bill_${Date.now()}.png`, { type: imgType })
          );
        }
      }
      if (files.length > 0) {
        await addFilesToStage(files);
      } else {
        setErrorMsg(
          'No image found in clipboard. Copy a bill image or screenshot first, or press Ctrl+V.'
        );
      }
    } catch {
      setErrorMsg(
        'Press Ctrl+V (or Cmd+V on Mac) directly in this window to paste your bill screenshot or photo.'
      );
    }
  };

  const handleStartCamera = async () => {
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'environment',
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      mediaStreamRef.current = stream;
      setIsCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 50);
    } catch (err: any) {
      setErrorMsg(
        'Could not access camera. Please allow camera permissions or upload a photo of the bill.'
      );
    }
  };

  const handleCaptureCameraFrame = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);

    const newImg: StagedBillImage = {
      id: `cam-${Date.now()}`,
      name: `Camera_Bill_${stagedImages.length + 1}.jpg`,
      originalDataUrl: dataUrl,
      processedDataUrl: dataUrl,
      mimeType: 'image/jpeg',
      rotation: 0,
      highContrast: false,
    };

    setStagedImages((prev) => [...prev, newImg]);
    setActiveImageId(newImg.id);
    stopCamera();
  };

  const handleLoadSampleBillPhoto = () => {
    setErrorMsg(null);
    const dataUrl = createSampleInvoicePhotoDataUrl();
    if (!dataUrl) return;
    const sampleImg: StagedBillImage = {
      id: `sample-photo-${Date.now()}`,
      name: 'EVPL_25-26_3410_Photo_Bill.jpg',
      originalDataUrl: dataUrl,
      processedDataUrl: dataUrl,
      mimeType: 'image/jpeg',
      rotation: 0,
      highContrast: false,
    };
    setStagedImages((prev) => [...prev, sampleImg]);
    setActiveImageId(sampleImg.id);
  };

  const activeImage =
    stagedImages.find((img) => img.id === activeImageId) ||
    stagedImages[0] ||
    null;

  const handleTransformActiveImage = async (
    newRotation: number,
    newContrast: boolean
  ) => {
    if (!activeImage) return;
    try {
      const result = await processImageCanvas(
        activeImage.originalDataUrl,
        newRotation,
        newContrast
      );
      setStagedImages((prev) =>
        prev.map((img) =>
          img.id === activeImage.id
            ? {
                ...img,
                rotation: newRotation,
                highContrast: newContrast,
                processedDataUrl: result.dataUrl,
                mimeType: 'image/jpeg',
              }
            : img
        )
      );
    } catch {
      // ignore transform error
    }
  };

  const handleRemoveStagedImage = (id: string) => {
    setStagedImages((prev) => {
      const next = prev.filter((i) => i.id !== id);
      if (activeImageId === id) {
        setActiveImageId(next[0]?.id || '');
      }
      return next;
    });
  };

  const handleExtractFromStagedImages = async () => {
    if (stagedImages.length === 0) return;
    setIsExtracting(true);
    setErrorMsg(null);

    try {
      const imagesPayload = stagedImages.map((img) => ({
        mimeType: img.mimeType || 'image/jpeg',
        data: img.processedDataUrl.includes(',')
          ? img.processedDataUrl.split(',')[1]
          : img.processedDataUrl,
        fileName: img.name,
      }));

      const response = await fetch('/api/invoices/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: imagesPayload,
          fileName:
            stagedImages.length === 1
              ? stagedImages[0].name
              : `${stagedImages.length} Bill Images`,
          combineImagesAsSingleBill,
          defaultVoucherType,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(
          payload.error || 'Failed to extract GST bill details from image(s).'
        );
      }

      if (Array.isArray(payload.invoices) && payload.invoices.length > 0) {
        onExtractSuccess(
          payload.invoices,
          stagedImages[0].processedDataUrl,
          stagedImages.map((s) => s.name).join(', ')
        );
        setStagedImages([]);
        onClose();
      } else {
        setErrorMsg(
          'Could not detect valid GST invoice fields in the image. Try rotating the image or enabling High-Contrast Scan mode.'
        );
      }
    } catch (err: any) {
      setErrorMsg(
        err?.message || 'Error extracting bill from image. Please try again.'
      );
    } finally {
      setIsExtracting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-xl max-w-5xl w-full overflow-hidden shadow-xl">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500">
              Gemini Vision OCR · Works Without PDF
            </div>
            <h2 className="text-lg font-bold text-slate-900">
              Scan &amp; Read Bill Images (Photos, WhatsApp Bills, Screenshots)
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            aria-label="Close scanner modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left 5 Cols: Image Input Methods & Queue */}
          <div className="lg:col-span-5 space-y-4">
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  addFilesToStage(e.target.files);
                  e.target.value = '';
                }
              }}
              className="hidden"
            />

            {/* Drag & Drop Upload Box */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  addFilesToStage(e.dataTransfer.files);
                }
              }}
              onClick={() => imageInputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-5 text-center transition-colors cursor-pointer ${
                isDragging
                  ? 'border-emerald-600 bg-emerald-50/50'
                  : 'border-slate-300 hover:border-slate-400 bg-slate-50/60'
              }`}
            >
              <FileImage className="w-8 h-8 text-slate-500 mx-auto mb-2" />
              <div className="text-xs font-semibold text-slate-900">
                Click to select bill photos or drag &amp; drop here
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                Supports JPG, PNG, WEBP, Mobile Camera Photos &amp; WhatsApp
                Images
              </div>
            </div>

            {/* Quick Capture Action Buttons */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={
                  isCameraActive ? stopCamera : handleStartCamera
                }
                className="flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              >
                <Camera className="w-4 h-4 text-emerald-700" />
                <span>{isCameraActive ? 'Close Camera' : 'Use Camera'}</span>
              </button>

              <button
                type="button"
                onClick={handlePasteButtonClick}
                className="flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              >
                <ClipboardPaste className="w-4 h-4 text-slate-700" />
                <span>Paste Image (Ctrl+V)</span>
              </button>
            </div>

            {/* Sample Photo Tester Button */}
            <button
              type="button"
              onClick={handleLoadSampleBillPhoto}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>
                Load Sample Bill Photo (EVPL/25-26/3410 JPG) to Test
              </span>
            </button>

            {/* Staged Image Queue */}
            <div className="space-y-2 pt-2 border-t border-slate-200">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  Queued Bill Images ({stagedImages.length})
                </span>
                {stagedImages.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setStagedImages([])}
                    className="text-[11px] text-red-600 hover:underline cursor-pointer"
                  >
                    Clear All
                  </button>
                )}
              </div>

              {stagedImages.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 border border-slate-200 rounded-lg bg-slate-50/40">
                  No bill images queued yet. Upload, paste, or snap a photo
                  above.
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {stagedImages.map((img, index) => (
                    <div
                      key={img.id}
                      onClick={() => setActiveImageId(img.id)}
                      className={`flex items-center justify-between gap-3 p-2 rounded-lg border transition-colors cursor-pointer ${
                        img.id === activeImage?.id
                          ? 'bg-slate-100 border-slate-900'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={img.processedDataUrl}
                          alt={img.name}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 object-cover rounded border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 truncate">
                            {index + 1}. {img.name}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {img.rotation > 0 ? `Rotated ${img.rotation}° · ` : ''}
                            {img.highContrast ? 'High-Contrast Scan' : 'Original Color'}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveStagedImage(img.id);
                        }}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                        title="Remove image"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Multi-Image Handling Option */}
            {stagedImages.length > 1 && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  How should multiple images be read?
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    name="multiImageMode"
                    checked={!combineImagesAsSingleBill}
                    onChange={() => setCombineImagesAsSingleBill(false)}
                  />
                  <span>Separate bills (extract each bill independently)</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="radio"
                    name="multiImageMode"
                    checked={combineImagesAsSingleBill}
                    onChange={() => setCombineImagesAsSingleBill(true)}
                  />
                  <span>
                    Pages of the same bill (e.g. Page 1 Invoice + Page 2 e-Way
                    Bill)
                  </span>
                </label>
              </div>
            )}

            {errorMsg && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2 text-xs text-red-800">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          {/* Right 7 Cols: Live Camera Viewfinder OR Interactive Image Preview & Pre-processing */}
          <div className="lg:col-span-7 flex flex-col bg-slate-900 rounded-xl overflow-hidden border border-slate-800 min-h-[440px]">
            {isCameraActive ? (
              <div className="flex-1 flex flex-col justify-between p-4">
                <div className="flex items-center justify-between text-xs text-slate-300 pb-2">
                  <span>Live Camera Viewfinder — Position GST Bill Clearly</span>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded"
                  >
                    Cancel Camera
                  </button>
                </div>

                <div className="flex-1 flex items-center justify-center bg-black rounded-lg overflow-hidden">
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="max-h-[360px] w-auto object-contain"
                  />
                </div>

                <div className="pt-3 flex justify-center">
                  <button
                    type="button"
                    onClick={handleCaptureCameraFrame}
                    className="inline-flex items-center gap-2 px-6 py-2.5 text-xs font-bold text-slate-900 bg-white hover:bg-slate-100 rounded-lg shadow cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Capture Bill Photo</span>
                  </button>
                </div>
              </div>
            ) : activeImage ? (
              <div className="flex-1 flex flex-col justify-between">
                {/* Image Enhancement Toolbar */}
                <div className="px-4 py-2.5 bg-slate-950 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-mono text-slate-300 truncate max-w-[220px]">
                    {activeImage.name}
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        handleTransformActiveImage(
                          (activeImage.rotation + 90) % 360,
                          activeImage.highContrast
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded cursor-pointer"
                      title="Rotate 90 degrees clockwise"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      <span>Rotate 90°</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleTransformActiveImage(
                          activeImage.rotation,
                          !activeImage.highContrast
                        )
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
                        activeImage.highContrast
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                      title="Enhance contrast for photographed paper bills"
                    >
                      <Contrast className="w-3.5 h-3.5" />
                      <span>
                        {activeImage.highContrast
                          ? 'High-Contrast On'
                          : 'Enhance Contrast'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setPreviewZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))
                      }
                      className="p-1 text-slate-300 bg-slate-800 hover:bg-slate-700 rounded cursor-pointer"
                      title="Zoom Out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono text-slate-400 px-1">
                      {Math.round(previewZoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))
                      }
                      className="p-1 text-slate-300 bg-slate-800 hover:bg-slate-700 rounded cursor-pointer"
                      title="Zoom In"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Image Viewport */}
                <div className="flex-1 overflow-auto p-4 flex items-center justify-center max-h-[410px]">
                  <img
                    src={activeImage.processedDataUrl}
                    alt={activeImage.name}
                    referrerPolicy="no-referrer"
                    style={{
                      transform: `scale(${previewZoom})`,
                      transformOrigin: 'top center',
                    }}
                    className="max-w-full max-h-[380px] object-contain rounded shadow transition-transform duration-150"
                  />
                </div>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400 space-y-2">
                <ImageIcon className="w-10 h-10 text-slate-600" />
                <div className="text-sm font-medium text-slate-300">
                  Bill Photo Preview &amp; Enhancement Canvas
                </div>
                <p className="text-xs text-slate-400 max-w-sm">
                  Upload a photo of your Sales or Purchase bill, paste a
                  WhatsApp image with Ctrl+V, use your camera, or load the
                  sample bill photo to preview and extract it into Tally Prime
                  XML.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-4">
          <div className="text-xs text-slate-500">
            Extracts Party GSTIN, HSN codes, Quantities, Taxable Rates, IGST /
            CGST+SGST, Round Off, and e-Way Bill into Tally XML.
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={stagedImages.length === 0 || isExtracting}
              onClick={handleExtractFromStagedImages}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              {isExtracting ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Reading Bill Image(s) with Gemini...</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    Extract {stagedImages.length || ''} Bill Image
                    {stagedImages.length === 1 ? '' : 's'} to Tally XML
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
