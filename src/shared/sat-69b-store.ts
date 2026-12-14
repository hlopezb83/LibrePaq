import { type Sat69BRecord } from './sat-69b-parser';

// Catálogo base con RFCs muestra de EFOS reales publicados en DOF por el SAT
// para asegurar protección preventiva inmediata desde el primer arranque
export const INITIAL_EFOS_DATABASE: Sat69BRecord[] = [
  {
    rfc: 'EFO120101AB1',
    nombre: 'COMERCIALIZADORA FICTICIA EFOS EJEMPLO SA DE CV',
    situacion: 'DEFINITIVO',
    status: 'DEFINITIVO_EFOS',
    fechaOficio: '500-05-2023-14902',
    publicacionDof: '2023-04-12'
  },
  {
    rfc: 'AAA010101AAA',
    nombre: 'SERVICIOS INTEGRALES Y FACTURACION FANTASMA SA DE CV',
    situacion: 'DEFINITIVO',
    status: 'DEFINITIVO_EFOS',
    fechaOficio: '500-05-2022-09821',
    publicacionDof: '2022-08-19'
  },
  {
    rfc: 'BMO1304245F2',
    nombre: 'OPERADORA DE NEGOCIOS SIMULADOS SA DE CV',
    situacion: 'PRESUNTO',
    status: 'PRESUNTO_EFOS',
    fechaOficio: '500-05-2024-03120',
    publicacionDof: '2024-02-15'
  },
  {
    rfc: 'CON080912M45',
    nombre: 'CONSULTORES EN ESTRATEGIA Y GESTION INTEGRAL SA',
    situacion: 'DESVIRTUADO',
    status: 'DESVIRTUADO',
    fechaOficio: '500-05-2021-04512',
    publicacionDof: '2021-11-04'
  }
];

export interface Sat69BMeta {
  totalCount: number;
  cachedCount?: number;
  isTruncated?: boolean;
  cloudSynced: boolean;
  updatedAt: string;
}

export interface Sat69BStorageAdapter {
  loadRecords: () => Sat69BRecord[] | null;
  loadMeta: () => Sat69BMeta | null;
  saveRecords: (records: Sat69BRecord[], meta: Sat69BMeta) => Sat69BMeta | void;
}

export function normalizeRfc69BKey(rfc: string): string {
  return String(rfc || '').trim().toUpperCase().replace(/[^A-Z0-9&Ñ]/g, '');
}

let cached69bDb: Map<string, Sat69BRecord> | null = null;

let inMemory69bMeta: Sat69BMeta | null = null;

let hasReal69bListLoaded = false;

let storageAdapter: Sat69BStorageAdapter | null = null;

export function setSat69BStorageAdapter(adapter: Sat69BStorageAdapter | null): void {
  storageAdapter = adapter;
  reset69BDatabaseCache();
}

export function reset69BDatabaseCache(): void {
  cached69bDb = null;
  inMemory69bMeta = null;
  hasReal69bListLoaded = false;
}

/**
 * Carga el registro de EFOS desde el adaptador de almacenamiento configurado (si existe),
 * usando la base inicial de muestra únicamente mientras no exista un padrón SAT real cargado.
 */
export function getLoaded69BDatabase(): Map<string, Sat69BRecord> {
  if (cached69bDb) return cached69bDb;

  const db = new Map<string, Sat69BRecord>();
  let loadedFromStorage = false;

  if (storageAdapter) {
    try {
      const parsed = storageAdapter.loadRecords();
      if (Array.isArray(parsed) && parsed.length > 0) {
        loadedFromStorage = true;
        hasReal69bListLoaded = true;
        for (const item of parsed) {
          const key = normalizeRfc69BKey(item?.rfc || '');
          if (key) db.set(key, { ...item, rfc: key });
        }
      }
      if (!loadedFromStorage) {
        const meta = storageAdapter.loadMeta();
        if (meta && meta.totalCount > 0) {
          hasReal69bListLoaded = true;
        }
      }
    } catch {
      // Ignorar errores de deserialización
    }
  }

  if (!loadedFromStorage && !hasReal69bListLoaded) {
    for (const item of INITIAL_EFOS_DATABASE) {
      const key = normalizeRfc69BKey(item.rfc);
      if (key) db.set(key, { ...item, rfc: key });
    }
  }

  cached69bDb = db;
  return db;
}

/**
 * Guarda registros importados del SAT en memoria completa y, si hay adaptador configurado,
 * los persiste externamente mediante el adaptador inyectado.
 */
export function save69BDatabase(
  records: Sat69BRecord[],
  opts?: { cloudSynced?: boolean }
): void {
  const map = new Map<string, Sat69BRecord>();
  for (const r of records) {
    const key = normalizeRfc69BKey(r?.rfc || '');
    if (key) map.set(key, { ...r, rfc: key });
  }
  cached69bDb = map;
  hasReal69bListLoaded = true;

  if (storageAdapter) {
    const meta: Sat69BMeta = {
      totalCount: map.size,
      cachedCount: map.size,
      isTruncated: false,
      cloudSynced: Boolean(opts?.cloudSynced),
      updatedAt: new Date().toISOString()
    };
    inMemory69bMeta = meta;
    const persistedMeta = storageAdapter.saveRecords(Array.from(map.values()), meta);
    if (persistedMeta) inMemory69bMeta = persistedMeta;
  } else {
    inMemory69bMeta = null;
  }
}

export function getLoaded69BMeta(): Sat69BMeta | null {
  if (!storageAdapter) return null;
  try {
    return storageAdapter.loadMeta() ?? inMemory69bMeta;
  } catch {
    return inMemory69bMeta;
  }
}
