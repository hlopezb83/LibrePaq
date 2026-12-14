import { type SatXmlType } from './sat-anexo24';

export const XSD_SCHEMA_SPECS: Record<
  'catalogo' | 'balanza' | 'polizas' | 'auxiliar_folios' | 'auxiliar_cuentas',
  { rootTag: string; namespace: string; schemaFile: string }
> = {
  catalogo: {
    rootTag: 'catalogocuentas:Catalogo',
    namespace: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/CatalogoCuentas',
    schemaFile: 'CatalogoCuentas_1_3.xsd'
  },
  balanza: {
    rootTag: 'BCE:Balanza',
    namespace: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/BalanzaComprobacion',
    schemaFile: 'BalanzaComprobacion_1_3.xsd'
  },
  polizas: {
    rootTag: 'PLZ:Polizas',
    namespace: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/PolizasPeriodo',
    schemaFile: 'PolizasPeriodo_1_3.xsd'
  },
  auxiliar_folios: {
    rootTag: 'RepAux:RepAuxFol',
    namespace: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/AuxiliarFolios',
    schemaFile: 'AuxiliarFolios_1_3.xsd'
  },
  auxiliar_cuentas: {
    rootTag: 'AuxiliarCtas:AuxiliarCtas',
    namespace: 'http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/AuxiliarCtas',
    schemaFile: 'AuxiliarCtas_1_3.xsd'
  }
};

export function resolveXsdSpecKey(type: SatXmlType | string) {
  if (type === 'xf') return 'auxiliar_folios';
  if (type === 'xc') return 'auxiliar_cuentas';
  if (type in XSD_SCHEMA_SPECS) return type as keyof typeof XSD_SCHEMA_SPECS;
  return 'balanza';
}
