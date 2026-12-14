import { Building2, Sliders } from 'lucide-react';
import { Button, EmptyState, InlineConfirm, LoadingState, PageHeader, StatusBadge, TabBar } from '../components/ui';
import { AjustesMode605Card } from './ajustes/AjustesMode605Card';
import type { useAjustesDelDespacho } from './AjustesView';
import { OpcionesDeEmpresa } from './OpcionesDeEmpresa';

export function ConfiguracionDespacho(estado: ReturnType<typeof useAjustesDelDespacho>) {
  const {
    s, setActiveTab, activeCompany, companies, companiesLoading, activeTab, pendingTab,
    setPendingTab, handleTabSelect, ajustesTabs, needsActiveCompany
  } = estado;

  return (
    <div className="space-y-4 min-w-0 max-w-full">
      <PageHeader
        icon={<Sliders className="w-5 h-5" aria-hidden="true" />}
        iconTone="blue"
        title="Configuración y Ajustes del Despacho"
        titleBadge={
          <StatusBadge tone="slate">
            {companies.length} {companies.length === 1 ? 'empresa' : 'empresas'}
          </StatusBadge>
        }
        subtitle="Identidad fiscal, e.firma SAT Anexo 24, reglas contables, equipo y bitácora"
        tabs={
          <TabBar
            tabs={ajustesTabs}
            activeId={activeTab}
            onSelect={handleTabSelect}
            idPrefix="ajustes-tab-"
            panelId={`ajustes-panel-${activeTab}`}
            ariaLabel="Secciones de configuración del despacho"
          />
        }
      />

      <AjustesMode605Card company={activeCompany} />

      {pendingTab && (
        <InlineConfirm
          tone="warning"
          ariaLabel="Confirmar cambio de pestaña con cambios sin guardar"
          message="Tienes cambios sin guardar en esta pestaña. ¿Descartar y cambiar de sección?"
          confirmLabel="Descartar y cambiar"
          cancelLabel="Seguir editando"
          onCancel={() => setPendingTab(null)}
          onConfirm={() => {
            if (activeTab === 'empresa') s.resetCompanyForm();
            if (activeTab === 'fiscal') s.resetFiscalForm();
            const target = pendingTab;
            setPendingTab(null);
            setActiveTab(target);
          }}
        />
      )}

      {/* Renderizado de Pestañas Modulares */}
      <div
        role="tabpanel"
        id={`ajustes-panel-${activeTab}`}
        aria-labelledby={`ajustes-tab-${activeTab}`}
        className="min-w-0 max-w-full"
      >
        {needsActiveCompany && companiesLoading && (
          <LoadingState title="Cargando información de la empresa seleccionada..." />
        )}

        {needsActiveCompany && !companiesLoading && !activeCompany && (
          <EmptyState
            variant="card"
            tone="slate"
            icon={<Building2 className="w-6 h-6" aria-hidden="true" />}
            title="No hay empresa activa seleccionada"
            description="Selecciona o registra una empresa en el Directorio para configurar esta sección."
            actions={
              <Button variant="primary" onClick={() => setActiveTab('directorio')}>
                Ir al Directorio
              </Button>
            }
          />
        )}

        <OpcionesDeEmpresa {...estado} />
      </div>
    </div>
  );
}
