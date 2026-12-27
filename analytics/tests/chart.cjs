const fs = require("fs"),
  assert = require("node:assert/strict");
const source = fs.readFileSync("board/traffic.js", "utf8");
const smooth = Function(
  "const valid=Number.isFinite;" +
    source.slice(source.indexOf("function smoothPath"), source.indexOf("function trendPlot")) +
    "; return smoothPath",
)();
const unit = (x) => x;
for (const seq of [
  [0],
  [0, 0, 0],
  [null, 4, undefined, 0],
  [1, 2, null, 4, 5],
  [0, 69, 1, 0, 0, 38, 100, 102, 97],
  [0, 0, 55, 70, 1, 85, 15],
  Array.from({ length: 30 }, (_, i) => i * 3),
]) {
  const result = smooth(seq, unit, unit);
  assert(!/NaN|undefined|Infinity/.test(result));
  let count = 0;
  for (const m of result.matchAll(/C([^MC]+)/g)) {
    const [x1, y1, x2, y2, i, y] = m[1].split(" ").map(Number),
      a = seq[i - 1],
      b = seq[i];
    assert(Number.isFinite(a) && y === b && i - 1 < x1 && x1 < x2 && x2 < i);
    const min = Math.min(a, b),
      max = Math.max(a, b);
    assert(y1 >= min && y1 <= max && y2 >= min && y2 <= max);
    count++;
  }
  assert.equal(count, seq.filter((n, i) => Number.isFinite(n) && Number.isFinite(seq[i - 1])).length);
}
console.log("Chart shapes, gaps, sparse days and extrema OK");
