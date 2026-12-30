import hashlib
from pathlib import Path
def blob(b):return hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()
live=Path('liveI').read_text();candidate=Path('index.candidate.html').read_text();a=Path('liveA').read_text();b=Path('admin.candidate.html').read_text()
def region(s,start,end):
 i=s.index(start);return s[i:s.index(end,i+len(start))]
checks=[('food/category/truck/form helpers',live,candidate,'function stallCategorySelections(session) {','let stallPhotoDraft = {};'),('truck photo policy',live,candidate,'function stallPhotoDisplayMode(session) {','function stallPhotoEncode('),('native entire payload serialization',live,candidate,'    const M=ST.member||{};\n    const body={','    let res=await apiPost(body);'),('admin food control and protected proof',a,b,'function foodSafetySettingsRow(s){','function registrationAnswersHtml(reg) {'),('admin category + food settings controls',a,b,'function registrationFormSettingsHtml(session)','function foodSafetySettingsRow(s){')]
for title,old,new,left,right in checks:
 try:x,y=region(old,left,right),region(new,left,right)
 except ValueError:print('SKIP missing optional anchor:',title);continue
 assert x==y,title
 print('PASS',title,hashlib.sha256(x.encode()).hexdigest())
assert blob(Path('admin.candidate.html').read_bytes())=='be5cf1b096ed5fd7c46d92cf4ddc3ab874c87e95'
