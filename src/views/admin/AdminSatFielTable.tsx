import { Check, Copy, FileKey2 } from 'lucide-react';
import { Button, EmptyState, IconButton, LoadingState, SectionCard, StatusBadge, TableShell, type BadgeTone } from '../../components/ui';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import type { AdminSatHealthResponse } from '../../shared/admin-types';
import { formatAdminDateTime } from './adminFormatters';

interface SatCompanyRfcCellProps {
  companyName: string;
  companyRfc?: string | null;
  onInspectCompanyRfc?: (rfc: string) => void;
}

export function SatCompanyRfcCell({ companyName, companyRfc, onInspectCompanyRfc }: SatCompanyRfcCellProps) {
  return (
    <th scope="row" className="py-2.5 px-3.5 text-left font-normal border-b border-slate-200">
      <p className="font-bold text-slate-900">{companyName}</p>
      <div className="flex flex-wrap items-center gap-2 mt-0.5">
        <span className="font-mono text-[11px] text-slate-600">{companyRfc}</span>
        {onInspectCompanyRfc && companyRfc && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onInspectCompanyRfc(companyRfc)}
            aria-label={`Ver empresa ${companyRfc} en directorio`}
            className="px-1.5 py-0.5 text-[11px] text-blue-700 hover:text-blue-900 hover:underline"
          >
            Ver empresa
          </Button>
        )}
      </div>
    </th>
  );
}

function getFielExpiryBadge(daysRemaining: number): { label: string; tone: BadgeTone } {
  if (daysRemaining < 0) return { label: `Vencida (${Math.abs(daysRemaining)}d)`, tone: 'red' };
  if (daysRemaining === 0) return { label: 'Vence hoy', tone: 'red' };
  if (daysRemaining <= 15) return { label: `Crítico: ${daysRemaining}d`, tone: 'red' };
  if (daysRemaining <= 30) return { label: `Por vencer: ${daysRemaining}d`, tone: 'amber' };
  return { label: `${daysRemaining}d restantes`, tone: 'emerald' };
}

interface AdminSatFielTableProps {
  expiringFiels?: AdminSatHealthResponse['expiringFiels'];
  isLoading?: boolean;
  isError?: boolean;
  onInspectCompanyRfc?: (rfc: string) => void;
}

export function AdminSatFielTable({ expiringFiels, isLoading = false, isError = false, onInspectCompanyRfc }: AdminSatFielTableProps) {
  const { copiedKey: copiedSerie, copy: copySerie } = useCopyToClipboard<string>(1800);
  const showLoading = isLoading && !expiringFiels;
  const showError = isError && !expiringFiels;

  return (
    <SectionCard
      as="div"
      title="Certificados e.firma (FIEL) Próximos a Vencer o Vencidos"
      subtitle="Empresas que requieren renovación ante el SAT para no interrumpir descargas XML"
      icon={<FileKey2 className="w-4 h-4" aria-hidden="true" />}
      bodyClassName="mt-3 space-y-3"
    >
      {showLoading ? (
        <LoadingState title="Consultando certificados e.firma próximos a vencer..." />
      ) : showError ? (
        <EmptyState
          variant="dashed"
          tone="slate"
          icon={<FileKey2 className="w-5 h-5" aria-hidden="true" />}
          title="No se pudo consultar la vigencia de certificados"
          description="Reintenta consultar la Salud SAT para verificar certificados e.firma."
        />
      ) : (
      <TableShell
        caption="Certificados e.firma próximos a vencer o vencidos por empresa"
        stickyHeader
        maxHeightClassName="max-h-[45vh]"
        isEmpty={!expiringFiels || expiringFiels.length === 0}
        emptyState={
          <EmptyState
            variant="dashed"
            tone="emerald"
            icon={<FileKey2 className="w-5 h-5" aria-hidden="true" />}
            title="Sin certificados e.firma por vencer"
            description="No hay certificados e.firma vencidos o próximos a vencer registrados."
          />
        }
        className="border border-slate-200 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        tableClassName="text-xs border-separate border-spacing-0"
      >
        <thead className="sticky top-0 z-10 bg-slate-50 text-slate-700 font-semibold uppercase tracking-wider text-[11px]">
          <tr>
            <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Empresa / RFC</th>
            <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">RFC Titular</th>
            <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">No. Serie</th>
            <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50">Vence</th>
            <th scope="col" className="py-2.5 px-3.5 border-b border-slate-200 bg-slate-50 text-right">Vigencia</th>
          </tr>
        </thead>
        <tbody className="text-slate-800">
          {(expiringFiels ?? []).map((fiel) => {
            const badge = getFielExpiryBadge(fiel.daysRemaining);
            const copyKey = `${fiel.companyId}-${fiel.numeroSerie}`;
            const isCopied = copiedSerie === copyKey;
            return (
              <tr key={copyKey} className="erp-virtual-row hover:bg-slate-50/80">
                <SatCompanyRfcCell companyName={fiel.companyName} companyRfc={fiel.companyRfc} onInspectCompanyRfc={onInspectCompanyRfc} />
                <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-700 border-b border-slate-200">{fiel.rfcTitular}</td>
                <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-700 border-b border-slate-200">
                  <div className="inline-flex items-center gap-1.5">
                    <span>{fiel.numeroSerie}</span>
                    {fiel.numeroSerie && (
                      <IconButton
                        size="sm"
                        variant="ghost"
                        onClick={() => void copySerie(fiel.numeroSerie, copyKey)}
                        ariaLabel={`Copiar número de serie ${fiel.numeroSerie}`}
                        title={isCopied ? 'Copiado' : 'Copiar número de serie'}
                        icon={isCopied ? <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                      />
                    )}
                  </div>
                </td>
                <td className="py-2.5 px-3.5 text-slate-700 border-b border-slate-200 whitespace-nowrap">{formatAdminDateTime(fiel.validTo)}</td>
                <td className="py-2.5 px-3.5 text-right border-b border-slate-200">
                  <StatusBadge tone={badge.tone} className="font-mono tabular-nums">{badge.label}</StatusBadge>
                </td>
              </tr>
            );
          })}
        </tbody>
      </TableShell>
      )}
      <span className="visually-hidden" aria-live="polite">
        {copiedSerie ? 'Número de serie copiado al portapapeles' : ''}
      </span>
    </SectionCard>
  );
}
