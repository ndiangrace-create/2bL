import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { stageInactive } from './stage-inactive-2bl.mjs';

const worker = '2bl-v7';
const repo = 'ndiangrace-create/2bL';
const version = '76c2d8cb-591b-4a4e-b11d-d6888da01410';
const digest = '97659d25cce6c703505d5e399c46da66433dfa0aa99946edc8d3f6dc206d233a';
const origin = 'https://api.cloudflare.com/client/v4';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const check = (value, message) => { if (!value) throw new Error(message); };

export async function getVerifiedSource({ get, account, expectedVersion = version, expectedDigest = digest }) {
  check(/^[a-f0-9]{32}$/.test(account) && UUID.test(expectedVersion) && /^[a-f0-9]{64}$/.test(expectedDigest), 'Invalid reviewed baseline inputs');
  const base = '/accounts/' + account + '/workers';
  async function active() {
    const response = await get(base + '/scripts/' + worker + '/deployments');
    const latest = response.deployments?.[0];
    const activeVersions = latest?.versions;
    check(latest?.id && activeVersions?.length === 1 && Number(activeVersions[0].percentage) === 100, 'No single active deployment');
    check(activeVersions[0].version_id === expectedVersion, 'Active version changed; review the actual baseline before continuing');
    return latest.id;
  }
  const deployment = await active();
  const record = await get(base + '/workers/' + worker);
  check(record.name === worker && /^[A-Za-z0-9_-]{1,90}$/.test(record.id || ''), 'Wrong Worker');
  const v = await get(base + '/workers/' + encodeURIComponent(record.id) + '/versions/' + expectedVersion + '?include=modules');
  check(v.id === expectedVersion && typeof v.main_module === 'string' && Array.isArray(v.modules), 'Invalid version response');
  const matches = v.modules.filter(m => m.name === v.main_module);
  check(matches.length === 1 && matches[0].content_type === 'application/javascript+module', 'Invalid entry module');
  const encoded = matches[0].content_base64;
  check(typeof encoded === 'string' && encoded.length > 0 && encoded.length <= 16 * 1024 * 1024, 'Missing or oversized module');
  const bytes = Buffer.from(encoded, 'base64');
  check(bytes.toString('base64') === encoded, 'Invalid module encoding');
  const exact = createHash('sha256').update(bytes).digest('hex');
  check(exact === expectedDigest, 'Active module digest mismatch');
  check(await active() === deployment, 'Deployment changed while reading');
  return {bytes, publicReport: {worker, version: expectedVersion, sha256: exact, moduleCount: v.modules.length}};
}

