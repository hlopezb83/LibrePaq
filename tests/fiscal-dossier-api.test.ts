import { expect, spyOn, test } from 'bun:test';
import { unzipSync, strFromU8 } from 'fflate';
import * as cloud from '../src/lib/supabase';
import * as demo from '../src/lib/sandbox/guest-demo-mode';
import * as api from '../src/lib/api/api-helpers';
import { dossierRequest, downloadEvidence, readPdf } from '../src/lib/fiscal-dossier';
import { maxPdfBytes, type DocumentRow, type Dossier } from '../src/shared/fiscal-dossier';
import { withLocalQueries } from './supabase-lecturas-locales';

const company = 'qa-exp';
const month = 202610;
const sample = '%PDF-1.4\n' + 'abc'.repeat(7500) + '\n%%EOF';
const documentRow: DocumentRow = {
  id:'d1', folio:'QA', name:'adjunto.pdf', kind:'support', reason:'Ensayo', rfc:'AAA010101AAA',
  author:'qa', created:'2026-10-31', concepts:[], replaces:'', update:0, surcharge:0,
  filedOn:'', paidOn:'', reference:'', hash:new Bun.CryptoHasher('sha256').update(sample).digest('hex')
};
const dossier: Dossier = { documents:[documentRow], canApprove:false, reviews:[], journal:[] };

test('El adjunto conserva los bytes a través de bloques y rechaza nombres, tamaño y contenido vacío',async()=>{
  for (const file of [new File([],'vacio.pdf'),new File(['a'],'doc.txt'),
    new File([new Uint8Array(maxPdfBytes+1)],'largo.pdf')]) {
    await expect(readPdf(file)).rejects.toThrow('6 MiB');
  }
  expect(atob(await readPdf(new File([sample],'adjunto.PDF')))).toBe(sample);
});

test('La demo no consulta el expediente y la API local recibe exclusivamente la orden y su ámbito',async()=>{
  const active = spyOn(cloud,'isCloudBackendActive').mockReturnValue(false);
  const guest = spyOn(demo,'isGuestDemoMode').mockReturnValue(true);
  const call = spyOn(api,'fetchWithTimeout').mockResolvedValue(Response.json(dossier));
  try {
    await expect(dossierRequest(company,month,{action:'list'})).rejects.toThrow('demo');
    expect(call).not.toHaveBeenCalled();
    guest.mockReturnValue(false);
    expect(await dossierRequest(company,month,{action:'list'})).toEqual(dossier);
    const [path,options] = call.mock.calls[0]!;
    expect(path).toBe('/api/fiscal-dossier');
    expect(options?.method).toBe('POST');
    expect(JSON.parse(String(options?.body))).toEqual({companyId:company,month,action:'list'});
  } finally { call.mockRestore(); guest.mockRestore(); active.mockRestore(); }
});

test('La nube distingue duplicados, coteja la huella antes de descargar y arma un ZIP con índice', async()=>{
  const active = spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const guest = spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  const old = Object.getOwnPropertyDescriptor(globalThis,'document');
  const saved: {name:string; blob:Blob}[] = [];
  const blobs = new Map<string,Blob>();
  const create = spyOn(URL,'createObjectURL').mockImplementation(file=>{
    if (!(file instanceof Blob)) throw new Error('Se esperaba un archivo');
    const url = 'blob:qa'+blobs.size;
    blobs.set(url,file);
    return url;
  });
  Object.defineProperty(globalThis,'document',{configurable:true,value:{
    createElement(tag:string){
      expect(tag).toBe('a');
      return { href:'',download:'',click(){saved.push({name:this.download,blob:blobs.get(this.href)!});} };
    }
  }});
  try {
    let code = '23505';
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/fiscal_dossier');
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({p_company:company,p_month:month});
      if (code) return Response.json({code,message:'Sin acceso'},{status:403});
      expect(body.p_cmd).toEqual({action:'download',id:documentRow.id});
      return Response.json({pdf:btoa(sample)});
    },async()=>{
      await expect(dossierRequest(company,month,{action:'list'})).rejects.toThrow('ya registrada');
      code = '42501';
      await expect(dossierRequest(company,month,{action:'list'})).rejects.toThrow('Sin acceso');
      code = '';
      await expect(downloadEvidence(company,month,dossier,{...documentRow,hash:'distinta'})).rejects.toThrow('huella');
      expect(saved).toHaveLength(0);
      await downloadEvidence(company,month,dossier,documentRow);
      await downloadEvidence(company,month,dossier);
    });
    expect(saved.map(item=>item.name)).toEqual(['adjunto.pdf','Expediente-202610.zip']);
    expect(await saved[0]!.blob.text()).toBe(sample);
    const files = unzipSync(new Uint8Array(await saved[1]!.blob.arrayBuffer()));
    expect(strFromU8(files['QA/support-d1.pdf']!)).toBe(sample);
    expect(JSON.parse(strFromU8(files['indice.json']!))).toEqual({
      companyId:company,month,documents:[documentRow],reviews:[],journal:[]
    });
  } finally {
    if (old) Object.defineProperty(globalThis,'document',old);
    else Reflect.deleteProperty(globalThis,'document');
    create.mockRestore(); guest.mockRestore(); active.mockRestore();
  }
});
