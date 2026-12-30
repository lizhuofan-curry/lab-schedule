import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { documentQuery, organizationInput } from "./knowledge-organization.ts";

test("分类名称规范化、作用域和组合筛选", () => {
  const create = {action:"create",kind:"tag",name:"  Ａ组  "};
  assert.equal(organizationInput.parse(create).action, "create");
  assert.deepEqual(organizationInput.parse(create), {...create,name:"A组"});
  for (const name of [" ", "超".repeat(33), "abc\n123", "标签\u200b二"])
    assert.equal(organizationInput.safeParse({...create,name}).success,false);
  assert.deepEqual(documentQuery.parse({tag:"2",folder:"none",offset:"50",type:"MD",favorite:"1"}),
    {scope:"mine",tag:2,folder:"none",offset:50,type:"MD",favorite:"1"});
  for (const args of [{tag:"-1"},{type:"*"}, {studentId:1},{folder:"0"},{offset:"Infinity"},{pin:"nope"},{pin:Array.from({length:5},()=>randomUUID()).join(",")}])
    assert.equal(documentQuery.safeParse(args).success,false);
});

test("只允许明确的批量范围，删除必须确认", () => {
  const files = Array.from({length:50},()=>randomUUID());
  const f = {action:"favorite",files,value:true};
  assert.equal(organizationInput.safeParse(f).success,true);
  for (const bad of [{...f,files:[]},{...f,files:[...files,randomUUID()]},
    {...f,files:[files[0],files[0].toUpperCase()]},{...f,studentId:2},
    {action:"delete",files},{action:"delete",files,confirm:false},{action:"move",files}])
    assert.equal(organizationInput.safeParse(bad).success,false);
  assert.equal(organizationInput.safeParse({action:"move",files,folder:null}).success,true);
});
