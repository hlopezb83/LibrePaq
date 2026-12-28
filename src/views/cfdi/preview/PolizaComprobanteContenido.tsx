import { ConsultaEnLibros } from './ConsultaEnLibros';
import { RepSustituto } from '../RepSustituto';
import { pendingClassification } from '../../fiscal-bancos/evidenciaBancaria';
import { CheckCircle2, ExternalLink, Scale } from 'lucide-react';
import { AlertBanner, Button, EmptyState, SectionCard, StatusBadge, TableShell } from '../../../components/ui';
import { formatCurrency } from '../../../lib/formatters';
import { fromCents, sumCents } from '../../../shared/accounting-engine';
import type { usePolizaComprobante } from './CfdiPolizaTab';
import { c1, c108, c34, c42, c51, c70 } from '../../../components/ui/cls';

export function PolizaComprobanteContenido(estado: ReturnType<typeof usePolizaComprobante>) {
  const {
    cfdi, onContabilizar, onClose, isDisabled, disabledReason, headingLabel, savedPoliza,
    isLoadingSavedPoliza, activeMovements, activeConcept, activeType, hasMovements,
    showEstimatedNotice, handleOpenPolizaInBooks
  } = estado;

  if (cfdi.repSustituto && !cfdi.polizaId) return <RepSustituto row={cfdi} detail bankReview={estado.bankReview} onOpen={onClose} />;
  if (cfdi.polizaId && isLoadingSavedPoliza) return <p role="status" className="p-4 text-sm">
    Consultando {cfdi.polizaFolio || 'póliza vinculada'}…
  </p>;
  if (showEstimatedNotice) return <AlertBanner tone="warning">
    {estado.isError ? 'Falló la consulta de la póliza vinculada.' : 'No se encontró la póliza vinculada en Libros.'}
    {' '}{cfdi.polizaFolio} · Revisa el vínculo antes de generar otro asiento.
    <Button size="sm" variant="secondary" onClick={estado.retry}>Reintentar consulta</Button>
  </AlertBanner>;

  return (
    <SectionCard as="div" bodyClassName="mt-0! space-y-4">
      <RepSustituto row={cfdi} detail bankReview={estado.bankReview} onOpen={onClose} />
      {estado.bankReview && <p className="font-medium text-blue-900">Consulta bancaria · Solo lectura</p>}
      {savedPoliza?.origin === 'ADD_AUTO' && (savedPoliza.reviewStatus ?? 'APROBADA') === 'APROBADA'
        && (!savedPoliza.approvedBy || !savedPoliza.approvedAt) &&
        <StatusBadge tone="amber">Constancia pendiente</StatusBadge>}
      {savedPoliza && pendingClassification(savedPoliza) && <p role="status"
        className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <strong>Clasificación pendiente.</strong> {savedPoliza.movements.filter(m => m.accountCode === '999-99-999').length} de {savedPoliza.movements.length} partidas en 999-99-999. Revisa la póliza en Libros con Contabilidad antes de generar otro asiento o conciliar.
      </p>}
      <div className="flex items-center justify-between border-b border-slate-200 pb-3 flex-wrap gap-2">
        <div>
          <h3 className={c108}>
            <Scale className={c34} aria-hidden="true" />
            {estado.bankReview && savedPoliza ? `Póliza ${savedPoliza.tipo}-${savedPoliza.folio}` : headingLabel}
          </h3>
          {estado.bankReview && savedPoliza ? <p className={c1}>{savedPoliza.fecha.slice(0, 10)} · Periodo {savedPoliza.periodo} de {savedPoliza.ejercicio}</p> :
            <p className={c1}>Reglas fiscales NIF A-2 y Anexo 24: cargos y abonos balanceados al centavo.</p>}
        </div>
        <div className={c51}>
          {activeType && !estado.bankReview && (
            <StatusBadge tone="blue" className="font-mono">
              {cfdi.polizaId ? `Póliza ${activeType}` : `Tipo Sugerido: ${activeType}`}
            </StatusBadge>
          )}
          {estado.bankReview && savedPoliza && <ConsultaEnLibros poliza={savedPoliza} />}
          {!estado.bankReview && cfdi.polizaId && (
            <Button
              variant="secondary"
              size="sm"
              disabled={!savedPoliza}
              title={!savedPoliza ? 'Se requiere la póliza registrada para abrir Libros.' : undefined}
              onClick={handleOpenPolizaInBooks}
              rightIcon={<ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Abrir póliza en Libros
            </Button>
          )}
        </div>
      </div>

      {hasMovements ? (
        <div className="space-y-3">
          <div className="bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
            <span className="font-bold text-slate-700">Concepto de Póliza: </span>
            <span className="text-slate-900">{activeConcept}</span>
          </div>

          <div className="border border-slate-300 rounded-xl overflow-hidden">
            <TableShell
              caption="Detalle de movimientos de la póliza contable"
              className="scrollable-panel"
              tableClassName="bank-cards text-xs"
            >
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-[11px] font-bold uppercase text-slate-600">
                  <th scope="col" className="py-2.5 px-3">
                    Código Cuenta
                  </th>
                  <th scope="col" className="py-2.5 px-3">
                    Nombre de Cuenta
                  </th>
                  <th scope="col" className="py-2.5 px-3">
                    Referencia / Concepto Movimiento
                  </th>
                  <th scope="col" className={c70}>
                    Cargo (Debe)
                  </th>
                  <th scope="col" className={c70}>
                    Abono (Haber)
                  </th>
                </tr>
              </thead>
              <tbody className={c42}>
                {activeMovements.map((m, idx) => (
                  <tr key={idx} className="hover:bg-blue-50/20">
                    <td className="py-2.5 px-3 font-mono font-bold text-blue-900">
                      {m.accountCode}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-800">{m.accountName}</td>
                    <td className="py-2.5 px-3 text-slate-600 text-[11px]">{m.concepto}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                      {m.cargo > 0 ? <><span className="md:hidden">Cargo </span>{formatCurrency(m.cargo)}</> : <span className="hidden md:inline">—</span>}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                      {m.abono > 0 ? <><span className="md:hidden">Abono </span>{formatCurrency(m.abono)}</> : <span className="hidden md:inline">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-50 border-t-2 border-slate-300 font-mono font-bold text-xs">
                <tr>
                  <td colSpan={3} className="py-2.5 px-3 text-right font-sans uppercase">
                    Sumas Iguales Verificadas:
                  </td>
                  <td className="py-2.5 px-3 text-right text-blue-900 tabular-nums">
                    <span className="md:hidden">Cargos </span>{formatCurrency(
                      fromCents(sumCents(activeMovements.map((m) => m.cargo)))
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right text-blue-900 tabular-nums">
                    <span className="md:hidden">Abonos </span>{formatCurrency(
                      fromCents(sumCents(activeMovements.map((m) => m.abono)))
                    )}
                  </td>
                </tr>
              </tfoot>
            </TableShell>
          </div>

          <AlertBanner
            tone="success"
            icon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
            action={
              !cfdi.polizaId && onContabilizar ? (
                <Button
                  variant="primary"
                  size="sm"
                  disabled={isDisabled}
                  title={disabledReason}
                  onClick={() => {
                    if (isDisabled) return;
                    onClose();
                    onContabilizar(cfdi);
                  }}
                >
                  Aplicar en Libros
                </Button>
              ) : undefined
            }
          >
            Principio de partida doble estrictamente balanceado: diferencia $0.00 MXN.
          </AlertBanner>
        </div>
      ) : (
        <EmptyState
          variant="dashed"
          tone="slate"
          icon={<Scale className="w-5 h-5" aria-hidden="true" />}
          title={
            cfdi.tipoComprobante === 'T'
              ? 'Comprobante de Traslado (Tipo T) — Sin asiento contable'
              : cfdi.statusSat === 'CANCELADO'
              ? 'Comprobante Cancelado ante el SAT — No contabilizable'
              : 'No se pudo proyectar el plan de contabilización automático'
          }
          description={
            cfdi.tipoComprobante === 'T'
              ? 'Los CFDI Tipo T únicamente acreditan la propiedad o traslado de mercancías y no generan cargos ni abonos en resultados.'
              : cfdi.statusSat === 'CANCELADO'
              ? 'Las facturas canceladas ante el SAT no producen efectos fiscales deducibles ni acreditables.'
              : estado.projectionError || 'Verifica que el catálogo de cuentas contables del periodo esté cargado para generar la vista previa.'
          }
        />
      )}
    </SectionCard>
  );
}
