import { Button } from '../../components/ui';
export const months = ['Todo el año', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto',
  'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const input = 'mt-1 block w-full max-w-xl min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
export const money = (n: number, currency = 'MXN') =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency, currencyDisplay: 'code' }).format(n);
export const statuses = {
  pending: 'Pendiente',
  blocked: 'Bloqueada',
  approved: 'Aprobada',
  rejected: 'Rechazada',
  linked: 'Vinculada',
  superseded: 'Sustituida',
};
export const message = (e: unknown) => e instanceof Error ? e.message : 'Error al consultar LibrePaq.';
export function Pager(
  { page, total, size, change }: { page: number; total: number; size: number; change: (n: number) => void },
) {
  return (
    <div className='flex items-center gap-3 py-2'>
      <Button variant='secondary' size='sm' disabled={!page} onClick={() => change(page - 1)}>
        Anterior
      </Button>
      <span className='text-xs text-slate-600 tabular-nums'>Página {page + 1} de {Math.max(1, Math.ceil(total / size))}</span>
      <Button
        variant='secondary'
        size='sm'
        disabled={(page + 1) * size >= total}
        onClick={() => change(page + 1)}
      >
        Siguiente
      </Button>
    </div>
  );
}
