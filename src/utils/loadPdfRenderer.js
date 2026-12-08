export async function loadPdfRenderer(signal) {
    try {
        return await import('./pdfRenderer');
    } catch {
        signal.throwIfAborted();
    }

    try {
        const base = new URL(import.meta.env.BASE_URL, document.baseURI);
        const response = await fetch(new URL('preview-assets-v1.json', base), {
            cache: 'no-store', mode: 'same-origin', signal,
        });
        if (response.ok) {
            const manifest = await response.json();
            const file = manifest['src/utils/pdfRenderer.js']?.file;
            if (typeof file === 'string' && /^assets\/pdfRenderer-[\w-]+\.js$/.test(file)) {
                signal.throwIfAborted();
                const url = new URL(file, base).href;
                const renderer = await import(/* @vite-ignore */ url);
                if (typeof renderer.openPdfPreview === 'function' && typeof renderer.renderPdfCover === 'function') {
                    return renderer;
                }
            }
        }
    } catch {
        signal.throwIfAborted();
    }

    throw new Error('미리보기 도구에 연결할 수 없습니다. 페이지를 새로고침한 뒤 PDF를 다시 선택해 주세요.');
}
