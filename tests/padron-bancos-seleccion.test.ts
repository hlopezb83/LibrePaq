import { buildFixedAssetDisposalPolizaPlan } from '../src/shared/engine/fixed-assets-disposal';
import { SAMPLE_ASSET } from './fiscal-bancos-datos';
import { describe, test, expect } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import { bankRegistry, withBankRegistry, type Registry } from '../src/lib/bank-registry';
import { availableAccounts, type SourceBank } from '../src/lib/librecarga/bancos';
import { bankEligible, bankRegistryEnabled, isBankAccount } from '../src/shared/bank-registry';
import { buildBankLinePolizaPlan } from '../src/shared/engine/bank-poliza-plan.engine';
import { findPossibleBankPaymentsForCxcCxp } from '../src/shared/engine/cxc-cxp-bank-match';
import type { BankStatementLine, CxcCxpDocumentRow } from '../src/shared/types';
import { useBancosTabState } from '../src/views/fiscal-bancos/useBancosTabState';
import { exercise } from './fiscal-bancos-transiciones';
import { fiscalClient } from './fiscal-bancos-escenarios';
import { closed, expense, mxn, primary, usd, registry } from './padron-bancos-add-datos';
import { inactiveRegistry } from './padron-fixture';

const company = mxn.companyId;
const source: SourceBank = { bank: 'BBVA', currency: 'MXN', last4: '0003', bankId: '00000000-0000-4000-8000-000000000003' };
const entry = { ...source, code: mxn.code, name: mxn.name, accountId: mxn.id, status: 'accredited' as const,
  generic: false, validFrom: '2026-10-05', validTo: '2026-10-20' };
const snapshot: Registry = { active: true, canManage: true, version: 3, accounts: [entry], sources: [source] };
const raw = [primary, { ...mxn, bankEligibility: undefined }, expense];
const hydrated = withBankRegistry(company, raw, snapshot);

describe('Control de bancos', () => {
  test('misma empresa, código, identidad de origen, vigencia y moneda obligatorios', () => {
    expect(withBankRegistry(company, raw, inactiveRegistry)).toBe(raw);
    expect(bankRegistryEnabled(raw)).toBe(false);
    expect(bankRegistryEnabled(hydrated)).toBe(true);
    expect(hydrated[2]?.bankEligibility).toBe('unverified');
    expect(isBankAccount(hydrated[2]!)).toBe(false);
    expect(availableAccounts(company, source, hydrated, [])).toEqual([hydrated[1]!]);
    expect(availableAccounts(company, { ...source, bankId: 'different' }, hydrated, [])).toEqual([]);
    expect(availableAccounts('otra', source, hydrated, [])).toEqual([]);
    expect(() => withBankRegistry('otra', raw, snapshot)).toThrow('otra empresa');
    expect(() => withBankRegistry(company, raw, { ...snapshot, accounts: [entry,entry] })).toThrow('repetidas');
    for (const override of [{ currency: 'USD' }, { code:'diff' }, { generic:true }, { last4:null },
      { validFrom:null }, { validTo:'2026-09-30' }, { status:'suspended' as const }]) {
      const accounts = withBankRegistry(company, raw, { ...snapshot, accounts: [{...entry,...override}] });
      expect(bankEligible(accounts[1]!)).toBe(false);
    }
    for (const day of ['2026-10-04','2026-10-21','2026-10-32','2026-02-30','']) expect(bankEligible(hydrated[1]!,day)).toBe(false);
    for (const day of ['2026-10-05','2026-10-20']) expect(bankEligible(hydrated[1]!,day)).toBe(true);
  });

  test('un error o respuesta incompleta no permite usar el catálogo histórico', async () => {
    const outcomes = [Response.json({}, { status: 403 }), Response.json({}), Response.json(snapshot)];
    const db = createClient('http://127.0.0.1:1','local-anon', {
      auth: { autoRefreshToken:false, persistSession:false },
      global: { fetch: Object.assign(async (_url: RequestInfo | URL, init?: RequestInit) => {
        expect(JSON.parse(String(init?.body))).toEqual({p_company:company,p_action:'list',p_payload:{}});
        return outcomes.shift()!;
      }, { preconnect() {} }) }
    });
    await expect(bankRegistry(company,undefined,db)).rejects.toThrow('verificar');
    await expect(bankRegistry(company,undefined,db)).rejects.toThrow('incompleta');
    expect(await bankRegistry(company,undefined,db)).toEqual(snapshot);
  });

  test('conciliación exige elegir incluso cuando sólo queda un banco disponible', () => {
    const params = {activeCompanyId:company,currentYear:2026,currentPeriod:10,accounts:hydrated,isPeriodLocked:false,enabled:true};
    const [state] = exercise(()=>useBancosTabState(params),[],fiscalClient());
    expect(state?.bankAccounts).toEqual([hydrated[1]!]);
    expect(state?.effectiveBankId).toBe('');
    const [next] = exercise(()=>useBancosTabState({...params,currentPeriod:11}),[],fiscalClient());
    expect(next?.bankAccounts).toEqual([]);
    const local = raw.map(a => ({ ...a, bankChoiceRequired: true }));
    const [choice] = exercise(()=>useBancosTabState({...params,accounts:local}),[],fiscalClient());
    expect(choice?.effectiveBankId).toBe('');
    expect(choice?.bankAccounts.map(a=>a.code)).toEqual([mxn.code]);
  });

  test('la baja sin cobro no necesita banco y la venta sí exige elegir un destino disponible', () => {
    const base = { accounts: registry, asset: SAMPLE_ASSET, fechaBaja: '2026-10-20', precioVenta: 10 };
    const run = (cuentaCobroCode?: string) => buildFixedAssetDisposalPolizaPlan({ ...base, cuentaCobroCode });
    expect(buildFixedAssetDisposalPolizaPlan({ ...base, precioVenta: 0 }).totalCobro).toBe(0);
    expect(run(mxn.code).movements[0]?.accountId).toBe(mxn.id);
    for (const code of [undefined, usd.code, closed.code, primary.code, expense.code]) {
      expect(() => run(code)).toThrow('banco vigente');
    }
  });

  test('ninguna sustitución de banco ni comisión o IVA supuestos desde el estado de cuenta', () => {
    const opts = {accounts:registry,accountId:mxn.id,cargoBanco:10,abonoBanco:0,referencia:'Q',descripcion:'Revisar',fecha:'2026-10-05'};
    for (const id of ['no existe', primary.id, usd.id, closed.id, expense.id]) {
      expect(()=>buildBankLinePolizaPlan({...opts,accountId:id})).toThrow();
    }
    expect(()=>buildBankLinePolizaPlan(opts)).toThrow('naturaleza');
    const reviewed = {...opts,counterAccountCode:expense.code,desglosarIva:false};
    expect(()=>buildBankLinePolizaPlan({...reviewed,fecha:'2026-11-01'})).toThrow('vigente');
    expect(buildBankLinePolizaPlan(reviewed).movements).toHaveLength(2);
  });
});

