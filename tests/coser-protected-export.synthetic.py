import zipfile,xml.etree.ElementTree as ET
for width in [390,1280]:
 with zipfile.ZipFile(f'/tmp/protected-{width}.xlsx') as z:
  ns={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
  wb=ET.fromstring(z.read('xl/workbook.xml'))
  assert len(wb.findall('.//s:sheet',ns))==7
  sheet=ET.fromstring(z.read('xl/worksheets/sheet2.xml'))
  rows=sheet.findall('.//s:row',ns)
  assert len(rows[0].findall('s:c',ns))>=56
  assert sum('合成選手一' in ''.join(r.itertext()) and '合成選手二' in ''.join(r.itertext()) for r in rows)==1
  assert any('舊件部分資料未提供' in ''.join(r.itertext()) for r in rows)
  print(f'{width}px actual downloaded XLSX: 7 sheets >=56 cols same-row duo and labeled legacy partial PASS')
