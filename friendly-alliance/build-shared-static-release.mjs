// Local static integration candidate only. No Worker, SQL, deployment or credentials.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {patchMarketAdmin,reviewedAdminCommit,reviewedAdminBaselines,reviewedIntegratedMain} from './market-intel/patch-admin.mjs';
import {patchFrontNavigation} from './patch-front-navigation.mjs';
import {patchSocialReconciliation} from './patch-social-reconciliation.mjs';

export const preserved=Object.freeze({
 'alliance/apply.html':'3b1fc36a493da52f7f2d53caa9fbaedc4ec3a618',
 'alliance/apply.js':'ebcc8b5ff580030c422a083a629fada9fcb054b2',
 'alliance/apply.css':'a5cc157606b75167e7a3de1273641f09a160dadf',
 'alliance/core.js':'367ce1efe91d3b888b5a0eadc3250a2949cd1546',
 'alliance/shared.css':'5a9c303ded68c15913fb07b194a49ec0035fb007',
 'alliance/admin/index.html':'a6bce4287640535322b5859c716f2d03c12fc8cf',
 'alliance/admin/store-admin.css':'b50f3a12746d80c81b9f8a47ca987403b244248f',
 'alliance/admin/store-admin.mjs':'c673f39f9bb227ba002a0f16041ef426696ae573',
 'alliance/admin/store-import-preview.mjs':'907272f8d1c5ec6ab18199f91fef15ea8efeae69',
 'alliance/admin/xlsx-limits.mjs':'555aaeb0dc6ec7daf2b2fb93875892cb581ebfe0',
 'alliance/admin/xlsx-preview.mjs':'55e79dcc85092da58e4d04f13f8db94bde333da8',
 'alliance/admin/admin-host.mjs':'b7caed38dfbeffc33045507850254b215af29059',
 'alliance/admin/vendor/roster-xlsx.worker.js':'31034306ab976b7b7dabf357de844cc2b464dd8e'
});
// Latest main introduced the Coser competition staff/export modules. Carry
// exact reviewed files instead of omitting these active admin dependencies.
export const preservedCurrent=Object.freeze({
 'coser-staff-ui.mjs':'2c1a36b25338c79b704fdf7aa9ec792a1669cec9',
 'coser-export.mjs':'cb04eb1119945fab5021338c2160c0c16d444fcf'
});
const blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const digest=b=>createHash('sha256').update(b).digest('hex');
const candidate=p=>readFile(new URL(p,import.meta.url));
export async function buildSharedStaticRelease({mainRoot,destination,reviewedCommit=reviewedAdminCommit}){
 // Newer reviewed candidates must be selected explicitly.
 if(!Object.hasOwn(reviewedAdminBaselines,reviewedCommit))throw Error('Unreviewed static baseline');
 const inputs=new Map();
 for(const [p,expected] of Object.entries({...preserved,...(reviewedCommit===reviewedIntegratedMain?preservedCurrent:{})})){
  const bytes=await readFile(join(mainRoot,p));
  if(blob(bytes)!==expected)throw Error('Reviewed main asset changed: '+p);
  inputs.set(p,bytes);
 }
 const admin=patchMarketAdmin(await readFile(join(mainRoot,'admin.html'),'utf8'),{reviewedCommit});
 const core=await candidate('site/core.js');
 if(!core.equals(inputs.get('alliance/core.js')))throw Error('Shared core differs from reviewed main');
 const css=await candidate('site/shared.css'),baseCss=inputs.get('alliance/shared.css');
 if(css.length<=baseCss.length||!css.subarray(0,baseCss.length).equals(baseCss))throw Error('Shared CSS is not an additive overlay');
 inputs.set('alliance/shared.css',css);
 // Preserve the reviewed live inputs above, but ship the tested recruitment
 // candidate, not the old live copy. Bind its module URL to its actual bytes.
 const application=await candidate('site/apply.js');
 const applicationHtml=(await candidate('site/apply.html')).toString('utf8');
 const script=/src="apply\.js\?v=[a-zA-Z0-9-]+"/g;
 if([...applicationHtml.matchAll(script)].length!==1)throw Error('Recruitment script anchor changed');
 inputs.set('alliance/apply.js',application);
 inputs.set('alliance/apply.html',Buffer.from(applicationHtml.replace(script,'src="apply.js?v='+digest(application)+'"')));
 // Keep the intake UI and its parser in the same candidate; the reviewed
 // main parser predates the private venue photo field.
 for(const f of ['admin-host.mjs','store-admin.mjs','store-import-preview.mjs'])inputs.set('alliance/admin/'+f,await candidate('admin/'+f));
 inputs.set('admin.html',Buffer.from(admin));
 inputs.set('social.html',Buffer.from(patchSocialReconciliation(await readFile(join(mainRoot,'social.html'),'utf8'))));
 inputs.set('index.html',Buffer.from(patchFrontNavigation(await readFile(join(mainRoot,'index.html'),'utf8'),{reviewedCommit})));
 for(const f of ['index.html','public.js','public-map-client.mjs','market-map-client.mjs'])
  inputs.set('alliance/'+f,await candidate('site/'+f));
 for(const f of ['admin-host.mjs','admin.mjs','admin.css','event-contract.mjs'])
  inputs.set('alliance/market-intel/'+f,await candidate('market-intel/'+f));
 for(const f of ['leaflet.css','leaflet.js','LICENSE-Leaflet.txt','images/layers.png','images/layers-2x.png','images/marker-icon.png','images/marker-icon-2x.png','images/marker-shadow.png'])
  inputs.set('alliance/vendor/'+f,await candidate('site/vendor/'+f));
 // All inputs verified and read before creating output. Never overwrite an existing directory.
 const out=resolve(destination);
 await mkdir(out,{mode:0o700});
 const manifest={kind:'shared-static-candidate',deployable:false,reviewedMain:reviewedCommit,requires:['reviewed integrated Worker','reviewed ordered SQL','production authorization and end-to-end acceptance'],files:{}};
 for(const [p,bytes] of [...inputs].sort(([a],[b])=>a.localeCompare(b))){
  const file=join(out,'public',p);await mkdir(dirname(file),{recursive:true});
  await writeFile(file,bytes,{flag:'wx',mode:0o600});
  manifest.files['public/'+p]={sha256:digest(bytes),bytes:bytes.length};
 }
 await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
 return manifest;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const [,,mainRoot,destination]=process.argv;
 if(!mainRoot||!destination)throw Error('Provide reviewed main checkout and new local directory');
 const manifest=await buildSharedStaticRelease({mainRoot,destination});
 console.log(Object.keys(manifest.files).length+' static candidate files hashed; NOT deployable');
}
