import {expect,spyOn,test} from 'bun:test';
import {toast} from 'sonner';
import {useAddCfdiManager} from '../src/views/cfdi/useAddCfdiManager';
import {makeCfdi,doc} from './cfdi-escenarios';
import {exercise} from './fiscal-bancos-transiciones';
import {fiscalClient,company} from './fiscal-bancos-escenarios';
import {render} from './fiscal-bancos-render';

const sent=makeCfdi({id:'venta',direction:'EMITIDO',metodoPago:'PPD',formaPago:'99',folio:'123',
  conceptoPrincipal:'Flete aéreo',total:2320,subtotal:2000,ivaTrasladado:320});
const previous=makeCfdi({id:'septiembre',fecha:'2025-09-23T10:00:00'});
const cancelled=makeCfdi({id:'cancelada',statusSat:'CANCELADO',polizaId:'pol-2'});
const rep=makeCfdi({id:'pago',tipoComprobante:'P',fecha:'2025-11-02',fechaPago:'2025-10-31',total:0,subtotal:0,ivaTrasladado:0});
const outside=makeCfdi({id:'previo',fecha:'2024-09-23T10:00:00'});

function vault(locked=false){
  const q=fiscalClient();
  q.setQueryData(['cfdis',company.id],[doc,sent,rep,previous,cancelled,outside]);
  q.setQueryData(['period-lock',company.id,company.currentYear,company.currentPeriod],{isLocked:locked});
  q.setQueryData(['business-segments',company.id],[{id:'seg',name:'Aéreo'}]);
  return q;
}

test('La Bóveda separa ejercicio y mes, respeta fecha de pago y oculta la selección filtrada',()=>{
  const history=exercise(useAddCfdiManager,[
    s=>{
      expect(s.countInCurrentYear).toBe(5);
      expect(s.countInCurrentPeriod).toBe(4);
      expect(s.scopedCfdis.map(c=>c.id)).toContain(rep.id);
      expect(s.pendingCfdis).not.toContain(cancelled);
      expect([s.emitidosCount,s.recibidosCount]).toEqual([1,3]);
      s.toggleSelectOne(doc.id);
    },
    s=>{
      expect(s.selectedCfdiIds).toEqual(new Set([doc.id]));
      s.toggleSelectOne(s.sortedCfdis[1]!.id,true);
    },
    s=>{
      expect(s.selectedCfdiIds.size).toBeGreaterThan(1);
      s.toggleSelectAll();
      s.setTab('EMITIDO');
      s.setMetodoFilter('PPD');
      s.setFormaPagoFilter('99');
      s.setStatusSatFilter('VIGENTE');
      s.setTipoFilter('I');
      s.setSearchQuery('123');
    },
    s=>{
      expect(s.hasActiveFilters).toBe(true);
      expect(s.filteredCfdis).toEqual([sent]);
      expect(s.filteredTotals.total).toBe(2320);
      expect(s.selectedCfdiIds).toEqual(new Set([sent.id]));
      s.toggleSelectAll();
      s.resetFilters();
      s.setPeriodScope('ALL');
      s.toggleSort('total');
    },
    s=>{
      expect(s.selectedCfdiIds.size).toBe(0);
      expect(s.hasSecondaryFilters).toBe(false);
      expect(s.sortedCfdis).toHaveLength(5);
      expect(s.sortedCfdis[0]?.id).toBe(sent.id);
      s.toggleSort('total');
    },
    s=>{
      expect(s.sortedCfdis[0]?.id).toBe(rep.id);
      s.toggleSort('total');
      s.setStatusSatFilter('CANCELADO_CON_POLIZA');
    }
  ],vault(),deps=>deps[0]===company.id);
  expect(history.at(-1)?.sortField).toBeNull();
  expect(history.at(-1)?.filteredCfdis).toEqual([cancelled]);
});

test('Al cerrar el periodo se conserva la consulta de XML y se bloquea el alta de pólizas',async()=>{
  const warning=spyOn(toast,'error').mockReturnValue('bloqueado');
  try{
    const states=exercise(useAddCfdiManager,[
      s=>{s.openContabilizarModal(doc);s.openXmlViewer(doc);}
    ],vault(true));
    const locked=states.at(-1)!;
    expect(locked.contabilizarCfdi).toBeNull();
    expect(locked.xmlViewerCfdi?.id).toBe(doc.id);
    await expect(locked.batchContabilizarMutation.mutateAsync([doc.id])).rejects.toThrow(/bloqueado/);
    await expect(locked.batchDeleteMutation.mutateAsync([doc.id])).rejects.toThrow(/bloqueado/);
    const open=exercise(useAddCfdiManager,[s=>s.openContabilizarModal(doc)],vault())[1]!;
    expect(open.contabilizarCfdi?.id).toBe(doc.id);
    expect(open.businessSegments[0]?.id).toBe('seg');
  }finally{warning.mockRestore();}
});

test('Una cuenta de consulta no puede modificar ni enviar documentos a validación SAT',async()=>{
  const states:ReturnType<typeof useAddCfdiManager>[]=[];
  function Subject(){states.push(useAddCfdiManager());return null;}
  const error=spyOn(toast,'error').mockReturnValue('bloqueado');
  try{
    render(<Subject/>,true,vault());
    const state=states[0]!;
    expect(state.isWriteBlocked).toBe(true);
    await expect(state.verifySatBatchMutation.mutateAsync([doc.id])).rejects.toThrow('solo lectura');
    await expect(state.batchContabilizarMutation.mutateAsync([doc.id])).rejects.toThrow('solo lectura');
    await expect(state.batchDeleteMutation.mutateAsync([doc.id])).rejects.toThrow('solo lectura');
  }finally{error.mockRestore();}
});
