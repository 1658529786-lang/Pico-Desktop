// Pasted short links often run into Chinese instructions. Split only at the
// known end of a supported address. Never hide a query, a fragment or a
// credential from validation, or rewrite free-form Unicode paths.
const shortNote=/^(https:\/\/filelib\.tgnsz\.com\/[a-z0-9_-]{1,160})(?=[\p{Script=Han}，。；、：！？（）【】“”])[^?#&/\\]*$/iu;
const previewNote=/^(https:\/\/pms\.tgnsz\.com\/workspace\/\d+\/markdown-preview\/?\?src=[^?#&]*?\.md)(?=[\p{Script=Han}，。；、：！？（）【】“”])[^?#&/\\]*$/iu;
function splitNote(raw){
  const short=shortNote.exec(raw);
  if(short)return short[1];
  const preview=previewNote.exec(raw);
  return preview&&markdownPreview(preview[1])?preview[1]:raw;
}
// The original intake is kept verbatim. Use this view for the prompt only.
export function separateDocumentText(text){
  return text.replace(/https:\/\/(?:filelib|pms)\.tgnsz\.com\/[^\s<>"\x60，。；]+/gi,raw=>{
    const link=splitNote(raw);
    return link===raw?raw:link+'\n'+raw.slice(link.length);
  });
}
export function documentLinks(text,{local=false,limit=Infinity}={}){
  const out=new Set();
  for(const match of text.matchAll(/(?:https?|file):\/\/[^\s<>"\x60，。；]+/gi)){
    // Validate both a URL-shaped Markdown label and its actual destination.
    // A credential in either must be caught before saving the original.
    for(const part of match[0].split(/\]\((?=https?:\/\/)/i)){
      if(!local&&/^file:/i.test(part))continue;
      let raw=part.replace(/\\_/g,'_').replace(/[）】、,;.!！]+$/u,'');
      for(const [start,end] of [['(',')'],['[',']']]){
        if(!raw.endsWith(end))continue;
        const extra=raw.split(end).length-raw.split(start).length;
        let n=0;
        while(n<extra&&raw.at(-n-1)===end)n++;
        if(n)raw=raw.slice(0,-n);
      }
      out.add(splitNote(raw));
      if(out.size>=limit)return [...out];
    }
  }
  return [...out];
}
const secretKey=/token|password|passwd|secret|signature|api.?key|^ticket$|^session(?:id)?$|^authorization$|^access_key$|^sig$/i;
export function hasCredentials(u){
  if(u.username||u.password)return true;
  const fragment=u.hash.slice(1);
  for(const params of [u.searchParams,new URLSearchParams(fragment),new URLSearchParams(fragment.split('?').pop())]){
    for(const key of params.keys()){
      if(secretKey.test(key)||/^code$/i.test(key)&&(params.has('state')||/\/(?:oauth2?|callback|login)(?:\/|$)/i.test(u.pathname)))return true;
    }
  }
  return false;
}
// Validate the embedded path without requesting it. The browser opens only
// the user's original preview URL with its encoded file name intact.
export function markdownPreview(value){
  if(typeof value!=='string'||value.length>8192||!/^https:\/\//i.test(value)||/[\x00-\x20\x7f\\]/.test(value))return null;
  const u=URL.parse(value);
  if(!u||u.port||hasCredentials(u)||u.searchParams.size!==1)return null;
  const id=/^\/workspace\/([1-9]\d{0,14})\/markdown-preview\/?$/.exec(u.pathname)?.[1];
  const source=u.searchParams.get('src');
  if(!id||!source?.startsWith('/api/projects/'+id+'/files/')||!source.endsWith('.md'))return null;
  const segments=source.slice(1).split('/');
  if(segments.length>24||segments.some(part=>{
    try{
      const decoded=decodeURIComponent(part);
      return !/^[\p{L}\p{M}\p{N}._()（）\[\]【】 +\-]{1,340}$/u.test(decoded)||decoded==='.'||decoded==='..';
    }catch{return true;}
  }))return null;
  const file=URL.parse(source,u);
  if(!file||file.origin!==u.origin||file.search||file.hash)return null;
  return {preview:u.href,attachment:file.href};
}
