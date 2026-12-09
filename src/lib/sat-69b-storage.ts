import {
  checkRfc69BStatus,
  dedupe69BRecordsByPrecedence,
  decodeSat69BCsvBytes,
  getLoaded69BDatabase,
  getLoaded69BMeta,
  merge69BCloudMatches,
  normalizeRfc69BKey,
  parseSat69BCsv,
  reset69BDatabaseCache,
  save69BDatabase,
  setSat69BStorageAdapter,
  type Sat69BMeta,
  type Sat69BParseResult,
  type Sat69BRecord,
  type Sat69BStorageAdapter
} from '../shared/sat-69b';

const STORAGE_KEY = 'librepaq_sat_69b_records_v1';
const META_STORAGE_KEY = 'librepaq_sat_69b_meta_v1';

export const browserSat69BStorage: Sat69BStorageAdapter = {
  loadRecords(): Sat69BRecord[] | null {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (!stored) return null;
      const parsed: unknown = JSON.parse(stored);
      return Array.isArray(parsed) && parsed.length > 0 ? (parsed as Sat69BRecord[]) : null;
    } catch {
      return null;
    }
  },

  loadMeta(): Sat69BMeta | null {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    try {
      const raw = window.localStorage.getItem(META_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as Sat69BMeta) : null;
    } catch {
      return null;
    }
  },

  saveRecords(records: Sat69BRecord[], meta: Sat69BMeta): Sat69BMeta | void {
    if (typeof window === 'undefined' || !window.localStorage) return meta;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
      window.localStorage.setItem(META_STORAGE_KEY, JSON.stringify(meta));
      return meta;
    } catch (err) {
      const truncatedMeta: Sat69BMeta = {
        totalCount: meta.totalCount,
        cachedCount: 0,
        isTruncated: true,
        cloudSynced: meta.cloudSynced,
        updatedAt: meta.updatedAt
      };
      try {
        window.localStorage.removeItem(STORAGE_KEY);
        window.localStorage.setItem(META_STORAGE_KEY, JSON.stringify(truncatedMeta));
      } catch {
        // Ignorar si meta tampoco cabe
      }
      console.warn('[SAT 69-B] Cuota de almacenamiento local excedida; padrón completo preservado en memoria:', err);
      return truncatedMeta;
    }
  }
};

let installed = false;

export function installBrowserSat69BStorage(): void {
  if (installed) return;
  if (typeof window !== 'undefined' && window.localStorage) {
    setSat69BStorageAdapter(browserSat69BStorage);
    installed = true;
  }
}

installBrowserSat69BStorage();

export {
  checkRfc69BStatus,
  dedupe69BRecordsByPrecedence,
  decodeSat69BCsvBytes,
  getLoaded69BDatabase,
  getLoaded69BMeta,
  merge69BCloudMatches,
  normalizeRfc69BKey,
  parseSat69BCsv,
  reset69BDatabaseCache,
  save69BDatabase,
  type Sat69BMeta,
  type Sat69BParseResult,
  type Sat69BRecord
};
