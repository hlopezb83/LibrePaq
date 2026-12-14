import { Link } from '@tanstack/react-router';
import { ChevronDown, ChevronUp, CloudDownload, Lightbulb, Sparkles } from 'lucide-react';
import { IconButton, Kbd, SectionCard, StatusBadge, getButtonClasses } from '../../components/ui';
import type { usePrimerosPasos } from './DashboardOnboardingBanner';
import { PasosDeConfiguracion } from './PasosDeConfiguracion';

export function InicioDelExpediente(estado: NonNullable<ReturnType<typeof usePrimerosPasos>>) {
  const {
    companyName, companyRfc, regimenFiscal, mesActualNombre, companyYear, isCollapsed,
    setIsCollapsed, isWriteSuppressed, completedSteps, progressPercent
  } = estado;

  return (
    <SectionCard bodyClassName="mt-0!">
      {/* Cabecera Principal de Bienvenida */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="blue" icon={<Sparkles className="w-3 h-3" aria-hidden="true" />}>
              Empresa Lista para Operar
            </StatusBadge>
            {companyRfc && (
              <StatusBadge tone="slate" shape="tag">
                RFC: {companyRfc}
              </StatusBadge>
            )}
            {regimenFiscal && (
              <StatusBadge tone="slate" className="hidden lg:inline-flex max-w-xs">
                <span className="truncate">{regimenFiscal}</span>
              </StatusBadge>
            )}
            <span className="text-[11px] text-slate-600 font-medium hidden sm:inline">
              Progreso de Arranque:{' '}
              <strong className="text-slate-900 font-mono tabular-nums">{progressPercent}%</strong> (Paso{' '}
              {completedSteps} de 4)
            </span>
          </div>

          <h2
            id="onboarding-guide-heading"
            className="text-base sm:text-lg font-bold text-slate-900 tracking-tight break-words"
          >
            Guía de Inicio Rápido — {companyName}
          </h2>

          <p className="text-xs text-slate-600 max-w-3xl leading-relaxed">
            Tu catálogo oficial del SAT Anexo 24 ya está configurado para el periodo{' '}
            <strong className="text-slate-900">
              {mesActualNombre} {companyYear}
            </strong>
            . Sigue estos pasos esenciales para arrancar tu contabilidad electrónica:
          </p>
        </div>

        {/* Acciones de la Cabecera */}
        <div className="flex items-center gap-2 shrink-0 self-start md:self-center">
          {!isWriteSuppressed && (
            <Link
              to="/add"
              search={{ sat: 'open' }}
              className={getButtonClasses('primary', 'md')}
            >
              <CloudDownload className="w-4 h-4" aria-hidden="true" />
              <span>Descargar del SAT (e.firma)</span>
            </Link>
          )}

          <IconButton
            variant="secondary"
            size="sm"
            onClick={() => setIsCollapsed(!isCollapsed)}
            aria-expanded={!isCollapsed}
            aria-controls="onboarding-guide-steps"
            ariaLabel={
              isCollapsed ? 'Expandir guía de inicio rápido' : 'Minimizar guía de inicio rápido'
            }
            title={isCollapsed ? 'Expandir guía' : 'Minimizar guía'}
            icon={
              isCollapsed ? (
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronUp className="w-4 h-4" aria-hidden="true" />
              )
            }
          />
        </div>
      </div>

      {/* Barra visual de progreso */}
      <div
        role="progressbar"
        aria-label="Avance de configuración inicial"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progressPercent}
        className="w-full bg-slate-200 h-1.5 rounded-full mt-3 overflow-hidden"
      >
        <div
          className="bg-blue-700 h-full w-full rounded-full origin-left transition-transform duration-200 ease-[var(--ease-out)]"
          style={{ transform: `scaleX(${progressPercent / 100})` }}
        />
      </div>

      {/* Contenido expandible con las 4 tarjetas de pasos */}
      {!isCollapsed && (
        <div id="onboarding-guide-steps" className="space-y-4 mt-4">
          <PasosDeConfiguracion {...estado} />

          {/* Barra inferior de Consejos Contables y Atajos */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-200 text-[11px] text-slate-600">
            <div className="flex items-center gap-2">
              <Lightbulb className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
              <span>
                <strong className="text-slate-900">Consejo contable:</strong> Puedes arrastrar hasta
                500 archivos XML juntos en la Bóveda ADD para contabilizarlos en lote.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-slate-600">
              <span>Atajos:</span>
              <Kbd>Ctrl+K</Kbd>
              <span>Buscar</span>
              <Kbd>F1</Kbd>
              <span>Ayuda</span>
            </div>
          </div>
        </div>
      )}
    </SectionCard>
  );
}
