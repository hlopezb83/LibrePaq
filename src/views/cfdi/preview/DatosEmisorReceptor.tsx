import { AlertCircle, Calendar, CheckCircle2, ShieldCheck } from 'lucide-react';
import { EstadoFiscalLocal } from './EstadoFiscalLocal';
import { StatusBadge } from '../../../components/ui';
import { CopyableChip } from '../../../components/ui/CopyableChip';
import { formatShortDate } from '../../../lib/formatters';
import type { RfcModulo11Result } from '../../../shared/accounting-engine';
import type { useDatosComprobante } from './CfdiFacturaTab';
import { c1, c245, c51, c93 } from '../../../components/ui/cls';

function RfcCheckBadge({ rfcCheck }: { rfcCheck: RfcModulo11Result | null }) {
  const valid = Boolean(rfcCheck?.isValidCheckDigit);
  return (
    <span title="Dígito verificador SAT (Módulo 11)">
      <StatusBadge
        tone={valid ? 'emerald' : 'amber'}
        icon={valid ? <CheckCircle2 className="w-2.5 h-2.5" aria-hidden="true" /> : <AlertCircle className="w-2.5 h-2.5" aria-hidden="true" />}
      >
        {valid ? 'RFC Válido' : 'RFC Revisar'}
      </StatusBadge>
    </span>
  );
}

type Estado = ReturnType<typeof useDatosComprobante>;

type Props = {
  estado: Estado;
};

