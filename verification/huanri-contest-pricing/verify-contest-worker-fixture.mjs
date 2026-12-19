import {readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {patchContestFinanceNative,originalTransferProfileExport} from './apply-contest-finance-native.mjs';
const root=resolve('.'),fixture=resolve('verification/huanri-contest-pricing');
const candidate=resolve('coser-protected-candidate');
const native=resolve(candidate,'2bl-coser-native-release');
const wire=resolve(candidate,'2bl-coser-worker-wire');
const combined=resolve(candidate,'2bl-coser-combined');
const replacements=[
 ['worker-entry.contest-finance.candidate.mjs',native,'worker-entry.mjs'],
 ['native-bindings.contest-finance.candidate.mjs',native,'native-bindings.mjs'],
 ['solo-protected-profile.mjs',native,'solo-protected-profile.mjs'],
 ['staff-bridge.contest-finance.candidate.mjs',wire,'staff-bridge.mjs'],
 ['staging-bridge.contest-finance.candidate.mjs',wire,'staging-bridge.mjs'],
 ['worker-adapter.solo.candidate.mjs',combined,'worker-adapter.mjs'],
 ...['pricing-rpc-binding.mjs','solo-pricing-rpc.mjs','solo-entry.mjs','bind-contest-finance.mjs','contest-native-finance.mjs','contest-payment-view.mjs'].map(name=>[name,combined,name]),
];
for(const [from,path,to] of replacements)copyFileSync(resolve(fixture,from),resolve(path,to));
const source=readFileSync(resolve(root,'worker.js'),'utf8').replace("from './lib/admin-authorization.js'","from '../../lib/admin-authorization.js'");
const patched=resolve(native,'.contest-public-base-fixture.mjs');
writeFileSync(patched,patchContestFinanceNative(source)+originalTransferProfileExport);
const verifier=resolve(native,'verify-retained-routes.mjs');
const check=readFileSync(verifier,'utf8');
if(!check.includes('coserNativeDbRpc'))throw Error('retained route verifier baseline changed');
const oldPaths="['coserPhoto','coserSubmit','coserDuoProof','coserDuoConfirm']";
if(!check.includes(oldPaths))throw Error('expected closed original routes');
writeFileSync(verifier,check.replace(oldPaths,
 "['coserPhoto','coserSubmit','coserDuoProof','coserDuoConfirm','coserPaymentRead','coserPaymentReport']").replace('closedPostPaths:4','closedPostPaths:6'));
execFileSync(process.execPath,[verifier,patched],{cwd:native,stdio:'inherit',timeout:90000});
