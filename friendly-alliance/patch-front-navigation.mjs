// Apply only to the exact reviewed 2BL homepage. No deployment or data writes.
import {createHash} from 'node:crypto';
import {reviewedAdminCommit,reviewedIntegratedMain} from './market-intel/patch-admin.mjs';

export const reviewedFrontBlob='4d26c3fcd1e3e5d669087ec902897900cc9adc5d';
const reviewedFrontBaselines=Object.freeze({
 [reviewedAdminCommit]:reviewedFrontBlob,
 'f1f9fbcca71b5812254ef78b0d5972f85937ad73':reviewedFrontBlob,
 [reviewedIntegratedMain]:'e9b0d5ee4e11563f20f6250b31bde6028a09c009'
});
const sectionAnchor='  <!-- 友善店家招募：獨立於攤商場次 -->';
const tenantAnchor='// LINE_URL / LINEPAY_LINK / CARDPAY_LINK 一律由 frontBootstrap 依 tenant 設定載入';
const section=`  <!-- 地圖入口：與兔彼樂自有報名流程分離 -->
  <section id="friendlyAllianceNavigation" aria-labelledby="friendlyAllianceNavigationTitle" hidden
    style="margin:0 14px 14px;padding:14px 16px;border:1px solid #cbddcf;border-radius:14px;background:#fff;color:#203126">
    <h2 id="friendlyAllianceNavigationTitle" style="margin:0 0 6px;font-size:19px;line-height:1.35;font-weight:900">全台市集情報地圖</h2>
    <p style="margin:0 0 10px;font-size:14px;line-height:1.55">探索友善店家、寄賣合作及各地主辦的市集活動。外部活動請使用原主辦報名連結。</p>
    <div style="display:flex;flex-wrap:wrap;gap:8px">
      <a href="/alliance/index.html?view=all" style="display:inline-flex;align-items:center;min-height:44px;padding:8px 14px;box-sizing:border-box;border-radius:8px;background:#25634a;color:#fff;font-size:14px;font-weight:800;text-decoration:none">開啟全台地圖</a>
      <a href="/alliance/index.html?view=events" style="display:inline-flex;align-items:center;min-height:44px;padding:8px 14px;box-sizing:border-box;border:1px solid #25634a;border-radius:8px;color:#25634a;font-size:14px;font-weight:800;text-decoration:none">查詢本月市集</a>
    </div>
  </section>

`;
const tenantShow=`// The alliance is company-scoped; do not expose the new entry to other tenants.
if (TENANT_ID === 'tuibile') document.getElementById('friendlyAllianceNavigation').hidden = false;
`;
function once(s,a,b){if(s.split(a).length!==2)throw Error('Front navigation anchor changed');return s.replace(a,()=>b);}
export function patchFrontNavigation(source,{reviewedCommit=reviewedAdminCommit}={}){
 const blob=createHash('sha1').update('blob '+Buffer.byteLength(source)+'\0').update(source).digest('hex');
 if(!Object.hasOwn(reviewedFrontBaselines,reviewedCommit)||blob!==reviewedFrontBaselines[reviewedCommit])throw Error('Front source differs from reviewed main');
 return once(once(source,sectionAnchor,section+sectionAnchor),tenantAnchor,tenantShow+tenantAnchor);
}
