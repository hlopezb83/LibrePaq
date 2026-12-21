import { readView } from './vistas-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WizardStep1Identity } from '../src/components/onboarding/WizardStep1Identity';
import { WizardStep3Banking } from '../src/components/onboarding/WizardStep3Banking';
import { WizardStep4Fiel } from '../src/components/onboarding/WizardStep4Fiel';

function readSrc(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), 'utf8');
}

describe('Ronda 19 Ola 1 — AppShell, Onboarding, Auth & Company Switcher', () => {
  describe('1. [UI-C02] Cierre limpio de modales globales y reset de COMPANY_WIZARD', () => {
    it('useAppShellKeyboard cierra modales via callbacks close*Modal y nunca llama ref.current?.close()', () => {
      const src = readSrc('src/components/shell/useAppShellKeyboard.ts');
      expect(src).not.toContain('shortcutsDialogRef.current?.close()');
      expect(src).not.toContain('cmdDialogRef.current?.close()');
      expect(src).not.toContain('switcherDialogRef.current?.close()');
      expect(src).toContain('closeShortcutsModal?.()');
      expect(src).toContain('closeCommandPaletteModal?.()');
      expect(src).toContain('closeCompanySwitcherModal?.()');
    });

    it('AppShell pasa closeModal callbacks a useAppShellKeyboard', () => {
      const src = readView('src/components/AppShell.tsx', 'MarcoAplicacion', 'EspacioDeTrabajo', 'useAccesosGlobales.ts#useAccesosGlobales');
      expect(src).toContain("closeModal('SHORTCUTS')");
      expect(src).toContain("closeModal('COMMAND_PALETTE')");
      expect(src).toContain("closeModal('COMPANY_SWITCHER')");
      expect(src).toContain('closeShortcutsModal, closeCommandPaletteModal, closeCompanySwitcherModal');
    });

    it('CompanyOnboardingWizardModal llama onClose?.() al crear empresa', () => {
      const src = readView('src/components/onboarding/CompanyOnboardingWizardModal.tsx', 'AsistenteDeAlta');
      const fnStart = src.indexOf('const handleWrappedCompanyCreated');
      const fnEnd = src.indexOf('const {', fnStart);
      const fnBody = src.slice(fnStart, fnEnd);
      expect(fnBody).toContain('onClose?.()');
      expect(fnBody).toContain('onCompanyCreated(companyId, company)');
    });
  });

  describe('2. [UI-A03] DeferClose / Esc en CompanyOnboardingWizardModal y CompanySwitcherModal', () => {
    it('CompanyOnboardingWizardModal mantiene deferClose={isDirty} y muestra confirmDiscard con Esc', () => {
      const src = readView('src/components/onboarding/CompanyOnboardingWizardModal.tsx', 'AsistenteDeAlta');
      expect(src).toContain('deferClose={isDirty}');
      expect(src).toContain('setConfirmDiscard(true)');
      expect(src).not.toContain('deferClose={Boolean(isDirty && !confirmDiscard)}');
    });

    it('CompanySwitcherModal vuelve a la lista con Esc en confirmación y agrega title a textos truncados', () => {
      const src = readView('src/components/company-switcher/CompanySwitcherModal.tsx', 'CambioEmpresa', 'EmpresasDisponibles');
      expect(src).toContain('const handleRequestClose = () =>');
      expect(src).toContain('if (pendingTargetCompany)');
      expect(src).toContain('setPendingTargetCompany(null)');
      expect(src).toContain('onClose={handleRequestClose}');
      expect(src).toContain('title={comp.name}');
      expect(src).toContain('title={comp.regimenFiscal}');
    });
  });

  describe('3. [UI-A04] PeriodLockConfirmDialog await + contadores previos al cierre', () => {
    it('useAppShellData calcula y expone pendingCfdisCount y unreconciledBankLinesCount', () => {
      const src = readSrc('src/components/shell/useAppShellData.ts');
      expect(src).toContain('pendingCfdisCount');
      expect(src).toContain('unreconciledBankLinesCount');
      expect(src).toContain("apiClient.getWorkspaceCount(activeCompanyId, 'pending'");
      expect(src).toContain("apiClient.getWorkspaceCount(activeCompanyId, 'bank'");
    });

    it('AppShellTopHeader espera resolución de onTogglePeriodLock antes de cerrar y pasa conteos', () => {
      const headerSrc = readView('src/components/shell/AppShellTopHeader.tsx', 'Cabecera', 'ControlesDespacho');
      expect(headerSrc).toContain('pendingCfdisCount={pendingCfdisCount}');
      expect(headerSrc).toContain('unreconciledBankLinesCount={unreconciledBankLinesCount}');
      expect(headerSrc).toContain('await onTogglePeriodLock(!isPeriodLocked)');
      const awaitIdx = headerSrc.indexOf('await onTogglePeriodLock(!isPeriodLocked)');
      const closeIdx = headerSrc.indexOf('setIsLockConfirmOpen(false)', awaitIdx);
      expect(awaitIdx).toBeGreaterThan(-1);
      expect(closeIdx).toBeGreaterThan(awaitIdx);

      const shellSrc = readView('src/components/AppShell.tsx', 'MarcoAplicacion', 'EspacioDeTrabajo', 'useAccesosGlobales.ts#useAccesosGlobales');
      expect(shellSrc).toContain('pendingCfdisCount={pendingCfdisCount}');
      expect(shellSrc).toContain('unreconciledBankLinesCount={unreconciledBankLinesCount}');
      expect(shellSrc).toContain('await togglePeriodLock(next)');

      const dataSrc = readSrc('src/components/shell/useAppShellData.ts');
      expect(dataSrc).toContain('togglePeriodLockMutation.mutateAsync(nextLocked)');
    });
  });

  describe('4. [UI-B01] AppShellSidebar atajo dinámico Alt+1..visibleNavItems.length', () => {
    it('AppShellSidebar renderiza Alt+1..${visibleNavItems.length} en lugar de Alt+1..7 fijo', () => {
      const src = readView('src/components/shell/AppShellSidebar.tsx', 'BarraLateral', 'NavegacionMovil');
      expect(src).toContain('Alt+1..${visibleNavItems.length}');
      expect(src).not.toContain('>Alt+1..7<');
    });
  });

  describe('5. [UI-A05/A06/A07/M07] Onboarding Steps & friendly error / toast.warning', () => {
    it('WizardStep4Fiel usa sr-only en lugar de visually-hidden para los inputs file', () => {
      const html = renderToStaticMarkup(
        React.createElement(WizardStep4Fiel, {
          skipFiel: false,
          setSkipFiel: () => undefined,
          fielCerName: null,
          fielKeyName: null,
          fielPassword: '',
          setFielPassword: () => undefined,
          onCerFileChange: () => undefined,
          onKeyFileChange: () => undefined
        })
      );
      expect(html).toContain('class="sr-only"');
      expect(html).not.toContain('visually-hidden');
    });

    it('WizardStep3Banking usa type="text", inputMode="decimal", text-right y sanitización de comas', () => {
      const html = renderToStaticMarkup(
        React.createElement(WizardStep3Banking, {
          initialBankName: 'BBVA México',
          setInitialBankName: () => undefined,
          initialBankAccount: '1234',
          setInitialBankAccount: () => undefined,
          initialBankBalanceDraft: '12500.50',
          setInitialBankBalanceDraft: () => undefined,
          initialBankBalance: 12500.5,
          createOpeningEntry: false,
          setCreateOpeningEntry: () => undefined
        })
      );
      expect(html).toContain('type="text"');
      expect(html).toContain('inputMode="decimal"');
      expect(html).toContain('text-right');
      expect(html).not.toContain('type="number"');

      const src = readSrc('src/components/onboarding/WizardStep3Banking.tsx');
      expect(src).toContain('sanitizeDecimalInput');
      expect(src).toContain('formatDecimalOnBlur');
    });

    it('WizardStep1Identity aplica borde rojo en errores de Razón Social, RFC y Código Postal tras touched/onBlur', () => {
      const htmlUntouched = renderToStaticMarkup(
        React.createElement(WizardStep1Identity, {
          personType: 'MORAL',
          setPersonType: () => undefined,
          name: 'AB',
          setName: () => undefined,
          rfc: 'BAD',
          setRfc: () => undefined,
          codigoPostal: '00000',
          setCodigoPostal: () => undefined,
          regimenFiscal: '601 - General de Ley Personas Morales',
          setRegimenFiscal: () => undefined,
          currentYear: 2026,
          setCurrentYear: () => undefined,
          currentPeriod: 11,
          setCurrentPeriod: () => undefined,
          isRfcValid: false,
          rfcModulo11: null,
          showModulo11Breakdown: false,
          setShowModulo11Breakdown: () => undefined,
          setBypassRfcCheckDigit: () => undefined,
          onClearModulo11Error: () => undefined,
          xmlCandidates: [],
          activeXmlRole: null,
          onXmlLoaded: () => undefined,
          onSelectXmlCandidate: () => undefined
        })
      );
      expect(htmlUntouched.match(/border-red-500/g) ?? []).toHaveLength(0);

      const step1Src = readView('src/components/onboarding/WizardStep1Identity.tsx', 'IdentidadEmpresa', 'PeriodoInicial');
      expect(step1Src).toContain('const showNameError = touched.name && name.trim().length > 0 && name.trim().length < 3;');
      expect(step1Src).toContain('const showRfcError = touched.rfc && rfc.length > 0 && !isRfcValid;');
      expect(step1Src).toContain('const showCpError = touched.cp && codigoPostal.length > 0 && !/^(?!00000)\\d{5}$/.test(codigoPostal);');
      expect((step1Src.match(/border-red-500/g) ?? []).length).toBe(3);
    });

    it('CompanyOnboardingWizardModal muestra toast.warning si replaceFn falla y useCompanyOnboardingWizard usa toFriendlyErrorMessage', () => {
      const modalSrc = readView('src/components/onboarding/CompanyOnboardingWizardModal.tsx', 'AsistenteDeAlta');
      expect(modalSrc).toContain('toast.warning(');
      expect(modalSrc).toContain('await apiClient.replaceCompanyCatalog(companyId, [])');

      const hookSrc = readView('src/components/onboarding/useCompanyOnboardingWizard.ts', 'useBorradorDeEmpresa.ts#useBorradorDeEmpresa');
      expect(hookSrc).toContain('toFriendlyErrorMessage');
      expect(hookSrc).toContain('parseDecimalDraft');
    });
  });

  describe('6. [UI-M06] AuthModal limpia password, showPassword y timeout pendiente al cerrar/desmontar', () => {
    it('AuthModal limpia password, showPassword y closeTimerRef en reset, cierre y unmount', () => {
      const src = readSrc('src/components/auth/AuthModal.tsx');
      expect(src).toContain('closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)');
      expect(src).toContain('useEffect(() => clearPendingCloseTimer, [clearPendingCloseTimer])');
      expect(src).toContain("setPassword('')");
      expect(src).toContain('setShowPassword(false)');
      expect(src).toContain('if (!isOpen)');
    });
  });
});
