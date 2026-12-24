import { expect, spyOn, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { supabaseReportsAndDashboard as reports } from '../src/lib/supabase/supabase-reports-dashboard';
import * as version from '../src/lib/rebuild-year';
import * as format from '../src/lib/formatters';
import { EstadoDeReportes } from '../src/views/EstadoDeReportes';
import { descargarSimulacion } from '../src/views/reportes/DescargaSimulacion';
import { withLocalQueries } from './supabase-lecturas-locales';
import { readExerciseReport } from '../src/lib/supabase/supabase-reports-version';

const co = 'empresa-laboratorio';
const company = { id:co, name:'Laboratorio', current_year:2026, current_period:10 };
const preview = { activeExercise:true } as const;
test('La balanza solo acepta nominales con moneda y conversión verificables por partida',()=>{
  const data=sample();
  const fx={moneda:'USD',tipo_cambio:'12.335',cargo_me:'1.00',abono_me:'0'};
  const read=(patch:object)=>readExerciseReport({...data,movements:[{...data.movements[0],...patch},...data.movements.slice(1)]},co,2026);
  expect(read(fx).movements[0]?.cargo).toBe(12.34);
  for(const change of [{moneda:undefined},{tipo_cambio:'0'},{cargo_me:'0.99'},{abono_me:'2'},{cargo_me:undefined},
    {tipo_cambio:'abc'},{cargo_me:'0.0001'},{moneda:'EUR'}]) expect(()=>read({...fx,...change})).toThrow();
});
function sample(generation = 1) {
  const parent = { id:crypto.randomUUID(), company_id:co, code:'102-01-000', name:'Bancos',
    parent_code:null, nature:'DEUDORA', type:'ACTIVO', level:2, is_affectable:false,
    sat_group_code:'102.01', currency:'MXN', initial_balance:'0' };
  const bank = { ...parent, id:crypto.randomUUID(), code:'102-01-001', name:generation ? 'Banco nuevo' : 'Banco anterior',
    parent_code:parent.code, level:3, is_affectable:true, currency:'USD', initial_balance:'100.11' };
  const income = { ...parent, id:crypto.randomUUID(), code:'401-01-001', name:'Ingreso',
    nature:'ACREEDORA', type:'INGRESOS', sat_group_code:'401.01', is_affectable:true };
  const equity = { ...income, id:crypto.randomUUID(), code:'301-01-001', name:'Capital',
    type:'CAPITAL', sat_group_code:'301.01', initial_balance:'100.11' };
  const movements = Array.from({ length:13 },(_,index) => {
    const periodo = index + 1;
    const polizas = { company_id:co, ejercicio:2026, periodo, origin:periodo === 13 ? 'CIERRE_ANUAL' : 'MANUAL' };
    const poliza_id = 'pol-' + periodo;
    return [
      { source:'dr-' + periodo, account_id:bank.id, poliza_id, polizas, cargo:'12.34', abono:'0.00' },
      { source:'cr-' + periodo, account_id:income.id, poliza_id, polizas, cargo:'0.00', abono:'12.34' }
    ];
  }).flat();
  return { company:co, year:2026, book:crypto.randomUUID(), simulation:true, active:true,
    generation, accounts:[parent,bank,income,equity], movements };
}

test('El lector mantiene las fechas bancarias y exige una sola fecha válida por póliza y periodo',()=>{
  const data=sample();
  const read=(a:object,b:object=a,index=0)=>readExerciseReport({...data,movements:data.movements.map((m,i)=>
    i===index || i===index+1?{...m,polizas:{...m.polizas,...(i===index?a:b)}}:m)},co,2026);
  for(const origin of ['FONDOS_RECIBIDOS','FONDOS_ENTREGADOS','TRASPASO_PROPIO','COMISION_BANCARIA']) {
    const row={fecha:'2026-01-31',origin};
    expect(read(row).movements[0]?.polizas.fecha).toBe(row.fecha);
    expect(()=>read(row,{origin})).toThrow();
    expect(()=>read(row,{...row,fecha:'2026-01-30'})).toThrow();
  }
  for(const fecha of ['2027-01-31','2026-02-01','2026-01-32','2026-01-01T01:00:00Z',null]){
    expect(()=>read({fecha})).toThrow();
  }
  expect(()=>read({fecha:'2026-02-29'},{fecha:'2026-02-29'},2)).toThrow();
  const closing={fecha:'2026-12-31'};
  expect(read(closing,closing,24).movements[24]?.polizas.fecha).toBe(closing.fecha);
  expect(()=>read({fecha:'2026-12-30'},{fecha:'2026-12-30'},24)).toThrow();
  expect(()=>read({extra:true})).toThrow();
});

async function local(enabled: boolean, respond: () => Response, work: (paths:string[]) => Promise<void>,
  pin?: { book:string; generation:number }) {
  const gate = spyOn(version,'canReadExerciseReports').mockReturnValue(enabled);
  const paths:string[] = [];
  let first = true;
  try {
    await withLocalQueries((url,init) => {
      const path = url.pathname.replace('/rest/v1/','');
      paths.push(path);
      if (path === 'companies') return Response.json([company]);
      if (path === 'rpc/exercise_ledger') {
        expect(JSON.parse(String(init?.body))).toEqual({ p_company:co, p_year:2026,
          ...(!first && pin ? {p_book:pin.book,p_generation:pin.generation} : {}) });
        first = false;
        return respond();
      }
      if (path === 'accounts') return Response.json([{ ...sample().accounts[1], id:'operativa' }]);
      if (path === 'rpc/get_company_movement_summary_rpc') return Response.json([]);
      if (path === 'rpc/bank_registry') return Response.json({active:false, canManage:false,version:0,accounts:[],sources:[]});
      throw Error('Consulta inesperada ' + path);
    }, () => work(paths));
  } finally { gate.mockRestore(); }
}

test('Los 13 periodos usan una sola generación por lectura, incluso en USD y cierre',async () => {
  const ledger = sample();
  await local(true, () => Response.json(ledger), async paths => {
    for (let period = 1; period <= 13; period++) {
      const result = await reports.getReports(co,2026,period,preview);
      expect(result.simulation).toEqual({ book:ledger.book,generation:1 });
      expect(result.totals.totalCargos).toBe(12.34);
      expect(result.totals.totalAbonos).toBe(12.34);
      const bank = result.trialBalance.find(a => a.code === '102-01-001');
      expect(bank?.id).toBe(ledger.accounts[1]!.id);
      expect(bank?.currency).toBe('USD');
      expect(bank?.initialBalanceComputed).toBe((10011 + 1234 * (period - 1))/100);
      expect(bank?.finalBalance).toBe((10011 + 1234 * period)/100);
      expect(result.trialBalance.find(a => a.code === '102-01-000')?.finalBalance).toBe(bank?.finalBalance);
      expect(result.balanceSheet.totalActivo).toBe(bank!.finalBalance);
      expect(result.incomeStatement.totalIngresos).toBe(1234 * Math.min(period,12)/100);
      expect(paths.splice(0)).toEqual(['companies','rpc/exercise_ledger']);
    }
    const adjusted = await reports.getReports(co,2026,13,{ ...preview,ignoreCierreAnual:true });
    expect(adjusted.totals.totalCargos).toBe(0);
    expect(adjusted.totals.initialDeudor).toBe(248.19);
  });
});

test('Al cambiar el libro con el mismo código, la pantalla cambia de identidad y conserva la marca de simulación',async () => {
  let ledger = sample(0);
  await local(true, () => Response.json(ledger), async paths => {
    const first = await reports.getReports(co,undefined,undefined,preview);
    expect(first.periodo).toBe(10);
    expect(first.simulation?.generation).toBe(0);
    ledger = sample();
    const next = await reports.getReports(co,2026,10,preview);
    expect(next.simulation?.generation).toBe(1);
    expect(next.trialBalance.some(a => first.trialBalance.some(b => b.id === a.id))).toBe(false);
    for (const safeActiveTab of ['BALANZA','RESULTADOS','BALANCE']) {
      const markup = renderToStaticMarkup(createElement(EstadoDeReportes,
        { data:next,safeActiveTab } as Parameters<typeof EstadoDeReportes>[0]));
      expect(markup).toContain('Simulación');
      expect(markup).toContain(ledger.book.slice(0,8));
      expect(markup).not.toContain('Banco anterior');
      expect(markup).not.toContain('Exportar');
      expect(markup).toContain('Descargar CSV de simulación');
      const restricted = renderToStaticMarkup(createElement(EstadoDeReportes,
        {data:next,safeActiveTab,isReadOnlyClient:true} as Parameters<typeof EstadoDeReportes>[0]));
      expect(restricted).not.toContain('Descargar');
      expect(restricted).not.toContain(ledger.book);
      if (safeActiveTab === 'BALANZA') expect(markup).toContain('Banco nuevo');
    }
    expect(paths).toEqual(['companies','rpc/exercise_ledger','companies','rpc/exercise_ledger']);
  });
});

test('Cada CSV simulado relee únicamente el libro solicitado y conserva el alcance y la moneda del informe',async () => {
  const download = spyOn(format,'downloadCsvFile').mockImplementation(()=>{});
  try {
    for (const period of [1,10,13]) {
      const ledger = {...sample(period === 1 ? 0 : 3),revision:8};
      await local(true,()=>Response.json(ledger),async paths => {
        const report = await reports.getReports(co,2026,period,preview);
        for (const tab of ['BALANZA','RESULTADOS','BALANCE'] as const) {
          await descargarSimulacion(report,tab,new AbortController().signal);
          const [filename,headers,rows] = download.mock.calls.at(-1)!;
          const p = 'P'+String(period).padStart(2,'0');
          expect(filename).toBe(['LABORATORIO','SIMULACION',tab,2026,p,'MXN','G'+ledger.generation,'R8',ledger.book].join('_')+'.csv');
          for (const row of rows) {
            expect(row).toHaveLength(headers.length);
            expect(row[0]).toContain('LABORATORIO');
            expect(row[1]).toBe(tab);
            expect(row.slice(3,11)).toEqual([company.name,co,2026,p,'MXN',ledger.book,ledger.generation,8]);
          }
          if (tab === 'BALANZA') {
            expect(rows).toHaveLength(report.trialBalance.length+1);
            expect(rows.at(-1)?.slice(-4)).toEqual(['',12.34,12.34,'']);
          } else if (tab === 'RESULTADOS') {
            expect(rows.at(-1)?.slice(-2)).toEqual(['Utilidad neta',report.incomeStatement.utilidadNeta]);
            if (period === 13) expect(rows[0]?.[2]).toContain('antes del cierre');
          } else {
            expect(rows[0]?.slice(-2)).toEqual(['Activo',report.balanceSheet.totalActivo]);
          }
        }
        expect(paths).toEqual(['companies',...Array(4).fill('rpc/exercise_ledger')]);
      },ledger);
    }
    expect(download).toHaveBeenCalledTimes(9);
  } finally { download.mockRestore(); }
});

test('Descargas obsoletas, revocadas y sin libro no generan archivos ni recurren al diario operativo',async () => {
  const ledger = {...sample(),revision:8};
  const download = spyOn(format,'downloadCsvFile').mockImplementation(()=>{});
  let response = Response.json(ledger);
  try {
    await local(true,()=>response,async paths => {
      const report = await reports.getReports(co,2026,10,preview);
      const send = () => descargarSimulacion(report,'RESULTADOS',new AbortController().signal);
      const changed = structuredClone(ledger);
      changed.movements[0]!.cargo='91.23';
      const failures = [
        Response.json({code:'42501',message:'interno'}, {status:403}),
        Response.json({code:'40001',message:'conflicto'}, {status:409}),
        ...[null,{...ledger,book:crypto.randomUUID()},{...ledger,generation:2},{...ledger,revision:9},
          {...ledger,revision:undefined},{...ledger,company:'otra'},{...ledger,year:2027},
          {...ledger,active:false},{...ledger,simulation:false},changed].map(value=>Response.json(value))
      ];
      for (response of failures) await expect(send()).rejects.toThrow();
      expect(paths).toEqual(['companies',...Array(1+failures.length).fill('rpc/exercise_ledger')]);
      response = Response.json(ledger);
      const controller = new AbortController();
      const pending = descargarSimulacion(report,'BALANCE',controller.signal);
      controller.abort();
      await pending;
      await expect(descargarSimulacion({...report,simulation:undefined},'BALANCE',new AbortController().signal)).rejects.toThrow();
      expect(download).not.toHaveBeenCalled();
    },ledger);
  } finally { download.mockRestore(); }
});

test('Sin piloto, sin opción, en tablero o con NULL explícito se usa íntegramente el lector operativo', async () => {
  for (const scenario of ['disabled','explicit-null','ordinary','dashboard']) {
    await local(scenario !== 'disabled', () => Response.json(null), async paths => {
      const result = await reports.getReports(co,2026,10,scenario === 'ordinary' ? undefined : preview,
        scenario === 'dashboard' ? {} : undefined);
      expect(result.simulation).toBeUndefined();
      expect(result.trialBalance[0]?.id).toBe('operativa');
      expect(paths.includes('rpc/exercise_ledger')).toBe(scenario === 'explicit-null');
      expect(paths).toContain('rpc/get_company_movement_summary_rpc');
      expect(paths).toContain('rpc/bank_registry');
    });
  }
});

test('Permisos, generación vencida y respuestas incoherentes no autorizan volver a tablas operativas',async () => {
  const a = sample();
  const line = a.movements[0]!;
  const failures = [
    Response.json({code:'42501',message:'autorización'}, {status:403}),
    Response.json({code:'40001',message:'conflicto'}, {status:409}),
    ...[{...a,company:'otra'}, {...a,year:2025}, {...a,active:false}, {...a,simulation:false},
      {...a,generation:-1}, {...a,accounts:[...a.accounts,a.accounts[1]]},
      {...a,accounts:a.accounts.map(row => ({...row,initial_balance:null}))},
      {...a,movements:[line,line]}, {...a,movements:[{...line,account_id:sample(0).accounts[1]!.id}]},
      {...a,movements:[{...line,cargo:'10.999'}]}, {...a,movements:[{...line,cargo:'abc'}]},
      {...a,movements:[{...line,cargo:'9999999999999999.99'}]},
      {...a,movements:[{...line,polizas:{...line.polizas,periodo:14}}]},
      {...a,movements:[{...line,polizas:{...line.polizas,ejercicio:2027}}]},
      {...a,movements:[{...line,generation:0}]}
    ].map(value => Response.json(value))
  ];
  for (const response of failures) {
    await local(true, () => response, async paths => {
      await expect(reports.getReports(co,2026,10,preview)).rejects.toThrow();
      expect(paths).toEqual(['companies','rpc/exercise_ledger']);
    });
  }
});
