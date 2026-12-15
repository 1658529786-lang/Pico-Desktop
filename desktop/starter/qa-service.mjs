// Only non-sensitive liveness and task counts are exposed on this local port.
import {createServer} from 'node:http';
import {list} from './work/chat-prd.mjs';
const port=Number(process.argv[3]);
if(process.argv[2]!=='serve'||!Number.isInteger(port)||port<1024||port>65535)throw Error('无效服务端口。');
const server=createServer((req,res)=>{
  if(req.method!=='GET'||req.headers.origin||req.headers.host!=='127.0.0.1:'+port||req.url!=='/health'){
    res.writeHead(404);res.end();return;
  }
  res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
  res.end(JSON.stringify({service:'Pico',status:'ready',total:list(1).total}));
});
process.once('SIGTERM',()=>{
  if(server.listening)server.close();
  else server.once('listening',()=>server.close());
});
server.listen(port,'127.0.0.1');
