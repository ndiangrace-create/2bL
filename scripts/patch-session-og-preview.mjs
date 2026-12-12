// Candidate only: never deploys, writes to a new file, requires exact source anchors.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
function isSessionShareCrawler(userAgent) {
  return /facebookexternalhit|Facebot|meta-externalagent|meta-externalfetcher/i.test(String(userAgent||''));
}
function renderSessionShareOg(session,code) {
  const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const clean=(v,n)=>Array.from(String(v||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()).slice(0,n).join('');
  const url='https://2b-love.com/s/'+encodeURIComponent(code);
  const title=clean(session.name,140)||'兔彼樂活動報名';
  const desc=clean([session.venue,session.description].filter(Boolean).join('｜'),240)||'查看活動詳情與報名資訊';
  let image='https://2b-love.com/logo.jpg';
  try {
    const u=new URL(String(session.cover_url||''),'https://2b-love.com/');
    if(session.cover_url && u.protocol==='https:' && !u.username && !u.password && !u.hash) image=u.href;
  } catch {}
  const tags={'og:type':'website','og:locale':'zh_TW','og:title':title,'og:description':desc,'og:url':url,'og:image':image};
  return '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>'+esc(title)+'</title><link rel="canonical" href="'+esc(url)+'">'+Object.entries(tags).map(([k,v])=>'<meta property="'+k+'" content="'+esc(v)+'">').join('')+'</head><body><a href="'+esc('https://2b-love.com/?page=session&ses='+encodeURIComponent(session.id))+'">查看活動</a></body></html>';
}
export function applySessionOgPatch(source) {
  function once(from,to) {
    const i=source.indexOf(from);
    if(i<0 || source.indexOf(from,i+from.length)>=0) throw Error('Patch anchor missing or ambiguous; no candidate written.');
    source=source.slice(0,i)+to+source.slice(i+from.length);
  }
  once("async function hShortRedirect(env, code) {",isSessionShareCrawler.toString()+'\n'+renderSessionShareOg.toString()+'\nasync function hShortRedirect(env, code, userAgent) {');
  once("  return Response.redirect(sessionShareUrl(ctx && ctx.siteUrl, row.session_id), 302);",[
    "  const destination = sessionShareUrl(ctx && ctx.siteUrl, row.session_id);",
    "  // Keep all other tenants and private/closed sessions on their existing path.",
    "  if (row.tenant_id !== 'tuibile') return Response.redirect(destination, 302);",
    "  const shareHeaders = {'Cache-Control':'no-store','Vary':'User-Agent'};",
    "  if (isSessionShareCrawler(userAgent)) {",
    "    try {",
    "      const publicRows = await dbGet(env, 'sessions', `tenant_id=eq.tuibile&id=eq.${encodeURIComponent(row.session_id)}&status=in.(報名中,開放中)&select=id,name,venue,description,cover_url&limit=1`);",
    "      const session = Array.isArray(publicRows) ? publicRows[0] : null;",
    "      if (session && String(session.id) === String(row.session_id)) {",
    "        return new Response(renderSessionShareOg(session,code), {status:200,headers:{...shareHeaders,'Content-Type':'text/html;charset=utf-8'}});",
    "      }",
    "    } catch(e) { console.error('session OG preview lookup failed'); }",
    "  }",
    "  return new Response(null,{status:302,headers:{...shareHeaders,Location:destination}});"
  ].join('\n'));
  once("return await hShortRedirect(env, shortMatch[1].toLowerCase());","return await hShortRedirect(env, shortMatch[1].toLowerCase(), request.headers.get('User-Agent'));");
  return source;
}
export {isSessionShareCrawler,renderSessionShareOg};
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [input,output,expected]=process.argv.slice(2);
  if(!input||!output||!expected||path.resolve(input)===path.resolve(output))throw Error('Usage: node patch-session-og-preview.mjs SOURCE NEW_OUTPUT EXPECTED_SOURCE_SHA256');
  const src=fs.readFileSync(input,'utf8');
  const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
  if(sha(src)!==expected)throw Error('Source SHA256 differs from reviewed baseline');
  const result=applySessionOgPatch(src);
  fs.writeFileSync(output,result,{flag:'wx',mode:0o600});
  console.log(JSON.stringify({sourceSha256:sha(src),candidateSha256:sha(result)}));
}
