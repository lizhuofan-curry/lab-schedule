from docx import Document
from pathlib import Path
import sys
directory = Path(sys.argv[1])
directory.mkdir(mode=0o700)
d=Document()
for line in ['风筝节','负责人为吴澄。','集合地点为望江亭。','预算为7320元。','设备费为935元。','交通费为85元。','报名截止时间为五月六日。']:d.add_paragraph(line)
d.save(directory / '风筝.docx')
(directory / '竹艺.txt').write_text('竹艺体验日\n负责人为齐南。\n集合地点为松石馆。\n预算为6180元。\n设备费为450元。\n交通费为65元。')
