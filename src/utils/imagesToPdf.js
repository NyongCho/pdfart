const thumbnailSize = 320;
const maxPdfPageSize = 14400;

async function imageFormat(file) {
  const bytes = new Uint8Array(await file.slice(0, 256).arrayBuffer());
  if ([0xff, 0xd8, 0xff].every((byte, i) => bytes[i] === byte)) return 'jpeg';
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, i) => bytes[i] === byte)) return 'png';
  const signature = String.fromCharCode(...bytes);
  if (signature.startsWith('RIFF') && signature.slice(8, 12) === 'WEBP') return 'webp';
  if (signature.slice(4, 8) === 'ftyp' && bytes.length >= 16) {
    const boxSize = new DataView(bytes.buffer).getUint32(0);
    const brands = [signature.slice(8, 12)];
    for (let offset = 16; offset + 4 <= Math.min(boxSize, bytes.length); offset += 4) {
      brands.push(signature.slice(offset, offset + 4));
    }
    if (!brands.some(brand => /^(avif|avis)$/.test(brand)) &&
        brands.some(brand => /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1)$/.test(brand))) return 'heif';
  }
  throw new Error('JPEG, PNG, WebP, HEIC 또는 HEIF 파일을 선택해 주세요.');
}

async function decodeHeif(file, signal) {
  signal.throwIfAborted();
  const worker = new Worker(new URL('../workers/heif.worker.js', import.meta.url), { type: 'module' });
  let onAbort;
  try {
    return await new Promise((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      worker.onmessage = ({ data }) => data.blob ? resolve(data.blob) : reject(new Error(data.error));
      worker.onerror = () => reject(new Error('HEIC·HEIF 디코더를 실행할 수 없습니다.'));
      worker.postMessage(file);
    });
  } finally {
    worker.terminate();
    signal.removeEventListener('abort', onAbort);
  }
}

async function drawImage(file, maxDimension, signal) {
  signal.throwIfAborted();
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    signal.throwIfAborted();
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('이미지를 그릴 메모리가 부족합니다.');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    bitmap.close();
  }
}

export async function prepareImage(file, signal) {
  const format = await imageFormat(file);
  const previewFile = format === 'heif' ? await decodeHeif(file, signal) : file;
  const canvas = await drawImage(previewFile, thumbnailSize, signal);
  try {
    return { file, previewFile, format, thumbnail: canvas.toDataURL('image/png') };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

async function encodeImage(item, signal) {
  if (item.format === 'heif') return item.previewFile.arrayBuffer();
  // Drawing the decoded first frame also applies EXIF rotation and mirroring.
  const canvas = await drawImage(item.file, Infinity, signal);
  const mime = item.format === 'jpeg' ? 'image/jpeg' : 'image/png';
  try {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, 0.95));
    if (!blob) throw new Error('이미지를 변환할 메모리가 부족합니다.');
    return await blob.arrayBuffer();
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function imagesToPdf(items, signal) {
  const { PDFDocument } = await import('pdf-lib');
  signal.throwIfAborted();
  const pdf = await PDFDocument.create();
  for (const item of items) {
    try {
      const bytes = await encodeImage(item, signal);
      signal.throwIfAborted();
      const jpeg = item.format === 'jpeg' || (item.format === 'heif' && item.previewFile.type === 'image/jpeg');
      const image = jpeg ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
      const scale = Math.min(1, maxPdfPageSize / Math.max(image.width, image.height));
      const { width, height } = image.scale(scale);
      const page = pdf.addPage([width, height]);
      page.drawImage(image, { x: 0, y: 0, width, height });
      // Release decompressed pixels before reading the next file.
      await image.embed();
    } catch (error) {
      signal.throwIfAborted();
      throw new Error(`${item.displayName || item.file.name} — ${error.message}`);
    }
  }
  signal.throwIfAborted();
  return pdf.save();
}
