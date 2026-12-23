// Offline catalog drift report; never connects to a database or network.
import {readFileSync,statSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export function compareEvidence(reference, observed) {
  const schemaFormat='2bl-shared-schema-evidence-v1';
  const roles=['anon','authenticated','service_role'];
  const flags=['select','insert','update','delete'];
  // Match the fixed catalog query, not merely its relation count. Otherwise two
  // identically mis-scoped files can falsely report no drift. RPCs may be absent
  // on an older schema, but must be within the query's named scope.
  const expectedRelations=new Set([
    'public.tenants','public.sessions','public.short_links',
    'public.staff','public.platform_staff','public.audit_logs',
    'public.social_partners','public.social_campaigns','public.social_posts',
    'public.social_meta_connections','public.social_publish_attempts','public.social_campaign_references',
    'storage.buckets','storage.objects','friendly_alliance.stores',
    'friendly_alliance.contacts','friendly_alliance.offers','friendly_alliance.photos',
    'friendly_alliance.review_log','friendly_alliance.social_outbox','friendly_alliance.intake_receipts',
    'friendly_alliance.application_photo_receipts','friendly_alliance.market_event_inbox','friendly_alliance.market_review_log',
    'friendly_alliance.own_session_locations','friendly_alliance.own_session_location_log','friendly_alliance.photo_upload_attempts',
    'friendly_alliance.retired_offers','friendly_alliance.social_approvals','friendly_alliance.social_daily_reservations',
    'friendly_alliance.social_legacy_exposure',
  ]);
  const expectedFunctions=new Set([
    'authorize_social_publish','reserve_social_daily_slot','schedule_social_campaign',
    'friendly_add_store_rows','friendly_begin_photo_upload','friendly_correct_store_consignment',
    'friendly_correct_store_contact','friendly_correct_store_offer','friendly_correct_store_profile',
    'friendly_create_social_draft','friendly_inspect_photo_upload','friendly_map_page',
    'friendly_mark_photo_upload_removed','friendly_market_inbox','friendly_market_public',
    'friendly_market_review','friendly_market_stage','friendly_own_location_page',
    'friendly_own_location_read','friendly_own_location_review','friendly_pending_photo_upload_page',
    'friendly_photo_upload_attempts','friendly_photo_upload_overview','friendly_prepare_photo_upload_cleanup',
    'friendly_public_photo','friendly_purge_application_photo','friendly_read_application_photo',
    'friendly_register_private_photo','friendly_remove_store_offer','friendly_review_photo_consent',
    'friendly_review_store','friendly_schedule_reviewed_post','friendly_social_binding',
    'friendly_social_source','friendly_store_admin_read','friendly_submit_store_application',
    'friendly_submit_store_application_photo',
  ]);
  const req=(ok)=>{if(!ok)throw new Error('Invalid or incomplete schema evidence');};
  const index=(arr,key)=>{req(Array.isArray(arr)&&arr.length<=2000);const m=new Map();for(const item of arr){req(item&&typeof item==='object'&&!Array.isArray(item));const k=key(item);req(!m.has(k));m.set(k,item);}return m;};
  const keys=(o,names)=>{req(o&&typeof o==='object'&&!Array.isArray(o));req(Object.keys(o).length===names.length&&names.every(k=>Object.hasOwn(o,k)));};
  const bool=v=>typeof v==='boolean';
  const validate=(x)=>{
    req(x&&x.format===schemaFormat&&x.read_only===true&&typeof x.server_version_num==='string'&&/^\d{5,6}$/.test(x.server_version_num));
    keys(x,['format','read_only','server_version_num','roles','relations','functions']);
    req(Array.isArray(x.roles)&&x.roles.length===roles.length&&roles.every(r=>x.roles.includes(r)));
    const rel=index(x.relations,r=>{keys(r,['schema','table','exists','kind','rls','force_rls','columns','grants']);req(typeof r.schema==='string'&&typeof r.table==='string'&&bool(r.exists));const k=r.schema+'.'+r.table;req(expectedRelations.has(k));return k;});
    req(rel.size===expectedRelations.size);
    for(const r of rel.values()){
      const cols=index(r.columns,c=>{keys(c,['name','type','not_null','has_default','identity','generated']);req(typeof c.name==='string'&&c.name.length>0&&typeof c.type==='string'&&c.type.length>0&&bool(c.not_null)&&bool(c.has_default)&&typeof c.identity==='string'&&typeof c.generated==='string');return c.name;});
      if(!r.exists){req(r.kind===null&&r.rls===null&&r.force_rls===null&&cols.size===0);keys(r.grants,[]);continue;}
      req(['r','p','v','m','f'].includes(r.kind)&&bool(r.rls)&&bool(r.force_rls));
      keys(r.grants,roles);for(const role of roles){keys(r.grants[role],flags);req(flags.every(f=>bool(r.grants[role][f])));}
    }
    const funcs=index(x.functions,f=>{keys(f,['name','argument_names','argument_types','return_type','returns_set','security_definer','execute']);req(expectedFunctions.has(f.name)&&typeof f.argument_types==='string'&&typeof f.return_type==='string'&&(f.argument_names===null||Array.isArray(f.argument_names)&&f.argument_names.every(n=>typeof n==='string'))&&bool(f.returns_set)&&bool(f.security_definer));keys(f.execute,roles);req(roles.every(r=>bool(f.execute[r])));return JSON.stringify([f.name,f.argument_types]);});
    return {rel,funcs};
  };
  const a=validate(reference),b=validate(observed);
  req([...a.rel.keys()].every(k=>b.rel.has(k)));
  const differences=[];
  const add=(target,field,kind)=>differences.push({target,field,kind});
  const same=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
  if(reference.server_version_num!==observed.server_version_num)add('database','server_version_num','different');
  for(const [k,r] of a.rel){
    const o=b.rel.get(k);
    if(r.exists!==o.exists){add(k,'exists',r.exists?'missing':'extra');continue;}
    if(!r.exists)continue;
    for(const f of ['kind','rls','force_rls'])if(r[f]!==o[f])add(k,f,'different');
    const oc=new Map(o.columns.map(c=>[c.name,c])),rc=new Map(r.columns.map(c=>[c.name,c]));
    for(const [n,c] of rc){
      const v=oc.get(n);if(!v){add(k,'column:'+n,'missing');continue;}
      for(const f of ['type','not_null','has_default','identity','generated'])if(c[f]!==v[f])add(k,'column:'+n+':'+f,'different');
    }
    // Do not echo names of extra observed fields, potentially internal metadata.
    const extra=[...oc.keys()].filter(n=>!rc.has(n)).length;
    if(extra)add(k,'extra_columns','extra');
    for(const role of roles)for(const f of flags)if(r.grants[role][f]!==o.grants[role][f])add(k,'grant:'+role+':'+f,'different');
  }
  for(const [k,f] of a.funcs){
    const target='public.'+f.name+'('+f.argument_types+')',o=b.funcs.get(k);
    if(!o){add(target,'signature','missing');continue;}
    for(const p of ['argument_names','return_type','returns_set','security_definer'])if(!same(f[p],o[p]))add(target,p,'different');
    for(const role of roles)if(f.execute[role]!==o.execute[role])add(target,'execute:'+role,'different');
  }
  if([...b.funcs.keys()].some(k=>!a.funcs.has(k)))add('public','extra_rpc_signatures','extra');
  differences.sort((x,y)=>JSON.stringify(x).localeCompare(JSON.stringify(y),'en'));
  return {format:'2bl-schema-drift-report-v1',scope:'catalog-only; synthetic reference; NOT deployment authorization',status:differences.length?'review-required':'no-observed-catalog-drift',differences};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try {
    if(process.argv.length!==4)throw Error('Usage: node compare-schema-evidence.mjs synthetic-reference.json authorized-observed.json');
    const read=p=>{if(!statSync(p).isFile()||statSync(p).size>4*1024*1024)throw Error('Invalid input');return JSON.parse(readFileSync(p,'utf8'));};
    const report=compareEvidence(read(process.argv[2]),read(process.argv[3]));
    console.log(JSON.stringify(report,null,2));
    if(report.differences.length)process.exitCode=2;
  } catch {console.error('Invalid or incomplete evidence; no comparison made.');process.exitCode=1;}
}
