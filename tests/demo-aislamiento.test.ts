import { test, expect, beforeEach, afterEach } from 'bun:test';
import { guestDemoApi as api } from '../src/lib/sandbox/guest-demo-api';
import { getGuestDemoState, resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';

beforeEach(resetGuestDemoState);
afterEach(resetGuestDemoState);

const missing='empresa-inexistente';
test('La demo rechaza consultas con un identificador ajeno al directorio',async()=>{
  await expect(api.getReports(missing)).rejects.toThrow('Empresa demo no encontrada');
});
test('La demo rechaza un cambio de periodo huérfano y conserva la primera empresa',async()=>{
  const s=getGuestDemoState();
  const initial=structuredClone(s.companies);
  await expect(api.updateCompanyPeriod(missing,2015,2)).rejects.toThrow('Empresa demo no encontrada');
  expect(s.companies).toEqual(initial);
});
test('La demo rechaza un cierre anual huérfano y conserva las pólizas',async()=>{
  const s=getGuestDemoState();
  const size=s.polizas.length;
  await expect(api.closeYearPoliza(missing,true)).rejects.toThrow('Empresa demo no encontrada');
  expect(s.polizas).toHaveLength(size);
});

test('Una pérdida con el mismo id en dos empresas demo conserva ambos historiales',async()=>{
  const [a,b]=getGuestDemoState().companies;
  const loss={id:'comun',lossYear:2022,originalAmount:200.56,appliedAmount:100.03,remainingAmount:100.53};
  const first=await api.upsertFiscalLoss(a!.id,loss);
  await api.upsertFiscalLoss(b!.id,{...loss,originalAmount:100.03,remainingAmount:0});
  expect(await api.listFiscalLosses(a!.id)).toEqual(first);
  expect(await api.deleteFiscalLoss(b!.id,loss.id)).toEqual([]);
  expect(await api.listFiscalLosses(a!.id)).toEqual(first);
});

test('Respaldo, cuentas, catálogo y depreciación rechazan una empresa ausente sin modificar datos', async()=>{
  const c=getGuestDemoState().companies[0]!;
  const before=await api.exportCompanyBackup(c.id);
  await expect(api.exportCompanyBackup(missing)).rejects.toThrow('Empresa demo no encontrada');
  await expect(api.generateDepreciationPoliza(missing)).rejects.toThrow('Empresa demo no encontrada');
  await expect(api.getSegmentFinancialStatements(missing,c.currentYear,3,'x')).rejects.toThrow('Empresa demo no encontrada');
  await expect(api.replaceCompanyCatalog(missing,[])).rejects.toThrow('Empresa demo no encontrada');
  await expect(api.updateCompany(c.id,{id:missing})).rejects.toThrow('identificador');
  expect(await api.updateCompany(c.id,{name:'Actualizada'})).toMatchObject({id:c.id,name:'Actualizada'});
  expect((await api.exportCompanyBackup(c.id)).accounts).toEqual(before.accounts);
});
