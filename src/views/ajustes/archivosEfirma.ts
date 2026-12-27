import { type DragEvent } from 'react';

export function makeFielDropHandlers(
  ext: '.cer' | '.key',
  isReadOnly: boolean,
  onSelect: (file: File | null) => void,
  onInvalidExt: (expectedExt: '.cer' | '.key', fileName: string) => void,
  onDragChange: (target: '.cer' | '.key' | null) => void
) {
  return {
    onDragEnter: (e: DragEvent<HTMLLabelElement>) => {
      if (isReadOnly) return;
      e.preventDefault();
      onDragChange(ext);
    },
    onDragOver: (e: DragEvent<HTMLLabelElement>) => {
      if (isReadOnly) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      onDragChange(ext);
    },
    onDragLeave: (e: DragEvent<HTMLLabelElement>) => {
      if (isReadOnly) return;
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        onDragChange(null);
      }
    },
    onDrop: (e: DragEvent<HTMLLabelElement>) => {
      if (isReadOnly) return;
      e.preventDefault();
      onDragChange(null);
      const dropped = e.dataTransfer.files?.[0];
      if (!dropped) return;
      if (dropped.name.toLowerCase().endsWith(ext)) onSelect(dropped);
      else onInvalidExt(ext, dropped.name);
    }
  };
}

export function getDropzoneClass(isReadOnly: boolean, hasFile: boolean, isDraggingOver = false): string {
  const base =
    'relative border-2 border-dashed rounded-2xl p-4 text-center flex flex-col items-center justify-center gap-1.5 transition-colors duration-200 focus-within:outline-2 focus-within:outline-blue-700 focus-within:outline-offset-2 focus-within:border-blue-600';
  if (isReadOnly) return `${base} border-slate-200 bg-slate-100/70 text-slate-600 cursor-not-allowed opacity-75`;
  if (isDraggingOver) return `${base} border-blue-600 bg-blue-50/90 ring-4 ring-blue-500/20 text-blue-950 cursor-copy`;
  if (hasFile) return `${base} border-emerald-400/80 bg-emerald-50/40 text-emerald-900 cursor-pointer`;
  return `${base} border-slate-300 hover:border-blue-400 bg-white hover:bg-blue-50/30 cursor-pointer`;
}
