import {cp,mkdir,rm,writeFile,readFile,readdir,stat} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const root=resolve(import.meta.dirname,'..'), out=join(root,'dist');
const [runtime,version,commit]=process.argv.slice(2);
if(process.argv.length!==2&&process.argv.length!==5)throw Error('Supply all three release arguments or none');
if(runtime && (!version || !/^[0-9A-Za-z.+-]+$/.test(version) || !/^[a-f0-9]{40}$/.test(commit||''))) throw Error('Supply a build directory, version and full tested commit SHA');
if(runtime){const src=resolve(runtime);if(src===root||src===out||src.startsWith(out+'/')||out.startsWith(src+'/'))throw Error('Invalid runtime directory');await stat(join(src,'index.html'));const scan=async(dir)=>{for(const ent of await readdir(dir,{withFileTypes:true})){if(ent.isSymbolicLink()||ent.name.startsWith('.')||/\.(map|pem|key)$/i.test(ent.name))throw Error('Disallowed runtime artifact: '+ent.name);if(ent.isDirectory())await scan(join(dir,ent.name));}};await scan(src);}
await rm(out,{recursive:true,force:true});await mkdir(join(out,'runtime'),{recursive:true});
for(const file of ['index.html','style.css','launch.js','assets','_headers'])await cp(join(root,file),join(out,file),{recursive:true});
if(runtime)await cp(resolve(runtime),join(out,'runtime'),{recursive:true});
const marker=runtime?{status:'ready',version,commit,entry:'./runtime/index.html',gatewayProtocol:1}:JSON.parse(await readFile(join(root,'runtime/release.json'),'utf8'));
const siteCommit=process.env.WORKERS_CI_COMMIT_SHA||process.env.TABLEARC_SITE_SHA||process.env.GITHUB_SHA||'';
if(siteCommit){if(!/^[a-f0-9]{40}$/.test(siteCommit))throw Error('Invalid site commit SHA');marker.siteCommit=siteCommit;}
await writeFile(join(out,'runtime/release.json'),JSON.stringify(marker,null,2)+'\n');
console.log('Assembled '+marker.status+' release at '+out);
