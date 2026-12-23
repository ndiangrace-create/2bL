// Offline catalog drift report; never connects to a database or network.
import {readFileSync,statSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
export function compareEvidence(reference, observed) {
  const schemaFormat='2bl-shared-schema-evidence-v1';
  const roles=['anon','authenticated','service_role'];
  const flags=['select','insert','update','delete'];
  const id=/^[a-z_][a-z0-9_]*$/;
  const req=(ok)=>{if(!ok)throw new Error('Invalid or incomplete schema evidence');};
  const index=(arr,key)=>{req(Array.isArray(arr)&&arr.length<=2000);const m=new Map();for(const item of arr){req(item&&typeof item==='object'&&!Array.isArray(item));const k=key(item);req(!m.has(k));m.set(k,item);}return m;};
  const keys=(o,names)=>{req(o&&typeof o==='object'&&!Array.isArray(o));req(Object.keys(o).length===names.length&&names.every(k=>Object.hasOwn(o,k)));};
  const bool=v=>typeof v==='boolean';
  const validate=(x)=>{
    req(x&&x.format===schemaFormat&&x.read_only===true&&/^\d{5,6}$/.test(x.server_version_num));
    keys(x,['format','read_only','server_version_num','roles','relations','functions']);
    req(Array.isArray(x.roles)&&x.roles.length===roles.length&&roles.every(r=>x.roles.includes(r)));
    const rel=index(x.relations,r=>{keys(r,['schema','table','exists','kind','rls','force_rls','columns','grants']);req(id.test(r.schema)&&id.test(r.table)&&bool(r.exists));return r.schema+'.'+r.table;});
    req(rel.size===31);
    for(const r of rel.values()){
      const cols=index(r.columns,c=>{keys(c,['name','type','not_null','has_default','identity','generated']);req(typeof c.name==='string'&&c.name.length>0&&typeof c.type==='string'&&c.type.length>0&&bool(c.not_null)&&bool(c.has_default)&&typeof c.identity==='string'&&typeof c.generated==='string');return c.name;});
      if(!r.exists){req(r.kind===null&&r.rls===null&&r.force_rls===null&&cols.size===0);keys(r.grants,[]);continue;}
      req(['r','p','v','m','f'].includes(r.kind)&&bool(r.rls)&&bool(r.force_rls));
      keys(r.grants,roles);for(const role of roles){keys(r.grants[role],flags);req(flags.every(f=>bool(r.grants[role][f])));}
    }
    const funcs=index(x.functions,f=>{keys(f,['name','argument_names','argument_types','return_type','returns_set','security_definer','execute']);req(id.test(f.name)&&typeof f.argument_types==='string'&&typeof f.return_type==='string'&&(f.argument_names===null||Array.isArray(f.argument_names)&&f.argument_names.every(n=>typeof n==='string'))&&bool(f.returns_set)&&bool(f.security_definer));keys(f.execute,roles);req(roles.every(r=>bool(f.execute[r])));return JSON.stringify([f.name,f.argument_types]);});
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
