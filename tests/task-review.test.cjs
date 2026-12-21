const test=require('node:test')
const assert=require('node:assert/strict')
const {detail}=require('../miniprogram/utils/tasks')
const {reviewableVersions,taskSubject}=require('../web/src/lib/task-rules.ts')
for (const item of require('../contracts/task-review-v1.json')) test(item.name,()=>{
  const delivery=item.shared?'shared':'individual'
  const t={id:1,currentRound:item.history?2:1,status:item.status||'active',publisherId:1,
    rounds:[{id:10,number:1,delivery}],targetExclusions:[],files:[],
    members:item.active.map(([studentId,generation])=>({roundId:10,active:true,studentId,generation})),
    submissions:item.rows.map(([id,subjectKey,version,status])=>({roundId:10,id,subjectKey,version,status}))}
  const subjects=item.active.map(a=>taskSubject(delivery,...a))
  const view=reviewableVersions(t.submissions,subjects,t.status==='active'&&!item.history)
  assert.deepEqual(view.pending.map(s=>s.id),item.pending)
  assert.deepEqual(detail(t,1,1).submissions.filter(s=>s.review).map(s=>s.id),item.pending)
  assert.equal(detail(t,1,2).submit,item.submit)
  assert.ok(!detail(t,1,2).submissions.some(s=>s.review))
  assert.ok(!detail(t,1,3).submissions.some(s=>s.review))
})
