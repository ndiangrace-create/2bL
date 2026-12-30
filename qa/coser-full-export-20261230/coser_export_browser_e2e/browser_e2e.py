from playwright.sync_api import sync_playwright
from pathlib import Path
from urllib.parse import urlparse,parse_qs
from urllib.request import build_opener,ProxyHandler,Request
from urllib.error import HTTPError
import json,openpyxl,os
out=Path('coser_export_browser_e2e');root=Path('coser_signing_combined_candidate')
html=Path(os.environ.get('ADMIN_CANDIDATE',str(root/'admin.html'))).read_text(); sid='SES_46f5567c897d42a181d6'
host='http://127.0.0.1:'+ (out/'port.txt').read_text().strip()
opener=build_opener(ProxyHandler({}))
fixture_url='https://2b-love.com/admin.html?tenant=tuibile'
session={'id':sid,'name':'幻日祭 Coser 全國賽（隔離合成）','type':'活動報名','eventId':'TEST-EVENT','venue':'測試地點','status':'報名中','limit':20,'dates':[{'date':'2027-03-13','start':'11:00','end':'18:00'}],'fee':150,'deposit':0,'modules':{}}
calls=[]
def auth_of(role):
 return {'email':'qa@example.invalid','display_name':'測試管理員','normalized_role':role,'tenant_id':'tuibile','authorization':{'role':role,'scopeType':'platform' if role=='platform_super_admin' else 'organizer' if role=='organizer_owner' else 'session','allowedSessionIds':None if role=='platform_super_admin' else [sid],'capabilities':{'canPlatform':role=='platform_super_admin','canManageTenantSettings':role=='platform_super_admin','canManageRegistrations':True,'canManageOnsite':True}}}
def http(body,origin='https://2b-love.com'):
 req=Request(host+'/api?action=coserFullExport',data=json.dumps(body).encode(),headers={'content-type':'application/json','origin':origin},method='POST')
 try:
  with opener.open(req,timeout=15) as resp:return resp.status,resp.headers,resp.read()
 except HTTPError as e:return e.code,e.headers,e.read()
def metrics():
 with opener.open(host+'/__metrics') as r:return json.load(r)
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/tmp/chromium'),headless=True,args=['--no-sandbox'])
 for width,role,token in [(1280,'platform_super_admin','qa.root.synthetic'),(390,'organizer_owner','qa.owner.synthetic')]:
  c=b.new_context(viewport={'width':width,'height':900},accept_downloads=True,is_mobile=width==390,has_touch=width==390)
  c.add_init_script('localStorage.setItem("tb_v3",JSON.stringify('+json.dumps(dict(email='qa@example.invalid',token=token,role=role,tenantId='tuibile'))+'));')
  def route_handler(route):
   req=route.request;u=urlparse(req.url);q={k:v[0] for k,v in parse_qs(u.query).items()}
   if u.netloc=='2b-love.com' and u.path=='/admin.html':return route.fulfill(status=200,content_type='text/html',body=html)
   if u.netloc=='2b-love.com' and u.path in ['/coser-staff-ui.mjs','/coser-export.mjs']:return route.fulfill(status=200,content_type='text/javascript',body=(root/u.path[1:]).read_text())
   headers={'access-control-allow-origin':'https://2b-love.com','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS','content-type':'application/json'}
   if req.method=='OPTIONS':return route.fulfill(status=204,headers=headers,body='')
   try:payload=req.post_data_json if req.method=='POST' else q
   except:payload={}
   action=q.get('action') or (payload or {}).get('action','')
   if u.path.endswith('/admin/me'):out_data=auth_of(role)
   elif action=='getSessionDashboard':out_data=[session]
   elif action=='coserFullExport':
    # Every network request is intercepted. Only this action goes to actual loopback Worker+PGlite.
    status,h,data=http(payload)
    calls.append((width,role,status,payload.get('kind')))
    return route.fulfill(status=status,headers={**headers,'cache-control':h.get('cache-control','')},body=data)
   elif action in ('coserExport','coserOnsiteExport','coserAdminRoster'):out_data={'ok':True,'entries':[]}
   else:out_data={}
   return route.fulfill(status=200,headers=headers,body=json.dumps(out_data))
  c.route('**/*',route_handler)
  page=c.new_page();page.goto(fixture_url)
  page.get_by_text(session['name'],exact=True).wait_for(timeout=15000)
  print(width,role,'session card visible',flush=True)
  with page.expect_download(timeout=25000) as d:page.get_by_role('button',name='下載',exact=True).first.click()
  file=out/f'{role}-{width}.xlsx';d.value.save_as(file)
  wb=openpyxl.load_workbook(file)
  assert len(wb.sheetnames)==7,wb.sheetnames
  ws=wb['完整總表'];rows=list(ws.values)
  assert len(rows)==7, len(rows)
  headings=rows[0]
  assert len(headings)>=59,len(headings)
  dual=[row for row in rows[1:] if 'QA選手1' in row and 'QA選手2' in row]
  assert len(dual)==1,dual
  cells=[str(v) for row in rows for v in row if v is not None]
  assert not any('MUST-NOT-EXPORT' in x or 'foreign-only' in x for x in cells)
  assert any('舊件部分資料未提供' in x for x in cells)
  print(width,role,'PASS actual browser → local Worker → PGlite service RPC → decrypt → 7 Excel worksheets, 6 entries, dual same row',flush=True)
  c.close()
 b.close()
assert calls==[(1280,'platform_super_admin',200,'all'),(390,'organizer_owner',200,'all')],calls
m=metrics();assert m=={'auth':4,'rpc':2},m
payload={'tenant':'tuibile','sessionId':sid,'email':'qa@example.invalid','token':'qa.coordinator.synthetic','kind':'all'}
assert http(payload)[0]==403
payload['token']='qa.root.synthetic';payload['sessionId']='wrong-session'
assert http(payload)[0]==403
payload['sessionId']=sid
assert http(payload,origin='https://foreign.invalid')[0]==403
assert metrics()['rpc']==2
print('PASS actual HTTP denies coordinator, cross-session, foreign origin; no additional DB snapshot.')
