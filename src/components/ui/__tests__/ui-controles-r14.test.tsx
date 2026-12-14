import { describe, expect, it } from 'bun:test';
import type React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AlertBanner, Button, FormField, Input, KpiCard, RadioCard, SearchInput, SegmentedControl } from '../index';

describe('Ronda 14 — Ola 1: Hotfixes P0 y Endurecimiento de Primitivos UI', () => {
  it('RadioCard evita doble lectura enlazando aria-labelledby y aria-describedby sin anidar descripción en <label>', () => {
    const html = renderToStaticMarkup(
      <RadioCard
        name="catalog"
        value="sat"
        checked
        onChange={() => {}}
        label="Catálogo SAT Estándar"
        description="Incluye cuentas de mayor Anexo 24."
      />
    );
    const labelledBy = html.match(/aria-labelledby="([^"]+)"/)?.[1];
    const describedBy = html.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(labelledBy).toBeDefined();
    expect(describedBy).toBeDefined();
    expect(html).toContain(`<label id="${labelledBy}"`);
    expect(html).toContain(`<p id="${describedBy}"`);
    expect(html).not.toMatch(/<label[^>]*>(?:(?!<\/label>).)*Incluye cuentas de mayor/);
  });

  it('Button surface="dark", SegmentedControl fullWidth, KpiCard w-full y AlertBanner con IconButton', () => {
    const darkBtn = renderToStaticMarkup(
      <Button variant="primary" surface="dark">
        Acción oscura
      </Button>
    );
    expect(darkBtn).toContain('dark-focus-ring');
    expect(darkBtn).toContain('bg-blue-600');

    const segFull = renderToStaticMarkup(
      <SegmentedControl
        ariaLabel="Periodo"
        fullWidth
        value="mes"
        onChange={() => {}}
        options={[
          { id: 'mes', label: 'Mes' },
          { id: 'anio', label: 'Año' }
        ]}
      />
    );
    expect(segFull).toContain('grid grid-flow-col auto-cols-fr w-full');
    expect(segFull).not.toContain('inline-flex flex-wrap');

    const kpiBtn = renderToStaticMarkup(
      <KpiCard label="Total" value="$1,200.00" onClick={() => {}} />
    );
    expect(kpiBtn).toContain('<button type="button"');
    expect(kpiBtn).toContain('w-full ');

    const bannerHtml = renderToStaticMarkup(
      <AlertBanner tone="info" onDismiss={() => {}} dismissLabel="Cerrar alerta">
        Aviso
      </AlertBanner>
    );
    expect(bannerHtml).toContain('aria-label="Cerrar alerta"');
    expect(bannerHtml).toContain('min-h-[32px] min-w-[32px]');
  });

  it('FormControls restaura :focus-visible, marca * con aria-hidden y soporta Input ref y rightAddonInteractive', () => {
    const dummyRef = { current: null } as React.RefObject<HTMLInputElement | null>;
    const html = renderToStaticMarkup(
      <FormField label="Contraseña" htmlFor="pwd-test" required>
        <Input
          id="pwd-test"
          ref={dummyRef}
          rightAddonInteractive
          rightAddon={<button type="button">Ver</button>}
        />
      </FormField>
    );
    expect(html).toContain('aria-hidden="true">*</span>');
    expect(html).toContain('<button type="button">Ver</button>');
    expect(html).not.toContain('pointer-events-none right-3');
    expect(html).not.toContain('focus-visible:outline-none');
    expect(html).not.toContain('focus:outline-none');

    const searchHtml = renderToStaticMarkup(
      <SearchInput value="iva" onChange={() => {}} placeholder="Buscar concepto..." />
    );
    expect(searchHtml).toContain('<input type="search"');
    expect(searchHtml).toContain('placeholder="Buscar concepto..."');
    expect(searchHtml).toContain('aria-label="Buscar concepto..."');
    expect(searchHtml).toContain('autoComplete="off"');
    expect(searchHtml).toContain('spellCheck="false"');
  });
});
