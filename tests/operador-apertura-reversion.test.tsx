import { expect, spyOn, test } from 'bun:test';
import { conPantalla } from './piloto-dom';
import { data, screen, id, date, digest, reason, sha, company } from './operador-apertura-datos';
import { DesaplicarEjercicio } from '../src/views/reconstruccion/DesaplicarEjercicio';
import * as undo from '../src/lib/rebuild-unapply';

test('La reversión de una aplicación conserva el comprobante y exige que el revisor compruebe el acuse',async()=>{
  const {w,line}=data(),proposal=id(),request=id();
  const scope={company,run:w.model!.run,year:w.year,revision:1,permission:'prepare' as const};
  const details:undo.UnapplyPlan={
    account:'102-01-001 · Banco',statement:line.statement,version:3,currency:'MXN',support:line.support,signature:digest,
    changes:[{line:line.line,version:2,date,amount:'-5.00',reference:'CARGO-01',nextDate:date,nextAmount:'-4.99'}],
    parts:[{line:line.line,date,amount:'-5.00',status:'approved',proposal:id(),journal:'D-3',
      movement:'mov-1',currency:'MXN',rate:'1.00000000',nominal:'5.00',mxn:'5.00'}],transit:[],journals:['D-3']};
  const pending:undo.UnapplyReport['history'][number]={proposal,status:'pending',details,evidence:sha,reason,
    canApprove:true,preparedAt:date+'T12:00:00Z',preparedBy:id(),reviewedBy:null,reviewedAt:null,reviewReason:null,decision:null};
  const view:undo.UnapplyReport={...scope,options:[details],history:[],stop:null};
  const read=spyOn(undo,'listUnapply').mockResolvedValueOnce(view)
    .mockResolvedValue({...view,permission:'review',revision:2,history:[pending]});
  const save=spyOn(undo,'confirmUnapply').mockResolvedValueOnce({...scope,request,proposal:request,revision:2,
    action:'prepare',signature:digest,evidence:sha}).mockRejectedValueOnce(Error('acuse no disponible'));
  let updates=0;
  try{
    await conPantalla(async p=>{
      const {click,button,text}=screen(p),refresh=async()=>{updates++;};
      const workspace={...w,blocked:true,frozen:false};
      await p.render(<DesaplicarEjercicio workspace={workspace} busy={false} refresh={refresh}/>);
      await click('Revisar reservas y aplicaciones');await click('Ocultar reversiones');
      expect(save).not.toHaveBeenCalled();
      read.mockResolvedValueOnce(view);
      await click('Revisar reservas y aplicaciones');await click('Proponer reversión');
      expect(text()).toContain('Pólizas completas a retirar del borrador B · D-3');
      await p.cambiar(p.root.querySelector('input')!,reason);
      expect(button('Enviar a revisión').disabled).toBe(true);
      await p.cambiar(p.root.querySelector('select')!,sha);
      await click('Enviar a revisión');
      expect(save.mock.calls[0]?.[1]).toMatchObject({action:'prepare',signature:digest,evidence:sha,reason});
      expect(updates).toBe(1);
      await p.render(<DesaplicarEjercicio key="review" workspace={{...workspace,permission:'review'}} busy={false} refresh={refresh}/>);
      await click('Revisar reservas y aplicaciones');await click('Devolver reversión');await click('Volver');
      await click('Aprobar reversión');
      expect(p.root.querySelector('select')).toBeNull();
      await p.cambiar(p.root.querySelector('input')!,reason);await click('Confirmar reversión en B');
      expect(save.mock.calls[1]?.[1]).toMatchObject({action:'approve',proposal,evidence:sha,reason,signature:digest});
      expect(text()).toContain('No se pudo verificar el acuse');
      expect(updates).toBe(1);
    });
  }finally{read.mockRestore();save.mockRestore();}
});
