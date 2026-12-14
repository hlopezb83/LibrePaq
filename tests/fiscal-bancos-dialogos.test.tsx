import { expect, test } from 'bun:test';
import { render, screenState } from './fiscal-bancos-render';
import { SAMPLE_ACCOUNT, SAMPLE_ASSET, SAMPLE_RECON } from './fiscal-bancos-datos';
import { ActivosFijosBajaModal } from '../src/views/fiscal-bancos/ActivosFijosBajaModal';
import { AddBankStatementLineModal } from '../src/views/fiscal-bancos/AddBankStatementLineModal';
import { BankCsvMapperModal } from '../src/views/fiscal-bancos/BankCsvMapperModal';
import { BankLinePolizaModal } from '../src/views/fiscal-bancos/BankLinePolizaModal';
import { BankPdfImportModal } from '../src/views/fiscal-bancos/BankPdfImportModal';
import { Importar69BModal } from '../src/views/fiscal-bancos/Importar69BModal';
import { useActivosFijos } from '../src/views/fiscal-bancos/useActivosFijos';
import { useConciliacionTabActions } from '../src/views/fiscal-bancos/useConciliacionTabActions';
import { useInventarioCosto } from '../src/views/fiscal-bancos/useInventarioCosto';
import { usePadronProveedores } from '../src/views/fiscal-bancos/usePadronProveedores';
import { usePapelDia17 } from '../src/views/fiscal-bancos/usePapelDia17';

const noop=()=>{};
const companyId=SAMPLE_ACCOUNT.companyId;
const accounts=[SAMPLE_ACCOUNT];
const period={year:2026,period:10,companyId,accounts,onFeedback:noop};
const fallbackDate='2026-10-31';
const ref={current:null};

for(const locked of [false,true]){
  test('Bancos y activos conservan títulos y captura con envío pendiente '+locked,()=>{
    const shared={isSubmitting:locked,onClose:noop,accounts};
    const views=[
      [<ActivosFijosBajaModal {...shared} asset={SAMPLE_ASSET} defaultDate={fallbackDate} onConfirm={noop} />, 'Baja / Enajenación de Activo Fijo'],
      [<AddBankStatementLineModal addBankModalRef={ref} isOpen bFecha={fallbackDate} setBFecha={noop} bRef="B-1" setBRef={noop}
        bDesc="Prueba de captura" setBDesc={noop} bTipo="CARGO" setBTipo={noop} bMonto={23.78} setBMonto={noop} onClose={noop}
        onAddBankLineSubmit={noop} isAddBankLinePending={locked} activeYear={2026} activePeriod={10} />, 'Registrar Movimiento en Estado de Cuenta'],
      [<BankLinePolizaModal {...shared} line={SAMPLE_RECON.statementLines[0]!} currentBankAccountId={SAMPLE_ACCOUNT.id}
        onSubmit={noop} />, 'Generar Póliza desde Movimiento Bancario'],
      [<BankPdfImportModal dialogRef={ref} isOpen onClose={noop} companyId={companyId} accountId={SAMPLE_ACCOUNT.id}
        isPeriodLocked={locked} onImported={noop} onFeedback={noop} />, 'Importar Estado de Cuenta PDF'],
      [<BankCsvMapperModal {...shared} fileName="octubre.csv" headers={['fecha','detalle','monto']} isOpen
        rows={[[fallbackDate,'Pago decimal','-43.12']]} fallbackDate={fallbackDate} onConfirmImport={noop}
        initialMapping={{preset:'AUTO',fechaCol:0,descripcionCol:1,referenciaCol:-1,amountMode:'SIGNED',montoCol:2,cargoCol:-1,abonoCol:-1}} />,
        'Mapear Columnas de Estado de Cuenta CSV'],
      [<Importar69BModal isOpen onClose={noop} onImportComplete={noop} />, 'Padrón Oficial Lista Negra SAT']
    ] as const;
    for(const [view,title] of views) {
      const html=render(view,locked);
      expect(html).toContain(title);
      expect(html).toContain('dialog');
      if(title.startsWith('Mapear'))expect(html).toContain('Pago decimal');
    }
    expect(render(<ActivosFijosBajaModal {...shared} asset={null} defaultDate={fallbackDate} onConfirm={noop} />)).toBe(render(null));
    expect(render(<Importar69BModal isOpen={false} onClose={noop} onImportComplete={noop} />)).toBe(render(null));
  });
}

test('Estado inicial de captura preserva ejercicio, cuentas y ausencia de edición o conciliación',()=>{
  const fa=screenState(()=>useActivosFijos(period));
  expect(fa.activePeriod).toBe(10);
  expect(fa.editingAssetId).toBeNull();
  const recon=screenState(()=>useConciliacionTabActions({...period,companyName:'Pruebas',companyRfc:'AAA010101AAA',
    effectiveBankId:SAMPLE_ACCOUNT.id,isWriteLocked:false,reconData:SAMPLE_RECON,reconFormula:null}));
  expect(recon.selectedLineIds).toEqual([]);
  expect(recon.isApplyingN1).toBe(false);
  const inv=screenState(()=>useInventarioCosto({targetCompanyId:companyId,targetYear:period.year,targetPeriod:period.period,
    periodLabel:'Octubre',accountsProp:accounts,notify:noop,isLocked:false}));
  expect(inv.data == null).toBe(true);
  const padron=screenState(()=>usePadronProveedores(period));
  expect(padron.affectableAccounts.map(a=>a.code)).toEqual([SAMPLE_ACCOUNT.code]);
  expect(padron.isEditing).toBe(false);
  const dia17=screenState(()=>usePapelDia17(period));
  expect(dia17.hasUnsavedParams).toBe(false);
});
