// Fast drop-in for makefun-diff 1.0.0: run(input) returns exactly makefun-diff's patch
// for { old, new }, as one string. Same rule as the reference (vendor/makefun-diff):
// lines cut after every "\n"; common prefix then common suffix; between them Myers's
// greedy search (furthest x per diagonal, deletion wins a tie, no edge pruning, snakes
// follow equal lines as far as they go; first path to both ends is the script); patch
// with 3 kept lines of context and runs at most 6 kept lines apart sharing a hunk.
//
// Speed: the reference builds the edit script as a persistent linked list of path
// objects (one allocation per (d, k) step, ~D^2/2 of them). This version keeps the
// same search but stores each d's V row (furthest x per diagonal, x+1 so 0 means
// "no path") and backtracks the script from the rows: a row names both the edit's
// kind and the exact length of the snake after it. No per-step allocation.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(parts[i] + '\n');
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/** The line count of a text (for the identical-text fast path). */
function countLines(text) {
  if (text === '') return 0;
  let n = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return text.charCodeAt(text.length - 1) === 10 ? n : n + 1;
}

/**
 * Intern the two texts' lines to integer ids (one id per distinct line, shared
 * across both texts), so every line comparison in the search is an integer
 * compare. The search runs on the ids; the patch is written from the strings.
 */
function intern(a, b) {
  const map = new Map();
  const aId = new Int32Array(a.length);
  const bId = new Int32Array(b.length);
  let next = 0;
  for (let i = 0; i < a.length; i++) {
    const s = a[i];
    let id = map.get(s);
    if (id === undefined) {
      id = next++;
      map.set(s, id);
    }
    aId[i] = id;
  }
  for (let i = 0; i < b.length; i++) {
    const s = b[i];
    let id = map.get(s);
    if (id === undefined) {
      id = next++;
      map.set(s, id);
    }
    bId[i] = id;
  }
  return { aId, bId };
}

/**
 * The runs of the edit script of a into b: [{ kind, count }], in order.
 * a and b are integer line ids (see intern). Same script as the reference's
 * editRuns (same tie-break, same snakes). Myers's greedy search, storing each
 * d's V row (furthest x per diagonal, x+1 so 0 means "no path") in one flat
 * Int32Array (row d starts at d*d, k at row start + k + d) and backtracking
 * the script from the rows: a row names both the edit's kind and the exact
 * length of the snake after it, so the backtrack never has to guess where a
 * snake began. No per-step allocation.
 */
function editRuns(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m === 0 ? [] : [{ kind: INSERT, count: m }];
  if (m === 0) return [{ kind: DELETE, count: n }];

  const maxD = n + m;
  // Flat V trace: row d holds 2d+1 entries starting at d*d. Grown by doubling.
  // V values are x+1 (x <= n); when they fit in 16 bits the trace is half the
  // size and stays closer to cache.
  const use16 = n <= 65534;
  let cap = 1 << 20;
  let flat = use16 ? new Uint16Array(cap) : new Int32Array(cap);
  const ensure = (need) => {
    if (need <= cap) return;
    let nc = cap;
    while (nc < need) nc *= 2;
    const nf = use16 ? new Uint16Array(nc) : new Int32Array(nc);
    nf.set(flat);
    flat = nf;
    cap = nc;
  };

  // d = 0: the snake from (0, 0) on diagonal 0.
  let x0 = 0;
  while (x0 < n && x0 < m && a[x0] === b[x0]) x0++;
  flat[0] = x0 + 1;
  if (x0 >= n && x0 >= m) return [];

  let D = -1;
  let kFinal = 0;
  for (let d = 1; d <= maxD; d++) {
    const rowStart = d * d;
    const prevStart = (d - 1) * (d - 1);
    ensure(rowStart + 2 * d + 1);
    let found = false;
    for (let k = -d; k <= d; k += 2) {
      // Predecessor V values (x+1, 0 = no path). Edge diagonals have one
      // predecessor only; interior reads are inside the previous row.
      let delV;
      let insV;
      if (k === -d) {
        delV = 0;
        insV = flat[prevStart + (k + 1) + (d - 1)];
      } else if (k === d) {
        delV = flat[prevStart + (k - 1) + (d - 1)];
        insV = 0;
      } else {
        delV = flat[prevStart + (k - 1) + (d - 1)];
        insV = flat[prevStart + (k + 1) + (d - 1)];
      }
      const canDel = delV !== 0 && delV - 1 < n;
      const canIns = insV !== 0 && insV - 1 - (k + 1) < m;
      let x;
      if (canDel && canIns) {
        const delX = delV - 1;
        const insX = insV - 1;
        x = delX + 1 >= insX ? delX + 1 : insX;
      } else if (canDel) {
        x = delV;
      } else if (canIns) {
        x = insV - 1;
      } else {
        continue;
      }
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      flat[rowStart + k + d] = x + 1;
      if (x >= n && y >= m) {
        D = d;
        kFinal = k;
        found = true;
        break;
      }
    }
    if (found) break;
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (n, m): at each d the row names the edit and the exact
  // snake after it, so each undo lands exactly on the previous row's point.
  const ops = [];
  let x = n;
  let y = m;
  let k = kFinal;
  for (let d = D; d >= 1; d--) {
    const prevStart = (d - 1) * (d - 1);
    let delV;
    let insV;
    if (k === -d) {
      delV = 0;
      insV = flat[prevStart + (k + 1) + (d - 1)];
    } else if (k === d) {
      delV = flat[prevStart + (k - 1) + (d - 1)];
      insV = 0;
    } else {
      delV = flat[prevStart + (k - 1) + (d - 1)];
      insV = flat[prevStart + (k + 1) + (d - 1)];
    }
    const canDel = delV !== 0 && delV - 1 < n;
    const canIns = insV !== 0 && insV - 1 - (k + 1) < m;
    let isDel;
    if (canDel && canIns) isDel = delV - 1 + 1 >= insV - 1;
    else if (canDel) isDel = true;
    else isDel = false;
    // The post-edit point (before this step's snake).
    const xe = isDel ? delV : insV - 1;
    // The snake from (xe, xe - k) to (x, y): every line of it is kept.
    while (x > xe) {
      ops.push(KEEP);
      x--;
      y--;
    }
    if (isDel) {
      ops.push(DELETE);
      x--;
      k--;
    } else {
      ops.push(INSERT);
      y--;
      k++;
    }
  }
  while (x > 0 && y > 0 && a[x - 1] === b[y - 1]) {
    ops.push(KEEP);
    x--;
    y--;
  }
  const runs = [];
  for (let i = ops.length - 1; i >= 0; i--) {
    const kind = ops[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count++;
    else runs.push({ kind, count: 1 });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.charCodeAt(line.length - 1) === 10 ? op + line : op + line + '\n%\n';
}

/** make.fun's own patch of input.old into input.new (the reference's rule). */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  // Identical texts: the first line alone, without tokenizing.
  if (oldText === newText) {
    const n = countLines(oldText);
    return `${FORMAT} old=${n} new=${n} hunks=0 deleted=0 inserted=0\n`;
  }
  const a = tokenize(oldText);
  const b = tokenize(newText);
  const n = a.length;
  const m = b.length;
  // Intern the lines: the search compares integer ids, the patch is written
  // from the strings.
  const { aId, bId } = intern(a, b);
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aId[prefix] === bId[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aId[n - 1 - suffix] === bId[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(aId.slice(prefix, n - suffix), bId.slice(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}
