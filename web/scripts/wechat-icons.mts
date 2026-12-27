// Build the mini program's static UI icons from the web components.
// Run from web/ with node --import tsx scripts/wechat-icons.mts.
import { mkdir, copyFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ArrowUp, ArrowUpRight, Bell, CalendarClock, CalendarDays, CalendarRange,
  ChevronDown, ClipboardList, Clock, Database, EyeOff, History, House, KeyRound,
  LayoutGrid, MessageSquarePlus, MessagesSquare, NotebookPen, PanelLeft, Plus,
  UserRound, UserRoundCheck, UsersRound, X, type LucideIcon,
} from "lucide-react";
import sharp from "sharp";
import { BciLogo } from "../src/components/bci-logo";

const root = dirname(fileURLToPath(import.meta.url));
const assets = join(root, "../../miniprogram/assets");
const gold = "#7a5200", ink = "#171710", soft = "#5f5b52", muted = "#89867d";
await mkdir(join(assets, "ui"), {recursive:true});
await copyFile(join(root,"../node_modules/lucide-react/LICENSE"), join(assets, "ui/LICENSE.txt"));

async function icon(path: string, glyph: LucideIcon, color: string) {
  const svg = renderToStaticMarkup(createElement(glyph, {size:96, color, strokeWidth:1.9}));
  await sharp(Buffer.from(svg)).png().toFile(join(assets, path + ".png"));
}
const tabs = {schedule:CalendarDays, free:Clock, tasks:ClipboardList, work:NotebookPen, me:UserRound};
for (const [key, glyph] of Object.entries(tabs)) {
  await icon("tab/" + key, glyph, soft);
  await icon("tab/" + key + "-on", glyph, gold);
}
const ui: Record<string,[LucideIcon,string]> = {
  menu:[PanelLeft,soft], plus:[Plus,ink], grid:[LayoutGrid,ink], temporary:[EyeOff,soft],
  private:[EyeOff,gold], close:[X,soft], history:[History,ink], ask:[MessageSquarePlus,muted],
  home:[House,soft], database:[Database,"#386744"], down:[ChevronDown,ink], send:[ArrowUp,ink],
  upRight:[ArrowUpRight,muted], today:[CalendarDays,gold], tomorrow:[CalendarClock,gold],
  task:[ClipboardList,gold], time:[Clock,gold], week:[CalendarRange,gold], message:[Bell,gold],
  group:[UsersRound,gold], report:[NotebookPen,gold], inbox:[MessagesSquare,gold], key:[KeyRound,gold],
  due:[Clock,"#974b30"], review:[UserRoundCheck,"#386744"], course:[CalendarDays,"#516585"],
};
for (const [key, [glyph, color]] of Object.entries(ui)) await icon("ui/" + key, glyph, color);

// Inline the .bci-logo rules from forms.css before rasterising for native <image>.
const svg = renderToStaticMarkup(createElement(BciLogo)).match(/<svg.*<\/svg>/)?.[0];
if (!svg) throw new Error("Missing web brand mark");
const logo = svg.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" ')
  .replace(/class="(brain|circuit)-(half|fold|line|node)"/g, (_match, side, part) => {
    const weight = part === "half" ? 3.2 : part === "fold" ? 2.6 : part === "line" ? 2.4 : 2;
    return `fill="${part === "node" ? "#fdfcf8" : "none"}" stroke="${side === "brain" ? ink : gold}" stroke-width="${weight}" stroke-linejoin="round" stroke-linecap="round"`;
  });
await sharp(Buffer.from(logo)).png().toFile(join(assets, "logo.png"));

// Render a fixed public card. Never use the sender's screen as the cover.
if (process.argv.includes("--cover")) {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
  try {
    const page = await browser.newPage({offline:true,viewport:{width:500,height:400},deviceScaleFactor:2});
    await page.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <style>
      body{margin:0;padding:32px;font:20px -apple-system,"PingFang SC",sans-serif;color:${ink};background:radial-gradient(ellipse at 75% 0%,#fff2b9,transparent 63%),#f5f3ec}
      header{display:flex;align-items:center;gap:12px;font-weight:650;color:${gold};letter-spacing:.5px}
      svg,section{background:#fdfcf8;border:1px solid #dedcd3;border-radius:16px;box-shadow:0 4px 16px #4337150b}
      svg{width:54px;height:54px}
      h1{font-size:40px;margin:20px 0 8px;letter-spacing:-1px}
      section{margin-top:25px;padding:19px;display:grid;grid-template-columns:repeat(7,1fr);gap:8px;text-align:center;color:${soft};font-size:16px}
      i{display:block;height:32px;border-radius:8px;background:#efece3}i:nth-child(8),i:last-child{grid-column:span 2;background:#fadd7e}
      i:nth-child(11),i:nth-child(15){grid-column:span 2;background:#b9d7c6}i:nth-child(10),i:nth-child(14){background:#ebc7b6}
    </style>
    <header>${logo}HenuBCI</header>
    <h1>实验室协作助手</h1>
    <div style="color:${soft}">查课表 · 找空闲 · 跟进任务</div>
    <section>${[..."一二三四五六日"].map(day=>"<span>"+day+"</span>").join("")}${"<i></i>".repeat(10)}</section></html>`);
    await page.screenshot({path:join(assets, "share.jpg"), type:"jpeg", quality:92});
  } finally {
    await browser.close();
  }
}
