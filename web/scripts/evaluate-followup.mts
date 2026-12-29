import {followup,type Topic} from '../src/lib/knowledge-followup.ts'
import {compareDocuments,comparisonPlan} from '../src/lib/knowledge-compare.ts'
import {rankSources,searchTerms} from '../src/lib/knowledge.ts'
import {localSearch} from '../src/lib/knowledge-local.ts'
import {knowledgePassages} from '../src/lib/assistant-excerpts.ts'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const dir=process.argv[2]
assert(dir,"请提供生成的评测材料目录")
const files=['风筝.docx','竹艺.txt']
const docs=files.map(id=>({id,title:id}))
let prior:Topic|undefined
for (const [input,expected] of [
  ['比较这两份项目方案的预算','相差 1140元'],['为什么第一份更贵？','少485元'],
  ['扣除设备费后再算','相差 655元'],['那总共多少？','合计 12115元'],
  ['对比交通费','相差 20元'],['两份合计多少','合计 150元'],['前者呢','85元'],
  ['后者的集合地点在哪里？','松石馆'],['第一份的集合地点在哪里？','望江亭'],
  ['比较负责人','齐南'],['比较报名截止时间','缺少可核对']
]){
 const next=followup(input,files,prior),q=next.query
 assert(!next.error,next.error)
 const fields=comparisonPlan(q).fields
 const terms=next.focus===undefined?fields.map(f=>f.label):searchTerms(q)
 const rows=[]
 for(const file of files){
   const buf=await readFile(join(dir,file))
   for(const r of await knowledgePassages(file,buf,async()=>{throw Error()},terms))rows.push({...r,file,title:file,source:file,task:null,round:null})
 }
 const signal=AbortSignal.timeout(60000)
 if(next.focus===undefined){
  const {hits,comparison:c,semantic}=await compareDocuments(q,docs,rows,signal,'synthetic')
  const verified=c.documents.every(d=>d.cells.every(cell=>cell.values.every(v=>hits[v.source-1].file===d.id && hits[v.source-1].text.includes(v.quote))))
  assert(verified && semantic && JSON.stringify(c).includes(expected),input)
  console.log(input,"对照通过",c.notes.join(" "))
  prior={...next,subject:c.subject,fields:c.fields}
 }else{
  const pool=rows.filter(r=>r.file===files[next.focus!])
  const {hits,answer,semantic}=await localSearch(q,pool,rankSources(pool,terms),signal,'synthetic')
  assert(semantic && answer?.text.includes(expected) && answer.quote.includes(expected),input)
  const cited=hits[answer.source-1]
  assert(cited.file===files[next.focus] && cited.text.includes(answer.quote),input)
  console.log(input,"回答与引用通过",answer.text)
  prior=next
 }
}
