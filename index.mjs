import {readFile} from 'node:fs/promises';
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
export const info={id:'revnovel',name:'北棱改文',description:'仅转发正文到北棱 Core'};
export async function rewrite(text,key,signal){
 const r=await fetch('https://revnovel.org/core/v1/chat/completions',{
  method:'POST',signal,redirect:'error',
  headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
  body:JSON.stringify({model:'rewrite4-flash/中温',stream:true,messages:[{role:'user',content:text}]})
 });
 if(!r.ok)throw Error('北棱 HTTP '+r.status+'，请检查密钥、余额或服务状态');
 let out='';
 const lines=createInterface({input:Readable.fromWeb(r.body),crlfDelay:Infinity});
 for await(const line of lines){
  if(!line.startsWith('data:'))continue;
  const data=line.slice(5).trim();
  if(!data)continue;
  if(data==='[DONE]'){
   if(!out.trim()||/<\/?gametxt\b/i.test(out))throw Error('返回为空或包含重复标签');
   return out.trim();
  }
  const packet=JSON.parse(data);
  if(packet.error)throw Error('北棱返回错误');
  const choice=packet.choices?.[0];
  if(choice?.finish_reason && choice.finish_reason!=='stop')throw Error('生成提前终止');
  if(typeof choice?.delta?.content==='string')out+=choice.delta.content;
 }
 throw Error('未收到完整结束标记');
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
   if(!/^sk-rw-\S+$/.test(key))throw Error('请先配置北棱密钥');
   const result=await rewrite(text,key,controller.signal);
   res.end(JSON.stringify({result}));
  }catch(e){
   if(!res.destroyed)res.end(JSON.stringify({error:controller.signal.aborted?'改写超时':e.constructor===Error?e.message:'连接北棱失败或流格式异常'}));
  }finally{clearTimeout(timeout);clearInterval(beat);controller.abort();busy=false}
 });
}
