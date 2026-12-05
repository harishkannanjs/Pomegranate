/**
 * Extracts the first uploaded file buffer from a multipart/form-data request body.
 * Pure Node Buffer parsing with no external dependencies.
 */
export function extractMultipartFile(
  rawBody: Buffer,
  contentTypeHeader: string
): { filename: string; buffer: Buffer } | null {
  const boundaryMatch = contentTypeHeader.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) return null;
  const boundary = boundaryMatch[1] || boundaryMatch[2];
  const boundaryBuf = Buffer.from(`--${boundary}`, 'latin1');

  let pos = rawBody.indexOf(boundaryBuf);
  while (pos !== -1) {
    const partStart = pos + boundaryBuf.length;
    // End boundary "--"
    if (rawBody[partStart] === 0x2d && rawBody[partStart + 1] === 0x2d) {
      break;
    }

    // Skip CRLF after boundary
    const headerStart =
      rawBody[partStart] === 0x0d && rawBody[partStart + 1] === 0x0a ? partStart + 2 : partStart;
    const headerEnd = rawBody.indexOf(Buffer.from('\r\n\r\n', 'latin1'), headerStart);
    if (headerEnd === -1) break;

    const headerStr = rawBody.subarray(headerStart, headerEnd).toString('utf-8');
    const dataStart = headerEnd + 4;
    const nextBoundary = rawBody.indexOf(boundaryBuf, dataStart);
    if (nextBoundary === -1) break;

    // Strip trailing CRLF before boundary
    let dataEnd = nextBoundary;
    if (dataEnd >= 2 && rawBody[dataEnd - 2] === 0x0d && rawBody[dataEnd - 1] === 0x0a) {
      dataEnd -= 2;
    }

    const filenameMatch = headerStr.match(/filename="([^"]*)"/i);
    if (filenameMatch) {
      return {
        filename: filenameMatch[1] || 'medium-export.zip',
        buffer: rawBody.subarray(dataStart, dataEnd),
      };
    }

    pos = nextBoundary;
  }

  return null;
}
