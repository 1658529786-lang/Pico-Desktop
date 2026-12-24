// The pinned 1.1.13 self channel contains an unsigned Electron container.
// Update only its same-width VERSIONINFO data. Never edit an installed EXE,
// an Authenticode image or any executable code. Rebuild affected indexes.
import {brotliCompressSync,brotliDecompressSync,constants as z} from 'node:zlib';
import {blockSize,digest,groupOf,parseGroup} from '../main/file-pack.mjs';
import {must} from './fix-guard.mjs';
import {WIN,appEdits,baseVersion,block,version,whole} from './self-source.mjs';

const compress=(data,q)=>brotliCompressSync(data,{params:{[z.BROTLI_PARAM_QUALITY]:q}});
const wide=s=>Buffer.from(s+'\0','utf16le');
const aligned=i=>Math.ceil(i/4)*4;
const exe='Pico.exe';
function tuple(v){
  const [a,b,c]=v.split('.').map(Number);
  must([a,b,c].every(i=>Number.isInteger(i)&&i>=0&&i<=65535),'Invalid Windows file version');
  return [a*65536+b,c*65536];
}
export function versionResource(input,from,to){
  must(from.length===to.length,'The Windows version resource requires a new image for a different field width');
  const source=Buffer.from(input),key=wide('VS_VERSION_INFO'),start=source.indexOf(key)-6;
  must(start>=0&&start%4===0&&source.lastIndexOf(key)===start+6,'Unexpected VERSIONINFO block');
  const end=start+source.readUInt16LE(start),fixed=aligned(start+6+key.length);
  must(end<=source.length&&source.readUInt16LE(start+2)===52&&source.readUInt16LE(start+4)===0&&
    source.readUInt32LE(fixed)===0xfeef04bd&&fixed+52<=end,'Invalid VS_FIXEDFILEINFO');
  const old=tuple(from),next=tuple(to);
  for(const i of [fixed+8,fixed+16]){
    must(source.readUInt32LE(i)===old[0]&&source.readUInt32LE(i+4)===old[1],'Unexpected fixed version');
    source.writeUInt32LE(next[0],i);source.writeUInt32LE(next[1],i+4);
  }
  for(const name of ['FileVersion','ProductVersion']){
    const s=wide(name),p=source.indexOf(s,fixed+52)-6,at=aligned(p+6+s.length);
    must(p>=fixed+52&&p+source.readUInt16LE(p)<=end&&at+wide(from).length<=p+source.readUInt16LE(p)&&
      source.readUInt16LE(p+2)===from.length+1&&source.readUInt16LE(p+4)===1&&
      source.subarray(at,at+wide(from).length).equals(wide(from)),'Unexpected Windows version string');
    wide(to).copy(source,at);
  }
  return source;
}
function imageEdits(archive){
  const head=block(archive,exe,0),pe=head.readUInt32LE(60),optional=pe+24;
  must(head.toString('ascii',0,2)==='MZ'&&head.toString('ascii',pe,pe+4)==='PE\0\0'&&
    head.readUInt16LE(pe+4)===0x8664&&head.readUInt16LE(optional)===0x20b&&
    head.readUInt32LE(optional+64)===0&&head.readBigUInt64LE(optional+112+8*4)===0n,
    'Refusing a signed, checksummed or unknown Windows container');
  const indexes=archive.files.get(exe)[4].flatMap((v,i)=>v>=0&&block(archive,exe,i).includes(wide('VS_VERSION_INFO'))?[i]:[]);
  must(indexes.length===1,'No unique VERSIONINFO in signed base data');
  const i=indexes[0],src=block(archive,exe,i),result=versionResource(src,baseVersion,version);
  must(versionResource(result,version,baseVersion).equals(src),'Version resource round-trip failed');
  return new Map([[i,result]]);
}
function groupIndex(archive,group,edits){
  const key='.pico-index/'+group+'.br';
  const original=JSON.parse(brotliDecompressSync(whole(archive,key),{maxOutputLength:64*blockSize}));
  must(original.format===1&&original.name===group,'Unexpected installer index');
  const rows=new Map(original.files.map(([name,size,refs])=>[name,[size,refs.map(i=>original.blocks[i])]]));
  for(const [name,[len,blocks]] of rows){
    const row=archive.files.get(name);
    must(row&&row[2]===len&&blocks.length===row[3].length&&blocks.every(([h],i)=>h===row[3][i]),
      'Base Windows index disagrees with its image');
  }
  const encode=body=>{
    const packed=body.length<64?null:compress(body,5);
    return [digest(body),body.length,packed&&packed.length<body.length?packed.length:-body.length];
  };
  for(const [name,data] of edits){
    if(name.startsWith('.')||groupOf(name)!==group)continue;
    if(Buffer.isBuffer(data)){
      const blocks=[];
      for(let pos=0;pos<data.length;pos+=blockSize)blocks.push(encode(data.subarray(pos,pos+blockSize)));
      rows.set(name,[data.length,blocks]);
    }else{
      const [,blocks]=rows.get(name);
      for(const [i,b] of data)blocks[i]=encode(b);
    }
  }
  const ids=new Map(),files=[],blocks=[];
  for(const name of [...rows.keys()].sort()){
    const [len,refs]=rows.get(name);
    files.push([name,len,refs.map(row=>{
      if(!ids.has(row[0])){ids.set(row[0],blocks.length);blocks.push(row);}
      return ids.get(row[0]);
    })]);
  }
  const data=compress(Buffer.from(JSON.stringify({format:1,name:group,files,blocks})),6);
  const length=blocks.reduce((sum,r)=>sum+Math.abs(r[2]),data.length);
  parseGroup(data,{name:group,start:0,index:data.length,hash:digest(data),length});
  return data;
}

export function windowsEdits(archive,changes){
  const result=appEdits(changes,WIN);
  const ini=whole(archive,'.pico.ini').toString();
  must(/^id=io\.pico\.qa\.desktop\s*$/m.test(ini)&&!/^isolated=yes/m.test(ini)&&
    ini.split('\r\n').filter(s=>s==='version='+baseVersion).length===1,'Unknown Windows installation metadata');
  result.set('.pico.ini',Buffer.from(ini.replace('version='+baseVersion,'version='+version)));
  result.set(exe,imageEdits(archive));
  for(const group of ['engine','desktop'])result.set('.pico-index/'+group+'.br',groupIndex(archive,group,result));
  return result;
}
