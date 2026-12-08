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

export const downloadPdf = (data, filename, options = {}) => {
    downloadFile(data, filename, 'application/pdf', options);
};

export const downloadExtractedPdfs = async (results, sourceName, options = {}) => {
    options.signal?.throwIfAborted();
    if (results.length === 1) {
        downloadPdf(results[0], `extracted-${Date.now()}.pdf`, options);
        return;
    }

    const { zipSync } = await import('fflate');
    options.signal?.throwIfAborted();
    const stem = sourceName.split(/[\\/]/).pop().replace(/\.pdf$/i, '');
    const digits = Math.max(2, String(results.length).length);
    const entries = {};
    results.forEach((bytes, index) => {
        const number = String(index + 1).padStart(digits, '0');
        entries[`${stem}-${number}.pdf`] = bytes;
    });
    const archive = zipSync(entries, { level: 0 });
    downloadFile(archive, `${stem}-추출.zip`, 'application/zip', options);
};
