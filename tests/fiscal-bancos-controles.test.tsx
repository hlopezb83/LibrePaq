import { BankBookRows } from '../src/views/fiscal-bancos/BankBookRows';
import { ConfirmarDiferenciaUsd } from '../src/views/fiscal-bancos/ConfirmarDiferenciaUsd';
import { expect, test } from 'bun:test';
import { Children, isValidElement, type ComponentProps, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InlineConfirm } from '../src/components/ui';
import { AccountPickerCombobox } from '../src/components/account-picker/AccountPickerCombobox';
import { BankStatementRows } from '../src/views/fiscal-bancos/BankStatementRows';
import { ActivosFijosFilas } from '../src/views/fiscal-bancos/ActivosFijosFilas';
import { PadronIdentificacion } from '../src/views/fiscal-bancos/PadronIdentificacion';
import { PadronCuentas } from '../src/views/fiscal-bancos/PadronCuentas';
import { SAMPLE_ACCOUNT, SAMPLE_ASSET, SAMPLE_RECON } from './fiscal-bancos-datos';

function controls<T>(tree: ReactNode, type: (props: T) => ReactNode): T[] {
  const matches:T[] = [];
  Children.forEach(tree, node => {
    if (isValidElement<T>(node) && node.type === type) matches.push(node.props);
    else if (isValidElement<{children?:ReactNode}>(node)) matches.push(...controls(node.props.children, type));
  });
  return matches;
}

test('una conciliación no se borra por error y la confirmación se conserva hasta recibir respuesta', () => {
  const changes: (string | null)[] = [];
  const selected: string[] = [];
  const actions: string[] = [];
  let settled: (() => void) | undefined;
  const unmatched = SAMPLE_RECON.statementLines[0]!;
  const visibleLines = [unmatched, {...unmatched,id:'line-2',matchedMovementId:'mov-2',matchedPolizaFolio:'E-002'}];
  const props: ComponentProps<typeof BankStatementRows> = {
    visibleLines, toggleLine:id=>selected.push(id),isLocked:false,lockReason:'Periodo cerrado',
    isCreatePolizaPending:false,onCreatePolizaFromBank:()=>{},isUnmatchPending:false,
    onUnmatchBankLine:(id,options)=>{actions.push('separar '+id); settled=options?.onSettled;},
    onDeleteBankLine:(id,options)=>{actions.push('borrar '+id); settled=options?.onSettled;},
    confirmDeleteId:null,confirmUnmatchId:null,
    setConfirmDeleteId:id=>changes.push(id),setConfirmUnmatchId:id=>changes.push(id),
  };
  const ready = BankStatementRows(props);
  const html = renderToStaticMarkup(<table><tbody>{ready}</tbody></table>);
  expect(html).toContain('Eliminar movimiento bancario');
  expect(html).toContain('Desvincular esta línea');
  for(const row of ready) {
    if(isValidElement<{onClick: () => void}>(row)) row.props.onClick();
  }
  expect(selected).toEqual(['line-1']);
  const confirmations = controls(BankStatementRows({...props,confirmDeleteId:'line-1',confirmUnmatchId:'line-2'}),InlineConfirm);
  expect(confirmations).toHaveLength(2);
  confirmations[0]!.onConfirm();
  expect(changes).toHaveLength(0);
  settled?.();
  confirmations[1]!.onConfirm();
  expect(changes).toEqual([null]);
  settled?.();
  expect(changes).toEqual([null,null]);
  expect(actions).toEqual(['borrar line-1','separar line-2']);
});

test('al borrar un activo, cancelar y terminar la solicitud limpian la confirmación', () => {
  const states:(string | null)[] = [];
  const tree=ActivosFijosFilas({
    assets:[SAMPLE_ASSET],isDeleting:false,isWriteLocked:false,lockReason:undefined,
    onDeleteAsset:(id,options)=>{ states.push(id); options?.onSettled?.(); },
    confirmDeleteId:SAMPLE_ASSET.id,setConfirmDeleteId:id=>states.push(id),
  });
  const confirmation=controls(tree,InlineConfirm)[0]!;
  confirmation.onCancel();
  confirmation.onConfirm();
  expect(states).toEqual([null,SAMPLE_ASSET.id,null]);
});

