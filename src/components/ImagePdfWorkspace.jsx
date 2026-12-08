import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDownAZ, ArrowLeft, ArrowRight, Download, Images, ListOrdered, Upload, X } from 'lucide-react';
import OutputFilenameInput from './OutputFilenameInput';
import PreviewDialog from './PreviewDialog';

const orderButton = 'inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-amber-50 hover:text-amber-800 disabled:opacity-30';
const listAction = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:border-amber-500 focus-visible:outline-amber-700 disabled:opacity-50';
const nameOrder = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });

function dropImageId(list, { x, y }) {
  const hit = document.elementFromPoint(x, y);
  let card = hit?.closest('[data-image-id]');
  if (hit === list) {
    // The list has padding above its first row and below its last.
    if (y < list.firstElementChild.getBoundingClientRect().top) card = list.firstElementChild;
    if (y > list.lastElementChild.getBoundingClientRect().bottom) card = list.lastElementChild;
  }
  return card?.parentElement === list ? Number(card.dataset.imageId) : null;
}

function edgeSpeed(list, y) {
  const bounds = list.getBoundingClientRect();
  const top = Math.max(0, bounds.top);
  const bottom = Math.min(window.innerHeight, bounds.bottom);
  const band = Math.min(80, (bottom - top) / 4);
  if (band <= 0 || y < top || y > bottom) return 0;
  const up = Math.max(0, 1 - (y - top) / band);
  const down = Math.max(0, 1 - (bottom - y) / band);
  return (down - up) * 1.2; // Pixels per millisecond at the edge.
}

function FullImage({ item }) {
  const canvasRef = useRef(null);
  const [status, setStatus] = useState('loading');
  useEffect(() => {
    const canvas = canvasRef.current;
    let cancelled = false;
    createImageBitmap(item.previewFile ?? item.file, { imageOrientation: 'from-image' }).then(bitmap => {
      try {
        if (cancelled) return;
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        setStatus('ready');
      } finally {
        bitmap.close();
      }
    }).catch(() => {
      if (!cancelled) setStatus('error');
    });
    return () => {
      cancelled = true;
      canvas.width = canvas.height = 0;
    };
  }, [item]);

  return (
    <>
      <canvas ref={canvasRef} role="img" aria-label={item.displayName} hidden={status !== 'ready'} />
      {status === 'loading' && <p role="status">미리보기 불러오는 중…</p>}
      {status === 'error' && <p role="alert">확대 미리보기를 불러오지 못했습니다.</p>}
    </>
  );
}

