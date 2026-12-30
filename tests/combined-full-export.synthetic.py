import zipfile,xml.etree.ElementTree as ET
with zipfile.ZipFile('/tmp/combined-fixture.xlsx') as z:
 ns={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
 wb=ET.fromstring(z.read('xl/workbook.xml'))
 assert len(wb.findall('.//s:sheet',ns))==7
 sheet=ET.fromstring(z.read('xl/worksheets/sheet2.xml'))
 rows=sheet.findall('.//s:row',ns)
 assert len(rows[0].findall('s:c',ns))>=56
 duo=[r for r in rows if '合成選手一' in ''.join(r.itertext()) and '合成選手二' in ''.join(r.itertext())]
 assert len(duo)==1
 assert any('舊件部分資料未提供' in ''.join(r.itertext()) for r in rows)
 print('7 tabs, >=56 columns, same-row duo, marked partial: PASS')
