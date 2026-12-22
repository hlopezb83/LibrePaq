import { test, expect } from 'bun:test';
import { resolveMatchingAccountingRule } from '../src/shared/engine/auto-poliza-rule-matching';
import type { AccountingRuleRecord } from '../src/shared/types/accounting-rules.types';
import { accountingRuleRecord } from '../src/shared/backup-settings';
import { enrichBackupSupabaseCfdi } from '../src/lib/supabase/supabase-backup-enrichment';
import { mapSupabaseCfdi } from '../src/lib/supabase/supabase-cfdi';

const rule: AccountingRuleRecord = {
  id:'r',companyId:'c',name:'Transporte',direction:'ANY',isActive:true,matchKeyword:'Flete',
  matchRfc:null,matchUsoCfdi:null,matchClaveProdServ:null,operationAccountCode:'601',
  counterAccountCode:null,priority:10,deductiblePct:100,autoLearned:false,createdAt:'2026',updatedAt:'2026',
};
const cfdi = { emisorRfc:'AAA010101AAA',receptorRfc:'BBB010101BBB',claveProdServ:'',usoCfdi:'G03',
  conceptoPrincipal:'Servicio de FLETE nacional' };

test('Las reglas sin dirección específica conservan sus condiciones y estado en el respaldo', () => {
  const parsed = accountingRuleRecord.parse(rule);
  for (const direction of ['EMITIDO','RECIBIDO'] as const) {
    const doc = { ...cfdi,direction };
    expect(resolveMatchingAccountingRule(doc,[parsed])?.id).toBe('r');
    expect(resolveMatchingAccountingRule(doc,[{ ...parsed, isActive:false }])).toBeNull();
    expect(resolveMatchingAccountingRule(doc,[{ ...parsed, matchKeyword:'otro' }])).toBeNull();
    expect(resolveMatchingAccountingRule(doc,[{ ...parsed, matchRfc:'XXX' }])).toBeNull();
    expect(resolveMatchingAccountingRule(doc,[{ ...parsed, matchKeyword:null }])).toBeNull();
  }
});

test('Las columnas fiscales auxiliares no se suman al IVA y no incluyen datos ajenos', () => {
  const raw = {
    id:'cfdi',company_id:'c',fecha:'2026-10-01',iva_trasladado:32,base_iva_0:0,
    iva_16:32,base_iva_16:200,ieps_trasladado:12.50,sat_es_cancelable:'Sí',
    tax_breakdown_json:{ original:true },valor_extra:'fuera',
  };
  const doc = enrichBackupSupabaseCfdi(mapSupabaseCfdi(raw),raw);
  expect(doc.fiscalColumns).toMatchObject({ iva_16:32,base_iva_16:200,ieps_trasladado:12.50,
    sat_es_cancelable:'Sí',tax_breakdown_json:{original:true} });
  expect(Object.keys(doc.fiscalColumns!)).toHaveLength(13);
  expect(doc.fiscalColumns).not.toHaveProperty('valor_extra');
  expect(doc.ivaTrasladado).toBe(32);
});
