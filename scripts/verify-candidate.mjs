import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const forbidden=/(?:^|\/)(?:\.git|node_modules|src|electron|scripts|\.env[^/]*)(?:\/|$)|\.(?:map|pem|key|cjs|mjs|jsx|tsx|ts|zip|7z|rar)$/i;
export async function verifyCandidate(directory,sha){
 assert.match(sha,/^[0-9a-f]{40}$/);
 const root=resolve(directory,'dist-lite');
 const m=JSON.parse(await readFile(resolve(directory,'lite-release-candidate.json'),'utf8'));
 assert.equal(m.target,'lite');assert.equal(m.commit,sha);assert.equal(m.status,'private-candidate-not-public-certified');assert.equal(m.publicReleaseApproved,false);assert.match(m.version,/^[0-9A-Za-z.+-]+$/);
 const files=[];
 async function walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){const path=join(dir,e.name),name=relative(root,path).split('\\').join('/');assert.ok(!e.isSymbolicLink()&&!e.name.startsWith('.')&&!forbidden.test(name),'Forbidden artifact: '+name);if(e.isDirectory()){await walk(path);continue;}assert.ok(e.isFile());const bytes=await readFile(path);if(/\.(js|html|css|json|txt|md)$/i.test(name)){const content=bytes.toString('utf8');assert.ok(!/sourceMappingURL\s*=/.test(content),'Source map reference');assert.ok(!/\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}\b/.test(content),'Potential credential');}files.push({path:name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});}}
 await walk(root);const sort=a=>[...a].sort((a,b)=>a.path.localeCompare(b.path));assert.deepEqual(sort(files),sort(m.files),'Artifact content does not match manifest');assert.ok(files.some(f=>f.path==='index.html'));return {version:m.version,commit:sha,files:files.length,runtime:root};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){const [dir,sha]=process.argv.slice(2);assert.ok(dir&&sha&&process.argv.length===4,'Usage: node scripts/verify-candidate.mjs ARTIFACT_DIR ENGINE_SHA');console.log(JSON.stringify(await verifyCandidate(dir,sha)));}
