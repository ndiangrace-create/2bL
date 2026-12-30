import hashlib,sys
from pathlib import Path
base,final=map(Path,sys.argv[1:3])
def blob(b):return hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()
assert blob(base.read_bytes())=='2fa7c23c8952fa14972bda1b12984757931771c1'
assert blob(final.read_bytes())=='be5cf1b096ed5fd7c46d92cf4ddc3ab874c87e95'
a,b=base.read_text(),final.read_text()
def region(s,st,en):
 i=s.index(st);return s[i:s.index(en,i+len(st))]
for name,start,end in [
('safe cleanup + member render','function safeDuplicatePhone(value){','function adminManualSessionOptions(){'),
('native manual registration','function adminManualSessionOptions(){','function memberDayOpsSyncHtml')]:
 x,y=region(a,start,end),region(b,start,end);assert x==y;print('PASS',name,hashlib.sha256(x.encode()).hexdigest())
