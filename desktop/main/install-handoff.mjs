import fs from 'node:fs';
import {join,dirname,basename,relative} from 'node:path';

// A short lived, exclusive installer marker is created in the installation
// root, never in a project. The installer owns removal, even on process exit.
export function installHandoff(exe=process.execPath){
  const app=dirname(exe),marker=join(dirname(app),'.pico-updating');
  let handled='',timer;
  function read(){
    try{
      if(basename(app)!=='app'||basename(exe).toLowerCase()!=='pico.exe'||!fs.existsSync(marker))return;
      const st=fs.lstatSync(marker);
      if(!st.isFile()||st.nlink!==1||st.size>100||relative(fs.realpathSync.native(marker),marker)||
        !/^id=io\.pico\.qa\.desktop\r?$/m.test(fs.readFileSync(join(app,'.pico.ini'),'utf8')))return;
      const raw=fs.readFileSync(marker,'ascii');
      const m=/^PICO1 ([1-9]\d{0,9}) ([a-f0-9]{32}) ([0-2])$/.exec(raw);
      if(!m||Number(m[1])===process.pid)return;
      process.kill(Number(m[1]),0);
      return {raw,id:m[2],st};
    }catch{return;}
  }
  const reply=(request,state)=>{
    let fd;
    try{
      fd=fs.openSync(marker,'r+');
      const st=fs.fstatSync(fd);
      if(st.ino!==request.st.ino||st.dev!==request.st.dev||st.nlink!==1||fs.readFileSync(fd,'ascii')!==request.raw)return false;
      fs.writeSync(fd,Buffer.from(state),0,1,request.raw.length-1);
      return true;
    }catch{return false;}
    finally{if(fd!==undefined)fs.closeSync(fd);}
  };
  return {
    active:()=>!!read(),
    start(prepare){
      if(timer||basename(app)!=='app'||!fs.existsSync(join(app,'.pico.ini')))return;
      const tick=async()=>{
        const req=read();
        if(!req||req.id===handled||!req.raw.endsWith(' 0'))return;
        handled=req.id;
        try{
          await prepare(()=>reply(req,'1'));
        }catch{reply(req,'2');}
      };
      timer=setInterval(tick,550);
      timer.unref();
      void tick();
    },
    close(){clearInterval(timer);timer=null;}
  };
}
