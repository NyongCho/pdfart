import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ZoomIn } from 'lucide-react';

const GRID_PADDING = 4;
const COLUMN_GAP = 8;
const ROW_GAP = 12;

function Thumbnail({ preview, page, selected, onSelect, onZoom, disabled }) {
  const [image, setImage] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    preview.thumbnail(page, controller.signal).then(url => {
      if (!controller.signal.aborted) setImage(url);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [page, preview]);

  return (
    <div className="page-card relative min-w-0">
      <button type="button" data-page={page} aria-label={`${page}페이지`} aria-pressed={selected}
        disabled={disabled} onClick={() => onSelect(page)}
        className={`group relative flex aspect-[210/297] w-full flex-col items-center justify-center rounded-lg border bg-white p-1 shadow-xs focus-visible:outline-purple-700 ${selected ? 'border-purple-600 ring-2 ring-purple-500' : 'border-slate-200 hover:border-purple-500'}`}>
        {image
          ? <img src={image} alt={`Page ${page}`} className="h-0 min-h-0 w-full flex-1 object-contain" />
          : <span className="flex flex-1 items-center text-xs text-slate-500">{failed ? '미리보기 오류' : '로딩 중…'}</span>}
        <span className="mt-1 text-xs font-bold text-slate-600">P.{page}</span>
        {selected && <Check aria-hidden="true" size={18} className="absolute top-1 left-1 rounded-full bg-purple-700 p-0.5 text-white" />}
        <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-transparent transition-colors group-hover:bg-[rgba(147,51,234,0.1)]">
          {!selected && <span className="rounded-full bg-purple-600 px-2 py-1 text-[10px] font-bold text-white opacity-0 group-hover:opacity-100">추가 +</span>}
        </span>
      </button>
      <button type="button" aria-label={`${page}페이지 확대 보기`} aria-haspopup="dialog"
        onClick={() => onZoom(page)}
        className="page-zoom absolute top-1 right-1 grid size-8 place-items-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm transition-opacity hover:text-purple-700 focus-visible:outline-purple-700">
        <ZoomIn size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export default function PdfPreviewList({ preview, selectedIndices, onSelect, onZoom, disabled }) {
  const viewport = useRef(null);
  const jumpTarget = useRef(null);
  const [offset, setOffset] = useState(0);
  const [height, setHeight] = useState(0);
  const [width, setWidth] = useState(320);
  const { totalPages } = preview;
  const columns = width < 320 ? 2 : 3;
  const cardWidth = (width - GRID_PADDING * 2 - COLUMN_GAP * (columns - 1)) / columns;
  const rowHeight = Math.max(1, cardWidth) * 297 / 210 + ROW_GAP;
  const rowCount = Math.ceil(totalPages / columns);
  const firstVisible = Math.floor(offset / rowHeight);
  const afterVisible = Math.ceil((offset + height) / rowHeight);
  const firstRow = Math.max(0, Math.min(rowCount - 1, firstVisible - 1));
  const firstPage = firstRow * columns + 1;
  const lastPage = Math.min(totalPages, (afterVisible + 1) * columns);

  useLayoutEffect(() => {
    const node = viewport.current;
    const measure = () => {
      setWidth(node.clientWidth);
      setHeight(node.clientHeight);
      setOffset(node.scrollTop);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (jumpTarget.current === null) return;
    const target = viewport.current.querySelector(`[data-page="${jumpTarget.current}"]`);
    if (target) {
      target.focus({ preventScroll: true });
      jumpTarget.current = null;
    }
  }, [offset, firstPage, lastPage]);

  function jump(event) {
    event.preventDefault();
    const page = event.currentTarget.elements.page.valueAsNumber;
    if (!Number.isInteger(page) || page < 1 || page > totalPages) return;
    const node = viewport.current;
    node.scrollTop = Math.floor((page - 1) / columns) * rowHeight;
    const target = node.querySelector(`[data-page="${page}"]`);
    if (target) target.focus({ preventScroll: true });
    else jumpTarget.current = page;
    setOffset(node.scrollTop);
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <span>전체 {totalPages}쪽</span>
        {rowCount * rowHeight > height + 1 && height > 0 && (
          <form onSubmit={jump} className="flex items-center gap-1.5">
            <input name="page" type="number" inputMode="numeric" min="1" max={totalPages} required aria-label="이동할 페이지" placeholder="쪽 번호" className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5" />
            <button type="submit" className="rounded-lg border border-purple-200 bg-white px-2.5 py-1.5 font-semibold text-purple-800">페이지 이동</button>
          </form>
        )}
      </div>
      <div ref={viewport} role="region" aria-label="페이지 미리보기 목록" tabIndex={0}
        onScroll={event => setOffset(event.currentTarget.scrollTop)}
        className="custom-scrollbar overflow-y-auto overscroll-contain rounded focus-visible:outline-purple-700"
        style={{ height: `min(${rowCount * rowHeight}px, 55dvh, 36rem)`, scrollbarGutter: 'stable' }}>
        <div className="relative" style={{ height: rowCount * rowHeight }}>
          <div className="absolute inset-x-0 grid"
            style={{ top: firstRow * rowHeight + GRID_PADDING, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              paddingInline: GRID_PADDING, columnGap: COLUMN_GAP, rowGap: ROW_GAP, gridAutoRows: rowHeight - ROW_GAP }}>
            {Array.from({ length: lastPage - firstPage + 1 }, (_, i) => {
              const page = firstPage + i;
              return <Thumbnail key={page} page={page} preview={preview} selected={selectedIndices.has(page - 1)} onSelect={onSelect} onZoom={onZoom} disabled={disabled} />;
            })}
          </div>
        </div>
      </div>
    </>
  );
}
