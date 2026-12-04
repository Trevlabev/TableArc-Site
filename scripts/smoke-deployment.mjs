// Credential-free deployment check. Never calls paid inference.
const raw=process.argv[2];if(!raw)throw Error('Usage: node scripts/smoke-deployment.mjs HTTPS_ORIGIN [pending|ready] [EXPECTED_SHA]');
const url=new URL(raw);if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('HTTPS origin only');
const expected=process.argv[3]||'pending', sha=process.argv[4];if(!['pending','ready'].includes(expected))throw Error('Unknown expected release state');if(expected==='ready'&&!/^[a-f0-9]{40}$/.test(sha||''))throw Error('Expected certified SHA required');
const get=(path,opts={})=>fetch(new URL(path,url),{...opts,signal:AbortSignal.timeout(15000),cache:'no-store'});
function assert(value,message){if(!value)throw Error(message)}
const home=await get('/');assert(home.ok&&(await home.text()).includes('TableArc Lite'),'Launchpad unavailable');
const health=await get('/api/health');assert(health.ok,'Gateway health failed: '+health.status);const h=await health.json();assert(h.status==='ready'&&h.protocol===1,'Gateway protocol mismatch');
const marker=await get('/runtime/release.json');assert(marker.ok,'Release manifest unavailable');const release=await marker.json();assert(release.status===expected,'Unexpected release state');
if(expected==='pending'&&sha)assert(release.siteCommit===sha,'Staging is not serving the expected website commit');
const unauthorized=await get('/api/openai/v1/responses',{method:'POST',headers:{Origin:url.origin,'Content-Type':'application/json'},body:'{}'});assert(unauthorized.status===401,'Missing-key rejection failed: '+unauthorized.status);
const cross=await get('/api/openai/v1/responses',{method:'POST',headers:{Origin:'https://invalid.example','Content-Type':'application/json'},body:'{}'});assert(cross.status===403,'Cross-origin rejection failed');
if(expected==='ready'){assert(release.commit===sha&&release.gatewayProtocol===1&&release.entry==='./runtime/index.html','Release identity mismatch');const app=await get('/runtime/index.html');assert(app.ok&&app.headers.get('Content-Type')?.includes('text/html'),'Runtime HTML unavailable');}
console.log('PASS: launchpad, gateway, unauthorized/cross-origin checks, release '+expected);
