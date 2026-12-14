import { Briefcase, Check, Pencil } from 'lucide-react';
import { Button, Input, SectionCard, StatusBadge } from '../ui';
import type { useDespachoVacio } from './WorkspaceEmptyView';

export function EncabezadoDelDespacho(estado: ReturnType<typeof useDespachoVacio>) {
  const {
    workspace, isCreationBlocked, renameBtnRef, isEditingName, setIsEditingName, draftName,
    setDraftName, isSavingName, handleSaveName
  } = estado;
  return (
    <SectionCard className="sm:p-6">
      <div className="space-y-2.5 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <StatusBadge
            tone="blue"
            icon={<Briefcase className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Despacho Contable Activo
          </StatusBadge>
          <StatusBadge tone="emerald" dot>
            0 Empresas Fiscales
          </StatusBadge>
        </div>

        {!isEditingName || isCreationBlocked ? (
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-lg sm:text-2xl font-extrabold tracking-tight text-slate-900 break-words">
              {workspace?.name || 'Mi Despacho Contable'}
            </h1>
            {!isCreationBlocked && (
              <Button
                ref={renameBtnRef}
                variant="secondary"
                size="sm"
                onClick={() => {
                  setDraftName(workspace?.name || '');
                  setIsEditingName(true);
                }}
                title="Personalizar nombre de tu Despacho o Cartera"
                leftIcon={<Pencil className="w-3 h-3" aria-hidden="true" />}
              >
                Renombrar
              </Button>
            )}
          </div>
        ) : (
          <form onSubmit={handleSaveName} className="flex flex-wrap items-center gap-2 max-w-md">
            <label htmlFor="workspace-name-input" className="visually-hidden">
              Nombre del Despacho Contable
            </label>
            <Input
              id="workspace-name-input"
              type="text"
              required
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setIsEditingName(false);
                }
              }}
              placeholder="Ej. Despacho Contable Díaz & Asociados"
              autoFocus
              className="flex-1 min-w-[180px] text-sm"
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={isSavingName}
              disabled={!draftName.trim()}
              title={!draftName.trim() ? 'Escribe un nombre para tu Despacho Contable' : undefined}
              leftIcon={<Check className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Guardar
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setIsEditingName(false)}
            >
              Cancelar
            </Button>
          </form>
        )}

        <p className="text-xs sm:text-sm text-slate-600 max-w-3xl leading-relaxed">
          {isCreationBlocked
            ? 'Tu acceso actual es de solo lectura. Solicita al Contador o Socio del Despacho que te asigne una empresa para consultar sus reportes.'
            : <>Tu despacho en la nube está listo. Elige cómo iniciar abajo: da de alta tu primera empresa (RFC, XML o Constancia SAT), explora en 1 clic una <strong className="text-slate-900">Empresa Ejemplo</strong> o restaura un respaldo previo.</>}
        </p>
      </div>
    </SectionCard>
  );
}
