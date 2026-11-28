import { SectionCard } from '../../components/ui';

export function PolizasLoadingSkeleton() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-4">
      <span className="visually-hidden">Cargando pólizas del periodo...</span>
      {[0, 1, 2].map((idx) => (
        <div key={idx} aria-hidden="true">
          <SectionCard as="div" className="border-slate-200! p-4! animate-pulse" bodyClassName="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="h-6 w-24 rounded-lg bg-slate-200" />
                <div className="h-4 w-20 rounded bg-slate-200" />
                <div className="h-4 w-56 rounded bg-slate-200" />
              </div>
              <div className="flex items-center gap-2">
                <div className="h-5 w-28 rounded bg-slate-200" />
                <div className="h-6 w-20 rounded-full bg-slate-200" />
              </div>
            </div>
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="h-4 w-full rounded bg-slate-100" />
              <div className="h-4 w-5/6 rounded bg-slate-100" />
            </div>
          </SectionCard>
        </div>
      ))}
    </div>
  );
}
