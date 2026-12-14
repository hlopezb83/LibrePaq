/**
 * Convierte un ArrayBuffer o Uint8Array a string Base64 compatible con navegador y Node.
 */
export function bufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

const CSF_SYSTEM_INSTRUCTION = `
Eres un asistente fiscal mexicano de alta precisión experto en documentos del SAT (Servicio de Administración Tributaria).
Tu labor es extraer los datos oficiales de la Constancia de Situación Fiscal (CSF) o Cédula de Identificación Fiscal.
Debes devolver ÚNICAMENTE un objeto JSON estrictamente válido con los siguientes campos:
- rfc: RFC oficial del contribuyente (12 caracteres para Persona Moral, 13 caracteres para Persona Física)
- name: Denominación o Razón Social oficial del contribuyente EXACTAMENTE como aparece en la Cédula de Identificación Fiscal / Constancia (en México para CFDI 4.0 y SAT es el nombre simplificado SIN régimen de capital ni tipo societario, por ejemplo "ELOGISTIX SHIPPING" y NUNCA "ELOGISTIX SHIPPING S. DE R.L. DE C.V."). Para Persona Física es el Nombre y Apellidos completos.
- personType: "MORAL" si el RFC es de 12 caracteres, o "FISICA" si es de 13 caracteres.
- codigoPostal: Código postal fiscal de 5 dígitos (ej: "66267").
- regimenFiscal: Clave SAT de 3 dígitos y descripción del régimen fiscal principal (ej: "601 - General de Ley Personas Morales" o "626 - Régimen Simplificado de Confianza").
- curp: CURP de 18 caracteres si es Persona Física, o null si es Persona Moral.
No agregues formato markdown, comillas triples ni texto explicativo. Solo el objeto JSON crudo.
`;

export function normalizeCsfMimeType(mimeType: string): 'application/pdf' | 'image/png' | 'image/jpeg' {
  return mimeType.includes('pdf')
    ? 'application/pdf'
    : mimeType.includes('png')
      ? 'image/png'
      : 'image/jpeg';
}

export function buildGeminiCsfRequestPayload(base64Data: string, normalizedMime: string) {
  return {
    contents: [
      {
        parts: [
          {
            inlineData: {
              mimeType: normalizedMime,
              data: base64Data
            }
          },
          {
            text: 'Extrae los datos fiscales de esta Constancia de Situación Fiscal (CSF) emitida por el SAT.'
          }
        ]
      }
    ],
    systemInstruction: {
      parts: [{ text: CSF_SYSTEM_INSTRUCTION }]
    },
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.1
    }
  };
}
