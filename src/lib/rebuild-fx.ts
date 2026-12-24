// Importes no negativos. Los cargos y abonos se redondean por partida como en PostgreSQL.
export const validRate=(rate:string)=>/^\d{1,6}(?:\.\d{1,8})?$/.test(rate) && /[1-9]/.test(rate);
export const cents=(s:string)=>BigInt(s.split('.')[0]!+(s.split('.')[1]??'').padEnd(2,'0'));
export function mxnCents(nominal:string,rate:string) {
  const [units,fraction='']=rate.split('.');
  return (cents(nominal)*BigInt(units+fraction.padEnd(8,'0'))+50000000n)/100000000n;
}
