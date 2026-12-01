(function (global) {
  'use strict';

  const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
  const FACE_INDEX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

  // Outward unit normal for each face
  const FACE_NORMAL = {
    U: [0, 1, 0],
    R: [1, 0, 0],
    F: [0, 0, 1],
    D: [0, -1, 0],
    L: [-1, 0, 0],
    B: [0, 0, -1]
  };

  // Axis ('x'|'y'|'z') and clockwise sign (+1 or -1) when looking from outside the face
  // Rotation formula in 2D plane perpendicular to axis:
  //   axis 'x': (y, z) -> (s * z, -s * y)  where R(+1): (y,z)->(z,-y), L(-1): (y,z)->(-z,y)
  //   axis 'y': (x, z) -> (-s * z, s * x) where U(+1): (x,z)->(-z,x), D(-1): (x,z)->(z,-x)
  //   axis 'z': (x, y) -> (s * y, -s * x) where F(+1): (x,y)->(y,-x), B(-1): (x,y)->(-y,x)
  const FACE_AXIS = {
    R: { axis: 'x', idx: 0, sign: 1, dir: 1 },
    L: { axis: 'x', idx: 0, sign: -1, dir: -1 },
    U: { axis: 'y', idx: 1, sign: 1, dir: 1 },
    D: { axis: 'y', idx: 1, sign: -1, dir: -1 },
    F: { axis: 'z', idx: 2, sign: 1, dir: 1 },
    B: { axis: 'z', idx: 2, sign: -1, dir: -1 }
  };

  // Convert (face, row, col) to 3D sticker coordinates (x, y, z) in {-2..2}^3 and normal
  function faceRCtoXYZ(face, r, c) {
    switch (face) {
      case 'U': return { pos: [c - 2, 2, r - 2], normal: [0, 1, 0] };
      case 'D': return { pos: [c - 2, -2, 2 - r], normal: [0, -1, 0] };
      case 'F': return { pos: [c - 2, 2 - r, 2], normal: [0, 0, 1] };
      case 'B': return { pos: [2 - c, 2 - r, -2], normal: [0, 0, -1] };
      case 'R': return { pos: [2, 2 - r, 2 - c], normal: [1, 0, 0] };
      case 'L': return { pos: [-2, 2 - r, c - 2], normal: [-1, 0, 0] };
      default: throw new Error('Invalid face: ' + face);
    }
  }

  function normalToFace(n) {
    if (n[1] === 1) return 'U';
    if (n[0] === 1) return 'R';
    if (n[2] === 1) return 'F';
    if (n[1] === -1) return 'D';
    if (n[0] === -1) return 'L';
    if (n[2] === -1) return 'B';
    throw new Error('Invalid normal: ' + n);
  }

  function xyzToFaceRC(pos, normal) {
    const face = normalToFace(normal);
    const [x, y, z] = pos;
    let r, c;
    switch (face) {
      case 'U': r = z + 2; c = x + 2; break;
      case 'D': r = 2 - z; c = x + 2; break;
      case 'F': r = 2 - y; c = x + 2; break;
      case 'B': r = 2 - y; c = 2 - x; break;
      case 'R': r = 2 - y; c = 2 - z; break;
      case 'L': r = 2 - y; c = z + 2; break;
    }
    return { face, r, c, index: FACE_INDEX[face] * 25 + r * 5 + c };
  }

  // Precompute lookup tables for fast 150-char string <-> 3D sticker operations
  const SLOT_META = new Array(150);
  for (let fi = 0; fi < 6; fi++) {
    const face = FACES[fi];
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const idx = fi * 25 + r * 5 + c;
        const { pos, normal } = faceRCtoXYZ(face, r, c);
        SLOT_META[idx] = { index: idx, face, r, c, pos, normal };
      }
    }
  }

  function rotateVec90(v, axis, s) {
    const x = v[0], y = v[1], z = v[2];
    if (axis === 'x') return [x, s * z, -s * y];
    if (axis === 'y') return [-s * z, y, s * x];
    return [s * y, -s * x, z];
  }

  /**
   * Parse a 5x5x5 move notation string.
   * Examples: R, R', R2, Rw, 3Rw', 2R, 4R2, 2-3Rw, 2-4Uw'
   * Returns { raw, face, axis, axisIdx, layers: number[], quarterTurns: 1|2|3, angleRad }
   */
  function parseMove(token) {
    if (typeof token !== 'string') throw new Error('Move must be a string');
    const s = token.trim();
    const m = /^(\d+)?(?:-(\d+))?([URFDLB])(w)?('|2)?$/.exec(s);
    if (!m) throw new Error('Invalid move notation: ' + token);

    const n1 = m[1] ? parseInt(m[1], 10) : null;
    const n2 = m[2] ? parseInt(m[2], 10) : null;
    const face = m[3];
    const wide = Boolean(m[4]);
    const suffix = m[5] || '';

    let startDepth, endDepth;
    if (n1 !== null && n2 !== null) {
      if (!wide) throw new Error('Range move requires w suffix: ' + token);
      startDepth = n1;
      endDepth = n2;
    } else if (n1 !== null) {
      if (wide) {
        startDepth = 1;
        endDepth = n1;
      } else {
        startDepth = n1;
        endDepth = n1;
      }
    } else {
      startDepth = 1;
      endDepth = wide ? 2 : 1;
    }

    if (startDepth < 1 || endDepth > 5 || startDepth > endDepth) {
      throw new Error('Layer depth out of range [1..5]: ' + token);
    }

    const info = FACE_AXIS[face];
    const layers = [];
    for (let d = startDepth; d <= endDepth; d++) {
      // Depth 1 is at +2*dir, depth 5 is at -2*dir
      layers.push(info.dir * (3 - d));
    }

    let quarterTurns = 1;
    if (suffix === '2') quarterTurns = 2;
    else if (suffix === "'") quarterTurns = 3;

    // Signed angle for visual animation (in radians, matching our rotation convention)
    const dirSign = suffix === "'" ? -1 : 1;
    const turns = suffix === '2' ? 2 : 1;
    const angleRad = info.sign * dirSign * turns * (Math.PI / 2);

    return {
      raw: s,
      face,
      axis: info.axis,
      axisIdx: info.idx,
      sign: info.sign,
      layers,
      quarterTurns,
      angleRad
    };
  }

  // Cache permutation arrays by canonical key for fast move execution
  const PERM_CACHE = new Map();

  function getMovePermutation(parsed) {
    const key = parsed.axis + ':' + parsed.sign + ':' + parsed.quarterTurns + ':' + parsed.layers.join(',');
    if (PERM_CACHE.has(key)) return PERM_CACHE.get(key);

    const layerSet = new Set(parsed.layers);
    const perm = new Int16Array(150);
    for (let i = 0; i < 150; i++) {
      const meta = SLOT_META[i];
      if (!layerSet.has(meta.pos[parsed.axisIdx])) {
        perm[i] = i;
        continue;
      }
      let p = meta.pos.slice();
      let n = meta.normal.slice();
      for (let t = 0; t < parsed.quarterTurns; t++) {
        p = rotateVec90(p, parsed.axis, parsed.sign);
        n = rotateVec90(n, parsed.axis, parsed.sign);
      }
      const dest = xyzToFaceRC(p, n);
      perm[dest.index] = i; // dest gets sticker from i
    }
    PERM_CACHE.set(key, perm);
    return perm;
  }

  function createSolvedFacelets() {
    let out = '';
    for (const f of FACES) out += f.repeat(25);
    return out;
  }

  function applyMove(facelets, moveToken) {
    const parsed = typeof moveToken === 'string' ? parseMove(moveToken) : moveToken;
    const perm = getMovePermutation(parsed);
    const arr = new Array(150);
    for (let i = 0; i < 150; i++) {
      arr[i] = facelets[perm[i]];
    }
    return arr.join('');
  }

  function applyMoves(facelets, moves) {
    let cur = facelets;
    for (const m of moves) {
      cur = applyMove(cur, m);
    }
    return cur;
  }

  function invertMove(token) {
    const s = token.trim();
    if (s.endsWith('2')) return s;
    if (s.endsWith("'")) return s.slice(0, -1);
    return s + "'";
  }

  // ==================== LEGALITY VALIDATION ====================

  const SOLVED_STR = createSolvedFacelets();

  // Corner definitions: 8 corners, each with 3 slot indices in clockwise order when viewed from outside
  const CORNER_SLOTS = [
    [24, 25, 54],   // UFR: U(4,4), R(0,0), F(0,4) -> wait: U(4,4)=24, R(0,0)=25, F(0,4)=54. Let's check clockwise: U->F->R?
    // Looking at UFR corner from (+1,+1,+1): U(+y) -> R(+x) -> F(+z) -> U(+y) is clockwise!
    [20, 50, 104],  // UFL: U(4,0)=20, F(0,0)=50, L(0,4)=104. Clockwise from (-1,+1,+1): U -> F -> L
    [0, 100, 129],  // ULB: U(0,0)=0, L(0,0)=100, B(0,4)=129. Clockwise from (-1,+1,-1): U -> L -> B
    [4, 125, 29],   // UBR: U(0,4)=4, B(0,0)=125, R(0,4)=29. Clockwise from (+1,+1,-1): U -> B -> R
    [79, 74, 45],   // DFR: D(0,4)=79, F(4,4)=74, R(4,0)=45. Clockwise from (+1,-1,+1): D -> F -> R
    [75, 124, 70],  // DFL: D(0,0)=75, L(4,4)=124, F(4,0)=70. Clockwise from (-1,-1,+1): D -> L -> F
    [95, 149, 120], // DBL: D(4,0)=95, B(4,4)=149, L(4,0)=120. Clockwise from (-1,-1,-1): D -> B -> L
    [99, 49, 145]   // DBR: D(4,4)=99, R(4,4)=49, B(4,0)=145. Clockwise from (+1,-1,-1): D -> R -> B
  ];

  // Middle edge definitions: 12 midges, [primary, secondary]
  const MIDGE_SLOTS = [
    [22, 52],   // UF: U(4,2), F(0,2)
    [14, 27],   // UR: U(2,4), R(0,2)
    [2, 127],   // UB: U(0,2), B(0,2)
    [10, 102],  // UL: U(2,0), L(0,2)
    [77, 72],   // DF: D(0,2), F(4,2)
    [89, 47],   // DR: D(2,4), R(4,2)
    [97, 147],  // DB: D(4,2), B(4,2)
    [85, 122],  // DL: D(2,0), L(4,2)
    [64, 35],   // FR: F(2,4), R(2,0)
    [60, 114],  // FL: F(2,0), L(2,4)
    [135, 39],  // BR: B(2,0), R(2,4)
    [139, 110]  // BL: B(2,4), L(2,0)
  ];

  // 24 Wing edge slots: [primary, secondary] where primary is the face of the wing's clockwise-ordered cubie
  // Specifically, each of the 12 edges has 2 wings: e.g. UF has left wing (U(4,1), F(0,1)) and right wing (U(4,3), F(0,3)).
  // In a solved cube, every wing slot has a unique ordered pair (colorA, colorB) if we distinguish left vs right!
  // Wait: U(4,1)='U', F(0,1)='F' AND U(4,3)='U', F(0,3)='F' both have ('U','F')!
  // How do we distinguish the 24 wing pieces? By their 3D chirality (whether the wing is on the + or - side of the edge)!
  // When a wing moves around the cube, its (color1, color2) swaps IF AND ONLY IF it moves to the opposite-chirality slot of an edge!
  // Let's verify: UF-left is at x=-1: (U(4,1), F(0,1)). If we do F, it goes to FR-top at y=+1: (F(1,4), R(1,0)).
  // Wait: in UF-left, U is primary, F is secondary -> ('U','F').
  // In FR-top, F is primary, R is secondary -> ('F','R').
  // What if UF-left goes to UF-right? By F2? No, F2 sends UF-left (x=-1) to DF-right (x=+1)!
  // Let's check: DF-right is (D(0,3), F(4,3)) -> ('D','F'). F2 flips U->D and x=-1 -> x=+1, so ('U','F') lands at (D(0,3), F(4,3)) with U on D and F on F!
  // Whereas if you put UF-left into UF-right (x=+1) with U on U and F on F, that's IMPOSSIBLE! It MUST have F on U and U on F!
  // Therefore, if we define for each edge its two chiral slots as:
  //   Slot A: [face1_sticker, face2_sticker] (left/first wing)
  //   Slot B: [face2_sticker, face1_sticker] (right/second wing, reversed order!)
  // Wait: let's check if F2 sends Slot A of UF to Slot B of DF!
  // UF Slot A = [U(4,1), F(0,1)]. F2 sends U(4,1)->D(0,3), F(0,1)->F(4,3).
  // So if DF Slot B is [D(0,3), F(4,3)]? No, if Slot A of DF is [D(0,1), F(4,1)]?
  // Let's compute this automatically by BFS on all 24 wing slots from solved state!
  // Even better: at startup, run a tiny BFS over all 12 outer/inner quarter turns on the 24 wing slots to assign each of the 24 wing slots its exact canonical (slotIdx, flippedOrder) orientation!
  const WING_SLOTS = [];
  (function initWingSlots() {
    // Collect all 48 wing sticker indices (24 pairs)
    // Each wing cubie has |x|+|y|+|z| === 3 where one coord is ±1 and two coords are ±2.
    const byPos = new Map();
    for (let i = 0; i < 150; i++) {
      const [x, y, z] = SLOT_META[i].pos;
      const sumAbs = Math.abs(x) + Math.abs(y) + Math.abs(z);
      if (sumAbs === 5) { // two coords are ±2, one is ±1
        const key = x + ',' + y + ',' + z;
        if (!byPos.has(key)) byPos.set(key, []);
        byPos.get(key).push(i);
      }
    }
    // Order each pair consistently:
    // Let's use the 3D cross product of (normal0 × normal1) · pos_unit to define a consistent chirality!
    // For a wing cubie at pos (x,y,z) with two normals n0, n1:
    // The third coordinate (the ±1 one) points along ±(n0 × n1).
    // If we pick [n0, n1] such that dot(cross(n0, n1), pos) > 0, that chirality is INVARIANT under all 3D rotations!
    for (const pair of byPos.values()) {
      const a = pair[0], b = pair[1];
      const n0 = SLOT_META[a].normal;
      const n1 = SLOT_META[b].normal;
      const pos = SLOT_META[a].pos;
      const cx = n0[1] * n1[2] - n0[2] * n1[1];
      const cy = n0[2] * n1[0] - n0[0] * n1[2];
      const cz = n0[0] * n1[1] - n0[1] * n1[0];
      const dot = cx * pos[0] + cy * pos[1] + cz * pos[2];
      if (dot > 0) WING_SLOTS.push([a, b]);
      else WING_SLOTS.push([b, a]);
    }
  })();

  // Center slots: 24 +-centers and 24 X-centers
  const PLUS_CENTER_SLOTS = [];
  const X_CENTER_SLOTS = [];
  for (let i = 0; i < 150; i++) {
    const { r, c } = SLOT_META[i];
    if (r === 2 && c === 2) continue; // fixed center
    if (r >= 1 && r <= 3 && c >= 1 && c <= 3) {
      if (r === 2 || c === 2) PLUS_CENTER_SLOTS.push(i);
      else X_CENTER_SLOTS.push(i);
    }
  }

  function permParity(arr) {
    const n = arr.length;
    const seen = new Uint8Array(n);
    let parity = 0;
    for (let i = 0; i < n; i++) {
      if (seen[i]) continue;
      let len = 0;
      let j = i;
      while (!seen[j]) {
        seen[j] = 1;
        j = arr[j];
        len++;
      }
      if (len > 1) parity ^= (len - 1) & 1;
    }
    return parity;
  }

  // Find whole-cube 5Xw moves to align fixed centers to standard URFDLB
  // Returns null if fixed centers are not a valid 3D cube orientation
  function findOrientationAlignmentMoves(facelets) {
    // Fixed center index on each face is fi*25 + 12
    // Map: color -> current face normal
    const colorDir = {};
    for (let fi = 0; fi < 6; fi++) {
      const color = facelets[fi * 25 + 12];
      if (colorDir[color]) return null; // duplicate fixed center color
      colorDir[color] = FACE_NORMAL[FACES[fi]];
    }
    for (const f of FACES) {
      if (!colorDir[f]) return null;
    }
    // Check opposite pairs: U/D, R/L, F/B
    const isOpp = (a, b) => a[0] === -b[0] && a[1] === -b[1] && a[2] === -b[2];
    if (!isOpp(colorDir.U, colorDir.D) || !isOpp(colorDir.R, colorDir.L) || !isOpp(colorDir.F, colorDir.B)) {
      return null;
    }
    // Check chirality: cross(U, F) === R
    const u = colorDir.U, f = colorDir.F, r = colorDir.R;
    const crossUF = [
      u[1] * f[2] - u[2] * f[1],
      u[2] * f[0] - u[0] * f[2],
      u[0] * f[1] - u[1] * f[0]
    ];
    if (crossUF[0] !== r[0] || crossUF[1] !== r[1] || crossUF[2] !== r[2]) {
      return null;
    }

    // BFS over the 24 orientations using 5Rw, 5Uw, 5Fw (and inverses / 2s)
    const target = 'URFDLB';
    const sig = (s) => FACES.map((_, fi) => s[fi * 25 + 12]).join('');
    if (sig(facelets) === target) return [];

    const wholeMoves = ['5Rw', "5Rw'", '5Rw2', '5Uw', "5Uw'", '5Uw2', '5Fw', "5Fw'", '5Fw2'];
    const queue = [{ state: facelets, path: [] }];
    const visited = new Set([sig(facelets)]);
    while (queue.length > 0) {
      const { state, path } = queue.shift();
      for (const mv of wholeMoves) {
        const next = applyMove(state, mv);
        const s = sig(next);
        if (s === target) return path.concat(mv);
        if (!visited.has(s)) {
          visited.add(s);
          queue.push({ state: next, path: path.concat(mv) });
        }
      }
    }
    return null;
  }

  function validateFacelets(facelets) {
    if (typeof facelets !== 'string' || facelets.length !== 150) {
      return { ok: false, error: '导入字符串长度必须为 150 个字符。' };
    }
    const counts = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
    for (let i = 0; i < 150; i++) {
      const ch = facelets[i];
      if (!(ch in counts)) {
        return { ok: false, error: '包含无效字符 "' + ch + '"，仅允许 U/R/F/D/L/B。' };
      }
      counts[ch]++;
    }
    for (const f of FACES) {
      if (counts[f] !== 25) {
        return { ok: false, error: '颜色 ' + f + ' 的数量为 ' + counts[f] + '，必须恰好为 25 枚。' };
      }
    }

    const alignMoves = findOrientationAlignmentMoves(facelets);
    if (!alignMoves) {
      return { ok: false, error: '中心块朝向不合法，无法对齐为标准 URFDLB 方向。' };
    }

    // Align to standard orientation before checking piece invariants
    const aligned = applyMoves(facelets, alignMoves);

    // 1. Check +-centers and X-centers color counts (4 of each color)
    const plusCounts = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
    for (const idx of PLUS_CENTER_SLOTS) plusCounts[aligned[idx]]++;
    for (const f of FACES) {
      if (plusCounts[f] !== 4) {
        return { ok: false, error: '十字中心块（+-center）颜色数量不合法。' };
      }
    }
    const xCounts = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
    for (const idx of X_CENTER_SLOTS) xCounts[aligned[idx]]++;
    for (const f of FACES) {
      if (xCounts[f] !== 4) {
        return { ok: false, error: '斜角中心块（X-center）颜色数量不合法。' };
      }
    }

    // 2. Check Corners: permutation + twist sum mod 3 === 0
    const solvedCorners = CORNER_SLOTS.map(tri => tri.map(idx => SOLVED_STR[idx]).join(''));
    const cornerPerm = new Array(8);
    const cornerUsed = new Uint8Array(8);
    let twistSum = 0;
    for (let i = 0; i < 8; i++) {
      const cur = CORNER_SLOTS[i].map(idx => aligned[idx]).join('');
      let matched = -1;
      for (let j = 0; j < 8; j++) {
        const ref = solvedCorners[j];
        for (let twist = 0; twist < 3; twist++) {
          const rotRef = ref.slice(twist) + ref.slice(0, twist);
          if (cur === rotRef) {
            matched = j;
            twistSum += twist;
            break;
          }
        }
        if (matched !== -1) break;
      }
      if (matched === -1 || cornerUsed[matched]) {
        return { ok: false, error: '角块颜色组合或朝向不合法（不可达局面）。' };
      }
      cornerUsed[matched] = 1;
      cornerPerm[i] = matched;
    }
    if (twistSum % 3 !== 0) {
      return { ok: false, error: '角块扭转总和不守恒（存在单角块扭转，不可达局面）。' };
    }

    // 3. Check Midges: permutation + flip sum mod 2 === 0
    const solvedMidges = MIDGE_SLOTS.map(pair => pair.map(idx => SOLVED_STR[idx]).join(''));
    const midgePerm = new Array(12);
    const midgeUsed = new Uint8Array(12);
    let flipSum = 0;
    for (let i = 0; i < 12; i++) {
      const cur = MIDGE_SLOTS[i].map(idx => aligned[idx]).join('');
      let matched = -1;
      for (let j = 0; j < 12; j++) {
        const ref = solvedMidges[j];
        if (cur === ref) {
          matched = j;
          break;
        }
        if (cur === ref[1] + ref[0]) {
          matched = j;
          flipSum += 1;
          break;
        }
      }
      if (matched === -1 || midgeUsed[matched]) {
        return { ok: false, error: '中棱块颜色组合不合法（不可达局面）。' };
      }
      midgeUsed[matched] = 1;
      midgePerm[i] = matched;
    }
    if (flipSum % 2 !== 0) {
      return { ok: false, error: '中棱块翻转数量为奇数（不可达局面）。' };
    }

    // 4. Corner parity === Midge parity
    if (permParity(cornerPerm) !== permParity(midgePerm)) {
      return { ok: false, error: '角块与中棱块置换奇偶性不一致（不可达局面）。' };
    }

    // 5. Check 24 Wing edges: exact chiral bijection
    const solvedWings = WING_SLOTS.map(pair => pair.map(idx => SOLVED_STR[idx]).join(''));
    const wingMap = new Map();
    for (let j = 0; j < 24; j++) wingMap.set(solvedWings[j], j);
    const wingUsed = new Uint8Array(24);
    for (let i = 0; i < 24; i++) {
      const cur = WING_SLOTS[i].map(idx => aligned[idx]).join('');
      const matched = wingMap.get(cur);
      if (matched === undefined || wingUsed[matched]) {
        return { ok: false, error: '翼棱块颜色或手性朝向不合法（不可达局面）。' };
      }
      wingUsed[matched] = 1;
    }

    return { ok: true, alignMoves };
  }

  function generateScramble(length = 28) {
    const outerFaces = ['U', 'R', 'F', 'D', 'L', 'B'];
    const suffixes = ['', "'", '2'];
    const innerTemplates = ['2R', "2R'", '2R2', '3R', "3R'", '2U', "2U'", '2U2', '3U', "3U'", '2F', "2F'", '2L', "2L'", 'Rw', "Rw'", 'Uw', "Uw'", '2-3Rw', "2-3Rw'"];
    const moves = [];
    let lastAxis = '';

    // Guarantee at least 6 inner/wide moves and at least 6 outer moves
    for (let i = 0; i < length; i++) {
      const useInner = i % 3 === 1 || i === 2;
      let mv = '';
      for (let attempt = 0; attempt < 20; attempt++) {
        if (useInner) {
          mv = innerTemplates[Math.floor(Math.random() * innerTemplates.length)];
        } else {
          const f = outerFaces[Math.floor(Math.random() * outerFaces.length)];
          const suf = suffixes[Math.floor(Math.random() * suffixes.length)];
          mv = f + suf;
        }
        const parsed = parseMove(mv);
        if (parsed.axis !== lastAxis) {
          lastAxis = parsed.axis;
          break;
        }
      }
      moves.push(mv);
    }
    return moves;
  }

  global.HydrogenCubeModel = {
    FACES,
    FACE_INDEX,
    SLOT_META,
    CORNER_SLOTS,
    MIDGE_SLOTS,
    WING_SLOTS,
    PLUS_CENTER_SLOTS,
    X_CENTER_SLOTS,
    createSolvedFacelets,
    parseMove,
    applyMove,
    applyMoves,
    invertMove,
    findOrientationAlignmentMoves,
    validateFacelets,
    generateScramble
  };
})(typeof window !== 'undefined' ? window : globalThis);
