import { expect, spyOn, test } from 'bun:test';
import * as React from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import * as cloud from '../src/lib/supabase';
import * as demo from '../src/lib/sandbox/guest-demo-mode';
import * as api from '../src/lib/api/api-helpers';
import { manageFiscalTeam } from '../src/lib/fiscal-dossier';
import { PermisosExpediente } from '../src/views/ajustes/PermisosExpediente';
import { Button, SectionCard } from '../src/components/ui';
import { controls } from './fiscal-bancos-elementos';
import { withLocalQueries } from './supabase-lecturas-locales';

const company={id:'ejemplo',name:'Mi empresa',rfc:'AAA010101AAA'};
const employee={id:'uno',userId:'u1',email:'aux@example.test',status:'ACTIVO' as const};
const change={id:employee.id,userId:employee.userId,allow:false};

test('El acceso local lleva el cliente y la identidad exacta. La demo queda fuera.',async()=>{
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(false);
  const guest=spyOn(demo,'isGuestDemoMode').mockReturnValue(true);
  const result={verified:true,members:[]};
  const call=spyOn(api,'fetchWithTimeout').mockResolvedValue(Response.json(result));
  try {
    await expect(manageFiscalTeam(company.id)).rejects.toThrow('demo');
    expect(call).not.toHaveBeenCalled();
    guest.mockReturnValue(false);
    expect(await manageFiscalTeam(company.id,change)).toEqual(result);
    const [path,options]=call.mock.calls[0]!;
    expect(path).toBe('/api/fiscal-dossier-team');
    expect(JSON.parse(String(options?.body))).toEqual({companyId:company.id,change});
  } finally { call.mockRestore(); guest.mockRestore(); active.mockRestore(); }
});

test('El titular ve el RFC, consulta, concede y retira. Un error oculta el estado anterior.',async()=>{
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const guest=spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  const slots:unknown[]=[];
  function draw(members=[employee]) {
    let index=0;
    const state=spyOn(React,'useState').mockImplementation(((value:unknown)=>{
      const i=index++;
      if (!(i in slots)) slots[i]=value;
      return [slots[i],(next:unknown)=>{slots[i]=next;}];
    }) as typeof React.useState);
    try { return PermisosExpediente({company,members}); }
    finally { state.mockRestore(); }
  }
  async function press(n:number) {
    const view=draw();
    const actions=controls(view,SectionCard)[0]?.actions;
    const button=controls([actions,view],Button)[n];
    expect(button?.disabled).toBe(false);
    await Reflect.apply(button!.onClick!,undefined,[{}]);
  }
  let verified=false, failed=false, authorized=false;
  const changes:boolean[]=[];
  try {
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/fiscal_manage_staff');
      const body=JSON.parse(String(init?.body));
      if(failed) return Response.json({code:'42501',message:'Privado'},{status:403});
      const allow=body.p_allow;
      expect(body).toEqual({p_company:company.id,p_member:allow===null?null:employee.id,
        p_user:allow===null?null:employee.userId,p_allow:allow});
      if(allow!==null) { changes.push(allow); authorized=allow; }
      return Response.json({verified,members:verified?[{...employee,authorized,canApprove:authorized}]:[]});
    },async()=>{
      expect(html(draw())).toContain(company.rfc);
      await press(0);
      expect(html(draw())).toContain('Solicita la verificación');
      verified=true;
      await press(0);
      expect(html(draw([]))).toContain('Aún no hay colaboradores');
      expect(html(draw([{...employee,userId:'cambio'}]))).not.toContain(employee.email);
      expect(html(draw())).toContain('Sin aprobación');
      expect(html(draw())).toContain('Autorizar expediente');
      await press(1);
      expect(html(draw())).toContain('Acceso autorizado');
      expect(html(draw())).toContain('Incluye aprobación');
      expect(html(draw())).toContain('Retirar acceso');
      await press(1);
      expect(html(draw())).toContain('Acceso retirado');
      expect(changes).toEqual([true,false]);
      failed=true;
      await press(0);
      expect(html(draw())).toContain('No se pudo confirmar');
      expect(html(draw())).not.toContain(employee.email);
    });
  } finally { active.mockRestore(); guest.mockRestore(); }
});
