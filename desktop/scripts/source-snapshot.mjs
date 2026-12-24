// A fresh directory and a single public input list prevent accidental history exports.
import fs from 'node:fs';
import {dirname,join} from 'node:path';
import {cache,version} from './paths.mjs';
import {checkedSources,publicTestCommand} from './check-public.mjs';
const source=checkedSources();
const root=join(cache,'source');
fs.mkdirSync(root,{recursive:true});
const out=fs.mkdtempSync(join(root,'Pico-Desktop-'+version+'-'));
const pkg=JSON.parse(source.get('desktop/package.json'));
pkg.scripts.test=publicTestCommand;
delete pkg.scripts.e2e;
source.set('desktop/package.json',Buffer.from(JSON.stringify(pkg,null,2)+'\n'));
source.set('README.md',source.get('desktop/PUBLIC.md'));
source.set('.gitattributes',Buffer.from('* -text\n'));
source.set('.gitignore',Buffer.from([
  'node_modules/','dist/','vendor/','.build/','.test/','outputs/','cases/','knowledge/','test-data/',
  '.env*','.codex/','.claude/','*.log','*.p12','*.pem','*.mobileprovision','*.dpapi','*.ipa','*.apk',
  '*.exe','*.dll','*.7z','*.zip','*.db','*.sqlite','settings.json','updates.json','*.local.*',''
].join('\n')));
for(const [name,bytes] of source){
  const path=join(out,name);fs.mkdirSync(dirname(path),{recursive:true});
  fs.writeFileSync(path,bytes,{flag:'wx'});
}
console.log(out);
