import { act } from 'react';
import { expect, test } from 'bun:test';
import { RecepcionBancaria, ConsultaDocumental } from '../src/views/librecarga/RecepcionBancaria';
import { ack, button, integrated, line, operate, original, scope, valid, verified, visible } from './recepcion-bancaria-datos';

test('El enlace de LibreCarga conserva la cuenta y el mes en consulta sin incorporar ni mostrar otras cuentas', async () => {
  await operate(async (p, f) => {
    f.rows = [integrated];
    await p.render(<RecepcionBancaria scope={{...scope, month: 2}} readOnly originBank={integrated.bankId}
      initialMonth="2026-09" focusReceipt={integrated.id} />);
    await visible(p, 'Banco Base');
    expect(f.calls[0]).toMatchObject({p_company:scope.company, p_year:2026, p_month:9});
    expect(p.root.querySelector('details')?.open).toBe(false);
    expect(p.root.textContent).not.toContain('Revisar incorporación');
    expect(p.root.textContent).toContain('Saldo final');
    await p.render(<RecepcionBancaria scope={{...scope, month: 2}} readOnly originBank={crypto.randomUUID()}
      initialMonth="2026-09" />);
    await visible(p, 'Sin estados recibidos');
    expect(p.root.textContent).not.toContain('0123');
    expect(f.writes).toHaveLength(0);
  });
});

test('Original, versión, detalle y acuse quedan disponibles sin auxiliar durante la pausa', async () => {
  await operate(async (p,f) => {
    let configuration = 0;
    await p.render(<RecepcionBancaria scope={scope} configure={() => configuration++} />);
    await visible(p,'Sin equivalencia bancaria');
    expect(f.calls).toEqual([{p_company:scope.company,p_year:2026,p_month:9,p_id:null,p_version:null}]);
    expect(p.root.textContent).toContain('Banco Base · terminación 0123 · USD');
    expect(p.root.textContent).toContain('Versión vigente 2');
    expect(p.root.textContent).not.toContain('Revisar incorporación');
    await p.click(button(p,'Opciones del PDF original'));
    await visible(p,'Descargar original');
    const href = p.root.querySelector('a[download]')?.getAttribute('href');
    expect(href).toStartWith('blob:');
    await p.click(button(p,'Ocultar original'));
    await p.click(button(p,'Ver movimientos'));
    await visible(p,'Flete local');
    expect(f.calls.at(-1)).toMatchObject({ p_id: verified.id, p_version: 2 });
    await p.click(button(p,'Descargar movimientos'));
    await p.click(button(p,'Ocultar movimientos'));
    await p.click(button(p,'Descargar acuse'));
    await p.cambiar(p.root.querySelector('select')!, '1');
    expect(p.root.textContent).toContain('Versión anterior, solo consulta 1');
    await p.click(button(p,'Descargar acuse'));
    expect(JSON.parse(f.downloads[0]!.content)).toMatchObject({version:2, lines:[line]});
    expect(JSON.parse(f.downloads[1]!.content)).toMatchObject({version:2, support:verified.support});
    expect(JSON.parse(f.downloads[2]!.content)).toMatchObject({version:1, status:'received'});
    expect(f.downloads[2]!.content).not.toContain('objectName');
    await p.click(button(p,'Revisar equivalencias'));
    expect(configuration).toBe(1);
    expect(f.writes).toHaveLength(0);
  });
});

test('El contador confirma el destino y la versión una vez, incluso con doble clic', async () => {
  await operate(async (p,f) => {
    f.rows=[valid];
    let finish!: () => void;
    const hold = new Promise<void>(resolve => {finish=resolve;});
    f.send=async()=>{ await hold; f.rows=[integrated]; return {data:ack}; };
    await p.render(<RecepcionBancaria scope={scope}/>);
    await visible(p,'Revisar incorporación · 1 movimiento');
    await p.click(button(p,'Revisar incorporación · 1 movimiento'));
    expect(button(p,'Confirmar incorporación').disabled).toBe(true);
    expect(p.root.textContent).toContain('Auxiliar 102-01-005');
    expect(p.root.textContent).toContain('Se enviará 1 movimiento a conciliación');
    expect(p.root.textContent).not.toContain('1 movimientos');
    await p.click(p.root.querySelector('input[type="checkbox"]')!);
    await p.click(button(p,'Cancelar'));
    await p.click(button(p,'Revisar incorporación · 1 movimiento'));
    expect(button(p,'Confirmar incorporación').disabled).toBe(true);
    expect(f.writes).toHaveLength(0);
    await p.click(p.root.querySelector('input[type="checkbox"]')!);
    const confirm=button(p,'Confirmar incorporación');
    await act(async()=>{confirm.click();confirm.click();});
    await visible(p,'Verificando la incorporación');
    expect(f.writes).toEqual([{p_company:scope.company,p_account:valid.accountId,p_id:valid.id,p_version:2,p_support:valid.support}]);
    await act(async()=>finish());
    await visible(p,'Por conciliar');
    expect(document.activeElement).toBe(p.root.querySelector('article h3'));
    expect(p.root.textContent).toContain('1 movimiento incorporado');
    expect(p.root.textContent).toContain('Incorporación confirmada · 1 movimiento.');
    expect(p.root.textContent).toContain('0 de 1 movimiento con póliza');
    expect(p.root.textContent).toContain('No se crearon pólizas ni cruces');
    expect(p.root.textContent).not.toContain('Revisar incorporación');
    f.rows=[{...integrated,posted:1}];
    await p.click(button(p,'Actualizar recepción'));
    await visible(p,'Vínculos completos');
    expect(p.root.textContent).toContain('1 de 1 movimiento con póliza');
    expect(f.writes).toHaveLength(1);
  });
});

