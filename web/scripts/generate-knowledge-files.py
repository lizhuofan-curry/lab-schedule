"""Run with python3 from an empty fixture directory. Requires reportlab, python-docx and openpyxl."""
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from docx import Document
from docx.shared import Pt
from openpyxl import Workbook
from openpyxl.styles import Font,PatternFill
from pathlib import Path

for folder in ("docs", "independent", "batch"):
    Path(folder).mkdir()


pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
topics=['场地登记','值班交接','资料校对','物资核验','会议记录','人员联络','仪器管理','场地复核','进度检查','成果存档','应急联络','结项复盘']
def note(n):
 return topics[n%12]+'工作按第'+str(n+1)+'项流程执行。'+['值班人员核对记录后将变更说明交给协调员，遇到缺项应标注原因。','如有临时调整，请先查阅当日通知，并在交接记录中注明修改时间。','所有清单按区域分开保管，验收时由两名成员共同完成逐项复核。'][n%3]
pdf=canvas.Canvas('docs/河口巡查指南.pdf',pagesize=(595,842))
for page in range(1,13):
 pdf.setFont('STSong-Light',18)
 pdf.drawString(46,788,'河口巡查指南   /   '+topics[page-1])
 pdf.setFont('STSong-Light',11)
 for i in range(12):
  t=note((page-1)*12+i)
  pdf.drawString(46,740-i*53,t[:33])
  pdf.drawString(46,722-i*53,t[33:])
 pdf.drawString(46,90,{1:'巡查船的出发地点为白鹭码头。',6:'岸线巡查需要携带雨靴、手电筒和记录本。',9:'样品交接由唐宁负责。',12:'巡查照片须在周日晚上八点前归档。'}.get(page,'本节记录须在下次交接时复核。'))
 pdf.drawString(46,44,'模拟资料    /    第 '+str(page)+' 页')
 pdf.showPage()
pdf.save()
for name,start,person,items,budget in [('星湖','周三上午九点','胡悦','三脚架、标尺和手套',65),('云湖','周五下午两点','方舟','防水袋、罗盘和反光背心',95)]:
 doc=Document()
 doc.styles['Normal'].font.size=Pt(11)
 for i in range(1,181):
  t={1:name+'观测手册',5:name+'观测队在'+start+'集合。',87:name+'观测需要携带'+items+'。',153:name+'的设备验收由'+person+'负责。',179:name+'每人的交通补贴为 '+str(budget)+' 元。'}.get(i,note(i))
  p=doc.add_paragraph(t)
  if i%15==1:
   p.paragraph_format.page_break_before=i>1
   p.runs[0].bold=True
 doc.save('docs/'+name+'观测手册.docx')
wb=Workbook()
for i,s in enumerate(['春季','夏季','秋季']):
 ws=wb.active if i==0 else wb.create_sheet()
 ws.title=s
 ws.append(['项目','负责人','人数（人）','材料费（元）','地点'])
 for j in range(1,61):
  ws.append([s+['木工','陶艺','摄影'][j%3]+str(j)+'班',['李文','张敏','吴阳','韩月'][(i+j)%4],12+(i+j)%13,40+10*i+j,'实训楼'+str(200+j)+'室'])
 for c in ws[1]:
  c.fill=PatternFill('solid',fgColor='234863');c.font=Font(color='FFFFFF',bold=True)
 for k in 'ABCDE':ws.column_dimensions[k].width=22
 ws.freeze_panes='B2'
wb.save('docs/课程台账.xlsx')

def filler(i):
 return '执行记录第 '+str(i)+' 项。'+['按批次核实编码和装箱顺序，如需调整，请写明理由并留存交接记录。','场馆开放前需核对现场通道与导览图，闭馆后将钥匙放回指定位置。','工作日志由当班人员填写，复核人员确认完整后移交下一班。','项目组定期检查清单，物品如有丢失，应及时联系值班人员。'][i%4]
pdf=canvas.Canvas('independent/巡展布置规范.pdf',pagesize=(595,842))
for i in range(1,17):
 pdf.setFont('STSong-Light',17);pdf.drawString(45,780,'巡展布置规范   /   模拟材料   /   '+str(i))
 pdf.setFont('STSong-Light',10)
 for j in range(14):
  pdf.drawString(45,740-45*j,filler(14*(i-1)+j))
 pdf.drawString(45,75,{3:'临时展柜的钥匙由杜安保管。',11:'玻璃展品必须使用泡沫板和防震膜包装。',16:'撤展车辆从博物馆南门驶入。'}.get(i,'本页内容由场馆管理处复核。'))
 pdf.showPage()
pdf.save()
for label,cost,place,who in [('青松',125,'文渊厅','王珂'),('翠竹',178,'映月厅','叶青')]:
 d=Document()
 for i in range(1,241):
  s={1:label+'论坛指南',32:label+'论坛的分会场设在'+place+'。',134:label+'论坛的注册费为 '+str(cost)+' 元。',234:label+'论坛的发票由'+who+'负责开具。'}.get(i,filler(i))
  p=d.add_paragraph(s)
  if i%16==1:p.paragraph_format.page_break_before=i>1
 d.save('independent/'+label+'论坛指南.docx')
wb=Workbook()
for i,label in enumerate(['一月','二月','三月','四月']):
 w=wb.active if i==0 else wb.create_sheet()
 w.title=label
 w.append(['批次','接收人','存放地点','箱数（箱）'])
 for j in range(1,81):
  w.append([label+'第'+str(j)+'批',['李茗','马明','张航'][(i+j)%3],'库房'+str(100*i+j)+'室',j+i+6])
 for k in 'ABCD':w.column_dimensions[k].width=23
wb.save('independent/入库登记表.xlsx')

w=Workbook()
for i,month in enumerate(['八月','九月','十月','十一月']):
 s=w.active if not i else w.create_sheet()
 s.title=month
 s.append(['批次','质检员','件数（件）','库区'])
 for j in range(1,101):
  s.append([month+'第'+str(j)+'批',['刘非','何山','吴雨','冉宁'][(j+i)%4],3*j+8*i,'东区'+str(i*100+j)+'号库'])
w.save('batch/出货复检.xlsx')
