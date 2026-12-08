import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

export async function openPdfPreview(file, signal) {
    const data = await file.arrayBuffer();
    signal.throwIfAborted();
    const loading = pdfjsLib.getDocument({ data });
    const destroy = () => { void loading.destroy().catch(() => {}); };
    signal.addEventListener('abort', destroy, { once: true });
    let pdf;
    try {
        pdf = await loading.promise;
        signal.throwIfAborted();
    } catch (error) {
        signal.removeEventListener('abort', destroy);
        if (!signal.aborted) destroy();
        throw error;
    }

    async function draw(pageNumber, thumbnailSignal, maxDimension) {
        signal.throwIfAborted();
        thumbnailSignal.throwIfAborted();
        const page = await pdf.getPage(pageNumber);
        signal.throwIfAborted();
        thumbnailSignal.throwIfAborted();
        const bounds = page.getViewport({ scale: 1 });
        const scale = maxDimension / Math.max(bounds.width, bounds.height);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        const task = page.render({ canvas, viewport });
        const cancel = () => task.cancel();
        thumbnailSignal.addEventListener('abort', cancel, { once: true });
        try {
            await task.promise;
            thumbnailSignal.throwIfAborted();
            return canvas.toDataURL();
        } finally {
            thumbnailSignal.removeEventListener('abort', cancel);
            canvas.width = canvas.height = 0;
            page.cleanup();
        }
    }

    // A single drawing canvas per document bounds work during fast scrolling.
    let pending = Promise.resolve();
    return {
        totalPages: pdf.numPages,
        thumbnail(pageNumber, thumbnailSignal, maxDimension = 360) {
            const result = pending.then(() => draw(pageNumber, thumbnailSignal, maxDimension));
            pending = result.catch(() => {});
            return result;
        },
    };
}

export async function renderPdfCover(file, signal, maxDimension = 360) {
    const lifetime = new AbortController();
    const abort = () => lifetime.abort();
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    try {
        const preview = await openPdfPreview(file, lifetime.signal);
        return await preview.thumbnail(1, lifetime.signal, maxDimension);
    } finally {
        signal.removeEventListener('abort', abort);
        lifetime.abort();
    }
}
