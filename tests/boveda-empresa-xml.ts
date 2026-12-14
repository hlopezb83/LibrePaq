export const companyId='empresa-actual';
export const rfc='AAA010101AAA';
export const other='BBB010101BBB';
export const stamp=(n:number)=>'11111111-2222-3333-4444-'+String(n).padStart(12,'0');
export function invoice(n:number,issuer=rfc,client=other,month='08'){
  return `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital"
    Version="4.0" Fecha="2026-${month}-15T10:00:00" SubTotal="100.00" Total="100.00" Moneda="MXN" MetodoPago="PPD" TipoDeComprobante="I">
    <cfdi:Emisor Rfc="${issuer}" Nombre="Emisor sintético"/>
    <cfdi:Receptor Rfc="${client}" Nombre="Cliente sintético"/>
    <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="01010101" Descripcion="Flete" Cantidad="1" ValorUnitario="100" Importe="100"/></cfdi:Conceptos>
    <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="${stamp(n)}"/></cfdi:Complemento></cfdi:Comprobante>`;
}
