import { useEffect, useRef } from 'react';
import {
  Briefcase,
  Building2,
  Check,
  ExternalLink,
  FlaskConical,
  Loader2,
  MessageCircle,
  Pencil,
  Sparkles,
  Upload
} from 'lucide-react';
import type { Company } from '../../shared/types';
import { useOptionalAuth } from '../../context/AuthContext';
import { useOptionalUIModal } from '../../context/UIModalContext';
import { buildInboundSupportWhatsAppUrl } from '../../shared/phone-utils';
import { useOptionalCompany, type UserWorkspace } from '../../context/CompanyContext';
import { AlertBanner, Button, Input, SectionCard, StatusBadge, getButtonClasses } from '../ui';
import { useWorkspaceEmptyActions } from './useWorkspaceActions';

interface WorkspaceEmptyViewProps {
  workspace: UserWorkspace | null;
  isReadOnly?: boolean;
  onRenameWorkspace: (nextName: string) => Promise<void>;
  onOpenNewCompanyWizard: () => void;
  onCompanyRestored: (companyId: string, company?: Company) => void;
}

export function WorkspaceEmptyView({
  workspace,
  isReadOnly = false,
  onRenameWorkspace,
  onOpenNewCompanyWizard,
  onCompanyRestored
}: WorkspaceEmptyViewProps) {
  const companyCtx = useOptionalCompany();
  const authCtx = useOptionalAuth();
  const uiModalCtx = useOptionalUIModal();
  const user = authCtx?.user ?? null;
  const isGuest = Boolean(authCtx?.isGuest);
  const openWhatsAppOnboarding = uiModalCtx?.openWhatsAppOnboarding;
  const isCreationBlocked = Boolean(isReadOnly || companyCtx?.isReadOnlyClient || companyCtx?.isReadOnlySupportMode);
  const inboundWhatsAppUrl = buildInboundSupportWhatsAppUrl({
    email: user?.email,
    fullName: String(user?.user_metadata?.full_name || ''),
    contextLabel: 'Despacho vacío (0 empresas)'
  });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const renameBtnRef = useRef<HTMLButtonElement>(null);
  const wasEditingNameRef = useRef(false);
  const {
    isEditingName,
    setIsEditingName,
    draftName,
    setDraftName,
    isSavingName,
    isRestoring,
    isProvisioningDemo,
    handleSaveName,
    handleProvisionDemo,
    handleRestoreFile
  } = useWorkspaceEmptyActions({
    workspace,
    onRenameWorkspace,
    onCompanyRestored
  });

  useEffect(() => {
    if (isEditingName) {
      wasEditingNameRef.current = true;
    } else if (wasEditingNameRef.current) {
      wasEditingNameRef.current = false;
      requestAnimationFrame(() => renameBtnRef.current?.focus());
    }
  }, [isEditingName]);

  return (
    <div className="max-w-5xl mx-auto py-2 sm:py-5 lg:py-8 space-y-4 sm:space-y-6">
      {/* Cabecera Ejecutiva del Despacho Contable (Superficie Blanca Limpia) */}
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

      {isCreationBlocked ? (
        <AlertBanner tone="info" title="Acceso de solo lectura">
          La creación de empresas, empresa demo o restauración de respaldos está deshabilitada en modo solo lectura.
        </AlertBanner>
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 sm:gap-4">
        <SectionCard
          as="section"
          headingLevel="h2"
          iconTone="blue"
          icon={<Building2 className="w-5 h-5" aria-hidden="true" />}
          title="1. Alta Rápida (RFC, 1 XML o Constancia SAT)"
          className="flex flex-col"
          bodyClassName="flex-1 flex flex-col justify-between gap-3"
        >
          <p className="text-xs text-slate-600 leading-relaxed">
            Da de alta a tu empresa o cliente en 10 segundos. Puedes teclear su RFC, arrastrar
            cualquier factura XML CFDI 4.0 o subir el PDF de su Constancia SAT (CSF) para llenar
            automáticamente Razón Social, Régimen y Código Postal.
          </p>
          <div className="pt-1.5">
            <Button
              variant="primary"
              className="w-full"
              leftIcon={<Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={onOpenNewCompanyWizard}
            >
              Dar de Alta Mi Empresa
            </Button>
          </div>
        </SectionCard>

        <SectionCard
          as="section"
          headingLevel="h2"
          iconTone="amber"
          icon={<FlaskConical className="w-5 h-5" aria-hidden="true" />}
          title="2. Explorar Empresa Ejemplo (1 Clic)"
          className="flex flex-col"
          bodyClassName="flex-1 flex flex-col justify-between gap-3"
        >
          <p className="text-xs text-slate-600 leading-relaxed">
            ¿Entraste de noche o desde el celular sin facturas a la mano? Carga una empresa{' '}
            <strong>DEMO</strong> con pólizas automáticas, Balanza Anexo 24 y Cédula Día 17. Puedes
            eliminarla en 1 clic cuando gustes.
          </p>
          <div className="pt-1.5">
            <Button
              variant="secondary"
              className="w-full"
              loading={isProvisioningDemo}
              onClick={() => void handleProvisionDemo()}
              leftIcon={<FlaskConical className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />}
            >
              {isProvisioningDemo ? 'Creando Empresa Ejemplo...' : 'Probar Empresa Ejemplo'}
            </Button>
          </div>
        </SectionCard>

        <SectionCard
          as="section"
          headingLevel="h2"
          iconTone="emerald"
          icon={<Upload className="w-5 h-5" aria-hidden="true" />}
          title="3. Restaurar Respaldo de Empresa"
          className="flex flex-col"
          bodyClassName="flex-1 flex flex-col justify-between gap-3"
        >
          <p className="text-xs text-slate-600 leading-relaxed">
            ¿Cuentas con un paquete de respaldo exportado previamente desde LibrePaq Pro?
            Impórtalo directamente dentro de tu Despacho conservando su catálogo de cuentas, pólizas y comprobantes CFDI.
          </p>
          <div className="pt-1.5">
            <label
              htmlFor="workspace-restore-file"
              className={getButtonClasses(
                'secondary',
                'md',
                `w-full focus-within:outline-2 focus-within:outline-blue-700 ${
                  isRestoring ? 'opacity-50 pointer-events-none' : ''
                }`
              )}
            >
              <input
                ref={fileInputRef}
                id="workspace-restore-file"
                type="file"
                disabled={isRestoring}
                accept=".json,application/json"
                onChange={(e) => void handleRestoreFile(e)}
                className="visually-hidden"
              />
              {isRestoring ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{isRestoring ? 'Restaurando empresa...' : 'Cargar Respaldo de Empresa'}</span>
            </label>
          </div>
        </SectionCard>
      </div>
      )}

      {!isCreationBlocked && !isGuest && (
        <SectionCard as="section" headingLevel="h2" className="bg-emerald-50/60 border-emerald-200/80">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="text-xs sm:text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <MessageCircle className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                ¿Te atoraste configurando tu primera empresa o migrando de CONTPAQi®?
              </h3>
              <p className="text-xs text-slate-600">
                Déjanos tu WhatsApp o mándanos mensaje directo para ayudarte a importar tu catálogo y XMLs en 5 minutos.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {openWhatsAppOnboarding && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={openWhatsAppOnboarding}
                  leftIcon={<MessageCircle className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />}
                  className="border-emerald-300 bg-white hover:bg-emerald-50 text-emerald-900"
                >
                  Registrar mi WhatsApp
                </Button>
              )}
              <a
                href={inboundWhatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={getButtonClasses('primary', 'sm', 'bg-emerald-700 hover:bg-emerald-800 border-emerald-700')}
              >
                <span>Escribir ahora</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>
          </div>
        </SectionCard>
      )}
    </div>
  );
}
