import { createColumnHelper, tableFeatures } from '@tanstack/react-table';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import { IconButton, StatusBadge } from '../../components/ui';
import type { AccountWithBalance } from '../../shared/types';
import type { UseCatalogoColumnsProps } from './useCatalogoColumns';
import { c153 } from '../../components/ui/cls';

export const catalogoTableFeatures = tableFeatures({});
export const columnHelper = createColumnHelper<typeof catalogoTableFeatures, AccountWithBalance>();

type LedgerActions = Pick<UseCatalogoColumnsProps, 'onSelectAccount' | 'onOpenLedger'>;

function abrirMayor(event: React.MouseEvent, accountId: string, { onSelectAccount, onOpenLedger }: LedgerActions) {
  event.stopPropagation();
  onSelectAccount(accountId);
  onOpenLedger(accountId);
}

export function columnaCodigo(props: LedgerActions & Pick<UseCatalogoColumnsProps,
  'collapsedCodes' | 'copiedCode' | 'onToggleNodeCollapse' | 'onCopyCode'>) {
  const { collapsedCodes, copiedCode, onToggleNodeCollapse, onSelectAccount, onCopyCode } = props;
  return columnHelper.accessor('code', {
    header: 'Código Cuenta',
    cell: (info) => {
      const row = info.row.original;
      const isCollapsed = Boolean(collapsedCodes[row.code]);
      const isParent = !row.isAffectable;
      const levelTone =
        row.level === 1
          ? 'slate'
          : row.level === 2
          ? 'blue'
          : row.level === 3
          ? 'emerald'
          : 'purple';
      return (
        <div className="flex items-center gap-1">
          {row.level > 1 && (
            <div
              style={{ width: `${(row.level - 1) * 14}px` }}
              className="shrink-0 flex items-center justify-end select-none pr-0.5"
              aria-hidden="true"
            >
              <span className="font-mono text-slate-600 font-bold text-xs whitespace-nowrap">
                {row.level === 2 ? '├─' : row.level === 3 ? '│ ├─' : '│ └─'}
              </span>
            </div>
          )}

          <span title={`Nivel jerárquico ${row.level}`} className="shrink-0">
            <StatusBadge tone={levelTone} shape="tag" className="text-[11px]! px-1!">
              N{row.level}
            </StatusBadge>
          </span>

          {isParent ? (
            <IconButton
              size="sm"
              variant="ghost"
              aria-expanded={!isCollapsed}
              onClick={(e) => {
                e.stopPropagation();
                onToggleNodeCollapse(row.code);
                onSelectAccount(row.id);
              }}
              title={isCollapsed ? 'Expandir subcuentas' : 'Contraer subcuentas'}
              ariaLabel={
                isCollapsed
                  ? `Expandir subcuentas de ${row.code}`
                  : `Contraer subcuentas de ${row.code}`
              }
              icon={
                isCollapsed ? (
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )
              }
            />
          ) : (
            <span
              title="Cuenta Afectable (registra pólizas)"
              className="w-2 h-2 rounded-full bg-emerald-600 shrink-0 ml-1 mr-0.5 inline-block"
            >
              <span className="sr-only">Afectable</span>
            </span>
          )}

          <button
            type="button"
            onClick={e => abrirMayor(e, row.id, props)}
            title="Ver Tarjeta Auxiliar / Libro Mayor"
            className="min-h-[24px] inline-flex items-center font-mono text-xs text-blue-800 hover:text-blue-950 underline decoration-dotted underline-offset-2 cursor-pointer font-semibold whitespace-nowrap tabular-nums"
          >
            {info.getValue()}
          </button>

          <IconButton
            size="sm"
            variant="ghost"
            onClick={(e) => {
              e.stopPropagation();
              onCopyCode(row.code);
            }}
            title={copiedCode === row.code ? 'Código copiado' : 'Copiar código contable'}
            ariaLabel={`Copiar código ${row.code}`}
            className={c153}
            icon={
              copiedCode === row.code ? (
                <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="w-3 h-3" aria-hidden="true" />
              )
            }
          />
        </div>
      );
    }
  });
}

export function columnaNombre(props: LedgerActions) {
  return columnHelper.accessor('name', {
    header: 'Nombre de la Cuenta',
    cell: (info) => {
      const row = info.row.original;
      return (
        <button
          type="button"
          title={row.name}
          aria-label={`Ver Libro Mayor de ${row.code} ${row.name}`}
          onClick={e => abrirMayor(e, row.id, props)}
          className={`min-h-[24px] inline-flex items-center text-left hover:text-blue-800 cursor-pointer max-w-[125px] lg:max-w-[135px] xl:max-w-[165px] 2xl:max-w-[300px] ${
            row.level === 1
              ? 'font-bold text-slate-900 uppercase tracking-tight text-xs'
              : row.level === 2
              ? 'font-semibold text-slate-800 text-xs'
              : 'text-slate-700 text-xs pl-1'
          }`}
        >
          <span className="truncate">{info.getValue()}</span>
        </button>
      );
    }
  });
}
