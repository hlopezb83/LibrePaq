const RFC_NACIONAL_RE = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;

export interface DiotBatchValidationWarning {
  rfc: string; nombre: string; message: string;
}

/**
 * Valida líneas DIOT de 54 campos: devoluciones <= actos (Campos 9/11/13/15/17) y,
 * para extranjeros (05), presencia de ID fiscal (Campo 4), país (Campo 6) y jurisdicción si país = ZZZ (Campo 7).
 */
export function validateDiotBatchLines(
  rows: ReadonlyArray<{ rfc: string; nombre: string; batchLine: string }>
): DiotBatchValidationWarning[] {
  const warnings: DiotBatchValidationWarning[] = [];
  for (const r of rows) {
    const cols = r.batchLine.split('|');
    const checks: Array<[number, number, string]> = [
      [12, 11, 'Campo 13 devoluciones 16% supera Campo 12 actos pagados 16%'],
      [14, 13, 'Campo 15 devoluciones imp. tangibles 16% supera Campo 14 importaciones tangibles 16%'],
      [16, 15, 'Campo 17 devoluciones imp. intangibles 16% supera Campo 16 importaciones intangibles 16%'],
      [8, 7, 'Campo 9 devoluciones FN 8% supera Campo 8 actos FN 8%'],
      [10, 9, 'Campo 11 devoluciones FS 8% supera Campo 10 actos FS 8%']
    ];
    for (const [devIdx, actIdx, label] of checks) {
      const dev = Number(cols[devIdx] || 0);
      const act = Number(cols[actIdx] || 0);
      if (dev > act) warnings.push({ rfc: r.rfc, nombre: r.nombre, message: `${label} ($${dev} > $${act}).` });
    }
    if (cols[0] !== '15' && cols[1] === '87') {
      warnings.push({
        rfc: r.rfc,
        nombre: r.nombre,
        message: 'Campo 2 tipo de operación "87" (Global) solo es válido para tercero tipo "15".'
      });
    }
    if (cols[0] === '04') {
      const rfcCol = (cols[2] || r.rfc || '').trim().toUpperCase();
      if (!RFC_NACIONAL_RE.test(rfcCol)) {
        warnings.push({
          rfc: r.rfc,
          nombre: r.nombre,
          message: `Campo 3 RFC "${rfcCol}" no tiene formato válido de RFC nacional para tercero tipo "04".`
        });
      }
    }
    if (cols[0] === '05') {
      const push = (message: string) => warnings.push({ rfc: r.rfc, nombre: r.nombre, message });
      if (!(cols[3] || '').trim()) push('Campo 4 número de ID fiscal vacío para tercero extranjero (05).');
      if (!(cols[5] || '').trim()) push('Campo 6 país de residencia vacío para tercero extranjero (05).');
      else if (cols[5] === 'ZZZ' && !(cols[6] || '').trim()) {
        push('Campo 7 jurisdicción fiscal vacía: el país ZZZ requiere especificar la jurisdicción.');
      }
    }
  }
  return warnings;
}
