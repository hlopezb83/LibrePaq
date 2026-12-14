import { expect, mock, spyOn, test } from 'bun:test';
import { withBooks } from './repositorios-escenarios';
import { exportCompanyBackupBundle } from '../src/server/repositories/backup-restore.repo';
import { usePanelRespaldos } from '../src/views/ajustes/AjustesRespaldosTab';
import { PanelRespaldos } from '../src/views/ajustes/PanelRespaldos';
import { ConfirmacionRestauracion } from '../src/views/ajustes/ConfirmacionRestauracion';
import { Button, ModalShell } from '../src/components/ui';
import { company } from './fiscal-bancos-escenarios';
import { exercise } from './fiscal-bancos-transiciones';
import { controls } from './fiscal-bancos-elementos';
import { render } from './fiscal-bancos-render';
import * as files from '../src/lib/formatters';
import { useDirectorioEmpresas } from '../src/views/ajustes/AjustesDirectorioTab';
import { DirectorioEmpresas } from '../src/views/ajustes/DirectorioEmpresas';

const noop=()=>{};

test('La restauración a otro RFC requiere confirmación y permisos, sin escribir en la empresa activa',()=>{
  withBooks(other=>{
    const bundle=exportCompanyBackupBundle(other.id);
    const restore=mock(noop);
    const [state,confirmed]=exercise(()=>usePanelRespaldos({
      activeCompany:company,isExportingBackup:false,isRestoringBackup:false,
      pendingRestore:{bundle,backupRfc:other.rfc,backupName:other.name,polCount:0,accCount:bundle.accounts.length},
      confirmRestoreBackup:restore,cancelRestoreBackup:noop,handleExportBackup:noop,
      handleRestoreBackupFile:noop,handleImportCsvCatalog:noop,restoreInputRef:{current:null},
      csvCatalogInputRef:{current:null},canRestoreBackup:true,canImportCsv:true,
    }),[s=>s.setConfirmRfcText(' '+other.rfc.toLowerCase()+' ')]);
    const html=render(<PanelRespaldos {...state!}/>);
    expect(html).toContain('El RFC del respaldo no coincide');
    expect(html).toContain(other.rfc);
    const disabled=(estado:NonNullable<typeof state>)=>{
      const modal=controls(ConfirmacionRestauracion({estado}),ModalShell)[0]!;
      return controls(modal.footer,Button)[1]!.disabled;
    };
    expect(disabled(state!)).toBe(true);
    expect(disabled(confirmed!)).toBe(false);
    expect(disabled({...confirmed!,canRestoreBackup:false})).toBe(true);
    expect(restore).not.toHaveBeenCalled();
    const download=spyOn(files,'downloadCsvFile').mockImplementation(noop);
    try{
      const buttons=controls(PanelRespaldos(state!),Button);
      const template=buttons.find(button=>String(button.children).toLowerCase().includes('plantilla'));
      expect(template).toBeDefined();
      Reflect.apply(template!.onClick!,undefined,[]);
      expect(download.mock.calls[0]?.[0]).toContain('plantilla_catalogo_cuentas');
    } finally {download.mockRestore();}
  });
});

test('El directorio diferencia una búsqueda vacía del semáforo de empresas',()=>{
  const [,missing,monitor]=exercise(()=>useDirectorioEmpresas({
    companies:[company],activeCompany:company,setActiveCompanyId:noop,
    deleteCompanyMutation:{mutate:noop,isPending:false},confirmDeleteCompany:false,
    setConfirmDeleteCompany:noop,onConfigureFicha:noop,canViewDespachoMonitor:true,
    toast:{success:noop,error:noop},
  }),[s=>s.setCompanySearch('inexistente'),s=>{s.setCompanySearch('');s.setViewMode('semaforo');}]);
  expect(render(<DirectorioEmpresas {...missing!}/>)).toContain('No se encontraron empresas');
  expect(render(<DirectorioEmpresas {...monitor!}/>)).toContain('Tablero Semáforo');
});
