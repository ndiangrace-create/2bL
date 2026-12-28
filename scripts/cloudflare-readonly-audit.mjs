import fs from "node:fs";
import os from 'node:os';
import path from 'node:path';
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const ACCOUNT_ID = process.env.CLOUDFLARE_ACCOUNT_ID || "";
const API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const TARGET_WORKER = "2bl-v7";
const FORBIDDEN_WORKER = "tobeloved-api";
const BOOTSTRAP = process.env.BOOTSTRAP_SOURCE === "true";
const ALLOW_WORKER_DIFF = process.env.ALLOW_WORKER_DIFF === "true";
const API = "https://api.cloudflare.com/client/v4";

if (!ACCOUNT_ID || !API_TOKEN) {
  throw new Error("缺少 CLOUDFLARE_ACCOUNT_ID 或 CLOUDFLARE_API_TOKEN GitHub Secret");
}
if (TARGET_WORKER === FORBIDDEN_WORKER) {
  throw new Error("安全阻斷：禁止操作 DOING Worker");
}

async function cf(path, { optional = false, raw = false } = {}) {
  const response = await fetch(API + path, {
    method: "GET",
    headers: { Authorization: `Bearer ${API_TOKEN}` }
  });
  if (!response.ok) {
    const detail = await response.text();
    if (optional) return { unavailable: true, status: response.status };
    throw new Error(`Cloudflare GET ${path} 失敗：HTTP ${response.status} ${detail.slice(0, 300)}`);
  }
  if (raw) return response;
  const payload = await response.json();
  if (payload.success === false) {
    throw new Error(`Cloudflare GET ${path} 失敗：${JSON.stringify(payload.errors || [])}`);
  }
  return payload.result;
}

function safeBinding(binding) {
  return {
    name: String(binding?.name || ""),
    type: String(binding?.type || "")
  };
}

async function decodeWorkerContent(bytes, contentType) {
  if (/javascript|ecmascript|text\/plain/i.test(contentType)) {
    return {
      sourceBytes: bytes,
      sourceContentType: contentType,
      entrypoint: "",
      parts: []
    };
  }

  if (!/multipart\/form-data/i.test(contentType)) {
    throw new Error(`無法安全解析 Worker 來源封包，Content-Type 為 ${contentType}`);
  }

  const form = await new Response(bytes, {
    headers: { "content-type": contentType }
  }).formData();
  const entries = [...form.entries()];
  const parts = entries.map(([name, value]) => ({
    name,
    content_type: typeof value === "string" ? "text/plain" : String(value.type || ""),
    size: typeof value === "string" ? Buffer.byteLength(value) : Number(value.size || 0)
  }));

  const metadataValue = form.get("metadata");
  let metadata = {};
  if (metadataValue) {
    const metadataText = typeof metadataValue === "string"
      ? metadataValue
      : Buffer.from(await metadataValue.arrayBuffer()).toString("utf8");
    metadata = JSON.parse(metadataText);
  }

  let entrypoint = String(metadata.main_module || metadata.body_part || "");
  let sourceValue = entrypoint ? form.get(entrypoint) : null;
  const executableParts = entries.filter(([name, value]) => {
    if (name === "metadata") return false;
    const type = typeof value === "string" ? "text/plain" : String(value.type || "");
    return /javascript|ecmascript|text\/plain/i.test(type) || /\.(?:mjs|cjs|js)$/i.test(name);
  });

  if (executableParts.length !== 1) {
    throw new Error(`安全阻斷：Worker 含 ${executableParts.length} 個程式模組，禁止只取其中一個建立 GitHub 基準`);
  }
  if (!sourceValue) {
    [entrypoint, sourceValue] = executableParts[0];
  }
  if (!sourceValue) {
    throw new Error("安全阻斷：找不到 Worker 正式入口程式");
  }

  const sourceBytes = typeof sourceValue === "string"
    ? Buffer.from(sourceValue)
    : Buffer.from(await sourceValue.arrayBuffer());
  const sourceContentType = typeof sourceValue === "string"
    ? "text/plain"
    : String(sourceValue.type || "");

  return { sourceBytes, sourceContentType, entrypoint, parts };
}

