import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';

const COLUMNS = 3;
const ROW_HEIGHT = 156;

function Thumbnail({ preview, page, selected, onSelect, disabled }) {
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
    <button type="button" data-page={page} aria-label={`${page}페이지`} aria-pressed={selected}
      disabled={disabled} onClick={() => onSelect(page)}
      className={`group relative flex min-h-0 min-w-0 flex-col items-center justify-center rounded-lg border bg-white p-1 shadow-xs focus-visible:outline-purple-700 ${selected ? 'border-purple-600 ring-2 ring-purple-500' : 'border-slate-200 hover:border-purple-500'}`}>
      {image
        ? <img src={image} alt={`Page ${page}`} className="h-0 min-h-0 w-full flex-1 object-contain" />
        : <span className="flex flex-1 items-center text-xs text-slate-500">{failed ? '미리보기 오류' : '로딩 중…'}</span>}
      <span className="mt-1 text-xs font-bold text-slate-600">P.{page}</span>
      {selected && <Check aria-hidden="true" size={18} className="absolute top-1 right-1 rounded-full bg-purple-700 p-0.5 text-white" />}
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-transparent transition-colors group-hover:bg-[rgba(147,51,234,0.1)]">
        {!selected && <span className="rounded-full bg-purple-600 px-2 py-1 text-[10px] font-bold text-white opacity-0 group-hover:opacity-100">추가 +</span>}
      </span>
    </button>
  );
}

export default function PdfPreviewList({ preview, selectedIndices, onSelect, disabled }) {
  const viewport = useRef(null);
  const jumpTarget = useRef(null);
  const [offset, setOffset] = useState(0);
  const [height, setHeight] = useState(0);
  const { totalPages } = preview;
  const rowCount = Math.ceil(totalPages / COLUMNS);
  const firstVisible = Math.floor(offset / ROW_HEIGHT);
  const afterVisible = Math.ceil((offset + height) / ROW_HEIGHT);
  const firstRow = Math.max(0, firstVisible - 1);
  const firstPage = firstRow * COLUMNS + 1;
  const lastPage = Math.min(totalPages, (afterVisible + 1) * COLUMNS);

  useLayoutEffect(() => {
    const node = viewport.current;
    const measure = () => {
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
    node.scrollTop = Math.floor((page - 1) / COLUMNS) * ROW_HEIGHT;
    const target = node.querySelector(`[data-page="${page}"]`);
    if (target) target.focus({ preventScroll: true });
    else jumpTarget.current = page;
    setOffset(node.scrollTop);
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
        <span>전체 {totalPages}쪽</span>
        {rowCount * ROW_HEIGHT > height && height > 0 && (
          <form onSubmit={jump} className="flex items-center gap-1.5">
            <input name="page" type="number" inputMode="numeric" min="1" max={totalPages} required aria-label="이동할 페이지" placeholder="쪽 번호" className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5" />
            <button type="submit" className="rounded-lg border border-purple-200 bg-white px-2.5 py-1.5 font-semibold text-purple-800">페이지 이동</button>
          </form>
        )}
      </div>
      <div ref={viewport} role="region" aria-label="페이지 미리보기 목록" tabIndex={0}
        onScroll={event => setOffset(event.currentTarget.scrollTop)}
        className="custom-scrollbar overflow-y-auto overscroll-contain rounded focus-visible:outline-purple-700"
        style={{ height: `min(${rowCount * ROW_HEIGHT}px, 55dvh, 36rem)` }}>
        <div className="relative" style={{ height: rowCount * ROW_HEIGHT }}>
          <div className="absolute inset-x-0 grid grid-cols-3 gap-x-2 px-1 pt-1"
            style={{ top: firstRow * ROW_HEIGHT, gridAutoRows: ROW_HEIGHT - 12, rowGap: 12 }}>
            {Array.from({ length: lastPage - firstPage + 1 }, (_, i) => {
              const page = firstPage + i;
              return <Thumbnail key={page} page={page} preview={preview} selected={selectedIndices.has(page - 1)} onSelect={onSelect} disabled={disabled} />;
            })}
          </div>
        </div>
      </div>
    </>
  );
}
