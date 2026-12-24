// Pico self-v1 only. Derive the resource seals of the five reviewed arm64
// bundles in memory. No native code, entitlements, signing policy or update
// trust key is changed. Never accept an arbitrary app or a Developer ID image.
import {createHash} from 'node:crypto';
import {must} from './fix-guard.mjs';

export const templateVersion='1.1.14';
const appID='io.pico.qa.desktop';
const helpers=['','GPU','Plugin','Renderer'].map(kind=>{
  const name='Pico Helper'+(kind?' ('+kind+')':'');
  return ['Contents/Frameworks/'+name+'.app/',name,appID+'.helper'+(kind?'.'+kind.toLowerCase():'')];
});
export const bundles=[...helpers,['','Pico',appID]];
const hash=b=>createHash('sha256').update(b).digest();
const resourceFile='Contents/_CodeSignature/CodeResources';
const infoFile='Contents/Info.plist';
const execPath=(root,name)=>root+'Contents/MacOS/'+name;

// Only the exact layout in the pinned Apple-generated template is supported.
// See Apple's xnu/osfmk/kern/cs_blobs.h and TN3126. Check every existing code
// page and special slot, including both representations of the entitlements.
function directory(image,id,info,resources){
  const check=ok=>must(ok,'Unexpected Pico ad-hoc signature or code page: '+id);
  check(image.readUInt32LE(0)===0xfeedfacf&&image.readUInt32LE(4)===0x0100000c&&image.readUInt32LE(12)===2);
  const end=32+image.readUInt32LE(20);
  check(end>=48&&end<image.length&&image.readUInt32LE(end-16)===0x1d&&image.readUInt32LE(end-12)===16);
  const offset=image.readUInt32LE(end-8),size=image.readUInt32LE(end-4);
  check(offset>=end&&offset+size===image.length);
  const blob=image.subarray(offset);
  check(blob.readUInt32BE(0)===0xfade0cc0&&blob.readUInt32BE(8)===5);
  const parts=new Map();
  let pos=52;
  for(const [i,slot] of [0,2,5,7,0x10000].entries()){
    check(blob.readUInt32BE(12+i*8)===slot&&blob.readUInt32BE(16+i*8)===pos);
    const len=blob.readUInt32BE(pos+4);
    check(len>=8&&pos+len<=size);
    parts.set(slot,blob.subarray(pos,pos+len));
    pos+=len;
  }
  // codesign leaves a short tail in the aligned allocation. Its bytes are
  // part of the pinned template and must stay unchanged, not be zero-filled.
  check(pos===blob.readUInt32BE(4)&&size%16===0&&size-pos<32);
  check(parts.get(0x10000).equals(Buffer.from('fade0b0100000008','hex')));
  const cd=parts.get(0),start=cd.readUInt32BE(16),pages=cd.readUInt32BE(28);
  check(cd.readUInt32BE(0)===0xfade0c02&&cd.readUInt32BE(8)===0x20400&&cd.readUInt32BE(12)===2);
  check(cd.readUInt32BE(20)===88&&cd.readUInt32BE(24)===7&&cd.readUInt32BE(32)===offset&&
    cd.readUInt32BE(36)===0x2002000e&&pages===Math.ceil(offset/16384)&&cd.length===start+pages*32);
  check(start===88+id.length+1+7*32&&cd.subarray(88,start-7*32).equals(Buffer.from(id+'\0')));
  const slot=n=>cd.subarray(start+n*32,start+(n+1)*32);
  for(let n=0;n<pages;n++)check(slot(n).equals(hash(image.subarray(n*16384,Math.min(offset,(n+1)*16384)))));
  for(const [n,b] of [info,parts.get(2),resources,null,parts.get(5),null,parts.get(7)].entries())
    check(slot(-n-1).equals(b===null?Buffer.alloc(32):hash(b)));
  return {slot,cdhash:hash(cd).subarray(0,20)};
}

