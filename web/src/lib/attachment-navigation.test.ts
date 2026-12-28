import test from "node:test";
import assert from "node:assert/strict";
import { attachmentLogin, isAttachmentReturn } from "./attachment-navigation.ts";

const id = "aeec6697-51cb-421d-98ce-44b9921811c4";
const file = "/api/task-files/" + id;
test("附件回跳只保留站内文件、预览和页码", () => {
  for (const suffix of ["", "?preview=1", "?preview=1&page=3"]) {
    const r = new Request("https://example.invalid" + file + suffix, { headers: { "sec-fetch-mode":"navigate" } });
    assert.equal(attachmentLogin(r, id), "/login?next=" + encodeURIComponent(file + suffix));
    assert.ok(isAttachmentReturn(file + suffix));
  }
  const r = new Request("https://example.invalid" + file + "?preview=1&extra=discard", { headers: {accept:"text/html"} });
  assert.equal(attachmentLogin(r,id),"/login?next="+encodeURIComponent(file+"?preview=1"));
  for (const path of [null, "//example.invalid", "/api/task-files/other", file+"?preview=1&page=0",file+"#bad"])
    assert.equal(isAttachmentReturn(path),false);
});
test("程序读取附件仍返回原鉴权响应", () => {
  for (const mode of ["cors", "same-origin", "no-cors"])
    assert.equal(attachmentLogin(new Request("https://example.invalid"+file,{headers:{"sec-fetch-mode":mode,accept:"text/html"}}),id),null);
  assert.equal(attachmentLogin(new Request("https://example.invalid"+file),id),null);
});
test("引用回跳只允许受控的段落和单元格", () => {
  assert.ok(isAttachmentReturn(file+"?preview=1&kind=docx-paragraph&value=12"));
  assert.ok(isAttachmentReturn(file+"?preview=1&kind=xlsx-cell&value=sheet1.xml%3AB2"));
  assert.equal(isAttachmentReturn(file+"?preview=1&kind=script&value=1"),false);
});
