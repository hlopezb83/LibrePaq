import { AlertCircle, ShieldAlert } from 'lucide-react';
import { AlertBanner, TableShell } from '../../../components/ui';
import { formatCurrency } from '../../../lib/formatters';
import { CfdiComplementoCartaPortePanel, CfdiComplementoNominaPanel, CfdiComplementoPagosPanel } from './CfdiComplementoPanels';
import { CfdiFacturaStampFooter } from './CfdiFacturaStampFooter';
import type { useDatosComprobante } from './CfdiFacturaTab';
import { DatosEmisorReceptor } from './DatosEmisorReceptor';

function formatObjetoImpLabel(objetoImp: string): string {
  if (objetoImp === '01') return '01 (No objeto)';
  if (objetoImp === '02') return '02 (Sí objeto de impuesto)';
  if (objetoImp === '03') return '03 (Sí objeto y no obligado)';
  if (objetoImp === '04') return '04 (Sí objeto y no causa)';
  return objetoImp;
}

export function DatosComprobanteContenido(estado: ReturnType<typeof useDatosComprobante>) {
  const {
    cfdi, isLoadingXml, counterpartyRfc, efosCheck, preview, cfdi40Warnings
  } = estado;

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
      <DatosEmisorReceptor estado={estado} />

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
