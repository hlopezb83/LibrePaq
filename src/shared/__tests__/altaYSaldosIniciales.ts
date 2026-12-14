import { describe, expect, test } from 'bun:test';
import { toCents, validateDoubleEntryMovements, validateRfcModulo11, calculateRfcCheckDigit, fixRfcCheckDigit } from '../accounting-engine';
import { validateCompanyPayload } from '../../server/validators';

export function probarAltaYSaldosIniciales() {
  describe('Company Onboarding Wizard & Opening Journal Entry', () => {
    test('validates Persona Moral (12 chars) and Persona Física (13 chars) onboarding payloads', () => {
      // Persona Moral
      const moralPayload = validateCompanyPayload({
        name: 'ACEROS DEL NORTE S.A. DE C.V.',
        rfc: 'ano2101019k2',
        regimenFiscal: '601 - General de Ley Personas Morales',
        codigoPostal: '64000',
        currentYear: 2026,
        currentPeriod: 10,
        initialBankName: 'BBVA México',
        initialBankAccount: '0123456789',
        initialBankBalance: 75000,
        createOpeningEntry: true
      });

      expect(moralPayload.rfc).toBe('ANO2101019K2');
      expect(moralPayload.name).toBe('ACEROS DEL NORTE S.A. DE C.V.');
      expect(moralPayload.initialBankBalance).toBe(75000);
      expect(moralPayload.createOpeningEntry).toBe(true);

      // Persona Física
      const fisicaPayload = validateCompanyPayload({
        name: 'JUAN PEREZ GONZALEZ',
        rfc: 'PEGJ850615HA8',
        regimenFiscal: '612 - Personas Físicas con Actividades Empresariales y Profesionales',
        codigoPostal: '06700'
      });
      expect(fisicaPayload.rfc).toBe('PEGJ850615HA8');
      expect(fisicaPayload.codigoPostal).toBe('06700');

      // Invalid RFC length throws AccountingInvariantError
      expect(() => {
        validateCompanyPayload({
          name: 'EMPRESA INVALIDA',
          rfc: 'RFC_INVALIDO_LARGO_9999'
        });
      }).toThrow('Razón social y RFC válido');
    });

    test('validates RFC check digit using official SAT Weighted Sum Modulo 11', () => {
      // Persona Física válida con dígito 8
      const resFisica = validateRfcModulo11('GODE561231GR8');
      expect(resFisica.isValidFormat).toBe(true);
      expect(resFisica.isValidCheckDigit).toBe(true);
      expect(resFisica.actualCheckDigit).toBe('8');
      expect(resFisica.expectedCheckDigit).toBe('8');
      expect(resFisica.expectedRfc).toBe('GODE561231GR8');
      expect(resFisica.offset).toBe(0);
      expect(resFisica.steps.length).toBe(12);

      // Persona Moral oficial SAT: BBVA México (BBA830831LJ2)
      const resBbva = validateRfcModulo11('BBA830831LJ2');
      expect(resBbva.isValidFormat).toBe(true);
      expect(resBbva.isValidCheckDigit).toBe(true);
      expect(resBbva.actualCheckDigit).toBe('2');
      expect(resBbva.expectedCheckDigit).toBe('2');
      expect(resBbva.offset).toBe(481);
      expect(resBbva.steps.length).toBe(11);

      // Persona Moral oficial SAT: Bimbo (BIM011108DJ5)
      const resBimbo = validateRfcModulo11('BIM011108DJ5');
      expect(resBimbo.isValidCheckDigit).toBe(true);
      expect(resBimbo.expectedCheckDigit).toBe('5');

      // Persona Moral oficial SAT: IMSS (IMS421231I45)
      const resImss = validateRfcModulo11('IMS421231I45');
      expect(resImss.isValidCheckDigit).toBe(true);
      expect(resImss.expectedCheckDigit).toBe('5');

      // Dígito verificador erróneo (modificado a '9') y autocorregir
      const resError = validateRfcModulo11('GODE561231GR9');
      expect(resError.isValidFormat).toBe(true);
      expect(resError.isValidCheckDigit).toBe(false);
      expect(resError.actualCheckDigit).toBe('9');
      expect(resError.expectedCheckDigit).toBe('8');
      expect(resError.expectedRfc).toBe('GODE561231GR8');
      expect(fixRfcCheckDigit('GODE561231GR9')).toBe('GODE561231GR8');

      // calculateRfcCheckDigit a partir de prefijo sin dígito verificador
      expect(calculateRfcCheckDigit('GODE561231GR')).toBe('8');
      expect(calculateRfcCheckDigit('BBA830831LJ')).toBe('2');
      expect(calculateRfcCheckDigit('BIM011108DJ')).toBe('5');

      // RFCs genéricos del SAT
      const resPubGen = validateRfcModulo11('XAXX010101000');
      expect(resPubGen.isValidFormat).toBe(true);
      expect(resPubGen.isValidCheckDigit).toBe(true);
      expect(resPubGen.isGeneric).toBe(true);

      const resExtr = validateRfcModulo11('XEXX010101000');
      expect(resExtr.isValidFormat).toBe(true);
      expect(resExtr.isValidCheckDigit).toBe(true);
      expect(resExtr.isGeneric).toBe(true);
    });

    test('generates strictly balanced opening journal entry (Asiento de Apertura)', () => {
      const initialBalanceMxn = 50000;
      const initialBalanceCents = toCents(initialBalanceMxn);
      expect(initialBalanceCents).toBe(5000000);

      const movements = [
        {
          id: 'mov-banco',
          polizaId: 'pol-apertura',
          accountId: 'acc-banco-01',
          accountCode: '102-01-001',
          accountName: 'Santander México Cta 01948271',
          referencia: 'APERTURA',
          concepto: 'Apertura de cuenta bancaria',
          cargo: initialBalanceMxn,
          abono: 0,
          cfdiUuid: null
        },
        {
          id: 'mov-capital',
          polizaId: 'pol-apertura',
          accountId: 'acc-capital-01',
          accountCode: '301-01-001',
          accountName: 'Capital Social Fijo',
          referencia: 'APERTURA',
          concepto: 'Aportación de Capital Social Inicial',
          cargo: 0,
          abono: initialBalanceMxn,
          cfdiUuid: null
        }
      ];

      // Must validate with double-entry invariant
      const validated = validateDoubleEntryMovements(movements);
      expect(validated.totalCargo).toBe(50000);
      expect(validated.totalAbono).toBe(50000);
      expect(validated.totalCargo - validated.totalAbono).toBe(0);

      // Imbalance by even $0.01 fails
      const unbalancedMovements = [
        { accountId: 'acc-banco-01', cargo: 50000.01, abono: 0, concepto: 'Apertura' },
        { accountId: 'acc-capital-01', cargo: 0, abono: 50000, concepto: 'Capital' }
      ];
      expect(() => validateDoubleEntryMovements(unbalancedMovements)).toThrow('Póliza descuadrada');
    });
  });
}
