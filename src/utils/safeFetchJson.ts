/**
 * Safely calls `/api/invoices/extract` and parses the response text without ever
 * throwing "Unexpected end of JSON input" if the response body is empty or truncated.
 */
export async function safeFetchInvoiceExtraction(
  requestBody: Record<string, any>
): Promise<{ invoices: any[] }> {
  const executeRequest = async (): Promise<Response> => {
    return fetch('/api/invoices/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
    });
  };

  let response = await executeRequest();
  let rawText = await response.text();

  // If proxy/connection returned an empty body on first attempt, retry once automatically
  if (!rawText || !rawText.trim()) {
    response = await executeRequest();
    rawText = await response.text();
  }

  if (!rawText || !rawText.trim()) {
    throw new Error(
      'The server returned an empty response while reading the bill. If uploading a very large PDF, try uploading fewer pages at a time.'
    );
  }

  let payload: any = null;
  try {
    payload = JSON.parse(rawText.trim());
  } catch {
    // Check if the server returned an HTML error page (e.g. 502/504/413)
    if (rawText.trim().startsWith('<')) {
      if (response.status === 413) {
        throw new Error(
          'The uploaded file is too large. Please upload a smaller PDF or image file.'
        );
      }
      throw new Error(
        `Server timed out or returned status ${response.status} while processing the bill. Please try again.`
      );
    }
    throw new Error(
      'Received an incomplete response while reading the bill. Please try uploading again.'
    );
  }

  if (!response.ok) {
    throw new Error(
      payload?.error ||
        `Failed to extract invoices (Status ${response.status}).`
    );
  }

  return {
    invoices: Array.isArray(payload?.invoices) ? payload.invoices : [],
  };
}
