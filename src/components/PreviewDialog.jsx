import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export default function PreviewDialog({ title, onClose, children }) {
  const dialog = useRef(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const node = dialog.current;
    node.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      node.close();
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      className="m-auto w-[min(96vw,80rem)] max-w-none overflow-hidden rounded-2xl bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/75">
      <div className="flex items-center justify-between gap-3 px-4 py-2">
        <h2 id={titleId} className="min-w-0 truncate font-semibold">{title}</h2>
        <button type="button" aria-label="닫기" onClick={onClose}
          className="flex size-10 shrink-0 items-center justify-center rounded-full text-slate-600 hover:bg-slate-100 focus-visible:outline-blue-600">
          <X size={22} aria-hidden="true" />
        </button>
      </div>
      <div className="preview-dialog-content">{children}</div>
    </dialog>
  );
}

export function RenderedPreview({ render, alt }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    render(controller.signal).then(result => {
      if (!controller.signal.aborted) setUrl(result);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [render]);

  if (failed) return <p role="alert">확대 미리보기를 불러오지 못했습니다.</p>;
  if (!url) return <p role="status">미리보기 불러오는 중…</p>;
  return <img src={url} alt={alt} />;
}