const token = await cf("/user/tokens/verify");
const settings = await cf(`/accounts/${ACCOUNT_ID}/workers/scripts/${TARGET_WORKER}/settings`);
const deployments = await cf(`/accounts/${ACCOUNT_ID}/workers/scripts/${TARGET_WORKER}/deployments`);
const versions = await cf(`/accounts/${ACCOUNT_ID}/workers/scripts/${TARGET_WORKER}/versions?per_page=5`, { optional: true });
const subdomain = await cf(`/accounts/${ACCOUNT_ID}/workers/scripts/${TARGET_WORKER}/subdomain`, { optional: true });
const secrets = await cf(`/accounts/${ACCOUNT_ID}/workers/scripts/${TARGET_WORKER}/secrets`, { optional: true });
const domains = await cf(`/accounts/${ACCOUNT_ID}/workers/domains`, { optional: true });
const zones = await cf(`/zones?account.id=${ACCOUNT_ID}&per_page=50`);

const matchedRoutes = [];
for (const zone of Array.isArray(zones) ? zones : []) {
  const routes = await cf(`/zones/${zone.id}/workers/routes`);
  for (const route of Array.isArray(routes) ? routes : []) {
    if (String(route.script || "") === TARGET_WORKER) {
      matchedRoutes.push({
        zone_name: String(zone.name || ""),
        pattern: String(route.pattern || "")
      });
    }
  }
}

const currentDeployment = Array.isArray(deployments?.deployments)
  ? deployments.deployments[0]
  : Array.isArray(deployments?.items)
    ? deployments.items[0]
    : Array.isArray(deployments)
      ? deployments[0]
      : null;


