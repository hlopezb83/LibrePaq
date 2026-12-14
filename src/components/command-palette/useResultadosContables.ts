import { useMemo } from 'react';
import { BookOpen, Calendar, ReceiptText } from 'lucide-react';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { getCurrentFiscalPeriod } from '../../shared/date-utils';
import { MESES_SAT } from '../../shared/sat-constants';
import { FlattenedItem, normalizeText } from './commandPaletteTypes';
import type { UseCommandPaletteItemsProps } from './useCommandPaletteItems';

export function useResultadosContables({
  query, accounts, polizas = [], activeCompany, isReadOnlyClient, isOwner, isWorkspaceEmpty,
  onSelectRoute, onSelectAccount, onSelectPeriod
}: Omit<UseCommandPaletteItemsProps, 'navItems'>) {
  const filteredPeriods = useMemo<FlattenedItem[]>(() => {
    if (isOwner || isWorkspaceEmpty || !activeCompany) return [];
    const q = normalizeText(query);
    if (!q) return [];
    const isPeriodSearch =
      q.includes('mes') ||
      q.includes('periodo') ||
      q.includes('ejercicio') ||
      q.includes('ano') ||
      q.startsWith('p') ||
      MESES_SAT.some((m) => normalizeText(m.nombre).includes(q));

    if (!isPeriodSearch) return [];

    const fallbackPeriod = getCurrentFiscalPeriod();
    const activeYear = activeCompany?.currentYear ?? fallbackPeriod.year;
    const activePeriod = activeCompany?.currentPeriod ?? fallbackPeriod.period;

    return MESES_SAT.filter((m) => {
      const matchP = `p${m.periodo}`.includes(q) || `p0${m.periodo}`.includes(q);
      return normalizeText(m.nombre).includes(q) || matchP;
    }).map((m) => {
      const isCurrent = m.periodo === activePeriod;
      return {
        id: `period-${m.periodo}`,
        category: 'PERIODS' as const,
        categoryTitle: 'Periodos del Ejercicio Fiscal',
        title: `${m.nombre} ${activeYear}`,
        subtitle:
          m.periodo === 13
            ? 'Periodo M13: Póliza de Cierre y Traspaso de Resultados'
            : `Periodo contable ordinario #${m.periodo}`,
        badge: isCurrent ? 'Periodo Actual' : `Cambiar a P${m.periodo}`,
        badgeClass: isCurrent
          ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
          : 'bg-slate-100 text-slate-700 border-slate-200',
        shortcut: `P${String(m.periodo).padStart(2, '0')}`,
        icon: Calendar,
        action: () => {
          if (onSelectPeriod) {
            onSelectPeriod(activeYear, m.periodo);
          }
        }
      };
    });
  }, [activeCompany, query, onSelectPeriod, isOwner, isWorkspaceEmpty]);

  const filteredPolizas = useMemo<FlattenedItem[]>(() => {
    if (isReadOnlyClient || isOwner || isWorkspaceEmpty || !activeCompany) return [];
    const q = normalizeText(query);
    if (!q || polizas.length === 0) return [];

    return polizas
      .filter((p) => {
        if (p.companyId !== activeCompany.id) return false;
        const fullFolio = normalizeText(`${p.tipo} #${p.folio}`);
        const folioStr = String(p.folio);
        return (
          fullFolio.includes(q) ||
          folioStr === q ||
          normalizeText(p.concepto).includes(q) ||
          p.fecha.includes(q)
        );
      })
      .slice(0, 5)
      .map((p) => ({
        id: `pol-${p.id}`,
        category: 'POLIZAS' as const,
        categoryTitle: 'Pólizas Contables Coincidentes',
        title: `${p.tipo} #${p.folio} — ${p.concepto}`,
        subtitle: `Fecha: ${formatShortDate(p.fecha)} • Partidas: ${p.movements?.length ?? 0}`,
        meta: formatCurrency(p.totalCargos),
        badge: p.isBalanced ? 'Cuadrada' : 'Descuadrada',
        badgeClass: p.isBalanced
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
          : 'bg-amber-50 text-amber-700 border-amber-200',
        icon: ReceiptText,
        action: () => {
          onSelectRoute(`/polizas?search=${encodeURIComponent(`${p.tipo} #${p.folio}`)}`);
        }
      }));
  }, [polizas, query, onSelectRoute, isReadOnlyClient, isOwner, isWorkspaceEmpty, activeCompany]);

  const filteredAccounts = useMemo<FlattenedItem[]>(() => {
    if (isReadOnlyClient || isOwner || isWorkspaceEmpty || !activeCompany) return [];
    const q = normalizeText(query);
    const propias = accounts.filter(a => a.companyId === activeCompany.id);
    const source = !q ? propias.filter((a) => a.isAffectable).slice(0, 6) : propias;

    return source
      .filter((a) => {
        if (!q) return true;
        return (
          normalizeText(a.code).includes(q) ||
          normalizeText(a.name).includes(q) ||
          (a.satGroupCode && normalizeText(a.satGroupCode).includes(q))
        );
      })
      .slice(0, 8)
      .map((acc) => ({
        id: `acc-${acc.id}`,
        category: 'ACCOUNTS' as const,
        categoryTitle: 'Cuentas Contables (Libro Mayor / Auxiliar)',
        title: `${acc.code} — ${acc.name}`,
        subtitle: `SAT: ${acc.satGroupCode || 'S/A'} • Naturaleza: ${acc.nature}`,
        meta: formatCurrency(acc.finalBalance),
        badge: acc.nature === 'DEUDORA' ? 'Deudora [D]' : 'Acreedora [A]',
        badgeClass:
          acc.nature === 'DEUDORA'
            ? 'bg-blue-50 text-blue-700 border-blue-200'
            : 'bg-purple-50 text-purple-700 border-purple-200',
        icon: BookOpen,
        action: () => onSelectAccount(acc.id)
      }));
  }, [accounts, query, onSelectAccount, activeCompany, isReadOnlyClient, isOwner, isWorkspaceEmpty]);
  return {filteredPeriods, filteredPolizas, filteredAccounts};
}
