import { expect, spyOn, test } from 'bun:test';
import { reportData } from './reportes-escenarios';
import { exercise } from './fiscal-bancos-transiciones';
import { controls } from './fiscal-bancos-elementos';
import { Button, SectionCard } from '../src/components/ui';
import { ContenidoDeclaracionAnual } from '../src/views/reportes/ContenidoDeclaracionAnual';
import { useDeclaracionAnual } from '../src/views/reportes/DeclaracionAnualTab';
import * as annualExcel from '../src/views/reportes/declaracionAnualExcelExport';

const scope = reportData();
const companyId = scope.common.company.id;
const props = { companyId, ejercicio: 2026 };

for (const result of ['indisponible', 'vacía', 'informada']) {
  test('El Excel anual distingue una consulta de pérdidas ' + result, async () => {
    const client = scope.client();
    client.removeQueries({ queryKey: ['annual-tax-losses', companyId] });
    const list = spyOn(client, 'ensureQueryData');
    if (result === 'indisponible') list.mockRejectedValue(new Error('Sin respuesta de pérdidas fiscales'));
    else list.mockResolvedValue(result === 'vacía' ? [] : scope.losses);
    const save = spyOn(annualExcel, 'exportDeclaracionAnualXlsx').mockResolvedValue(undefined);
    try {
      const [panel] = exercise(() => ContenidoDeclaracionAnual(useDeclaracionAnual(props)), [], client);
      const actions = controls(panel, SectionCard)[0]?.actions;
      const exportButton = controls(actions, Button).find(item => item.variant === 'export');
      if (!exportButton?.onClick) throw Error('Sin botón de exportación anual');
      Reflect.apply(exportButton.onClick, undefined, []);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(list.mock.calls[0]?.[0].queryKey).toEqual(['annual-tax-losses', companyId]);
      if (result === 'indisponible') expect(save).not.toHaveBeenCalled();
      else expect(save).toHaveBeenCalledWith(scope.annual, result === 'vacía' ? [] : scope.losses);
    } finally {
      list.mockRestore();
      save.mockRestore();
      client.clear();
    }
  });
}
