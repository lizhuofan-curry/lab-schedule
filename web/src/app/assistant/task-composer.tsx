"use client";

import { useEffect, useRef, useState } from "react";
import { ClipboardList, X } from "lucide-react";
import type { TaskForm } from "@/lib/assistant-model";
import s from "./assistant.module.css";

type Option = { id: number; name: string; studentNoSuffix?: string | null };
type Roster = { members: Option[]; groups: Option[] };

export function TaskComposer({ close, prepare }: { close: () => void; prepare: (input: TaskForm) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [directory, setDirectory] = useState<Roster>();
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [targets, setTargets] = useState<string[]>([]);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    const controller = new AbortController();
    fetch("/api/task-options", {cache:"no-store", redirect:"error", signal: controller.signal})
      .then(async r => {
        if (!r.ok) throw new Error();
        const { data } = await r.json();
        if (!Array.isArray(data?.members) || !Array.isArray(data?.groups)) throw new Error();
        setDirectory(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("无法加载成员，请关闭窗口并重新登录后重试。");
      });
    return () => { controller.abort(); node.close(); };
  }, []);
  const choices = directory ? [
    ...directory.groups.map(g => ({key:"g"+g.id, name:g.name+" · 小组"})),
    ...directory.members.map(m => ({key:"m"+m.id, name:m.name+(m.studentNoSuffix ? " · 尾号 "+m.studentNoSuffix : "")+" #"+m.id})),
  ] : [];
  return (
    <dialog ref={dialog} className={s.taskDialog} aria-labelledby="task-create-title" onCancel={close} onKeyDown={e=>e.stopPropagation()}>
      <form onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const val = (name:string) => String(form.get(name) || "").trim();
        const ids = (prefix:string) => targets.filter(k=>k.startsWith(prefix)).map(k=>Number(k.slice(1)));
        const directIds = ids("m"), groupIds = ids("g");
        if (!val("title") || !targets.length) return setError("请填写任务名称并选择执行人或小组。");
        if (directIds.length>10 || groupIds.length>5) return setError("一次最多选择 10 人和 5 个小组。");
        if (val("time") && !val("date")) return setError("请先选择截止日期。");
        prepare({title:val("title"), description:val("description"), directIds, groupIds,
          delivery:val("delivery")==="shared"?"shared":"individual",
          deadlineDate:val("date") || null, deadlineTime:val("time") || null});
      }}>
        <div className={s.taskHeading}>
          <ClipboardList/><strong id="task-create-title">布置任务</strong>
          <button type="button" aria-label="关闭任务表单" onClick={close}><X/></button>
        </div>
        <label className={s.draftField}>任务名称
          <input name="title" required maxLength={120} placeholder="例如，整理本周组会材料" />
        </label>
        <label className={s.draftField}>执行成员或小组 · 已选 {targets.length} 项
          <input type="search" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="搜索姓名或小组" />
        </label>
        <div className={s.roster}>
          {choices.filter(x=>targets.includes(x.key) || x.name.includes(filter.trim())).map(x=>
            <label key={x.key}><input type="checkbox" checked={targets.includes(x.key)} onChange={e=>
              setTargets(e.target.checked ? [...targets,x.key] : targets.filter(t=>t!==x.key))}/>{x.name}</label>
          )}
          {!directory && !error && "正在加载名单…"}
          {directory && !choices.some(x=>x.name.includes(filter.trim())) && "没有找到匹配项"}
        </div>
        <label className={s.draftField}>任务要求
          <textarea name="description" rows={2} maxLength={2000} placeholder="说明交付内容与验收要求（可选）" />
        </label>
        <div className={s.timePair}>
          <label className={s.draftField}>截止日期（可选）<input name="date" type="date" /></label>
          <label className={s.draftField}>北京时间（默认 23:59）<input name="time" type="time" /></label>
        </div>
        <label className={s.draftField}>交付方式
          <select name="delivery"><option value="individual">逐人提交</option><option value="shared">共同交付</option></select>
        </label>
        {error && <span className={s.draftError} role="alert">{error}</span>}
        <div className={s.taskFooter}>
          <span>核对后由你确认发布</span>
          <button className={s.draftConfirmBtn} disabled={!directory || !targets.length}>生成草稿</button>
        </div>
      </form>
    </dialog>
  );
}
