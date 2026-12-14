import { Check, Code2, Copy } from 'lucide-react';
import { AlertBanner, Button, SearchInput, SegmentedControl, StatusBadge } from '../../../components/ui';
import { isInternalXmlPlaceholder } from './cfdiXmlHelpers';
import type { useVistaXml } from './CfdiXmlTab';
import { NodosComprobante } from './NodosComprobante';

export function VistaXmlContenido(estado: ReturnType<typeof useVistaXml>) {
  const {
    copiedText, copyToClipboard, viewMode, setViewMode, xmlSearch, setXmlSearch, preview,
    isReconstructed, loadingNow, effectiveXmlError, handleRetryXml, xmlPayload,
    filteredRawXml
  } = estado;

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
      <NodosComprobante estado={estado} />
      )}
    </div>
  );
}
