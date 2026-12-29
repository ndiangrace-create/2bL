from playwright.sync_api import sync_playwright, expect
from pathlib import Path
from urllib.parse import urlparse, parse_qs
import base64, json, os
p=Path(__file__).resolve().parents[2]
API='https://2bl-v7.ndiangrace.workers.dev'
HOST='http://gallery.qa.test'
PREFIX='https://douhmxipedgpfbvfynbq.supabase.co/storage/v1/object/public/covers/tuibile/'
IMAGE=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0loAAAAASUVORK5CYII=')
def session(i=1):
 return dict(id=f'SES_GALLERY_QA_{i}',name=f'隔離測試場次 {i}',type='市集場次',region='台中',venue='測試場地',desc='測試報名說明',status='報名中',registrationOpen=True,needReview=True,cover=PREFIX+'999_cover.jpg',fee=500,deposit=0,limit=20,maxStalls=1,dates=[dict(date='2027-03-13',fee=500,limit=20)],portals=['市集報名'],modules=dict(agreement=False,registrationProducts='off',featureNotTouched={'enabled':True}),equip={},addons=[])
sessions={s['id']:s for s in [session(1),session(2)]}
sid='SES_GALLERY_QA_1'
uploads=[]
writes=[]
def handle(route):
 req=route.request; url=urlparse(req.url)
 def reply(value):route.fulfill(json=value,headers={'Access-Control-Allow-Origin':'*'})
 if req.url.startswith(PREFIX):
  route.fulfill(status=404 if '404_' in req.url else 200,body=b'' if '404_' in req.url else IMAGE,content_type='image/png');return
 if req.url.startswith(HOST+'/'):
  path=url.path.lstrip('/') or 'index.html'
  valid={'index.html','admin.html'}
  if path in valid:route.fulfill(body=(p/path).read_text(),content_type='text/html; charset=utf-8');return
  route.fulfill(status=404);return
 if req.url.startswith(API):
  if req.method=='OPTIONS':
   route.fulfill(status=204,headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type,cache-control','Access-Control-Allow-Methods':'GET,POST,OPTIONS'});return
  body=req.post_data_json if req.method=='POST' else {k:v[0] for k,v in parse_qs(url.query).items()}
  act=body.get('action'); who=body.get('id') or body.get('sessionId')
  if act=='uploadCover':
   assert body['token']=='qa-gallery-only' and body['tenant']=='tuibile'
   assert body['image'].startswith('data:image/jpeg;base64,')
   uploads.append(PREFIX+str(1000+len(uploads))+'_qapic.jpg')
   reply(dict(url=uploads[-1]));return
  if act=='updateSession':
   assert body['token']=='qa-gallery-only' and who==sid and body['tenant']=='tuibile'
   writes.append(body)
   # Existing Worker persists modules_json unchanged through JSON serialization.
   s=sessions[who];s['modules']=json.loads(json.dumps(body['modules']));s['cover']=body['cover']
   reply(dict(success=True));return
  if act=='getSession':reply(sessions.get(who));return
  if act=='getSessionDashboard':reply(sessions.get(who));return
  if act=='frontBootstrap':reply(dict(sessions=list(sessions.values()),events=[],bundles=[],config={},siteConfig={}));return
  if act=='getSessions':reply(list(sessions.values()));return
  if act in ('getSessionAgreement','getSiteConfig'):reply({});return
  if act in ('shortLinkStats','listActivePhotoFrames'):reply([]);return
  if req.method=='POST':raise RuntimeError('Unexpected write '+str(act))
  reply([]);return
 route.abort()
with sync_playwright() as api:
 b=api.chromium.launch(executable_path=os.environ.get('QA_CHROMIUM'),headless=True,args=['--no-sandbox'])
 def page(**kw):
  c=b.new_context(**kw);c.route('**/*',handle);t=c.new_page();t.set_default_timeout(6500);return t
 admin=page(viewport={'width':390,'height':820})
 admin.goto(HOST+'/admin.html?tenant=tuibile',wait_until='domcontentloaded')
 admin.evaluate('([id,s])=>{Object.assign(AdminState,{tenantId:"tuibile",email:"qa@example.invalid",token:"qa-gallery-only",role:"platform_super_admin",sessions:[s]});$("loginPage").classList.add("hidden");$("adminPage").classList.remove("hidden");return openSessionSettings(id);}',[sid,sessions[sid]])
 u=admin.locator('#sessionGalleryFiles')
 expect(u).to_be_visible()
 u.set_input_files([dict(name=f'{i}.png',mimeType='image/png',buffer=IMAGE) for i in range(9)])
 expect(admin.locator('#sessionGalleryStatus')).to_contain_text('最多再加 8 張')
 assert not uploads
 u.set_input_files([dict(name=k,mimeType='image/png',buffer=IMAGE) for k in ['一.png','二.png','三.png']])
 expect(admin.locator('#sessionGalleryRows img')).to_have_count(3)
 admin.get_by_role('button',name='第 3 張往前移').click()
 admin.get_by_role('button',name='移除第 1 張').click()
 expect(admin.locator('#sessionGalleryRows img')).to_have_count(2)
 wanted=[uploads[2],uploads[1]]
 assert json.loads(admin.locator('#set_registrationGallery').input_value())==wanted
 admin.get_by_role('button',name='儲存場次設定',exact=True).click()
 expect(admin.get_by_text('已儲存場次設定',exact=True)).to_be_visible()
 assert len(writes)==1 and writes[0]['modules']['registrationGallery']==wanted
 assert writes[0]['cover']==PREFIX+'999_cover.jpg'
 assert writes[0]['modules']['featureNotTouched']=={'enabled':True}
 admin.evaluate('(id)=>openSessionSettings(id)',sid)
 expect(admin.locator('#sessionGalleryRows img')).to_have_count(2)
 assert json.loads(admin.locator('#set_registrationGallery').input_value())==wanted
 admin.evaluate('AdminState.tenantId="qa-other"')
 admin.evaluate('(id)=>openSessionSettings(id)',sid)
 expect(admin.locator('#sessionGalleryEditor')).to_have_count(0)
 for width in (390,1100):
  t=page(viewport={'width':width,'height':820},is_mobile=width==390,has_touch=width==390)
  t.goto(HOST+'/?page=session&ses='+sid,wait_until='domcontentloaded')
  g=t.get_by_role('region',name='活動相簿')
  expect(g).to_be_visible()
  g.scroll_into_view_if_needed()
  expect(g.get_by_role('status')).to_have_text('1 / 3')
  expect(g.locator('img')).to_have_count(3)
  assert g.locator('img').evaluate_all('(imgs)=>imgs.map(i=>i.getAttribute("src"))')==[PREFIX+'999_cover.jpg',*wanted]
  assert g.bounding_box()['width']<=width
  t.wait_for_function("document.querySelector('.form-gallery-slide img')?.naturalWidth>0")
  if width==390:
   # Real touch gesture via Chromium DevTools, not scrollLeft assignment.
   cdp=t.context.new_cdp_session(t);box=g.bounding_box()
   x=box['x']+box['width']*.82;y=box['y']+box['height']*.38
   cdp.send('Input.dispatchTouchEvent',dict(type='touchStart',touchPoints=[dict(x=x,y=y)]))
   for i in range(1,13):
    cdp.send('Input.dispatchTouchEvent',dict(type='touchMove',touchPoints=[dict(x=x-box['width']*.63*i/12,y=y)]))
    t.wait_for_timeout(27)
   cdp.send('Input.dispatchTouchEvent',dict(type='touchEnd',touchPoints=[]))
  else:g.get_by_role('button',name='下一張').click()
  expect(g.get_by_role('status')).to_have_text('2 / 3')
  g.get_by_role('button',name='上一張').click()
  expect(g.get_by_role('status')).to_have_text('1 / 3')
  assert t.get_by_role('button',name='上一張').is_disabled()
  expect(t.get_by_text('測試報名說明',exact=False).first).to_be_visible()
  t.goto(HOST+'/?page=session&ses=SES_GALLERY_QA_2',wait_until='domcontentloaded')
  expect(t.locator('#formHero > img.form-hero-img')).to_be_visible()
  expect(t.get_by_role('region',name='活動相簿')).to_have_count(0)
 # One failed image does not hide the other slides or alter the share cover.
 sessions[sid]['modules']['registrationGallery']=[PREFIX+'404_missing.jpg',wanted[0],'https://outside.invalid/photo.jpg']
 t=page(viewport={'width':390,'height':820},has_touch=True,is_mobile=True)
 t.goto(HOST+'/?page=session&ses='+sid,wait_until='domcontentloaded')
 g=t.get_by_role('region',name='活動相簿')
 expect(g.locator('img')).to_have_count(3)
 g.get_by_role('button',name='下一張').click()
 expect(g.locator('.form-gallery-slide').nth(1).locator('.form-gallery-error')).to_be_visible()
 g.get_by_role('button',name='下一張').click()
 expect(g.get_by_role('status')).to_have_text('3 / 3')
 assert len(writes)==1
 print('PASS: multi-select upload, order, remove, existing settings and cover preserved, re-open read-back, other tenant excluded, guest desktop and actual mobile swipe, legacy cover retained')
 b.close()
