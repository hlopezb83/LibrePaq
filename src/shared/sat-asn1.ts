export function parseAsn1Length(
  bytes: Uint8Array,
  offset: number
): { length: number; headerSize: number } {
  const first = bytes[offset];
  if (first === undefined) return { length: 0, headerSize: 1 };
  if ((first & 0x80) === 0) {
    return { length: first, headerSize: 1 };
  }
  const numBytes = first & 0x7f;
  let length = 0;
  for (let i = 0; i < numBytes; i++) {
    const b = bytes[offset + 1 + i];
    if (b !== undefined) {
      length = length * 256 + b;
    }
  }
  return { length, headerSize: 1 + numBytes };
}

export function parseAsn1Time(bytes: Uint8Array, offset: number, len: number, tag: number): string {
  const raw = new TextDecoder('ascii').decode(bytes.subarray(offset, offset + len));
  if (tag === 0x17) {
    const yy = parseInt(raw.slice(0, 2), 10);
    const year = yy >= 50 ? 1900 + yy : 2000 + yy;
    const mm = raw.slice(2, 4);
    const dd = raw.slice(4, 6);
    const hh = raw.slice(6, 8);
    const min = raw.slice(8, 10);
    const ss = raw.slice(10, 12);
    return new Date(`${year}-${mm}-${dd}T${hh}:${min}:${ss}Z`).toISOString();
  }
  if (tag === 0x18) {
    const yyyy = raw.slice(0, 4);
    const mm = raw.slice(4, 6);
    const dd = raw.slice(6, 8);
    const hh = raw.slice(8, 10);
    const min = raw.slice(10, 12);
    const ss = raw.slice(12, 14);
    return new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}Z`).toISOString();
  }
  return new Date().toISOString();
}

export function extractSerialNumber(bytes: Uint8Array, offset: number, len: number): string {
  const slice = bytes.subarray(offset, offset + len);
  let allDigits = slice.length > 0;
  for (let i = 0; i < slice.length; i++) {
    const b = slice[i];
    if (b === undefined || b < 0x30 || b > 0x39) {
      allDigits = false;
      break;
    }
  }
  if (allDigits) {
    return new TextDecoder('ascii').decode(slice);
  }
  return Array.from(slice)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

function decodeAsn1String(bytes: Uint8Array, tag: number): string {
  if (tag === 0x0c) {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
  if (tag === 0x1e) {
    let out = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(((bytes[i] ?? 0) << 8) | (bytes[i + 1] ?? 0));
    }
    return out;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('latin1').decode(bytes);
  }
}

const RFC_BOUNDARY_REGEX = /(?:^|[^A-Z0-9&Ñ])([A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3})(?=$|[^A-Z0-9])/i;

export function parseSubjectRdn(
  bytes: Uint8Array,
  subValOffset: number,
  subLength: number
): { rfc?: string; cn?: string } {
  const subEnd = Math.min(bytes.length, subValOffset + subLength);
  let pos = subValOffset;
  let foundRdnNodes = false;
  let rfcFromOid: string | undefined;
  let rfcSecondary: string | undefined;
  let cnFromOid: string | undefined;

  while (pos < subEnd) {
    if (bytes[pos] !== 0x31) break;
    const setLen = parseAsn1Length(bytes, pos + 1);
    const setStart = pos + 1 + setLen.headerSize;
    const setEnd = Math.min(subEnd, setStart + setLen.length);
    if (setLen.length <= 0 || setStart >= subEnd) break;

    let setPos = setStart;
    while (setPos < setEnd && bytes[setPos] === 0x30) {
      const seqLen = parseAsn1Length(bytes, setPos + 1);
      const seqStart = setPos + 1 + seqLen.headerSize;
      const seqEnd = Math.min(setEnd, seqStart + seqLen.length);
      if (seqLen.length <= 0 || seqStart >= setEnd) break;

      if (bytes[seqStart] === 0x06) {
        const oidLen = parseAsn1Length(bytes, seqStart + 1);
        const oidStart = seqStart + 1 + oidLen.headerSize;
        const oidEnd = Math.min(seqEnd, oidStart + oidLen.length);
        if (oidEnd < seqEnd) {
          foundRdnNodes = true;
          const valTag = bytes[oidEnd] ?? 0x0c;
          const valLen = parseAsn1Length(bytes, oidEnd + 1);
          const strStart = oidEnd + 1 + valLen.headerSize;
          const strEnd = Math.min(seqEnd, strStart + valLen.length);
          const decoded = decodeAsn1String(bytes.subarray(strStart, strEnd), valTag).trim();

          const isAttrOid = oidEnd - oidStart === 3 && bytes[oidStart] === 0x55 && bytes[oidStart + 1] === 0x04;
          const attrCode = isAttrOid ? bytes[oidStart + 2] : undefined;

          if (attrCode === 0x2d) {
            const m = RFC_BOUNDARY_REGEX.exec(decoded.toUpperCase());
            if (m?.[1]) rfcFromOid = m[1].toUpperCase();
          } else if (attrCode === 0x03) {
            if (decoded) cnFromOid = decoded;
          } else if (attrCode !== 0x05 && !rfcSecondary) {
            const m = RFC_BOUNDARY_REGEX.exec(decoded.toUpperCase());
            if (m?.[1]) rfcSecondary = m[1].toUpperCase();
          }
        }
      }
      setPos = seqEnd;
    }
    pos = setEnd;
  }

  if (foundRdnNodes) {
    return { rfc: rfcFromOid ?? rfcSecondary, cn: cnFromOid };
  }

  const subSlice = bytes.subarray(subValOffset, subEnd);
  let subText: string;
  try {
    subText = new TextDecoder('utf-8', { fatal: true }).decode(subSlice);
  } catch {
    subText = new TextDecoder('latin1').decode(subSlice);
  }
  const rfcMatch = RFC_BOUNDARY_REGEX.exec(subText.toUpperCase());
  const cnMatch = subText.match(/CN=([^,\n/]+)/i);
  return {
    rfc: rfcMatch?.[1]?.toUpperCase(),
    cn: cnMatch?.[1]?.trim()
  };
}
