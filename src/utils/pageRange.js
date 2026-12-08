export const parsePageRange = (text, totalPages) => {
    const pages = new Set();
    const parts = text.split(',').map(s => s.trim());

    parts.forEach(part => {
        if (!/^\d+(?:\s*-\s*\d+)?$/.test(part)) return;

        if (part.includes('-')) {
            const [start, end] = part.split('-').map(Number);
            if (Number.isSafeInteger(start) && Number.isSafeInteger(end)) {
                for (let i = Math.max(1, start); i <= Math.min(end, totalPages); i++) pages.add(i - 1);
            }
        } else {
            const num = Number(part);
            if (Number.isSafeInteger(num)) pages.add(num - 1);
        }
    });

    return Array.from(pages).filter(p => p >= 0 && p < totalPages).sort((a, b) => a - b);
};