const document: CxcCxpDocumentRow = {cfdiId:'f',uuid:'doc',direction:'EMITIDO',rfc:'XAXX010101000',nombre:'Ficticia',
  serieFolio:'T',fecha:'2026-10-01',moneda:'MXN',tipoCambio:1,totalOriginalMxn:200,totalPagadoMxn:100,
  saldoInsolutoMxn:100,daysPast:1,bucket:'0_30',parcialidades:[]};
const line: BankStatementLine = { id:'b',companyId:company,accountId:mxn.id,fecha:'2026-10-02',ejercicio:2026,periodo:10,
  referencia:'ABONO',descripcion:'Transferencia',cargoBanco:0,abonoBanco:100,matchedMovementId:null,matchedPolizaFolio:null,currency:'MXN' };
test('cartera exige mismo saldo exacto en MXN y conserva indicios de texto por moneda', () => {
  const find = (l: Partial<BankStatementLine>, doc = document) =>
    findPossibleBankPaymentsForCxcCxp([doc],[{...line,...l}],'CXC').get('f')?.[0];
  expect(find({})?.matchReason).toBe('MONTO_EXACTO');
  for (const amount of [100.01,100.05,200]) expect(find({abonoBanco:amount})).toBeUndefined();
  expect(find({currency:'USD',descripcion:'Ficticia'})).toBeUndefined();
  expect(find({currency:undefined})).toBeUndefined();
  expect(find({cargoBanco:100})).toBeUndefined();
  expect(find({matchedMovementId:'vinculado'})).toBeUndefined();
  expect(find({},{...document,saldoInsolutoMxn:0})).toBeUndefined();
  const fx = {...document,moneda:'USD',tipoCambio:19};
  expect(find({currency:'USD'},fx)).toBeUndefined();
  expect(find({currency:'USD',descripcion:'Ficticia'},fx)?.matchReason).toBe('RFC_O_NOMBRE');
});
