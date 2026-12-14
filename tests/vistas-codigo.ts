import {readFileSync} from 'node:fs';
import {expect} from 'bun:test';

// Verifica primero la cadena de composición y después las reglas en el código que realmente la implementa.
export function readView(path:string,...children:string[]){
  const folder=path.slice(0,path.lastIndexOf('/')+1);
  let contents=readFileSync(path,'utf8');
  for(const child of children){
    if(child.includes('#')){
      const [file,fn]=child.split('#');
      if(!file || !fn)throw Error('Falta archivo o función');
      const name=file.replace(/\.tsx?$/, '');
      expect(contents).toContain("from './"+name+"'");
      expect(contents).toContain(fn+'(');
      const source=readFileSync(folder+file,'utf8');
      expect(source).toMatch(new RegExp('function '+fn+'(?:<[^>]+>)?\\('));
      contents+='\n'+source;
      continue;
    }
    expect(contents).toContain("from './"+child+"'");
    expect(contents).toContain('<'+child);
    contents+='\n'+readFileSync(folder+child+'.tsx','utf8');
  }
  return contents.replaceAll('\r\n', '\n');
}
