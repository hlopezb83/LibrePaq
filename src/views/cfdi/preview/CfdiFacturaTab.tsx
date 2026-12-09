import { useMemo } from 'react';
import { AlertCircle, Calendar, CheckCircle2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { AlertBanner, StatusBadge, TableShell } from '../../../components/ui';
import { CopyableChip } from '../../../components/ui/CopyableChip';
import { formatCurrency, formatShortDate } from '../../../lib/formatters';
import type { RfcModulo11Result } from '../../../shared/accounting-engine';
import { validateCfdi40CrossChecks } from '../../../shared/catalogs/sat-cfdi40-validation';
import { parseCfdiPreview } from '../../../shared/cfdi-preview-parser';
import { checkRfc69BStatus } from '../../../shared/sat-69b';
import type { CfdiDocument } from '../../../shared/types';
import { formatSerieFolio } from '../../../lib/services/cfdi-display.helpers';
import {
  CfdiComplementoCartaPortePanel,
  CfdiComplementoNominaPanel,
  CfdiComplementoPagosPanel
} from './CfdiComplementoPanels';
import { CfdiFacturaStampFooter } from './CfdiFacturaStampFooter';

function formatObjetoImpLabel(objetoImp: string): string {
  if (objetoImp === '01') return '01 (No objeto)';
  if (objetoImp === '02') return '02 (Sí objeto de impuesto)';
  if (objetoImp === '03') return '03 (Sí objeto y no obligado)';
  if (objetoImp === '04') return '04 (Sí objeto y no causa)';
  return objetoImp;
}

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

interface CfdiFacturaTabProps {
  cfdi: CfdiDocument;
  tipoLabel: string;
  emisorRfcCheck: RfcModulo11Result | null;
  receptorRfcCheck: RfcModulo11Result | null;
  isLoadingXml?: boolean;
}

export function CfdiFacturaTab({
  cfdi,
  tipoLabel,
  emisorRfcCheck,
  receptorRfcCheck,
  isLoadingXml = false
}: CfdiFacturaTabProps) {
  const counterpartyRfc = cfdi.direction === 'EMITIDO' ? cfdi.receptorRfc : cfdi.emisorRfc;
  const efosCheck = checkRfc69BStatus(counterpartyRfc);
  const preview = useMemo(() => parseCfdiPreview(cfdi), [cfdi]);
  const folioDisplay = formatSerieFolio(cfdi.serie, cfdi.folio);
  const cfdi40Warnings = useMemo(
    () =>
      preview.comprobante.version === '4.0'
        ? validateCfdi40CrossChecks({
            tipoComprobante: preview.comprobante.tipoDeComprobante || cfdi.tipoComprobante,
            metodoPago: preview.comprobante.metodoPago || cfdi.metodoPago,
            formaPago: preview.comprobante.formaPago || cfdi.formaPago,
            usoCfdi: preview.receptor.usoCfdi || cfdi.usoCfdi,
            receptorRfc: preview.receptor.rfc || cfdi.receptorRfc,
            regimenFiscalReceptor: preview.receptor.regimenFiscalReceptor,
            domicilioFiscalReceptor: preview.receptor.domicilioFiscalReceptor,
            exportacion: preview.comprobante.exportacion || cfdi.exportacion,
            hasInformacionGlobal: Boolean(preview.informacionGlobal ?? cfdi.informacionGlobal)
          })
        : [],
    [cfdi, preview]
  );

  return (
    <div className="border border-slate-300 rounded-2xl p-3.5 sm:p-6 lg:p-8 bg-white shadow-2xs space-y-6 text-slate-900 print:border-none print:p-0">
      {!preview.hasXmlRaw && !isLoadingXml && (
        <AlertBanner tone="warning" icon={<AlertCircle className="w-4 h-4" aria-hidden="true" />}>
          Vista reconstruida con metadatos de bóveda (No disponible sin XML original para campos exclusivos del timbre o domicilio).
        </AlertBanner>
      )}

      {cfdi40Warnings.length > 0 && (
        <AlertBanner tone="warning" icon={<AlertCircle className="w-4 h-4" aria-hidden="true" />} title="Advertencias CFDI 4.0 (Anexo 20 SAT)">
          <ul className="list-disc pl-4 space-y-0.5 text-xs">
            {cfdi40Warnings.map((w) => <li key={w.code}>{w.message}</li>)}
          </ul>
        </AlertBanner>
      )}

      {(cfdi.statusSat === 'CANCELADO' || efosCheck.isEfos) && (
        <AlertBanner tone="danger" icon={<ShieldAlert className="w-4 h-4" aria-hidden="true" />}>
          <div className="space-y-0.5">
            {cfdi.statusSat === 'CANCELADO' && (
              <p className="font-bold">Comprobante con estatus CANCELADO en el SAT (no deducible).</p>
            )}
            {efosCheck.isEfos && (
              <p className="font-semibold">
                Alerta Art. 69-B CFF: El RFC {counterpartyRfc} ({cfdi.direction === 'EMITIDO' ? 'Receptor' : 'Emisor'}) figura en Lista 69-B SAT ({efosCheck.record?.situacion || 'EFOS'}).
              </p>
            )}
          </div>
        </AlertBanner>
      )}

      {/* Encabezado del Comprobante Fiscal */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pb-6 border-b border-slate-200">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <StatusBadge tone="blue">CFDI Versión {preview.comprobante.version}</StatusBadge>
            <span className="text-xs font-mono font-bold text-slate-700">
              {cfdi.direction === 'EMITIDO' ? 'FACTURA EMITIDA' : 'FACTURA RECIBIDA'}
            </span>
            {cfdi.polizaId ? (
              <StatusBadge
                tone="emerald"
                icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}
              >
                Contabilizado
              </StatusBadge>
            ) : (
              <StatusBadge tone="amber">Pendiente en Bóveda</StatusBadge>
            )}
          </div>
          <h3 className="text-lg font-bold text-slate-900 leading-tight pt-1 break-words">
            {cfdi.emisorNombre}
          </h3>
          <div className="flex items-center gap-2 text-xs font-mono text-slate-600 flex-wrap">
            <span className="inline-flex items-center gap-1.5">
              <span>RFC:</span>
              <CopyableChip
                value={cfdi.emisorRfc}
                copyKey="emisor-rfc"
                ariaLabel={`Copiar RFC del emisor ${cfdi.emisorRfc}`}
              />
            </span>
            <RfcCheckBadge rfcCheck={emisorRfcCheck} />
          </div>
          <p className="text-xs text-slate-600">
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
            <Calendar className="w-3.5 h-3.5 text-blue-700 shrink-0" aria-hidden="true" />
            <span>
              Fecha: <strong className="font-mono">{formatShortDate(cfdi.fecha)}</strong>
            </span>
          </div>
          <div className="flex sm:justify-end items-center gap-1.5 text-xs flex-wrap">
            {cfdi.statusSat !== 'CANCELADO' && /en proceso/i.test(cfdi.estatusCancelacion ?? '') && (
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
              tone={cfdi.statusSat === 'VIGENTE' ? 'emerald' : 'red'}
              icon={<ShieldCheck className="w-3 h-3" aria-hidden="true" />}
            >
              Estatus SAT: {cfdi.statusSat}
            </StatusBadge>
          </div>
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
            <span className="inline-flex items-center gap-1.5">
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

      {/* Tabla de Conceptos Facturados */}
      <div className="border border-slate-300 rounded-xl overflow-hidden print:overflow-visible">
        <TableShell
          caption="Conceptos facturados del CFDI"
          className="print:overflow-visible scrollable-panel"
          tableClassName="text-xs"
        >
          <thead>
            <tr className="bg-slate-100 border-b border-slate-300 text-[11px] font-bold uppercase tracking-wider text-slate-600">
              <th scope="col" className="py-2.5 px-3">Clave ProdServ</th>
              <th scope="col" className="py-2.5 px-3">Descripción del Concepto</th>
              <th scope="col" className="py-2.5 px-3 text-right">Cantidad</th>
              <th scope="col" className="py-2.5 px-3 text-right">Valor Unitario</th>
              <th scope="col" className="py-2.5 px-3 text-right">Importe Subtotal</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {preview.conceptos.map((concepto, idx) => (
              <tr key={`${concepto.claveProdServ}-${concepto.noIdentificacion || idx}`}>
                <td className="py-3 px-3 font-mono text-blue-800 font-semibold align-top">
                  <div>{concepto.claveProdServ}</div>
                  {concepto.noIdentificacion && (
                    <div className="text-[11px] text-slate-600 font-normal">
                      No. ID: {concepto.noIdentificacion}
                    </div>
                  )}
                </td>
                <td className="py-3 px-3 align-top">
                  <div className="font-medium text-slate-900">{concepto.descripcion}</div>
                  <div className="text-[11px] text-slate-600">
                    {concepto.unidad || 'Unidad'} ({concepto.claveUnidad}){' '}
                    <span aria-hidden="true">•</span> Objeto de impuesto:{' '}
                    {formatObjetoImpLabel(concepto.objetoImp)}
                    {concepto.descuento > 0 && (
                      <>
                        {' '}
                        <span aria-hidden="true">•</span> Desc:{' '}
                        <span className="tabular-nums">{formatCurrency(concepto.descuento)}</span>
                      </>
                    )}
                  </div>
                </td>
                <td className="py-3 px-3 text-right font-mono text-slate-800 align-top tabular-nums">
                  {Number.isInteger(concepto.cantidad)
                    ? concepto.cantidad.toFixed(2)
                    : String(concepto.cantidad)}
                </td>
                <td className="py-3 px-3 text-right font-mono text-slate-800 align-top tabular-nums">
                  {formatCurrency(concepto.valorUnitario)}
                </td>
                <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 align-top tabular-nums">
                  {formatCurrency(concepto.importe)}
                </td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      </div>

      {preview.informacionGlobal && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-xs font-mono text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
          <span className="font-sans font-bold text-slate-800">Información Global (Público en General):</span>
          <span>Periodicidad: <strong>{preview.informacionGlobal.periodicidad || 'N/D'}</strong></span>
          <span>Meses: <strong>{preview.informacionGlobal.meses || 'N/D'}</strong></span>
          <span>Año: <strong>{preview.informacionGlobal.anio || 'N/D'}</strong></span>
        </div>
      )}

      {preview.pagos && preview.pagos.length > 0 && (
        <CfdiComplementoPagosPanel pagos={preview.pagos} relatedDocs={cfdi.relatedDocs} />
      )}

      {preview.nomina && <CfdiComplementoNominaPanel nomina={preview.nomina} />}

      {preview.cartaPorte && <CfdiComplementoCartaPortePanel cartaPorte={preview.cartaPorte} />}

      <CfdiFacturaStampFooter cfdi={cfdi} preview={preview} />
    </div>
  );
}
