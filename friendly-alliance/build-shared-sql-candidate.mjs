// Offline additive SQL candidate. Existing intake + venue baseline required.
// Never executes SQL or connects to a database. Keep all new migrations atomic.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
export const migrations=Object.freeze({
 'public-photo.candidate.sql':'c483804a65060a41893421d4a2d0b9246f493aa8',
 'market-intel/inbox.candidate.sql':'9cf66d9cfce469783309b940a9fc16433f94c122',
 'market-intel/review.candidate.sql':'c1a49a3ef0c1bed9500441b57cf5c6020f89aa40',
 'social-source-rpc.candidate.sql':'74b46752af63f71af0331b47c4f836d732a804bb',
 'social-binding.candidate.sql':'728383d8e1d02a44eb50402b4c39372f8a4f15c2',
 'social-daily-quota.candidate.sql':'915925b98ccb5f9729d46520ea85cd1557a4f570',
 'social-publish-authorization.candidate.sql':'a62cd71dcd7517c05eac4a473fb0504cbed0d593',
 'social-draft-create.candidate.sql':'e90434dfa879aa8b73644030c2944d0abcc05623',
 'market-intel/own-session-location.candidate.sql':'ee7f9bd2d3e71a3bdd42fc33b2d929eabc80dc7c',
 'store-consignment-correction.candidate.sql':'3b7ad459f7cb97162be351ef425b1ffce6c75d1c',
 'store-profile-correction.candidate.sql':'a1648167c4c687ea93ffb36eef8077dbe4a5221a',
 'public-map-indexes.candidate.sql':'83fddf7253b1e3528e69c27a6d5c592acd52a152',
 'store-offer-import.candidate.sql':'fb1219b284c85ac62615cb7e79f50c7199afbe94',
 'store-photo-consent.candidate.sql':'f68b4d81be156815c439095bd31f76601ccf30ab',
 'store-photo-upload.candidate.sql':'55c8a94c17ed3f5f7851d74ca3b5312cde491263',
 'store-application-photo.candidate.sql':'97f8ab12294a05c02ffcce839189d68fa2e672c8'
});
const blob=s=>createHash('sha1').update('blob '+Buffer.byteLength(s)+'\0').update(s).digest('hex');
export async function buildSharedSqlCandidate(){
 const pieces=[];
 for(const [name,expected] of Object.entries(migrations)){
  const s=await readFile(new URL(name,import.meta.url),'utf8');
  if(blob(s)!==expected)throw Error('Reviewed SQL changed: '+name);
  const lines=s.trimEnd().split('\n');
  const start=lines.findIndex(l=>l==='begin;');
  if(start<0||lines.at(-1)!=='commit;'||lines.filter(l=>l==='begin;'||l==='commit;').length!==2)
   throw Error('Unexpected transaction boundary: '+name);
  pieces.push('-- Source: '+name+' '+expected+'\n'+lines.slice(start+1,-1).join('\n'));
 }
 return [
 '-- NOT DEPLOYABLE. Offline additive candidate; audit exact live schema and history first.',
 '-- Requires all publishers paused and drained, verified backup, and explicit authorization.',
 'begin;',
 "set local statement_timeout='25s';",
 "set local lock_timeout='3s';",
 "do $baseline$ begin",
 " if to_regclass('friendly_alliance.stores') is null or to_regclass('friendly_alliance.intake_receipts') is null",
 " or to_regclass('public.social_posts') is null or to_regclass('public.social_publish_attempts') is null",
 " or to_regprocedure('public.friendly_map_page(text,text,text,text,text,uuid,integer)') is null",
 " or not exists(select 1 from information_schema.columns where table_schema='friendly_alliance' and table_name='contacts' and column_name='venue_photo_url')",
 " then raise exception 'Required intake/venue/scheduler baseline missing'; end if;",
 " if (select count(*) from information_schema.columns where table_schema='public' and table_name='sessions' and column_name in ('id','tenant_id','name','organizer','venue','region','status','force_cancel','dates_json'))<>9",
 " then raise exception 'Required own session baseline missing'; end if;",
 " if to_regclass('friendly_alliance.market_event_inbox') is not null or to_regclass('friendly_alliance.social_daily_reservations') is not null or to_regclass('friendly_alliance.own_session_locations') is not null or to_regclass('friendly_alliance.own_session_location_log') is not null",
 " then raise exception 'Existing upgrade requires reconciliation'; end if;",
 "end $baseline$;",
 ...pieces,
 'commit;',''
 ].join('\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const output=process.argv[2];
 if(!output)throw Error('Supply a new local SQL candidate filename');
 await writeFile(output,await buildSharedSqlCandidate(),{flag:'wx',mode:0o600});
 console.log('Offline SQL candidate only; NOT deployable');
}
