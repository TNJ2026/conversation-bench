(function initCarbonCubeSolver(root) {
  'use strict';

  var Core = root.CarbonCubeCore || (typeof require === 'function' ? require('./cube-core.js') : null);
  if (!Core) {
    throw new Error('CarbonCubeCore must be loaded before CarbonCubeSolver');
  }

  var FACES = Core.FACES;
  var FACE_INDEX = Core.FACE_INDEX;
  var FACE_NORMALS = Core.FACE_NORMALS;
  var SOLVED = Core.SOLVED_FACELETS;

  // ==================== 1. SYMMETRY TRANSFORM OF MOVE TOKENS ====================

  function vecKey(v) {
    return v[0] + ',' + v[1] + ',' + v[2];
  }

  var NORMAL_TO_FACE = Object.create(null);
  for (var fi = 0; fi < 6; fi++) {
    var fn = FACES[fi];
    NORMAL_TO_FACE[vecKey(FACE_NORMALS[fn])] = fn;
  }

  // Generate all 24 proper 3D rotation matrices (3x3 orthogonal with det = +1)
  var ROTATION_MATRICES_24 = (function () {
    var mats = [];
    var perms = [
      [0, 1, 2], [0, 2, 1], [1, 0, 2],
      [1, 2, 0], [2, 0, 1], [2, 1, 0]
    ];
    var permSign = [1, -1, -1, 1, 1, -1];
    for (var p = 0; p < 6; p++) {
      var pm = perms[p];
      for (var sx = -1; sx <= 1; sx += 2) {
        for (var sy = -1; sy <= 1; sy += 2) {
          for (var sz = -1; sz <= 1; sz += 2) {
            if (permSign[p] * sx * sy * sz === 1) {
              var m = [
                [0, 0, 0],
                [0, 0, 0],
                [0, 0, 0]
              ];
              m[0][pm[0]] = sx;
              m[1][pm[1]] = sy;
              m[2][pm[2]] = sz;
              mats.push(m);
            }
          }
        }
      }
    }
    return mats;
  })();

  function applyMat(m, v) {
    return [
      m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
      m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
      m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]
    ];
  }

  // Transform a move token by a 3D rotation matrix m (det=+1) and optional X-mirror (det=-1 flips CW<->CCW)
  function transformMoveToken(token, rotMat, mirrorX) {
    var pm = Core.parseMove(token);
    var n = FACE_NORMALS[pm.face];
    var rn = applyMat(rotMat, n);
    var turns = pm.turns;
    if (mirrorX) {
      rn = [-rn[0], rn[1], rn[2]];
      if (turns === 1) turns = 3;
      else if (turns === 3) turns = 1;
    }
    var newFace = NORMAL_TO_FACE[vecKey(rn)];
    var prefix;
    if (pm.minLayer === 1 && pm.maxLayer === 1) {
      prefix = newFace;
    } else if (pm.minLayer === 1 && pm.maxLayer === 2) {
      prefix = newFace + 'w';
    } else if (pm.minLayer === 1) {
      prefix = pm.maxLayer + newFace + 'w';
    } else if (pm.minLayer === pm.maxLayer) {
      prefix = pm.minLayer + newFace;
    } else {
      prefix = pm.minLayer + '-' + pm.maxLayer + newFace + 'w';
    }
    var suf = turns === 1 ? '' : turns === 2 ? '2' : "'";
    return prefix + suf;
  }

  function transformSequence(seq, rotMat, mirrorX) {
    var out = new Array(seq.length);
    for (var i = 0; i < seq.length; i++) {
      out[i] = transformMoveToken(seq[i], rotMat, mirrorX);
    }
    return out;
  }

  function invertSequence(seq) {
    var out = new Array(seq.length);
    for (var i = 0; i < seq.length; i++) {
      out[seq.length - 1 - i] = Core.invertMoveToken(seq[i]);
    }
    return out;
  }

  // ==================== 2. SELF-GENERATED PURE 3-CYCLE & PARITY TABLES ====================

  var TABLES = null;

  function ensureTables() {
    if (TABLES) return TABLES;

    var outerMoves18 = [
      'U', "U'", 'U2', 'R', "R'", 'R2', 'F', "F'", 'F2',
      'D', "D'", 'D2', 'L', "L'", 'L2', 'B', "B'", 'B2'
    ];
    var centerSetups = outerMoves18.concat(['2U', "2U'", '2R', "2R'", '2F', "2F'"]);

    // Trace sticker permutation of a move sequence on 0..149:
    // newPos[dst] = oldPos[src]
    function seqStickerPerm(seq) {
      var arr = new Int16Array(150);
      var tmp = new Int16Array(150);
      for (var i = 0; i < 150; i++) arr[i] = i;
      for (var m = 0; m < seq.length; m++) {
        var p = Core.getMovePerm(seq[m]);
        for (var k = 0; k < 150; k++) tmp[k] = arr[p[k]];
        var swap = arr; arr = tmp; tmp = swap;
      }
      return arr;
    }

    // Build pure 3-cycle library for a 24-element sticker orbit (T-centers or X-centers)
    // A 3-cycle entry has { a, b, c, moves } meaning:
    // newOrbit[b] = oldOrbit[a], newOrbit[c] = oldOrbit[b], newOrbit[a] = oldOrbit[c] (a -> b -> c -> a)!
    function buildCenter3Cycles(baseAlgs, orbitIndices) {
      var globalToLocal = new Int16Array(150);
      for (var i = 0; i < 150; i++) globalToLocal[i] = -1;
      for (var j = 0; j < 24; j++) globalToLocal[orbitIndices[j]] = j;

      var byKey = Object.create(null);

      function registerSeq(rawMoves) {
        var moves = Core.simplifyMoves(rawMoves);
        var perm = seqStickerPerm(moves);
        var moved = [];
        for (var g = 0; g < 150; g++) {
          if (perm[g] !== g) {
            var loc = globalToLocal[g];
            if (loc < 0) return;
            moved.push(loc);
          }
        }
        if (moved.length !== 3) return;
        var a = moved[0];
        var b = -1, c = -1;
        for (var idx = 0; idx < 3; idx++) {
          var cand = moved[idx];
          if (perm[orbitIndices[cand]] === orbitIndices[a]) {
            b = cand;
            break;
          }
        }
        for (var idx2 = 0; idx2 < 3; idx2++) {
          var cand2 = moved[idx2];
          if (cand2 !== a && cand2 !== b) c = cand2;
        }
        if (b < 0 || c < 0) return;

        var x = a, y = b, z = c;
        if (b < x && b < c) { x = b; y = c; z = a; }
        else if (c < x && c < b) { x = c; y = a; z = b; }
        var key = x + ',' + y + ',' + z;
        if (!byKey[key] || moves.length < byKey[key].moves.length) {
          byKey[key] = { a: x, b: y, c: z, moves: moves };
        }
      }

      var symVariants = [];
      for (var bi = 0; bi < baseAlgs.length; bi++) {
        var baseAlg = baseAlgs[bi];
        for (var r = 0; r < 24; r++) {
          for (var mir = 0; mir < 2; mir++) {
            var v = transformSequence(baseAlg, ROTATION_MATRICES_24[r], mir === 1);
            symVariants.push(v);
            registerSeq(v);
            registerSeq(invertSequence(v));
          }
        }
      }

      for (var sv = 0; sv < symVariants.length; sv++) {
        var base = symVariants[sv];
        for (var si = 0; si < centerSetups.length; si++) {
          var s = centerSetups[si];
          var sInv = Core.invertMoveToken(s);
          registerSeq([s].concat(base, [sInv]));
        }
      }

      return Object.keys(byKey).map(function (k) { return byKey[k]; });
    }

    // Build pure 3-cycle library for 24 Wing slots!
    function buildWing3Cycles(baseAlg) {
      var wingFirstGlobal = new Int16Array(24);
      var globalToWingSlot = new Int16Array(150);
      for (var i = 0; i < 150; i++) globalToWingSlot[i] = -1;
      for (var w = 0; w < 24; w++) {
        var g0 = Core.WING_SLOTS[w].indices[0];
        wingFirstGlobal[w] = g0;
        globalToWingSlot[g0] = w;
        globalToWingSlot[Core.WING_SLOTS[w].indices[1]] = w;
      }

      var byKey = Object.create(null);

      function registerWingSeq(rawMoves) {
        var moves = Core.simplifyMoves(rawMoves);
        var perm = seqStickerPerm(moves);
        var movedSlots = [];
        for (var w = 0; w < 24; w++) {
          var g = wingFirstGlobal[w];
          if (perm[g] !== g) {
            movedSlots.push(w);
          }
        }
        if (movedSlots.length !== 3) return;
        var totalMovedStickers = 0;
        for (var sIdx = 0; sIdx < 150; sIdx++) {
          if (perm[sIdx] !== sIdx) totalMovedStickers++;
        }
        if (totalMovedStickers !== 6) return;

        var a = movedSlots[0];
        var b = -1, c = -1;
        for (var i1 = 0; i1 < 3; i1++) {
          var cand = movedSlots[i1];
          if (perm[wingFirstGlobal[cand]] === wingFirstGlobal[a]) {
            b = cand;
            break;
          }
        }
        for (var i2 = 0; i2 < 3; i2++) {
          var cand2 = movedSlots[i2];
          if (cand2 !== a && cand2 !== b) c = cand2;
        }
        if (b < 0 || c < 0) return;

        var x = a, y = b, z = c;
        if (b < x && b < c) { x = b; y = c; z = a; }
        else if (c < x && c < b) { x = c; y = a; z = b; }
        var key = x + ',' + y + ',' + z;
        if (!byKey[key] || moves.length < byKey[key].moves.length) {
          byKey[key] = { a: x, b: y, c: z, moves: moves };
        }
      }

      var wingBases = [
        baseAlg,
        ['2R2', "U'", "L'", 'U', '2R2', "U'", 'L', 'U']
      ];
      var symVariants = [];
      for (var wb = 0; wb < wingBases.length; wb++) {
        for (var r = 0; r < 24; r++) {
          for (var mir = 0; mir < 2; mir++) {
            var v = transformSequence(wingBases[wb], ROTATION_MATRICES_24[r], mir === 1);
            symVariants.push(v);
            registerWingSeq(v);
            registerWingSeq(invertSequence(v));
          }
        }
      }

      for (var sv = 0; sv < symVariants.length; sv++) {
        var base = symVariants[sv];
        for (var si = 0; si < outerMoves18.length; si++) {
          var s = outerMoves18[si];
          var sInv = Core.invertMoveToken(s);
          registerWingSeq([s].concat(base, [sInv]));
        }
      }

      return Object.keys(byKey).map(function (k) { return byKey[k]; });
    }

    var baseXAlgs = [
      ["2R'", 'U', '2L', "U'", '2R', 'U', "2L'", "U'"],
      ['2R2', 'U', '2L2', "U'", '2R2', 'U', '2L2', "U'"]
    ];
    var baseTAlgs = [
      ["2R'", 'U', '3R', "U'", '2R', 'U', "3R'", "U'"],
      ['2R2', 'U', '3R2', "U'", '2R2', 'U', '3R2', "U'"]
    ];
    var baseWingAlg = ['2R', "U'", "L'", 'U', "2R'", "U'", 'L', 'U'];

    var xCycles = buildCenter3Cycles(baseXAlgs, Core.X_CENTER_INDICES);
    var tCycles = buildCenter3Cycles(baseTAlgs, Core.T_CENTER_INDICES);
    var wingCycles = buildWing3Cycles(baseWingAlg);

    // Pure Single-Edge UF Wing Parity (swaps UF- and UF+ only, fixing all other 146 stickers!)
    var ufParityAlg = ['2R2', 'B2', 'U2', '2L', 'U2', "2R'", 'U2', '2R', 'U2', 'F2', '2R', 'F2', "2L'", 'B2', '2R2'];

    // Also build all 12 single-edge parity swaps (one for each of the 12 edges!) using symmetry
    var edgeParityAlgs = (function buildEdgeParities() {
      var list = [];
      var seenPair = Object.create(null);
      for (var r = 0; r < 24; r++) {
        var alg = transformSequence(ufParityAlg, ROTATION_MATRICES_24[r], false);
        var s = Core.applyMoves(SOLVED, alg);
        var wInfo = Core.extractWings(s);
        var swapped = [];
        for (var i = 0; i < 24; i++) {
          if (wInfo.wp[i] !== i) swapped.push(i);
        }
        if (swapped.length === 2) {
          var key = swapped[0] + ',' + swapped[1];
          if (!seenPair[key]) {
            seenPair[key] = true;
            list.push({ slotA: swapped[0], slotB: swapped[1], moves: alg });
          }
        }
      }
      return list;
    })();

    // ==================== 3. TWO-PHASE 3x3x3 TABLES ====================
    var kociemba = buildTwoPhase3x3Tables();

    TABLES = {
      xCycles: xCycles,
      tCycles: tCycles,
      wingCycles: wingCycles,
      ufParityAlg: ufParityAlg,
      edgeParityAlgs: edgeParityAlgs,
      kociemba: kociemba
    };
    return TABLES;
  }

  // ==================== TWO-PHASE 3x3x3 SOLVER IMPLEMENTATION ====================

  function buildTwoPhase3x3Tables() {
    var MOVE_NAMES_18 = [
      'U', 'U2', "U'",
      'R', 'R2', "R'",
      'F', 'F2', "F'",
      'D', 'D2', "D'",
      'L', 'L2', "L'",
      'B', 'B2', "B'"
    ];

    // G1 allowed moves: U, U2, U', R2, F2, D, D2, D', L2, B2 (indices in MOVE_NAMES_18)
    var G1_MOVE_INDICES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];

    // Extract exact cubie action for each of the 18 outer moves directly from Core!
    var cubieMoves = MOVE_NAMES_18.map(function (mv) {
      var s = Core.applyMove(SOLVED, mv);
      var cm = Core.extractCornersAndMidges(s);
      return { cp: cm.cp, co: cm.co, ep: cm.ep, eo: cm.eo };
    });

    function multiplyCorners(cpA, coA, m) {
      var cpB = new Int8Array(8);
      var coB = new Int8Array(8);
      for (var i = 0; i < 8; i++) {
        var src = m.cp[i];
        cpB[i] = cpA[src];
        coB[i] = (coA[src] + m.co[i]) % 3;
      }
      return { cp: cpB, co: coB };
    }

    function multiplyEdges(epA, eoA, m) {
      var epB = new Int8Array(12);
      var eoB = new Int8Array(12);
      for (var i = 0; i < 12; i++) {
        var src = m.ep[i];
        epB[i] = epA[src];
        eoB[i] = (eoA[src] + m.eo[i]) & 1;
      }
      return { ep: epB, eo: eoB };
    }

    // Combinadic C(n, k)
    var C = [];
    for (var n = 0; n <= 12; n++) {
      C[n] = new Int32Array(6);
      C[n][0] = 1;
      for (var k = 1; k <= 5 && k <= n; k++) {
        C[n][k] = (n === k) ? 1 : (C[n - 1][k - 1] + C[n - 1][k]);
      }
    }

    // Encode/decode Twist (0..2186)
    function encodeTwist(co) {
      var v = 0;
      for (var i = 0; i < 7; i++) v = v * 3 + co[i];
      return v;
    }
    function decodeTwist(v) {
      var co = new Int8Array(8);
      var sum = 0;
      for (var i = 6; i >= 0; i--) {
        co[i] = v % 3;
        sum += co[i];
        v = (v / 3) | 0;
      }
      co[7] = (3 - (sum % 3)) % 3;
      return co;
    }

    // Encode/decode Flip (0..2047)
    function encodeFlip(eo) {
      var v = 0;
      for (var i = 0; i < 11; i++) v = (v << 1) | eo[i];
      return v;
    }
    function decodeFlip(v) {
      var eo = new Int8Array(12);
      var parity = 0;
      for (var i = 10; i >= 0; i--) {
        eo[i] = v & 1;
        parity ^= eo[i];
        v >>= 1;
      }
      eo[11] = parity;
      return eo;
    }

    // Encode/decode UD-Slice combination (edges 8..11 among 0..11 -> 0..494, solved = 494? Let's make solved = 0!)
    function encodeSliceRaw(ep) {
      var idx = 0;
      var k = 4;
      for (var i = 11; i >= 0; i--) {
        if (ep[i] >= 8) {
          idx += C[i][k];
          k--;
        }
      }
      return idx;
    }
    // Note: in solved state, ep[8..11] = 8..11 -> C[11][4]+C[10][3]+C[9][2]+C[8][1] = 330+120+36+8 = 494!
    // Map raw -> 494 - raw so solved state has sliceCoord === 0!
    function encodeSlice(ep) {
      return 494 - encodeSliceRaw(ep);
    }
    function decodeSlice(coord) {
      var raw = 494 - coord;
      var ep = new Int8Array(12);
      for (var z = 0; z < 12; z++) ep[z] = -1;
      var k = 4;
      var sliceVal = 11;
      var otherVal = 7;
      for (var i = 11; i >= 0; i--) {
        if (k > 0 && raw >= C[i][k]) {
          raw -= C[i][k];
          k--;
          ep[i] = sliceVal--;
        } else {
          ep[i] = otherVal--;
        }
      }
      return ep;
    }

    // Lehmer rank/unrank for permutations of size N (N = 8 -> 40320, N = 4 -> 24)
    var FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

    function encodePerm(arr, n) {
      var idx = 0;
      for (var i = 0; i < n; i++) {
        var smaller = 0;
        for (var j = i + 1; j < n; j++) {
          if (arr[j] < arr[i]) smaller++;
        }
        idx += smaller * FACT[n - 1 - i];
      }
      return idx;
    }

    function decodePerm(idx, n) {
      var avail = [];
      for (var k = 0; k < n; k++) avail.push(k);
      var out = new Int8Array(n);
      for (var i = 0; i < n; i++) {
        var f = FACT[n - 1 - i];
        var q = (idx / f) | 0;
        idx = idx % f;
        out[i] = avail[q];
        avail.splice(q, 1);
      }
      return out;
    }

    // Phase 1 move tables
    var N_TWIST = 2187;
    var N_FLIP = 2048;
    var N_SLICE = 495;

    var twistMove = new Int16Array(N_TWIST * 18);
    var dummyCp = new Int8Array([0, 1, 2, 3, 4, 5, 6, 7]);
    for (var t = 0; t < N_TWIST; t++) {
      var co = decodeTwist(t);
      for (var m = 0; m < 18; m++) {
        var resC = multiplyCorners(dummyCp, co, cubieMoves[m]);
        twistMove[t * 18 + m] = encodeTwist(resC.co);
      }
    }

    var flipMove = new Int16Array(N_FLIP * 18);
    var dummyEp = new Int8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    for (var f = 0; f < N_FLIP; f++) {
      var eo = decodeFlip(f);
      for (var m2 = 0; m2 < 18; m2++) {
        var resE = multiplyEdges(dummyEp, eo, cubieMoves[m2]);
        flipMove[f * 18 + m2] = encodeFlip(resE.eo);
      }
    }

    var sliceMove = new Int16Array(N_SLICE * 18);
    var zeroEo = new Int8Array(12);
    for (var s = 0; s < N_SLICE; s++) {
      var ep = decodeSlice(s);
      for (var m3 = 0; m3 < 18; m3++) {
        var resS = multiplyEdges(ep, zeroEo, cubieMoves[m3]);
        sliceMove[s * 18 + m3] = encodeSlice(resS.ep);
      }
    }

    // Phase 1 BFS Pruning tables
    function buildPruneTableP1(sizeA, moveTableA) {
      var total = sizeA * N_SLICE;
      var dist = new Int8Array(total);
      dist.fill(-1);
      var queue = new Int32Array(total);
      var head = 0, tail = 0;
      dist[0] = 0;
      queue[tail++] = 0;

      while (head < tail) {
        var cur = queue[head++];
        var d = dist[cur];
        var a = (cur / N_SLICE) | 0;
        var sl = cur % N_SLICE;
        var baseA = a * 18;
        var baseS = sl * 18;
        for (var mv = 0; mv < 18; mv++) {
          var na = moveTableA[baseA + mv];
          var ns = sliceMove[baseS + mv];
          var nxt = na * N_SLICE + ns;
          if (dist[nxt] === -1) {
            dist[nxt] = d + 1;
            queue[tail++] = nxt;
          }
        }
      }
      return dist;
    }

    var pruneTwistSlice = buildPruneTableP1(N_TWIST, twistMove);
    var pruneFlipSlice = buildPruneTableP1(N_FLIP, flipMove);

    // Phase 2 move tables (10 moves in G1)
    var N_PERM8 = 40320;
    var N_PERM4 = 24;

    var cpMove = new Int32Array(N_PERM8 * 10);
    var zeroCo = new Int8Array(8);
    for (var p = 0; p < N_PERM8; p++) {
      var cpArr = decodePerm(p, 8);
      for (var gm = 0; gm < 10; gm++) {
        var mvObj = cubieMoves[G1_MOVE_INDICES[gm]];
        var rc = multiplyCorners(cpArr, zeroCo, mvObj);
        cpMove[p * 10 + gm] = encodePerm(rc.cp, 8);
      }
    }

    var udepMove = new Int32Array(N_PERM8 * 10);
    for (var up = 0; up < N_PERM8; up++) {
      var udArr = decodePerm(up, 8);
      var fullEp = new Int8Array(12);
      for (var ii = 0; ii < 8; ii++) fullEp[ii] = udArr[ii];
      fullEp[8] = 8; fullEp[9] = 9; fullEp[10] = 10; fullEp[11] = 11;
      for (var gm2 = 0; gm2 < 10; gm2++) {
        var mvObj2 = cubieMoves[G1_MOVE_INDICES[gm2]];
        var re = multiplyEdges(fullEp, zeroEo, mvObj2);
        udepMove[up * 10 + gm2] = encodePerm(re.ep, 8);
      }
    }

    var sepMove = new Int16Array(N_PERM4 * 10);
    for (var sp = 0; sp < N_PERM4; sp++) {
      var sArr = decodePerm(sp, 4);
      var fullEpS = new Int8Array([0, 1, 2, 3, 4, 5, 6, 7, 8 + sArr[0], 8 + sArr[1], 8 + sArr[2], 8 + sArr[3]]);
      for (var gm3 = 0; gm3 < 10; gm3++) {
        var mvObj3 = cubieMoves[G1_MOVE_INDICES[gm3]];
        var reS = multiplyEdges(fullEpS, zeroEo, mvObj3);
        var sub = new Int8Array([reS.ep[8] - 8, reS.ep[9] - 8, reS.ep[10] - 8, reS.ep[11] - 8]);
        sepMove[sp * 10 + gm3] = encodePerm(sub, 4);
      }
    }

    function buildPruneTableP2(moveTable8) {
      var total = N_PERM8 * N_PERM4;
      var dist = new Int8Array(total);
      dist.fill(-1);
      var queue = new Int32Array(total);
      var head = 0, tail = 0;
      dist[0] = 0;
      queue[tail++] = 0;

      while (head < tail) {
        var cur = queue[head++];
        var d = dist[cur];
        var p8 = (cur / N_PERM4) | 0;
        var p4 = cur % N_PERM4;
        var base8 = p8 * 10;
        var base4 = p4 * 10;
        for (var gm = 0; gm < 10; gm++) {
          var np8 = moveTable8[base8 + gm];
          var np4 = sepMove[base4 + gm];
          var nxt = np8 * N_PERM4 + np4;
          if (dist[nxt] === -1) {
            dist[nxt] = d + 1;
            queue[tail++] = nxt;
          }
        }
      }
      return dist;
    }

    var pruneCpSep = buildPruneTableP2(cpMove);
    var pruneUdepSep = buildPruneTableP2(udepMove);

    var G1_FACE = G1_MOVE_INDICES.map(function (idx) { return (idx / 3) | 0; });
    // Opposite face pairs on same axis: U(0)-D(3), R(1)-L(4), F(2)-B(5)
    function disallowNextFace(prevFace, nextFace) {
      if (prevFace < 0) return false;
      if (prevFace === nextFace) return true;
      // Canonical order for commuting opposite faces: require smaller face first (e.g. U before D)
      if (prevFace - nextFace === 3) return true;
      return false;
    }

    function solve3x3(facelets) {
      var cm = Core.extractCornersAndMidges(facelets);
      if (!cm.ok) throw new Error('Invalid 3x3x3 state in Stage 3: ' + cm.reason);

      var twist0 = encodeTwist(cm.co);
      var flip0 = encodeFlip(cm.eo);
      var slice0 = encodeSlice(cm.ep);

      var p1Path = [];

      function dfsP1(tw, fl, sl, depthLeft, prevFace) {
        var h1 = pruneTwistSlice[tw * N_SLICE + sl];
        var h2 = pruneFlipSlice[fl * N_SLICE + sl];
        var h = h1 > h2 ? h1 : h2;
        if (h > depthLeft) return false;
        if (depthLeft === 0) {
          return tw === 0 && fl === 0 && sl === 0;
        }
        var baseTw = tw * 18;
        var baseFl = fl * 18;
        var baseSl = sl * 18;
        for (var mv = 0; mv < 18; mv++) {
          var face = (mv / 3) | 0;
          if (disallowNextFace(prevFace, face)) continue;
          p1Path.push(mv);
          if (dfsP1(twistMove[baseTw + mv], flipMove[baseFl + mv], sliceMove[baseSl + mv], depthLeft - 1, face)) {
            return true;
          }
          p1Path.pop();
        }
        return false;
      }

      for (var maxD1 = 0; maxD1 <= 12; maxD1++) {
        p1Path.length = 0;
        if (dfsP1(twist0, flip0, slice0, maxD1, -1)) break;
      }

      var p1Moves = p1Path.map(function (mIdx) { return MOVE_NAMES_18[mIdx]; });
      var g1Facelets = Core.applyMoves(facelets, p1Moves);
      var cmG1 = Core.extractCornersAndMidges(g1Facelets);

      var cp0 = encodePerm(cmG1.cp, 8);
      var udep0 = encodePerm(cmG1.ep, 8);
      var sepSub = new Int8Array([cmG1.ep[8] - 8, cmG1.ep[9] - 8, cmG1.ep[10] - 8, cmG1.ep[11] - 8]);
      var sep0 = encodePerm(sepSub, 4);

      var p2Path = [];
      var lastP1Face = p1Path.length > 0 ? ((p1Path[p1Path.length - 1] / 3) | 0) : -1;

      function dfsP2(cp, udep, sep, depthLeft, prevFace) {
        var h1 = pruneCpSep[cp * N_PERM4 + sep];
        var h2 = pruneUdepSep[udep * N_PERM4 + sep];
        var h = h1 > h2 ? h1 : h2;
        if (h > depthLeft) return false;
        if (depthLeft === 0) {
          return cp === 0 && udep === 0 && sep === 0;
        }
        var baseCp = cp * 10;
        var baseUd = udep * 10;
        var baseSp = sep * 10;
        for (var gm = 0; gm < 10; gm++) {
          var face = G1_FACE[gm];
          if (disallowNextFace(prevFace, face)) continue;
          p2Path.push(gm);
          if (dfsP2(cpMove[baseCp + gm], udepMove[baseUd + gm], sepMove[baseSp + gm], depthLeft - 1, face)) {
            return true;
          }
          p2Path.pop();
        }
        return false;
      }

      for (var maxD2 = 0; maxD2 <= 18; maxD2++) {
        p2Path.length = 0;
        if (dfsP2(cp0, udep0, sep0, maxD2, lastP1Face)) break;
      }

      var p2Moves = p2Path.map(function (gm) { return MOVE_NAMES_18[G1_MOVE_INDICES[gm]]; });
      return Core.simplifyMoves(p1Moves.concat(p2Moves));
    }

    return { solve3x3: solve3x3 };
  }

  // ==================== 4. STAGE 1: CENTER REDUCTION (BEAM + EXACT 3-CYCLES) ====================

  function countSolvedCenters(arr) {
    var score = 0;
    for (var f = 0; f < 6; f++) {
      var target = FACES[f];
      var base = f * 4;
      for (var k = 0; k < 4; k++) {
        if (arr[Core.T_CENTER_INDICES[base + k]] === target) score++;
        if (arr[Core.X_CENTER_INDICES[base + k]] === target) score++;
      }
    }
    return score; // 0..48
  }

  function beamReduceCenters(startFacelets) {
    var arr0 = startFacelets.split('');
    var startScore = countSolvedCenters(arr0);
    // Skip beam search if centers are already mostly solved (>= 38/48) so near-solved cases stay concise!
    if (startScore >= 38) {
      return [];
    }

    var candidateMoves = [
      'U', "U'", 'U2', 'R', "R'", 'R2', 'F', "F'", 'F2',
      'D', "D'", 'D2', 'L', "L'", 'L2', 'B', "B'", 'B2',
      'Uw', "Uw'", 'Uw2', 'Rw', "Rw'", 'Rw2', 'Fw', "Fw'", 'Fw2',
      'Dw', "Dw'", 'Dw2', 'Lw', "Lw'", 'Lw2', 'Bw', "Bw'", 'Bw2'
    ];
    var perms = candidateMoves.map(Core.getMovePerm);
    var prefixes = candidateMoves.map(function (m) { return m.replace(/['2]$/, ''); });

    var BEAM_WIDTH = 36;
    var MAX_STEPS = 24;

    var bestNode = { arr: arr0, moves: [], score: startScore, lastPrefix: '' };
    var beam = [bestNode];

    for (var step = 0; step < MAX_STEPS; step++) {
      var nextPool = [];
      var seenSig = Object.create(null);

      for (var b = 0; b < beam.length; b++) {
        var node = beam[b];
        for (var m = 0; m < candidateMoves.length; m++) {
          if (prefixes[m] === node.lastPrefix) continue;
          var nxtArr = new Array(150);
          var p = perms[m];
          for (var i = 0; i < 150; i++) nxtArr[i] = node.arr[p[i]];

          // Dedup signature on the 48 movable centers
          var sig = '';
          for (var t = 0; t < 24; t++) sig += nxtArr[Core.T_CENTER_INDICES[t]];
          for (var x = 0; x < 24; x++) sig += nxtArr[Core.X_CENTER_INDICES[x]];
          if (seenSig[sig]) continue;
          seenSig[sig] = true;

          var sc = countSolvedCenters(nxtArr);
          var nxtNode = {
            arr: nxtArr,
            moves: node.moves.concat([candidateMoves[m]]),
            score: sc,
            lastPrefix: prefixes[m]
          };
          if (sc > bestNode.score) {
            bestNode = nxtNode;
          }
          nextPool.push(nxtNode);
        }
      }

      nextPool.sort(function (a, b) {
        return (b.score - a.score) || (a.moves.length - b.moves.length);
      });
      beam = nextPool.slice(0, BEAM_WIDTH);
      if (bestNode.score >= 44) break;
    }

    return bestNode.score >= startScore + 6 ? bestNode.moves : [];
  }

  // Solve all 24 stickers of one center orbit (T-centers or X-centers) to 24/24 using pure 3-cycles
  function solveCenterOrbitExact(facelets, orbitIndices, cycleCatalog) {
    var colors = new Array(24);
    var targetColors = new Array(24);
    for (var i = 0; i < 24; i++) {
      colors[i] = facelets.charAt(orbitIndices[i]);
      targetColors[i] = FACES[(i / 4) | 0];
    }

    var totalMoves = [];
    var guard = 0;

    while (guard++ < 40) {
      var misplaced = 0;
      for (var k = 0; k < 24; k++) {
        if (colors[k] !== targetColors[k]) misplaced++;
      }
      if (misplaced === 0) break;

      var bestGain = -999;
      var bestLen = 9999;
      var bestAction = null;

      for (var ci = 0; ci < cycleCatalog.length; ci++) {
        var cyc = cycleCatalog[ci];
        var a = cyc.a, b = cyc.b, c = cyc.c;

        var beforeOk =
          (colors[a] === targetColors[a] ? 1 : 0) +
          (colors[b] === targetColors[b] ? 1 : 0) +
          (colors[c] === targetColors[c] ? 1 : 0);

        // Forward: a -> b -> c -> a (new[b]=old[a], new[c]=old[b], new[a]=old[c])
        var fwdOk =
          (colors[c] === targetColors[a] ? 1 : 0) +
          (colors[a] === targetColors[b] ? 1 : 0) +
          (colors[b] === targetColors[c] ? 1 : 0);
        var fwdGain = fwdOk - beforeOk;
        if (fwdGain > bestGain || (fwdGain === bestGain && cyc.moves.length < bestLen)) {
          bestGain = fwdGain;
          bestLen = cyc.moves.length;
          bestAction = { cyc: cyc, dir: 1 };
        }

        // Inverse: a -> c -> b -> a (new[c]=old[a], new[b]=old[c], new[a]=old[b])
        var invOk =
          (colors[b] === targetColors[a] ? 1 : 0) +
          (colors[c] === targetColors[b] ? 1 : 0) +
          (colors[a] === targetColors[c] ? 1 : 0);
        var invGain = invOk - beforeOk;
        if (invGain > bestGain || (invGain === bestGain && cyc.moves.length < bestLen)) {
          bestGain = invGain;
          bestLen = cyc.moves.length;
          bestAction = { cyc: cyc, dir: -1 };
        }
      }

      if (!bestAction || bestGain <= 0) {
        // 2-step lookahead across both directions (+1 and -1)
        function applyCycDir(arr, cy, dir) {
          var cp = arr.slice();
          if (dir === 1) {
            cp[cy.b] = arr[cy.a]; cp[cy.c] = arr[cy.b]; cp[cy.a] = arr[cy.c];
          } else {
            cp[cy.c] = arr[cy.a]; cp[cy.b] = arr[cy.c]; cp[cy.a] = arr[cy.b];
          }
          return cp;
        }
        var found2 = false;
        outer2:
        for (var c1 = 0; c1 < cycleCatalog.length; c1++) {
          var cy1 = cycleCatalog[c1];
          if (colors[cy1.a] === targetColors[cy1.a] && colors[cy1.b] === targetColors[cy1.b] && colors[cy1.c] === targetColors[cy1.c]) continue;
          for (var d1 = -1; d1 <= 1; d1 += 2) {
            var tmp = applyCycDir(colors, cy1, d1);
            for (var c2 = 0; c2 < cycleCatalog.length; c2++) {
              var cy2 = cycleCatalog[c2];
              for (var d2 = -1; d2 <= 1; d2 += 2) {
                var tmp2 = applyCycDir(tmp, cy2, d2);
                var nowMis = 0;
                for (var z = 0; z < 24; z++) if (tmp2[z] !== targetColors[z]) nowMis++;
                if (nowMis < misplaced) {
                  colors = tmp2;
                  totalMoves.push.apply(totalMoves, d1 === 1 ? cy1.moves : invertSequence(cy1.moves));
                  totalMoves.push.apply(totalMoves, d2 === 1 ? cy2.moves : invertSequence(cy2.moves));
                  found2 = true;
                  break outer2;
                }
              }
            }
          }
        }
        if (!found2) {
          throw new Error('Center 3-cycle solver stalled at misplaced=' + misplaced);
        }
        continue;
      }

      var act = bestAction.cyc;
      var ca = colors[act.a], cb = colors[act.b], cc = colors[act.c];
      if (bestAction.dir === 1) {
        colors[act.b] = ca; colors[act.c] = cb; colors[act.a] = cc;
        totalMoves.push.apply(totalMoves, act.moves);
      } else {
        colors[act.c] = ca; colors[act.b] = cc; colors[act.a] = cb;
        totalMoves.push.apply(totalMoves, invertSequence(act.moves));
      }
    }

    return totalMoves;
  }

  // ==================== 5. STAGE 2: WING PAIRING + PARITY ====================

  // Compute the desired wing ID (0..23) for each of the 24 wing slots so every wing matches its current edge's midge!
  function computeTargetWingArray(facelets) {
    // Map each of the 12 edges (in WING_SLOTS edgeGroup 0..11) to its midge's current two facelet colors!
    // Wait: how do we know which wing ID belongs in wing slot w so the 3-edge (wing-, midge, wing+) is paired?
    // Look at the geometry of any wing slot w:
    // Slot w has two sticker indices [idx0, idx1] lying on two faces F0 and F1!
    // Find the midge on that SAME physical edge (the midge that has stickers on faces F0 and F1!).
    // What color does that midge CURRENTLY show on face F0 (say c0) and on face F1 (say c1)?
    // For the wing in slot w to match that midge side-by-side, slot w MUST show color c0 at idx0 and color c1 at idx1!
    // Therefore, the required wing ID at slot w is literally Core.WING_KEY_TO_ID[c0 + c1]!!
    var target = new Int8Array(24);
    for (var w = 0; w < 24; w++) {
      var slot = Core.WING_SLOTS[w];
      var p0 = Core.STICKER_COORDS[slot.indices[0]];
      var p1 = Core.STICKER_COORDS[slot.indices[1]];

      // Midge sticker on the same face as p0/p1 has its free coordinate (the +-1 coordinate) replaced by 0!
      var m0 = [
        Math.abs(p0[0]) === 1 ? 0 : p0[0],
        Math.abs(p0[1]) === 1 ? 0 : p0[1],
        Math.abs(p0[2]) === 1 ? 0 : p0[2]
      ];
      var m1 = [
        Math.abs(p1[0]) === 1 ? 0 : p1[0],
        Math.abs(p1[1]) === 1 ? 0 : p1[1],
        Math.abs(p1[2]) === 1 ? 0 : p1[2]
      ];
      var mIdx0 = Core.COORD_TO_INDEX[m0[0] + ',' + m0[1] + ',' + m0[2]];
      var mIdx1 = Core.COORD_TO_INDEX[m1[0] + ',' + m1[1] + ',' + m1[2]];
      var wantedKey = facelets.charAt(mIdx0) + facelets.charAt(mIdx1);
      target[w] = Core.WING_KEY_TO_ID[wantedKey];
    }
    return target;
  }

  function pairAllWings(startFacelets, tables) {
    var cur = startFacelets;
    var moves = [];

    var wInfo = Core.extractWings(cur);
    var target = computeTargetWingArray(cur);

    // Check relative parity between current wings `wInfo.wp` and desired `target`
    // Since both wp and target are permutations of 0..23:
    // relative parity is odd iff parity(wp) !== parity(target)!
    var relOdd = Core.permutationParity(wInfo.wp) !== Core.permutationParity(target);

    if (relOdd) {
      // Pick the single-edge parity swap among the 12 edges that maximizes matched wings (e.g. immediately solves 2 wings if 1 edge has flipped wings!)
      var bestParityAlg = tables.ufParityAlg;
      var bestMatched = -1;

      for (var ep = 0; ep < tables.edgeParityAlgs.length; ep++) {
        var cand = tables.edgeParityAlgs[ep];
        var a = cand.slotA, b = cand.slotB;
        var matchedCount = 0;
        for (var i = 0; i < 24; i++) {
          var val = (i === a) ? wInfo.wp[b] : (i === b) ? wInfo.wp[a] : wInfo.wp[i];
          if (val === target[i]) matchedCount++;
        }
        if (matchedCount > bestMatched) {
          bestMatched = matchedCount;
          bestParityAlg = cand.moves;
        }
      }

      cur = Core.applyMoves(cur, bestParityAlg);
      moves.push.apply(moves, bestParityAlg);
      wInfo = Core.extractWings(cur);
      target = computeTargetWingArray(cur);
    }

    // Now wp and target have IDENTICAL permutation parity -> wp * target^-1 is an EVEN permutation in A_24!
    // Solve to wp[i] === target[i] for all i in 0..23 using pure 8-10 move wing 3-cycles!
    var wp = Array.from(wInfo.wp);
    var wingCycles = tables.wingCycles;
    var guard = 0;

    while (guard++ < 40) {
      var unsolved = 0;
      for (var k = 0; k < 24; k++) {
        if (wp[k] !== target[k]) unsolved++;
      }
      if (unsolved === 0) break;

      var bestGain = -999;
      var bestLen = 9999;
      var bestAct = null;

      for (var ci = 0; ci < wingCycles.length; ci++) {
        var cyc = wingCycles[ci];
        var a2 = cyc.a, b2 = cyc.b, c2 = cyc.c;

        var before =
          (wp[a2] === target[a2] ? 1 : 0) +
          (wp[b2] === target[b2] ? 1 : 0) +
          (wp[c2] === target[c2] ? 1 : 0);

        // Forward: a -> b -> c -> a
        var fwd =
          (wp[c2] === target[a2] ? 1 : 0) +
          (wp[a2] === target[b2] ? 1 : 0) +
          (wp[b2] === target[c2] ? 1 : 0);
        var fg = fwd - before;
        if (fg > bestGain || (fg === bestGain && cyc.moves.length < bestLen)) {
          bestGain = fg;
          bestLen = cyc.moves.length;
          bestAct = { cyc: cyc, dir: 1 };
        }

        // Inverse: a -> c -> b -> a
        var inv =
          (wp[b2] === target[a2] ? 1 : 0) +
          (wp[c2] === target[b2] ? 1 : 0) +
          (wp[a2] === target[c2] ? 1 : 0);
        var ig = inv - before;
        if (ig > bestGain || (ig === bestGain && cyc.moves.length < bestLen)) {
          bestGain = ig;
          bestLen = cyc.moves.length;
          bestAct = { cyc: cyc, dir: -1 };
        }
      }

      if (!bestAct || bestGain <= 0) {
        function applyWingDir(arr, cy, dir) {
          var cp = arr.slice();
          if (dir === 1) {
            cp[cy.b] = arr[cy.a]; cp[cy.c] = arr[cy.b]; cp[cy.a] = arr[cy.c];
          } else {
            cp[cy.c] = arr[cy.a]; cp[cy.b] = arr[cy.c]; cp[cy.a] = arr[cy.b];
          }
          return cp;
        }
        var foundTwo = false;
        search2:
        for (var i1 = 0; i1 < wingCycles.length; i1++) {
          var c1 = wingCycles[i1];
          if (wp[c1.a] === target[c1.a] && wp[c1.b] === target[c1.b] && wp[c1.c] === target[c1.c]) continue;
          for (var wd1 = -1; wd1 <= 1; wd1 += 2) {
            var t1 = applyWingDir(wp, c1, wd1);
            for (var i2 = 0; i2 < wingCycles.length; i2++) {
              var c2 = wingCycles[i2];
              for (var wd2 = -1; wd2 <= 1; wd2 += 2) {
                var t2 = applyWingDir(t1, c2, wd2);
                var rem = 0;
                for (var q = 0; q < 24; q++) if (t2[q] !== target[q]) rem++;
                if (rem < unsolved) {
                  wp = t2;
                  moves.push.apply(moves, wd1 === 1 ? c1.moves : invertSequence(c1.moves));
                  moves.push.apply(moves, wd2 === 1 ? c2.moves : invertSequence(c2.moves));
                  foundTwo = true;
                  break search2;
                }
              }
            }
          }
        }
        if (!foundTwo) {
          throw new Error('Wing 3-cycle solver stalled at unsolved=' + unsolved);
        }
        continue;
      }

      var wc = bestAct.cyc;
      var wa = wp[wc.a], wb = wp[wc.b], wcc = wp[wc.c];
      if (bestAct.dir === 1) {
        wp[wc.b] = wa; wp[wc.c] = wb; wp[wc.a] = wcc;
        moves.push.apply(moves, wc.moves);
      } else {
        wp[wc.c] = wa; wp[wc.b] = wcc; wp[wc.a] = wb;
        moves.push.apply(moves, invertSequence(wc.moves));
      }
    }

    return moves;
  }

  // ==================== 6. FULL 5x5x5 SOLVE PIPELINE ====================

  function solve(rawFacelets) {
    var check = Core.validateFacelets(rawFacelets);
    if (!check.valid) {
      throw new Error(check.error);
    }

    var tables = ensureTables();
    var allMoves = [];
    var cur = check.facelets;

    // Already solved?
    if (cur === SOLVED) {
      return [];
    }

    // Stage 0: Whole-cube orientation alignment using 5Uw / 5Rw / 5Fw
    if (check.alignMoves.length > 0) {
      allMoves.push.apply(allMoves, check.alignMoves);
      cur = Core.applyMoves(cur, check.alignMoves);
    }

    if (cur === SOLVED) {
      return Core.simplifyMoves(allMoves);
    }

    // Pre-Stage 1 Optimization:
    // If centers are heavily scrambled (< 38/48 solved) AND wing parity is odd,
    // wait until after beam search to check parity; if centers are NOT solved yet and parity is odd before exact 3-cycles,
    // a single quarter inner turn `2R` fixes wing parity in 1 move before exact center 3-cycles!
    var beamMoves = beamReduceCenters(cur);
    if (beamMoves.length > 0) {
      allMoves.push.apply(allMoves, beamMoves);
      cur = Core.applyMoves(cur, beamMoves);
    }

    // If centers still have >= 8 stickers misplaced AND wing parity is currently odd, fix wing parity in 1 move (`2R`) now!
    var curScore = countSolvedCenters(cur.split(''));
    var wNow = Core.extractWings(cur);
    var tNow = computeTargetWingArray(cur);
    if (curScore <= 40 && Core.permutationParity(wNow.wp) !== Core.permutationParity(tNow)) {
      allMoves.push('2R');
      cur = Core.applyMove(cur, '2R');
    }

    // Stage 1A: Exact T-center 3-cycles -> 24/24 T-centers solved
    var tMoves = solveCenterOrbitExact(cur, Core.T_CENTER_INDICES, tables.tCycles);
    if (tMoves.length > 0) {
      allMoves.push.apply(allMoves, tMoves);
      cur = Core.applyMoves(cur, tMoves);
    }

    // Stage 1B: Exact X-center 3-cycles -> 24/24 X-centers solved
    var xMoves = solveCenterOrbitExact(cur, Core.X_CENTER_INDICES, tables.xCycles);
    if (xMoves.length > 0) {
      allMoves.push.apply(allMoves, xMoves);
      cur = Core.applyMoves(cur, xMoves);
    }

    // Stage 2: Pair all 24 wings to their 12 midges (including single-edge wing parity if centers were already solved!)
    var wingMoves = pairAllWings(cur, tables);
    if (wingMoves.length > 0) {
      allMoves.push.apply(allMoves, wingMoves);
      cur = Core.applyMoves(cur, wingMoves);
    }

    // Stage 3: Solve reduced 3x3x3 cube via self-written Two-Phase Kociemba IDA*
    if (cur !== SOLVED) {
      var moves3x3 = tables.kociemba.solve3x3(cur);
      allMoves.push.apply(allMoves, moves3x3);
      cur = Core.applyMoves(cur, moves3x3);
    }

    var simplified = Core.simplifyMoves(allMoves);
    var verified = Core.applyMoves(check.facelets, simplified);
    if (verified !== SOLVED) {
      throw new Error('Internal solver verification mismatch!');
    }

    return simplified;
  }

  var solverApi = {
    ensureTables: ensureTables,
    solve: solve,
    _factory: initCarbonCubeSolver
  };

  root.CarbonCubeSolver = solverApi;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = solverApi;
  }
})(typeof self !== 'undefined' ? self : this);
