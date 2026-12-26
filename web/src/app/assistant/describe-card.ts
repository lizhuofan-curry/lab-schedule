import type { AssistantCard } from "../../lib/assistant-card-types";

// Derive the explanation from the displayed snapshot, including restored chats.
// Keep member data out of external model calls and render names as plain text.
export function describeCard(card: AssistantCard): string[] | null {
  switch (card.kind) {
    case "schedule": {
      const teaching = card.days.filter(day => day.inSemester);
      const days = teaching.filter(day => day.courses.length);
      if (!teaching.length) return ["这些日期不在当前学期内。换个教学周再查，避免把未排课当成空闲。"];
      if (!days.length) return ["这段时间课表里没有课。安排组会前，还可以查一下小组的共同空闲。"];
      const firstDay = days[0];
      const first = firstDay.courses[0];
      const place = first.location ? "，地点在" + first.location : "，课表暂未注明教室";
      const start = first.timeRange?.split("–")[0] || first.periodLabel;
      const overview = card.days.length > 1
        ? "这段时间有 " + days.length + " 天排了课。最早一节在 " + firstDay.date + " "
        : "第一节安排在 ";
      return [
        overview + start + "，上《" + first.name + "》" + place + "。",
        days.length > 1 ? "想看某一天的上课时间和老师，可以直接问我具体日期。" : "还想安排自习或组会？可以接着查本周课表或小组空闲。",
      ];
    }
    case "availability": {
      const best = card.days.flatMap(d => d.slots.map(slot => ({ ...slot, date: d.date })))
        .sort((a, b) => b.netMinutes - a.netMinutes)[0];
      return best ? [
        "可用时间最长的一段是 " + best.date + " " + best.startTime + "–" + best.endTime + "，净空闲 " + best.netMinutes + " 分钟。",
        "这里只核对了已录入的课表。确定组会时间前，记得和成员确认其他安排。",
      ] : ["可以试试换一天，或缩短需要的连续空闲时间。"];
    }
    case "tasks": {
      const overdue = card.items.filter(t => t.status === "已逾期").length;
      const first = card.items.find(t => t.urgent) ?? card.items.find(t => t.deadline);
      if (card.mode === "completed") return ["想整理进展，可以接着查本周工作周报，核对已经完成和尚在推进的事项。"];
      if (!card.items.length) return [card.mode === "soon" ? "近期没有临期任务。你还可以查看全部进行中任务，核对没有截止日期的事项。" : "还可以查看未读通知，确认有没有新的协作邀请。"];
      return [overdue ? "上面有 " + overdue + " 项已逾期，建议先确认处理进度。" : first
        ? "可以先看「" + first.title + "」" + (first.deadline ? "，截止时间是 " + first.deadline : "") + "。"
        : "上面的任务都没有标明截止时间，建议先和负责人确认优先级。"];
    }
    case "groups": {
      if (card.title === "实验室成员") return ["这里按姓名展示成员。想约组会，可以先选「我的小组」，再查组内共同空闲。"];
      if (!card.groups.length) return ["加入项目小组后，就可以在这里对比成员课表，找出适合开会的时间。"];
      const g = card.groups[0];
      const leader = g.members.find(m => m.isLeader);
      return [(leader ? "「" + g.name + "」的组长是" + leader.name + "。" : "") + "想约组会，可以直接问「" + g.name + "明天下午什么时候有空？」"];
    }
    case "notifications":
      return [card.items.length ? "最新一条是「" + card.items[0].title + "」。在这里查看会保留未读状态。" : "没有待查看的消息。想核对手头的安排，可以继续查看进行中的任务。"];
    case "report": {
      const count = (status: string) => card.items.filter(item => item.status === status).length;
      return card.items.length ? [
        "上面的记录中，已完成 " + count("completed") + " 项，进行中 " + count("active") + " 项，暂停 " + count("paused") + " 项。",
        "周报按更新时间汇总。分享前可以补上完成成果，以及下一步需要谁协助。",
      ] : ["这里按工作记录的更新时间汇总，已完成的任务可以在任务协作中单独核对。"];
    }
    default: return null;
  }
}
