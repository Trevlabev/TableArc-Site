// Internal Durable Object, never exposed as a public route. The database
// contains hashed random tokens only, not browser cookies or credentials.
const TTL=30*24*60*60*1000;
const MAX_SESSIONS=20;
const WINDOW=5*60*1000;
const MAX_ATTEMPTS=20;
const digestPattern=/^[a-f0-9]{64}$/;
export class OwnerSessionStore {
 constructor(ctx){this.storage=ctx.storage;}
 async fetch(request){
  const {action,tokenHash,configuration}=await request.json();
  if(!["attempt","create","check","revoke"].includes(action)||!digestPattern.test(configuration)|| (action!=="attempt"&&!digestPattern.test(tokenHash)))return Response.json({ok:false},{status:400});
  const now=Date.now();
  const result=await this.storage.transaction(async txn=>{
   const previous=await txn.get("owner-state")||{};
   // Changing either configured credential invalidates all sessions on the
   // next operation; switching back does not restore the deleted records.
   const same=previous.configuration===configuration;
   const sessions=(same?previous.sessions||[]:[]).filter(s=>s.expiresAt>now);
   let attempts=(previous.attempts||[]).filter(time=>time>now-WINDOW);
   let ok=false;
   if(action==="attempt"){
    ok=attempts.length<MAX_ATTEMPTS;
    if(ok)attempts.push(now);
   }else if(action==="create"){
    sessions.push({tokenHash,expiresAt:now+TTL});
    if(sessions.length>MAX_SESSIONS)sessions.splice(0,sessions.length-MAX_SESSIONS);
    ok=true;
   }else if(action==="check"){
    ok=sessions.some(s=>s.tokenHash===tokenHash);
   }else{
    const index=sessions.findIndex(s=>s.tokenHash===tokenHash);
    if(index>=0)sessions.splice(index,1);
    ok=true;
   }
   if(!same||action!=="check"||sessions.length!==(previous.sessions||[]).length)
    await txn.put("owner-state",{configuration,sessions,attempts});
   return {ok};
  });
  return Response.json(result);
 }
}
