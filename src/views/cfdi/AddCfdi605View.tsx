import { useMemo, useState } from 'react';
import { CheckCircle2, CloudDownload, FileCode2, ShieldAlert } from 'lucide-react';
import {
  EmptyState,
  LoadingState,
  PageHeader,
  SectionCard,
  SegmentedControl,
  StatusBadge,
  TableShell
} from '../../components/ui';
import { formatCurrency, formatShortDate } from '../../lib/formatters';
import { SatSoapFielPanel } from './sat-soap/SatSoapFielPanel';
import { useAddCfdiManager } from './useAddCfdiManager';

type Tab605 = 'NOMINA' | 'DEDUCCIONES' | 'OTROS' | 'ALL';

export function AddCfdi605View() {
  const manager = useAddCfdiManager();
  const { activeCompanyId, activeCompany, cfdis, isLoading } = manager;
  const ejercicio = activeCompany?.currentYear ?? new Date().getFullYear();
  const [tab, setTab] = useState<Tab605>('NOMINA');

  const yearCfdis = useMemo(
    () => cfdis.filter((c) => (c.fechaPago || c.fecha || '').startsWith(String(ejercicio))),
    [cfdis, ejercicio]
  );

  const nominaCount = useMemo(() => yearCfdis.filter((c) => c.tipoComprobante === 'N').length, [yearCfdis]);
  const dedCount = useMemo(
    () => yearCfdis.filter((c) => /^D(0[1-9]|10)$/i.test((c.usoCfdi || '').trim())).length,
    [yearCfdis]
  );
  const otrosCount = yearCfdis.length - nominaCount - dedCount;

  const visibleCfdis = useMemo(() => {
    if (tab === 'NOMINA') return yearCfdis.filter((c) => c.tipoComprobante === 'N');
    if (tab === 'DEDUCCIONES') return yearCfdis.filter((c) => /^D(0[1-9]|10)$/i.test((c.usoCfdi || '').trim()));
    if (tab === 'OTROS') {
      return yearCfdis.filter(
        (c) => c.tipoComprobante !== 'N' && !/^D(0[1-9]|10)$/i.test((c.usoCfdi || '').trim())
      );
    }
    return yearCfdis;
  }, [yearCfdis, tab]);

  return (
    <div className="space-y-4">
      <PageHeader
        icon={<FileCode2 className="w-5 h-5" aria-hidden="true" />}
        title={`Mis Comprobantes SAT ${ejercicio}`}
        subtitle="Descarga tus recibos de nómina y deducciones personales directamente del SAT."
        titleBadge={<StatusBadge tone="emerald">Bóveda 605</StatusBadge>}
      />

      <SatSoapFielPanel
        companyId={activeCompanyId}
        companyRfc={activeCompany?.rfc || ''}
        defaultStartDate={`${ejercicio}-01-01`}
        defaultEndDate={`${ejercicio}-12-31`}
        isDemoCompany={activeCompanyId.startsWith('comp_demo')}
        isReadOnlyClient={manager.isReadOnlyClient}
      />

      <SectionCard
        title="Comprobantes en Bóveda"
        icon={<FileCode2 className="w-4 h-4" aria-hidden="true" />}
        actions={
          <SegmentedControl
            ariaLabel="Filtrar comprobantes 605"
            value={tab}
            onChange={setTab}
            options={[
              { id: 'NOMINA', label: `Nómina (${nominaCount})` },
              { id: 'DEDUCCIONES', label: `Deducciones D01–D10 (${dedCount})` },
              { id: 'OTROS', label: `Otros (${otrosCount})` },
              { id: 'ALL', label: `Todos (${yearCfdis.length})` }
            ]}
          />
        }
      >
        {isLoading ? (
          <LoadingState className="border-0! shadow-none!" title="Cargando comprobantes…" />
        ) : visibleCfdis.length === 0 ? (
          <EmptyState
            tone="blue"
            icon={<CloudDownload className="w-5 h-5" aria-hidden="true" />}
            title={`No hay comprobantes en esta categoría para ${ejercicio}`}
            description="Descarga tus recibos de nómina o facturas personales desde el panel SAT superior."
          />
        ) : (
          <TableShell caption="Comprobantes SAT Régimen 605" stickyHeader tableClassName="text-xs">
              <thead className="bg-slate-50 text-slate-700">
                <tr>
                  <th scope="col" className="text-left px-3 py-2">Fecha</th>
                  <th scope="col" className="text-left px-3 py-2">Emisor / Patrón</th>
                  <th scope="col" className="text-left px-3 py-2">Tipo · Uso</th>
                  <th scope="col" className="text-left px-3 py-2">Forma Pago</th>
                  <th scope="col" className="text-right px-3 py-2">Total</th>
                  <th scope="col" className="text-right px-3 py-2">ISR Ret.</th>
                  <th scope="col" className="text-left px-3 py-2">Estatus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleCfdis.map((c) => {
                  const isDed = /^D(0[1-9]|10)$/i.test((c.usoCfdi || '').trim());
                  const isCashDed = isDed && c.tipoComprobante === 'I' && (c.formaPago || '').trim() === '01';
                  return (
                    <tr key={c.id} className="erp-virtual-row hover:bg-slate-50/70">
                      <td className="px-3 py-2 font-mono whitespace-nowrap">{formatShortDate(c.fecha)}</td>
                      <td className="px-3 py-2">
                        <div className="font-medium text-slate-900 truncate max-w-xs">{c.emisorNombre}</div>
                        <div className="font-mono text-[11px] text-slate-600">{c.emisorRfc}</div>
                      </td>
                      <td className="px-3 py-2 font-mono">{c.tipoComprobante} · {c.usoCfdi || '—'}</td>
                      <td className="px-3 py-2 font-mono">
                        {isCashDed ? (
                          <StatusBadge tone="amber" icon={<ShieldAlert className="w-3 h-3" aria-hidden="true" />}>
                            01 Efectivo (No ded.)
                          </StatusBadge>
                        ) : (
                          c.formaPago || '—'
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                        {formatCurrency(c.total)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-blue-800">
                        {c.isrRetenido > 0 ? formatCurrency(c.isrRetenido) : '—'}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge
                          tone={c.statusSat === 'CANCELADO' ? 'amber' : 'emerald'}
                          icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
                        >
                          {c.statusSat}
                        </StatusBadge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
          </TableShell>
        )}
      </SectionCard>
    </div>
  );
}
