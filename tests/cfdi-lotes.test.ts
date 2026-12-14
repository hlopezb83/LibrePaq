import { expect, test } from 'bun:test';
import { resolveEfosLevel, resolveAllowEfos69B, type EfosSignals } from '../src/views/cfdi/cfdiContabilizarOptions';
import { uploadXmlsInSequentialBatches, type BatchUploadXmlResponse } from '../src/views/cfdi/cfdiXmlUploadHelpers';
import { deleteCfdisInBatches } from '../src/views/cfdi/cfdiProcesarLotes';
import { makeCfdi } from './cfdi-escenarios';

test('El diagnóstico definitivo 69-B prevalece sobre la presunción aun con confirmación explícita',()=>{
  const signals:EfosSignals={validacionEfos:'PRESUNTO',tp69B:'DEFINITIVO'};
  const risk=resolveEfosLevel(signals);
  expect(risk).toBe('DEFINITIVO');
  expect(resolveAllowEfos69B({direction:'RECIBIDO'},risk,true)).toBe(false);
});

test('El resumen de XML conserva faltantes, duplicados y bloqueados con su propio diagnóstico',async()=>{
  const payload:BatchUploadXmlResponse={
    uploaded:[makeCfdi({})],skippedDuplicates:1,skippedLocked:1,rejectedForeign:1,rejectedErrors:['RFC incompatible'],
  };
  const changes:unknown[]=[];
  const result=await uploadXmlsInSequentialBatches({
    companyId:'comp-1',xmls:['1','2','3','4'],toast:{info:()=>1,success:()=>2},
    batchUpload:async()=>payload,onProgress:p=>changes.push(p),
  });
  expect(result.uploadedCount).toBe(1);
  expect(result.skippedLocked).toBe(1);
  expect(result.skippedDuplicates).toBe(1);
  expect(result.rejectedForeign).toBe(1);
  expect(result.rejectedErrors).toEqual(['RFC incompatible']);
  expect(changes.at(-1)).toBeNull();
});

test('Un lote con acuses negativos o rechazados no los cuenta como bajas',async()=>{
  const requested:string[]=[];
  const result=await deleteCfdisInBatches(Array.from({length:13},(_,i)=>'id'+i),{
    deleteCfdi:async id=>{
      requested.push(id);
      if(id==='id3')throw new Error('Tiene póliza');
      return {deleted:id!=='id10'};
    },
  });
  expect(requested).toHaveLength(13);
  expect(result.deletedCount).toBe(11);
  expect(result.failures.map(f=>f.id)).toEqual(['id3','id10']);
  expect(result.failures[0]?.error).toBe('Tiene póliza');
});
