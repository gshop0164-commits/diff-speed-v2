// Fast drop-in for makefun-diff 1.0.0.
//
// Same answer as makefun-diff's diffPatch on every input, computed faster by
// never materialising the texts' lines as strings:
//
//  1. a text's lines are only their boundaries (start/end offsets into the
//     original string, found with indexOf), so tokenising allocates nothing;
//  2. the common prefix and suffix are trimmed by comparing the line slices
//     code unit by code unit, before anything is interned, so the lines both
//     texts share are never hashed or stored at all;
//  3. only the middle lines are interned, by a 32-bit FNV-1a hash of their
//     content plus their length, in a Map from that key to the candidate
//     lines (verified by slice comparison, so a hash collision can never
//     merge two different lines); every later comparison is one integer
//     compare, and the greedy search and the walk back run on flat
//     Int32Array trace rows;
//  4. the patch is rendered with the reference's hunk rule (3 kept lines of
//     context, runs at most 6 kept lines apart share a hunk, deletions
//     before insertions, "%" after a line with no newline), materialising a
//     line's string with slice() only when the patch actually prints it.
//
// The search itself is the reference's rule: Myers's greedy search with the
// deletion winning ties, the snake followed to its end, the first path to
// reach both ends, so the edit script is the reference's exactly.
//
// No dependency, no I/O, no network, no randomness: run(input) is pure.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** Run kinds. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's line boundaries: starts[i]..ends[i] is line i, its "\n" included. */
function lineBounds(text) {
  const starts = [];
  const ends = [];
  let at = 0;
  const n = text.length;
  while (at < n) {
    const nl = text.indexOf('\n', at);
    if (nl === -1) { starts.push(at); ends.push(n); break; }
    starts.push(at); ends.push(nl + 1);
    at = nl + 1;
  }
  return { starts, ends };
}

/** Two line slices are equal only when they are the same code units. */
function slicesEqual(a, aStart, aEnd, b, bStart, bEnd) {
  if (aEnd - aStart !== bEnd - bStart) return false;
  for (let i = aStart, j = bStart; i < aEnd; i++, j++) {
    if (a.charCodeAt(i) !== b.charCodeAt(j)) return false;
  }
  return true;
}

