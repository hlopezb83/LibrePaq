import {test,expect} from 'bun:test';
import {computeAccountEditorState} from '../src/views/catalogo/account-editor.types';
import {accounts,ledger} from './catalogo-escenarios';

const check=(initialBalanceRaw:string)=>computeAccountEditorState({
  draftState:{...ledger.account,parentCode:'102-01',editingAccountId:ledger.account.id,formError:null,initialBalanceRaw},
  context:{accounts,parentAccounts:accounts.slice(0,1),isSaving:false},hasSetCurrency:true
});
test('El editor admite cero, vacío, miles agrupados y centavos',()=>{
  for(const text of ['0','','1000','1,000.01','.25'])expect(check(text).isSubmitDisabled).toBe(false);
});
test('El saldo inicial incompleto o ambiguo no se convierte en cero ni se recorta',()=>{
  for(const text of ['1.2.3','-','.','30-50','12,50','9e2','99999999999999999','3 MXN']){
    const state=check(text);
    expect(state.isSubmitDisabled).toBe(true);
    expect(state.submitDisabledTitle).toContain('saldo inicial válido');
  }
});
