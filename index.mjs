import {readFile} from 'node:fs/promises';
import {request} from 'node:https';
import {createInterface} from 'node:readline';
export const info={id:'revnovel',name:'北棱改文',description:'北棱 Core 转发 · 1.1'};
class Fault extends Error {}
function fail(msg){throw new Fault(msg)}
function network(e,stage){
 const code=[e?.code,e?.cause?.code,e?.errors?.[0]?.code].find(c=>typeof c==='string'&&/^[A-Z][A-Z0-9_]{1,55}$/.test(c))||'UNKNOWN';
 const reason=/ENOTFOUND|EAI_AGAIN/.test(code)?'域名解析失败':/CERT|TLS|SSL|SELF_SIGNED|ISSUER/.test(code)?'TLS 证书或握手异常':/TIMEDOUT|TIMEOUT/.test(code)?'网络超时':/ENETUNREACH|EHOSTUNREACH/.test(code)?'网络不可达':/ECONNRESET|PREMATURE_CLOSE/.test(code)?'连接中断':/ECONNREFUSED/.test(code)?'连接被拒绝':'网络异常';
 return new Fault(stage+'：'+reason+'（'+code+'）');
}
function parse(data){
 try{return JSON.parse(data)}catch{fail('响应解析失败：'+(data.trimStart().startsWith('<')?'收到 HTML 网页':'JSON 格式异常'))}
}
function validate(out){
 if(typeof out!=='string'||!out.trim())fail('北棱未返回正文');
 if(/<\/?gametxt\b/i.test(out))fail('北棱返回了重复标签');
 return out.trim();
}
function choice(packet){
 if(packet?.error)fail('北棱返回错误事件');
 const c=packet?.choices?.[0];
 if(c?.finish_reason&&c.finish_reason!=='stop')fail('生成提前终止');
 return c;
}
export async function rewrite(text,key,signal){
 if(!/^sk-rw-[!-~]+$/.test(key))fail('请检查密钥中是否含有空格或非英文字符');
 const body=JSON.stringify({model:'rewrite4-flash/中温',stream:true,messages:[{role:'user',content:text}]});
 let stage='连接北棱',r;
 try{
  r=await new Promise((resolve,reject)=>{
   const req=request('https://revnovel.org/core/v1/chat/completions',{
    method:'POST',signal,headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',
    'Content-Length':Buffer.byteLength(body),Accept:'text/event-stream, application/json','Accept-Encoding':'identity'}
   },resolve);
   req.on('error',reject);
   req.end(body);
  });
  stage='读取北棱响应';
  const status=r.statusCode;
  if(status!==200)fail('北棱 HTTP '+status+({401:'，鉴权失败',403:'，访问被拒绝',429:'，请求受限'}[status]||''));
  if(/text\/html/i.test(r.headers['content-type']||''))fail('北棱返回 HTML 网页，请检查网络或站点验证');
  r.setEncoding('utf8');
  let out='',json='',mode='',bytes=0;
  const lines=createInterface({input:r,crlfDelay:Infinity});
  for await(let line of lines){
   bytes+=line.length;
   if(bytes>8000000)fail('北棱响应过大');
   line=line.trimStart();
   if(!line)continue;
   if(!mode)mode=line.startsWith('{')?'json':'sse';
   if(mode==='json'){json+=line+'\n';continue}
   if(line.startsWith('<'))fail('北棱返回 HTML 网页');
   if(!line.startsWith('data:'))continue;
   const data=line.slice(5).trim();
   if(!data)continue;
   if(data==='[DONE]')return validate(out);
   const c=choice(parse(data));
   if(typeof c?.delta?.content==='string')out+=c.delta.content;
  }
  if(!r.complete)fail('北棱响应中途断开');
  if(mode==='json')return validate(choice(parse(json))?.message?.content);
  fail(mode?'流式响应缺少 [DONE] 结束标记':'北棱响应为空');
 }catch(e){throw e instanceof Fault?e:network(e,stage)}
 finally{r?.destroy()}
}
let busy=false;
export async function init(router){
 router.post('/rewrite',async(req,res)=>{
  if(!req.user?.profile?.admin)return res.status(403).json({error:'仅限酒馆管理员账号'});
  const text=req.body?.text;
  if(typeof text!=='string'||[...text].length<60||[...text].length>20000)return res.status(400).json({error:'正文须为 60 至 20000 字'});
  if(busy)return res.status(429).json({error:'已有改写进行中'});
  busy=true;
  const controller=new AbortController();
  res.on('close',()=>controller.abort());
  const timeout=setTimeout(()=>controller.abort(),600000);
  res.set({'Content-Type':'application/json','Cache-Control':'no-store','X-Accel-Buffering':'no'});
  const beat=setInterval(()=>{res.write(' \n');res.flush?.()},12000);
  try{
   const key=(process.env.REVNOVEL_KEY|| (typeof req.body?.rewriteKey==='string'?req.body.rewriteKey:'')||await readFile(new URL('./key.txt',import.meta.url),'utf8').catch(()=>'')).trim();
   if(!/^sk-rw-\S+$/.test(key))fail('请先配置北棱密钥');
   const result=await rewrite(text,key,controller.signal);
   res.end(JSON.stringify({result}));
  }catch(e){
   if(!res.destroyed)res.end(JSON.stringify({error:controller.signal.aborted?'改写超时':e instanceof Fault?e.message:'插件内部错误'}));
  }finally{clearTimeout(timeout);clearInterval(beat);controller.abort();busy=false}
 });
}
