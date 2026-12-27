import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '../../components/ui';

export function DatosPartida({ label, number, children, className }: {
  label: string; number: number; children: ReactNode; className: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return <>
    <div className="lg:hidden">
      <Button variant="ghost" size="sm" aria-controls={id} aria-expanded={open}
        aria-label={label + ' de la partida ' + number} onClick={() => setOpen(value => !value)}
        leftIcon={<ChevronDown aria-hidden="true" className={open ? 'size-4 rotate-180' : 'size-4'} />}>
        {label}
      </Button>
    </div>
    <div id={id} className={(open ? 'flex ' : 'hidden lg:flex ') + className}>{children}</div>
  </>;
}
