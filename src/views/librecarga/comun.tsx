import { Button } from '../../components/ui';
export const months = ['Todo el año', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto',
  'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const input = 'mt-1 block min-w-0 border border-slate-300 rounded-md bg-white text-slate-900 px-3 py-2 w-full max-w-xl';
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
      <span>Página {page + 1} de {Math.max(1, Math.ceil(total / size))}</span>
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
