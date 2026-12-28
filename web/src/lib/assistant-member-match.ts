import { pinyin } from "pinyin-pro";

type Member = { id: number; name: string };
export type MemberCheck = { raw: string; options: Member[] };

const syllables = (name: string) =>
  pinyin(name, { mode: "surname", surname: "head", toneType: "none", type: "array" });

// A single substitution, missing/extra character or swapped pair. Compare code points.
function oneEdit(a: string[], b: string[]) {
  if (a.length > b.length) return oneEdit(b, a);
  if (b.length - a.length > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) return a.slice(i).join("") === b.slice(i + 1).join("");
  return a.slice(i + 1).join("") === b.slice(i + 1).join("") ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2).join("") === b.slice(i + 2).join(""));
}

// Only called after exact member/group resolution failed. Never guess an ID or a group.
export function nearestMembers(raw: string, members: Member[]): Member[] {
  if (!/^\p{Script=Han}{2,6}$/u.test(raw) || /组$|全体|大家|所有人|全员/.test(raw)) return [];
  const typed = [...raw], sounds = syllables(raw);
  const ranked: (Member & { score: number })[] = [];
  for (const { id, name } of members) {
    if (!/^\p{Script=Han}{2,6}$/u.test(name)) continue;
    const chars = [...name];
    if (Math.abs(typed.length - chars.length) > 1) continue;
    const sameSound = chars.length === typed.length && syllables(name).join(" ") === sounds.join(" ");
    const near = oneEdit(typed, chars);
    if (!sameSound && !near) continue;
    // A same-sounding typo is stronger evidence than sharing only a surname.
    const score = (sameSound ? 4 : 0) + (near ? 2 : 0) + Number(chars[0] === typed[0]);
    ranked.push({ id, name, score });
  }
  ranked.sort((a,b) => b.score - a.score || a.id - b.id);
  return ranked.filter(m => m.score === ranked[0].score).slice(0, 3).map(({ id, name }) => ({ id, name }));
}

export function memberLabel(member: Member, options: Member[]) {
  return options.some(m => m.id !== member.id && m.name === member.name)
    ? member.name + "#" + member.id : member.name;
}