test('el padrón sólo actualiza las dos cuentas con códigos reales y en modo editable', () => {
  const writes:string[] = [];
  for (const isReadOnly of [true,false]) {
    const tree=PadronCuentas({
      affectableAccounts:[SAMPLE_ACCOUNT], isReadOnly,tpRol:'PROVEEDOR',
      selectedExpenseAccountId:'',selectedContrapartidaId:'',
      setTpExpenseAcc:code=>writes.push('gasto '+code),setTpContrapartidaAcc:code=>writes.push('contra '+code),
    });
    const inputs = controls(tree,AccountPickerCombobox);
    expect(inputs).toHaveLength(2);
    for (const picker of inputs) {
      picker.onChange('ajena');
      picker.onChange(SAMPLE_ACCOUNT.id);
    }
    if (isReadOnly) expect(writes).toEqual([]);
  }
  expect(writes).toEqual(['gasto '+SAMPLE_ACCOUNT.code,'contra '+SAMPLE_ACCOUNT.code]);
});

test('el padrón diferencia una corrección de RFC de la identificación del proveedor extranjero', () => {
  for (const valid of [false,true]) {
    const html = renderToStaticMarkup(<PadronIdentificacion isReadOnly={false} tpRfc="AAA010101AAA"
      tpRfcRes={{isValidFormat:true,isValidCheckDigit:valid,expectedRfc:'AAA010101AAB',expectedCheckDigit:'B'}}
      tpNombre="Empresa" tpRol="PROVEEDOR" tpTipoTercero="05" tpIdFiscal="001" tpPais="USA" tpJurisdiccionFiscal=""
      onRfcChange={()=>{}} setTpNombre={()=>{}} setTpRol={()=>{}} setTpTipoTercero={()=>{}} setTpIdFiscal={()=>{}}
      setTpPais={()=>{}} setTpJurisdiccionFiscal={()=>{}} rfcError={undefined}/>);
    expect(html).toContain('Usar XEXX010101000');
    expect(html).toContain(valid ? 'RFC válido' : 'Corregir');
    if (valid) expect(html).not.toContain('Corregir');
  }
});

test('la confirmación de una diferencia en USD conserva el sentido del asiento y bloquea un doble envío', () => {
  for (const isUtilidad of [true, false]) {
    const log: string[] = [];
    let locked = false;
    const props: ComponentProps<typeof ConfirmarDiferenciaUsd> = {
      isLocked:false, hasUnsavedParams:false, existingExchangePoliza:{folio:8}, isUtilidad, diffAmt:101.02,
      exchangeLock:{tryAcquire:() => {
        if (locked) return false;
        locked = true;
        return true;
      }},
      setConfirmExchange:value => log.push(String(value)),
      genExchangePolizaMutation:{isPending:false,mutate:(_vars, options) => {
        log.push('enviada');
        options?.onSuccess?.();
      }},
    };
    for (const blocked of [{isLocked:true},{hasUnsavedParams:true},{diffAmt:0}]) {
      const confirmation = ConfirmarDiferenciaUsd({...props,...blocked});
      expect(isValidElement(confirmation)).toBe(true);
      controls(confirmation,InlineConfirm)[0]!.onConfirm();
      expect(log).toEqual([]);
    }
    const confirmation = ConfirmarDiferenciaUsd(props);
    const html=renderToStaticMarkup(confirmation);
    expect(html).toContain(isUtilidad ? 'Haber: 702-01' : 'Debe: 701-01');
    expect(html).toContain('101.02');
    expect(html).toContain('Ya existe póliza #8');
    const submit = controls(confirmation,InlineConfirm)[0]!.onConfirm;
    submit();
    submit();
    expect(log).toEqual(['enviada','false']);
  }
});

test('el teclado selecciona partidas libres y respeta el candado y los eventos de controles anidados', () => {
  const changes: string[] = [];
  const preventDefault = () => changes.push('tecla');
  const toggleMov = (id: string) => changes.push(id);
  const [first] = SAMPLE_RECON.bookMovements;
  const visibleMovements = [first!, { ...first!, movementId:'conciliada', isMatched:true }];
  for (const isWriteLocked of [true, false]) {
    const rows = BankBookRows({visibleMovements, isWriteLocked, toggleMov});
    const html = renderToStaticMarkup(<table><tbody>{rows}</tbody></table>);
    expect(html).toContain('Cruzado con Banco');
    for (const row of rows) {
      if (!isValidElement<{
        onClick: () => void;
        onKeyDown: (event: {key:string; target:string; currentTarget:string; preventDefault:()=>void}) => void;
      }>(row)) throw Error('Falta la fila');
      row.props.onClick();
      row.props.onKeyDown({key:'Enter',target:'botón',currentTarget:'fila',preventDefault});
      for (const key of [' ', 'Enter', 'Escape']) {
        row.props.onKeyDown({key,target:'fila',currentTarget:'fila',preventDefault});
      }
    }
    if (isWriteLocked) expect(changes).toEqual([]);
  }
  expect(changes).toEqual(['mov-1','tecla','mov-1','tecla','mov-1']);
});
