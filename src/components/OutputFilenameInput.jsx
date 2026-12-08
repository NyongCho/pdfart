import { useId } from 'react';

export default function OutputFilenameInput({ value, onChange, extension, placeholder, disabled }) {
  const id = useId();
  const includesExtension = value.trimEnd().toLowerCase().endsWith(`.${extension}`);
  return (
    <div>
      <label htmlFor={id} className="mb-2 block font-bold text-slate-800">
        저장 파일명 <span aria-hidden="true" className="text-sm font-normal text-slate-500">(선택)</span>
      </label>
      <div className="flex overflow-hidden rounded-xl border-2 border-slate-200 bg-white focus-within:border-slate-600">
        <input
          id={id}
          type="text"
          name="outputFilename"
          value={value}
          onChange={event => onChange(event.target.value)}
          onBlur={event => onChange(event.target.value.trimEnd().replace(/(?:\s*\.(?:pdf|zip))+$/i, ''))}
          placeholder={placeholder}
          disabled={disabled}
          autoComplete="off"
          aria-describedby={`${id}-extension`}
          className="min-w-0 flex-1 p-3 text-base outline-hidden placeholder:text-slate-400"
        />
        <span id={`${id}-extension`} className={includesExtension ? 'sr-only' : 'flex items-center border-l border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-600'}>
          .{extension}
        </span>
      </div>
    </div>
  );
}
