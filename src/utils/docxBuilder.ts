import JSZip from 'jszip';

function escapeXmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isArabicText(str: string): boolean {
  return /[\u0600-\u06FF]/.test(str);
}

function buildParagraphXml(text: string, isTitle = false): string {
  const rtl = isArabicText(text);
  const pPrParts: string[] = [];
  if (rtl) {
    pPrParts.push('<w:bidi/>', '<w:jc w:val="right"/>');
  }
  if (isTitle) {
    pPrParts.push('<w:spacing w:after="160"/>');
  }

  const rPrParts: string[] = [];
  if (rtl) {
    rPrParts.push('<w:rtl/>');
  }
  if (isTitle) {
    rPrParts.push('<w:b/>', '<w:sz w:val="32"/>', '<w:color w:val="0F766E"/>');
  } else {
    rPrParts.push('<w:sz w:val="24"/>');
  }

  const pPr = pPrParts.length > 0 ? `<w:pPr>${pPrParts.join('')}</w:pPr>` : '';
  const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join('')}</w:rPr>` : '';

  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXmlText(
    text
  )}</w:t></w:r></w:p>`;
}

export async function buildDocxArchiveBlob(
  title: string,
  content: string
): Promise<Blob> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );

  const lines = content.split(/\r?\n/);
  const paragraphsXml: string[] = [];
  if (title.trim()) {
    paragraphsXml.push(buildParagraphXml(title.trim(), true));
  }
  for (const line of lines) {
    paragraphsXml.push(buildParagraphXml(line || ' '));
  }

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphsXml.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`
  );

  return zip.generateAsync({
    type: 'blob',
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    compression: 'DEFLATE',
  });
}
