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
// A chat copy of [address](address) can escape the hash separators in the
// destination. Keep the complete page selector and preserve the original
// intake separately. Do not decode the file path or turn %26 into a separator.
const unescapeLink=s=>s.replace(/\\_/g,'_').replace(/\\&|&amp;/gi,'&');
// Chat clients often join a destination and the following note without a
// space. Match the Markdown delimiter, not a parenthesis in the file name.
// Do this before dropping URL-shaped labels so both can still be validated.
function markdownBoundaries(text){
  const start=/\]\(<?https?:\/\//gi;
  let out='',from=0,match;
  while((match=start.exec(text))){
    let depth=1,i=start.lastIndex;
    for(;i<text.length&&!/\s/.test(text[i]);i++){
      if(text[i]==='(')depth++;
      if(text[i]===')'&&--depth===0){
        if(i+1<text.length&&!/\s/.test(text[i+1])){
          out+=text.slice(from,i+1)+'\n';
          from=i+1;
        }
        break;
      }
    }
    start.lastIndex=i+1;
  }
  return from?out+text.slice(from):text;
}
// The original intake is kept verbatim. Use this view for the prompt only.
export function separateDocumentText(text){
  return markdownBoundaries(text).replace(/https?:\/\/[^\s<>"\x60，。；]+/gi,unescapeLink)
    .replace(/https:\/\/(?:filelib|pms)\.tgnsz\.com\/[^\s<>"\x60，。；]+/gi,raw=>{
    const link=splitNote(raw);
    return link===raw?raw:link+'\n'+raw.slice(link.length);
  });
}
// A URL in the visible label is not a second navigation. Check both for
// secrets, but use only the destination when preparing browser requests.
export function withoutAddressLabels(text){
  return text.replace(/\[https?:\/\/[^\]\r\n]+\]\((?=<?https?:\/\/)/gi,'(');
}
export function documentLinks(text,{local=false,limit=Infinity,targetsOnly=false}={}){
  const out=new Set();
  text=markdownBoundaries(text);
  if(targetsOnly)text=withoutAddressLabels(text);
  for(const match of text.matchAll(/(?:https?|file):\/\/[^\s<>"\x60，。；]+/gi)){
    // Validate both a URL-shaped Markdown label and its actual destination.
    // A credential in either must be caught before saving the original.
    for(const part of match[0].replace(/\]\($/,'').split(/\]\((?=https?:\/\/)/i)){
      if(!local&&/^file:/i.test(part))continue;
      let raw=unescapeLink(part).replace(/[）】、,;.!！]+$/u,'');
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

// The Axure viewer serves many unrelated PRDs from the same pathname.
// Accept only the submitted viewer + page, including legacy HTTP exports.
// No URL embedded in a parameter can select another origin/file.
function axureDocument(u){
  if(!u.hash||/%(?![\da-f]{2})/i.test(u.hash))return;
  const args=new URLSearchParams(u.hash.slice(1));
  for(const [key,v] of args){
    if(args.getAll(key).length!==1)return;
    if(key==='id'){if(!/^[a-z0-9_-]{1,80}$/i.test(v))return;}
    else if(key==='p'){
      if(!v.trim()||v.length>300||/[\x00-\x1f\x7f<>\\?#=\u202a-\u202e\u2066-\u2069\ufffd]|^\/|\/{2}|^[a-z][a-z0-9+.-]*:/iu.test(v))return;
    }else if(key==='sc'){if(!/^[012]$/.test(v))return;}
    else if(!['g','c','hi'].includes(key)||!/^[01]$/.test(v))return;
  }
  const page=args.get('p')||'',pageId=args.get('id')||'';
  if(page||pageId)return {type:'axure',link:u.href,page,pageId};
}
export function submittedDocument(value){
  if(typeof value!=='string'||value.length>8192||!/^https?:\/\/[^/]/i.test(value)||/[\0-\x20\\\x7f\u202a-\u202e\u2066-\u2069]/.test(value))return;
  const u=URL.parse(value);
  if(!u||!u.hostname||hasCredentials(u)||u.searchParams.has('code'))return;
  // Never fall through to the general reader with a malformed viewer URL.
  if(/^(?:(?:filelib|pms)\.(?:.+\.)?tgnsz\.com\.|(?:filelib|pms)\..+\.tgnsz\.com$|axure\.tcent\.cn\.)/i.test(u.hostname))return;
  if(u.hash&&/\/(?:start|index)\.html?$/i.test(u.pathname)){
    if(u.hostname==='axure.tcent.cn')return !u.port&&!u.search?axureDocument(u):undefined;
    // Exported Axure projects can also live under a different intranet
    // directory. Apply the same selected-page checks for a recognizable
    // viewer, without treating arbitrary index.html routes as Axure.
    if(/\/start\.html?$/i.test(u.pathname)&&!u.search&&/(?:^#|&)p=/.test(u.hash)&&/(?:^#|&)(?:id|g)=/.test(u.hash)&&
       !['pms.tgnsz.com','filelib.tgnsz.com'].includes(u.hostname))return axureDocument(u);
  }
  if(u.hostname==='filelib.tgnsz.com'){
    if(u.protocol==='https:'&&!u.port&&/^\/[A-Za-z0-9_-]{1,160}\/?$/.test(u.pathname)&&!u.search&&!u.hash)
      return {type:'filelib',link:u.href};
    return;
  }
  if(/^\/workspace\/\d+\/markdown-preview\/?$/i.test(u.pathname)){
    if(u.hostname==='pms.tgnsz.com'&&markdownPreview(value)&&!u.hash)return {type:'pms',link:u.href};
    return;
  }
  // Ordinary wiki, document, issue tracker, prototype and file-preview URLs
  // are read as presented by the browser. No fetching or URL derivation.
  return {type:'page',link:u.href};
}
export function hasDesktopDocument(text){
  return typeof text==='string'&&/https?:\/\//i.test(text)&&
    documentLinks(text,{targetsOnly:true}).some(link=>!!submittedDocument(link));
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
