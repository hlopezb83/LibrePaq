import { expect, test } from 'bun:test';
import { render, screenState } from './fiscal-bancos-render';
import { base, company } from './fiscal-bancos-escenarios';
import { noop, doc } from './cfdi-escenarios';
import { invoice,requestParams,requests,files,receipts } from './cfdi-consulta-datos';
import { parseCfdiPreview } from '../src/shared/cfdi-preview-parser';
import { SatMetadataReconcileModal } from '../src/views/cfdi/SatMetadataReconcileModal';
import { CfdiComplementoPagosPanel, CfdiComplementoCartaPortePanel } from '../src/views/cfdi/preview/CfdiComplementoPanels';
import { CfdiFacturaStampFooter } from '../src/views/cfdi/preview/CfdiFacturaStampFooter';
import { CfdiFacturaTab } from '../src/views/cfdi/preview/CfdiFacturaTab';
import { CfdiInvoicePreviewModal } from '../src/views/cfdi/preview/CfdiInvoicePreviewModal';
import { CfdiPolizaTab } from '../src/views/cfdi/preview/CfdiPolizaTab';
import { CfdiXmlTab } from '../src/views/cfdi/preview/CfdiXmlTab';
import { SatFielCredentialsCard } from '../src/views/cfdi/sat-soap/SatFielCredentialsCard';
import { SatFielDropzone } from '../src/views/cfdi/sat-soap/SatFielDropzone';
import { SatRequestsHistoryCard } from '../src/views/cfdi/sat-soap/SatRequestsHistoryCard';
import { SatSoapDownloadCard } from '../src/views/cfdi/sat-soap/SatSoapDownloadCard';
import { SatSoapFielPanel } from '../src/views/cfdi/sat-soap/SatSoapFielPanel';
import { useSatSoapFielManager } from '../src/views/cfdi/sat-soap/useSatSoapFielManager';

const phrases:Record<string,string>={
  metadatos:'Conciliador de Metadata SAT', recibo:'Recepción de Pagos 2.0',porte:'Complemento Carta Porte',
  sello:'Condiciones Comerciales y Fiscales',vista:'Inspector y Visor de CFDI',poliza:'Vista Previa Sugerida de Póliza',
  xml:'Estructura Jerárquica del XML',datos:'Conecta la e.firma',solicitudes:'Bitácora de Solicitudes',
  descarga:'Descarga de Facturas del Periodo',panel:'Descarga Masiva de Facturas SAT',
};

for(const locked of [false,true]){
  test('Consulta de XML, complementos y estado de descarga SAT en modo de lectura '+locked,()=>{
    const mutation={isPending:locked,mutate:noop};
    const cfdi=locked?doc:invoice;
    const guards={isReadOnlyClient:locked,isPeriodLocked:locked};
    const views={
      metadatos:<SatMetadataReconcileModal isOpen onClose={noop} company={company} cfdis={[cfdi]}/>,
      recibo:<CfdiComplementoPagosPanel pagos={receipts}/>,
      porte:<CfdiComplementoCartaPortePanel cartaPorte={{version:'3.1',idCcp:'CCP-PRUEBA',idCcpValid:false,transpInternac:'No',totalDistRec:50}}/>,
      sello:<CfdiFacturaStampFooter cfdi={cfdi} preview={parseCfdiPreview(cfdi)}/>,
      factura:<CfdiFacturaTab cfdi={cfdi} tipoLabel="Ingreso" emisorRfcCheck={null} receptorRfcCheck={null}/>,
      vista:<CfdiInvoicePreviewModal {...guards} cfdi={cfdi} accounts={base.accounts} onClose={noop} onContabilizar={noop} onDownloadXml={noop}/>,
      poliza:<CfdiPolizaTab isWriteBlocked={locked} cfdi={cfdi} autoPlan={null} onClose={noop} onContabilizar={noop}/>,
      xml:<CfdiXmlTab cfdi={cfdi} copiedText={null} copyToClipboard={noop} onRetryXml={noop} xmlError={locked?'Sin archivo':null}/>,
      datos:<SatFielCredentialsCard {...files} {...guards} fielStatus={null} passphrase="" setPassphrase={noop}
        keyBase64="" cerBase64="" handleCerSelect={noop} handleKeySelect={noop} generateTestFielMutation={mutation}
        saveFielMutation={mutation} generatedTestFiles={null}/>,
      adjuntos:<SatFielDropzone {...files} hasCer={locked} hasKey={locked} isReadOnlyClient={locked}/>,
      solicitudes:<SatRequestsHistoryCard satRequests={requests}/>,
      descarga:<SatSoapDownloadCard {...guards} tipoSolicitud="RECIBIDOS" setTipoSolicitud={noop}
        fechaInicial={requestParams.defaultStartDate} fechaFinal={requestParams.defaultEndDate} setFechaInicial={noop} setFechaFinal={noop}
        modoEjecucion="SANDBOX_CRYPTO" setModoEjecucion={noop} soapDownloadMutation={mutation}
        hasCredentials={!locked} satRequests={requests} onVerifyPending={noop} pendingCfdisCount={1} onBatchAutoPoliza={noop}/>,
      panel:<SatSoapFielPanel {...guards} {...requestParams} canManageFiscalConfig={!locked}/>,
    };
    for(const [title,view] of Object.entries(views)){
      const html=render(view,locked);
      if(title==='factura'||title==='vista'){
        const ids=[...html.matchAll(/aria-labelledby="([^"]+)"/g)].flatMap(match=>match[1]!.split(' '));
        expect(ids.length).toBeGreaterThan(0);
        for(const id of ids)expect(html.split('id="'+id+'"')).toHaveLength(2);
      }
      const plain=html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
      if(title==='adjuntos')expect(plain).toContain(locked?'solo lectura':'Arrastra aquí');
      else if(title==='factura')expect(plain).toContain(locked?'Vista reconstruida':'CFDI Versión 4.0');
      else expect(plain).toContain(phrases[title]!);
    }
  });
}
test('El panel SAT no inicia una descarga ni una verificación al abrirlo',()=>{
  const panel=screenState(()=>useSatSoapFielManager(requestParams));
  expect(panel.soapDownloadMutation.isPending).toBe(false);
  expect(panel.verifyPendingMutation.isPending).toBe(false);
  expect(panel.hasCredentials).toBe(false);
  expect(panel.fechaInicial).toBe(requestParams.defaultStartDate);
});
