export interface PdfJpegPage {
  jpegBytes: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
}

const PDF_PAGE_WIDTH_PT = 595.28;
const PDF_PAGE_HEIGHT_PT = 841.89;

function asciiBytes(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

export function dataUrlToBytes(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i) & 0xff;
    }
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function concatByteChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function escapePdfLiteralText(text: string): string {
  return text
    .replace(/[^\x20-\x7E\n]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Builds a valid PDF 1.4 binary from one or more JPEG canvas page images.
 */
export function buildPdfBytesFromJpegPages(pages: PdfJpegPage[]): Uint8Array {
  if (pages.length === 0) {
    return buildPlainTextFallbackPdfBytes('');
  }

  const objects: Array<{ id: number; parts: Uint8Array[] }> = [];
  const catalogId = 1;
  const pagesId = 2;
  const pageIds: number[] = [];

  let nextId = 3;
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const pageId = nextId++;
    const contentId = nextId++;
    const imageId = nextId++;
    const imgName = `/Im${i + 1}`;
    pageIds.push(pageId);

    const contentStream = `q\n${PDF_PAGE_WIDTH_PT.toFixed(2)} 0 0 ${PDF_PAGE_HEIGHT_PT.toFixed(2)} 0 0 cm\n${imgName} Do\nQ\n`;

    objects.push({
      id: pageId,
      parts: [
        asciiBytes(
          `${pageId} 0 obj\n<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PDF_PAGE_WIDTH_PT} ${PDF_PAGE_HEIGHT_PT}] /Resources << /XObject << ${imgName} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
        ),
      ],
    });

    objects.push({
      id: contentId,
      parts: [
        asciiBytes(
          `${contentId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
        ),
      ],
    });

    objects.push({
      id: imageId,
      parts: [
        asciiBytes(
          `${imageId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${page.pixelWidth} /Height ${page.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpegBytes.byteLength} >>\nstream\n`
        ),
        page.jpegBytes,
        asciiBytes('\nendstream\nendobj\n'),
      ],
    });
  }

  const orderedObjects: Array<{ id: number; parts: Uint8Array[] }> = [
    {
      id: catalogId,
      parts: [asciiBytes(`${catalogId} 0 obj\n<< /Type /Catalog /Pages ${pagesId} 0 R >>\nendobj\n`)],
    },
    {
      id: pagesId,
      parts: [
        asciiBytes(
          `${pagesId} 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>\nendobj\n`
        ),
      ],
    },
    ...objects,
  ];

  return serializePdfObjects(orderedObjects, catalogId);
}

export function buildPlainTextFallbackPdfBytes(text: string): Uint8Array {
  const safeLines = escapePdfLiteralText(text || ' ')
    .split('\n')
    .slice(0, 40);
  const ops = ['BT', '/F1 12 Tf', '48 790 Td', '16 TL'];
  safeLines.forEach((line, idx) => {
    if (idx === 0) ops.push(`(${line}) Tj`);
    else ops.push(`T* (${line}) Tj`);
  });
  ops.push('ET');
  const stream = `${ops.join('\n')}\n`;

  const objs = [
    {
      id: 1,
      parts: [asciiBytes('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')],
    },
    {
      id: 2,
      parts: [asciiBytes('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n')],
    },
    {
      id: 3,
      parts: [
        asciiBytes(
          `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_PAGE_WIDTH_PT} ${PDF_PAGE_HEIGHT_PT}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n`
        ),
      ],
    },
    {
      id: 4,
      parts: [
        asciiBytes(`4 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`),
      ],
    },
    {
      id: 5,
      parts: [
        asciiBytes('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'),
      ],
    },
  ];

  return serializePdfObjects(objs, 1);
}

function serializePdfObjects(
  orderedObjects: Array<{ id: number; parts: Uint8Array[] }>,
  catalogId: number
): Uint8Array {
  const chunks: Uint8Array[] = [];
  const header = asciiBytes('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');
  chunks.push(header);
  let offset = header.byteLength;

  const offsets = new Map<number, number>();
  for (const obj of orderedObjects) {
    offsets.set(obj.id, offset);
    for (const part of obj.parts) {
      chunks.push(part);
      offset += part.byteLength;
    }
  }

  const xrefOffset = offset;
  const maxId = orderedObjects.reduce((m, o) => Math.max(m, o.id), 0);
  const xrefLines = [`xref\n0 ${maxId + 1}\n0000000000 65535 f \n`];
  for (let id = 1; id <= maxId; id++) {
    const pos = offsets.get(id) ?? 0;
    xrefLines.push(`${String(pos).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${maxId + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(asciiBytes(xrefLines.join('') + trailer));

  return concatByteChunks(chunks);
}
