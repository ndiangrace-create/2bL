"""Reads only the tracked main baseline and isolated candidate files."""
import hashlib,sys
from pathlib import Path
base_i, base_a, final_i, final_a = map(Path,sys.argv[1:5])
def git_sha(s): return hashlib.sha1(b'blob '+str(len(s)).encode()+b'\0'+s).hexdigest()
paths=[base_i,base_a,final_i,final_a]
assert [git_sha(p.read_bytes()) for p in paths]==['ab1b11267558c1582177becd2a99b4078e685d7b','e89e5f40a673c6e09b522987969c29d68d148e16','13c41932fe9ff70605078dcc2c9e61a707be1441','2fa7c23c8952fa14972bda1b12984757931771c1']
bi,ba,fi,fa=[p.read_text() for p in paths]
def region(s,start,end):
 i=s.index(start);return s[i:s.index(end,i+len(start))]
checks=[
 ("safe duplicate member cleanup + list render",ba,fa,"function safeDuplicatePhone(value){","function adminManualSessionOptions(){"),
 ("ordinary admin manual registration",ba,fa,"function adminManualSessionOptions(){","function memberDayOpsSyncHtml"),
 ("thumbnail CSS",bi,fi,".form-gallery-thumbs{",".form-hero-overlay"),
 ("gallery markup, scroll, error fallback",bi,fi,"function frontGalleryMarkup(images, title){","function buildFormHero(s, cover){"),
 ("full gallery hero including date/info",bi,fi,"function buildFormHero(s, cover){","function resetRegFormState(options={}){"),
 ("native registration payload, bundle, duplicate precheck, product/equipment/photo",bi,fi,"    const M=ST.member||{};\n    const body={","    let res=await apiPost(body);"),
]
for name, old, new, start,end in checks:
 a,b=region(old,start,end),region(new,start,end)
 if name.startswith("native registration payload"):
  extra="    \n    if(foodSafetyEnabled(s)){\n      const choice=$('foodSafetyChoice').value,file=$('foodSafetyFile')?.files?.[0];\n      try{body.foodSafetyProof={declared:choice,data:choice==='yes'&&file?await foodSafetyRead(file):''};}\n      catch{showFormError('無法讀取食品安全證明，請重新選檔');restoreBtn();return false;}\n    }\n"
  assert b.count(extra)==1
  b=b.replace(extra,'')
 assert a==b, name
 print("PASS",name,"unchanged; SHA256",hashlib.sha256(a.encode()).hexdigest())
