import { expect, test } from 'bun:test';
import { QueryObserver } from '@tanstack/react-query';
import type { Proposal } from '../src/lib/librecarga/types';
import { Bandeja } from '../src/views/librecarga/Bandeja';
import { company, day, event } from './librecarga-fixtures';
import { conPantalla } from './piloto-dom';

test('La bandeja separa el REP pendiente, la póliza vinculada y la reversión registrada sin reutilizar el vínculo anterior',async()=>{
  const rows:Proposal[]=[
    {...event('rep',{reference:'P187'}),id:'pendiente'},
    {...event('rep',{reference:'P188'}),id:'vinculo',status:'linked',poliza_id:'ingreso-5'},
    {...event('rep',{reference:'P21',state:'cancelled',cancelledOn:day}),id:'baja',previous_poliza_id:'original'},
    {...event('rep',{reference:'P22',state:'cancelled',cancelledOn:day}),id:'reversa',status:'approved',
      previous_poliza_id:'original',poliza_id:'contraasiento'},
    {...event('sale',{reference:'F1034'}),id:'venta',status:'approved',poliza_id:'diario-19'},
  ];
  await conPantalla(async p=>{
    const observer=new QueryObserver<{rows:Proposal[];count:number}>(p.client,{
      queryKey:['lc',company,'inbox',0,'all'],enabled:false,initialData:{rows,count:rows.length},
    });
    const noop=()=>{};
    const opened:string[]=[];
    await p.render(<Bandeja q={observer.getCurrentResult()} connected relocating={false} page={0} filter="all"
      refresh={noop} onFilter={noop} onPage={noop} onSelect={id=>opened.push(id)}/>);
    const detail=(id:string)=>p.root.querySelector<HTMLButtonElement>('#lc-review-'+id)!;
    const status=(id:string)=>detail(id).closest('tr')!.cells[4]!.textContent;
    for (const id of ['pendiente','baja']) {
      expect(status(id)).toContain('Pendiente');
      expect(status(id)).not.toContain('en LibrePaq');
    }
    for (const id of ['vinculo','venta']) {
      expect(status(id)).toContain('Póliza vinculada en LibrePaq');
      expect(status(id)).not.toContain('Reversión');
    }
    expect(status('reversa')).toContain('Reversión en LibrePaq');
    expect(status('reversa')).not.toContain('Póliza vinculada');
    expect(detail('reversa').getAttribute('aria-label')).toContain('P22 · Aprobada · Baja');
    await p.click(detail('reversa'));
    await p.click(detail('vinculo'));
    expect(opened).toEqual(['reversa','vinculo']);
  });
});
