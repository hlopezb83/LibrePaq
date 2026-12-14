import { readView } from './vistas-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PeriodLockConfirmDialog } from '../src/components/shell/PeriodLockConfirmDialog';
import { WizardStep1Identity } from '../src/components/onboarding/WizardStep1Identity';
import { CopyableChip, DropdownMenu, IconButton, SearchInput } from '../src/components/ui';

function readProjectFile(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), 'utf8').replace(/\r\n/g, '\n');
}

describe('Ronda 31 — Ola 1: Design System, AppShell y Onboarding', () => {
  it('[UX-AL-09] PeriodLockConfirmDialog genera titleId y descriptionId únicos con useId() para evitar colisión DOM', () => {
    const refA = { current: null } as React.RefObject<HTMLDialogElement | null>;
    const refB = { current: null } as React.RefObject<HTMLDialogElement | null>;

    const html = renderToStaticMarkup(
      <>
        <PeriodLockConfirmDialog
          dialogRef={refA}
          isOpen={false}
          isPeriodLocked={false}
          companyName="Empresa Alpha"
          companyRfc="EAL010101AAA"
          period={1}
          year={2026}
          isPending={false}
          onCancel={() => {}}
          onConfirm={() => {}}
        />
        <PeriodLockConfirmDialog
          dialogRef={refB}
          isOpen={false}
          isPeriodLocked={true}
          companyName="Empresa Beta"
          companyRfc="EBE010101BBB"
          period={2}
          year={2026}
          isPending={false}
          onCancel={() => {}}
          onConfirm={() => {}}
        />
      </>
    );

    const labelledByMatches = [...html.matchAll(/aria-labelledby="([^"]+)"/g)].map((m) => m[1]);
    const describedByMatches = [...html.matchAll(/aria-describedby="([^"]+)"/g)].map((m) => m[1]);

    expect(labelledByMatches).toHaveLength(2);
    expect(describedByMatches).toHaveLength(2);
    expect(labelledByMatches[0]).not.toBe(labelledByMatches[1]);
    expect(describedByMatches[0]).not.toBe(describedByMatches[1]);
    expect(html).toContain(`id="${labelledByMatches[0]}"`);
    expect(html).toContain(`id="${labelledByMatches[1]}"`);
    expect(html).toContain(`id="${describedByMatches[0]}"`);
    expect(html).toContain(`id="${describedByMatches[1]}"`);
  });

  it('[UX-AL-09] AppShellSidebar refuerza trampa de foco, bloquea scroll de body y enfoca #main-content al navegar', () => {
    const src = readView('src/components/shell/AppShellSidebar.tsx', 'BarraLateral', 'NavegacionMovil');
    expect(src).toContain("document.body.style.overflow = 'hidden'");
    expect(src).toContain('document.body.style.overflow = prevOverflow');
    expect(src).toContain("document.addEventListener('focusin', handleFocusIn)");
    expect(src).toContain('!drawerRef.current.contains(document.activeElement)');
    expect(src).toContain("document.getElementById('main-content')");
    for (const name of ['AppShellSidebar','BarraLateral','NavegacionMovil']) {
      const source=readProjectFile('src/components/shell/'+name+'.tsx');
      expect(source.trimEnd().split('\n').length).toBeLessThanOrEqual(200);
    }
  });

  it('[UX-BA-01 + QW10] AppShellFooter expone title en régimen truncado y CopyableChip para copiar RFC', () => {
    const footerSrc = readProjectFile('src/components/shell/AppShellFooter.tsx');
    expect(footerSrc).toContain('title={activeCompany.regimenFiscal}');
    expect(footerSrc).toContain('<CopyableChip');
    expect(footerSrc).toContain('value={activeCompany.rfc}');

    const chipHtml = renderToStaticMarkup(
      <CopyableChip
        value="DDE200101ABC"
        surface="dark"
        size="sm"
        ariaLabel="Copiar RFC DDE200101ABC"
      />
    );
    expect(chipHtml).toContain('aria-label="Copiar RFC DDE200101ABC"');
    expect(chipHtml).toContain('DDE200101ABC');
  });

  it('[UX-AL-10] WizardStep1Identity evita alertas rojas antes de onBlur o longitud completa', () => {
    const queryClient = new QueryClient();
    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <WizardStep1Identity
          personType="FISICA"
          setPersonType={() => {}}
          name="A"
          setName={() => {}}
          rfc="GODE"
          setRfc={() => {}}
          codigoPostal="066"
          setCodigoPostal={() => {}}
          regimenFiscal="612 - Personas Físicas con Actividades Empresariales y Profesionales"
          setRegimenFiscal={() => {}}
          currentYear={2026}
          setCurrentYear={() => {}}
          currentPeriod={1}
          setCurrentPeriod={() => {}}
          isRfcValid={false}
          rfcModulo11={null}
          showModulo11Breakdown={false}
          setShowModulo11Breakdown={() => {}}
          setBypassRfcCheckDigit={() => {}}
          onClearModulo11Error={() => {}}
          xmlCandidates={[]}
          activeXmlRole={null}
          onXmlLoaded={() => {}}
          onSelectXmlCandidate={() => {}}
        />
      </QueryClientProvider>
    );

    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('aria-invalid="true"');

    const src = readView('src/components/onboarding/WizardStep1Identity.tsx', 'IdentidadEmpresa', 'PeriodoInicial');
    expect(src).toContain('const [touched, setTouched] = useState');
    expect(src).toContain('onBlur={() => setTouched');
    expect(src).toContain('if (nextCp.length === 5)');
  });

  it('[UX-AL-08 + UX-ME-06] Onboarding espera replaceFn antes de cerrar y Escape cancela confirmDiscard', () => {
    const hookSrc = readProjectFile('src/components/onboarding/useCompanyOnboardingWizard.ts');
    const modalSrc = readView('src/components/onboarding/CompanyOnboardingWizardModal.tsx', 'AsistenteDeAlta');

    expect(hookSrc.split('\n').length).toBeLessThanOrEqual(350);
    const onSuccessBlock = hookSrc.slice(hookSrc.indexOf('onSuccess:'), hookSrc.indexOf('onError:'));
    expect(onSuccessBlock).toContain('await onCompanyCreated(created.id, created);');
    expect(onSuccessBlock.indexOf('await onCompanyCreated(created.id, created);')).toBeLessThan(
      onSuccessBlock.indexOf('dialogRef.current?.close();')
    );

    expect(modalSrc).toContain('onCompanyCreated: (cid, comp) => handleWrappedCompanyCreated(cid, comp)');
    expect(modalSrc).toContain('if (confirmDiscard) {\n      setConfirmDiscard(false);\n      return;\n    }');
    expect(modalSrc).toContain('focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:outline-none');
  });

  it('[UX-ME-06 + UX-BA-01 + UX-BA-04 + UX-BA-05] Primitivos UI y router cumplen accesibilidad y estados de carga', () => {
    const iconDefaultHtml = renderToStaticMarkup(
      <IconButton ariaLabel="Cerrar modal" icon={<span>×</span>} />
    );
    const iconCustomHtml = renderToStaticMarkup(
      <IconButton ariaLabel="Cerrar modal" title="Atajo Esc" icon={<span>×</span>} />
    );
    expect(iconDefaultHtml).toContain('title="Cerrar modal"');
    expect(iconCustomHtml).toContain('title="Atajo Esc"');

    const searchDarkHtml = renderToStaticMarkup(
      <SearchInput value="" onChange={() => {}} surface="dark" hintKey="Ctrl K" />
    );
    expect(searchDarkHtml).toContain('bg-slate-800');
    expect(searchDarkHtml).toContain('Ctrl K');

    const menuDefaultHtml = renderToStaticMarkup(
      <DropdownMenu items={[{ id: 'a', label: 'Exportar', onSelect: () => {} }]} />
    );
    const menuCustomHtml = renderToStaticMarkup(
      <DropdownMenu
        popoverAriaLabel="Acciones de póliza"
        items={[{ id: 'a', label: 'Exportar', onSelect: () => {} }]}
      />
    );
    expect(menuDefaultHtml).toContain('aria-label="Opciones"');
    expect(menuCustomHtml).toContain('aria-label="Acciones de póliza"');

    const modalSrc = readProjectFile('src/components/ui/ModalShell.tsx');
    expect(modalSrc).toContain('enabled: allowLightDismiss && !deferClose');
    expect(modalSrc).toContain('if (wasOpenRef.current) {');

    const routerSrc = readView('src/router.tsx', 'routerShell.tsx#withOperationalRouteGuard');
    expect(routerSrc).toContain('<LoadingState title="Verificando permisos…"');
  });
});
