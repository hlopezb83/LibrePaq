import { Database, Users } from 'lucide-react';
import { Button } from '../../components/ui';
import type { useCostoEstimado } from './LandingRoiCalculator';

export function ParametrosCosto(estado: ReturnType<typeof useCostoEstimado>) {
  const {
    numRfcs, setNumRfcs, numUsers, setNumUsers
  } = estado;
  return (
    <>
      <div className="space-y-1.5">
        <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider block">
          Escenarios Típicos de Despachos en México:
        </span>
        <div
          role="group"
          aria-label="Escenarios rápidos de despachos contables"
          className="flex flex-wrap gap-2"
        >
          {[
            { rfcs: 1, users: 1, label: '1 RFC · Independiente' },
            { rfcs: 12, users: 3, label: '12 RFCs · Despacho PyME' },
            { rfcs: 30, users: 6, label: '30 RFCs · Firma Mediana' }
          ].map((preset) => {
            const isActive = numRfcs === preset.rfcs && numUsers === preset.users;
            return (
              <Button
                key={preset.label}
                variant={isActive ? 'primary' : 'secondary'}
                size="sm"
                aria-pressed={isActive}
                onClick={() => {
                  setNumRfcs(preset.rfcs);
                  setNumUsers(preset.users);
                }}
                className="min-h-[40px] px-3 py-2"
              >
                {preset.label}
              </Button>
            );
          })}
        </div>
      </div>

      {/* Slider RFCs */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <label htmlFor="rfcs-slider" className="text-xs sm:text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Database className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
            <span>Empresas / RFCs Administrados:</span>
          </label>
          <span className="text-base sm:text-xl font-bold font-mono text-blue-700 bg-blue-50 px-3 py-0.5 sm:px-3.5 sm:py-1 rounded-lg border border-blue-200">
            {numRfcs === 1 ? '1 RFC' : `${numRfcs} RFCs`}
          </span>
        </div>
        <div className="min-h-[44px] flex items-center">
          <input
            id="rfcs-slider"
            name="rfcs"
            type="range"
            autoComplete="off"
            spellCheck={false}
            min="1"
            max="60"
            value={numRfcs}
            aria-valuemin={1}
            aria-valuemax={60}
            aria-valuenow={numRfcs}
            aria-valuetext={numRfcs === 1 ? '1 empresa o RFC administrado' : `${numRfcs} empresas o RFCs administrados`}
            onChange={(e) => setNumRfcs(Number(e.target.value))}
            className="w-full h-2.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-blue-600 [--slider-thumb-color:#2563eb] focus-visible:outline-2 focus-visible:outline-blue-600 focus-visible:outline-offset-4"
          />
        </div>
        <div className="flex justify-between text-[11px] text-slate-600 mt-1 font-mono">
          <span>1 Empresa</span>
          <span>30 Empresas</span>
          <span>60+ Empresas</span>
        </div>
      </div>

      {/* Slider Contadores / Máquinas */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <label htmlFor="users-slider" className="text-xs sm:text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Contadores / Computadoras Concurrentes:</span>
          </label>
          <span className="text-base sm:text-xl font-bold font-mono text-emerald-700 bg-emerald-50 px-3 py-0.5 sm:px-3.5 sm:py-1 rounded-lg border border-emerald-200">
            {numUsers} {numUsers === 1 ? 'Usuario' : 'Usuarios'}
          </span>
        </div>
        <div className="min-h-[44px] flex items-center">
          <input
            id="users-slider"
            name="users"
            type="range"
            autoComplete="off"
            spellCheck={false}
            min="1"
            max="12"
            value={numUsers}
            aria-valuemin={1}
            aria-valuemax={12}
            aria-valuenow={numUsers}
            aria-valuetext={`${numUsers} ${numUsers === 1 ? 'contador o máquina concurrente' : 'contadores o máquinas concurrentes'}`}
            onChange={(e) => setNumUsers(Number(e.target.value))}
            className="w-full h-2.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-emerald-600 [--slider-thumb-color:#059669] focus-visible:outline-2 focus-visible:outline-emerald-600 focus-visible:outline-offset-4"
          />
        </div>
        <div className="flex justify-between text-[11px] text-slate-600 mt-1 font-mono">
          <span>1 Contador</span>
          <span>6 Contadores</span>
          <span>12+ Contadores</span>
        </div>
      </div>
    </>
  );
}
