"""Synthetic QA only. Verify the actual Chromium A4 PDF produced by QA_PDF_DIR."""
import subprocess, sys
from pathlib import Path
p = Path(sys.argv[1])
info = subprocess.check_output(["pdfinfo", str(p)], text=True)
assert "Pages:           9" in info, info
assert "(A4)" in info, info
text = subprocess.check_output(["pdftotext", "-layout", str(p), "-"], text=True)
pages = [x for x in text.split("\f") if x.strip()]
assert len(pages) == 9
for num,first,second in [("D-001","選手一","選手二"),("D-002","舊選手一","舊選手二")]:
    hits=[x for x in pages if num in x]
    assert len(hits)==1
    assert first in hits[0] and second in hits[0]
assert "D-001" not in pages[0] and "D-002" not in pages[0]
assert all("報到日期：2027-03-13" in x for x in pages)
assert "紙本待核" in text
assert "DO-NOT-EXPORT" not in text and "example.invalid" not in text
print("PASS actual Chromium PDF: 9 A4 pages, both duo groups on one physical page each, first page not split, date/paper status preserved, no private data")