async function main() {
  const { GITHUB_REPOSITORY, GITHUB_REF, GITHUB_EVENT_NAME, GITHUB_ACTIONS, RUNNER_TEMP, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN } = process.env;
  check(GITHUB_ACTIONS === 'true' && GITHUB_REPOSITORY === repo && GITHUB_REF === 'refs/heads/main' && GITHUB_EVENT_NAME === 'workflow_dispatch' && RUNNER_TEMP, 'Use the protected manual workflow');
  check(CLOUDFLARE_API_TOKEN, 'Cloudflare credential not available in protected environment');
  const adminOnly = process.env.COSER_EXECUTION_MODE === 'stage-admin';
  const stageMode = adminOnly || process.env.COSER_EXECUTION_MODE === 'stage-closed';
  check(process.env.COSER_EXECUTION_MODE === 'audit' || stageMode, 'Choose an authorized action');
  const request = async (route,method='GET',data) => {
    if (method !== 'GET'){
      const prefix='/accounts/'+CLOUDFLARE_ACCOUNT_ID+'/workers/workers/';
      check(stageMode && method==='POST' && route.startsWith(prefix) &&
        /^[A-Za-z0-9_-]{1,90}\/versions$/.test(route.slice(prefix.length)) && data?.deploy===false,
        'Only inactive version creation is allowed');
    }
    const res = await fetch(origin + route, {method, redirect:'error',
      headers:{authorization:'Bearer ' + CLOUDFLARE_API_TOKEN,...(method==='POST'?{'Content-Type':'application/json'}:{})},
      ...(method==='POST'?{body:JSON.stringify(data)}:{}),signal:AbortSignal.timeout(30_000)});
    if (!res.ok){const e=new Error('Cloudflare '+method+' rejected (HTTP '+res.status+')');e.status=res.status;throw e;}
    const body = await res.json();
    check(body.success === true && body.result, 'Cloudflare did not verify a result');
    return body.result;
  };
  const get = route => request(route);
  const { bytes, publicReport } = await getVerifiedSource({get, account: CLOUDFLARE_ACCOUNT_ID});
  const dir = await mkdtemp(join(RUNNER_TEMP, '2bl-coser-get-'));
  try {
    const source = join(dir, 'entry.mjs');
    await writeFile(source, bytes, {mode:0o600, flag:'wx'});
    check(spawnSync(process.execPath, ['--check', source], {stdio:'ignore'}).status === 0, 'Module syntax check failed');
    const symbols = ['dbRpc','verifyMemberSessionToken','loadFreshAdminAuthorization','_authAllowsSession'];
    const text = bytes.toString('utf8');
    for (const fn of symbols) {
      check((text.match(new RegExp('\\bfunction ' + fn + '\\s*\\(', 'g')) || []).length === 1, 'Native integration contract differs: ' + fn);
    }
    const issuer = text.match(/async function issueMemberToken\b[^]*?return signAdminJwt\(payload, env\);/g);
    check(issuer?.length === 1 && /\bmember_id\s*:/.test(issuer[0]), 'Existing member login does not provide the reviewed identity');
    let candidateRouteTests = false;
    const output=join(dir,'closed-candidate.mjs');
    if (process.env.COSER_RUN_CANDIDATE_TESTS === 'true') {
      const work = fileURLToPath(new URL('../coser-protected-candidate/2bl-coser-native-release/', import.meta.url));
      const result = spawnSync(process.execPath, ['verify-retained-routes.mjs', source, output], {
        cwd: work, env: {PATH:process.env.PATH || '/usr/bin:/bin'}, encoding:'utf8', timeout:90_000,
        maxBuffer:1_048_576, stdio:['ignore','pipe','ignore']
      });
      check(result.status === 0, 'Candidate route fixtures failed against current live module');
      let qa;
      try { qa = JSON.parse(result.stdout); } catch { throw new Error('Invalid candidate fixture result'); }
      check(qa.status==='pass' && qa.sourceSha256===publicReport.sha256 && qa.originalRoutesUnchanged===8 &&
        qa.waitingRoomClosed===true && qa.vendorSessionUnaffected===true && qa.closedPostPaths===4 &&
        qa.retiredOnlineIdentityActions===7 && qa.adminOnlyPublicClosed===true, 'Unexpected candidate fixture result');
      candidateRouteTests = true;
    }
    if(stageMode){
      check(candidateRouteTests, 'Cannot stage a candidate that was not built and tested here');
      const staged=await stageInactive({
        get, createVersion:(route,data)=>request(route,'POST',data),account:CLOUDFLARE_ACCOUNT_ID,
        expectedVersion:publicReport.version,expectedHash:publicReport.sha256,candidate:await readFile(output),commit:process.env.GITHUB_SHA,adminOnly
      });
      console.log(JSON.stringify({...staged,mode:adminOnly?'stage-admin':'stage-closed',candidateRouteTests}));
    }else console.log(JSON.stringify({...publicReport, syntaxValid:true, expectedNativeSymbols:symbols.length, stableMemberIdentity:true, candidateRouteTests, writes:0}));
  } finally {
    await rm(dir, {recursive:true, force:true});
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => { console.error(e.message); process.exitCode=1; });
