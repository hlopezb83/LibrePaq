import * as React from 'react';
import {test,expect,spyOn} from 'bun:test';
import {company} from './fiscal-bancos-escenarios';
import {render,screenState} from './fiscal-bancos-render';
import {exercise} from './fiscal-bancos-transiciones';
import {accounts,csv,noop} from './catalogo-escenarios';
import {useArchivoCatalogo} from '../src/views/catalogo/useArchivoCatalogo';
import {CatalogoCsvImportPreviewModal} from '../src/views/catalogo/CatalogoCsvImportPreviewModal';
import * as files from '../src/lib/services/catalogo-csv.service';
import {localApiClient} from '../src/lib/api-client';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';

const useImport=()=>useArchivoCatalogo(company.id,accounts,true,false);
const preview=files.buildCatalogoImportPreview('prueba.csv',csv,accounts);
type State=ReturnType<typeof useImport>;

function upload(s:State,fileName:string,text:()=>Promise<string>){
  return Reflect.apply(s.handleImportAccountsCsv,null,[{target:{files:[{name:fileName,text}],value:fileName}}]);
}

test('Al cerrar la empresa o elegir otro archivo se descarta la lectura anterior, aunque llegue al final',async()=>{
  const pending=Promise.withResolvers<string>();
  const unmount:Array<()=>void>=[];
  const view=screenState(()=>{
    const effect=spyOn(React,'useLayoutEffect').mockImplementation((fn,deps)=>{
      if(unmount.length===0 && deps?.[0]===company.id){const clear=fn();if(clear)unmount.push(clear);}
    });
    try{return useImport();}finally{effect.mockRestore();}
  });
  const parsed=spyOn(files,'buildCatalogoImportPreview');
  try{
    const earlier=upload(view,'original.csv',()=>pending.promise);
    await upload(view,'nuevo.csv',async()=>csv);
    pending.resolve(csv);
    await earlier;
    const final=upload(view,'tardio.csv',async()=>csv);
    expect(unmount).toHaveLength(1);
    unmount[0]!();
    await final;
    const disabled=screenState(()=>useArchivoCatalogo(company.id,accounts,true,true));
    await upload(disabled,'bloqueado.csv',async()=>csv);
    expect(parsed.mock.calls.map(c=>c[0])).toEqual(['nuevo.csv']);
  }finally{parsed.mockRestore();}
});

test('Importar dos veces el mismo lote simultáneamente envía una sola solicitud',async()=>{
  const loaded=exercise(useImport,[s=>s.setCsvPreview(preview),s=>{
    s.handleChangeBnBalanceField('SaldoFin');s.handleChangeReplaceBaseCatalog(false);
  }]).at(-1)!;
  expect(loaded.bnBalanceField).toBe('SaldoFin');
  const insert=async()=>({importedCount:1,updatedCount:1});
  const a=spyOn(localApiClient,'batchImportAccounts').mockImplementation(insert);
  const b=spyOn(supabaseCloudApi,'batchImportAccounts').mockImplementation(insert);
  try{
    await Promise.all([loaded.handleConfirmImportCsv(),loaded.handleConfirmImportCsv()]);
    const calls=[...a.mock.calls,...b.mock.calls];
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toBe(company.id);
    expect(calls[0]?.[1]).toHaveLength(2);
  }finally{a.mockRestore();b.mockRestore();}
});
test('La balanza de Anexo 24 muestra los saldos elegidos y exige confirmar diferencias',()=>{
  const bn:files.CatalogoCsvImportPreview={...preview,fileFormat:'ANEXO24_BN_XML',fechaInicioOperaciones:'2025-10',
    skipped:[{lineNumber:3,reason:'Nivel inválido',rawLine:''}],
    balanzaValidation:{totalDeudor:120,totalAcreedor:100,totalDebe:50,totalHaber:50,isBalanced:false,
      difference:20,anio:'2025',mes:'10'}};
  const html=render(<CatalogoCsvImportPreviewModal preview={bn} isImporting={false} hasPolizas={false}
    onClose={noop} onConfirm={noop} bnBalanceField="SaldoFin" onChangeBnBalanceField={noop} onChangeReplaceBaseCatalog={noop}/>);
  expect(html).toContain('Saldo Fin Deudor');
  expect(html).toContain('Confirmo importar');
  expect(html).toContain('Nivel inválido');
});
