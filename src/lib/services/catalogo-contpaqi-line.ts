import { normalizeMigrationAccountCode, isValidMigrationAccountCode } from './catalogo-migration-codes';

export function parseContpaqiSpaceLine(rawLine: string): {
  rawCode: string;
  rawName: string;
  rawParent: string;
  rawSat: string;
  rawTypeOrNat: string;
  rawBal: string;
} {
  const body = rawLine.replace(/^C\s+/i, '');
  const segments = body.split(/\s{2,}/).map((s) => s.trim()).filter(Boolean);
  let rawCode = '';
  let rawName = '';
  let tailTokens: string[] = [];

  if (segments.length >= 2) {
    const firstParts = segments[0]!.match(/^(\S+)\s+(.+)$/);
    if (firstParts) {
      rawCode = normalizeMigrationAccountCode(firstParts[1] ?? '');
      rawName = firstParts[2]!.trim();
      tailTokens = segments.slice(1).flatMap((s) => s.split(/\s+/)).filter(Boolean);
    } else {
      rawCode = normalizeMigrationAccountCode(segments[0]!);
      rawName = segments[1] ?? '';
      tailTokens = segments.slice(2).flatMap((s) => s.split(/\s+/)).filter(Boolean);
    }
  } else {
    const match = rawLine.match(/^C\s+(\S+)\s+(.+)$/i);
    if (match) {
      rawCode = normalizeMigrationAccountCode(match[1] ?? '');
      const words = (match[2] ?? '').trim().split(/\s+/);
      const peeled: string[] = [];
      while (words.length > 1) {
        const last = words[words.length - 1]!;
        const isSat = /^\d{3}\.\d{2}(?:\.\d+)?$/.test(last);
        const isType = /^(?:[A-L]|A[AD]|P[AD]|C[AD]|I[AD]|E[AD]|G[AD]|O[AD])$/i.test(last);
        const isBal = /^-?\$?[\d,]+(?:\.\d+)?$/.test(last) && !/^(?:19|20)\d{6}$/.test(last);
        const normLast = normalizeMigrationAccountCode(last);
        const isParent =
          !/^(?:19|20)\d{6}$/.test(last) &&
          (last.includes('-') || /^\d{8}$/.test(last) || /^\d{11}$/.test(last)) &&
          isValidMigrationAccountCode(normLast);
        if (isSat || isType || isBal || isParent) {
          peeled.unshift(words.pop()!);
        } else {
          break;
        }
      }
      rawName = words.join(' ').trim();
      tailTokens = peeled;
    }
  }

  let rawParent = '';
  let rawSat = '';
  let rawTypeOrNat = '';
  let rawBal = '';

  const hasContpaqiMetaTail =
    tailTokens.some((t) => /^(?:19|20)\d{6}$/.test(t)) ||
    (tailTokens.filter((t) => /^[01]$/.test(t)).length >= 2 && tailTokens.includes('11'));

  for (const tok of tailTokens) {
    if (/^\d{3}\.\d{2}(?:\.\d+)?$/.test(tok)) {
      rawSat = tok;
    } else if (/^(?:[A-L]|A[AD]|P[AD]|C[AD]|I[AD]|E[AD]|G[AD]|O[AD])$/i.test(tok)) {
      rawTypeOrNat = tok;
    } else if (/^(?:19|20)\d{6}$/.test(tok)) {
      continue;
    } else if (
      !rawParent &&
      (tok.includes('-') || /^\d{8}$/.test(tok) || /^\d{11}$/.test(tok)) &&
      isValidMigrationAccountCode(normalizeMigrationAccountCode(tok))
    ) {
      rawParent = normalizeMigrationAccountCode(tok);
    } else if (/^-?\$?[\d,]+(?:\.\d+)?$/.test(tok)) {
      const cleaned = tok.replace(/[$,]/g, '');
      const hasDecimalOrCurrency = tok.includes('.') || tok.includes('$') || tok.includes(',');
      if (hasContpaqiMetaTail && !hasDecimalOrCurrency) {
        continue;
      }
      if (!hasDecimalOrCurrency && cleaned === '11') {
        continue;
      }
      if (hasDecimalOrCurrency || Number(cleaned) > 100 || !rawBal) {
        rawBal = tok;
      }
    }
  }

  return { rawCode, rawName, rawParent, rawSat, rawTypeOrNat, rawBal };
}
