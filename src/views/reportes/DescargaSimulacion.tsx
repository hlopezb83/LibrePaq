import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui';
import { downloadCsvFile } from '../../lib/formatters';
import { canReadExerciseReports } from '../../lib/rebuild-year';
import { loadExerciseReport } from '../../lib/rebuild-reports';
import { computeFinancialStatementsData } from '../../shared/engine/financial-reports.engine';
import type { FinancialStatementsResponse as Report } from '../../shared/types';

type Tab = 'BALANZA' | 'RESULTADOS' | 'BALANCE';
const stale = 'No se pudo verificar el libro y sus importes. Actualiza el libro y revisa el informe antes de descargarlo.';

export function resumenSimulado(data: Report, tab: Tab): Array<[string, number]> {
  const { incomeStatement: income, balanceSheet: balance } = data;
  if (tab === 'BALANZA') return [];
  return tab === 'RESULTADOS'
    ? [['Ingresos',income.totalIngresos],['Costos',income.totalCostos],['Utilidad bruta',income.utilidadBruta],
      ['Gastos',income.totalGastos],['Utilidad neta',income.utilidadNeta]]
    : [['Activo',balance.totalActivo],['Pasivo',balance.totalPasivo],['Capital base',balance.totalCapitalBase],
      ['Resultado del ejercicio',balance.utilidadEjercicio],['Pasivo más capital',balance.totalPasivoMasCapital]];
}

// Comparamos también el detalle. Dos libros pueden tener saldos iguales y cuentas distintas.
function contenido(data: Report) {
  return JSON.stringify([data.company.id, data.company.name, data.ejercicio, data.periodo,
    data.simulation?.book, data.simulation?.generation, data.simulation?.revision,
    data.trialBalance, data.totals, data.incomeStatement, data.balanceSheet, data.closingMovementsByAccountId]);
}

export async function descargarSimulacion(data: Report, tab: Tab, signal: AbortSignal) {
  const { company, ejercicio, periodo, simulation } = data;
  if (signal.aborted || !simulation || data.businessSegmentId || !canReadExerciseReports() ||
      !['BALANZA','RESULTADOS','BALANCE'].includes(tab)) throw Error(stale);
  const visible = contenido(data);
  // La consulta ordinaria puede recurrir al diario operativo. Aquí solo vale el libro solicitado.
  const fresh = await loadExerciseReport(company.id, ejercicio, periodo, simulation);
  if (signal.aborted) return;
  if (!fresh || fresh.simulation.book !== simulation.book || fresh.simulation.generation !== simulation.generation ||
      fresh.simulation.revision !== simulation.revision || !canReadExerciseReports()) throw Error(stale);
  const verified = {
    ...computeFinancialStatementsData(company, fresh.accounts, fresh.movements, ejercicio, periodo),
    simulation: fresh.simulation
  };
  if (visible !== contenido(verified) || visible !== contenido(data)) throw Error(stale);

  const { book, generation, revision } = fresh.simulation;
  const period = 'P' + String(periodo).padStart(2, '0');
  const scope = tab === 'RESULTADOS'
    ? (verified.incomeStatement.isPreCloseP13 ? 'Acumulado antes del cierre' : 'Acumulado del ejercicio')
    : tab === 'BALANZA' ? 'Movimientos del periodo' : 'Saldos al cierre del periodo';
  const headers = ['Entorno','Informe','Alcance','Empresa','ID de empresa','Ejercicio','Periodo','Moneda','Libro','Generación','Revisión'];
  const prefix = ['LABORATORIO · SIMULACIÓN · Solo revisión',tab,scope,company.name,company.id,
    ejercicio,period,'MXN',book,generation,revision ?? 'Sin revisión informada'];
  const rows: (string | number)[][] = [];
  if (tab === 'BALANZA') {
    headers.push('Código','Cuenta','Saldo inicial','Cargos','Abonos','Saldo final');
    for (const a of verified.trialBalance) {
      rows.push([...prefix,a.code,a.name,a.initialBalanceComputed,a.periodCharges,a.periodCredits,a.finalBalance]);
    }
    rows.push([...prefix,'','Movimientos del periodo','',verified.totals.totalCargos,verified.totals.totalAbonos,'']);
  } else {
    headers.push('Concepto','Importe');
    for (const [label, amount] of resumenSimulado(verified,tab)) rows.push([...prefix,label,amount]);
  }
  if (rows.some(row => row.some(cell => typeof cell === 'number' && !Number.isFinite(cell)))) throw Error(stale);
  // El nombre solo usa literales y campos numéricos o UUID ya verificados. El formateador
  // escapa las comillas y neutraliza fórmulas en textos sin alterar los importes negativos.
  const name = ['LABORATORIO','SIMULACION',tab,ejercicio,period,'MXN','G'+generation,'R'+(revision ?? 'ND'),book];
  downloadCsvFile(name.join('_')+'.csv', headers, rows);
}

export function DescargaSimulacion({ data, tab }: { data: Report; tab: Tab }) {
  const pending = useRef<AbortController | null>(null);
  const [state,setState] = useState<'idle' | 'checking' | 'error' | 'done'>('idle');
  useLayoutEffect(() => {
    setState('idle');
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [data,tab]);
  async function save() {
    if (pending.current) return;
    const operation = new AbortController();
    pending.current = operation;
    setState('checking');
    try {
      await descargarSimulacion(data, tab, operation.signal);
      if (!operation.signal.aborted) setState('done');
    } catch {
      if (!operation.signal.aborted) setState('error');
    } finally {
      if (pending.current === operation) pending.current = null;
    }
  }
  return <>
    <Button variant="export-outline" loading={state === 'checking'} onClick={() => void save()}>
      {state === 'checking' ? 'Verificando libro…' : 'Descargar CSV de simulación'}
    </Button>
    {state === 'error' && <p role="alert" className="basis-full text-sm text-red-800">{stale}</p>}
    {state === 'done' && <p role="status" className="basis-full text-sm">Descarga iniciada con el libro verificado.</p>}
  </>;
}
