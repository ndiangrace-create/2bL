import {strict as a} from 'node:assert';
import {test} from 'node:test';
import {previewStoreRows,parseStoreCsv} from './store-import-preview.mjs';
const preview=text=>previewStoreRows(parseStoreCsv(text),()=>'fake-id');
test('Excel UTF-8 CSV retains leading phone zero and multiline quoted values',()=>{
  const [x,y]=preview('\uFEFF店名,縣市,地址,電話,介紹,合作方式,寄賣報名連結\r\n"甲,店",台中市,測試路,0912345678,"第一段\r\n含""引號""",寄賣,https://example.invalid/apply\r\n乙,澎湖縣,測試路,,,,\r\n');
  a.equal(x.name,'甲,店');a.equal(x.city,'臺中市');a.equal(x.request.shop.phone,'0912345678');
  a.equal(x.request.shop.description,'第一段\r\n含"引號"');a.deepEqual(x.request.shop.kinds,['consignment']);
  a.equal(y.line,4);a.ok(y.request);a.ok(!Object.hasOwn(y.request.shop,'consignment_url'));
});
test('invalid first row does not hide later corrected row; duplicates stay local',()=>{
  const result=preview('店名,縣市,地址,合作方式\nＡ店,台中市,測試8號,未知\na店,臺中市,測試８號,快閃\nA店,台中市,測試 8 號,快閃\n');
  a.deepEqual(result.map(x=>x.issues),[['合作方式不在分類內'],[],['同份名單內重複']]);
  a.equal(result.filter(x=>x.request).length,1);
});
test('reject malformed files and never copy consent or status from source',()=>{
  a.throws(()=>preview('店名,店名,縣市,地址\n甲,乙,臺中市,測試'),/重複/);
  a.throws(()=>preview('名稱,地址\n甲,乙'),/標題/);
  a.throws(()=>preview('店名,縣市,地址\n"甲,台中市,測試'),/引號/);
  a.throws(()=>preview('店名,縣市,地址\n'+Array(101).fill('甲,臺中市,測試').join('\n')),/100/);
  const [x]=preview('店名,縣市,地址,public_consent,status,網站\n甲,臺中市,測試,true,active,https://example.invalid');
  a.ok(!Object.hasOwn(x.request.shop,'status'));a.ok(!Object.hasOwn(x.request.shop,'public_consent'));
});
test('XLSX parser adapter contract flags numeric phone rather than losing zero silently',()=>{
  const result=previewStoreRows([{line:1,cells:['店名','縣市','地址','電話']},
    {line:2,cells:['甲','臺中市','測試',912345678]}]);
  a.deepEqual(result[0].issues,['電話請設為文字，保留開頭的 0']);a.equal(result[0].request,null);
});

test('private venue photo link is optional, validated and never imports consent',()=>{
  const [ok,bad,empty,credential,long]=preview('店名,縣市,地址,場地照片連結,public_consent\n甲,臺中市,測試甲,https://example.invalid/photo,true\n乙,臺中市,測試乙,http://example.invalid/photo,true\n丙,臺中市,測試丙,,true\n丁,臺中市,測試丁,https://user:pass@example.invalid/photo,true\n戊,臺中市,測試戊,https://example.invalid/'+ 'a'.repeat(1501)+',true');
  a.equal(ok.request.shop.venue_photo_url,'https://example.invalid/photo');
  a.ok(!Object.hasOwn(ok.request.shop,'public_consent'));
  a.equal(bad.request,null);a.equal(credential.request,null);a.equal(long.request,null);
  a.ok(empty.request);a.ok(!Object.hasOwn(empty.request.shop,'venue_photo_url'));
});

test('real roster labels map without silently dropping populated unsupported columns',()=>{
  const [ok,bad,empty]=preview('店家名稱,所在縣市,店面地址,合作方式,費用與抽成,團友優惠,公開同意\n甲,臺中市,測試甲,商品寄賣、快閃活動,抽成10%,,是\n乙,臺中市,測試乙,格位出租,,首月優惠,是\n丙,臺中市,測試丙,課程或體驗,,,是');
  a.deepEqual(ok.request.shop.kinds,['consignment','popup']);
  a.equal(ok.request.shop.private_terms,'抽成10%');
  a.ok(!Object.hasOwn(ok.request.shop,'public_consent'));
  a.equal(bad.request,null);a.match(bad.issues.join('、'),/不支援的欄位：團友優惠/);
  a.deepEqual(empty.request.shop.kinds,['workshop']);
  a.equal(preview('店名,縣市,地址,\n甲,臺中市,測試,漏掉標題')[0].request,null);
  a.throws(()=>preview('店名,店家名稱,縣市,地址\n甲,乙,臺中市,測試'),/重複/);
});

test('explicit per-kind offers preserve distinct private and public terms and reject ambiguous data',()=>{
 const header='店名,縣市,地址,合作方式,寄賣團友優惠,寄賣優惠開始日,寄賣優惠結束日,寄賣每品牌限一次,格位出租私人條件,格位出租公開說明';
 const [ok,wrongKind,badDate,reverse,noBenefit,badBool]=preview(header+'\n甲,臺中市,甲址,寄賣、格位出租,折100,2027-01-01,2027-02-28,是,PRIVATE,公開租格\n乙,臺中市,乙址,寄賣,折100,,,,PRIVATE,\n丙,臺中市,丙址,寄賣,折100,2027-02-29,,, ,\n丁,臺中市,丁址,寄賣,折100,2027-02-28,2027-01-01,,,\n戊,臺中市,戊址,寄賣,,2027-01-01,,,,\n己,臺中市,己址,寄賣,折100,,,不知道,,');
 a.deepEqual(ok.request.shop.offer_details,{consignment:{benefit:'折100',benefit_start:'2027-01-01',benefit_end:'2027-02-28',once_per_brand:true},rental:{private_terms:'PRIVATE',public_terms:'公開租格'}});
 for(const bad of [wrongKind,badDate,reverse,noBenefit,badBool])a.equal(bad.request,null);
 const [plain]=preview('店名,縣市,地址,合作方式,寄賣團友優惠\n甲,臺中市,甲址,寄賣,');
 a.ok(!Object.hasOwn(plain.request.shop,'offer_details'));
});