let sourceBytes, sourceContentType, entrypoint, deployedParts, contentType, deployedBundleSha256;
let auditedActiveVersion;
// Preview uploads can change content/v2 without changing production traffic.
if (process.env.OVERLAY_PRIVATE_DIR || process.env.AUDIT_VERSION_FROM_TRAFFIC === "true") {
  const traffic = currentDeployment?.versions;
  if (!Array.isArray(traffic) || traffic.length !== 1 || Number(traffic[0].percentage) !== 100) {
    throw new Error("安全阻斷：無法核對唯一承接流量的 Worker 版本");
  }
  const id = String(traffic[0].version_id || "");
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("安全阻斷：缺少承接流量的完整版本");
  const info = await cf(`/accounts/${ACCOUNT_ID}/workers/workers/${TARGET_WORKER}`);
  if (info?.name !== TARGET_WORKER || !/^[a-zA-Z0-9_-]{1,90}$/.test(info.id || "")) throw new Error("安全阻斷：Worker 識別不同");
  const active = await cf(`/accounts/${ACCOUNT_ID}/workers/workers/${encodeURIComponent(info.id)}/versions/${id}?include=modules,sourcemaps`);
  const main = active?.modules?.find(module => module.name === active?.main_module);
  if (active?.id !== id || !main?.content_base64 || main.content_type !== "application/javascript+module") {
    throw new Error("安全阻斷：無法比對目前承接流量的入口程式");
  }
  auditedActiveVersion = active;
  sourceBytes = Buffer.from(main.content_base64, "base64");
  if (!sourceBytes.length) throw new Error("安全阻斷：入口程式是空的");
  sourceContentType = main.content_type;
  entrypoint = active.main_module;
  deployedParts = active.modules.map(module => ({ name: module.name, content_type: module.content_type }));
  contentType = "application/json (active version)";
  deployedBundleSha256 = crypto.createHash("sha256").update(JSON.stringify(active.modules.map(m => [m.name, m.content_type, crypto.createHash("sha256").update(Buffer.from(m.content_base64||"", "base64")).digest("hex")]))).digest("hex");
} else {
  const contentResponse = await cf(`/accounts/${ACCOUNT_ID}/workers/scripts/${TARGET_WORKER}/content/v2`, { raw: true });
  const contentBytes = Buffer.from(await contentResponse.arrayBuffer());
  contentType = contentResponse.headers.get("content-type") || "";
  deployedBundleSha256 = crypto.createHash("sha256").update(contentBytes).digest("hex");
  ({ sourceBytes, sourceContentType, entrypoint, parts: deployedParts } = await decodeWorkerContent(contentBytes, contentType));
}
const deployedSha256 = crypto.createHash("sha256").update(sourceBytes).digest("hex");
if(process.env.GITHUB_REPOSITORY==='ndiangrace-create/2bL' && process.env.GITHUB_EVENT_NAME==='pull_request' && process.env.GITHUB_HEAD_REF==='work/fengle-food-safety-proof'){
  if(!auditedActiveVersion?.id)throw new Error('Food safety verification requires active production version');
  const {patchWorker,patchFront,patchAdmin}=await import('./fengle-food-safety-overlay.mjs');
  const loadHtml=async url=>{const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(15000)});if(!response.ok)throw new Error('Unable to read public page baseline');return response.text();};
  const [front,admin]=await Promise.all([loadHtml('https://2b-love.com/'),loadHtml('https://2b-love.com/admin.html?tenant=tuibile')]);
  const worker=patchWorker(sourceBytes.toString('utf8'));
  const check=code=>{ if(spawnSync(process.execPath,['--input-type=module','--check'],{input:code,stdio:['pipe','ignore','ignore']}).status!==0)throw new Error('Food safety syntax check failed'); };
  check(worker);
  for(const html of [patchFront(front),patchAdmin(admin)])for(const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi))if(match[1].trim())check(match[1]);
  const fixtures=fs.mkdtempSync(path.join(os.tmpdir(),'fengle-food-verify-'));
  try{
    const inputs=[sourceBytes,front,admin].map((value,index)=>{
      const file=path.join(fixtures,'test-'+index);
      fs.writeFileSync(file,value,{mode:0o600,flag:'wx'});
      return file;
    });
    const fixture=spawnSync(process.execPath,['scripts/test-fengle-food-safety.mjs',...inputs],{encoding:'utf8',timeout:15000,stdio:['ignore','pipe','pipe']});
    if(fixture.status!==0){
      const at=fixture.stderr?.match(/test-fengle-food-safety\.mjs:\d+:\d+/g)?.[0]||'unknown';
      const kind=fixture.stderr?.match(/(?:Assertion|Reference|Syntax|Type|Range)Error/)?.[0]||'unknown';
      const sym=fixture.stderr?.match(/ReferenceError: ([A-Za-z0-9_$]+) is not defined/)?.[1]||'';
      throw new Error('Food safety active-source isolated fixture failed: '+kind+' '+at+' '+sym);
    }
    console.log('Food safety active-source isolated fixture passed');
  }finally{fs.rmSync(fixtures,{recursive:true,force:true});}
  const seen=await cf(`/accounts/${ACCOUNT_ID}/workers/scripts/${TARGET_WORKER}/deployments`);
  if(seen.deployments?.[0]?.id!==currentDeployment?.id)throw new Error('Worker changed during audit');
  const pages=await cf(`/accounts/${ACCOUNT_ID}/pages/projects?per_page=100`,{optional:true});
  const exact=(Array.isArray(pages)?pages:[]).filter(p=>Array.isArray(p?.domains)&&p.domains.some(d=>d==='2b-love.com'));
  const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
  console.log(JSON.stringify({foodSafety:'current-worker and public HTML patches parse',activeVersion:auditedActiveVersion.id,sourceSha256:deployedSha256,candidateSha256:hash(worker),frontSha256:hash(front),adminSha256:hash(admin),pagesAccessible:!pages?.unavailable,pagesDomainMatches:exact.length,pagesGitLinked:exact.length===1?Boolean(exact[0].source):null,writes:0}));
}
let coordinatorDetailCandidateSha;
if (process.env.VERIFY_COORDINATOR_DETAIL_OVERLAY === "true") {
  if (!auditedActiveVersion?.id) throw new Error("明細檢查必須使用目前正式流量的唯讀版本");
  const { applyCoordinatorRegistrationDetail } = await import('./coordinator-registration-detail.mjs');
  const candidate = applyCoordinatorRegistrationDetail(sourceBytes.toString('utf8'));
  if (spawnSync(process.execPath, ['--input-type=module','--check'], {input:candidate}).status !== 0)
    throw new Error('協作報名明細：候選程式語法檢查未通過');
  const confirm = await cf(`/accounts/${ACCOUNT_ID}/workers/scripts/${TARGET_WORKER}/deployments`);
  const traffic = confirm.deployments?.[0] ?? (Array.isArray(confirm)?confirm[0]:null);
  if (traffic?.id !== currentDeployment?.id || traffic?.versions?.length !== 1 ||
      traffic?.versions?.[0]?.version_id !== auditedActiveVersion.id || Number(traffic?.versions?.[0]?.percentage)!==100)
    throw new Error('協作報名明細：唯讀檢查期間正式版本改變，請重新驗證');
  coordinatorDetailCandidateSha = crypto.createHash('sha256').update(candidate).digest('hex');
  console.log(JSON.stringify({coordinatorRegistrationDetail:'candidate syntax verified',activeVersion:auditedActiveVersion.id,sourceSha256:deployedSha256,candidateSha256:coordinatorDetailCandidateSha,writes:0}));
}


