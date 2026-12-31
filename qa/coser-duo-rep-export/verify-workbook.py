from openpyxl import load_workbook
import sys
def rows(ws):
    values=list(ws.values)
    header=values[0]
    return {dict(zip(header,r)).get('報名編號'):dict(zip(header,r)) for r in values[1:] if r and r[0] is not None},header
book=load_workbook(sys.argv[1],read_only=True,data_only=True)
assert len(book.sheetnames)==7,book.sheetnames
assert book.sheetnames[:2]==['總覽','完整總表']
duo_sheet=[x for x in book.sheetnames if '雙人組' in x][0]
for name in ['完整總表',duo_sheet]:
    ws=book[name];r,h=rows(ws)
    rep=r['REP_FIXTURE'];historic=r['HISTORY_FIXTURE'];legacy=r['LEGACY_PARTIAL_FIXTURE']
    assert rep['選手1姓名']=='合成選手1'
    assert rep['選手1Email']=='synthetic1@example.invalid'
    assert rep['選手2姓名']=='合成隊友'
    assert rep['選手2角色名稱']=='合成隊友角色'
    assert rep['選手2年齡（代表人代填）']==16
    assert rep['選手2手機']=='0912345678'
    assert rep['選手2Email']=='teammate@example.invalid'
    assert all(rep[k] in (None,'') for k in ['選手2暱稱','選手2出生日期','選手2作品名稱','選手2公開稱呼'])
    assert '姓名、角色、年齡、手機、Email由代表人代填' in rep['隊友資料狀態'] and '第二人電子簽名' in rep['隊友資料狀態']
    assert rep['代表人同意']=='已勾選同意（伺服器紀錄）'
    assert rep['代表人同意版本']=='duo-representative-v3-20261231'
    assert rep['代表人同意時間（台灣）']=='2026-12-31 11:00:00'
    assert rep['法定代理人紙本需求']=='需現場補交'
    assert rep['收件報名費（非實收）']==400
    assert rep['資料來源狀態']=='完整（代表人先報名，隊友基本資料已提供）'
    assert historic['選手1姓名']=='合成選手3' and historic['選手2姓名']=='合成選手4'
    assert historic['選手2Email']=='synthetic4@example.invalid'
    assert historic['隊友資料狀態']=='兩位選手資料已提供'
    assert historic['代表人同意'] in (None,'')
    assert legacy['資料來源狀態']=='舊件部分資料未提供'
    assert legacy['缺項原因']=='舊件未提供選手資料'
    assert legacy['隊友資料狀態']=='舊件部分資料未提供'
    assert len([x for x in h if isinstance(x,str) and x.startswith('選手2')])==9
    assert ws.auto_filter.ref if hasattr(ws,'auto_filter') else True
single=load_workbook(sys.argv[2],read_only=True,data_only=True)
assert len(single.sheetnames)==1 and single.sheetnames[0]==duo_sheet
rep2=rows(single[duo_sheet])[0]['REP_FIXTURE']
assert '姓名、角色、年齡、手機、Email由代表人代填' in rep2['隊友資料狀態']
assert rep2['選手2姓名']=='合成隊友'
assert rep2['選手2出生日期'] in (None,'')
book.close();single.close()
print('PASS 7-sheet XLSX: representative plus five actual teammate fields, no fabricated DOB/signature, consent proof, historical two-person row intact')
