import { expect, spyOn } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadMixed, type MixedChoice, type MixedState, type Service } from '../src/lib/rebuild-mixed-services';
import { MesaServicios } from '../src/views/reconstruccion/ServiciosMixtos';
import { withLocalQueries } from './supabase-lecturas-locales';
import * as pilot from '../src/lib/rebuild-year';

export const html=(x:MixedState)=>renderToStaticMarkup(<MesaServicios x={x} send={()=>{throw Error();}}/>);

export function servicioDeOctubre() {
  const id=()=>crypto.randomUUID(),book=id(),packet=id(),bankId=id(),digest='7'.repeat(64);
  const item:Service={uuid:id(),n:2,invoice:'xml',bankId,issuerPacket:id(),issuer:'BAN010101AAA',description:'Servicio de internet',
    base:'12.07',vat:'1.93',vatRate:'16',day:'2026-10-31',other:true,digest};
  const bank={line:id(),label:'Egreso de octubre',bankId,amount:'14.00',date:'2026-10-16',opening:false};
  const account={id:id(),name:'Internet',code:'601-01-004'};
  const document={id:id(),label:'Soporte de octubre',month:202610,digest:'sha256:'+digest};
  const detail={item,account,bank,document};
  const reason='Verifiqué la factura y el servicio recibido.';
  const base:MixedState={company:'lab',book,year:2026,revision:0,simulation:true,permission:'prepare',owner:false,blocked:false,
    digest,history:[],pending:null,accounts:[account],banks:[bank],services:[item],documents:[document]};
  const review:MixedState={...base,revision:1,permission:'review',pending:{packet,reason,mine:false,stale:false,detail},
    history:[{packet,step:'prepare',actor:id(),request:packet,reason,at:'2026-11-01T09:00:00Z',detail}]};

  async function comprobarPreparacion(
    estado: MixedState, esperado: MixedChoice & { revision: number }, probar: (vista: MixedState) => Promise<void>
  ) {
    const enabled = spyOn(pilot, 'canReadExerciseReports').mockReturnValue(true);
    let calls = 0;
    try {
      await withLocalQueries((url, init) => {
        calls++;
        expect(url.pathname).toBe('/rest/v1/rpc/exercise_mixed_services');
        const { p_action, p_data } = JSON.parse(String(init?.body));
        if (calls === 1) {
          expect(p_action).toBe('list');
          return Response.json(estado);
        }
        expect(p_action).toBe('prepare');
        expect(p_data).toEqual({ book, request: p_data.request, ...esperado, digest, reason, verified: true });
        return Response.json({ company: 'lab', year: 2026, simulation: true, revision: esperado.revision + 1,
          book, step: 'prepare', request: p_data.request, packet: p_data.request });
      }, async () => {
        await probar(await loadMixed(base));
        expect(calls).toBe(2);
      });
    } finally {
      enabled.mockRestore();
    }
  }

  return { id, packet, item, bank, account, document, detail, reason, base, review, comprobarPreparacion };
}
