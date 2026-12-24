import { expect, spyOn, test } from 'bun:test';
import { bankCatalog } from '../src/lib/librecarga/bancos';
import * as bank from '../src/lib/librecarga/bancos';
import * as context from '../src/context/CompanyContext';
import * as service from '../src/lib/librecarga/consultas';
import { canIncorporate, incorporateStatement, receivedLines, receivedStatements } from '../src/lib/librecarga/recepcion-bancaria';
import { Workspace } from '../src/views/LibreCargaView';
import { BancosYDeclaracion } from '../src/views/BancosYDeclaracion';
import { useVistaFiscal } from '../src/views/DiotBancosView';
import { RecepcionBancaria } from '../src/views/librecarga/RecepcionBancaria';
import { company } from './fiscal-bancos-escenarios';
import { render, screenState } from './fiscal-bancos-render';
import { ack, button, integrated, line, operate, original, scope, valid, verified, visible } from './recepcion-bancaria-datos';

test('Sólo el piloto presenta la pestaña de Estados bancarios del menú de integración',async()=>{
  const firm={...company,id:scope.company,currentYear:scope.year,currentPeriod:scope.month};
  const pilot:Awaited<ReturnType<typeof bankCatalog>> = {pilot:false,connected:true,authorized:false,paused:true,
    queued:12,failed:0,lastContactAt:null,receivedAt:null,suspended:false,accounts:[]};
  const session=spyOn(context,'useOptionalCompany').mockReturnValue({
    actorId:scope.actor,activeCompanyId:scope.company,effectiveCompanyRole:'CONTADOR',activeCompany:firm,
  } as ReturnType<typeof context.useCompany>);
  const connection=spyOn(service,'companyLink').mockResolvedValue({ active:true,company_id:scope.company,
    org_id:crypto.randomUUID(), rfc:firm.rfc, cutoff:'2026-01-01', linked_at:'2026-02-01', revoked_at:null });
  const posts=spyOn(service,'inbox').mockResolvedValue({rows:[],count:0});
  const catalog=spyOn(bank,'bankCatalog').mockResolvedValue(pilot);
  try{
    await operate(async(p,f)=>{
      await p.render(<Workspace company={firm} manage={false}/>);
      await visible(p,'Aún no hay contacto');
      expect(p.root.textContent).not.toContain('Estados bancarios');
      catalog.mockResolvedValue({...pilot,pilot:true});
      await p.click(button(p,'Actualizar'));
      await visible(p,'Estados bancarios');
      await p.click(button(p,'Estados bancarios'));
      await visible(p,'Sin equivalencia bancaria');
      expect(p.root.textContent).not.toContain('Revisar equivalencias');
      expect(f.calls).toHaveLength(1);
    });
  }finally{catalog.mockRestore();posts.mockRestore();connection.mockRestore();session.mockRestore();}
});

test('El despacho puede consultar originales en Bancos incluso sin cuentas o con el periodo cerrado',()=>{
  const model=screenState(useVistaFiscal);
  const view=(bank:boolean)=><BancosYDeclaracion {...model} currentYear={2026} currentPeriod={9} isPartnerPortal={false}
    safeActiveTab="CONCILIACION" permissions={{bank,review:false,legacy:false}} reviewActor={scope.actor}
    bankAccounts={[]} effectiveBankId="" isPeriodLocked isReadOnlyClient={false}/>;
  expect(render(view(true))).toContain('Consultar originales de LibreCarga sin elegir auxiliar');
  expect(render(view(false))).not.toContain('Consultar originales de LibreCarga sin elegir auxiliar');
});

test('Un retiro, cuenta ya incompleta, pólizas o cero movimientos no se confunden con una nueva incorporación',async()=>{
  await operate(async(p,f)=>{
    f.rows=[{...verified,status:'withdrawn',version:3},verified,original];
    await p.render(<RecepcionBancaria scope={scope}/>);
    await visible(p,'Retirado en LibreCarga');
    const refresh=async(row:unknown,expected:string)=>{
      f.rows=[row];await p.click(button(p,'Actualizar recepción'));await visible(p,expected);
      expect(p.root.textContent).not.toContain('Incorporar a conciliación');
    };
    await refresh({...valid,bank:null,last4:null},'Banco o terminación sin verificar');
    await refresh({...verified,hasMapping:true},'Revisa la moneda');
    await refresh({...valid,canImport:false},'Pide al contador acreditado');
    await refresh({...integrated,count:0},'Sin movimientos');
    expect(p.root.textContent).not.toContain('Contabilizado');
    expect(f.writes).toHaveLength(0);
  });
});

test('La bandeja rechaza respuestas ajenas, repetidas o fuera de mes y detalles de otra versión',async()=>{
  await operate(async(_,f)=>{
    const {signal}=new AbortController();
    for(const rows of [[{...verified,company:'otra'}],[{...verified,posted:2}],
      [verified,{...original,bankId:crypto.randomUUID()}],[verified,verified],[{...verified,to:'2026-08-31'}]]) {
      f.rows=rows;
      await expect(receivedStatements(scope,signal)).rejects.toThrow();
    }
    await expect(receivedStatements({...scope,month:13},signal)).rejects.toThrow();
    f.detail=[{...verified,version:3,lines:[line]}];
    await expect(receivedLines(scope,verified,signal)).rejects.toThrow('Actualiza');
    f.detail=[{...verified,count:2,lines:[line,line]}];
    await expect(receivedLines(scope,{...verified,count:2},signal)).rejects.toThrow('Actualiza');
    const stopped=new AbortController(); stopped.abort();
    await expect(receivedStatements(scope,stopped.signal)).rejects.toThrow();
  });
});

test('El detalle compartido permite recuperar la versión correcta y revisar las páginas sin perder movimientos',async()=>{
  await operate(async(p,f)=>{
    const current = {...verified,count:26};
    f.rows=[current];
    f.detail=[{...verified,version:1,lines:[line]}];
    await p.render(<RecepcionBancaria scope={scope}/>);
    await visible(p,'Ver movimientos');
    await p.click(button(p,'Ver movimientos'));
    await visible(p,'No se pudieron comprobar las líneas');
    const lines=Array.from({length:26},(_,i)=>({...line,id:crypto.randomUUID(),description:'Movimiento '+(i+1)}));
    f.detail=[{...current,lines}];
    await p.click(button(p,'Reintentar'));
    await visible(p,'Página 1 de 2');
    expect(button(p,'Anterior').disabled).toBe(true);
    expect(p.root.textContent).not.toContain('Movimiento 26');
    await p.click(button(p,'Siguiente'));
    expect(p.root.textContent).toContain('Movimiento 26');
    expect(button(p,'Siguiente').disabled).toBe(true);
    await p.click(button(p,'Anterior'));
    expect(p.root.textContent).toContain('Página 1 de 2');
    expect(f.writes).toHaveLength(0);
  });
});

test('El acuse debe confirmar el auxiliar, la empresa, la versión, la huella y el número de movimientos',async()=>{
  await operate(async(_,f)=>{
    for(const item of [integrated,original,verified,{...valid,canImport:false},{...valid,bank:null}]){
      expect(canIncorporate(item)).toBe(false);
      await expect(incorporateStatement(scope,item)).rejects.toThrow();
    }
    expect(f.writes).toHaveLength(0);
    for(const data of [{...ack,accountId:'otra'},{...ack,company:'otra'},{...ack,version:3},
      {...ack,support:'sha256:'+'0'.repeat(64)},{...ack,count:0}]){
      f.send=async()=>({data});
      await expect(incorporateStatement(scope,valid)).rejects.toThrow('Actualiza');
    }
  });
});
