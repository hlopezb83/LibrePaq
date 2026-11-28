import { useEffect, useMemo, useState } from 'react';
import { Check, Code2, Copy } from 'lucide-react';
import { AlertBanner, Button, ClearFiltersButton, SearchInput, SegmentedControl, StatusBadge } from '../../../components/ui';
import { apiClient } from '../../../lib/api-client';
import { parseCfdiPreview } from '../../../shared/cfdi-preview-parser';
import type { CfdiDocument } from '../../../shared/types';
import {
  buildReconstructedXmlPayload,
  filterXmlPreviewNodes,
  isInternalXmlPlaceholder,
  prettyPrintMinifiedXml
} from './cfdiXmlHelpers';

interface CfdiXmlTabProps {
  cfdi: CfdiDocument;
  copiedText: string | null;
  copyToClipboard: (text: string, label: string) => void;
  isLoadingXml?: boolean;
  xmlError?: string | null;
  onRetryXml?: () => void;
}

export function CfdiXmlTab({
  cfdi,
  copiedText,
  copyToClipboard,
  isLoadingXml,
  xmlError,
  onRetryXml
}: CfdiXmlTabProps) {
  const [fallbackXml, setFallbackXml] = useState<{ id: string; xml: string } | null>(null);
  const [loadingSelf, setLoadingSelf] = useState(false);
  const [selfXmlError, setSelfXmlError] = useState<string | null>(null);
  const [selfRetryCount, setSelfRetryCount] = useState(0);
  const [viewMode, setViewMode] = useState<'NODES' | 'RAW'>('NODES');
  const [xmlSearch, setXmlSearch] = useState('');

  useEffect(() => {
    if (cfdi.xmlRaw || isLoadingXml !== undefined) {
      setFallbackXml(null);
      setLoadingSelf(false);
      setSelfXmlError(null);
      return;
    }
    let cancelled = false;
    setLoadingSelf(true);
    setSelfXmlError(null);
    void apiClient.getCfdiXml(cfdi.id).then((xml) => {
      if (!cancelled && xml) setFallbackXml({ id: cfdi.id, xml });
    }).catch((err) => {
      if (!cancelled) {
        setSelfXmlError(err instanceof Error ? err.message : 'Error al cargar el XML original desde la Bóveda Digital.');
      }
    }).finally(() => {
      if (!cancelled) setLoadingSelf(false);
    });
    return () => { cancelled = true; };
  }, [cfdi.id, cfdi.xmlRaw, isLoadingXml, selfRetryCount]);

  const resolvedCfdi =
    !cfdi.xmlRaw && fallbackXml?.id === cfdi.id ? { ...cfdi, xmlRaw: fallbackXml.xml } : cfdi;
  const preview = useMemo(() => parseCfdiPreview(resolvedCfdi), [resolvedCfdi]);
  const isReconstructed = !resolvedCfdi.xmlRaw;
  const loadingNow = Boolean(isLoadingXml ?? loadingSelf);
  const effectiveXmlError = xmlError ?? selfXmlError;
  const handleRetryXml = onRetryXml ?? (() => setSelfRetryCount((c) => c + 1));
  const totalRet = preview.impuestos.totalImpuestosRetenidos;
  const xmlPayload = useMemo(
    () => prettyPrintMinifiedXml(resolvedCfdi.xmlRaw || buildReconstructedXmlPayload(preview)),
    [resolvedCfdi.xmlRaw, preview]
  );

  const filteredRawXml = useMemo(() => {
    const q = xmlSearch.trim().toLowerCase();
    if (!q) return xmlPayload;
    const matched = xmlPayload.split('\n').filter((line) => line.toLowerCase().includes(q));
    return matched.length > 0
      ? matched.join('\n')
      : `<!-- Sin coincidencias para "${xmlSearch.trim()}" -->`;
  }, [xmlPayload, xmlSearch]);

  const {
    showComprobante, showEmisor, showReceptor,
    filteredConceptos, showImpuestos, showTimbre, hasAnyMatchingNode
  } = useMemo(() => filterXmlPreviewNodes(preview, xmlSearch), [preview, xmlSearch]);

  return (
    <div
      role="region" aria-label="Estructura XML del CFDI"
      className="dark-surface bg-[#0A1120] text-slate-100 rounded-2xl p-4 sm:p-5 border border-slate-800 shadow-inner font-mono text-xs space-y-4"
    >
      <div className="flex items-center justify-between border-b border-slate-800 pb-3 flex-wrap gap-2">
        <div className="flex items-center gap-2 text-slate-300 flex-wrap">
          <Code2 className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
          <span className="font-bold text-white font-sans text-sm">
            Estructura Jerárquica del XML CFDI {preview.comprobante.version}
          </span>
          {isReconstructed && (
            <StatusBadge
              tone="amber"
              className="font-sans bg-amber-950! text-amber-200! border-amber-700/70!"
            >
              Vista reconstruida (sin XML original)
            </StatusBadge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 font-sans">
          <SegmentedControl
            ariaLabel="Modo de visualización XML"
            tone="dark"
            value={viewMode}
            onChange={setViewMode}
            options={[
              { id: 'NODES', label: 'Nodos clave' },
              { id: 'RAW', label: 'XML completo' }
            ]}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={
              (loadingNow || !xmlPayload || xmlPayload.startsWith('<!--')) &&
              (loadingNow || !xmlPayload || isInternalXmlPlaceholder(xmlPayload))
            }
            onClick={() => copyToClipboard(xmlPayload, 'XML_NODES')}
            aria-label="Copiar nodos XML al portapapeles"
            className="dark-focus-ring bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700"
            leftIcon={
              copiedText === 'XML_NODES' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              )
            }
          >
            {copiedText === 'XML_NODES' ? 'XML Copiado' : 'Copiar XML'}
          </Button>
          <span className="sr-only" aria-live="polite">
            {copiedText === 'XML_NODES' ? 'Nodos XML copiados al portapapeles' : ''}
          </span>
        </div>
      </div>

      <SearchInput
        value={xmlSearch}
        onChange={setXmlSearch}
        size="sm"
        surface="dark"
        placeholder="Buscar etiqueta, atributo, RFC o UUID en el XML..."
        ariaLabel="Buscar dentro del XML del CFDI"
        clearLabel="Limpiar búsqueda en XML"
        className="font-sans"
      />

      {effectiveXmlError && (
        <AlertBanner
          tone="danger"
          className="text-[11px] font-sans"
          action={
            <Button variant="secondary" size="sm" onClick={handleRetryXml}>
              Reintentar
            </Button>
          }
        >
          {effectiveXmlError}
        </AlertBanner>
      )}

      {isReconstructed && !effectiveXmlError && (
        <AlertBanner
          tone="warning"
          className="bg-amber-950/60! border-amber-700/60! text-amber-200! text-[11px] font-sans"
        >
          {loadingNow
            ? 'Cargando XML original desde la Bóveda Digital ADD...'
            : 'Nota: El archivo XML original no está almacenado en este registro; esta vista y la copia resumen se reconstruyen con los metadatos fiscales, conceptos y timbre registrados en bóveda.'}
        </AlertBanner>
      )}

      {viewMode === 'RAW' ? (
        <pre tabIndex={0} className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 text-emerald-300 text-[11px] overflow-x-auto max-h-96 leading-relaxed">
          <code>{filteredRawXml}</code>
        </pre>
      ) : (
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
      )}
    </div>
  );
}
