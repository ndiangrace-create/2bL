import {build} from 'esbuild';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const path=(s)=>fileURLToPath(new URL(s,import.meta.url));
await mkdir(path('./admin/vendor'),{recursive:true});
await build({entryPoints:[path('./admin/xlsx-worker-entry.mjs')],outfile:path('./admin/vendor/roster-xlsx.worker.js'),
  bundle:true,minify:true,platform:'browser',target:['es2021'],legalComments:'inline'});
