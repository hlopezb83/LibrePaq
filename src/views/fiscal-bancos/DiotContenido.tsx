import { Check, Copy, ShieldAlert } from 'lucide-react';
import { Button, EmptyState, KpiCard, LoadingState, SectionCard } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { fromCents } from '../../shared/engine/invariants-and-math';
import { summarizeDiotPaidBasesCents } from '../../shared/engine/diot-txt';
import { checkRfc69BStatus, getLoaded69BDatabase, getLoaded69BMeta } from '../../lib/sat-69b-storage';
import { MESES_SAT } from '../../shared/sat-constants';
import { validateDiotBatchLines } from '../../shared/engine/diot.engine';
import { DiotStatusBanners } from './DiotStatusBanners';
import { DiotSuppliersTable } from './DiotSuppliersTable';
import { Importar69BModal } from './Importar69BModal';
import type { useDeclaracionDiot } from './DiotDeclaracionTab';
import { DiotExportacion } from './DiotExportacion';

export function DiotContenido(estado: ReturnType<typeof useDeclaracionDiot>) {
  const {
    isLoadingDiot, diotData, isErrorDiot, onRetryDiot, onClassifySupplier, isReadOnly, toast,
    is69BModalOpen, setIs69BModalOpen, copyDiotText, isCopied, currentRfcs, cloud69BRes
  } = estado;

  if (isErrorDiot) {
    return (
      <div role="alert" className="max-w-lg mx-auto my-12">
        <EmptyState
          variant="card"
          tone="red"
          icon={<ShieldAlert className="w-6 h-6" aria-hidden="true" />}
          title="Error al generar la Declaración DIOT"
          description="No se pudo cargar la información de operaciones con terceros."
          actions={
            onRetryDiot && (
              <Button variant="primary" onClick={onRetryDiot}>
                Reintentar cálculo
              </Button>
            )
          }
        />
      </div>
    );
  }

  if (isLoadingDiot || !diotData) {
    return (
      <LoadingState title="Calculando operaciones con terceros y determinación de IVA..." />
    );
  }

  const mesName = MESES_SAT.find((m) => m.periodo === diotData.periodo)?.nombre || `Mes ${diotData.periodo}`;
  const meta69B = getLoaded69BMeta();
  const db69BCount = Math.max(getLoaded69BDatabase().size, meta69B?.totalCount ?? 0);
  const isCloud69BVerified =
    currentRfcs.length > 0 &&
    Boolean(cloud69BRes && (cloud69BRes.matches.length > 0 || cloud69BRes.checkedCount > 0));
  const isSampleOnly69B = db69BCount <= 4 && !isCloud69BVerified;
  const isTruncatedLocal69B = Boolean(meta69B?.isTruncated && !meta69B.cloudSynced && !isCloud69BVerified);

  const rowsWithEfos = diotData.rows.map((r) => {
    const efosCheck = checkRfc69BStatus(r.rfc);
    return { ...r, isEfos: efosCheck.isEfos, efosStatus: efosCheck.status };
  });
  const efosCount = rowsWithEfos.filter((r) => r.isEfos).length;
  const hasRows = diotData.rows.length > 0;
  const backendWarnings =
    (diotData as typeof diotData & { validationWarnings?: ReturnType<typeof validateDiotBatchLines> }).validationWarnings ?? [];
  const localWarnings = validateDiotBatchLines(diotData.rows);
  const seenWarningKeys = new Set<string>();
  const batchWarnings = [...backendWarnings, ...localWarnings].filter((w) => {
    const key = `${w.rfc}::${w.message}`;
    if (seenWarningKeys.has(key)) return false;
    seenWarningKeys.add(key);
    return true;
  });
  const noRowsTitle = 'No hay operaciones pagadas con terceros en este periodo para exportar';
  const totalRetenciones = diotData.totals.isrRetenido + diotData.totals.ivaRetenido;
  const { totalBasePagadaCents } = summarizeDiotPaidBasesCents(
    diotData.rows,
    diotData.totals.actosPagados16
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="IVA Trasladado Cobrado"
          value={formatCurrency(diotData.totals.ivaTrasladadoCobrado)}
          hint="Causado por cobros del mes"
        />
        <KpiCard
          label="(-) IVA Acreditable Pagado DIOT"
          value={formatCurrency(diotData.totals.ivaAcreditable16)}
          valueClassName="text-emerald-800"
          hint={`Base gravada pagada (16%/8%/Imp.): ${formatCurrency(fromCents(totalBasePagadaCents))}`}
        />
        <KpiCard
          label="(=) IVA Neto a Cargo / Favor"
          value={formatCurrency(diotData.totals.ivaNetoCargoFavor)}
          valueClassName={diotData.totals.ivaNetoCargoFavor >= 0 ? 'text-blue-800' : 'text-emerald-800'}
          hint={
            diotData.totals.ivaNetoCargoFavor >= 0
              ? 'Preliminar (Cobrado − DIOT); pago definitivo (Art. 5-D LIVA) en Día 17'
              : 'Saldo a favor preliminar (Cobrado − DIOT); ver pago definitivo (Art. 5-D LIVA) en Día 17'
          }
        />
        <KpiCard
          label="Retenciones (ISR + IVA)"
          value={formatCurrency(totalRetenciones)}
          valueClassName={totalRetenciones > 0 ? 'text-red-700' : 'text-slate-900'}
          hint={`ISR: ${formatCurrency(diotData.totals.isrRetenido)} | IVA: ${formatCurrency(diotData.totals.ivaRetenido)}`}
        />
      </div>

      <SectionCard as="div" className="p-0! overflow-x-clip" bodyClassName="mt-0!">
        <DiotExportacion
          estado={estado} diotData={diotData} mesName={mesName} isSampleOnly69B={isSampleOnly69B}
          isCloud69BVerified={isCloud69BVerified} db69BCount={db69BCount} hasRows={hasRows}
          noRowsTitle={noRowsTitle} efosCount={efosCount}
        />

        <DiotStatusBanners
          efosCount={efosCount}
          unpostedPaidCfdisCount={diotData.unpostedPaidCfdisCount ?? 0}
          regimenFiscal={diotData.company.regimenFiscal}
          isTruncatedLocal69B={isTruncatedLocal69B}
          cachedCount69B={meta69B?.cachedCount ?? getLoaded69BDatabase().size}
          totalCount69B={meta69B?.totalCount ?? db69BCount}
          batchWarnings={batchWarnings}
        />

        <DiotSuppliersTable
          verifyCopy={estado.verifyCopy}
          rows={rowsWithEfos}
          mesName={mesName}
          ejercicio={diotData.ejercicio}
          totals={{
            actosPagados16: diotData.totals.actosPagados16,
            ivaAcreditable16: diotData.totals.ivaAcreditable16,
            ivaRetenido: diotData.totals.ivaRetenido,
            isrRetenido: diotData.totals.isrRetenido
          }}
          onClassifySupplier={onClassifySupplier}
        />

        <div className="p-4 bg-slate-50 text-slate-900 border-t border-slate-200 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-mono font-semibold text-slate-700 truncate max-w-full">
              Vista Previa Carga Batch SAT ({diotData.filename})
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={!hasRows || !diotData.batchTxtContent.trim()}
              title={!hasRows ? noRowsTitle : 'Copiar contenido del archivo batch .TXT al portapapeles'}
              onClick={() => {
                void copyDiotText();
              }}
              leftIcon={
                isCopied
                  ? <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  : <Copy className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
              }
            >
              {isCopied ? '¡Copiado al Portapapeles!' : 'Copiar Contenido .TXT'}
            </Button>
          </div>
          <span className="visually-hidden" aria-live="polite">
            {isCopied ? 'Contenido DIOT copiado al portapapeles' : ''}
          </span>
          <pre className="max-h-60 overflow-y-auto p-3 rounded-xl bg-white border border-slate-200 text-xs font-mono text-slate-800 overflow-x-auto leading-relaxed">
            <code>
              {diotData.batchTxtContent || 'Sin operaciones gravadas pagadas registradas en este periodo.'}
            </code>
          </pre>
        </div>
      </SectionCard>

      <Importar69BModal
        isOpen={!isReadOnly && is69BModalOpen}
        onClose={() => setIs69BModalOpen(false)}
        onImportComplete={(count) => {
          toast.success(`Lista 69-B actualizada (${count.toLocaleString()} RFCs procesados).`);
          onRetryDiot?.();
        }}
      />
    </div>
  );
}
