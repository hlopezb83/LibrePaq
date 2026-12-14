import { normalizePolizaImportDate, normalizePolizaImportTipo, parsePolizaImportPeriodo, parseStrictImportAmount, type RawImportGroup } from './poliza-import-formats';

function findPrioritizedCol(
  headers: readonly string[],
  patterns: readonly string[],
  excludePatterns: readonly string[] = []
): number {
  for (const p of patterns) {
    const idx = headers.findIndex(
      (h) => h.includes(p) && !excludePatterns.some((ex) => h.includes(ex))
    );
    if (idx >= 0) return idx;
  }
  return -1;
}

export function parseTabularGroups(tableRows: string[][], globalErrors: string[]): RawImportGroup[] {
  const headers = tableRows[0]!.map((h) =>
    h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  );
  const iFecha = findPrioritizedCol(headers, ['fecha']);
  const iTipo = findPrioritizedCol(headers, ['tipo']);
  const iGrupo = findPrioritizedCol(headers, ['folio', 'poliza', 'grupo'], ['concepto']);
  const iConceptoPol = findPrioritizedCol(
    headers,
    ['concepto poliza', 'concepto general', 'concepto_poliza', 'concepto'],
    ['concepto partida', 'concepto_partida', 'concepto mov', 'concepto_mov']
  );
  const iCuenta = findPrioritizedCol(headers, ['cuenta', 'codigo']);
  const iRef = findPrioritizedCol(headers, ['ref']);
  const iConceptoMov = findPrioritizedCol(headers, [
    'concepto partida',
    'concepto_partida',
    'concepto mov',
    'concepto_mov',
    'descripcion',
    'detalle'
  ]);
  const iCargo = findPrioritizedCol(headers, ['cargo', 'debe']);
  const iAbono = findPrioritizedCol(headers, ['abono', 'haber']);
  const iUuid = findPrioritizedCol(headers, ['uuid']);
  const iPeriodo = findPrioritizedCol(headers, ['periodo', 'mes contable']);

  if (iFecha < 0 || iCuenta < 0 || iCargo < 0 || iAbono < 0) {
    globalErrors.push('Faltan columnas requeridas (Fecha, Cuenta, Cargo, Abono).');
    return [];
  }

  const groupMap = new Map<string, RawImportGroup>();
  const folioDatesSeen = new Map<string, { fecha: string; firstKey: string }>();
  let lastGroupKey = '';

  for (let r = 1; r < tableRows.length; r += 1) {
    const cols = tableRows[r]!;
    const fecha = normalizePolizaImportDate(cols[iFecha] || '');
    const tipo = normalizePolizaImportTipo(iTipo >= 0 ? (cols[iTipo] || 'DIARIO') : 'DIARIO');
    const grupo = iGrupo >= 0 ? (cols[iGrupo] || '').trim() : '';
    const rowConceptoPol = iConceptoPol >= 0 ? (cols[iConceptoPol] || '').trim() : '';
    const concepto = rowConceptoPol || `Póliza importada ${fecha}`;
    const rawPeriodo = iPeriodo >= 0 ? (cols[iPeriodo] || '') : '';
    const periodo = parsePolizaImportPeriodo(rawPeriodo);
    const periodoKey = periodo === 13 ? '__P13' : '';
    const key = `${fecha}${periodoKey}__${tipo}__${grupo || concepto}`;
    let grp = groupMap.get(key);
    if (!grp) {
      grp = {
        key,
        fecha,
        tipo,
        folio: grupo || undefined,
        concepto,
        periodo: periodo ?? undefined,
        periodoInvalido: periodo === null ? rawPeriodo.trim() : undefined,
        warnings: [],
        rows: []
      };
      groupMap.set(key, grp);
      if (grupo) {
        const folioKey = `${tipo}${periodoKey}__${grupo}`;
        const prev = folioDatesSeen.get(folioKey);
        if (prev && prev.fecha !== fecha) {
          const msg = `Folio duplicado "${grupo}" (${tipo}) en fechas distintas (${prev.fecha} y ${fecha}).`;
          grp.warnings.push(msg);
          const firstGrp = groupMap.get(prev.firstKey);
          if (firstGrp && !firstGrp.warnings.includes(msg)) firstGrp.warnings.push(msg);
        } else if (!prev) {
          folioDatesSeen.set(folioKey, { fecha, firstKey: key });
        }
      }
    } else {
      if (rowConceptoPol && grp.concepto && rowConceptoPol !== grp.concepto) {
        const msg = `Fusión de partidas bajo folio "${grupo || key}" con conceptos distintos ("${grp.concepto}" / "${rowConceptoPol}").`;
        if (!grp.warnings.includes(msg)) grp.warnings.push(msg);
      }
      if (lastGroupKey && lastGroupKey !== key) {
        const msg = `Partidas no contiguas fusionadas en la póliza "${grupo || grp.concepto}" (${fecha}).`;
        if (!grp.warnings.includes(msg)) grp.warnings.push(msg);
      }
    }
    lastGroupKey = key;

    const cargo = parseStrictImportAmount(cols[iCargo]);
    const abono = parseStrictImportAmount(cols[iAbono]);
    grp.rows.push({
      code: cols[iCuenta] || '',
      ref: iRef >= 0 ? (cols[iRef] || '') : '',
      concepto: (iConceptoMov >= 0 ? cols[iConceptoMov] : '') || grp.concepto,
      cargo,
      abono,
      uuid: iUuid >= 0 && cols[iUuid] ? cols[iUuid]!.toUpperCase() : null
    });
  }
  return Array.from(groupMap.values());
}
