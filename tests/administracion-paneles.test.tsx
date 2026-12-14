import {test,expect} from 'bun:test';
import {render} from './fiscal-bancos-render';
import {fiscalClient} from './fiscal-bancos-escenarios';
import {panels,adminPage,adminClient,alertProps} from './administracion-escenarios';
import {SuperAdminAlertsPanel} from '../src/views/admin/SuperAdminAlertsPanel';

const captions={
  ads:'Atribución',alerts:'Alertas Proactivas',audit:'Bitácora',broadcast:'Comunicados Globales',
  companies:'Directorio de empresas',detail:'Empresa 0',metrics:'Infraestructura',quota:'Cuotas y Plan',users:'Directorio de Usuarios',
};

for(const mode of ['data','loading','empty','blocked'] as const){
  test('Superadmin presenta sus nueve paneles en estado '+mode,()=>{
    const group=panels(mode);
    for(const [key,caption] of Object.entries(captions)){
      const item=Object.entries(group).find(([id])=>id===key)!;
      const html=render(item[1],mode==='blocked',mode==='loading'?fiscalClient():adminClient());
      if(mode==='loading' && key==='detail')expect(html).toContain('role="status"');
      else expect(html).toContain(caption);
      expect(html).not.toContain('NaN');
      if(key==='alerts' && mode==='blocked')expect(html).not.toContain('Escanear Ahora');
      if(key==='companies' && mode==='data')expect(html).toContain('AAA010101AA0');
      if(key==='broadcast' && mode==='blocked')expect(html).not.toContain('<textarea');
    }
  });
}

test('Los paneles se vinculan a su pestaña y el monitor requiere nube y rol SUPERADMIN',()=>{
  for(const tab of ['metrics','companies','users','sat','audit','broadcast','ads','integrations']){
    const html=adminPage(tab);
    expect(html).toContain('id="admin-panel-'+tab+'"');
    expect(html).toContain('aria-labelledby="admin-tab-'+tab+'"');
  }
  for(const html of [adminPage('integrations','SUPPORT_READONLY'),adminPage('integrations','BILLING_OPS'),
    adminPage('integrations','SUPERADMIN',false,false)]){
    expect(html).toContain('id="admin-panel-metrics"');
    expect(html).not.toContain('admin-tab-integrations');
  }
  expect(adminPage('companies','NONE')).not.toContain('admin-panel-companies');
  expect(adminPage('companies','SUPERADMIN',true)).toContain('role="status"');
});

test('El filtro de alertas conserva el estado solicitado y muestra el botón de escaneo sólo al administrador',()=>{
  const html=render(<SuperAdminAlertsPanel {...alertProps} statusFilter="resolved"/>);
  expect(html).toContain('Alerta 2');
  expect(html).not.toContain('Alerta 0');
  expect(html).toContain('Escanear Ahora');
  const empty=render(<SuperAdminAlertsPanel {...alertProps} statusFilter="open" alerts={[]} canManage={false}/>);
  expect(empty).not.toContain('Escanear Ahora');
});