test('Actualizar una versión descarta la confirmación anterior y el destino obsoleto', async () => {
  await operate(async (p,f) => {
    const multiple={...valid,count:3};
    f.rows=[multiple];
    await p.render(<RecepcionBancaria scope={scope}/>);
    await visible(p,'Revisar incorporación · 3 movimientos');
    await p.click(button(p,'Revisar incorporación · 3 movimientos'));
    expect(p.root.textContent).toContain('Se enviarán 3 movimientos a conciliación');
    await p.click(p.root.querySelector('input[type="checkbox"]')!);
    f.rows=[multiple,{ ...verified,version:3,status:'review' }];
    await p.click(button(p,'Actualizar recepción'));
    await visible(p,'Versión vigente 3');
    expect(p.root.textContent).toContain('Pide a Tesorería');
    expect(p.root.querySelector('input[type="checkbox"]')).toBeNull();
    await p.cambiar(p.root.querySelector('select')!, '2');
    expect(p.root.textContent).not.toContain('Revisar incorporación');
    expect(f.writes).toHaveLength(0);
  });
});

test('Ante una respuesta perdida se vuelve a leer el estado sin repetir ni mostrar datos del error',async()=>{
  await operate(async(p,f)=>{
    f.rows=[valid];
    f.send=async()=>({data:null,error:{code:'40001',message:'dato privado'}});
    await p.render(<RecepcionBancaria scope={scope}/>);
    await visible(p,'Revisar incorporación · 1 movimiento');
    await p.click(button(p,'Revisar incorporación · 1 movimiento'));
    await p.click(p.root.querySelector('input[type="checkbox"]')!);
    await p.click(button(p,'Confirmar incorporación'));
    await visible(p,'No se pudo confirmar el resultado');
    expect(p.root.textContent).not.toContain('dato privado');
    await p.esperar(()=>!!p.root.querySelector('article'));
    expect(button(p,'Revisar incorporación · 1 movimiento').disabled).toBe(true);
    f.rows=[{...integrated,posted:1,count:3}];
    await p.click(button(p,'Actualizar recepción'));
    await visible(p,'1 de 3 movimientos');
    expect(p.root.textContent).toContain('Por conciliar');
    expect(f.writes).toHaveLength(1);
  });
});

test('El acceso desde Bancos es sólo de lectura y cambiar el mes no cambia el periodo de la empresa',async()=>{
  await operate(async(p,f)=>{
    f.rows=[valid];
    await p.render(<ConsultaDocumental scope={scope}/>);
    await p.click(button(p,'Consultar originales de LibreCarga sin elegir auxiliar'));
    await visible(p,'Solo consulta');
    await visible(p,'Versión vigente');
    expect(p.root.textContent).not.toContain('Revisar incorporación');
    f.rows=[];
    await p.cambiar(p.root.querySelector('input[type="month"]')!,'2026-10');
    await visible(p,'Sin estados recibidos');
    expect(f.calls.at(-1)).toMatchObject({p_month:10,p_year:2026});
    expect(scope.month).toBe(9);
    expect(f.writes).toHaveLength(0);
    await p.click(button(p,'Ocultar originales de LibreCarga'));
    expect(p.root.querySelector('article')).toBeNull();
  });
});

test('El cambio de usuario cierra la consulta, descarta originales y exige permiso bancario vigente',async()=>{
  await operate(async(p,f)=>{
    f.rows=[original];
    await p.render(<RecepcionBancaria scope={scope}/>);
    await visible(p,'Lectura pendiente');
    f.allow=false;
    await p.render(<RecepcionBancaria scope={{...scope,actor:'otro'}}/>);
    await visible(p,'Comprueba la empresa y el permiso bancario');
    expect(p.root.textContent).not.toContain(original.last4);
    expect(f.calls).toHaveLength(1);
    expect(f.writes).toHaveLength(0);
  });
});
