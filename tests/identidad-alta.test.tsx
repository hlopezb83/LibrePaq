import {test,expect} from 'bun:test';
import {render} from './fiscal-bancos-render';
import {states,dialog,noop} from './identidad-escenarios';
import {exercise} from './fiscal-bancos-transiciones';
import {useCompanyOnboardingWizard} from '../src/components/onboarding/useCompanyOnboardingWizard';

test('Se conservan los estados de acceso, ayuda, registro y alta del despacho',()=>{
  for(const [id,view] of Object.entries(states)){
    const html=render(view);
    expect(html.length).toBeGreaterThan(40);
    expect(html).not.toContain('NaN');
    if(id==='acceso')expect(html).toContain('Iniciar Sesión');
    if(id==='registro')expect(html).toContain('Crear Cuenta');
    if(id==='formulario')expect(html).toContain('Según constancia');
    if(id==='atencion')expect(html).toContain('alertdialog');
    if(id==='acciones')expect(html).toContain('Dar de baja');
    if(id==='moral')expect(html).toContain('AAA010101AAA');
  }
});

test('El asistente impide continuar sin identidad fiscal y conserva el límite de pasos',()=>{
  const steps=exercise(()=>useCompanyOnboardingWizard({...dialog,onCompanyCreated:noop}),[
    s=>s.nextStep(),s=>s.goToStep(3),s=>s.goToStep(9),s=>s.prevStep(),s=>s.prevStep(),s=>s.prevStep()
  ]);
  expect(steps[0]?.canProceedStep1).toBe(false);
  expect(steps[1]?.step).toBe(1);
  expect(steps.at(-1)?.step).toBe(1);
});
