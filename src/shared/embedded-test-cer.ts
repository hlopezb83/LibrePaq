import { z } from 'zod';

const testCer = z.object({
  kind: z.literal('LIBRE_CONTPAQ_SAT_FIEL_CER_V1'),
  rfc: z.string().optional(), nombre: z.string().optional(), serialNumber: z.string().optional(),
  validFrom: z.string().optional(), validTo: z.string().optional(), publicKeyDerBase64: z.string().optional(),
});

export function readTestCer(text: string) {
  const input: unknown = JSON.parse(text);
  return testCer.parse(input);
}
