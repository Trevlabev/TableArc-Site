import {handleOwnerSession,ownerAuthenticated,ownerRate} from './owner-session.mjs';
export {OwnerSessionStore} from './owner-session-store.mjs';
const OWNER_MODELS=new Set(['gpt-5.2','gpt-5.1','gpt-5','gpt-4.1','gpt-4.1-mini','gpt-4o','gpt-4o-mini']);
const routes = new Map([['/api/openai/v1/chat/completions','/v1/chat/completions'],['/api/openai/v1/responses','/v1/responses']]);
const MAX_BYTES=2_000_000, MAX_OUTPUT=32768, UPSTREAM_TIMEOUT_MS=180000;
const json=(status,data)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const error=(status,message,code)=>json(status,{error:{message,...(code?{code}:{})}});
// Incoming Request.signal is compatibility-gated in Workers. Keep the
// deadline even on runtimes without a usable incoming cancellation signal.
function upstreamSignal(request,deadline){
 const incoming=request.signal;
 if(!incoming||typeof incoming.addEventListener!=='function')return deadline;
 if(typeof AbortSignal.any==='function')return AbortSignal.any([incoming,deadline]);
 const controller=new AbortController();
 const cancel=()=>controller.abort();
 for(const signal of [incoming,deadline]){
  if(signal.aborted){cancel();break;}
  signal.addEventListener('abort',cancel,{once:true});
 }
 return controller.signal;
}
const ready=env=>typeof env?.API_RATE_LIMIT?.limit==='function';
async function throttle(request,env){
 if(!ready(env))return error(503,'Provider gateway is not configured');
 const ip=request.headers.get('CF-Connecting-IP');
 if(!ip)return error(503,'Provider gateway requires Cloudflare ingress');
 try{const result=await env.API_RATE_LIMIT.limit({key:'tablearc-lite:'+ip});if(result.success!==true){const response=error(429,'TableArc gateway rate limit reached; retry shortly');response.headers.set('Retry-After','60');return response;}}
 catch{return error(503,'Provider gateway temporarily unavailable');}
 return null;
}
async function readBounded(request){const reader=request.body?.getReader();if(!reader)throw Error('Missing body');let count=0;const chunks=[];try{for(;;){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>MAX_BYTES){await reader.cancel();throw Error('Request too large');}chunks.push(value);}}finally{reader.releaseLock();}const all=new Uint8Array(count);let offset=0;for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.byteLength;}return JSON.parse(new TextDecoder().decode(all));}
async function handleRequest(request,env){
 const url=new URL(request.url);
 if(url.pathname==='/api/health')return request.method==='GET'?json(ready(env)?200:503,{status:ready(env)?'ready':'unavailable',protocol:1,provider:'openai'}):error(405,'Method not allowed');
 if(url.pathname.startsWith('/api/owner/'))return handleOwnerSession(request,env);
 if(!url.pathname.startsWith('/api/'))return env.ASSETS.fetch(request);
 const diagnostic=url.pathname==='/api/provider/diagnostics';
 const target=routes.get(url.pathname);if((!target&&!diagnostic)||url.search)return error(404,'Unknown API route');
 if(request.method!=='POST')return error(405,'Method not allowed');
 if(request.headers.get('Origin')!==url.origin)return error(403,'Same-origin requests only');
 if(request.headers.get('Sec-Fetch-Site')==='cross-site')return error(403,'Same-origin requests only');
 const limited=await throttle(request,env);if(limited)return limited;
 if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))return error(415,'JSON required');
 const owner=request.headers.get('X-TableArc-Auth')==='owner-session';
 let auth=request.headers.get('Authorization')||'';
 if(owner){
  if(auth||!await ownerAuthenticated(request,env))return error(401,'Owner session expired or invalid','owner_session_invalid');
  const limit=await ownerRate(env,'OWNER_INFERENCE_LIMIT','owner-inference');if(limit)return limit;
  const key=String(env.TABLEARC_OWNER_OPENAI_KEY||'').trim();
  if(!/^[\x21-\x7e]{10,512}$/.test(key))return error(503,'Owner API key configuration is malformed','owner_key_malformed');
  auth='Bearer '+key;
 }else if(!/^Bearer [^\s]{10,512}$/.test(auth))return error(401,'Enter a valid provider API key','personal_key_missing_or_malformed');
 if(Number(request.headers.get('Content-Length'))>MAX_BYTES)return error(413,'Request too large');
 let body;try{body=await readBounded(request);}catch(e){return error(e.message==='Request too large'?413:400,'Invalid or oversized JSON request');}
 if(diagnostic){
  if(!body||Object.keys(body).length!==1||typeof body.model!=='string'||! /^[a-zA-Z0-9._:-]{1,160}$/.test(body.model))return error(400,'A concrete model ID is required','diagnostic_invalid_model');
  if(owner&&!OWNER_MODELS.has(body.model))return error(400,'Owner model or request limit exceeded','owner_request_limit');
  const start=Date.now(), deadline=AbortSignal.timeout(15000);
  const result=(status,stage,code)=>json(status,{ok:status===200,stage,code,httpStatus:status,elapsedMs:Date.now()-start,credentialMode:owner?'owner':'personal',model:body.model});
  try{
   const upstream=await fetch('https://api.openai.com/v1/models/'+encodeURIComponent(body.model),{headers:{Authorization:auth},redirect:'manual',signal:upstreamSignal(request,deadline)});
   await upstream.body?.cancel();
   if(upstream.status>=300&&upstream.status<400)return result(502,'upstream_transport','upstream_redirect_rejected');
   const code=({401:'key_rejected',403:'access_denied',404:'model_not_found',429:'rate_limit'})[upstream.status]||'upstream_error';
   return upstream.ok?result(200,'model_access','model_visible'):result(upstream.status,'model_access',code);
  }catch{return deadline.aborted?result(504,'upstream_transport','diagnostic_timeout'):request.signal?.aborted?result(499,'upstream_transport','client_cancelled'):result(502,'upstream_transport','connection_failed');}
 }
 if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.model!=='string'||!body.model.trim()||body.model.length>160||body.stream===true)return error(400,'Model and non-streaming request required');
 if(body.tools||body.tool_choice||body.previous_response_id||body.conversation||body.background||body.modalities||body.audio||body.file_ids)return error(400,'Unsupported provider capability');
 const allowed=target.endsWith('/responses')?['model','input','max_output_tokens','text','reasoning','store','stream','temperature','top_p']:['model','messages','max_completion_tokens','max_tokens','temperature','response_format','stream','top_p','frequency_penalty','presence_penalty','stop','seed'];
 if(Object.keys(body).some(k=>!allowed.includes(k)))return error(400,'Unsupported request field');
 const input=target.endsWith('/responses')?body.input:body.messages;
 if(!Array.isArray(input)||!input.length||input.length>256||input.some(m=>!m||!['user','assistant','system','developer'].includes(m.role)||typeof m.content!=='string'||Object.keys(m).some(k=>!['role','content'].includes(k))))return error(400,'Text messages required');
 if('max_tokens'in body&&'max_completion_tokens'in body)return error(400,'Conflicting output limits');
 for(const key of ['max_tokens','max_completion_tokens','max_output_tokens'])if(key in body&&(!Number.isInteger(body[key])||body[key]<1||body[key]>MAX_OUTPUT))return error(400,'Output limit out of range');
 if(owner&&(!OWNER_MODELS.has(body.model)||JSON.stringify(body).length>1_000_000||['max_tokens','max_completion_tokens','max_output_tokens'].some(k=>Number(body[k])>16384)))return error(400,'Owner model or request limit exceeded','owner_request_limit');
 const maxOutput=owner?16384:MAX_OUTPUT;
 if(target.endsWith('/responses')){body.store=false;body.max_output_tokens??=maxOutput;}else if(!('max_tokens'in body))body.max_completion_tokens??=maxOutput;
 body.stream=false;
 const deadline=AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
 let upstreamReceived=false;
 try{const upstream=await fetch('https://api.openai.com'+target,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'manual',signal:upstreamSignal(request,deadline)});
 upstreamReceived=true;
 if(upstream.status>=300&&upstream.status<400){await upstream.body?.cancel().catch(()=>{});return error(502,'Provider redirect rejected','upstream_redirect_rejected');}
 if(!upstream.ok){await upstream.body?.cancel().catch(()=>{});const messages={400:'Provider rejected the request or model configuration',401:'Provider rejected the API key',403:'Provider denied model or project access',404:'Provider model or endpoint not found',429:'Provider quota or rate limit reached'};return error(upstream.status,messages[upstream.status]||'Provider request failed',({400:'upstream_invalid_request',401:owner?'owner_upstream_key_rejected':'personal_upstream_key_rejected',403:'upstream_access_denied',404:'upstream_model_not_found',429:'upstream_rate_limit'})[upstream.status]||'upstream_request_failed');}
 return new Response(upstream.body,{status:upstream.status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
 }catch{if(deadline.aborted)return error(504,'Provider exceeded the 180-second gateway deadline','upstream_timeout');if(request.signal?.aborted)return error(499,'Client cancelled the request','client_cancelled');return upstreamReceived?error(502,'Provider response could not be processed','upstream_response_failed'):error(502,'Provider connection failed','upstream_connection_failed');}
}

export default {async fetch(request,env){
 const path=new URL(request.url).pathname;
 const operation=path==='/api/provider/diagnostics'?'model_access':routes.has(path)?'inference':null;
 if(!operation)return handleRequest(request,env);
 const requestId=crypto.randomUUID(), start=Date.now();
 let response;
 try{response=await handleRequest(request,env);}
 catch{response=error(502,'Provider gateway failed','gateway_internal_failure');}
 // Do not log user content, credentials, headers, IP, URL or model IDs.
 console.log(JSON.stringify({event:'tablearc_provider',requestId,operation,status:response.status,elapsedMs:Date.now()-start}));
 const headers=new Headers(response.headers);
 headers.set('X-TableArc-Request-Id',requestId);
 return new Response(response.body,{status:response.status,headers});
}};