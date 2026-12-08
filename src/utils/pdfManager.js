import { PDFDocument } from 'pdf-lib';
import { parsePageRange } from './pageRange.js';
export { downloadPdf } from './pdfDownload.js';

// PDF 병합 함수
export const mergePdfs = async (files) => {
    const mergedPdf = await PDFDocument.create();

    for (const file of files) {
        const arrayBuffer = await file.arrayBuffer();
        const pdf = await PDFDocument.load(arrayBuffer);
        const copiedPages = await mergedPdf.copyPages(pdf, pdf.getPageIndices());
        copiedPages.forEach((page) => mergedPdf.addPage(page));
    }

    return await mergedPdf.save();
};

export const splitPdfGroups = async (file, ranges, { signal } = {}) => {
    signal?.throwIfAborted();
    const arrayBuffer = await file.arrayBuffer();
    signal?.throwIfAborted();
    const srcPdf = await PDFDocument.load(arrayBuffer);
    signal?.throwIfAborted();
    const totalPages = srcPdf.getPageCount();
    const groups = ranges.map((range, groupIndex) => {
        const indices = parsePageRange(range, totalPages);
        if (indices.length === 0) {
            const error = new Error('유효한 페이지 번호가 없습니다.');
            error.groupIndex = groupIndex;
            throw error;
        }
        return indices;
    });

    const results = [];
    for (const indices of groups) {
        const output = await PDFDocument.create();
        const pages = await output.copyPages(srcPdf, indices);
        signal?.throwIfAborted();
        pages.forEach(page => output.addPage(page));
        results.push(await output.save());
        signal?.throwIfAborted();
    }
    return results;
};

export const splitPdf = async (file, range) => {
    const [result] = await splitPdfGroups(file, [range]);
    return result;
};
