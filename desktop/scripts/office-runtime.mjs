import {join} from 'node:path';
import {copyFileSync,existsSync,readFileSync,readdirSync,mkdirSync,lstatSync,writeFileSync} from 'node:fs';
import {cache,image,desktop,rt,from,vendorPath,verify,run} from './paths.mjs';

export function prepareOffice(){
  const folder=join(image,'office'),src=join(desktop,'runtime');
  const packages=JSON.parse(readFileSync(join(src,'office.lock.json'),'utf8'));
  const files=['PicoOffice.class','THIRD-PARTY.txt'],notes=['Offline legacy document reader','Apache License 2.0. See individual archives for license and notices.',''];
  if(existsSync(folder)&&(lstatSync(folder).isSymbolicLink()||readdirSync(folder,{withFileTypes:true}).some(f=>!f.isFile())))
    throw Error('文档运行组件中不能有外部链接或子目录。');
  mkdirSync(folder,{recursive:true});
  for(const {code,sha256} of packages){
    if(!/^[A-Za-z0-9.-]+:[A-Za-z0-9.-]+:[A-Za-z0-9.-]+$/.test(code))throw Error('Invalid Maven coordinate');
    const [group,artifact,version]=code.split(':');
    const file=artifact+'-'+version+'.jar';
    const origin=from(join(cache,'vendor/prd-office',file),vendorPath('prd-office',file));
    copyFileSync(verify(origin,sha256),join(folder,file));
    notes.push(code+' https://repo.maven.apache.org/maven2/'+group.replaceAll('.','/')+'/'+artifact+'/'+version+'/'+file);
    files.push(file);
  }
  if(readdirSync(folder).some(s=>!files.includes(s)))throw Error('文档组件目录含未登记的文件。');
  run(join(rt,'jdk/bin/javac.exe'),['-encoding','UTF-8','-proc:none','-g:none','--release','17','-cp','*','-d','.',join(src,'PicoOffice.java')],{cwd:folder});
  writeFileSync(join(folder,'THIRD-PARTY.txt'),notes.join('\r\n')+'\r\n');
  return files.map(name=>'office/'+name);
}
