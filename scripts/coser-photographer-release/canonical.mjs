import { createHash } from 'node:crypto';
// esbuild leaves source-path comments for ephemeral entry and baseline modules.
// Normalize only these two standalone source comments, never executable bytes.
export function canonicalSHA(bytes){
 const source=bytes.toString('utf8');
 const clean=source.replace(/^([ \t]*\/\/[ \t]*(?:[^\s]*\/)??\.native-check-(?:baseline|entry)-)[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(\.mjs[ \t]*)$/gm,'$1build-placeholder$2');
 return createHash('sha256').update(clean).digest('hex');
}
