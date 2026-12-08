import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Download, Eye, Scissors, Upload, X } from 'lucide-react';
import { parsePageRange } from '../utils/pageRange';

export default function SplitPdfWorkspace({ file, onFileChange }) {
  const [rows, setRows] = useState([{ id: 1, range: '' }]);
  const [activeId, setActiveId] = useState(1);
  const [preview, setPreview] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [actionError, setActionError] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const nextId = useRef(2);
  const inputs = useRef(new Map());
  const pendingFocus = useRef(null);
  const extraction = useRef(null);

  useEffect(() => {
    if (!file) return;
    let ignore = false;
    async function loadPreview() {
      try {
        const { renderPdfPages } = await import('../utils/pdfRenderer');
        if (ignore) return;
        const result = await renderPdfPages(file);
        if (!ignore) setPreview(result);
      } catch (error) {
        if (!ignore) setPreviewError(`미리보기를 불러오지 못했습니다: ${error.message}`);
      }
    }
    loadPreview();
    return () => { ignore = true; };
  }, [file]);

  useLayoutEffect(() => () => extraction.current?.abort(), []);

  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    const { id, caret } = pendingFocus.current;
    pendingFocus.current = null;
    const input = inputs.current.get(id);
    input?.focus();
    if (caret !== undefined) input?.setSelectionRange(caret, caret);
  });

  const activeIndex = rows.findIndex(row => row.id === activeId);
  const totalPages = preview?.totalPages;
  const pageSelections = useMemo(() => rows.map(row => (
    Number.isSafeInteger(totalPages) ? parsePageRange(row.range, totalPages) : null
  )), [rows, totalPages]);
  const selectedPageIndices = new Set(pageSelections[activeIndex]);

  function focusRow(id, caret) {
    pendingFocus.current = { id, caret };
    setActiveId(id);
  }

  function changeRange(index, value, caret) {
    setActionError(null);
    const parts = value.split('|');
    const replacements = parts.map((part, i) => ({
      id: i === 0 ? rows[index].id : nextId.current++,
      range: parts.length === 1 ? part : part.trim(),
    }));
    setRows([...rows.slice(0, index), ...replacements, ...rows.slice(index + 1)]);
    if (parts.length > 1) {
      const last = parts.at(-1);
      const leadingSpaces = last.length - last.trimStart().length;
      focusRow(replacements.at(-1).id, Math.max(0, caret - value.lastIndexOf('|') - 1 - leadingSpaces));
    }
  }

  function addRow() {
    const id = nextId.current++;
    setActionError(null);
    setRows([...rows, { id, range: '' }]);
    focusRow(id);
  }

  function removeRow(index) {
    const remaining = rows.filter((_, i) => i !== index);
    setActionError(null);
    setRows(remaining);
    focusRow(rows[index].id === activeId ? (remaining[index] ?? remaining.at(-1)).id : activeId);
  }

  function addPage(pageNumber) {
    if (selectedPageIndices.has(pageNumber - 1)) return;
    const range = rows[activeIndex].range.trimEnd();
    const separator = range.endsWith(',') ? ' ' : ', ';
    changeRange(activeIndex, range ? `${range}${separator}${pageNumber}` : String(pageNumber));
  }

  async function extract() {
    if (!file || extraction.current) return;
    const controller = new AbortController();
    extraction.current = controller;
    setIsProcessing(true);
    setActionError(null);
    try {
      const [{ splitPdfGroups }, { downloadExtractedPdfs }] = await Promise.all([
        import('../utils/pdfManager'),
        import('../utils/pdfDownload'),
      ]);
      controller.signal.throwIfAborted();
      const results = await splitPdfGroups(file, rows.map(row => row.range), { signal: controller.signal });
      controller.signal.throwIfAborted();
      await downloadExtractedPdfs(results, file.name, { signal: controller.signal });
    } catch (error) {
      if (controller.signal.aborted) return;
      const row = rows[error.groupIndex];
      if (row) focusRow(row.id);
      setActionError({
        id: row?.id,
        message: row ? `파일 ${error.groupIndex + 1}: ${error.message}` : `PDF 추출에 실패했습니다: ${error.message}`,
      });
    } finally {
      extraction.current = null;
      if (!controller.signal.aborted) setIsProcessing(false);
    }
  }

  function handleDrop(event) {
    event.preventDefault();
    setIsDragging(false);
    const pdf = Array.from(event.dataTransfer.files).find(item =>
      item.type === 'application/pdf' || (!item.type && /\.pdf$/i.test(item.name))
    );
    if (pdf) onFileChange(pdf);
    else setActionError({ message: 'PDF 파일만 지원합니다.' });
  }

  return (
    <>
      <section className="min-w-0 space-y-6 bg-white p-6 md:p-8 rounded-3xl shadow-lg border border-slate-200 min-h-[500px]">
        <div
          className={`border-4 border-dashed rounded-3xl p-8 text-center transition-all relative ${isDragging ? 'border-purple-500 bg-purple-50' : 'border-slate-300 hover:border-purple-400 hover:bg-slate-50'}`}
          onDragOver={event => { event.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
        >
          <input type="file" accept=".pdf" aria-label="추출할 원본 PDF" onChange={event => {
            if (event.target.files[0]) onFileChange(event.target.files[0]);
          }} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" />
          <Upload className="mx-auto h-12 w-12 text-slate-400 mb-2" />
          <p className="font-bold break-all text-slate-700">{file ? file.name : '여기로 PDF 드래그'}</p>
        </div>

        {file && (
          <fieldset disabled={isProcessing} className="min-w-0 space-y-4 bg-purple-50 p-4 sm:p-6 rounded-2xl border border-purple-100">
            <div>
              <h2 className="text-lg font-bold text-slate-800">파일별 페이지 범위</h2>
              <p className="mt-1 text-sm text-slate-600">한 줄이 PDF 한 개입니다. 세로줄(|)을 입력하면 줄이 나뉩니다.</p>
            </div>
            {rows.map((row, index) => (
              <div key={row.id} className="space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <label htmlFor={`split-range-${row.id}`} className="font-bold text-slate-800">
                    파일 {index + 1}<span className="sr-only"> 페이지 범위</span>
                  </label>
                  {row.id === activeId && <span className="rounded-full bg-purple-100 px-2 py-0.5 font-semibold text-purple-800">편집 중</span>}
                  <span className="ml-auto text-slate-600">{pageSelections[index] ? `${pageSelections[index].length}페이지` : '페이지 수 확인 전'}</span>
                  {rows.length > 1 && (
                    <button type="button" aria-label={`파일 ${index + 1} 삭제`} onClick={() => removeRow(index)} className="p-2 rounded-md text-slate-500 hover:bg-red-100 hover:text-red-700">
                      <X size={16} />
                    </button>
                  )}
                </div>
                <input
                  id={`split-range-${row.id}`}
                  ref={node => { if (node) inputs.current.set(row.id, node); else inputs.current.delete(row.id); }}
                  type="text"
                  placeholder="예: 1, 3, 5-10"
                  value={row.range}
                  aria-invalid={actionError?.id === row.id}
                  aria-describedby={actionError?.id === row.id ? 'split-error' : undefined}
                  onFocus={() => setActiveId(row.id)}
                  onChange={event => changeRange(index, event.target.value, event.target.selectionStart)}
                  className={`w-full p-3 text-base border-2 rounded-xl focus:border-purple-600 outline-hidden bg-white placeholder:text-slate-400 ${row.id === activeId ? 'border-purple-400' : 'border-purple-200'}`}
                />
              </div>
            ))}
            <button type="button" onClick={addRow} className="w-full py-2 rounded-xl bg-white border border-purple-300 font-semibold text-purple-800 hover:bg-purple-100">+ 파일 추가</button>
            <button type="button" onClick={extract} disabled={isProcessing} className="w-full py-4 px-2 bg-purple-600 hover:bg-purple-700 disabled:opacity-60 text-white rounded-2xl font-bold text-lg shadow-lg transition-all flex items-center justify-center gap-2">
              {isProcessing ? '처리 중...' : <><Download size={22} />{rows.length === 1 ? '추출 다운로드' : `PDF ${rows.length}개 추출 (ZIP)`}</>}
            </button>
          </fieldset>
        )}
        {actionError && <p id="split-error" role="alert" className="text-sm font-medium text-red-600">{actionError.message}</p>}
      </section>

      <section className="min-w-0 bg-slate-200 p-6 md:p-8 rounded-3xl min-h-[500px] border border-slate-300 flex flex-col">
        <h2 className="text-xl font-bold text-slate-600 mb-4 flex items-center gap-2">
          <Eye className="text-slate-500" />{file ? `파일 ${activeIndex + 1} 미리보기` : '실시간 미리보기'}
        </h2>
        <div className="flex-1 overflow-y-auto custom-scrollbar bg-slate-100 rounded-2xl p-4 shadow-inner">
          {!file && (
            <div className="text-center text-slate-400 mt-20">
              <Scissors size={48} className="mx-auto mb-2 opacity-20" />
              <p>파일을 선택하면 페이지 미리보기가 표시됩니다.</p>
            </div>
          )}
          {file && !preview && !previewError && <p className="text-center text-slate-500 mt-20">미리보기 불러오는 중...</p>}
          {previewError && (
            <div className="mt-20 text-center">
              <p role="alert" className="text-red-600">{previewError}</p>
              <p className="mt-2 text-sm text-slate-600">페이지 범위를 직접 입력해 추출할 수 있습니다.</p>
            </div>
          )}
          {preview && (
            <>
              {totalPages > preview.images.length && <p className="mb-3 text-sm text-slate-600">전체 {totalPages}페이지 중 1–{preview.images.length}페이지 표시</p>}
              <div className="grid grid-cols-3 gap-3">
                {preview.images.map(({ pageNumber, imgUrl }) => {
                  const selected = selectedPageIndices.has(pageNumber - 1);
                  return (
                    <button type="button" key={pageNumber} disabled={isProcessing} aria-label={`${pageNumber}페이지`} aria-pressed={selected} onClick={() => addPage(pageNumber)} className="min-w-0 self-start group relative rounded focus-visible:outline-purple-700">
                      <span className={`block bg-white p-1 rounded shadow-xs border transition-all ${selected ? 'border-purple-600 ring-2 ring-purple-500' : 'border-slate-200 group-hover:border-purple-500 group-hover:ring-2 ring-purple-200'}`}>
                        <img src={imgUrl} alt={`Page ${pageNumber}`} className="w-full h-auto rounded" />
                        <span className="block text-center text-xs font-bold text-slate-500 mt-1">P.{pageNumber}</span>
                      </span>
                      {selected && <Check aria-hidden="true" size={18} className="absolute top-1 right-1 rounded-full p-0.5 bg-purple-700 text-white" />}
                      <span aria-hidden="true" className="absolute inset-0 bg-transparent group-hover:bg-[rgba(147,51,234,0.1)] rounded transition-all flex items-center justify-center">
                        {!selected && <span className="opacity-0 group-hover:opacity-100 bg-purple-600 text-white text-[10px] px-2 py-1 rounded-full font-bold shadow-xs">추가 +</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
        <div className="mt-4 text-center text-xs text-slate-400">⚠️ 보안 알림: 미리보기 이미지는 서버로 전송되지 않고 로컬 메모리에서 생성됩니다.</div>
      </section>
    </>
  );
}
