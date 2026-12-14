import {readFileSync} from 'node:fs';
import {expect} from 'bun:test';

// Verifica primero la cadena de composición y después las reglas en el código que realmente la implementa.
export function readView(path:string,...children:string[]){
  const folder=path.slice(0,path.lastIndexOf('/')+1);
  let contents=readFileSync(path,'utf8');
  for(const child of children){
    expect(contents).toContain("from './"+child+"'");
    expect(contents).toContain('<'+child);
    contents+='\n'+readFileSync(folder+child+'.tsx','utf8');
  }
  return contents;
}
