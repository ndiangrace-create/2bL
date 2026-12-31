from openpyxl import load_workbook
import sys
book=load_workbook(sys.argv[1],read_only=True,data_only=True)
assert len(book.sheetnames)==7,book.sheetnames
assert book.sheetnames[:2]==['總覽','完整總表']
duo_sheet=next(x for x in book.sheetnames if '雙人組' in x)
for ws in [book['完整總表'],book[duo_sheet]]:
    vals=list(ws.values); head=vals[0]; entries={dict(zip(head,row))['報名編號']:dict(zip(head,row)) for row in vals[1:] if row and row[0] is not None}
    rep=entries['00000000-0000-4000-8000-000000000017']; hist=entries['00000000-0000-4000-8000-000000000001']; expired=entries['00000000-0000-4000-8000-000000000006']
    assert rep['選手1姓名']=='QA選手9'
    assert rep['選手2姓名']=='QA隊友'
    assert rep['選手2角色名稱']=='QA隊友角色'
    assert rep['選手2年齡（代表人代填）']==17
    assert rep['選手2手機']=='0912345678' and rep['選手2Email']=='partner@example.invalid'
    assert all(rep[k] in (None,'') for k in ('選手2暱稱','選手2出生日期','選手2作品名稱','選手2公開稱呼'))
    assert rep['代表人同意版本']=='duo-representative-v3-20261231' and rep['收件報名費（非實收）']==400
    assert hist['選手2姓名']=='QA選手2' and hist['選手2Email']=='qa2@example.invalid'
    assert expired['選手2姓名'] in (None,'')
    assert all('MUST-NOT-EXPORT' not in str(value) for row in vals for value in row)
rows=list(book['完整總表'].values)
head=rows[0]
entries={dict(zip(head,row))['報名編號']:dict(zip(head,row)) for row in rows[1:] if row and row[0] is not None}
assert entries['00000000-0000-4000-8000-000000000005']['審核狀態']=='待簽署／未正式送出'
assert len(entries)==7
overview=list(book['總覽'].values)
assert overview[0][1]=='正式報名項數' and overview[0][4]=='待簽署／未正式送出'
assert sum(r[1] for r in overview[1:6])==6
assert sum(r[2] for r in overview[1:6])==6
assert sum(r[4] for r in overview[1:6])==1
print('PASS native protected-source fixture XLSX readback, 7 sheets, five exact fields and historical/expired rows preserved')