function seal(template,root,name,id,oldInfo,newInfo,resources){
  const image=Buffer.from(template.get(execPath(root,name)));
  const before=directory(image,id,oldInfo,template.get(root+resourceFile));
  // These are the only two mutable hashes. Re-read the complete directory
  // before the helper's new cdhash can be used by its parent.
  hash(newInfo).copy(before.slot(-1));
  hash(resources).copy(before.slot(-3));
  const after=directory(image,id,newInfo,resources);
  return {image,oldHash:before.cdhash,newHash:after.cdhash};
}

const row='\n\t\t<key>',appPrefix=row+'Resources/app/';
function nested(name,h){
  return row+'Frameworks/'+name+'.app</key>\n\t\t<dict>\n\t\t\t<key>cdhash</key>\n\t\t\t<data>\n\t\t\t'+
    h.toString('base64')+'\n\t\t\t</data>\n\t\t\t<key>requirement</key>\n\t\t\t<string>cdhash H"'+
    h.toString('hex')+'"</string>\n\t\t</dict>';
}
function fileEntry(file,bytes,modern){
  const key=appPrefix+file+'</key>';
  // macOS writes both the legacy files table and the files2 SHA-256 table.
  if(!modern)return key+'\n\t\t<data>\n\t\t'+createHash('sha1').update(bytes).digest('base64')+'\n\t\t</data>';
  return key+'\n\t\t<dict>\n\t\t\t<key>hash2</key>\n\t\t\t<data>\n\t\t\t'+
    hash(bytes).toString('base64')+'\n\t\t\t</data>\n\t\t</dict>';
}

// The two plist dictionaries have a contiguous ASCII-sorted Resources/app
// span. Keep all unrelated resource entries and rules byte-for-byte.
function table(xml,modern,changes,expected,children){
  const start=xml.indexOf(appPrefix),last=xml.lastIndexOf(appPrefix);
  const end=xml.indexOf(row,last+appPrefix.length);
  must(start>0&&end>last,'Missing Pico resource dictionary');
  let prefix=xml.slice(0,start);
  if(modern)for(const [name,{oldHash,newHash}] of children){
    const old=nested(name,oldHash);
    must(prefix.indexOf(old)>=0&&prefix.indexOf(old)===prefix.lastIndexOf(old),'Missing or duplicate helper seal');
    prefix=prefix.replace(old,nested(name,newHash));
  }
  const entries=new Map();
  for(const item of xml.slice(start+appPrefix.length,end).split(appPrefix)){
    const at=item.indexOf('</key>'),key=item.slice(0,at);
    must(at>0&&!item.includes(row)&&!entries.has(key)&&expected.has(key),'Unexpected Pico resource path');
    entries.set(key,appPrefix+item);
  }
  for(const [file,bytes] of changes)entries.set(file,fileEntry(file,bytes,modern));
  must(entries.size===expected.size&&[...expected].every(k=>entries.has(k)),'Incomplete Pico resource seal');
  return prefix+[...entries.keys()].sort().map(k=>entries.get(k)).join('')+xml.slice(end);
}
function resourcesFor(input,changes,expected,children){
  const xml=input.toString('utf8'),marker='\n\t<key>files2</key>\n',at=xml.indexOf(marker);
  must(at>0&&at===xml.lastIndexOf(marker)&&Buffer.from(xml).equals(input),'Unexpected Pico resource template');
  const old=table(xml.slice(0,at),false,changes,expected,children);
  const current=table(xml.slice(at),true,changes,expected,children);
  return Buffer.from(old+current);
}

export function sealMac(template,referenceInfo,edits,changes,expected){
  const children=new Map();
  for(const [root,name,id] of bundles){
    const original=template.get(root+resourceFile);
    const resources=root?original:resourcesFor(original,changes,expected,children);
    const result=seal(template,root,name,id,referenceInfo.get(root+infoFile),edits.get(root+infoFile),resources);
    if(root)children.set(name,result);
    edits.set(execPath(root,name),result.image);
    edits.set(root+resourceFile,resources);
  }
  return edits;
}
