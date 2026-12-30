import hashlib,difflib,sys
from pathlib import Path
base,live,candidate=(Path(x).read_text() for x in sys.argv[1:4])
def region(s,st,en):
 i=s.index(st);return s[i:s.index(en,i+len(st))]
for title,st,en in [
 ('generic mail authorization, preview, confirmed send','function vendorMailDirectAllowed(sid){','function actionButton(id,a,sid='),
 ('payment reminder original','async function sendPaymentReminder(regId,btn,sid){','function openRegDetail('),
 ('food settings and protected proof','function foodSafetySettingsRow(s){','function registrationAnswersHtml(reg) {'),
 ('cleanup and member list','function safeDuplicatePhone(value){','function adminManualSessionOptions(){')]:
 x=region(live,st,en);y=region(candidate,st,en);assert x==y,title;print('PASS',title,hashlib.sha256(x.encode()).hexdigest())
# Every live generic mail addition is preserved verbatim (including both coordinator entry points).
a,b=base.splitlines(keepends=True),live.splitlines(keepends=True)
for tag,i,j,k,l in difflib.SequenceMatcher(None,a,b,autojunk=False).get_opcodes():
 if tag in ('replace','insert'):
  block=''.join(b[k:l]);assert block in candidate, (tag,k,l)
print('PASS every exact live mail addition preserved')