/** FNV-1a over a line slice's code units. */
function hashLine(text, start, end) {
  let h = 2166136261;
  for (let i = start; i < end; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * The edit script of the middle slices A[0..n) into B[0..m), as runs
 * { kinds, counts } in order, by the reference's rule: Myers's greedy search
 * with the deletion winning ties, the snake followed to its end, the first
 * path to reach both ends. A and B hold interned line ids.
 */
function myersRuns(A, B, n, m) {
  // trace[d] is the furthest old-line count on each diagonal k at depth d,
  // at index k + d, or -1 where no path reached that diagonal.
  const trace = [];
  let row = new Int32Array(1);
  let x = 0;
  while (x < n && x < m && A[x] === B[x]) x++;
  row[0] = x;
  trace.push(row);
  if (x >= n && x >= m) {
    // The middle slices are identical (or both empty): one kept run, or none.
    return x === 0 ? { kinds: [], counts: [] } : { kinds: [KEEP], counts: [x] };
  }

  let D = -1;
  outer: for (let d = 1; d <= n + m; d++) {
    const prev = trace[d - 1];
    const cur = new Int32Array(2 * d + 1);
    trace.push(cur);
    const last = 2 * d - 2; // highest valid index into prev
    for (let j = 0; j <= 2 * d; j += 2) {
      const k = j - d;
      const xDelPrev = j >= 2 ? prev[j - 2] : -1;
      const xInsPrev = j <= last ? prev[j] : -1;
      // A deletion consumes old line xDelPrev; an insertion consumes new
      // line xInsPrev - (k + 1). Either is a candidate only while that line
      // exists; a move past either text's end is no candidate.
      const canDel = xDelPrev >= 0 && xDelPrev < n;
      const canIns = xInsPrev >= 0 && xInsPrev - k - 1 < m;
      if (!canDel && !canIns) {
        cur[j] = -1;
        continue;
      }
      // Furthest into the old text wins; the deletion wins a tie. The two
      // numbers compared are the candidates' old-line counts after the move
      // (deletion: xDelPrev + 1, insertion: xInsPrev), shifted by one.
      const byDel = canDel ? xDelPrev : -2;
      const byIns = canIns ? xInsPrev - 1 : -2;
      let xx = byDel >= byIns ? xDelPrev + 1 : xInsPrev;
      let yy = xx - k;
      while (xx < n && yy < m && A[xx] === B[yy]) {
        xx++;
        yy++;
      }
      cur[j] = xx;
      if (xx >= n && yy >= m) {
        D = d;
        break outer;
      }
    }
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the trace back from (D, n - m), re-applying the same choice at each
  // depth, and collect the runs in reverse.
  const rk = [];
  const rc = [];
  let d = D;
  let k = n - m;
  x = n;
  while (d > 0) {
    const prev = trace[d - 1];
    const j = k + d;
    const xDelPrev = j >= 2 ? prev[j - 2] : -1;
    const xInsPrev = j <= 2 * d - 2 ? prev[j] : -1;
    const canDel = xDelPrev >= 0 && xDelPrev < n;
    const canIns = xInsPrev >= 0 && xInsPrev - k - 1 < m;
    const byDel = canDel ? xDelPrev : -2;
    const byIns = canIns ? xInsPrev - 1 : -2;
    let preX;
    let isDel;
    if (byDel >= byIns) {
      preX = xDelPrev + 1;
      isDel = true;
    } else {
      preX = xInsPrev;
      isDel = false;
    }
    const snake = x - preX;
    if (snake > 0) {
      rk.push(KEEP);
      rc.push(snake);
    }
    rk.push(isDel ? DELETE : INSERT);
    rc.push(1);
    x = isDel ? preX - 1 : preX;
    k = isDel ? k - 1 : k + 1;
    d--;
  }
  if (x > 0) {
    rk.push(KEEP);
    rc.push(x);
  }
  // Reverse, merging runs of one kind that the walk split (consecutive edits
  // of one kind with no kept line between them are one run).
  const kinds = [];
  const counts = [];
  for (let i = rk.length - 1; i >= 0; i--) {
    const kd = rk[i];
    const c = rc[i];
    if (kinds.length > 0 && kinds[kinds.length - 1] === kd) counts[counts.length - 1] += c;
    else {
      kinds.push(kd);
      counts.push(c);
    }
  }
  return { kinds, counts };
}

/** make.fun's own patch of input.old into input.new, as makefun-diff 1.0.0 returns it. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const oldText = input.old;
  const newText = input.new;
  const oB = lineBounds(oldText);
  const nB = lineBounds(newText);
  const oS = oB.starts, oE = oB.ends, nS = nB.starts, nE = nB.ends;
  const n = oS.length;
  const m = nS.length;

  // The common prefix, then the common suffix of what is left, by direct
  // slice comparison: shared lines are never interned.
  let prefix = 0;
  while (prefix < n && prefix < m && slicesEqual(oldText, oS[prefix], oE[prefix], newText, nS[prefix], nE[prefix])) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix
    && slicesEqual(oldText, oS[n - 1 - suffix], oE[n - 1 - suffix], newText, nS[m - 1 - suffix], nE[m - 1 - suffix])) suffix++;
  const nMid = n - prefix - suffix;
  const mMid = m - prefix - suffix;

  // Intern the middle lines only, by content hash plus length, with slice
  // verification on every candidate so a hash collision never merges lines.
  const table = new Map();
  let nextId = 0;
  const intern = (which, text, start, end) => {
    const key = (end - start) + ':' + hashLine(text, start, end);
    let bucket = table.get(key);
    if (bucket === undefined) { bucket = []; table.set(key, bucket); }
    for (const c of bucket) {
      const other = c.t === 0 ? oldText : newText;
      if (slicesEqual(text, start, end, other, c.s, c.e)) return c.id;
    }
    const id = nextId++;
    bucket.push({ t: which, s: start, e: end, id });
    return id;
  };
  const A = new Int32Array(nMid);
  for (let i = 0; i < nMid; i++) A[i] = intern(0, oldText, oS[prefix + i], oE[prefix + i]);
  const B = new Int32Array(mMid);
  for (let i = 0; i < mMid; i++) B[i] = intern(1, newText, nS[prefix + i], nE[prefix + i]);

  const mid = myersRuns(A, B, nMid, mMid);

  // The full run list: prefix kept, the middle's script, suffix kept.
  const kinds = [];
  const counts = [];
  const pushRun = (kd, c) => {
    if (c <= 0) return;
    if (kinds.length > 0 && kinds[kinds.length - 1] === kd) counts[counts.length - 1] += c;
    else {
      kinds.push(kd);
      counts.push(c);
    }
  };
  pushRun(KEEP, prefix);
  for (let i = 0; i < mid.kinds.length; i++) pushRun(mid.kinds[i], mid.counts[i]);
  pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < kinds.length; i++) {
    const kd = kinds[i];
    const c = counts[i];
    if (kd === KEEP) {
      o += c;
      p += c;
      continue;
    }
    let ch = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (ch === undefined || ch.o + ch.dels !== o || ch.p + ch.ins !== p) {
      ch = { o, p, dels: 0, ins: 0 };
      changes.push(ch);
    }
    if (kd === DELETE) {
      ch.dels += c;
      o += c;
      deleted += c;
    } else {
      ch.ins += c;
      p += c;
      inserted += c;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  // A line as the patch writes it, materialised only when it is printed:
  // its op, the line, a newline, and "%" on a line of its own when it had none.
  const lineOf = (which, idx) => (which === 0 ? oldText.slice(oS[idx], oE[idx]) : newText.slice(nS[idx], nE[idx]));
  const written = (op, which, idx) => {
    const line = lineOf(which, idx);
    return line.endsWith('\n') ? op + line : op + line + '\n%\n';
  };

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
      for (; at < c.o; at++) out.push(written('=', 0, at));
      for (let i = 0; i < c.dels; i++) out.push(written('-', 0, c.o + i));
      for (let i = 0; i < c.ins; i++) out.push(written('+', 1, c.p + i));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', 0, at));
  }
  return out.join('');
}
