import zipfile,xml.etree.ElementTree as ET
for width in [390,1280]:
 with zipfile.ZipFile(f'/tmp/protected-{width}.xlsx') as z:
  ns={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
  wb=ET.fromstring(z.read('xl/workbook.xml'))
  assert len(wb.findall('.//s:sheet',ns))==7
  sheet=ET.fromstring(z.read('xl/worksheets/sheet2.xml'))
  rows=sheet.findall('.//s:row',ns)
  assert len(rows[0].findall('s:c',ns))>=56
  assert '可配合日期（報名意願）' in ''.join(rows[0].itertext()) and '主辦安排日期' in ''.join(rows[0].itertext())
  assert any('2027-03-13、2027-03-14' in ''.join(r.itertext()) and '2027-03-14' in ''.join(r.itertext()) and '合成選手二' in ''.join(r.itertext()) for r in rows)
  assert any('不適用（攝影師）' in ''.join(r.itertext()) and '2027-03-13、2027-03-14' in ''.join(r.itertext()) for r in rows)
  assert sum('合成選手一' in ''.join(r.itertext()) and '合成選手二' in ''.join(r.itertext()) for r in rows)==1
  assert any('舊件部分資料未提供' in ''.join(r.itertext()) for r in rows)
  print(f'{width}px actual downloaded XLSX: 7 sheets >=56 cols same-row duo and labeled legacy partial PASS')