export default function ImagePdfWorkspace() {
  const [items, setItems] = useState([]);
  const [zoomItem, setZoomItem] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [name, setName] = useState('');
  const [status, setStatus] = useState('');
  const [errors, setErrors] = useState([]);
  const [announcement, setAnnouncement] = useState('');
  const [overUpload, setOverUpload] = useState(false);
  const [dropTarget, setDropTarget] = useState(null);
  const dragId = useRef(null);
  const dragPoint = useRef(null);
  const scrollFrame = useRef(null);
  const nextId = useRef(0);
  const operation = useRef(null);

  useLayoutEffect(() => () => {
    operation.current?.controller.abort();
    operation.current = null;
    cancelAnimationFrame(scrollFrame.current);
  }, []);

  function stopScrolling() {
    cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
    dragPoint.current = null;
    setDropTarget(null);
  }

  function dragOverList(event) {
    if (dragId.current === null || exporting) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    const list = event.currentTarget;
    dragPoint.current = { x: event.clientX, y: event.clientY };
    setDropTarget(dropImageId(list, dragPoint.current));
    if (scrollFrame.current !== null) return;

    let previousTime = performance.now();
    function scroll(time) {
      scrollFrame.current = null;
      const point = dragPoint.current;
      if (!point) return;
      const speed = edgeSpeed(list, point.y);
      if (!speed || (speed < 0 ? list.scrollTop <= 0 : list.scrollTop + list.clientHeight >= list.scrollHeight - 1)) return;
      const elapsed = Math.min(32, Math.max(0, time - previousTime));
      previousTime = time;
      list.scrollTop += Math.sign(speed) * Math.max(1, Math.abs(speed) * elapsed);
      setDropTarget(dropImageId(list, point));
      scrollFrame.current = requestAnimationFrame(scroll);
    }
    scrollFrame.current = requestAnimationFrame(scroll);
  }

  function finish(job) {
    if (operation.current !== job) return;
    operation.current = null;
    setStatus('');
  }

  async function appendFiles(files) {
    if (!files.length) return;
    if (operation.current) {
      operation.current.queue?.push(...files);
      return;
    }
    const job = { controller: new AbortController(), queue: [...files] };
    const { signal } = job.controller;
    operation.current = job;
    setStatus('importing');
    setErrors([]);
    try {
      const { prepareImage } = await import('../utils/imagesToPdf');
      // New selections can append to the queue while a previous batch decodes.
      for (const file of job.queue) {
        signal.throwIfAborted();
        try {
          const image = await prepareImage(file, signal);
          signal.throwIfAborted();
          const item = { ...image, id: nextId.current++, displayName: file.name };
          setItems(previous => [...previous, item]);
        } catch (error) {
          signal.throwIfAborted();
          const reason = error.name === 'InvalidStateError' ? '이미지를 읽을 수 없습니다.' : error.message;
          setErrors(previous => [...previous, `${file.name} — ${reason}`]);
        }
      }
    } catch (error) {
      if (!signal.aborted) setErrors([error.message]);
    } finally {
      finish(job);
    }
  }

  function move(id, targetIndex) {
    const item = items.find(image => image.id === id);
    const target = items[targetIndex];
    if (!item || !target || item === target) return;
    setItems(previous => {
      const ordered = [...previous];
      const from = ordered.findIndex(image => image.id === id);
      const to = ordered.findIndex(image => image.id === target.id);
      if (from === -1 || to === -1) return previous;
      const [moved] = ordered.splice(from, 1);
      ordered.splice(to, 0, moved);
      return ordered;
    });
    setAnnouncement(`${targetIndex + 1}페이지로 이동했습니다. ${item.displayName}`);
  }

  function rename(id, displayName) {
    setItems(previous => previous.map(item => item.id === id ? { ...item, displayName } : item));
  }

  function numberImages() {
    setItems(previous => previous.map((item, index) => ({ ...item, displayName: String(index + 1) })));
    setAnnouncement('현재 순서대로 이미지 이름을 1부터 번호로 변경했습니다.');
  }

  function sortByName() {
    setItems(previous => [...previous].sort((a, b) => nameOrder.compare(a.displayName, b.displayName)));
    setAnnouncement('이미지를 이름순으로 정렬했습니다.');
  }

  function remove(item) {
    setItems(previous => previous.filter(image => image.id !== item.id));
    setAnnouncement(`이미지를 삭제했습니다. ${item.displayName}`);
  }

  async function save() {
    if (!items.length || operation.current) return;
    const job = { controller: new AbortController() };
    const { signal } = job.controller;
    operation.current = job;
    setStatus('exporting');
    setErrors([]);
    try {
      const [{ imagesToPdf }, { downloadPdf }] = await Promise.all([
        import('../utils/imagesToPdf'), import('../utils/pdfDownload'),
      ]);
      signal.throwIfAborted();
      const bytes = await imagesToPdf(items, signal);
      signal.throwIfAborted();
      downloadPdf(bytes, '이미지.pdf', { outputName: name });
    } catch (error) {
      if (!signal.aborted) setErrors([`PDF 변환에 실패했습니다. ${error.message}`]);
    } finally {
      finish(job);
    }
  }

  const exporting = status === 'exporting';

  return (
    <>
      <section className="min-w-0 space-y-6 bg-white p-6 md:p-8 rounded-3xl shadow-lg border border-slate-200 lg:min-h-[500px]">
        <div
          className={`relative rounded-3xl border-4 border-dashed p-8 text-center transition-colors focus-within:border-amber-600 ${overUpload ? 'border-amber-600 bg-amber-50' : 'border-slate-300 hover:border-amber-500 hover:bg-slate-50'}`}
          onDragOver={event => {
            event.preventDefault();
            if (!exporting && event.dataTransfer.types.includes('Files')) setOverUpload(true);
          }}
          onDragLeave={() => setOverUpload(false)}
          onDrop={event => {
            event.preventDefault();
            setOverUpload(false);
            if (!exporting) appendFiles(Array.from(event.dataTransfer.files));
          }}
        >
          <input
            type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif"
            aria-label="PDF로 변환할 이미지" disabled={exporting}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
            onChange={event => {
              const files = Array.from(event.target.files);
              event.target.value = '';
              appendFiles(files);
            }}
          />
          <Upload aria-hidden="true" className="mx-auto h-12 w-12 text-slate-400 mb-2" />
          <p className="font-bold text-slate-700">이미지 선택 또는 드래그</p>
          <p className="mt-1 text-sm text-slate-500">JPEG · PNG · WebP · HEIC · HEIF</p>
        </div>

        {items.length > 0 && (
          <div className="space-y-4">
            <OutputFilenameInput value={name} onChange={setName} extension="pdf" placeholder="이미지" disabled={exporting} />
            <button
              type="button" disabled={Boolean(status)} onClick={save}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-amber-700 px-2 py-4 font-bold text-lg text-white shadow-lg hover:bg-amber-800 disabled:opacity-60"
            >
              <Download size={22} aria-hidden="true" />{exporting ? 'PDF 만드는 중…' : 'PDF 다운로드'}
            </button>
          </div>
        )}
        {status && (
          <div className="flex items-center justify-between gap-3 text-sm text-slate-600">
            <p role="status">{exporting ? '이미지를 PDF로 변환하고 있습니다.' : '이미지를 불러오고 있습니다.'}</p>
            <button type="button" className="rounded-lg border border-slate-300 px-3 py-2" onClick={() => {
              const job = operation.current;
              if (job) {
                job.controller.abort();
                finish(job);
              }
            }}>취소</button>
          </div>
        )}
        {errors.length > 0 && <p role="alert" className="whitespace-pre-line break-words text-sm text-red-600">{errors.join('\n')}</p>}
      </section>

      <section className="min-w-0 rounded-3xl border border-slate-300 bg-slate-200 p-6 md:p-8 lg:min-h-[500px]">
        <h2 className="flex items-center gap-2 text-xl font-bold text-slate-700">
          <Images aria-hidden="true" className="text-amber-700" />이미지 순서
          {items.length > 0 && <span className="ml-auto text-sm font-medium text-slate-600">{items.length}페이지</span>}
        </h2>
        <p className="sr-only" aria-live="polite">{announcement}</p>
        {items.length === 0 ? (
          <div className="mt-4 rounded-2xl bg-slate-100 px-4 py-16 text-center text-slate-500">
            <p>이미지를 추가하면 한 장씩 PDF 페이지가 됩니다.</p>
          </div>
        ) : (
          <>
            <p className="my-2 text-sm text-slate-600">이미지를 누르면 크게 볼 수 있습니다. 이름을 편집한 뒤 정렬하거나, 드래그와 화살표로 순서를 바꾸세요.</p>
            <div className="mb-3 flex flex-wrap gap-2">
              <button type="button" onClick={numberImages} disabled={Boolean(status)} className={listAction}>
                <ListOrdered size={16} aria-hidden="true" />번호로 이름 변경
              </button>
              <button type="button" onClick={sortByName} disabled={Boolean(status) || items.length < 2} className={listAction}>
                <ArrowDownAZ size={16} aria-hidden="true" />이름순 정렬
              </button>
            </div>
            <ol
              aria-label="이미지 순서" tabIndex={0}
              onDragEnter={dragOverList}
              onDragOver={dragOverList}
              onDragLeave={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) stopScrolling();
              }}
              onDrop={event => {
                if (dragId.current === null) return;
                event.preventDefault();
                const target = dropImageId(event.currentTarget, { x: event.clientX, y: event.clientY });
                if (!exporting && target !== null) move(dragId.current, items.findIndex(image => image.id === target));
                dragId.current = null;
                stopScrolling();
              }}
              onDragEnd={() => { dragId.current = null; stopScrolling(); }}
              className="grid max-h-[65dvh] grid-cols-[repeat(auto-fill,minmax(min(9rem,100%),1fr))] gap-3 overflow-y-auto overscroll-contain rounded-xl p-1 custom-scrollbar focus-visible:outline-2 focus-visible:outline-amber-700"
            >
              {items.map((item, index) => (
                <li
                  key={item.id} data-image-id={item.id} draggable={!exporting && editingId !== item.id}
                  className={`min-w-0 rounded-xl border-2 bg-white p-2 shadow-xs cursor-grab active:cursor-grabbing ${dropTarget === item.id ? 'border-amber-600' : 'border-transparent'}`}
                  onDragStart={event => {
                    if (event.target !== event.currentTarget) return;
                    dragId.current = item.id;
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', String(item.id));
                  }}
                >
                  <button type="button" aria-label={`${item.displayName} 확대`} aria-haspopup="dialog"
                    onClick={() => setZoomItem(item)} className="preview-sheet rounded-lg border border-slate-200 bg-white focus-visible:outline-amber-700">
                    <img src={item.thumbnail} alt={item.displayName} draggable={false} />
                    <span className="absolute top-1 left-1 rounded-full bg-amber-700 px-2 py-0.5 text-xs font-bold text-white">{index + 1}</span>
                  </button>
                  <input type="text" aria-label={`${index + 1}페이지 이미지 이름`} title={`원본 파일명: ${item.file.name}`}
                    value={item.displayName} disabled={exporting}
                    onFocus={() => setEditingId(item.id)}
                    onChange={event => rename(item.id, event.target.value)}
                    onBlur={event => {
                      setEditingId(null);
                      const value = event.currentTarget.value.trim() || item.file.name;
                      if (value !== item.displayName) rename(item.id, value);
                    }}
                    onKeyDown={event => {
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
                    }}
                    className="mt-2 w-full min-w-0 cursor-text rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800 focus-visible:outline-amber-700" />
                  <div className="flex items-center">
                    <button type="button" aria-label={`${item.displayName} 앞으로 이동`} disabled={exporting || index === 0} onClick={() => move(item.id, index - 1)} className={orderButton}><ArrowLeft size={18} /></button>
                    <button type="button" aria-label={`${item.displayName} 뒤로 이동`} disabled={exporting || index === items.length - 1} onClick={() => move(item.id, index + 1)} className={orderButton}><ArrowRight size={18} /></button>
                    <button type="button" aria-label={`${item.displayName} 삭제`} disabled={exporting} onClick={() => remove(item)} className="ml-auto inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-red-100 hover:text-red-600 disabled:opacity-30"><X size={18} /></button>
                  </div>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
      {zoomItem && (
        <PreviewDialog title={zoomItem.displayName} onClose={() => setZoomItem(null)}>
          <FullImage item={zoomItem} />
        </PreviewDialog>
      )}
    </>
  );
}