const currentVersion = auditedActiveVersion || (Array.isArray(versions?.items)
  ? versions.items[0]
  : Array.isArray(versions?.versions)
    ? versions.versions[0]
    : Array.isArray(versions)
      ? versions[0]
      : null);

const customDomains = Array.isArray(domains)
  ? domains
      .filter(item => String(item?.service || item?.script || "") === TARGET_WORKER)
      .map(item => String(item?.hostname || item?.domain || ""))
      .filter(Boolean)
  : [];

const report = {
  generated_at: new Date().toISOString(),
  repository: process.env.GITHUB_REPOSITORY || "",
  git_ref: process.env.GITHUB_REF || "",
  git_sha: process.env.GITHUB_SHA || "",
  cloudflare_account_suffix: ACCOUNT_ID.slice(-6),
  token_status: String(token?.status || "active"),
  worker_name: TARGET_WORKER,
  forbidden_worker_untouched: FORBIDDEN_WORKER,
  deployed_bundle_sha256: deployedBundleSha256,
  deployed_bundle_content_type: contentType,
  deployed_content_sha256: deployedSha256,
  deployed_content_type: sourceContentType,
  deployed_entrypoint: entrypoint,
  ...(coordinatorDetailCandidateSha?{coordinator_registration_detail_candidate_sha256:coordinatorDetailCandidateSha}:{}),
  deployed_parts: deployedParts,
  compatibility_date: String(settings?.compatibility_date || ""),
  compatibility_flags: Array.isArray(settings?.compatibility_flags) ? settings.compatibility_flags : [],
  usage_model: String(settings?.usage_model || ""),
  bindings: Array.isArray(settings?.bindings) ? settings.bindings.map(safeBinding) : [],
  secret_names: Array.isArray(secrets)
    ? secrets.map(item => String(item?.name || "")).filter(Boolean)
    : [],
  secrets_endpoint_available: !secrets?.unavailable,
  workers_dev: subdomain?.unavailable
    ? { endpoint_available: false }
    : {
        endpoint_available: true,
        enabled: Boolean(subdomain?.enabled),
        previews_enabled: Boolean(subdomain?.previews_enabled)
      },
  routes: matchedRoutes,
  custom_domains: customDomains,
  current_version_id: String(currentVersion?.id || ""),
  current_version_created_on: String(currentVersion?.metadata?.created_on || currentVersion?.created_on || ""),
  current_deployment: currentDeployment
    ? {
        id: String(currentDeployment.id || ""),
        created_on: String(currentDeployment.created_on || ""),
        source: String(currentDeployment.source || ""),
        versions: Array.isArray(currentDeployment.versions)
          ? currentDeployment.versions.map(version => ({
              version_id: String(version?.version_id || ""),
              percentage: Number(version?.percentage || 0)
            }))
          : []
      }
    : null
};

