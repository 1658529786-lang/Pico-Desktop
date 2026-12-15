import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createServer} from 'node:http';
import {list,plan} from './work/chat-prd.mjs';

const sdk=name=>import(pathToFileURL(join(process.env.NODE_PATH,'@modelcontextprotocol/sdk/dist/esm',name+'.js')).href);
const [{Server},{ListToolsRequestSchema,CallToolRequestSchema}]=await Promise.all([sdk('server/index'),sdk('types')]);
const tools=[
 {name:'list_requirement_tasks',description:'列出本地提测任务',inputSchema:{type:'object',properties:{limit:{type:'integer',minimum:1,maximum:100}},additionalProperties:false}},
 {name:'get_chat_prd_plan',description:'按编号读取本地任务的需求资料和进度',inputSchema:{type:'object',properties:{taskId:{type:'string'}},required:['taskId'],additionalProperties:false}}
];
function instance(){
  const server=new Server({name:'pico-local',version:'1.0.0'},{capabilities:{tools:{}}});
  server.setRequestHandler(ListToolsRequestSchema,async()=>({tools}));
  server.setRequestHandler(CallToolRequestSchema,async({params})=>{
    try{
      const args=params.arguments||{};
      if(!tools.some(t=>t.name===params.name))throw Error();
      const value=params.name===tools[0].name?list(args.limit):plan(args.taskId);
      return {content:[{type:'text',text:JSON.stringify(value)}]};
    }catch{return {isError:true,content:[{type:'text',text:'本地任务不可用，请核对编号和项目。'}]};}
  });
  return server;
}
if(process.argv.includes('--dms-only'))throw Error('读取团队数据需要私有工程。');
if(process.env.REGRESSION_MCP_HTTP_PORT==='18766'){
  const {StreamableHTTPServerTransport}=await sdk('server/streamableHttp');
  createServer(async(req,res)=>{
    if(req.headers.host!=='127.0.0.1:18766'||req.headers.origin||req.method!=='POST'||req.url!=='/mcp'){
      res.writeHead(404);res.end();return;
    }
    const server=instance(),transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined});
    res.once('close',()=>void server.close());
    try{await server.connect(transport);await transport.handleRequest(req,res);}
    catch{if(!res.headersSent)res.writeHead(400);res.end();}
  }).listen(18766,'127.0.0.1');
}else{
  const {StdioServerTransport}=await sdk('server/stdio');
  await instance().connect(new StdioServerTransport());
}
