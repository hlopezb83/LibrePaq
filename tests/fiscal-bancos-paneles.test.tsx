import { expect, test } from 'bun:test';
import { render, panels } from './fiscal-bancos-render';

const markers: Record<string,string[]> = {
  activos:['30,000.00','AF-001'], bancos:['102-01-001','REF-001'], cartera:['Control de Cartera PPD','31 Oct 2025'],
  diot:['Proveedor de servicios','160.00'], inpc:['Catálogo Oficial','INEGI'],
  inventario:['Compras Netas','220.00'], nomina:['Nómina 1.2','SIN NÓMINA EN PERIODO'],
  padron:['Padrón Fiscal por RFC','Lista 69-B'], cierre:['Papel de Trabajo Fiscal','17 de noviembre de 2025'],
};
for(const [name,view] of Object.entries(panels)){
  test('la pantalla de '+name+' conserva la información en modo de lectura', () => {
    for(const locked of [false,true]){
      const html=render(view,locked);
      expect(markers[name]).toHaveLength(2);
      for (const marker of markers[name] ?? []) expect(html).toContain(marker);
      expect(html).not.toContain('NaN');
      if(name==='activos') {
        const label = /<caption id="([^"]+)"/.exec(html)?.[1];
        expect(label).toBeTruthy();
        expect(html).toContain('aria-labelledby="'+label+'"');
      }
      if (locked && name==='cierre') expect(html).toContain('Solo lectura');
      if (locked && name==='padron') expect(html).toContain('Modo solo lectura');
    }
  });
}
