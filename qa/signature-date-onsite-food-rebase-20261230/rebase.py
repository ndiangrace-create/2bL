"""Reproduce isolated candidate from exact Git blobs; never run against deployment files."""
import hashlib,sys,subprocess,re
from pathlib import Path
source=Path(sys.argv[1]);out=Path(sys.argv[2]);assert source.resolve()!=out.resolve();out.mkdir(parents=True,exist_ok=True)
pins={'baseI':'ab1b11267558c1582177becd2a99b4078e685d7b','baseA':'e89e5f40a673c6e09b522987969c29d68d148e16','liveI':'865729a055b256414083e5a36bfbbcc2d5e1dd19','liveA':'f717737cc9614ca237a6464a76face419897260a','oldI':'13c41932fe9ff70605078dcc2c9e61a707be1441','oldA':'be5cf1b096ed5fd7c46d92cf4ddc3ab874c87e95','onsite':'7b8993c09aca39558d17483f27e96c0f02a1596f'}
def blob(b):return hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()
for k,v in pins.items():assert blob((source/k).read_bytes())==v,k
def merge(a,b,c):
 return subprocess.run(['git','merge-file','-p',str(source/a),str(source/b),str(source/c)],capture_output=True)
r=merge('liveI','baseI','oldI');assert r.returncode==2
s,n=re.subn(r'^<<<<<<< liveI\n(.*?)^=======\n.*?^>>>>>>> oldI\n',r'\1',r.stdout.decode(),flags=re.M|re.S)
# With absolute paths merge-file conflict labels are paths; use exact pinned names.
if n==0:
 s,n=re.subn(r'^<<<<<<< .*liveI\n(.*?)^=======\n.*?^>>>>>>> .*oldI\n',r'\1',r.stdout.decode(),flags=re.M|re.S)
assert n==2
food="""    if(foodSafetyEnabled(s)){
      const choice=$('foodSafetyChoice').value,file=$('foodSafetyFile')?.files?.[0];
      try{body.foodSafetyProof={declared:choice,data:choice==='yes'&&file?await foodSafetyRead(file):''};}
      catch{showFormError('無法讀取食品安全證明，請重新選檔');restoreBtn();return false;}
    }
"""
assert s.count(food)==2
s=s.replace(food+'    \n'+food,food);assert s.count(food)==1
assert blob(s.encode())=='4c9158cccb27b3118632dcb8b98b80199c9c3958'
(out/'index.candidate.html').write_text(s)
a=merge('liveA','baseA','oldA');assert a.returncode==0 and blob(a.stdout)==pins['oldA'];(out/'admin.candidate.html').write_bytes(a.stdout)
o=(source/'onsite').read_text()
anchor='  installCoserOnsiteOps();\n';assert o.count(anchor)==1;o=o.replace(anchor,anchor+'  window.rbInstallOnsiteDate?.();\n')
end='</script>\n</body>\n</html>';assert o.count(end)==1
o=o.replace(end,'</script>\n<script>\n'+Path(__file__).with_name('onsite-date-ui.js').read_text()+'\nif(me&&token)window.rbInstallOnsiteDate?.();\n</script>\n</body>\n</html>')
assert blob(o.encode())=='792615376059338ab3d429747fef449cad2c1102';(out/'onsite.candidate.html').write_text(o)
print('PASS all three pins')
