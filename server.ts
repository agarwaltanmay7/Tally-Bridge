import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: "50mb" }));

function getGeminiClient() {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

const INVOICE_EXTRACTION_SCHEMA = {
  type: Type.ARRAY,
  description:
    "List of unique GST Tax Invoices extracted from the document. Do not create separate invoice entries for e-Way Bill pages that correspond to an already extracted Tax Invoice; instead, merge the e-Way Bill metadata into that invoice.",
  items: {
    type: Type.OBJECT,
    properties: {
      invoiceNumber: {
        type: Type.STRING,
        description: "Invoice number (e.g. EVPL/25-26/192)",
      },
      invoiceDate: {
        type: Type.STRING,
        description: "Invoice date normalized to YYYY-MM-DD format (e.g. 2025-04-24)",
      },
      voucherType: {
        type: Type.STRING,
        description: "Either 'Sales', 'Purchase', 'Credit Note', or 'Debit Note'",
      },
      originalInvoiceNo: {
        type: Type.STRING,
        description: "Original invoice number if this document is a Credit Note or Debit Note",
      },
      originalInvoiceDate: {
        type: Type.STRING,
        description: "Original invoice date (YYYY-MM-DD) if Credit Note or Debit Note",
      },
      supplierName: {
        type: Type.STRING,
        description: "Seller / Supplier company legal or trade name",
      },
      supplierGstin: {
        type: Type.STRING,
        description: "15-character GSTIN of the supplier",
      },
      supplierState: {
        type: Type.STRING,
        description: "State name of the supplier (e.g. Haryana)",
      },
      supplierStateCode: {
        type: Type.STRING,
        description: "2-digit GST state code of the supplier (e.g. 06)",
      },
      supplierAddress: {
        type: Type.STRING,
        description: "Full postal address of the supplier",
      },
      buyerName: {
        type: Type.STRING,
        description: "Buyer (Bill To) party name",
      },
      buyerGstin: {
        type: Type.STRING,
        description: "15-character GSTIN of the buyer",
      },
      buyerState: {
        type: Type.STRING,
        description: "State name of the buyer (e.g. Uttar Pradesh)",
      },
      buyerStateCode: {
        type: Type.STRING,
        description: "2-digit GST state code of the buyer (e.g. 09)",
      },
      buyerAddress: {
        type: Type.STRING,
        description: "Full postal address of the buyer",
      },
      placeOfSupply: {
        type: Type.STRING,
        description: "Place of supply state name",
      },
      irn: {
        type: Type.STRING,
        description: "64-character e-Invoice IRN hash if present, without hyphens or line breaks",
      },
      ackNo: {
        type: Type.STRING,
        description: "e-Invoice Ack No. if present",
      },
      ackDate: {
        type: Type.STRING,
        description: "e-Invoice Ack Date in YYYY-MM-DD format if present",
      },
      ewayBillNo: {
        type: Type.STRING,
        description: "12-digit e-Way Bill number if present",
      },
      ewayBillDate: {
        type: Type.STRING,
        description: "e-Way Bill date in YYYY-MM-DD format if present",
      },
      vehicleNo: {
        type: Type.STRING,
        description: "Motor vehicle registration number (e.g. HR57A1513)",
      },
      referenceNo: {
        type: Type.STRING,
        description: "Reference number or Buyer's Order No. if present",
      },
      termsOfDelivery: {
        type: Type.STRING,
        description: "Terms of delivery or special warranty notes if present",
      },
      supplyType: {
        type: Type.STRING,
        description: "'Inter-State' (IGST) or 'Intra-State' (CGST+SGST)",
      },
      lineItems: {
        type: Type.ARRAY,
        description: "Line items of goods or services on the invoice",
        items: {
          type: Type.OBJECT,
          properties: {
            description: {
              type: Type.STRING,
              description: "Item name / description of goods (include variant/suffix like WW if printed under item name)",
            },
            hsnSac: {
              type: Type.STRING,
              description: "HSN or SAC code (e.g. 87116020)",
            },
            gstRate: {
              type: Type.NUMBER,
              description: "Total GST percentage rate for the item (e.g. 5, 12, 18, 28)",
            },
            quantity: {
              type: Type.NUMBER,
              description: "Numeric quantity (e.g. 5)",
            },
            unit: {
              type: Type.STRING,
              description: "Unit of measure code (e.g. PCS, NOS, KGS)",
            },
            rateInclTax: {
              type: Type.NUMBER,
              description: "Rate inclusive of tax per unit if shown on bill",
            },
            rateExclTax: {
              type: Type.NUMBER,
              description: "Taxable rate per unit (exclusive of GST)",
            },
            amount: {
              type: Type.NUMBER,
              description: "Taxable line amount before tax",
            },
            batchOrChassisNo: {
              type: Type.STRING,
              description: "Chassis number, motor serial number, or batch number if printed for the item",
            },
          },
          required: ["description", "hsnSac", "gstRate", "quantity", "unit", "rateExclTax", "amount"],
        },
      },
      taxableValue: {
        type: Type.NUMBER,
        description: "Total taxable value across all line items",
      },
      igstAmount: {
        type: Type.NUMBER,
        description: "Total IGST amount (0 if intra-state)",
      },
      cgstAmount: {
        type: Type.NUMBER,
        description: "Total CGST amount (0 if inter-state)",
      },
      sgstAmount: {
        type: Type.NUMBER,
        description: "Total SGST amount (0 if inter-state)",
      },
      freightAmount: {
        type: Type.NUMBER,
        description: "Freight, packing, forwarding, or insurance charges if separately billed (0 if none)",
      },
      discountAmount: {
        type: Type.NUMBER,
        description: "Post-line trade/cash discount amount subtracted on invoice (0 if none)",
      },
      tcsAmount: {
        type: Type.NUMBER,
        description: "TCS or TDS amount charged on the invoice (0 if none)",
      },
      roundOff: {
        type: Type.NUMBER,
        description: "Signed round-off amount (e.g. 0.01 or -0.01; negative if 'Less: R/off (-)0.01')",
      },
      totalAmount: {
        type: Type.NUMBER,
        description: "Final grand total invoice amount",
      },
    },
    required: [
      "invoiceNumber",
      "invoiceDate",
      "supplierName",
      "buyerName",
      "supplyType",
      "lineItems",
      "taxableValue",
      "igstAmount",
      "cgstAmount",
      "sgstAmount",
      "roundOff",
      "totalAmount",
    ],
  },
};

app.post("/api/invoices/extract", async (req, res) => {
  try {
    const {
      mimeType,
      data,
      images,
      fileName,
      useSampleAsset,
      combineImagesAsSingleBill = false,
      defaultVoucherType = "Purchase",
      companyName = "",
      companyGstin = "",
    } = req.body;

    const mediaParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];

    if (useSampleAsset) {
      const samplePath = path.resolve(
        process.cwd(),
        "public/assets/aistudio/Sales_Bill__N_S_ba49e135.pdf"
      );
      if (!fs.existsSync(samplePath)) {
        res.status(404).json({ error: "Sample invoice PDF not found on server." });
        return;
      }
      mediaParts.push({
        inlineData: {
          mimeType: "application/pdf",
          data: fs.readFileSync(samplePath).toString("base64"),
        },
      });
    } else if (Array.isArray(images) && images.length > 0) {
      for (const img of images) {
        if (img?.data) {
          mediaParts.push({
            inlineData: {
              mimeType: img.mimeType || "image/jpeg",
              data: img.data,
            },
          });
        }
      }
    } else if (data) {
      mediaParts.push({
        inlineData: {
          mimeType: mimeType || "application/pdf",
          data,
        },
      });
    }

    if (mediaParts.length === 0) {
      res.status(400).json({ error: "Missing document or image data for extraction." });
      return;
    }

    const ai = getGeminiClient();

    const multiImageInstruction =
      Array.isArray(images) && images.length > 1
        ? combineImagesAsSingleBill
          ? `These ${images.length} images are pages/photos of the SAME invoice (for example, Page 1 Tax Invoice photo + Page 2 e-Way Bill photo). Combine all information across these images into a single unified Tax Invoice record.`
          : `There are ${images.length} bill images provided. Extract every distinct GST Tax Invoice across the images, merging any accompanying e-Way Bill image into its matching Tax Invoice.`
        : "";

    const companyContextInstruction =
      companyName || companyGstin
        ? `Target Tally Company Context: Name="${companyName}", GSTIN="${companyGstin}". If this company matches the Seller/Supplier on an invoice, set voucherType to "Sales" (or "Credit Note" if it is a credit note/sales return). If this company matches the Buyer/Recipient on an invoice, set voucherType to "Purchase" (or "Debit Note" if it is a debit note). Otherwise default to "${defaultVoucherType}".`
        : `Set voucherType to "${defaultVoucherType}" by default (unless the bill is explicitly titled Credit Note or Debit Note).`;

    const prompt = `Extract all unique GST Tax Invoices from the provided document or bill image(s) ("${fileName || "Uploaded Bill"}").
${multiImageInstruction}
Important instructions for reading photographed, scanned, WhatsApp, or PDF Indian GST bills for any company for Tally Prime:
1. Carefully read photographed or scanned paper bills from any company or industry. Accurately transcribe 15-character GSTINs, HSN/SAC codes, Invoice Numbers, Vehicle Numbers, and 12-digit e-Way Bill numbers.
2. If the upload contains multiple invoices across pages, extract EVERY distinct Tax Invoice in the file. If an e-Way Bill page accompanies a Tax Invoice, merge the e-Way Bill details (e-Way Bill No, Date, Vehicle No) into the matching Tax Invoice without creating a duplicate invoice record.
3. Convert all dates (such as "24-Apr-25", "05/05/2025", "1-Mar-26") into strict ISO "YYYY-MM-DD" format (e.g., "2025-04-24", "2025-05-05", "2026-03-01").
4. Clean any hyphenated line-breaks in the 64-character IRN string so the IRN is one continuous hexadecimal string.
5. Preserve sub-descriptions on line items. If rate inclusive of tax is not explicitly printed on the bill, compute rateInclTax = rateExclTax * (1 + gstRate/100).
6. Check whether "R/off" is positive (added to taxable + tax) or negative ("Less : R/off (-)0.01", subtracted from taxable + tax). Verify that taxableValue + igstAmount + cgstAmount + sgstAmount + freightAmount - discountAmount + tcsAmount + roundOff equals totalAmount.
7. Determine supplyType: if IGST is charged (or supplier and buyer states differ), set supplyType to "Inter-State"; if CGST and SGST are charged, set supplyType to "Intra-State".
8. ${companyContextInstruction}`;

    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: {
        parts: [
          ...mediaParts,
          {
            text: prompt,
          },
        ],
      },
      config: {
        responseMimeType: "application/json",
        responseSchema: INVOICE_EXTRACTION_SCHEMA,
      },
    });

    const rawText = (response.text ?? "[]").trim();
    const extractedInvoices = JSON.parse(rawText);

    res.json({
      invoices: Array.isArray(extractedInvoices) ? extractedInvoices : [],
    });
  } catch (error: any) {
    console.error("Gemini invoice extraction error:", error);
    const status = error?.status || 500;
    const message =
      error?.message ||
      "Failed to extract invoice data via Gemini API. Please check your document or API key in Settings > Secrets.";
    res.status(status).json({ error: message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*all", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