export function DatosEmisorReceptor({
  estado
}: Props) {
  const {
    cfdi, tipoLabel, emisorRfcCheck, receptorRfcCheck, preview, folioDisplay
  } = estado;
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pb-6 border-b border-slate-200">
        <div className="space-y-1.5 min-w-0">
          <div className={c51}>
            <StatusBadge tone="blue">CFDI Versión {preview.comprobante.version}</StatusBadge>
            <span className="text-xs font-mono font-bold text-slate-700">
              {cfdi.direction === 'EMITIDO' ? 'FACTURA EMITIDA' : 'FACTURA RECIBIDA'}
            </span>
            {cfdi.polizaId ? (
              <StatusBadge
                tone="emerald"
                icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
              >
                Póliza vinculada
              </StatusBadge>
            ) : (
              <StatusBadge tone="amber">Pendiente en Bóveda</StatusBadge>
            )}
          </div>
          <h3 className="text-lg font-bold text-slate-900 leading-tight pt-1 break-words">
            {cfdi.emisorNombre}
          </h3>
          <div className="flex items-center gap-2 text-xs font-mono text-slate-600 flex-wrap">
            <span className={c93}>
              <span>RFC:</span>
              <CopyableChip
                value={cfdi.emisorRfc}
                copyKey="emisor-rfc"
                ariaLabel={`Copiar RFC del emisor ${cfdi.emisorRfc}`}
              />
            </span>
            <RfcCheckBadge rfcCheck={emisorRfcCheck} />
          </div>
          <p className={c1}>
            Tipo de Comprobante: <strong className="text-slate-800">{tipoLabel}</strong>
          </p>
        </div>

        <div className="sm:text-right space-y-1.5 bg-slate-50 p-4 rounded-xl border border-slate-200 min-w-0">
          <div className="text-xs font-bold text-slate-600 uppercase tracking-wider">
            Folio Fiscal / Serie
          </div>
          <div className="text-base font-bold font-mono text-blue-900 break-words">
            {folioDisplay}
          </div>
          <div className="flex sm:justify-end items-center gap-1.5 text-[11px] font-mono text-slate-600 flex-wrap">
            <span>UUID:</span>
            <CopyableChip
              value={cfdi.uuid}
              copyKey="factura-uuid"
              ariaLabel={`Copiar UUID ${cfdi.uuid}`}
              className="max-w-full"
            />
          </div>
          <div className="flex sm:justify-end items-center gap-2 text-xs text-slate-600 pt-1">
            <Calendar className={c245} aria-hidden="true" />
            <span>
              Fecha: <strong className="font-mono">{formatShortDate(cfdi.fecha)}</strong>
            </span>
          </div>
          <div className="flex sm:justify-end items-center gap-1.5 text-xs flex-wrap">
            {cfdi.statusSat !== 'CANCELADO' && /^en proceso$/i.test(cfdi.estatusCancelacion ?? '') && (
              <StatusBadge tone="amber">Cancelación en proceso</StatusBadge>
            )}
            {cfdi.statusSat !== 'CANCELADO' && cfdi.esCancelable && (() => {
              const isNoCancelable = /no\s*cancelable/i.test(cfdi.esCancelable);
              return (
                <span
                  title={
                    isNoCancelable
                      ? 'El SAT indica que este comprobante no es cancelable directamente (p. ej. tiene documentos relacionados vigentes).'
                      : `Estatus de cancelabilidad SAT: ${cfdi.esCancelable}`
                  }
                >
                  <StatusBadge tone={isNoCancelable ? 'amber' : 'blue'}>
                    {cfdi.esCancelable}
                  </StatusBadge>
                </span>
              );
            })()}
            <StatusBadge
              tone={cfdi.sinEstadoSat ? 'amber' : cfdi.statusSat === 'VIGENTE' ? 'emerald' : 'red'}
              icon={<ShieldCheck className="w-3 h-3" aria-hidden="true" />}
            >
              Estatus SAT: {cfdi.sinEstadoSat ? 'Sin confirmar' : cfdi.statusSat}
            </StatusBadge>
          </div>
          {!cfdi.isForeignNoCfdi && <EstadoFiscalLocal cfdi={cfdi} />}
        </div>
      </div>

      {/* Datos del Receptor / Cliente */}
      <div className="bg-slate-50/70 p-4 rounded-xl border border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        <div className="min-w-0">
          <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block mb-0.5">
            Datos del Receptor
          </span>
          <div className="font-bold text-slate-900 text-sm break-words">{cfdi.receptorNombre}</div>
          <div className="flex items-center gap-2 font-mono text-slate-700 mt-0.5 flex-wrap">
            <span className={c93}>
              <span>RFC:</span>
              <CopyableChip
                value={cfdi.receptorRfc}
                copyKey="receptor-rfc"
                ariaLabel={`Copiar RFC del receptor ${cfdi.receptorRfc}`}
              />
            </span>
            <RfcCheckBadge rfcCheck={receptorRfcCheck} />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono text-slate-600 mt-1">
            <span>CP Receptor: <strong className="text-slate-800">{preview.receptor.domicilioFiscalReceptor || 'N/D'}</strong></span>
            <span>Régimen Receptor: <strong className="text-slate-800">{preview.receptor.regimenFiscalReceptor || 'N/D'}</strong></span>
          </div>
        </div>
        <div className="sm:text-right space-y-0.5 min-w-0">
          <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block mb-0.5">
            Uso del CFDI y Método de Pago
          </span>
          <div className="font-mono text-slate-800">
            Uso CFDI: <strong>{cfdi.usoCfdi}</strong> • Exportación: <strong>{preview.comprobante.exportacion || '01'}</strong>
          </div>
          {cfdi.tipoComprobante !== 'T' &&
            (cfdi.tipoComprobante !== 'P' || Boolean(cfdi.formaPago)) &&
            (cfdi.metodoPago || cfdi.formaPago) && (
              <div className="font-mono text-slate-800">
                {cfdi.tipoComprobante === 'P' ? (
                  <>
                    Forma de Pago (REP): <strong>{cfdi.formaPago}</strong>
                  </>
                ) : (
                  <>
                    Método de Pago: <strong>{cfdi.metodoPago || 'N/A'}</strong>
                    {cfdi.formaPago ? ` (Forma ${cfdi.formaPago})` : ''}
                  </>
                )}
              </div>
            )}
          <div className="font-mono text-slate-800 flex sm:justify-end items-center gap-1.5 flex-wrap">
            <span>
              Moneda: <strong>{cfdi.moneda}</strong>
            </span>
            {cfdi.tipoCambioInvalido === true ? (
              <StatusBadge tone="red">
                {(cfdi.moneda || 'MXN').toUpperCase()} · TC inválido
              </StatusBadge>
            ) : (
              <span>
                (TC: <span className="tabular-nums">{cfdi.tipoCambio}</span>)
              </span>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
