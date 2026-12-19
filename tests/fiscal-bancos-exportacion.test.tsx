import { test, expect, spyOn } from 'bun:test';
import { toast } from 'sonner';
import { screenState } from './fiscal-bancos-render';
import { controls } from './fiscal-bancos-elementos';
import { base,company } from './fiscal-bancos-escenarios';
import { Button, ModalShell } from '../src/components/ui';
import { useCatalogoInpc } from '../src/views/fiscal-bancos/InpcCatalogModal';
import { InpcContenido } from '../src/views/fiscal-bancos/InpcContenido';
import { usePanelActivosFijos } from '../src/views/fiscal-bancos/ActivosFijosTab';
import { ActivosFijosAcciones } from '../src/views/fiscal-bancos/ActivosFijosAcciones';
import { usePanelCartera } from '../src/views/fiscal-bancos/CxcCxpTab';
import { CarteraContenido } from '../src/views/fiscal-bancos/CarteraContenido';
import { CarteraFiltros } from '../src/views/fiscal-bancos/CarteraFiltros';
import * as assets from '../src/views/fiscal-bancos/ActivosFijosExport';
import * as cartera from '../src/views/fiscal-bancos/CxcCxpExport';
import * as formatters from '../src/lib/formatters';

test('el cierre de INPC solicita confirmación antes de descartar una captura', () => {
  const events:string[] = [];
  const state = screenState(() => useCatalogoInpc({
    isOpen:true,companyId:company.id,activeYear:base.year,onClose:()=>events.push('cerrado'),
  }));
  const partial = {
    ...state,editValue:'129.45',setEditValue:(v:unknown)=>events.push('campo '+v),
    setConfirmDiscard:(v:unknown)=>events.push('confirmación '+v),
  };
  for (const confirmDiscard of [false,true]) {
    const [modal] = controls(InpcContenido({...partial,confirmDiscard}),ModalShell);
    expect(modal?.isOpen).toBe(true);
    modal?.onClose();
    if(!confirmDiscard) expect(events).toEqual(['confirmación true']);
  }
  expect(events).toEqual(['confirmación true','confirmación false','campo ','cerrado']);
});

test('la exportación de activos respeta el periodo y evita duplicar la descarga en curso',async () => {
  const log:string[] = [];
  const state=screenState(()=>usePanelActivosFijos({...base}));
  const notify=spyOn(toast,'success').mockImplementation(()=>{log.push('descargado');return 'ok';});
  const download = spyOn(assets,'exportFixedAssetsXlsx').mockResolvedValue(undefined);
  try {
    for (const isExportingXlsx of [true,false]) {
      const estado = {...state,isExportingXlsx,setIsExportingXlsx:(value:unknown)=>log.push(String(value))};
      const tree = ActivosFijosAcciones({estado,fixedAssetsData:state.fa.fixedAssetsData!});
      const button = controls(tree,Button).find(b=>b.variant==='export-outline');
      expect(button?.disabled).toBe(isExportingXlsx);
      if (button?.onClick && button.onClick.length===0) Reflect.apply(button.onClick,undefined,[]);
      if (isExportingXlsx) expect(download).not.toHaveBeenCalled();
    }
    await new Promise<void>(resolve=>queueMicrotask(resolve));
    await Promise.resolve();
    expect(download).toHaveBeenCalledTimes(1);
    expect(download.mock.calls[0]?.[0]).toEqual({companyName:company.name,companyRfc:company.rfc,
      year:base.year,period:base.period,data:state.fa.fixedAssetsData!});
    expect(log).toEqual(['true','descargado','false']);
  } finally {download.mockRestore();notify.mockRestore();}
});

test('cartera exporta los documentos filtrados y avisa de fallos de impresión o de Excel', async () => {
  const state=screenState(()=>usePanelCartera({activeCompanyId:company.id,currentYear:base.year,currentPeriod:base.period}));
  const filteredItems=[{cfdiId:'id',uuid:'cartera-050',direction:'EMITIDO' as const,rfc:company.rfc,nombre:company.name,
    serieFolio:'C01',fecha:'2025-10-31',moneda:'MXN',tipoCambio:1,totalOriginalMxn:100.01,totalPagadoMxn:50,
    saldoInsolutoMxn:50.01,daysPast:0,bucket:'0_30' as const,parcialidades:[]}];
  const status:boolean[] = [];
  const warnings:string[] = [];
  const errors:string[] = [];
  const tree=CarteraContenido({...state, items:filteredItems, filteredItems,
    setIsExportingXlsx:v=>status.push(Boolean(v)),
    toast:{...state.toast,success:()=>1,warning:(msg,desc)=>warnings.push(`${String(msg)} ${String(desc ?? '')}`),error:msg=>errors.push(String(msg))},
  });
  const [buttons]=controls(tree,CarteraFiltros);
  expect(buttons?.partyCount).toBe(1);
  const csv=spyOn(formatters,'downloadCsvFile').mockImplementation(()=>{});
  const excel=spyOn(cartera,'exportCxcCxpStatementXlsx').mockResolvedValue(undefined);
  const print=spyOn(cartera,'printCxcCxpStatementPdf').mockReturnValue(false);
  try {
    buttons!.handleExportCsv();
    buttons!.handlePrintPdf();
    await buttons!.handleExportXlsx();
    excel.mockRejectedValueOnce(new Error('Exportación rechazada'));
    await buttons!.handleExportXlsx();
    expect(csv.mock.calls[0]?.[2][0]?.slice(7,10)).toEqual(['100.01','50.00','50.01']);
    expect(excel.mock.calls[0]?.[0].items).toEqual(filteredItems);
    expect(print.mock.calls[0]?.[0].companyRfc).toBe(company.rfc);
    expect(status).toEqual([true,false,true,false]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('ventanas emergentes');
    expect(errors).toHaveLength(1);
  } finally {
    csv.mockRestore();
    excel.mockRestore();
    print.mockRestore();
  }
});
