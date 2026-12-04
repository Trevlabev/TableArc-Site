// Optional single-owner access. No browser ever receives the upstream key.
const COOKIE="__Host-tablearc-owner";
const TTL=7*24*60*60;
const encode=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
const unhex=value=>new Uint8Array(value.match(/../g).map(byte=>parseInt(byte,16)));
const now=()=>Math.floor(Date.now()/1000);
const json=(status,data,headers={})=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...headers}});
export const ownerConfigured=env=>typeof env?.TABLEARC_OWNER_PASSWORD==="string"&&env.TABLEARC_OWNER_PASSWORD.length>=20&&typeof env?.TABLEARC_OWNER_SESSION_SECRET==="string"&&env.TABLEARC_OWNER_SESSION_SECRET.length>=32&&typeof env?.TABLEARC_OWNER_OPENAI_KEY==="string"&&env.TABLEARC_OWNER_OPENAI_KEY.length>=10&&typeof env?.OWNER_LOGIN_LIMIT?.limit==="function"&&typeof env?.OWNER_INFERENCE_LIMIT?.limit==="function";
async function signingKey(env){
 const material=await crypto.subtle.digest("SHA-256",encode.encode(JSON.stringify([env.TABLEARC_OWNER_SESSION_SECRET,env.TABLEARC_OWNER_PASSWORD])));
 return crypto.subtle.importKey("raw",material,{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
}
async function sign(key,message){return hex(await crypto.subtle.sign("HMAC",key,encode.encode(message)));}
function cookie(request){return request.headers.get("Cookie")?.split(/;\s*/).find(v=>v.startsWith(COOKIE+"="))?.slice(COOKIE.length+1)||"";}
export async function ownerAuthenticated(request,env){
 if(!ownerConfigured(env)||new URL(request.url).protocol!=="https:")return false;
 const token=cookie(request);
 const match=/^(\d{10})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(token);
 if(!match)return false;
 const expiry=Number(match[1]),time=now();
 if(expiry<=time||expiry>time+TTL)return false;
 return crypto.subtle.verify("HMAC",await signingKey(env),unhex(match[3]),encode.encode(match[1]+"."+match[2]));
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
 if(url.pathname==="/api/owner/logout")return json(200,{authenticated:false},{"Set-Cookie":cookieHeader("",0)});
 if(url.pathname!=="/api/owner/login")return json(404,{error:{message:"Unknown owner route"}});
 if(!ownerConfigured(env))return json(503,{error:{message:"Owner access is not configured"}});
 const ip=request.headers.get("CF-Connecting-IP");
 if(!ip)return json(503,{error:{message:"Cloudflare ingress required"}});
 const limited=await ownerRate(env,"OWNER_LOGIN_LIMIT","login:"+ip);if(limited)return limited;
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
 const key=await signingKey(env);
 const proof=await crypto.subtle.sign("HMAC",key,encode.encode(env.TABLEARC_OWNER_PASSWORD));
 if(!await crypto.subtle.verify("HMAC",key,proof,encode.encode(body.password)))return json(401,{error:{message:"Invalid owner password"}});
 const payload=`${now()+TTL}.${hex(crypto.getRandomValues(new Uint8Array(16)))}`;
 const token=payload+"."+await sign(key,payload);
 return json(200,{authenticated:true},{"Set-Cookie":cookieHeader(token,TTL)});
}
