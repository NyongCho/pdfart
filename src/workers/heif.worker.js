import decoderUrl from 'libheif-js/libheif-wasm/libheif-bundle.mjs?url';

const reportFailure = () => self.postMessage({ error: 'HEIC·HEIF 이미지를 읽을 수 없습니다. 파일 형식과 손상 여부를 확인해 주세요.' });
// The decoder schedules display() in an async callback of its own.
self.onunhandledrejection = reportFailure;

// Each import owns a short-lived worker so cancellation also releases WASM memory.
self.onmessage = async ({ data: file }) => {
  try {
    const { default: createHeif } = await import(/* @vite-ignore */ decoderUrl);
    const heif = await createHeif();
    const decoder = new heif.HeifDecoder();
    const images = decoder.decode(new Uint8Array(await file.arrayBuffer()));
    const image = images.find(image => image.is_primary()) ?? images[0];
    if (!image) throw new Error();
    const width = image.get_width();
    const height = image.get_height();
    if (width <= 0 || height <= 0 || width * height > 64_000_000) {
      self.postMessage({ error: 'HEIC·HEIF 이미지는 최대 6,400만 화소까지 지원합니다.' });
      return;
    }
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    const pixels = context.createImageData(width, height);
    const decoded = await new Promise(resolve => image.display(pixels, resolve));
    if (!decoded) throw new Error();
    context.putImageData(decoded, 0, 0);
    const type = image.has_alpha_channel() ? 'image/png' : 'image/jpeg';
    const blob = await canvas.convertToBlob({ type, quality: 0.95 });
    self.postMessage({ blob });
  } catch {
    reportFailure();
  }
};