fs.mkdirSync(".automation", { recursive: true });
fs.writeFileSync(".automation/cloudflare-audit.json", JSON.stringify(report, null, 2) + "\n");

const sourcePath = process.env.EXPECTED_WORKER_SOURCE_PATH || "worker.js";
if (fs.existsSync(sourcePath)) {
  const localBytes = fs.readFileSync(sourcePath);
  const localSha = crypto.createHash("sha256").update(localBytes).digest("hex");
  report.expected_worker_source_path = sourcePath;
  report.expected_worker_source_sha256 = localSha;
  if (fs.existsSync("worker.js")) {
    report.github_worker_sha256 = crypto.createHash("sha256")
      .update(fs.readFileSync("worker.js"))
      .digest("hex");
  }
  report.worker_source_matches_deployment = localSha === deployedSha256;
  fs.writeFileSync(".automation/cloudflare-audit.json", JSON.stringify(report, null, 2) + "\n");
  if (localSha !== deployedSha256) {
    if (!ALLOW_WORKER_DIFF) {
      throw new Error(`安全阻斷：預期部署檔 ${sourcePath} (${localSha}) 與 Cloudflare 2bl-v7 (${deployedSha256}) 不一致`);
    }
    const baselinePath = ".automation/cloudflare-baseline.json";
    if (!fs.existsSync(baselinePath)) {
      throw new Error("安全阻斷：允許工作分支修改前，必須存在 Cloudflare 核准基準");
    }
    const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"));
    if (String(baseline.deployed_content_sha256 || "") !== deployedSha256) {
      throw new Error("安全阻斷：Cloudflare 正式來源已偏離工作分支建立時基準");
    }
    report.authorized_work_branch_diff = true;
    fs.writeFileSync(".automation/cloudflare-audit.json", JSON.stringify(report, null, 2) + "\n");
  }
} else if (BOOTSTRAP) {
  if (!/javascript|ecmascript|text\/plain/i.test(sourceContentType)) {
    throw new Error(`無法安全取回 Worker 入口檔，Content-Type 為 ${sourceContentType}`);
  }
  const sourceText = sourceBytes.toString("utf8");
  const secretPatterns = [
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /(?:sk|rk)-[A-Za-z0-9_-]{20,}/,
    /eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/
  ];
  if (secretPatterns.some(pattern => pattern.test(sourceText))) {
    throw new Error("安全阻斷：已部署 Worker 原始碼疑似含硬編碼機密，禁止提交 GitHub");
  }
  fs.writeFileSync(sourcePath, sourceBytes);
  fs.writeFileSync(".automation/cloudflare-baseline.json", JSON.stringify(report, null, 2) + "\n");
  console.log(`已從 Cloudflare 2bl-v7 取得正式來源，SHA-256：${deployedSha256}`);
} else {
  throw new Error("安全阻斷：GitHub 尚無 worker.js，且本次未授權來源初始化");
}

console.log(JSON.stringify({
  ok: true,
  worker: TARGET_WORKER,
  sha256: deployedSha256,
  version: report.current_version_id || report.current_deployment?.versions?.[0]?.version_id || "",
  routes: matchedRoutes.length,
  custom_domains: customDomains.length,
  bindings: report.bindings.length,
  secret_names: report.secret_names.length
}));
