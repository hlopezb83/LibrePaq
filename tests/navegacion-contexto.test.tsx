import { act } from 'react';
import { UIModalProvider, useUIModal, type UIModalId } from '../src/context/UIModalContext';
import { conPantalla } from './piloto-dom';
import {test,expect} from 'bun:test';
import {navViews,navClient,navRoute,palette,companies} from './navegacion-escenarios';
import {render,screenState} from './fiscal-bancos-render';
import {exercise} from './fiscal-bancos-transiciones';
import {useCommandPaletteItems} from '../src/components/command-palette/useCommandPaletteItems';
import {reportData} from './reportes-escenarios';

test('Se conservan las vistas de navegación y las áreas de trabajo del despacho',()=>{
  for(const [id,view] of Object.entries(navViews)){
    const html=render(view,id==='soloLectura'||id==='privadoLectura',navClient(),navRoute(id));
    expect(html.length).toBeGreaterThan(100);
    if(id==='inicio')expect(html).toContain('Contenido de trabajo');
    if(id==='boveda')expect(html).toContain('Bóveda Digital');
    if(id==='bancos')expect(html).toContain('Tesorería');
    if(id==='reportes')expect(html).toContain('Calculando estados financieros');
    if(id==='ajustes')expect(html).toContain('Configuración y Ajustes');
    if(id==='buscar')expect(html).toContain('Banco Destino');
    if(id==='consulta')expect(html).not.toContain('Banco Destino');
  }
});
for(const flag of ['isReadOnlyClient','isOwner','isWorkspaceEmpty']){
  test('El buscador descarta cuentas al cambiar '+flag+' con el mismo texto',()=>{
    let blocked=false;
    const [before,after,again]=exercise(()=>useCommandPaletteItems({...palette,[flag]:blocked}),
      [()=>{blocked=true;},()=>{blocked=false;}]);
    expect(before?.some(item=>item.category==='ACCOUNTS')).toBe(true);
    expect(after?.some(item=>item.category==='ACCOUNTS')).toBe(false);
    expect(again?.some(item=>item.category==='ACCOUNTS')).toBe(true);
  });
}
test('No muestra resultados contables de la empresa anterior durante un cambio de RFC',()=>{
  const {polizas}=reportData();
  const items=(query:string)=>screenState(()=>useCommandPaletteItems({...palette,query,activeCompany:companies[1]!,
    polizas,accounts:palette.accounts}));
  expect(items('banco').filter(item=>item.category==='ACCOUNTS')).toHaveLength(0);
  const row=polizas[0]!;
  expect(items(String(row.folio)).filter(item=>item.category==='POLIZAS')).toHaveLength(0);
});

test('Los diálogos globales se abren por separado y cerrar todo restablece el auxiliar y las entregas', async () => {
  await conPantalla(async p => {
    let state!: ReturnType<typeof useUIModal>;
    function Observe() {
      state = useUIModal();
      return null;
    }
    await p.render(<UIModalProvider><Observe /></UIModalProvider>);
    const before = state;
    const actions: Record<UIModalId, () => void> = {
      COMPANY_WIZARD: state.openCompanyWizard, COMPANY_SWITCHER: state.openCompanySwitcher,
      AUTH: state.openAuth, SHORTCUTS: state.openShortcuts, COMMAND_PALETTE: state.openCommandPalette,
      WHATSAPP_ONBOARDING: state.openWhatsAppOnboarding, DELIVERABLES: state.openDeliverables
    };
    const ids = Object.keys(actions) as UIModalId[];
    const open = () => ids.filter(state.isModalOpen);
    expect(open()).toEqual([]);
    for (const id of ids) {
      await act(actions[id]);
      expect(open()).toEqual([id]);
      await act(() => state.closeModal(id));
      expect(open()).toEqual([]);
    }
    await act(() => {
      state.openLedger('cta-1');
      state.openDeliverables('DIA17');
      state.openModal('COMMAND_PALETTE');
    });
    expect(state.globalLedgerAccountId).toBe('cta-1');
    expect(state.deliverablesTab).toBe('DIA17');
    await act(state.closeLedger);
    expect(state.globalLedgerAccountId).toBeNull();
    expect(open()).toEqual(['COMMAND_PALETTE', 'DELIVERABLES']);
    await act(() => state.openLedger('cta-2'));
    await act(state.closeAllModals);
    expect(open()).toEqual([]);
    expect(state.globalLedgerAccountId).toBeNull();
    expect(state.deliverablesTab).toBe('DOSSIER');
    expect(state.openModal).toBe(before.openModal);
    expect(state.openCommandPalette).toBe(before.openCommandPalette);
    expect(state.openDeliverables).toBe(before.openDeliverables);
  });
});
