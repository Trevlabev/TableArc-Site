import test from 'node:test';import assert from 'node:assert/strict';import worker,{OwnerSessionStore} from './worker.mjs';
const base='https://lite.example';
const env={API_RATE_LIMIT:{limit:async()=>({success:true})}};
const req=(body,headers={},path='/api/openai/v1/responses')=>new Request(base+path,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',Authorization:'Bearer test-not-real-key','CF-Connecting-IP':'192.0.2.1',...headers},body:JSON.stringify(body)});
const data={model:'test-model',input:[{role:'user',content:'test'}]};
test('health fails closed without limiter',async()=>{assert.equal((await worker.fetch(new Request(base+'/api/health'),env)).status,200);assert.equal((await worker.fetch(new Request(base+'/api/health'),{})).status,503);assert.equal((await worker.fetch(new Request(base+'/api/unknown'),env)).status,404);});
test('reject cross-origin and missing key',async()=>{assert.equal((await worker.fetch(req(data,{Origin:'https://other.example'}),env)).status,403);assert.equal((await worker.fetch(req(data,{'Sec-Fetch-Site':'cross-site'}),env)).status,403);assert.equal((await worker.fetch(req(data,{Authorization:''}),env)).status,401);});
test('rate limits fail closed without upstream requests',async()=>{assert.equal((await worker.fetch(req(data),{})).status,503);assert.equal((await worker.fetch(req(data,{'CF-Connecting-IP':''}),env)).status,503);const blocked=await worker.fetch(req(data),{API_RATE_LIMIT:{limit:async({key})=>{assert.equal(key,'tablearc-lite:192.0.2.1');return {success:false}}}});assert.equal(blocked.status,429);assert.equal(blocked.headers.get('Retry-After'),'60');assert.equal((await worker.fetch(req(data),{API_RATE_LIMIT:{limit:async()=>{throw Error('binding failed')}}})).status,503);});
test('reject unsupported and oversized output',async()=>{for(const body of [{...data,tools:[]},{...data,max_output_tokens:100000},{...data,input:[{role:'user',content:'test',extra:'bad'}]},{...data,stream:true}])assert.equal((await worker.fetch(req(body),env)).status,400);});
test('fixed upstream, no-store, two API shapes and error redaction',async()=>{const original=globalThis.fetch;try{let seen=0;globalThis.fetch=async(target,options)=>{seen++;const b=JSON.parse(options.body);assert.equal(options.redirect,'manual');assert.equal(b.stream,false);if(seen===1){assert.equal(target,'https://api.openai.com/v1/responses');assert.equal(b.store,false);return new Response('secret upstream detail',{status:401});}assert.equal(target,'https://api.openai.com/v1/chat/completions');assert.equal(b.max_completion_tokens,100);return Response.json({choices:[{message:{content:'test'}}]});};const response=await worker.fetch(req(data),env);assert.equal(response.status,401);const rejected=await response.json();assert.equal(rejected.error.code,'personal_upstream_key_rejected');assert.equal(JSON.stringify(rejected).includes('secret upstream'),false);const chat=await worker.fetch(req({model:'test-model',messages:[{role:'user',content:'test'}],max_completion_tokens:100},{},'/api/openai/v1/chat/completions'),env);assert.equal(chat.status,200);assert.equal(chat.headers.get('Cache-Control'),'no-store');assert.equal(seen,2);}finally{globalThis.fetch=original;}});
test('optional owner login, cookie, explicit hosted inference and logout',async()=>{
 const password=crypto.randomUUID().slice(0,8), upstreamKey=crypto.randomUUID();
 const persisted=new Map();
 const txn={get:async key=>structuredClone(persisted.get(key)),put:async(key,value)=>persisted.set(key,structuredClone(value))};
 const storage={transaction:async callback=>callback(txn)};
 const binding={idFromName:name=>name,get:()=>({fetch:(url,options)=>new OwnerSessionStore({storage}).fetch(new Request(url,options))})};
 const hosted={...env,TABLEARC_OWNER_PASSWORD:password,TABLEARC_OWNER_OPENAI_KEY:upstreamKey,OWNER_SESSIONS:binding,OWNER_LOGIN_LIMIT:{limit:async()=>({success:true})},OWNER_INFERENCE_LIMIT:{limit:async()=>({success:true})}};
 const status=async(cookie='')=>(await worker.fetch(new Request(base+'/api/owner/session',{headers:{Cookie:cookie}}),hosted)).json();
 assert.deepEqual(await status(),{enabled:true,authenticated:false});
 const login=(value,headers={})=>req({password:value},{Authorization:'',...headers},'/api/owner/login');
 assert.equal((await worker.fetch(login(password),env)).status,503);
 assert.equal((await worker.fetch(login('wrong'),hosted)).status,401);
 assert.equal((await worker.fetch(login(password,{Origin:'https://other.example'}),hosted)).status,403);
 assert.equal((await worker.fetch(login(password),{...hosted,OWNER_LOGIN_LIMIT:{limit:async()=>({success:false})}})).status,429);
 const response=await worker.fetch(login(password),hosted);assert.equal(response.status,200);
 const header=response.headers.get('Set-Cookie');assert.match(header,/HttpOnly/);assert.match(header,/Secure/);assert.match(header,/SameSite=Strict/);assert.match(header,/Max-Age=2592000/);
 const cookie=header.split(';')[0];assert.equal((await status(cookie)).authenticated,true);
 assert.equal((await status(cookie.slice(0,-1)+(cookie.endsWith('0')?'1':'0'))).authenticated,false);
 const ownerHeaders={Authorization:'',Cookie:cookie,'X-TableArc-Auth':'owner-session'};
 assert.equal((await worker.fetch(req(data,ownerHeaders),hosted)).status,400);
 const noSession=await worker.fetch(req({...data,model:'gpt-4.1-mini'}, {...ownerHeaders,Cookie:''}),hosted);assert.equal(noSession.status,401);assert.equal((await noSession.json()).error.code,'owner_session_invalid');
 assert.equal((await worker.fetch(req(data,{Authorization:'',Cookie:cookie}),hosted)).status,401);
 assert.equal((await worker.fetch(req({...data,model:'gpt-4.1-mini'},ownerHeaders),{...hosted,OWNER_INFERENCE_LIMIT:{limit:async()=>({success:false})}})).status,429);
 const original=globalThis.fetch;
 try{let calls=0;globalThis.fetch=async(target,options)=>{calls++;assert.equal(options.headers.Authorization,'Bearer '+upstreamKey);assert.ok(!options.headers.Cookie);assert.equal(JSON.parse(options.body).max_output_tokens,16384);return Response.json({output_text:'OK'});};
 const inference=await worker.fetch(req({...data,model:'gpt-4.1-mini'},ownerHeaders),hosted);assert.equal(inference.status,200);assert.ok(!(await inference.text()).includes(upstreamKey));assert.equal(calls,1);
 globalThis.fetch=async()=>new Response('secret upstream credential detail',{status:401});const rejectedOwner=await worker.fetch(req({...data,model:'gpt-4.1-mini'},ownerHeaders),hosted);assert.equal(rejectedOwner.status,401);const safe=await rejectedOwner.json();assert.equal(safe.error.code,'owner_upstream_key_rejected');assert.ok(!JSON.stringify(safe).includes('secret upstream credential'));
 }finally{globalThis.fetch=original;}
 assert.ok(!JSON.stringify([...persisted]).includes(cookie.split('=')[1]),"raw cookie must not be stored");
 assert.equal((await worker.fetch(req({},ownerHeaders,'/api/owner/logout'),{...hosted,OWNER_SESSIONS:{...binding,get:()=>{throw Error("offline")}}})).status,503);
 const logout=await worker.fetch(req({},ownerHeaders,'/api/owner/logout'),hosted);assert.match(logout.headers.get('Set-Cookie'),/Max-Age=0/);
 assert.equal((await status(cookie)).authenticated,false,"copied cookie revoked immediately");
 assert.equal((await worker.fetch(req({...data,model:'gpt-4.1-mini'},ownerHeaders),hosted)).status,401);
 const second=(await worker.fetch(login(password),hosted)).headers.get('Set-Cookie').split(';')[0];
 assert.equal((await status(second)).authenticated,true);
 const state=persisted.get("owner-state");
 state.sessions.forEach(s=>{s.expiresAt=Date.now()-1;});
 assert.equal((await status(second)).authenticated,false,"expired session rejected");
 const third=(await worker.fetch(login(password),hosted)).headers.get('Set-Cookie').split(';')[0];
 assert.equal((await (await worker.fetch(new Request(base+'/api/owner/session',{headers:{Cookie:third}}),{...hosted,TABLEARC_OWNER_PASSWORD:crypto.randomUUID()})).json()).authenticated,false);
 assert.equal((await status(third)).authenticated,false,"rotated sessions cannot revive after old configuration returns");
 assert.equal((await worker.fetch(login(password),{...hosted,OWNER_SESSIONS:undefined})).status,503);
 assert.equal((await worker.fetch(login(password),{...hosted,TABLEARC_OWNER_PASSWORD:"short"})).status,503);
 for(let i=0;i<25;i++){const result=await worker.fetch(login("incorrect"),hosted);if(result.status===429)return;assert.equal(result.status,401);}
 assert.fail("global attempt limit did not engage");
});

test('bounded upstream timeout is distinct from connection failure and never leaks upstream details',async()=>{const originalFetch=globalThis.fetch,originalTimeout=AbortSignal.timeout;try{let timeoutMs;const controller=new AbortController();AbortSignal.timeout=ms=>{timeoutMs=ms;return controller.signal;};globalThis.fetch=async()=>{controller.abort();throw Error('private network detail');};const timed=await worker.fetch(req(data),env);assert.equal(timeoutMs,180000);assert.equal(timed.status,504);assert.deepEqual(await timed.json(),{error:{message:'Provider exceeded the 180-second gateway deadline',code:'upstream_timeout'}});AbortSignal.timeout=originalTimeout;globalThis.fetch=async()=>{throw Error('private network detail');};const failed=await worker.fetch(req(data),env);assert.equal(failed.status,502);assert.deepEqual(await failed.json(),{error:{message:'Provider connection failed',code:'upstream_connection_failed'}});}finally{globalThis.fetch=originalFetch;AbortSignal.timeout=originalTimeout;}});


test('diagnostic uses fixed read-only model lookup and redacts upstream body',async()=>{const original=globalThis.fetch;try{let calls=0;globalThis.fetch=async(url,opts)=>{calls++;assert.equal(url,'https://api.openai.com/v1/models/gpt-4.1-mini');assert.equal(opts.method,undefined);assert.equal(opts.redirect,'manual');return new Response('private detail',{status:401});};const rejected=await worker.fetch(req({model:'gpt-4.1-mini'},{},'/api/provider/diagnostics'),env);assert.equal(rejected.status,401);const detail=await rejected.json();assert.equal(detail.code,'key_rejected');assert.equal(detail.stage,'model_access');assert.ok(!JSON.stringify(detail).includes('private detail'));assert.equal((await worker.fetch(req({model:'../../secret'},{},'/api/provider/diagnostics'),env)).status,400);assert.equal((await worker.fetch(req({model:'gpt-4.1-mini'},{Authorization:''},'/api/provider/diagnostics'),env)).status,401);assert.equal(calls,1);}finally{globalThis.fetch=original;}});


test('provider correlation logs are limited to safe operation metadata',async()=>{const log=console.log,fetch=globalThis.fetch,events=[];try{console.log=x=>events.push(JSON.parse(x));globalThis.fetch=async()=>new Response('upstream secret content',{status:401});const response=await worker.fetch(req({model:'gpt-4.1-mini',input:[{role:'user',content:'PRIVATE_PROMPT'}]},{},'/api/openai/v1/responses'),env);assert.equal(response.status,401);assert.equal(events.length,1);assert.equal(events[0].requestId,response.headers.get('X-TableArc-Request-Id'));assert.deepEqual(Object.keys(events[0]).sort(),['elapsedMs','event','operation','requestId','status']);assert.equal(events[0].operation,'inference');assert.ok(!JSON.stringify(events).includes('PRIVATE_PROMPT'));}finally{console.log=log;globalThis.fetch=fetch;}});

// Node supplies Request.signal by default; older Worker configurations need not.
test('missing incoming signal and missing AbortSignal.any do not block upstream inference',async()=>{
 const originalFetch=globalThis.fetch,originalAny=AbortSignal.any;
 try{
  let calls=0;
  globalThis.fetch=async(url,options)=>{calls++;assert.ok(options.signal);assert.equal(options.signal.aborted,false);return Response.json({output_text:'OK'});};
  const withoutSignal=req(data);
  Object.defineProperty(withoutSignal,'signal',{value:undefined});
  assert.equal((await worker.fetch(withoutSignal,env)).status,200);
  AbortSignal.any=undefined;
  assert.equal((await worker.fetch(req(data),env)).status,200);
  assert.equal(calls,2);
 }finally{globalThis.fetch=originalFetch;AbortSignal.any=originalAny;}
});

test('redirects fail closed on both routes without forwarding authorization',async()=>{const original=globalThis.fetch;try{let calls=0;globalThis.fetch=async(url,opts)=>{calls++;assert.equal(opts.redirect,'manual');assert.match(url,/^https:\/\/api\.openai\.com\//);return new Response('private redirect content',{status:302,headers:{Location:'https://other.example/secret'}});};const inference=await worker.fetch(req(data),env);assert.equal(inference.status,502);assert.equal((await inference.json()).error.code,'upstream_redirect_rejected');const access=await worker.fetch(req({model:'gpt-4.1-mini'},{},'/api/provider/diagnostics'),env);assert.equal(access.status,502);assert.equal((await access.json()).code,'upstream_redirect_rejected');assert.equal(calls,2);}finally{globalThis.fetch=original;}});
