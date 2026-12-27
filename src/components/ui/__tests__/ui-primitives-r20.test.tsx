import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { EmptyState, Kbd, SectionCard, TabBar } from '../index';

describe('Primitivos UI — Ronda 20 (flush, EmptyState dark, Kbd text-2xs, TabBar)', () => {
  it('SectionCard flush omite padding exterior y aplica borde inferior al header', () => {
    const flushHtml = renderToStaticMarkup(
      <SectionCard title="Tabla sin relleno" flush>
        <div>Contenido</div>
      </SectionCard>
    );
    expect(flushHtml).toContain('overflow-hidden');
    expect(flushHtml).toContain('border-b border-slate-200');
    expect(flushHtml).not.toContain('mt-4');

    const normalHtml = renderToStaticMarkup(
      <SectionCard title="Sección normal">
        <div>Contenido</div>
      </SectionCard>
    );
    expect(normalHtml).toContain('p-4 sm:p-5');
    expect(normalHtml).toContain('mt-4');
  });

  it('EmptyState surface="dark" renderiza variantes plain, card y dashed con contraste AA', () => {
    const darkEmptyPlain = renderToStaticMarkup(
      <EmptyState
        surface="dark"
        tone="slate"
        icon={<span>?</span>}
        title="Sin resultados"
        description="Intenta con otro término."
      />
    );
    expect(darkEmptyPlain).toContain('bg-slate-800 text-slate-200 border-slate-700');
    expect(darkEmptyPlain).toContain('text-white');
    expect(darkEmptyPlain).toContain('text-slate-300');

    const darkEmptyCard = renderToStaticMarkup(
      <EmptyState surface="dark" variant="card" title="Tarjeta oscura" />
    );
    expect(darkEmptyCard).toContain('bg-slate-900 rounded-2xl border border-slate-700');

    const darkEmptyDashed = renderToStaticMarkup(
      <EmptyState surface="dark" variant="dashed" title="Dashed oscura" />
    );
    expect(darkEmptyDashed).toContain('bg-slate-900/60 rounded-2xl border border-dashed border-slate-700');
  });

  it('Kbd usa text-2xs y TabBar usa transition-transform sin flash de color', () => {
    const kbdHtml = renderToStaticMarkup(<Kbd>Ctrl+K</Kbd>);
    expect(kbdHtml).toContain('text-2xs');
    expect(kbdHtml).not.toContain('text-[10px]');

    const tabHtml = renderToStaticMarkup(
      <TabBar
        tabs={[
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' }
        ]}
        activeId="a"
        onSelect={() => {}}
        idPrefix="t-"
        ariaLabel="Pestañas"
      />
    );
    expect(tabHtml).toContain('transition-transform duration-100');
    expect(tabHtml).not.toContain('transition-[color,background-color');
  });
});
