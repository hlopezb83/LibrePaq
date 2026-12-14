import { ClearFiltersButton } from '../../../components/ui';
import type { useVistaXml } from './CfdiXmlTab';

type Estado = ReturnType<typeof useVistaXml>;

type Props = {
  estado: Estado;
};

export function NodosComprobante({
  estado
}: Props) {
  const {
    xmlSearch, setXmlSearch, preview, totalRet, showComprobante, showEmisor, showReceptor,
    filteredConceptos, showImpuestos, showTimbre, hasAnyMatchingNode
  } = estado;
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label="Nodos XML del CFDI"
      className="space-y-2.5 overflow-x-auto text-[11px] leading-relaxed"
    >
      {!hasAnyMatchingNode && (
        <div className="p-4 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 text-center space-y-2 font-sans">
          <p>Sin nodos XML que coincidan con &ldquo;{xmlSearch.trim()}&rdquo;.</p>
          {xmlSearch.trim() && (
            <div className="flex justify-center">
              <ClearFiltersButton onClick={() => setXmlSearch('')} label="Limpiar búsqueda" />
            </div>
          )}
        </div>
      )}

      {showComprobante && (
      <div className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800/80">
        <span className="text-cyan-400 font-bold">&lt;cfdi:Comprobante</span>
        <div className="pl-4 space-y-0.5 text-slate-300">
          <div>
            Version=<span className="text-emerald-300">"{preview.comprobante.version}"</span> Serie=<span className="text-emerald-300">"{preview.comprobante.serie}"</span> Folio=<span className="text-emerald-300">"{preview.comprobante.folio}"</span> Fecha=<span className="text-emerald-300">"{preview.comprobante.fecha}"</span>
          </div>
          <div>
            FormaPago=<span className="text-emerald-300">"{preview.comprobante.formaPago}"</span> MetodoPago=<span className="text-emerald-300">"{preview.comprobante.metodoPago}"</span> Moneda=<span className="text-emerald-300">"{preview.comprobante.moneda}"</span> TipoCambio=<span className="text-emerald-300">"{preview.comprobante.tipoCambio}"</span>
          </div>
          <div>
            SubTotal=<span className="text-amber-300">"{preview.comprobante.subtotal}"</span>
            {preview.comprobante.descuento > 0 && (
              <> Descuento=<span className="text-amber-300">"{preview.comprobante.descuento}"</span></>
            )} Total=<span className="text-amber-300">"{preview.comprobante.total}"</span> TipoDeComprobante=<span className="text-emerald-300">"{preview.comprobante.tipoDeComprobante}"</span> Exportacion=<span className="text-emerald-300">"{preview.comprobante.exportacion}"</span> LugarExpedicion=<span className="text-emerald-300">"{preview.comprobante.lugarExpedicion}"</span>
            {preview.comprobante.noCertificado && (
              <> NoCertificado=<span className="text-emerald-300">"{preview.comprobante.noCertificado}"</span></>
            )}
          </div>
        </div>
        <span className="text-cyan-400 font-bold">&gt;</span>
      </div>
      )}

      {showEmisor && (
      <div className="pl-4 p-2.5 rounded-lg bg-slate-900/90 border border-slate-800/80">
        <span className="text-blue-400 font-bold">&lt;cfdi:Emisor</span>
        <span className="text-slate-300">
          {' '}Rfc=<span className="text-amber-300">"{preview.emisor.rfc}"</span> Nombre=<span className="text-emerald-300">"{preview.emisor.nombre}"</span> RegimenFiscal=<span className="text-emerald-300">"{preview.emisor.regimenFiscal}"</span>
        </span>
        <span className="text-blue-400 font-bold"> /&gt;</span>
      </div>
      )}

      {showReceptor && (
      <div className="pl-4 p-2.5 rounded-lg bg-slate-900/90 border border-slate-800/80">
        <span className="text-blue-400 font-bold">&lt;cfdi:Receptor</span>
        <span className="text-slate-300">
          {' '}Rfc=<span className="text-amber-300">"{preview.receptor.rfc}"</span> Nombre=<span className="text-emerald-300">"{preview.receptor.nombre}"</span> DomicilioFiscalReceptor=<span className="text-emerald-300">"{preview.receptor.domicilioFiscalReceptor}"</span> RegimenFiscalReceptor=<span className="text-emerald-300">"{preview.receptor.regimenFiscalReceptor}"</span> UsoCFDI=<span className="text-emerald-300">"{preview.receptor.usoCfdi}"</span>
        </span>
        <span className="text-blue-400 font-bold"> /&gt;</span>
      </div>
      )}

      {filteredConceptos.length > 0 && (
      <div className="pl-4 p-2.5 rounded-lg bg-slate-900/90 border border-slate-800/80">
        <span className="text-purple-400 font-bold">&lt;cfdi:Conceptos&gt;</span>
        <div className="pl-4 space-y-1 text-slate-300">
          {filteredConceptos.map((c, idx) => (
            <div key={`${c.claveProdServ}-${c.noIdentificacion || idx}`}>
              <span className="text-purple-400 font-bold">&lt;cfdi:Concepto</span> ClaveProdServ=<span className="text-emerald-300">"{c.claveProdServ}"</span>
              {c.noIdentificacion && (
                <> NoIdentificacion=<span className="text-emerald-300">"{c.noIdentificacion}"</span></>
              )} Cantidad=<span className="text-amber-300">"{c.cantidad}"</span> ClaveUnidad=<span className="text-emerald-300">"{c.claveUnidad}"</span>
              {c.unidad && (
                <> Unidad=<span className="text-emerald-300">"{c.unidad}"</span></>
              )} Descripcion=<span className="text-emerald-300">"{c.descripcion}"</span> ValorUnitario=<span className="text-amber-300">"{c.valorUnitario}"</span> Importe=<span className="text-amber-300">"{c.importe}"</span>
              {c.descuento > 0 && (
                <> Descuento=<span className="text-amber-300">"{c.descuento}"</span></>
              )} ObjetoImp=<span className="text-emerald-300">"{c.objetoImp}"</span> <span className="text-purple-400 font-bold">/&gt;</span>
            </div>
          ))}
        </div>
        <span className="text-purple-400 font-bold">&lt;/cfdi:Conceptos&gt;</span>
      </div>
      )}

      {showImpuestos && (
      <div className="pl-4 p-2.5 rounded-lg bg-slate-900/90 border border-slate-800/80">
        <span className="text-yellow-400 font-bold">&lt;cfdi:Impuestos</span> TotalImpuestosTrasladados=<span className="text-amber-300">"{preview.impuestos.totalImpuestosTrasladados}"</span>
        {totalRet > 0 && (
          <> TotalImpuestosRetenidos=<span className="text-amber-300">"{totalRet}"</span></>
        )}
        <span className="text-yellow-400 font-bold">&gt;</span>
        <div className="pl-4 text-slate-300 space-y-1">
          {preview.impuestos.traslados.length > 0 && (
            <div>
              <span className="text-yellow-400 font-bold">&lt;cfdi:Traslados&gt;</span>
              {preview.impuestos.traslados.map((t, idx) => (
                <div key={`xml-tras-${t.impuesto}-${idx}`} className="pl-4">
                  <span className="text-yellow-400 font-bold">&lt;cfdi:Traslado</span> Base=<span className="text-amber-300">"{t.base}"</span> Impuesto=<span className="text-emerald-300">"{t.impuesto}"</span> TipoFactor=<span className="text-emerald-300">"{t.tipoFactor}"</span>
                  {t.tasaOCuota && (
                    <> TasaOCuota=<span className="text-emerald-300">"{t.tasaOCuota}"</span></>
                  )} Importe=<span className="text-amber-300">"{t.importe}"</span> <span className="text-yellow-400 font-bold">/&gt;</span>
                </div>
              ))}
              <span className="text-yellow-400 font-bold">&lt;/cfdi:Traslados&gt;</span>
            </div>
          )}
          {preview.impuestos.retenciones.length > 0 && (
            <div>
              <span className="text-rose-400 font-bold">&lt;cfdi:Retenciones&gt;</span>
              {preview.impuestos.retenciones.map((r, idx) => (
                <div key={`xml-ret-${r.impuesto}-${idx}`} className="pl-4">
                  <span className="text-rose-400 font-bold">&lt;cfdi:Retencion</span> Impuesto=<span className="text-emerald-300">"{r.impuesto}"</span> Importe=<span className="text-amber-300">"{r.importe}"</span> <span className="text-rose-400 font-bold">/&gt;</span>
                </div>
              ))}
              <span className="text-rose-400 font-bold">&lt;/cfdi:Retenciones&gt;</span>
            </div>
          )}
        </div>
        <span className="text-yellow-400 font-bold">&lt;/cfdi:Impuestos&gt;</span>
      </div>
      )}

      {showTimbre && (
      <div className="pl-4 p-2.5 rounded-lg bg-slate-900/90 border border-slate-800/80">
        <span className="text-emerald-400 font-bold">&lt;tfd:TimbreFiscalDigital</span>
        <div className="pl-4 space-y-0.5 text-slate-300">
          <div>
            Version=<span className="text-emerald-300">"{preview.timbre.version}"</span> UUID=<span className="text-cyan-300 font-bold">"{preview.timbre.uuid}"</span> FechaTimbrado=<span className="text-emerald-300">"{preview.timbre.fechaTimbrado}"</span>
          </div>
          <div>
            RfcProvCertif=<span className="text-emerald-300">"{preview.timbre.rfcProvCertif}"</span> NoCertificadoSAT=<span className="text-emerald-300">"{preview.timbre.noCertificadoSat}"</span>
            {preview.timbre.selloCfd && (
              <> SelloCFD=<span className="text-emerald-300">"{preview.timbre.selloCfd.slice(0, 40)}{preview.timbre.selloCfd.length > 40 ? '...' : ''}"</span></>
            )}
            {preview.timbre.selloSat && (
              <> SelloSAT=<span className="text-emerald-300">"{preview.timbre.selloSat.slice(0, 40)}{preview.timbre.selloSat.length > 40 ? '...' : ''}"</span></>
            )}
          </div>
        </div>
        <span className="text-emerald-400 font-bold">/&gt;</span>
      </div>
      )}

      {hasAnyMatchingNode && (
        <div className="p-2.5 text-cyan-400 font-bold">&lt;/cfdi:Comprobante&gt;</div>
      )}
    </div>
  );
}
