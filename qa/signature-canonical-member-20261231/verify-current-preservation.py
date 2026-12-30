import hashlib,sys
from pathlib import Path
base,final=map(Path,sys.argv[1:3]);a,b=base.read_text(),final.read_text()
def sha(s):return hashlib.sha1(b'blob '+str(len(s.encode())).encode()+b'\0'+s.encode()).hexdigest()
assert sha(a)=='cb361bb6e5f748b2311294c0f29bf9fbc4e31313';assert sha(b)=='9929b2789761b29016586d2f076e45d8d1f76252'
def region(s,left,right):
 i=s.index(left);return s[i:s.index(right,i+len(left))]
checks=[
 ('food/category/truck/form helpers','function stallCategorySelections(session) {','let stallPhotoDraft = {};'),
 ('truck photo policy','function stallPhotoDisplayMode(session) {','function stallPhotoEncode('),
 ('gallery markup and hero','function frontGalleryMarkup(images, title){','function resetRegFormState(options={}){'),
 ('Coser shared contract presentation','function coserAgreementPresentation(config){','async function mountPublic(root,api){'),
 ('native Coser register request and readiness','const ready=latest?.readiness;','// Scope: public performance details only.'),
 ('Coser independent group/date/photo form','// Scope: public performance details only.','async function mountPublic(root,api){'),
 ('normal payment flow','// ── 繳費流程 ──','function showPayPage(regId, sesName, amount, opts){')]
for title,left,right in checks:
 x,y=region(a,left,right),region(b,left,right);assert x==y,title;print('PASS',title,hashlib.sha256(x.encode()).hexdigest())
x,y=region(a,'    const M=ST.member||{};\n    const body={','    let res=await apiPost(body);'),region(b,'    const M=ST.member||{};\n    const body={','    let res=await apiPost(body);')
new=' if(bundleSigningVersions)body.agreementVersions=bundleSigningVersions;';token='      ...(nativeSigningToken?{memberToken:nativeSigningToken}:{}),\n';assert y.count(new)==1 and y.count(token)==1 and x==y.replace(new,'').replace(token,'').replace("nativeSigningScope&&ST._agreementRequired===false?'':ST._agreementData?.version","ST._agreementData?.version")
print('PASS ordinary payload only opt-in memberToken + agreementVersions map')
