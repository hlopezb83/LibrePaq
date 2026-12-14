import {expect,test} from 'bun:test';
import {AuthCredentialsForm} from '../src/components/auth/AuthCredentialsForm';
import {AuthModeTabs,AuthForgotHeader,AuthActiveSessionPanel} from '../src/components/auth/AuthModalSubcomponents';
import {useInicioSesion} from '../src/components/auth/AuthModal';
import {PanelDeAcceso} from '../src/components/auth/PanelDeAcceso';
import {useRestablecerClave} from '../src/views/ResetPasswordView';
import {RestablecerClave} from '../src/views/RestablecerClave';
import {SolicitudDeEnlace} from '../src/views/SolicitudDeEnlace';
import {useDespachoVacio} from '../src/components/workspace/WorkspaceEmptyView';
import {EncabezadoDelDespacho} from '../src/components/workspace/EncabezadoDelDespacho';
import {useEstadoDialogo} from '../src/components/ui/ModalShell';
import {DialogoBase} from '../src/components/ui/DialogoBase';
import {Button,Input} from '../src/components/ui';
import {exercise} from './fiscal-bancos-transiciones';
import {controls} from './fiscal-bancos-elementos';
import {render} from './fiscal-bancos-render';
import {noop,dialog,user} from './identidad-escenarios';

test('Registro, recuperación y vuelta al inicio limpian los mensajes anteriores',()=>{
  let closed=0;
  const steps=exercise(()=>useInicioSesion({...dialog,onClose:()=>closed++}),[
    state=>{
      expect(state.mode).toBe('signup');
      controls(PanelDeAcceso(state),AuthModeTabs)[0]!.onSelectMode('signin');
      state.setMessage({type:'error',text:'Reintentar'});
    },
    state=>{
      expect(state.mode).toBe('signin');
      controls(PanelDeAcceso(state),AuthCredentialsForm)[0]!.onForgotClick();
    },
    state=>{
      expect(state.mode).toBe('forgot');
      expect(state.message).toBeNull();
      controls(PanelDeAcceso(state),AuthForgotHeader)[0]!.onBackToSignIn();
    },
    state=>{
      expect(state.mode).toBe('signin');
      const credentials=controls(PanelDeAcceso(state),AuthCredentialsForm)[0]!;
      credentials.onPasswordChange('temporal');
      credentials.onToggleShowPassword();
    },
    state=>{
      expect(state.showPassword).toBe(true);
      const active=PanelDeAcceso({...state,user,hasActiveAccountSession:true});
      controls(active,AuthActiveSessionPanel)[0]!.onNavigateToDashboard!();
    }
  ]);
  expect(render(<PanelDeAcceso {...steps[1]!}/>)).toContain('Reintentar');
  expect(render(<PanelDeAcceso {...steps[2]!}/>)).toContain('correo');
  expect(steps.at(-1)?.password).toBe('');
  expect(steps.at(-1)?.showPassword).toBe(false);
  expect(closed).toBe(1);
});

test('La recuperación muestra un solo camino según la sesión y limpia el error al corregir el correo',()=>{
  const [state]=exercise(useRestablecerClave,[]);
  const ready={...state!,checkingSession:false};
  const reset=render(<RestablecerClave {...ready} errorMsg="Prueba otra clave"/>);
  expect(reset).toContain('id="new-password"');
  expect(reset).toContain('aria-describedby="reset-password-error"');
  expect(reset).toContain('id="confirm-password"');
  expect(reset).not.toContain('Solicitar nuevo enlace');
  expect(render(<RestablecerClave {...ready} success/>)).toContain('Contraseña actualizada');
  const expired={...ready,hasSession:false};
  const prompt=render(<RestablecerClave {...expired}/>);
  expect(prompt).toContain('Solicitar nuevo enlace');
  expect(prompt).not.toContain('id="new-password"');
  const form={...expired,showRecoveryRequest:true,errorMsg:'Revise su correo'};
  const resend=render(<RestablecerClave {...form}/>);
  expect(resend).toContain('aria-describedby="recovery-email-error"');
  expect(resend).toContain('Enviar nuevo enlace');
  expect(render(<RestablecerClave {...form} recoverySent/>)).toContain('Enlace enviado');
  const states=exercise(useRestablecerClave,[
    current=>{
      const button=controls(SolicitudDeEnlace(current),Button)[0]!;
      Reflect.apply(button.onClick!,undefined,[{}]);
      current.setErrorMsg('Inválido');
    },
    next=>{
      expect(next.showRecoveryRequest).toBe(true);
      const input=controls(SolicitudDeEnlace(next),Input)[0]!;
      Reflect.apply(input.onChange!,undefined,[{target:{value:user.email}}]);
    },
  ]);
  expect(states.at(-1)?.recoveryEmail).toBe(user.email);
  expect(states.at(-1)?.errorMsg).toBeNull();
});

test('Renombrar el despacho conserva el nombre al cancelar y se bloquea para consulta',()=>{
  let saved=0;
  const props={workspace:{id:'prueba',name:'Mi despacho',ownerEmail:'a@example.invalid'},
    onOpenNewCompanyWizard:noop,onCompanyRestored:noop,onRenameWorkspace:async()=>{saved++;}};
  const states=exercise(()=>useDespachoVacio(props),[
    state=>{
      const edit=controls(EncabezadoDelDespacho(state),Button)[0]!;
      Reflect.apply(edit.onClick!,undefined,[{}]);
    },
    state=>{
      expect(state.draftName).toBe(props.workspace.name);
      const input=controls(EncabezadoDelDespacho(state),Input)[0]!;
      Reflect.apply(input.onChange!,undefined,[{target:{value:'Borrador'}}]);
    },
    state=>{
      expect(state.draftName).toBe('Borrador');
      const input=controls(EncabezadoDelDespacho(state),Input)[0]!;
      Reflect.apply(input.onKeyDown!,undefined,[{key:'Escape',preventDefault:noop}]);
    }
  ]);
  const latest=states.at(-1)!;
  expect(latest.isEditingName).toBe(false);
  expect(saved).toBe(0);
  const locked=render(<EncabezadoDelDespacho {...latest} isCreationBlocked/>);
  expect(locked).toContain(props.workspace.name);
  expect(locked).not.toContain('Renombrar');
});

test('Escape respeta el menú abierto, el diálogo ocupado y evita un segundo cierre',()=>{
  let closes=0;
  let prevented=0;
  const [state]=exercise(()=>useEstadoDialogo({...dialog,title:'Aviso',titleId:'dialog-id',
    children:'Contenido',onClose:()=>closes++,usePortal:false}),[]);
  const event={key:'Escape',defaultPrevented:false,preventDefault:()=>prevented++,
    currentTarget:{querySelector:()=>null}};
  const base=DialogoBase(state!).props;
  const busy=DialogoBase({...state!,busy:true}).props;
  Reflect.apply(busy.onKeyDown,undefined,[event]);
  Reflect.apply(busy.onCancel,undefined,[event]);
  Reflect.apply(base.onKeyDown,undefined,[{...event,currentTarget:{querySelector:()=>({})}}]);
  expect(closes).toBe(0);
  expect(prevented).toBe(1);
  Reflect.apply(base.onKeyDown,undefined,[event]);
  Reflect.apply(base.onClose,undefined,[{}]);
  expect(closes).toBe(1);
  expect(prevented).toBe(2);
  const deferred=DialogoBase({...state!,deferClose:true}).props;
  Reflect.apply(deferred.onCancel,undefined,[event]);
  expect(closes).toBe(2);
  expect(prevented).toBe(3);
});
