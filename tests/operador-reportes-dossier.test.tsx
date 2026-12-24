import { expect, mock, test } from 'bun:test';
import { act } from 'react';
import { conPantalla, type Pantalla } from './piloto-dom';
import { company, current, operador, simulation } from './operador-reportes-datos';
import { DossierEntregablesTab } from '../src/views/reportes/DossierEntregablesTab';

function boton(p: Pantalla, text: string) {
  const button = [...p.root.querySelectorAll('button,[role="button"]')].find(b => b.textContent?.includes(text));
  if (!button) throw Error('Falta el control ' + text);
  return button;
}

const props = {
  mesNombre: 'Octubre', ejercicio: 2026, totals: { finalDeudor: 100 },
  incomeStatement: current.incomeStatement, balanceSheet: current.balanceSheet, onOpenDeliverablesModal() {}
};

test('Dossier del despacho abre las cinco vistas y descarga Excel y carpeta únicamente del periodo elegido', () =>
  operador(async ({ messages, reports, save, xlsx, guard }) => conPantalla(async p => {
    const abrir = mock((_: string | undefined) => {});
    await p.render(<DossierEntregablesTab {...props} onOpenDeliverablesModal={abrir} />);
    for (const label of ['Centro de Impresión','Balanza de Comprobación','Estado de Resultados','Balance General','Cédula Fiscal']) {
      await p.click(boton(p,label));
    }
    expect(abrir.mock.calls).toEqual([['DOSSIER'],['BALANZA'],['RESULTADOS'],['BALANCE'],['DIA17']]);
    await p.click(boton(p,'Libro Excel'));
    expect(reports).toHaveBeenCalledWith(company.id,2026,10);
    expect(xlsx).toHaveBeenCalledTimes(1);
    const args = xlsx.mock.calls[0]![0];
    expect(args.formatVerticalPct(1,2)).toBe('50.0%');
    expect(args.formatVerticalPct(1,0)).toBe('0.0%');
    await p.click(boton(p,'.zip'));
    expect(messages.error.mock.calls).toEqual([]);
    expect(messages.success).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[0]![0]).toContain('2026_P10.zip');
    expect(guard.mock.calls).toEqual([[company.id,2026],[company.id,2026]]);
    await p.render(<DossierEntregablesTab {...props} periodo={13} isReadOnlyClient incomeStatement={{ utilidadNeta: -1 }} />);
    expect(p.root.textContent).not.toContain('Balanza de Comprobación');
    expect(p.root.textContent).toContain('Pérdida Neta');
  })));

test('Dossier impide las descargas si el libro es simulado, falta Día 17 o cambió el ejercicio', () =>
  operador(async ({ messages, reports, fiscal, save, xlsx, guard }) => conPantalla(async p => {
    await p.render(<DossierEntregablesTab {...props}/>);
    reports.mockResolvedValue({ ...current, simulation });
    await p.click(boton(p,'Libro Excel'));
    await p.click(boton(p,'.zip'));
    expect(messages.error).toHaveBeenCalledTimes(2);
    reports.mockResolvedValue(current);
    fiscal.mockRejectedValueOnce(Error('Sin cédula'));
    await p.click(boton(p,'.zip'));
    guard.mockRejectedValueOnce(Error('Ejercicio reemplazado'));
    await p.click(boton(p,'Libro Excel'));
    expect(messages.error).toHaveBeenCalledTimes(4);
    expect(messages.success).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(xlsx).not.toHaveBeenCalled();
  })));

test('Cambiar de mes mientras se consulta el dossier descarta la descarga anterior', () =>
  operador(async ({ messages, reports, xlsx, guard }) => conPantalla(async p => {
    let resolver!: (result: typeof current) => void;
    reports.mockReturnValueOnce(new Promise(resolve => { resolver = resolve; }));
    await p.render(<DossierEntregablesTab {...props}/>);
    await p.click(boton(p,'Libro Excel'));
    expect(boton(p,'.zip').hasAttribute('disabled')).toBe(true);
    await p.render(<DossierEntregablesTab {...props} periodo={11} mesNombre="Noviembre"/>);
    await act(async () => { resolver(current); });
    expect(boton(p,'.zip').hasAttribute('disabled')).toBe(false);
    expect(guard).not.toHaveBeenCalled();
    expect(xlsx).not.toHaveBeenCalled();
    expect(messages.success).not.toHaveBeenCalled();
  })));
