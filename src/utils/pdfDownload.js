const downloadFile = (data, filename, type, options) => {
    const documentRef = options.documentRef ?? document;
    const urlApi = options.urlApi ?? URL;
    const blob = new Blob([data], { type });
    const objectUrl = urlApi.createObjectURL(blob);
    const link = documentRef.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    documentRef.body.append(link);

    try {
        link.click();
    } finally {
        link.remove();
        urlApi.revokeObjectURL(objectUrl);
    }
};

function customStem(name = '') {
    let stem = name.split(/[\\/]/).pop().trim()
        .replace(/[.\s]+$/, '')
        .replace(/(?:\s*\.(?:pdf|zip))+$/i, '')
        .replace(/^[.\s]+|[.\s]+$/g, '')
        .replace(/[\p{Cc}<>:"|?*]/gu, '_');
    if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*(?:\.|$)/i.test(stem)) {
        stem = `_${stem}`;
    }
    // Leave space in a 255-byte filename for even a ten-digit archive entry number.
    const { read } = new TextEncoder().encodeInto(stem, new Uint8Array(240));
    return stem.slice(0, read).replace(/[.\s]+$/, '');
}

export const downloadPdf = (data, filename, options = {}) => {
    const stem = customStem(options.outputName);
    downloadFile(data, stem ? `${stem}.pdf` : filename, 'application/pdf', options);
};

export const downloadExtractedPdfs = async (results, sourceName, options = {}) => {
    options.signal?.throwIfAborted();
    if (results.length === 1) {
        downloadPdf(results[0], `extracted-${Date.now()}.pdf`, options);
        return;
    }

    const { zipSync } = await import('fflate');
    options.signal?.throwIfAborted();
    const requestedStem = customStem(options.outputName);
    const stem = requestedStem || sourceName.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
    const digits = Math.max(2, String(results.length).length);
    const entries = {};
    results.forEach((bytes, index) => {
        const number = String(index + 1).padStart(digits, '0');
        entries[`${stem}-${number}.pdf`] = bytes;
    });
    const archive = zipSync(entries, { level: 0 });
    const filename = requestedStem ? `${requestedStem}.zip` : `${stem}-추출.zip`;
    downloadFile(archive, filename, 'application/zip', options);
};
