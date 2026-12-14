import type { Efos69BStatus } from './types';
import { type Sat69BSituacion } from './sat-69b-precedence';

export interface Sat69BRecord {
  rfc: string;
  nombre: string;
  situacion: Sat69BSituacion;
  status: Efos69BStatus;
  fechaOficio?: string;
  publicacionDof?: string;
}

export function resolveSituacionAndStatus(
  situacionRaw: string
): { situacion: Sat69BRecord['situacion']; status: Efos69BStatus } | null {
  const upper = situacionRaw.trim().toUpperCase();
  if (!upper) return null;
  if (upper.includes('DEFINITIV')) {
    return { situacion: 'DEFINITIVO', status: 'DEFINITIVO_EFOS' };
  }
  if (upper.includes('DESVIRTUAD')) {
    return { situacion: 'DESVIRTUADO', status: 'DESVIRTUADO' };
  }
  if (upper.includes('SENTENCIA') || upper.includes('FAVORABLE')) {
    return { situacion: 'FAVORABLE', status: 'LIMPIO' };
  }
  if (upper.includes('PRESUNT')) {
    return { situacion: 'PRESUNTO', status: 'PRESUNTO_EFOS' };
  }
  return null;
}

export interface Sat69BHeaderColumns {
  dofByStatus: Partial<Record<Sat69BRecord['situacion'], number>>;
  oficioByStatus: Partial<Record<Sat69BRecord['situacion'], number>>;
}

export function detectHeaderColumns(tokens: readonly string[]): Sat69BHeaderColumns | null {
  const norm = tokens.map((t) =>
    t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  );
  if (!norm.some((h) => h.includes('rfc')) || !norm.some((h) => h.includes('situacion'))) {
    return null;
  }
  const findCol = (re: RegExp) => {
    const idx = norm.findIndex((h) => re.test(h));
    return idx >= 0 ? idx : undefined;
  };
  return {
    dofByStatus: {
      PRESUNTO: findCol(/publicaci[oó]?n.*dof.*presunt/),
      DESVIRTUADO: findCol(/publicaci[oó]?n.*dof.*desvirtu/),
      DEFINITIVO: findCol(/publicaci[oó]?n.*dof.*definitiv/),
      FAVORABLE: findCol(/publicaci[oó]?n.*dof.*(favorable|sentencia)/)
    },
    oficioByStatus: {
      PRESUNTO: findCol(/oficio.*presunt.*sat/) ?? findCol(/oficio.*presunt/),
      DESVIRTUADO: findCol(/oficio.*desvirtu.*sat/) ?? findCol(/oficio.*desvirtu/),
      DEFINITIVO: findCol(/oficio.*definitiv.*sat/) ?? findCol(/oficio.*definitiv/),
      FAVORABLE: findCol(/oficio.*(favorable|sentencia).*sat/) ?? findCol(/oficio.*(favorable|sentencia)/)
    }
  };
}

export function extractDofAndOficio(
  tokens: readonly string[],
  rfcIdx: number,
  situacion: Sat69BRecord['situacion'],
  headerCols: Sat69BHeaderColumns | null
): { publicacionDof: string; fechaOficio?: string } {
  const headerDofIdx = headerCols?.dofByStatus[situacion];
  const headerOficioIdx = headerCols?.oficioByStatus[situacion];
  if (headerDofIdx !== undefined) {
    const dof = tokens[headerDofIdx]?.trim() || '';
    const oficio = headerOficioIdx !== undefined ? tokens[headerOficioIdx]?.trim() : undefined;
    return { publicacionDof: dof, ...(oficio ? { fechaOficio: oficio } : {}) };
  }

  // Layout oficial SAT Listado_Completo_69-B.csv (20 columnas desde rfcIdx)
  if (tokens.length > rfcIdx + 6) {
    const offsetMap: Record<Sat69BRecord['situacion'], { dof: number[]; oficio: number[] }> = {
      PRESUNTO: { dof: [6, 5, 4], oficio: [3, 5] },
      DESVIRTUADO: { dof: [10, 9, 8], oficio: [7, 9] },
      DEFINITIVO: { dof: [14, 13, 12], oficio: [11, 13] },
      FAVORABLE: { dof: [18, 17, 16], oficio: [15, 17] }
    };
    const spec = offsetMap[situacion];
    const dof = spec.dof.map((o) => tokens[rfcIdx + o]?.trim() || '').find(Boolean) || '';
    const oficio = spec.oficio.map((o) => tokens[rfcIdx + o]?.trim() || '').find(Boolean);
    return { publicacionDof: dof, ...(oficio ? { fechaOficio: oficio } : {}) };
  }

  const c4 = tokens[rfcIdx + 4]?.trim() || '';
  const c5 = tokens[rfcIdx + 5]?.trim() || '';
  const c3 = tokens[rfcIdx + 3]?.trim() || '';
  const dof = /\d{2,4}[-/]\d{2}[-/]\d{2,4}/.test(c4) && !c5 ? c4 : c5 || c4;
  return { publicacionDof: dof, ...(c3 ? { fechaOficio: c3 } : {}) };
}
