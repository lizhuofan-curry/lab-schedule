import "server-only";
import { spawn } from "node:child_process";
import { TaskError } from "./task-service";

const maxCachedPages = 24;
const maxConcurrentRenders = 1;
type Page = { jpeg: Buffer; total: number };
const pages = new Map<string, Page>();
const rendering = new Map<string, Promise<Page>>();

function convert(program: string, args: string[], bytes: Buffer, maxBuffer: number) {
  // Ignore parser diagnostics, which can contain document text, and bound runtime and output.
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(program, args, {
      env: {
        PATH: process.env.PATH,
        LANG: "C",
        LC_ALL: "C",
        NODE_ENV: process.env.NODE_ENV,
        FONTCONFIG_FILE: process.env.FONTCONFIG_FILE,
      },
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 7_000,
      killSignal: "SIGKILL",
    });
    const output: Buffer[] = [];
    let length = 0;
    child.stdout.on("data", (part: Buffer) => {
      length += part.length;
      if (length > maxBuffer) child.kill("SIGKILL");
      else output.push(part);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0 && length <= maxBuffer) resolve(Buffer.concat(output, length));
      else reject(new Error("PDF conversion failed"));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(bytes);
  });
}

async function renderPage(bytes: Buffer, number: number) {
  try {
    const details = await convert("pdfinfo", ["-"], bytes, 64 * 1024);
    const total = Number(/^Pages:[ \t]+(\d+)$/m.exec(details.toString())?.[1]);
    if (!Number.isSafeInteger(total) || total < 1) throw new Error("Missing PDF page count");
    if (number > total) throw new TaskError("PDF_PAGE_NOT_FOUND", "这一页不存在，请重新打开预览。", 404);
    const page = String(number);
    const jpeg = await convert("pdftoppm", [
      "-f", page, "-l", page, "-singlefile", "-scale-to", "1200",
      "-jpeg", "-jpegopt", "quality=74,optimize=y", "-",
    ], bytes, 512 * 1024);
    if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("Missing PDF preview image");
    return { jpeg, total };
  } catch (error) {
    if (error instanceof TaskError) throw error;
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new TaskError("PDF_PREVIEW_UNAVAILABLE", "PDF 预览服务暂不可用。", 503);
    throw new TaskError("PDF_PREVIEW_FAILED", "暂时无法生成此 PDF 的预览。", 422);
  }
}

export async function taskPdfPage(bytes: Buffer, hash: string, number: number): Promise<Page> {
  const key = `${hash}:${number}`;
  const cached = pages.get(key);
  if (cached) {
    pages.delete(key);
    pages.set(key, cached);
    return cached;
  }
  const existing = rendering.get(key);
  if (existing) return existing;
  if (rendering.size >= maxConcurrentRenders)
    throw new TaskError("PDF_PREVIEW_BUSY", "预览请求较多，请稍后重试。", 503);

  const work = renderPage(bytes, number);
  rendering.set(key, work);
  try {
    const page = await work;
    pages.set(key, page);
    const oldest = pages.keys().next().value;
    if (pages.size > maxCachedPages && oldest) pages.delete(oldest);
    return page;
  } finally {
    rendering.delete(key);
  }
}

// Only opt-in knowledge retrieval passes an OCR page set. Other callers
// keep text-layer-only extraction and the original page limit.
export async function taskPdfText(bytes: Buffer, pages:8|32=8, recognized?:Set<number>) {
  const data = await convert("pdftotext", ["-f", "1", "-l", String(pages), "-enc", "UTF-8", "-", "-"], bytes, 512 * 1024);
  const text = data.toString("utf8");
  if (!recognized) return text;
  const parts = text.split("\f");
  const deadline = Date.now()+12000;
  let attempts = 0;
  for (let i=0;i<Math.min(pages,parts.length-1);i++) {
    if (parts[i].trim()) continue;
    if (++attempts>4 || Date.now()>deadline) break;
    try {
      const page = String(i+1);
      const png = await convert("pdftoppm",["-f",page,"-l",page,"-singlefile","-scale-to","2000","-gray","-png","-"],bytes,6*1024*1024);
      const { recognizeScheduleImage } = await import("./image-ocr-service");
      const result = await recognizeScheduleImage(new File([new Uint8Array(png)],"page.png",{type:"image/png"}));
      const lines = result.lines.filter(l=>l.confidence>=55).map(l=>l.text
        .replace(/(?<=\p{Script=Han}) +| +(?=\p{Script=Han})/gu,""));
      if (!lines.length) continue;
      parts[i] = lines.join("\n").slice(0,16000);
      recognized.add(i+1);
    } catch { /* Keep other pages available when rendering or OCR fails. */ }
  }
  return parts.join("\f");
}
