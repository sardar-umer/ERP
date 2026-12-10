/**
 * Tovus AI attachments: files are read in the browser and sent to Grok as
 *  - images  → downscaled JPEG/PNG data URLs (Grok vision)
 *  - PDF     → its text; a scanned PDF (no text) → its first pages as images
 *  - Excel / CSV / text / JSON → text
 * Nothing is uploaded or kept on the server.
 */

export const AI_MAX_FILES = 4;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TEXT_CHARS = 60000;
const MAX_IMAGE_SIDE = 1600;
const SCANNED_PDF_PAGES = 3;

export const AI_ACCEPT = [
  'image/*', '.pdf', '.xlsx', '.xls', '.csv', '.txt', '.md', '.json', '.xml', '.log'
].join(',');

const ext = (name) => (String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';

const readAs = (file, how) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(new Error(`Could not read ${file.name}`));
  if (how === 'text') r.readAsText(file);
  else if (how === 'buffer') r.readAsArrayBuffer(file);
  else r.readAsDataURL(file);
});

const loadImage = (src) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('This image could not be opened'));
  img.src = src;
});

/** Image → data URL no larger than MAX_IMAGE_SIDE (PNG kept for screenshots with transparency) */
const shrinkImage = async (dataUrl, type) => {
  const img = await loadImage(dataUrl);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.width, img.height));
  if (scale === 1 && dataUrl.length < 1.5 * 1024 * 1024 && /png|jpe?g|webp/.test(type)) return dataUrl;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
};

const loadPdfJs = async () => {
  const pdfjs = await import('pdfjs-dist/build/pdf');
  await import('pdfjs-dist/build/pdf.worker.entry');
  return pdfjs;
};

const readPdf = async (file) => {
  const pdfjs = await loadPdfJs();
  const data = new Uint8Array(await readAs(file, 'buffer'));
  const doc = await pdfjs.getDocument({ data }).promise;
  let text = '';
  for (let n = 1; n <= doc.numPages && text.length < MAX_TEXT_CHARS; n += 1) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    text += `\n[Page ${n}]\n${content.items.map((i) => i.str).join(' ')}`;
  }
  if (text.replace(/\[Page \d+\]/g, '').trim().length > 40) {
    return { text: text.slice(0, MAX_TEXT_CHARS), pages: doc.numPages };
  }
  // scanned PDF: no text layer, so Grok reads the first pages as pictures
  const images = [];
  for (let n = 1; n <= Math.min(doc.numPages, SCANNED_PDF_PAGES); n += 1) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(2, MAX_IMAGE_SIDE / Math.max(base.width, base.height)) });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    images.push(canvas.toDataURL('image/jpeg', 0.85));
  }
  return { images, pages: doc.numPages };
};

const readSpreadsheet = async (file) => {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(new Uint8Array(await readAs(file, 'buffer')), { type: 'array' });
  const text = wb.SheetNames
    .map((name) => `[Sheet: ${name}]\n${XLSX.utils.sheet_to_csv(wb.Sheets[name], { blankrows: false })}`)
    .join('\n\n');
  return text.slice(0, MAX_TEXT_CHARS);
};

/**
 * One dropped / picked / pasted file → { id, name, kind, preview, images, text, note }
 * Throws an Error with a user-facing message when the file can't be used.
 */
export async function readAiAttachment(file) {
  if (!file) throw new Error('No file');
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than 20 MB.`);
  const e = ext(file.name);
  const type = String(file.type || '');
  const base = { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, name: file.name || 'pasted image' };

  if (type.startsWith('image/')) {
    if (/heic|heif|tiff|svg/i.test(type)) throw new Error(`${file.name}: save it as JPG or PNG first.`);
    const dataUrl = await shrinkImage(await readAs(file, 'dataUrl'), type);
    return { ...base, kind: 'image', preview: dataUrl, images: [dataUrl], text: '' };
  }
  if (type === 'application/pdf' || e === 'pdf') {
    const pdf = await readPdf(file);
    return pdf.images
      ? { ...base, kind: 'pdf', preview: pdf.images[0], images: pdf.images, text: '', note: `scanned PDF, first ${pdf.images.length} page(s)` }
      : { ...base, kind: 'pdf', images: [], text: pdf.text, note: `${pdf.pages} page(s)` };
  }
  if (['xlsx', 'xls'].includes(e)) {
    return { ...base, kind: 'sheet', images: [], text: await readSpreadsheet(file) };
  }
  if (['doc', 'docx', 'ppt', 'pptx'].includes(e)) {
    throw new Error(`${file.name}: Word / PowerPoint files can't be read here. Save it as PDF and attach that.`);
  }
  if (type.startsWith('text/') || ['csv', 'txt', 'md', 'json', 'xml', 'log'].includes(e)) {
    const text = String(await readAs(file, 'text')).slice(0, MAX_TEXT_CHARS);
    if (!text.trim()) throw new Error(`${file.name} is empty.`);
    return { ...base, kind: 'text', images: [], text };
  }
  throw new Error(`${file.name}: this file type can't be read. Attach an image, PDF, Excel, CSV or text file.`);
}

/** What goes to the server for one attachment */
export const toAiPayload = (a) => ({ name: a.name, images: a.images || [], text: a.text || '' });
