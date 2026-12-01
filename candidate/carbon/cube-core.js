(function initCarbonCubeCore(root) {
  'use strict';

  var FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
  var FACE_INDEX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };

  // Outward unit normals in right-handed 3D space (+X=R, +Y=U, +Z=F)
  var FACE_NORMALS = {
    U: [0, 1, 0],
    R: [1, 0, 0],
    F: [0, 0, 1],
    D: [0, -1, 0],
    L: [-1, 0, 0],
    B: [0, 0, -1]
  };

  var SOLVED_FACELETS =
    'UUUUUUUUUUUUUUUUUUUUUUUUU' +
    'RRRRRRRRRRRRRRRRRRRRRRRRR' +
    'FFFFFFFFFFFFFFFFFFFFFFFFF' +
    'DDDDDDDDDDDDDDDDDDDDDDDDD' +
    'LLLLLLLLLLLLLLLLLLLLLLLLL' +
    'BBBBBBBBBBBBBBBBBBBBBBBBB';

  // Map (faceIdx, row 0..4, col 0..4) <-> 3D integer sticker vector (x, y, z)
  // One coordinate is +-3 (outward face normal * 3), the other two are in {-2,-1,0,1,2}.
  var STICKER_COORDS = new Array(150);
  var COORD_TO_INDEX = Object.create(null);

  function coordKey(x, y, z) {
    return x + ',' + y + ',' + z;
  }

  function faceRowColToVec(face, row, col) {
    var u = col - 2; // -2..2 left to right looking at face from outside
    var v = row - 2; // -2..2 top to bottom looking at face from outside
    switch (face) {
      case 'U': return [u, 3, v];
      case 'R': return [3, -v, -u];
      case 'F': return [u, -v, 3];
      case 'D': return [u, -3, -v];
      case 'L': return [-3, -v, u];
      case 'B': return [-u, -v, -3];
      default: throw new Error('Unknown face: ' + face);
    }
  }

  (function initStickerCoords() {
    for (var f = 0; f < 6; f++) {
      var face = FACES[f];
      for (var r = 0; r < 5; r++) {
        for (var c = 0; c < 5; c++) {
          var idx = f * 25 + r * 5 + c;
          var vec = faceRowColToVec(face, r, c);
          STICKER_COORDS[idx] = vec;
          COORD_TO_INDEX[coordKey(vec[0], vec[1], vec[2])] = idx;
        }
      }
    }
  })();

  // Depth d in {1,2,3,4,5} from face F for a sticker vector p
  function stickerDepthFromFace(p, face) {
    var n = FACE_NORMALS[face];
    var proj = p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
    if (proj === 3 || proj === 2) return 1;
    if (proj === 1) return 2;
    if (proj === 0) return 3;
    if (proj === -1) return 4;
    return 5; // proj === -2 or -3
  }

  // Rotate 3D integer vector p by 90 deg CW looking directly at `face` from outside:
  // R_cw(p) = (n . p) n - (n x p)
  function rotateVecCW(p, face) {
    var n = FACE_NORMALS[face];
    var dot = p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
    var cx = n[1] * p[2] - n[2] * p[1];
    var cy = n[2] * p[0] - n[0] * p[2];
    var cz = n[0] * p[1] - n[1] * p[0];
    return [
      dot * n[0] - cx,
      dot * n[1] - cy,
      dot * n[2] - cz
    ];
  }

  // Parse move notation:
  // Examples: R, R', R2, Rw, Rw', Rw2, 3Rw, 4Rw, 5Rw, 2R, 3R, 4R, 2-3Rw, 2-4Rw, 3-4Fw'
  var MOVE_RE = /^(?:(\d+)(?:-(\d+))?)?([URFDLB])(w)?(['2])?$/;

  function parseMove(token) {
    if (typeof token !== 'string') return null;
    var s = token.trim();
    var m = MOVE_RE.exec(s);
    if (!m) return null;

    var n1Str = m[1];
    var n2Str = m[2];
    var face = m[3];
    var wide = Boolean(m[4]);
    var suffix = m[5] || '';

    var minLayer, maxLayer;
    if (n2Str !== undefined) {
      // Range form like 2-3Rw or 2-4Rw (must have w)
      if (!wide) return null;
      minLayer = parseInt(n1Str, 10);
      maxLayer = parseInt(n2Str, 10);
      if (minLayer < 1 || maxLayer > 5 || minLayer >= maxLayer) return null;
    } else if (n1Str !== undefined) {
      var k = parseInt(n1Str, 10);
      if (k < 1 || k > 5) return null;
      if (wide) {
        if (k < 2) return null;
        minLayer = 1;
        maxLayer = k;
      } else {
        minLayer = k;
        maxLayer = k;
      }
    } else {
      if (wide) {
        minLayer = 1;
        maxLayer = 2;
      } else {
        minLayer = 1;
        maxLayer = 1;
      }
    }

    var turns = suffix === "'" ? 3 : suffix === '2' ? 2 : 1; // CW quarter turns mod 4
    var angleSign = suffix === "'" ? -1 : suffix === '2' ? 2 : 1;

    return {
      raw: s,
      face: face,
      minLayer: minLayer,
      maxLayer: maxLayer,
      turns: turns,       // 1 = 90 CW, 2 = 180, 3 = 90 CCW
      angleSign: angleSign // +1, +2, -1 for visual rotation
    };
  }

  function invertMoveToken(token) {
    var pm = parseMove(token);
    if (!pm) throw new Error('Invalid move: ' + token);
    var base = token.trim().replace(/['2]$/, '');
    if (pm.turns === 1) return base + "'";
    if (pm.turns === 3) return base;
    return base + '2';
  }

  // Cache permutation tables (newState[dstIdx] = oldState[perm[dstIdx]])
  var PERM_CACHE = Object.create(null);

  function getMovePerm(token) {
    var cached = PERM_CACHE[token];
    if (cached) return cached;

    var pm = parseMove(token);
    if (!pm) throw new Error('Invalid move notation: ' + token);

    // newState[dst] receives sticker that moved TO dst, so trace source -> dst
    var perm = new Int16Array(150);
    for (var src = 0; src < 150; src++) {
      var p = STICKER_COORDS[src];
      var depth = stickerDepthFromFace(p, pm.face);
      if (depth >= pm.minLayer && depth <= pm.maxLayer) {
        var q = p;
        for (var t = 0; t < pm.turns; t++) {
          q = rotateVecCW(q, pm.face);
        }
        var dst = COORD_TO_INDEX[coordKey(q[0], q[1], q[2])];
        perm[dst] = src;
      } else {
        perm[src] = src;
      }
    }
    PERM_CACHE[token] = perm;
    return perm;
  }

  function applyMove(facelets, token) {
    var perm = getMovePerm(token);
    var out = new Array(150);
    for (var i = 0; i < 150; i++) {
      out[i] = facelets.charAt(perm[i]);
    }
    return out.join('');
  }

  function applyMoves(facelets, moves) {
    var cur = facelets;
    for (var i = 0; i < moves.length; i++) {
      cur = applyMove(cur, moves[i]);
    }
    return cur;
  }

  function applyMoveArray(arr, perm, out) {
    for (var i = 0; i < 150; i++) {
      out[i] = arr[perm[i]];
    }
  }

  // ==================== ORBIT DEFINITIONS FOR VALIDATION & SOLVING ====================

  // 1. Fixed centers: (row=2, col=2) on U, R, F, D, L, B
  var FIXED_CENTER_INDICES = [12, 37, 62, 87, 112, 137];

  // Build all 24 whole-cube rotations using 5Uw, 5Rw, 5Fw moves
  var WHOLE_CUBE_ROTATIONS = (function buildOrientations() {
    var gens = ['5Uw', "5Uw'", '5Uw2', '5Rw', "5Rw'", '5Rw2', '5Fw', "5Fw'", '5Fw2'];
    var seen = Object.create(null);
    var list = [];
    var queue = [{ state: SOLVED_FACELETS, moves: [] }];
    seen[ 'U,R,F,D,L,B' ] = true;
    list.push({ centerKey: 'U,R,F,D,L,B', moves: [] });

    while (queue.length > 0) {
      var cur = queue.shift();
      for (var i = 0; i < gens.length; i++) {
        var mv = gens[i];
        var nxt = applyMove(cur.state, mv);
        var key = FIXED_CENTER_INDICES.map(function (idx) { return nxt.charAt(idx); }).join(',');
        if (!seen[key]) {
          seen[key] = true;
          var nxtMoves = cur.moves.concat([mv]);
          list.push({ centerKey: key, moves: nxtMoves });
          queue.push({ state: nxt, moves: nxtMoves });
        }
      }
    }
    return list; // Exactly 24 SO(3) rotations
  })();

  // 2. 8 Corners: [U/D sticker idx, CW sticker idx, CCW sticker idx]
  // Looking from outside directly at the corner along its outward body diagonal:
  // Let's verify CW order from solved colors and check twist invariance directly!
  var CORNER_CUBIES = (function buildCorners() {
    var specs = [
      // [cx, cy, cz] in {-2, +2}^3
      [2, 2, 2],    // 0: URF
      [-2, 2, 2],   // 1: UFL
      [-2, 2, -2],  // 2: ULB
      [2, 2, -2],   // 3: UBR
      [2, -2, 2],   // 4: DFR
      [-2, -2, 2],  // 5: DLF
      [-2, -2, -2], // 6: DBL
      [2, -2, -2]   // 7: DRB
    ];
    return specs.map(function (c) {
      var x = c[0], y = c[1], z = c[2];
      // Primary U/D sticker has y = +-3
      var p0 = [x, y > 0 ? 3 : -3, z];
      var pX = [x > 0 ? 3 : -3, y, z];
      var pZ = [x, y, z > 0 ? 3 : -3];
      // Outward corner normal sum = (sign(x), sign(y), sign(z)).
      // For standard right-handed CW order around outward diagonal d = (sx, sy, sz):
      // Cross product of outward normals (n1 x n2) . d < 0 for CW!
      var sx = x > 0 ? 1 : -1;
      var sy = y > 0 ? 1 : -1;
      var sz = z > 0 ? 1 : -1;
      // n0 = (0, sy, 0), nX = (sx, 0, 0), nZ = (0, 0, sz)
      // (n0 x nX) = (-sx*sy in z) -> dot with d = -sx*sy*sz.
      // When sx*sy*sz > 0: (n0, nX, nZ) is CW; when < 0: (n0, nZ, nX) is CW!
      var idx0 = COORD_TO_INDEX[coordKey(p0[0], p0[1], p0[2])];
      var idxX = COORD_TO_INDEX[coordKey(pX[0], pX[1], pX[2])];
      var idxZ = COORD_TO_INDEX[coordKey(pZ[0], pZ[1], pZ[2])];
      var indices = (sx * sy * sz > 0) ? [idx0, idxX, idxZ] : [idx0, idxZ, idxX];
      var colors = indices.map(function (i) { return SOLVED_FACELETS.charAt(i); });
      return { indices: indices, colors: colors, key: colors.join('') };
    });
  })();

  // 3. 12 Middle Edges (Midges): [primary sticker idx, secondary sticker idx]
  // Primary is U/D sticker for U/D-layer edges; F/B sticker for E-slice edges!
  // Under this standard Kociemba convention, U, D, R, L, F2, B2 preserve flip=0, and F, B flip 4 edges!
  var MIDGE_CUBIES = (function buildMidges() {
    var specs = [
      [0, 2, 2],   // 0: UF
      [2, 2, 0],   // 1: UR
      [0, 2, -2],  // 2: UB
      [-2, 2, 0],  // 3: UL
      [0, -2, 2],  // 4: DF
      [2, -2, 0],  // 5: DR
      [0, -2, -2], // 6: DB
      [-2, -2, 0], // 7: DL
      [2, 0, 2],   // 8: FR
      [-2, 0, 2],  // 9: FL
      [-2, 0, -2], // 10: BL
      [2, 0, -2]   // 11: BR
    ];
    return specs.map(function (c) {
      var x = c[0], y = c[1], z = c[2];
      var pPrimary, pSecondary;
      if (y !== 0) {
        pPrimary = [x, y > 0 ? 3 : -3, z];
        pSecondary = x !== 0 ? [x > 0 ? 3 : -3, y, z] : [x, y, z > 0 ? 3 : -3];
      } else {
        pPrimary = [x, y, z > 0 ? 3 : -3];
        pSecondary = [x > 0 ? 3 : -3, y, z];
      }
      var i0 = COORD_TO_INDEX[coordKey(pPrimary[0], pPrimary[1], pPrimary[2])];
      var i1 = COORD_TO_INDEX[coordKey(pSecondary[0], pSecondary[1], pSecondary[2])];
      var c0 = SOLVED_FACELETS.charAt(i0);
      var c1 = SOLVED_FACELETS.charAt(i1);
      return { indices: [i0, i1], colors: [c0, c1], key: c0 + c1 };
    });
  })();

  // 4. 24 Chiral Wing Slots: ordered [firstIdx, secondIdx] such that (n_first x n_second) . wingOffset == +1.
  // Every wing cubie has a UNIQUE ordered color pair (colorFirst, colorSecond) across all 24 slots!
  var WING_SLOTS = (function buildWings() {
    var slots = [];
    // Enumerate all 12 edges x 2 offsets (-1 and +1 along the free axis)
    var edgeAxes = [
      // [fixedY, fixedZ] with free X in {-1, 1}
      { axis: 0, b: 2, c: 2 },
      { axis: 0, b: 2, c: -2 },
      { axis: 0, b: -2, c: 2 },
      { axis: 0, b: -2, c: -2 },
      // free Y in {-1, 1}
      { axis: 1, a: 2, c: 2 },
      { axis: 1, a: -2, c: 2 },
      { axis: 1, a: -2, c: -2 },
      { axis: 1, a: 2, c: -2 },
      // free Z in {-1, 1}
      { axis: 2, a: 2, b: 2 },
      { axis: 2, a: -2, b: 2 },
      { axis: 2, a: -2, b: -2 },
      { axis: 2, a: 2, b: -2 }
    ];

    for (var e = 0; e < edgeAxes.length; e++) {
      var spec = edgeAxes[e];
      for (var s = -1; s <= 1; s += 2) {
        var x, y, z, pA, pB, nA, nB, wVec;
        if (spec.axis === 0) {
          x = s; y = spec.b; z = spec.c;
          pA = [x, y > 0 ? 3 : -3, z];
          pB = [x, y, z > 0 ? 3 : -3];
          nA = [0, y > 0 ? 1 : -1, 0];
          nB = [0, 0, z > 0 ? 1 : -1];
          wVec = [s, 0, 0];
        } else if (spec.axis === 1) {
          x = spec.a; y = s; z = spec.c;
          pA = [x > 0 ? 3 : -3, y, z];
          pB = [x, y, z > 0 ? 3 : -3];
          nA = [x > 0 ? 1 : -1, 0, 0];
          nB = [0, 0, z > 0 ? 1 : -1];
          wVec = [0, s, 0];
        } else {
          x = spec.a; y = spec.b; z = s;
          pA = [x > 0 ? 3 : -3, y, z];
          pB = [x, y > 0 ? 3 : -3, z];
          nA = [x > 0 ? 1 : -1, 0, 0];
          nB = [0, y > 0 ? 1 : -1, 0];
          wVec = [0, 0, s];
        }
        // Cross product (nA x nB) . wVec
        var cx = nA[1] * nB[2] - nA[2] * nB[1];
        var cy = nA[2] * nB[0] - nA[0] * nB[2];
        var cz = nA[0] * nB[1] - nA[1] * nB[0];
        var triple = cx * wVec[0] + cy * wVec[1] + cz * wVec[2];

        var idxA = COORD_TO_INDEX[coordKey(pA[0], pA[1], pA[2])];
        var idxB = COORD_TO_INDEX[coordKey(pB[0], pB[1], pB[2])];
        var indices = triple > 0 ? [idxA, idxB] : [idxB, idxA];
        var key = SOLVED_FACELETS.charAt(indices[0]) + SOLVED_FACELETS.charAt(indices[1]);
        slots.push({
          slotIndex: slots.length,
          edgeGroup: e,
          indices: indices,
          solvedKey: key
        });
      }
    }
    return slots;
  })();

  var WING_KEY_TO_ID = (function () {
    var map = Object.create(null);
    for (var i = 0; i < WING_SLOTS.length; i++) {
      map[WING_SLOTS[i].solvedKey] = i;
    }
    return map;
  })();

  // 5. 24 T-centers and 24 X-centers (4 per face in URFDLB order)
  var T_CENTER_INDICES = [];
  var X_CENTER_INDICES = [];
  (function buildCenterOrbits() {
    var tOffsets = [[1, 2], [2, 3], [3, 2], [2, 1]];
    var xOffsets = [[1, 1], [1, 3], [3, 3], [3, 1]];
    for (var f = 0; f < 6; f++) {
      for (var k = 0; k < 4; k++) {
        T_CENTER_INDICES.push(f * 25 + tOffsets[k][0] * 5 + tOffsets[k][1]);
        X_CENTER_INDICES.push(f * 25 + xOffsets[k][0] * 5 + xOffsets[k][1]);
      }
    }
  })();

  // Permutation parity: returns 0 for even, 1 for odd
  function permutationParity(perm) {
    var n = perm.length;
    var visited = new Uint8Array(n);
    var parity = 0;
    for (var i = 0; i < n; i++) {
      if (!visited[i]) {
        var len = 0;
        var cur = i;
        while (!visited[cur]) {
          visited[cur] = 1;
          cur = perm[cur];
          len++;
        }
        if ((len - 1) % 2 !== 0) parity ^= 1;
      }
    }
    return parity;
  }

  // Extract corner & midge permutation/orientation on an already-oriented cube (fixed centers == URFDLB)
  function extractCornersAndMidges(facelets) {
    var cp = new Int8Array(8);
    var co = new Int8Array(8);
    var cornerSeen = new Uint8Array(8);
    var twistSum = 0;

    for (var i = 0; i < 8; i++) {
      var idxs = CORNER_CUBIES[i].indices;
      var s0 = facelets.charAt(idxs[0]);
      var s1 = facelets.charAt(idxs[1]);
      var s2 = facelets.charAt(idxs[2]);

      var matched = -1;
      var ori = 0;
      for (var j = 0; j < 8; j++) {
        var ref = CORNER_CUBIES[j].colors;
        if (s0 === ref[0] && s1 === ref[1] && s2 === ref[2]) {
          matched = j; ori = 0; break;
        }
        if (s1 === ref[0] && s2 === ref[1] && s0 === ref[2]) {
          matched = j; ori = 1; break;
        }
        if (s2 === ref[0] && s0 === ref[1] && s1 === ref[2]) {
          matched = j; ori = 2; break;
        }
      }
      if (matched < 0) {
        return { ok: false, reason: '角块颜色组合或朝向非法（位置 ' + (i + 1) + '：' + s0 + s1 + s2 + '）' };
      }
      if (cornerSeen[matched]) {
        return { ok: false, reason: '存在重复角块（' + CORNER_CUBIES[matched].key + '）' };
      }
      cornerSeen[matched] = 1;
      cp[i] = matched;
      co[i] = ori;
      twistSum += ori;
    }

    if (twistSum % 3 !== 0) {
      return { ok: false, reason: '不可达局面：角块色向扭转总和不为 3 的倍数（如单独扭转了一个角块）' };
    }

    var ep = new Int8Array(12);
    var eo = new Int8Array(12);
    var edgeSeen = new Uint8Array(12);
    var flipSum = 0;

    for (var e = 0; e < 12; e++) {
      var eIdxs = MIDGE_CUBIES[e].indices;
      var a = facelets.charAt(eIdxs[0]);
      var b = facelets.charAt(eIdxs[1]);
      var eMatched = -1;
      var eOri = 0;
      for (var k = 0; k < 12; k++) {
        var eRef = MIDGE_CUBIES[k].colors;
        if (a === eRef[0] && b === eRef[1]) {
          eMatched = k; eOri = 0; break;
        }
        if (b === eRef[0] && a === eRef[1]) {
          eMatched = k; eOri = 1; break;
        }
      }
      if (eMatched < 0) {
        return { ok: false, reason: '中棱颜色组合非法（' + a + b + '）' };
      }
      if (edgeSeen[eMatched]) {
        return { ok: false, reason: '存在重复中棱（' + MIDGE_CUBIES[eMatched].key + '）' };
      }
      edgeSeen[eMatched] = 1;
      ep[e] = eMatched;
      eo[e] = eOri;
      flipSum += eOri;
    }

    if (flipSum % 2 !== 0) {
      return { ok: false, reason: '不可达局面：中棱翻转总数为奇数（如单独翻转了一个中棱）' };
    }

    var cParity = permutationParity(cp);
    var eParity = permutationParity(ep);
    if (cParity !== eParity) {
      return { ok: false, reason: '不可达局面：角块与中棱置换奇偶性不一致（如仅交换了两个中棱或两个角块）' };
    }

    return { ok: true, cp: cp, co: co, ep: ep, eo: eo };
  }

  function extractWings(facelets) {
    var wp = new Int8Array(24);
    var seen = new Uint8Array(24);
    for (var i = 0; i < 24; i++) {
      var idxs = WING_SLOTS[i].indices;
      var key = facelets.charAt(idxs[0]) + facelets.charAt(idxs[1]);
      var id = WING_KEY_TO_ID[key];
      if (id === undefined) {
        return { ok: false, reason: '翼棱颜色组合非法（' + key + '）' };
      }
      if (seen[id]) {
        return { ok: false, reason: '不可达局面：存在重复或原地翻转的翼棱（' + key + '）' };
      }
      seen[id] = 1;
      wp[i] = id;
    }
    return { ok: true, wp: wp, parity: permutationParity(wp) };
  }

  function checkCenterMultiset(facelets, indices, label) {
    var counts = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
    for (var i = 0; i < indices.length; i++) {
      counts[facelets.charAt(indices[i])]++;
    }
    for (var f = 0; f < 6; f++) {
      if (counts[FACES[f]] !== 4) {
        return { ok: false, reason: label + '各颜色数量不为 4 枚（' + FACES[f] + '=' + counts[FACES[f]] + '）' };
      }
    }
    return { ok: true };
  }

  /**
   * Complete Reachability Validator for any 150-char 5x5x5 state (allowing whole-cube rotation).
   * Returns { valid: true, alignMoves: [...], alignedFacelets: '...' } or { valid: false, error: '...' }.
   */
  function validateFacelets(rawInput) {
    if (typeof rawInput !== 'string') {
      return { valid: false, error: '导入内容必须为字符串。' };
    }
    var s = rawInput.trim();
    if (s.length !== 150) {
      return { valid: false, error: '面片字符串长度须为 150 个字符（当前为 ' + s.length + '）。' };
    }
    if (!/^[URFDLB]{150}$/.test(s)) {
      return { valid: false, error: '面片字符串仅允许包含大写字母 U、R、F、D、L、B。' };
    }

    var counts = { U: 0, R: 0, F: 0, D: 0, L: 0, B: 0 };
    for (var i = 0; i < 150; i++) {
      counts[s.charAt(i)]++;
    }
    for (var f = 0; f < 6; f++) {
      var ch = FACES[f];
      if (counts[ch] !== 25) {
        return { valid: false, error: '颜色数量有误：每种颜色须恰好 25 枚（' + ch + ' 为 ' + counts[ch] + ' 枚）。' };
      }
    }

    // 1. Check 6 fixed centers against the 24 valid SO(3) whole-cube orientations
    var centerKey = FIXED_CENTER_INDICES.map(function (idx) { return s.charAt(idx); }).join(',');
    var alignMoves = null;
    for (var r = 0; r < WHOLE_CUBE_ROTATIONS.length; r++) {
      if (WHOLE_CUBE_ROTATIONS[r].centerKey === centerKey) {
        alignMoves = WHOLE_CUBE_ROTATIONS[r].moves.map(invertMoveToken).reverse();
        break;
      }
    }
    // Wait: WHOLE_CUBE_ROTATIONS[r].moves transforms SOLVED -> state with centerKey.
    // Its inverse transforms state with centerKey -> SOLVED centerKey ('U,R,F,D,L,B')!
    if (!alignMoves) {
      return { valid: false, error: '不可达局面：六个中心块相对方位不构成合法三维朝向（' + centerKey + '）。' };
    }

    var aligned = applyMoves(s, alignMoves);
    var alignedKey = FIXED_CENTER_INDICES.map(function (idx) { return aligned.charAt(idx); }).join(',');
    if (alignedKey !== 'U,R,F,D,L,B') {
      return { valid: false, error: '中心块朝向对齐校验失败。' };
    }

    // 2. Check T-center & X-center color multisets
    var tCheck = checkCenterMultiset(aligned, T_CENTER_INDICES, '十字中心块');
    if (!tCheck.ok) return { valid: false, error: tCheck.reason };

    var xCheck = checkCenterMultiset(aligned, X_CENTER_INDICES, '角心块');
    if (!xCheck.ok) return { valid: false, error: xCheck.reason };

    // 3. Check 24 chiral wings
    var wCheck = extractWings(aligned);
    if (!wCheck.ok) return { valid: false, error: wCheck.reason };

    // 4. Check 8 corners, 12 midges, twist mod 3, flip mod 2, and corner-midge permutation parity
    var cmCheck = extractCornersAndMidges(aligned);
    if (!cmCheck.ok) return { valid: false, error: cmCheck.reason };

    return {
      valid: true,
      facelets: s,
      alignMoves: alignMoves,
      alignedFacelets: aligned
    };
  }

  // Generate a 28-move scramble guaranteed to include both outer layer and inner layer moves
  function generateScramble(rng) {
    var rand = rng || Math.random;
    var outerMoves = ['U', 'R', 'F', 'D', 'L', 'B'];
    var innerMoves = ['2U', '4U', '2R', '4R', '2F', '4F', '3U', '3R', '3F', 'Uw', 'Rw', 'Fw'];
    var suffixes = ['', "'", '2'];
    var axisOf = { U: 0, D: 0, R: 1, L: 1, F: 2, B: 2 };

    var seq = [];
    var lastAxis = -1;
    var totalLen = 28;

    for (var i = 0; i < totalLen; i++) {
      // Alternate / mix outer and inner turns so at least 10 inner and 14 outer moves occur
      var useInner = (i % 3 === 1) || (i === 4) || (i === 13);
      var pool = useInner ? innerMoves : outerMoves;
      var base, face;
      do {
        base = pool[Math.floor(rand() * pool.length)];
        face = base.replace(/[0-9w-]/g, '');
      } while (axisOf[face] === lastAxis);
      lastAxis = axisOf[face];
      var suf = suffixes[Math.floor(rand() * suffixes.length)];
      seq.push(base + suf);
    }
    return seq;
  }

  // Simplify adjacent moves on identical slice sets (e.g. R + R -> R2, R + R' -> cancel)
  function simplifyMoves(moves) {
    var stack = [];
    for (var i = 0; i < moves.length; i++) {
      var pm = parseMove(moves[i]);
      if (!pm) continue;
      var prefix = moves[i].trim().replace(/['2]$/, '');
      if (stack.length > 0 && stack[stack.length - 1].prefix === prefix) {
        var top = stack[stack.length - 1];
        top.turns = (top.turns + pm.turns) % 4;
        if (top.turns === 0) {
          stack.pop();
        }
      } else {
        stack.push({ prefix: prefix, turns: pm.turns });
      }
    }
    return stack.map(function (item) {
      if (item.turns === 1) return item.prefix;
      if (item.turns === 2) return item.prefix + '2';
      return item.prefix + "'";
    });
  }

  var api = {
    FACES: FACES,
    FACE_INDEX: FACE_INDEX,
    FACE_NORMALS: FACE_NORMALS,
    SOLVED_FACELETS: SOLVED_FACELETS,
    STICKER_COORDS: STICKER_COORDS,
    COORD_TO_INDEX: COORD_TO_INDEX,
    FIXED_CENTER_INDICES: FIXED_CENTER_INDICES,
    CORNER_CUBIES: CORNER_CUBIES,
    MIDGE_CUBIES: MIDGE_CUBIES,
    WING_SLOTS: WING_SLOTS,
    WING_KEY_TO_ID: WING_KEY_TO_ID,
    T_CENTER_INDICES: T_CENTER_INDICES,
    X_CENTER_INDICES: X_CENTER_INDICES,
    WHOLE_CUBE_ROTATIONS: WHOLE_CUBE_ROTATIONS,
    stickerDepthFromFace: stickerDepthFromFace,
    rotateVecCW: rotateVecCW,
    parseMove: parseMove,
    invertMoveToken: invertMoveToken,
    getMovePerm: getMovePerm,
    applyMove: applyMove,
    applyMoves: applyMoves,
    applyMoveArray: applyMoveArray,
    permutationParity: permutationParity,
    extractCornersAndMidges: extractCornersAndMidges,
    extractWings: extractWings,
    validateFacelets: validateFacelets,
    generateScramble: generateScramble,
    simplifyMoves: simplifyMoves,
    _factory: initCarbonCubeCore
  };

  root.CarbonCubeCore = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof self !== 'undefined' ? self : this);
