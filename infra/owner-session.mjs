// Optional single-owner access. No browser ever receives the upstream key.
const COOKIE="__Host-tablearc-owner";
const TTL=30*24*60*60;
const encode=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
const json=(status,data,headers={})=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...headers}});
export const ownerConfigured=env=>typeof env?.TABLEARC_OWNER_PASSWORD==="string"&&env.TABLEARC_OWNER_PASSWORD.length>=8&&env.TABLEARC_OWNER_PASSWORD.length<=512&&typeof env?.TABLEARC_OWNER_OPENAI_KEY==="string"&&env.TABLEARC_OWNER_OPENAI_KEY.length>=10&&typeof env?.OWNER_SESSIONS?.idFromName==="function"&&typeof env?.OWNER_SESSIONS?.get==="function"&&typeof env?.OWNER_LOGIN_LIMIT?.limit==="function"&&typeof env?.OWNER_INFERENCE_LIMIT?.limit==="function";
const digest=async value=>hex(await crypto.subtle.digest("SHA-256",encode.encode(value)));
function cookie(request){return request.headers.get("Cookie")?.split(/;\s*/).find(v=>v.startsWith(COOKIE+"="))?.slice(COOKIE.length+1)||"";}
const validToken=token=>/^[a-f0-9]{64}$/.test(token);
// The configuration fingerprint is not a session signature. It binds stored
// sessions to the configured password and high-entropy upstream key.
async function store(request,env,action,token=""){
 const origin=new URL(request.url).origin;
 const configuration=await digest(JSON.stringify([env.TABLEARC_OWNER_PASSWORD,env.TABLEARC_OWNER_OPENAI_KEY]));
 const stub=env.OWNER_SESSIONS.get(env.OWNER_SESSIONS.idFromName(origin));
 const response=await stub.fetch("https://owner-session.internal/",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,configuration,tokenHash:token?await digest(token):""})});
 if(!response.ok)throw Error("Owner session storage unavailable");
 return (await response.json()).ok===true;
}
export async function ownerAuthenticated(request,env){
 if(!ownerConfigured(env)||new URL(request.url).protocol!=="https:")return false;
 const token=cookie(request);
 if(!validToken(token))return false;
 try{return await store(request,env,"check",token);}catch{return false;}
}
async function passwordMatches(configured,submitted){
 // Fixed-length digest comparison without an early-exit string comparison.
 const salt=crypto.getRandomValues(new Uint8Array(32));
 const key=await crypto.subtle.importKey("raw",salt,{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
 const proof=await crypto.subtle.sign("HMAC",key,encode.encode(configured));
 return crypto.subtle.verify("HMAC",key,proof,encode.encode(submitted));
}
const cookieHeader=(value,maxAge)=>`${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`;
export async function ownerRate(env,binding,key){
 try{const result=await env[binding].limit({key});return result.success===true?null:json(429,{error:{message:"Owner access rate limit reached"}},{"Retry-After":"60"});}
 catch{return json(503,{error:{message:"Owner access temporarily unavailable"}});}
}
export async function handleOwnerSession(request,env){
 const url=new URL(request.url);
 if(url.search||url.protocol!=="https:")return json(400,{error:{message:"HTTPS required"}});
 if(url.pathname==="/api/owner/session"&&request.method==="GET")return json(200,{enabled:ownerConfigured(env),authenticated:await ownerAuthenticated(request,env)});
 if(request.method!=="POST")return json(405,{error:{message:"Method not allowed"}});
 if(request.headers.get("Origin")!==url.origin||request.headers.get("Sec-Fetch-Site")==="cross-site")return json(403,{error:{message:"Same-origin requests only"}});
 if(url.pathname==="/api/owner/logout"){
  const token=cookie(request);
  if(validToken(token)){
   if(!ownerConfigured(env))return json(503,{error:{message:"Owner session storage unavailable"}});
   try{if(!await store(request,env,"revoke",token))throw Error("revocation failed");}
   catch{return json(503,{error:{message:"Could not revoke session; retry logout"}});}
  }
  return json(200,{authenticated:false},{"Set-Cookie":cookieHeader("",0)});
 }
 if(url.pathname!=="/api/owner/login")return json(404,{error:{message:"Unknown owner route"}});
 if(!ownerConfigured(env))return json(503,{error:{message:"Owner access is not configured"}});
 const ip=request.headers.get("CF-Connecting-IP");
 if(!ip)return json(503,{error:{message:"Cloudflare ingress required"}});
 const limited=await ownerRate(env,"OWNER_LOGIN_LIMIT","login:"+ip);if(limited)return limited;
 try{if(!await store(request,env,"attempt"))return json(429,{error:{message:"Owner login temporarily rate limited"}},{"Retry-After":"300"});}
 catch{return json(503,{error:{message:"Owner session storage unavailable"}});}
 if(!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type")||""))return json(415,{error:{message:"JSON required"}});
 let body;
 try{
  const reader=request.body?.getReader();if(!reader)throw Error("missing body");
  const chunks=[];let size=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2048){await reader.cancel();throw Error("oversized");}chunks.push(value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  body=JSON.parse(new TextDecoder().decode(bytes));
 }catch{return json(400,{error:{message:"Invalid login request"}});}
 if(typeof body?.password!=="string"||body.password.length>512)return json(401,{error:{message:"Invalid owner password"}});
 if(!await passwordMatches(env.TABLEARC_OWNER_PASSWORD,body.password))return json(401,{error:{message:"Invalid owner password"}});
 const token=hex(crypto.getRandomValues(new Uint8Array(32)));
 try{
  const previous=cookie(request);
  if(validToken(previous)&&!await store(request,env,"revoke",previous))throw Error("revocation failed");
  if(!await store(request,env,"create",token))throw Error("session creation failed");
 }catch{return json(503,{error:{message:"Owner session storage unavailable"}});}
 return json(200,{authenticated:true},{"Set-Cookie":cookieHeader(token,TTL)});
}
