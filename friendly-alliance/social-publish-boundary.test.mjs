import test from 'node:test';
import assert from 'node:assert/strict';
import {allianceSource,makeApproval} from './social-review-gate.mjs';
import {publishBoundary} from './social-publish-boundary.mjs';
const now=new Date('2026-12-13T01:00:00+08:00');
const canonicalUrl='https://2b-love.com/alliance/a', cover='https://storage.example/a.jpg';
const row={id:'a',tenant_id:'tuibile',review_revision:1,name:'測試店家',city:'台中市',address:'測試地址',latitude:24,longitude:120,status:'active',public_consent:true,offers:[{kind:'consignment',application_url:'https://example.com/form'}],photos:[{object_path:'a.jpg',public_consent:true,sort_order:0}]};
const resolvePhoto=(path,id,tenant)=>path==='a.jpg'&&id==='a'&&tenant==='tuibile'?cover:null;
const post={id:'p1',campaign_id:'c1',tenant_id:'tuibile',platforms:['facebook','instagram','threads'],destinations:{facebookPageId:'fb',instagramId:'ig',threadsId:'th'},facebook_text:'核准文案',instagram_text:'核准文案',threads_text:'核准文案',hashtags:[],facebook_partner_ids:[],instagram_partner_ids:[],scheduled_at:'2026-12-13T10:00:00+08:00',image_url:cover,image_storage_path:'a.jpg'};
const connection={selected_page_id:'fb',selected_instagram_id:'ig',selected_threads_id:'th'};
const source=allianceSource(row,canonicalUrl,resolvePhoto,now),approval=await makeApproval(source,post,'owner');
function scenario({platform='facebook',kind='alliance',changes={},store=row,approvalRecord=approval,target=connection,quota=true,failRead=false,failQuota=false,failPublish=false}={}) {
 let reads=0,reserves=0,sends=0;
 const args={post:{...post,...changes},platform,connection:target,attempt:{id:'pub1',tenant_id:'tuibile',post_id:'p1',platform,status:'processing',attempt_count:1},now,resolvePhoto,
 loadBinding:async()=>{reads++;if(failRead)throw Error('db');return {kind,row:store,approval:approvalRecord,canonicalUrl}},reserve:async()=>{reserves++;if(failQuota)throw Error('db');return quota;},publish:async()=>{sends++;if(failPublish)throw Error('remote unknown');return {remoteId:'mock'}}};
 return {args,counts:()=>[reads,reserves,sends]};
}
test('current approval reaches existing publish callback for every platform',async()=>{for(const platform of post.platforms){const {args,counts}=scenario({platform});assert.deepEqual(await publishBoundary(args),{remoteId:'mock'});assert.deepEqual(counts(),[2,1,1]);}});
test('paused, changed URL, withdrawn photo, missing approval never reserve or send',async()=>{for(const opts of [{store:{...row,status:'paused'}},{store:{...row,offers:[{kind:'consignment',application_url:'https://example.com/new'}]}},{store:{...row,photos:[]}},{approvalRecord:null}]){const {args,counts}=scenario(opts);assert.equal((await publishBoundary(args)).ok,false);assert.deepEqual(counts(),[1,0,0]);}});
test('actual destination drift, including Threads, blocks prior to reservation',async()=>{for(const [platform,key] of [['facebook','selected_page_id'],['instagram','selected_instagram_id'],['threads','selected_threads_id']]){const {args,counts}=scenario({platform,target:{...connection,[key]:'changed'}});assert.equal((await publishBoundary(args)).ok,false);assert.deepEqual(counts(),[0,0,0]);}});
test('mention metadata may not bypass reviewed payload through concrete target or JSON string',async()=>{const metadata={facebook:{items:[{state:'ready',pageId:'injected'}]}};for(const mention_status of [metadata,JSON.stringify(metadata),'{bad json']){const {args,counts}=scenario({changes:{mention_status}});assert.equal((await publishBoundary(args)).ok,false);assert.deepEqual(counts(),[1,0,0]);}});
test('Threads requires authorized cover even if a photo-less snapshot was approved',async()=>{const noPhoto={...post,platforms:['threads'],image_url:'',image_storage_path:''};const a=await makeApproval(source,noPhoto,'owner');assert.ok(a);const {args,counts}=scenario({platform:'threads',changes:noPhoto,approvalRecord:a});assert.equal((await publishBoundary(args)).ok,false);assert.deepEqual(counts(),[1,0,0]);});
test('legacy and alliance both reserve common quota; exhaustion, replay and DB error deny',async()=>{for(const kind of ['legacy','alliance']){for(const opts of [{quota:false},{quota:'true'},{failQuota:true}]){const {args,counts}=scenario({kind,...opts});assert.equal((await publishBoundary(args)).ok,false);assert.deepEqual(counts(),[1,1,0]);}const {args,counts}=scenario({kind});assert.deepEqual(await publishBoundary(args),{remoteId:'mock'});assert.deepEqual(counts(),[2,1,1]);}});
test('missing source classification, DB read failure and invalid attempt fail closed',async()=>{for(const opts of [{kind:null},{failRead:true}]){const {args,counts}=scenario(opts);assert.equal((await publishBoundary(args)).ok,false);assert.deepEqual(counts(),[1,0,0]);}for(const change of [{tenant_id:'other'},{post_id:'different'},{status:'published'},{attempt_count:0}]){const {args,counts}=scenario();args.attempt={...args.attempt,...change};assert.equal((await publishBoundary(args)).ok,false);assert.deepEqual(counts(),[0,0,0]);}});
test('unknown remote outcome propagates and never releases durable quota',async()=>{const {args,counts}=scenario({failPublish:true});await assert.rejects(publishBoundary(args),/remote unknown/);assert.deepEqual(counts(),[2,1,1]);});

test('revoked consent, changed revision, source class or read failure during quota wait never send',async()=>{
 for(const mode of ['revoked','revision','legacy','db_error']){
  const {args,counts}=scenario();const load=args.loadBinding;let calls=0;
  args.loadBinding=async(...p)=>{const binding=await load(...p);if(++calls===1)return binding;
   if(mode==='db_error')throw Error('DB');if(mode==='legacy')return {kind:'legacy'};
   return {...binding,row:{...row,...(mode==='revoked'?{status:'paused'}:{review_revision:2})}};
  };
  assert.equal((await publishBoundary(args)).ok,false);assert.deepEqual(counts(),[2,1,0]);
 }
});
test('expired offer while waiting for quota invalidates previously reviewed source',async()=>{
 const timed={...row,offers:[{...row.offers[0],benefit:'優惠',benefit_end:'2026-12-13'}]};
 const before=new Date('2026-12-13T23:59:59+08:00'),after=new Date('2026-12-14T00:00:00+08:00');
 const approved=await makeApproval(allianceSource(timed,canonicalUrl,resolvePhoto,before),post,'owner');
 const {args,counts}=scenario({store:timed,approvalRecord:approved});let clock=before;
 args.clock=()=>clock;const reserve=args.reserve;args.reserve=async(...p)=>{clock=after;return reserve(...p)};
 assert.equal((await publishBoundary(args)).ok,false);assert.deepEqual(counts(),[2,1,0]);
});
