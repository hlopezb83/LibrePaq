import { CloudDownload, CheckCircle2, SearchX, UploadCloud } from 'lucide-react';
import { Button, EmptyState } from '../../components/ui';
import type { useTablaCfdi } from './CfdiTable';
import { c24 } from '../../components/ui/cls';

type Estado = ReturnType<typeof useTablaCfdi>;

type Props = {
  estado: Estado;
};

export function TablaCfdiVacia({
  estado
}: Props) {
  const {
    props, hasSecondaryFilters
  } = estado;
  return (
    <div className="py-8 px-4">
      {props.tab === 'PENDING' && !hasSecondaryFilters && (props.totalPeriodCfdisCount ?? 0) > 0 ? (
        <EmptyState
          variant="dashed"
          tone="emerald"
          icon={<CheckCircle2 className="w-6 h-6" aria-hidden="true" />}
          title="¡Al corriente!"
          description="Todos los comprobantes de este periodo ya cuentan con póliza contable asociada."
          className="max-w-md mx-auto"
        />
      ) : hasSecondaryFilters || (props.hasActiveFilters && (props.totalPeriodCfdisCount ?? 0) > 0) ? (
        <EmptyState
          variant="dashed"
          tone="slate"
          icon={<SearchX className="w-5 h-5" aria-hidden="true" />}
          title="Ningún comprobante coincide con los filtros"
          description="Ajusta la búsqueda, cambia el alcance de periodo o limpia los filtros activos para ver tus CFDIs."
          className="max-w-md mx-auto"
          actions={
            props.onResetFilters ? (
              <Button variant="primary" size="md" onClick={props.onResetFilters}>
                Limpiar filtros
              </Button>
            ) : undefined
          }
        />
      ) : (
        <EmptyState
          variant="dashed"
          tone="blue"
          icon={<CloudDownload className="w-6 h-6" aria-hidden="true" />}
          title="Bóveda sin comprobantes en este periodo"
          description={
            props.periodScope === 'CURRENT' && (props.countInCurrentYear ?? 0) > 0
              ? `Hay ${props.countInCurrentYear} comprobante(s) registrados en otros meses de ${props.currentYear ?? 2026}.`
              : props.isReadOnlyClient
              ? 'No hay comprobantes fiscales cargados en este periodo. Puedes consultar otros meses o ejercicios desde los filtros superiores.'
              : 'Descarga tus facturas directamente del SAT con tu e.firma o sube tus archivos XML en 2 segundos.'
          }
          className="max-w-md mx-auto"
          actions={
            <>
              {props.periodScope === 'CURRENT' &&
                (props.countInCurrentYear ?? 0) > 0 &&
                props.onViewAllYear && (
                  <Button variant="primary" size="md" onClick={props.onViewAllYear}>
                    Ver comprobantes de {props.currentYear ?? 2026}
                  </Button>
                )}
              {props.onOpenSatDownload && !props.isReadOnlyClient && (
                <Button
                  variant="primary"
                  size="md"
                  onClick={props.onOpenSatDownload}
                  leftIcon={<CloudDownload className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Descargar del SAT (e.firma)
                </Button>
              )}
              {props.onUploadXmlClick && !props.isReadOnlyClient && (
                <Button
                  variant="secondary"
                  size="md"
                  onClick={props.onUploadXmlClick}
                  leftIcon={
                    <UploadCloud className={c24} aria-hidden="true" />
                  }
                >
                  Subir XMLs o ZIP
                </Button>
              )}
            </>
          }
        />
      )}
    </div>
  );
}
