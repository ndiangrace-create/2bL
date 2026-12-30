import hashlib,subprocess,sys
from pathlib import Path
base,live,old,out=map(Path,sys.argv[1:5])
def blob(x):return hashlib.sha1(b'blob '+str(len(x)).encode()+b'\0'+x).hexdigest()
for p,sha in [(base,'f717737cc9614ca237a6464a76face419897260a'),(live,'15d665198b91b285efcd578c6f668cf1936f0a83'),(old,'be5cf1b096ed5fd7c46d92cf4ddc3ab874c87e95')]:assert blob(p.read_bytes())==sha
assert out.resolve() not in [base.resolve(),live.resolve(),old.resolve()]
r=subprocess.run(['git','merge-file','-p',str(live),str(base),str(old)],capture_output=True)
assert r.returncode==0
assert blob(r.stdout)=='890930c1b9b509e95f7eadd6486276eb729447d5'
out.write_bytes(r.stdout)
print('PASS no conflicts, exact candidate hash')
