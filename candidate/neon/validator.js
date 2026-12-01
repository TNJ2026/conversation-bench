// 5x5x5 Cube reachability & legality validator.
// Verifies format, color counts, rigid fixed-center orientation,
// corners (pieces + orientation), midges (pieces + orientation + corner-midge parity),
// 24 chiral wings, 24 X-centers, and 24 T-centers.
(function (root) {
  'use strict';

  var Cube5 = (typeof module !== 'undefined' && module.exports)
    ? require('./cube.js')
    : root.Cube5;

  function fIdx(face, r, c) {
    return Cube5.FACE_INDEX[face] * 25 + r * 5 + c;
  }

  // 8 Corner slots: each listed in clockwise order looking at the corner from outside,
  // starting with the U/D sticker!
  var CORNER_SLOTS = [
    [fIdx('U', 4, 4), fIdx('R', 0, 0), fIdx('F', 0, 4)], // URF
    [fIdx('U', 4, 0), fIdx('F', 0, 0), fIdx('L', 0, 4)], // UFL
    [fIdx('U', 0, 0), fIdx('L', 0, 0), fIdx('B', 0, 4)], // ULB
    [fIdx('U', 0, 4), fIdx('B', 0, 0), fIdx('R', 0, 4)], // UBR
    [fIdx('D', 0, 4), fIdx('F', 4, 4), fIdx('R', 4, 0)], // DFR
    [fIdx('D', 0, 0), fIdx('L', 4, 4), fIdx('F', 4, 0)], // DLF
    [fIdx('D', 4, 0), fIdx('B', 4, 4), fIdx('L', 4, 0)], // DBL
    [fIdx('D', 4, 4), fIdx('R', 4, 4), fIdx('B', 4, 0)]  // DRB
  ];

  // Canonical corner color triples (same order as CORNER_SLOTS in solved state)
  var CORNER_COLORS = [
    'URF', 'UFL', 'ULB', 'UBR',
    'DFR', 'DLF', 'DBL', 'DRB'
  ];

  // 12 Middle-edge (midge) slots: [primary, secondary]
  var MIDGE_SLOTS = [
    [fIdx('U', 2, 4), fIdx('R', 0, 2)], // UR
    [fIdx('U', 4, 2), fIdx('F', 0, 2)], // UF
    [fIdx('U', 2, 0), fIdx('L', 0, 2)], // UL
    [fIdx('U', 0, 2), fIdx('B', 0, 2)], // UB
    [fIdx('D', 2, 4), fIdx('R', 4, 2)], // DR
    [fIdx('D', 0, 2), fIdx('F', 4, 2)], // DF
    [fIdx('D', 2, 0), fIdx('L', 4, 2)], // DL
    [fIdx('D', 4, 2), fIdx('B', 4, 2)], // DB
    [fIdx('F', 2, 4), fIdx('R', 2, 0)], // FR
    [fIdx('F', 2, 0), fIdx('L', 2, 4)], // FL
    [fIdx('B', 2, 4), fIdx('L', 2, 0)], // BL
    [fIdx('B', 2, 0), fIdx('R', 2, 4)]  // BR
  ];

  var MIDGE_COLORS = [
    'UR', 'UF', 'UL', 'UB',
    'DR', 'DF', 'DL', 'DB',
    'FR', 'FL', 'BL', 'BR'
  ];

  // 24 Wing edge slots:
  // Each wing slot has 2 stickers [a, b] ordered consistently with chirality:
  // looking at the edge from outside with sticker `a` on the "clockwise" face of the edge,
  // wait — even better: define canonical wing chirality directly from the 3D cross product
  // of (pos_of_wing_relative_to_edge_center) and (normal_a x normal_b)!
  // That guarantees EVERY 3D rotation preserves the exact ordered pair (color_a, color_b)!
  var WING_SLOTS = (function buildWingSlots() {
    // Find all 48 wing facelets: those where one coord is ±2, another is ±2, and third is ±1
    // Group by 3D position -> 24 pairs of facelets
    var byPos = Object.create(null);
    for (var i = 0; i < 150; i++) {
      var d = Cube5.IDX_TO_3D[i];
      var ax = Math.abs(d.pos[0]), ay = Math.abs(d.pos[1]), az = Math.abs(d.pos[2]);
      var twos = (ax === 2 ? 1 : 0) + (ay === 2 ? 1 : 0) + (az === 2 ? 1 : 0);
      var ones = (ax === 1 ? 1 : 0) + (ay === 1 ? 1 : 0) + (az === 1 ? 1 : 0);
      if (twos === 2 && ones === 1) {
        var pk = d.pos[0] + ',' + d.pos[1] + ',' + d.pos[2];
        if (!byPos[pk]) byPos[pk] = [];
        byPos[pk].push(i);
      }
    }

    var slots = [];
    var keys = Object.keys(byPos);
    for (var k = 0; k < keys.length; k++) {
      var pair = byPos[keys[k]];
      var i0 = pair[0], i1 = pair[1];
      var d0 = Cube5.IDX_TO_3D[i0];
      var d1 = Cube5.IDX_TO_3D[i1];
      // Vector along the edge from midge center to this wing: the ±1 component of pos
      var p = d0.pos;
      var e = [
        Math.abs(p[0]) === 1 ? p[0] : 0,
        Math.abs(p[1]) === 1 ? p[1] : 0,
        Math.abs(p[2]) === 1 ? p[2] : 0
      ];
      // Cross product n0 x n1
      var n0 = d0.normal, n1 = d1.normal;
      var cx = n0[1] * n1[2] - n0[2] * n1[1];
      var cy = n0[2] * n1[0] - n0[0] * n1[2];
      var cz = n0[0] * n1[1] - n0[1] * n1[0];
      var dot = cx * e[0] + cy * e[1] + cz * e[2];
      // Orient so (n0 x n1) . e === +1 (invariant under all proper 3D rotations!)
      if (dot > 0) {
        slots.push([i0, i1]);
      } else {
        slots.push([i1, i0]);
      }
    }
    return slots;
  })();

  // Canonical set of 24 chiral wing color pairs in solved state
  var VALID_WING_PAIRS = Object.create(null);
  for (var w = 0; w < WING_SLOTS.length; w++) {
    var wp = Cube5.SOLVED_FACELETS[WING_SLOTS[w][0]] + Cube5.SOLVED_FACELETS[WING_SLOTS[w][1]];
    VALID_WING_PAIRS[wp] = true;
  }

  // 24 X-center indices and 24 T-center indices
  var X_CENTER_INDICES = [];
  var T_CENTER_INDICES = [];
  for (var fi = 0; fi < 6; fi++) {
    var base = fi * 25;
    X_CENTER_INDICES.push(base + 6, base + 8, base + 16, base + 18);
    T_CENTER_INDICES.push(base + 7, base + 11, base + 13, base + 17);
  }

  function permutationParity(perm) {
    var visited = new Array(perm.length).fill(false);
    var parity = 0;
    for (var i = 0; i < perm.length; i++) {
      if (visited[i]) continue;
      var len = 0;
      var cur = i;
      while (!visited[cur]) {
        visited[cur] = true;
        cur = perm[cur];
        len++;
      }
      if (len > 1) parity ^= (len - 1) & 1;
    }
    return parity;
  }

  function validateFacelets(rawStr) {
    if (typeof rawStr !== 'string') {
      return { valid: false, error: '导入内容必须为字符串。' };
    }
    var str = rawStr.replace(/\s+/g, '');
    if (str.length !== 150) {
      return { valid: false, error: '面片字符串长度必须为 150（当前 ' + str.length + '）。' };
    }

    var counts = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
    for (var i = 0; i < 150; i++) {
      var ch = str[i];
      if (counts[ch] === undefined) {
        return { valid: false, error: '包含非法字符 "' + ch + '"，仅允许大写 URFDLB。' };
      }
      counts[ch]++;
    }
    for (var k = 0; k < 6; k++) {
      var fc = Cube5.FACES[k];
      if (counts[fc] !== 25) {
        return { valid: false, error: '颜色 ' + fc + ' 数量为 ' + counts[fc] + '，必须恰好为 25。' };
      }
    }

    // 1. Check fixed centers form a legal 3D rotation of URFDLB
    var alignMoves = Cube5.getAlignmentMoves(str);
    if (!alignMoves) {
      return { valid: false, error: '中心块朝向不合法（六个固定中心不构成合法的立体旋转）。' };
    }

    // Align to canonical fixed-center orientation for orbit validation
    var aligned = Cube5.applyMoves(str, alignMoves);

    // 2. Validate X-centers (4 of each color)
    var xCounts = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
    for (var xi = 0; xi < X_CENTER_INDICES.length; xi++) {
      xCounts[aligned[X_CENTER_INDICES[xi]]]++;
    }
    for (var xk = 0; xk < 6; xk++) {
      var xc = Cube5.FACES[xk];
      if (xCounts[xc] !== 4) {
        return { valid: false, error: '角心块（X-center）颜色 ' + xc + ' 数量异常（应为 4，实际 ' + xCounts[xc] + '）。' };
      }
    }

    // 3. Validate T-centers (4 of each color)
    var tCounts = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
    for (var ti = 0; ti < T_CENTER_INDICES.length; ti++) {
      tCounts[aligned[T_CENTER_INDICES[ti]]]++;
    }
    for (var tk = 0; tk < 6; tk++) {
      var tc = Cube5.FACES[tk];
      if (tCounts[tc] !== 4) {
        return { valid: false, error: '边心块（T-center）颜色 ' + tc + ' 数量异常（应为 4，实际 ' + tCounts[tc] + '）。' };
      }
    }

    // 4. Validate 8 corners (permutation + orientation sum mod 3 === 0)
    var cornerPerm = new Array(8);
    var cornerSeen = new Array(8).fill(false);
    var cornerOriSum = 0;

    for (var ci = 0; ci < 8; ci++) {
      var s0 = aligned[CORNER_SLOTS[ci][0]];
      var s1 = aligned[CORNER_SLOTS[ci][1]];
      var s2 = aligned[CORNER_SLOTS[ci][2]];
      var triple = s0 + s1 + s2;
      var matched = -1;
      var ori = -1;

      for (var cj = 0; cj < 8; cj++) {
        var ref = CORNER_COLORS[cj];
        if (triple === ref) { matched = cj; ori = 0; break; }
        if (triple === ref[1] + ref[2] + ref[0]) { matched = cj; ori = 2; break; }
        if (triple === ref[2] + ref[0] + ref[1]) { matched = cj; ori = 1; break; }
      }
      if (matched === -1) {
        return { valid: false, error: '存在非法角块配色或镜像角块：' + triple + '。' };
      }
      if (cornerSeen[matched]) {
        return { valid: false, error: '角块重复：' + CORNER_COLORS[matched] + '。' };
      }
      cornerSeen[matched] = true;
      cornerPerm[ci] = matched;
      cornerOriSum += ori;
    }

    if (cornerOriSum % 3 !== 0) {
      return { valid: false, error: '不可达局面：角块色向总和不能被 3 整除（存在单独扭转的角块）。' };
    }

    // 5. Validate 12 midges (permutation + orientation sum mod 2 === 0)
    var midgePerm = new Array(12);
    var midgeSeen = new Array(12).fill(false);
    var midgeOriSum = 0;

    for (var mi = 0; mi < 12; mi++) {
      var m0 = aligned[MIDGE_SLOTS[mi][0]];
      var m1 = aligned[MIDGE_SLOTS[mi][1]];
      var pair = m0 + m1;
      var mMatched = -1;
      var mOri = -1;

      for (var mj = 0; mj < 12; mj++) {
        var mRef = MIDGE_COLORS[mj];
        if (pair === mRef) { mMatched = mj; mOri = 0; break; }
        if (pair === mRef[1] + mRef[0]) { mMatched = mj; mOri = 1; break; }
      }
      if (mMatched === -1) {
        return { valid: false, error: '存在非法中棱配色：' + pair + '。' };
      }
      if (midgeSeen[mMatched]) {
        return { valid: false, error: '中棱重复：' + MIDGE_COLORS[mMatched] + '。' };
      }
      midgeSeen[mMatched] = true;
      midgePerm[mi] = mMatched;
      midgeOriSum += mOri;
    }

    if (midgeOriSum % 2 !== 0) {
      return { valid: false, error: '不可达局面：中棱翻转总数必须为偶数（存在单独翻转的中棱）。' };
    }

    // 6. Corner & Midge permutation parity must match
    if (permutationParity(cornerPerm) !== permutationParity(midgePerm)) {
      return { valid: false, error: '不可达局面：角块与中棱置换奇偶性不一致（如仅交换了两个中棱或两个角块）。' };
    }

    // 7. Validate 24 chiral wings
    var wingSeen = Object.create(null);
    for (var wi = 0; wi < 24; wi++) {
      var wPair = aligned[WING_SLOTS[wi][0]] + aligned[WING_SLOTS[wi][1]];
      if (!VALID_WING_PAIRS[wPair]) {
        return { valid: false, error: '存在非法翼棱配色：' + wPair + '。' };
      }
      if (wingSeen[wPair]) {
        return { valid: false, error: '存在重复或手性翻转的翼棱：' + wPair + '。' };
      }
      wingSeen[wPair] = true;
    }

    return {
      valid: true,
      facelets: str,
      alignmentMoves: alignMoves
    };
  }

  var CubeValidator = {
    CORNER_SLOTS: CORNER_SLOTS,
    CORNER_COLORS: CORNER_COLORS,
    MIDGE_SLOTS: MIDGE_SLOTS,
    MIDGE_COLORS: MIDGE_COLORS,
    WING_SLOTS: WING_SLOTS,
    X_CENTER_INDICES: X_CENTER_INDICES,
    T_CENTER_INDICES: T_CENTER_INDICES,
    validateFacelets: validateFacelets
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CubeValidator;
  } else {
    root.CubeValidator = CubeValidator;
  }
})(typeof window !== 'undefined' ? window : globalThis);
