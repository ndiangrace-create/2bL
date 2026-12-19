// Feature-gated extension of the original Coser settings/read/submit dependency.
// Disabled by default; this module does not activate event pricing.
const T='tuibile', S='SES_46f5567c897d42a181d6';
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
export function scopedCompetitionPricing(raw){
 const c=raw?.competitionPricing;
 if(c?.active!==true || !uuid(c.revision) ||
    ![c.solo,c.duo].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=1_000_000))return null;
 return {active:true,revision:c.revision,solo:c.solo,duo:c.duo};
}
export function withContestPricingBindings(core,{env,dbRpc}){
 if(env?.COSER_PRICING_READY!=='true')return core;
 const scope=x=>x?.tenant===T&&x?.sessionId===S;
 return {...core,
  async readPublicSettings(q){
   if(!scope(q))return core.readPublicSettings(q);
   const r=await dbRpc(env,'coser_pricing_read_public',{p_t:T,p_s:S});
   if(!r||typeof r!=='object'||Array.isArray(r))throw Error('Contest pricing not available');
   return r;
  },
  async receiveTeamOnce(q){
   if(!scope(q)||!(q?.entries?.duo||q?.entries?.solo))return core.receiveTeamOnce(q);
   if(q.priceRevision!=null&&!uuid(q.priceRevision))return {ok:false,code:'price-changed'};
   return dbRpc(env,'coser_priced_receive',{
    p_t:T,p_s:S,p_m:q.memberId,p_req:q.requestId,p_h:q.hmac,p_entries:q.entries,
    p_price_revision:q.priceRevision??null,
   });
  },
 };
}
