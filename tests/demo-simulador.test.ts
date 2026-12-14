import { test, expect } from 'bun:test';
import { seedPymeDemoOrg } from '../src/lib/sandbox/demo-seed-pyme';
import { seedResicoDemoOrg } from '../src/lib/sandbox/demo-seed-resico';
import { guestDemoApi as api } from '../src/lib/sandbox/guest-demo-api';
import { getGuestDemoState, resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';

test('La demo PyME y RESICO separa asientos, CFDI y conciliaciones por empresa',()=>{
  const createdAt='2026-03-07T00:00:00.000Z';
  const pyme=seedPymeDemoOrg(2026,3,createdAt);
  const resico=seedResicoDemoOrg(2026,3,createdAt);
  expect(pyme.company.id).not.toBe(resico.company.id);
  expect([pyme,resico].map(s=>[s.polizas.length,s.cfdis.length,s.bankLines.length,s.bankMatches.length]))
    .toEqual([[72,72,5,3],[48,48,2,2]]);
  for(const s of [pyme,resico]){
    expect([...s.polizas,...s.cfdis,...s.bankLines].every(x=>x.companyId===s.company.id)).toBe(true);
    for(const p of s.polizas){
      const delta=p.movements.reduce((d,m)=>d+Math.round(m.cargo*100)-Math.round(m.abono*100),0);
      expect(delta).toBe(0);
    }
  }
});

test('El auxiliar demo ordena periodos invertidos y conserva los saldos del cierre',async()=>{
  resetGuestDemoState();
  for(const c of getGuestDemoState().companies.slice(0,2)){
    const rep=await api.getReports(c.id,c.currentYear,3);
    const account=rep.trialBalance.find(a=>a.code==='102-01-001')!;
    const ledger=await api.getAccountLedger(c.id,account.id,c.currentYear,3,1);
    expect(ledger?.finalBalance).toBe(account.finalBalance);
    expect(ledger?.entries.length).toBeGreaterThan(0);
    expect(ledger).toEqual(await api.getAccountLedger(c.id,account.id,c.currentYear,1,3));
    expect(await api.getAccountLedger(c.id,'sin-cuenta')).toBeNull();
  }
});
