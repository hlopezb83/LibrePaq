import {expect,spyOn,test} from 'bun:test';
import {renderToStaticMarkup} from 'react-dom/server';
import {accessOptions,changeAccess,loadAccessView,openingGrant,readAccessView,type AccessView} from '../src/lib/rebuild-next-access';
import {MesaPermisos} from '../src/views/reconstruccion/PermisosApertura';
import {withLocalQueries} from './supabase-lecturas-locales';
import * as pilot from '../src/lib/rebuild-year';

const id=()=>crypto.randomUUID(),book=id(),owner=id(),assistant=id(),reviewer=id(),digest='c'.repeat(64);
const scope={company:'lab',year:2028,owner};
const holder={actor:owner,label:'Titular del despacho',owner:true,canReview:true,eligible:true,permission:'none' as const};
const aux={...holder,actor:assistant,owner:false,canReview:false,label:'aux@example.test'};
const accountant={...aux,actor:reviewer,canReview:true,label:'contador@example.test'};
const state:AccessView={...scope,simulation:true,generation:1,revision:0,book,closed:false,digest,members:[holder,aux,accountant],history:[]};
const change={actor:owner,permission:'review' as const,reason:'Apertura de libro anual de prueba',verified:true};

test('Titular sin permiso anual, roles del despacho y cierre sin accesos heredados',()=>{
  expect(readAccessView(state,scope)).toEqual(state);
  expect(accessOptions(state,holder)).toEqual(['review']);
  expect(accessOptions(state,{...holder,permission:'review'})).toEqual([]);
  expect(accessOptions(state,aux)).toEqual(['read','prepare']);
  expect(accessOptions(state,accountant)).toEqual(['read','prepare','review']);
  expect(accessOptions({...state,closed:true},accountant)).toEqual(['read']);
  expect(accessOptions(state,{...accountant,eligible:false,permission:'review'})).toEqual(['none']);
  const html=renderToStaticMarkup(<MesaPermisos x={state} send={()=>{throw Error();}}/>);
  expect(html).toContain('Titular del despacho');
  expect(html).toContain('Sin acceso');
  expect(html).toContain('2028');
  expect(html).not.toContain('Confirmar permiso');
});
test('Rechaza otra empresa, otro año, otro titular o una bitácora de acceso inconsistente',()=>{
  for(const patch of [{company:'ajena'},{year:2029},{owner:id()},{simulation:false},{revision:2},
    {members:[aux,accountant]},{members:[holder,holder]},{members:[holder,aux,aux]}]){
    expect(()=>readAccessView({...state,...patch},scope)).toThrow();
  }
});
test('La pantalla de permisos funciona sin consultar el diario ni escribir hasta recibir confirmación',async()=>{
  const enabled=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  const actions:string[]=[];
  try{
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_next_access');
      const {p_company,p_year,p_action,p_data}=JSON.parse(String(init?.body));
      expect(p_company).toBe(scope.company);expect(p_year).toBe(scope.year);actions.push(p_action);
      if(p_action==='status')return Response.json({...scope,simulation:true,authorized:false});
      if(p_action==='list')return Response.json(state);
      expect(p_action).toBe('set');
      expect(p_data).toEqual({...change,book,generation:1,revision:0,digest,request:p_data.request});
      return Response.json({...scope,simulation:true,generation:1,book,closed:false,revision:1,previous:'none',
        actor:owner,permission:'review',request:p_data.request});
    },async()=>{
      expect(await openingGrant(scope)).toBeFalse();
      const view=await loadAccessView(scope);
      expect(view).toEqual(state);
      for(const patch of [{actor:assistant},{actor:id()},{reason:'corto'},{verified:false},
        {permission:'none' as const},{permission:'prepare' as const}]){
        await expect(changeAccess(view!,{...change,...patch})).rejects.toThrow();
      }
      expect((await changeAccess(view!,change)).actor).toBe(owner);
      expect(actions).toEqual(['status','list','set']);
    });
  }finally{enabled.mockRestore();}
});

test('La bitácora conserva el nombre de la firma y distingue una baja de acreditación',()=>{
  const at='2028-01-02T12:00:00Z';
  const grant={revision:1,signedBy:owner,actor:assistant,label:'anterior@example.test',expired:false,previous:'none',
    permission:'prepare',reason:change.reason,request:id(),at};
  const expiry={...grant,revision:2,signedBy:null,expired:true,previous:'prepare',permission:'none',request:id()};
  const x=readAccessView({...state,revision:2,history:[expiry,grant]},scope);
  const html=renderToStaticMarkup(<MesaPermisos x={x} send={()=>{throw Error();}}/>);
  expect(html).toContain('anterior@example.test');
  expect(html).toContain('Retiro automático');
  expect(html).toContain('Decisión del titular');
  for(const patch of [{signedBy:owner},{actor:owner},{permission:'read'},{expired:false}]){
    expect(()=>readAccessView({...x,history:[{...expiry,...patch},grant]},scope)).toThrow();
  }
});
test('Los conflictos de firma o de autorización exigen nueva revisión sin repetir cambios',async()=>{
  const enabled=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  try{
    for(const code of ['55P03','40001']){
      let calls=0;
      await withLocalQueries(()=>{
        calls++;
        return Response.json({code,message:'detalle interno'},{status:409});
      },async()=>{
        await expect(changeAccess(state,change)).rejects.toThrow(code==='55P03'?'otra revisión':'Cambió el libro');
        expect(calls).toBe(1);
      });
    }
  }finally{enabled.mockRestore();}
});
