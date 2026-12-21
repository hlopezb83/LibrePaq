/** Escenario determinista para PostgreSQL desechable y SQLite en memoria. */
export const sizes = [500, 3000, 15000, 100000] as const;
export function monthSql(size: number, pg: boolean, part = 0) {
  if (!sizes.some(s => s === size) || !Number.isInteger(part) || part < 0 || part > 4) throw Error('Volumen no previsto');
  const n = part ? size / 4 : size;
  const company = part ? 'split_' + size + '_' + part : 'perf_' + n;
  const id = "'" + company + "'";
  const rfc = 'PRF010101A' + (part || 'A') + sizes.findIndex(s => s === size);
  const records = pg ? 'generate_series(1,' + n + ') as series(i)'
    : '(WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM r WHERE i<' + n + ') SELECT i FROM r) series';
  const date = "('2026-10-' || substr('0'||(1+i%28),length('0'||(1+i%28))-1,2))" + (pg ? '::date' : '');
  const owner = pg ? ',user_id,organization_id' : ',user_id';
  const identity = pg ? ",user_id,organization_id FROM companies WHERE id='pc_empresa_a'" : ",'perf'";
  const bank = "CASE WHEN i%5=0 THEN '102' ELSE '105' END";
  const ref = id + "||'-'";
  const uuid = "'00000000-0000-4000-8000-'||substr('000000000000'||i,length(''||i)+1,12)";
  return `BEGIN;
INSERT INTO companies(id,name,rfc,regimen_fiscal,codigo_postal,current_year,current_period,created_at${owner})
SELECT ${id}, 'Contabilidad de prueba ${n}', '${rfc}','601','64000',2026,10,'2026-10-01'${identity};
INSERT INTO accounts(id,company_id,code,name,type,nature,level,sat_group_code)
SELECT ${ref}||code,${id},code,code,case when code='401' then 'INGRESOS' else 'ACTIVO' end,
case when code='401' then 'ACREEDORA' else 'DEUDORA' end,3,code||'.01'
FROM (select '102' as code union all select '105' union all select '401') a;
INSERT INTO cfdi_documents(id,company_id,uuid,fecha,tipo_comprobante,direction,serie,folio,emisor_rfc,emisor_nombre,
 receptor_rfc,receptor_nombre,concepto_principal,clave_prod_serv,moneda,tipo_cambio,subtotal,descuento,iva_trasladado,total,
 metodo_pago,forma_pago,uso_cfdi,status_sat,xml_raw)
SELECT ${ref}||'c'||i,${id},${uuid},${date},case when i%41=0 then 'E' else 'I' end,
 case when i%2=0 then 'EMITIDO' else 'RECIBIDO' end,'A',''||i,
 case when i%2=0 then '${rfc}' else 'AAA010101AAA' end,'Emisor '||(i%137),
 case when i%2=0 then 'AAA010101AAA' else '${rfc}' end,'Receptor '||(i%137),
 'Servicio '||(i%70),'80101500',case when i%7=0 then 'USD' else 'MXN' end,
 case when i%7=0 then 18.5 else 1 end,100+i%100,0,(100+i%100)*0.16,(100+i%100)*1.16,
 case when i%3=0 then 'PPD' else 'PUE' end,'03','G03',case when i%113=0 then 'CANCELADO' else 'VIGENTE' end,
 '<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Serie="A" Folio="'||i||'"/>'
FROM ${records};
INSERT INTO polizas(id,company_id,tipo,folio,fecha,ejercicio,periodo,concepto,created_at)
SELECT ${ref}||'p'||i,${id},'DIARIO',i,${date},2026,10,'Prueba '||i,'2026-10-31' FROM ${records} WHERE i<=${n/10};
INSERT INTO poliza_movements(id,poliza_id,account_id,account_code,account_name,cargo,abono)
SELECT ${ref}||'m'||i||j,${ref}||'p'||i,${ref}||code,code,code,case when j=0 then 116 else 0 end,
 case when j=1 then 116 else 0 end FROM (SELECT i,j,case when j=0 then ${bank} else '401' end as code
 FROM ${records} cross join (select 0 as j union all select 1) sides WHERE i<=${n/10}) t;
COMMIT;`;
}
