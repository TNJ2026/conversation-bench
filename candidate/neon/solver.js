// Original 4-Phase 5x5x5 Reduction Solver:
//   Phase 0: Whole-cube alignment (5Uw/5Rw/5Fw) so fixed centers match URFDLB
//   Phase 1: All 6 centers (24 X-centers + 24 T-centers) via exact center commutators
//   Phase 2: All 12 edges via slice-flip-slice, L2E BFS, and 15-move OLL wing parity
//   Phase 3: Reduced 3x3x3 solver (Cross, D-corners, Middle edges, 2-look OLL, 2-look PLL)
(function (root) {
  'use strict';

  var Cube5 = (typeof module !== 'undefined' && module.exports)
    ? require('./cube.js')
    : root.Cube5;
  var Val = (typeof module !== 'undefined' && module.exports)
    ? require('./validator.js')
    : root.CubeValidator;

  function fIdx(face, r, c) {
    return Cube5.FACE_INDEX[face] * 25 + r * 5 + c;
  }

  // Helper state wrapper that records every move
  function SolverCtx(facelets) {
    this.state = facelets;
    this.moves = [];
  }

  SolverCtx.prototype.doMove = function (m) {
    if (!m) return;
    this.state = Cube5.applyMove(this.state, m);
    this.moves.push(m);
  };

  SolverCtx.prototype.doSeq = function (seq) {
    var arr = typeof seq === 'string' ? seq.trim().split(/\s+/) : seq;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i]) this.doMove(arr[i]);
    }
  };

  // =========================================================================
  // PHASE 1: CENTER SOLVER (24 X-centers + 24 T-centers)
  // =========================================================================
  // Precompute verified 8-move pure center-swap commutators for every pair of
  // adjacent faces (dst, src) and both orbits ('X' and 'T'), plus opposite-face
  // 8-move double-slice commutators. Each commutator swaps 1 sticker on dst
  // with 1 sticker on src while leaving ALL other 4 faces 100% untouched!

  var X_LOCAL = [6, 8, 16, 18]; // (1,1), (1,3), (3,1), (3,3)
  var T_LOCAL = [7, 11, 13, 17]; // (1,2), (2,1), (2,3), (3,2)

  var COMM_TABLE = (function buildCenterCommTable() {
    var table = Object.create(null);
    var idArr = new Array(150);
    for (var ii = 0; ii < 150; ii++) idArr[ii] = ii;

    var slices = ['2U', '3U', '2D', '2R', '3R', '2L', '2F', '3F', '2B'];
    var sliceDoubles = ['2U2', '3U2', '2D2', '2R2', '3R2', '2L2', '2F2', '3F2', '2B2'];
    var faces = Cube5.FACES;
    var faceTurns = ['', "'", '2'];

    function registerSeq(seq) {
      // Apply seq to uniquely numbered [0..149] to see the EXACT permutation!
      var cur = idArr;
      for (var k = 0; k < seq.length; k++) {
        cur = Cube5.applyMoveArray(cur, seq[k]);
      }
      var moved = [];
      for (var i = 0; i < 150; i++) {
        if (cur[i] !== i) moved.push(i);
      }
      // Must be a pure 3-cycle on 3 center stickers (2 on srcFace, 1 on dstFace)
      if (moved.length !== 3) return;

      var fCounts = Object.create(null);
      for (var m = 0; m < 3; m++) {
        var idx = moved[m];
        var loc = idx % 25;
        if (X_LOCAL.indexOf(loc) === -1 && T_LOCAL.indexOf(loc) === -1) return;
        var f = Math.floor(idx / 25);
        fCounts[f] = (fCounts[f] || 0) + 1;
      }
      var fKeys = Object.keys(fCounts);
      if (fKeys.length !== 2) return;

      var dstF, srcF;
      if (fCounts[fKeys[0]] === 1 && fCounts[fKeys[1]] === 2) {
        dstF = parseInt(fKeys[0], 10);
        srcF = parseInt(fKeys[1], 10);
      } else if (fCounts[fKeys[1]] === 1 && fCounts[fKeys[0]] === 2) {
        dstF = parseInt(fKeys[1], 10);
        srcF = parseInt(fKeys[0], 10);
      } else {
        return;
      }

      // Find the single slot on dstF (`dstIdx`), and which slot on srcF moves INTO dstIdx (`srcInIdx`)
      var dstIdx = -1;
      for (var m2 = 0; m2 < 3; m2++) {
        if (Math.floor(moved[m2] / 25) === dstF) { dstIdx = moved[m2]; break; }
      }
      var srcInIdx = cur[dstIdx]; // cur[dstIdx] is the source index that lands at dstIdx!
      if (Math.floor(srcInIdx / 25) !== srcF) return;

      var orb = X_LOCAL.indexOf(dstIdx % 25) !== -1 ? 'X' : 'T';
      var key = faces[dstF] + '>' + faces[srcF] + ':' + orb;
      if (!table[key]) {
        table[key] = { seq: seq.slice(), dstIdx: dstIdx, srcIdx: srcInIdx };
      }
    }

    // 1. Single-quarter-turn commutators [s1, f s2' f'] for adjacent faces
    for (var fi = 0; fi < 6; fi++) {
      var f = faces[fi];
      for (var a = 0; a < slices.length; a++) {
        var s1 = slices[a];
        var s1i = Cube5.invertMove(s1);
        for (var b = 0; b < slices.length; b++) {
          if (a === b) continue;
          var s2 = slices[b];
          if (s1[1] !== s2[1] && !(
            (s1[1] === 'U' && s2[1] === 'D') || (s1[1] === 'D' && s2[1] === 'U') ||
            (s1[1] === 'R' && s2[1] === 'L') || (s1[1] === 'L' && s2[1] === 'R') ||
            (s1[1] === 'F' && s2[1] === 'B') || (s1[1] === 'B' && s2[1] === 'F')
          )) continue;
          var s2i = Cube5.invertMove(s2);
          for (var ti = 0; ti < faceTurns.length; ti++) {
            var ft = f + faceTurns[ti];
            var fti = Cube5.invertMove(ft);
            registerSeq([s1, ft, s2i, fti, s1i, ft, s2, fti]);
            registerSeq([s1i, ft, s2, fti, s1, ft, s2i, fti]);
          }
        }
      }
    }

    // 2. Double-turn commutators [s1_2, f s2_2 f'] for opposite faces
    for (var fi2 = 0; fi2 < 6; fi2++) {
      var f2 = faces[fi2];
      for (var a2 = 0; a2 < sliceDoubles.length; a2++) {
        var d1 = sliceDoubles[a2];
        for (var b2 = 0; b2 < sliceDoubles.length; b2++) {
          if (a2 === b2) continue;
          var d2 = sliceDoubles[b2];
          if (d1[1] !== d2[1] && !(
            (d1[1] === 'U' && d2[1] === 'D') || (d1[1] === 'D' && d2[1] === 'U') ||
            (d1[1] === 'R' && d2[1] === 'L') || (d1[1] === 'L' && d2[1] === 'R') ||
            (d1[1] === 'F' && d2[1] === 'B') || (d1[1] === 'B' && d2[1] === 'F')
          )) continue;
          for (var ti2 = 0; ti2 < faceTurns.length; ti2++) {
            var ft2 = f2 + faceTurns[ti2];
            var fti2 = Cube5.invertMove(ft2);
            registerSeq([d1, ft2, d2, fti2, d1, ft2, d2, fti2]);
          }
        }
      }
    }

    return table;
  })();

  // Rotate `face` (0..3 quarter turns) so that a sticker satisfying `pred(color)` lands at `targetIdx`
  function alignFaceSlot(ctx, face, targetIdx, pred) {
    var turns = ['', face, face + '2', face + "'"];
    for (var i = 0; i < 4; i++) {
      var testState = turns[i] ? Cube5.applyMove(ctx.state, turns[i]) : ctx.state;
      if (pred(testState[targetIdx])) {
        if (turns[i]) ctx.doMove(turns[i]);
        return true;
      }
    }
    return false;
  }

  function solveCenters(ctx) {
    // Solve faces strictly in order: U, D, B, L, F (R is automatically solved when F finishes).
    // Each commutator touches ONLY 1 slot on dst and 2 slots on a later unsolved face src,
    // so previously solved faces & previously solved stickers on dst are NEVER disturbed!
    var solveOrder = ['U', 'D', 'B', 'L', 'F', 'R'];
    var orbits = [
      { name: 'X', locals: X_LOCAL },
      { name: 'T', locals: T_LOCAL }
    ];

    for (var oi = 0; oi < orbits.length; oi++) {
      var orb = orbits[oi];
      for (var di = 0; di < 5; di++) {
        var dst = solveOrder[di];
        var dstBase = Cube5.FACE_INDEX[dst] * 25;

        for (var guard = 0; guard < 8; guard++) {
          // Check if dst still has any non-dst sticker in this orbit
          var needsMore = false;
          for (var l = 0; l < 4; l++) {
            if (ctx.state[dstBase + orb.locals[l]] !== dst) { needsMore = true; break; }
          }
          if (!needsMore) break;

          // Find a later face `src` holding a `dst`-colored sticker in this orbit
          var src = null;
          for (var si = di + 1; si < 6 && !src; si++) {
            var candFace = solveOrder[si];
            var candBase = Cube5.FACE_INDEX[candFace] * 25;
            for (var l2 = 0; l2 < 4; l2++) {
              if (ctx.state[candBase + orb.locals[l2]] === dst) {
                src = candFace;
                break;
              }
            }
          }
          if (!src) break;

          var entry = COMM_TABLE[dst + '>' + src + ':' + orb.name];
          if (!entry) {
            throw new Error('Missing center commutator for ' + dst + '>' + src + ':' + orb.name);
          }

          // Align a non-dst sticker to dst's single slot, and a dst-colored sticker to src's incoming slot
          alignFaceSlot(ctx, dst, entry.dstIdx, function (c) { return c !== dst; });
          alignFaceSlot(ctx, src, entry.srcIdx, function (c) { return c === dst; });
          ctx.doSeq(entry.seq);
        }
      }
    }
  }

  // =========================================================================
  // PHASE 2: EDGE PAIRING (12 EDGES = 12 MIDGES + 24 WINGS)
  // =========================================================================
  // Each of the 12 edges has:
  //   name, midge: [iA, iB], w1: [iA, iB], w2: [iA, iB]
  // where iA is on face A and iB is on face B, consistent across all 3 pieces of that edge!
  var EDGES = [
    // Belt edges (E-slice): w1 is top (2U), w2 is bottom (2D)
    { name: 'FL', m: [fIdx('F',2,0), fIdx('L',2,4)], w1: [fIdx('F',1,0), fIdx('L',1,4)], w2: [fIdx('F',3,0), fIdx('L',3,4)] },
    { name: 'FR', m: [fIdx('F',2,4), fIdx('R',2,0)], w1: [fIdx('F',1,4), fIdx('R',1,0)], w2: [fIdx('F',3,4), fIdx('R',3,0)] },
    { name: 'BR', m: [fIdx('B',2,0), fIdx('R',2,4)], w1: [fIdx('B',1,0), fIdx('R',1,4)], w2: [fIdx('B',3,0), fIdx('R',3,4)] },
    { name: 'BL', m: [fIdx('B',2,4), fIdx('L',2,0)], w1: [fIdx('B',1,4), fIdx('L',1,0)], w2: [fIdx('B',3,4), fIdx('L',3,0)] },
    // U-layer edges
    { name: 'UF', m: [fIdx('U',4,2), fIdx('F',0,2)], w1: [fIdx('U',4,1), fIdx('F',0,1)], w2: [fIdx('U',4,3), fIdx('F',0,3)] },
    { name: 'UR', m: [fIdx('U',2,4), fIdx('R',0,2)], w1: [fIdx('U',3,4), fIdx('R',0,1)], w2: [fIdx('U',1,4), fIdx('R',0,3)] },
    { name: 'UB', m: [fIdx('U',0,2), fIdx('B',0,2)], w1: [fIdx('U',0,3), fIdx('B',0,1)], w2: [fIdx('U',0,1), fIdx('B',0,3)] },
    { name: 'UL', m: [fIdx('U',2,0), fIdx('L',0,2)], w1: [fIdx('U',1,0), fIdx('L',0,1)], w2: [fIdx('U',3,0), fIdx('L',0,3)] },
    // D-layer edges
    { name: 'DF', m: [fIdx('D',0,2), fIdx('F',4,2)], w1: [fIdx('D',0,1), fIdx('F',4,1)], w2: [fIdx('D',0,3), fIdx('F',4,3)] },
    { name: 'DR', m: [fIdx('D',2,4), fIdx('R',4,2)], w1: [fIdx('D',1,4), fIdx('R',4,1)], w2: [fIdx('D',3,4), fIdx('R',4,3)] },
    { name: 'DB', m: [fIdx('D',4,2), fIdx('B',4,2)], w1: [fIdx('D',4,3), fIdx('B',4,1)], w2: [fIdx('D',4,1), fIdx('B',4,3)] },
    { name: 'DL', m: [fIdx('D',2,0), fIdx('L',4,2)], w1: [fIdx('D',3,0), fIdx('L',4,1)], w2: [fIdx('D',1,0), fIdx('L',4,3)] }
  ];

  var EDGE_BY_NAME = Object.create(null);
  for (var ei = 0; ei < EDGES.length; ei++) EDGE_BY_NAME[EDGES[ei].name] = EDGES[ei];

  function wingMatchesMidge(state, edge, wSlot) {
    return state[wSlot[0]] === state[edge.m[0]] && state[wSlot[1]] === state[edge.m[1]];
  }

  function isEdgePaired(state, edge) {
    return wingMatchesMidge(state, edge, edge.w1) && wingMatchesMidge(state, edge, edge.w2);
  }

  function countUnpairedEdges(state) {
    var cnt = 0;
    for (var i = 0; i < EDGES.length; i++) {
      if (!isEdgePaired(state, EDGES[i])) cnt++;
    }
    return cnt;
  }

  function sameColorSet(a0, a1, b0, b1) {
    return (a0 === b0 && a1 === b1) || (a0 === b1 && a1 === b0);
  }

  // Outer-move recipes to bring any edge to FL
  var TO_FL = {
    FL: [],
    UL: ['L'],
    UF: ['U', 'L'],
    UR: ['U2', 'L'],
    UB: ["U'", 'L'],
    DL: ["L'"],
    DF: ['F'],
    DR: ['D2', "L'"],
    DB: ["D'", "L'"],
    BL: ['L2'],
    FR: ['F2'],
    BR: ["R'", 'U2', 'L']
  };

  // Outer-move recipes to bring any edge (except FL) to FR WITHOUT disturbing FL
  var TO_FR_KEEP_FL = {
    FR: [],
    UR: ["R'"],
    UF: ["U'", "R'"],
    UL: ['U2', "R'"],
    UB: ['U', "R'"],
    DR: ['R'],
    DF: ['D', 'R'],
    DL: ['D2', 'R'],
    DB: ["D'", 'R'],
    BR: ['R2'],
    BL: ["B'", 'U', "R'"]
  };

  // Outer-move recipes to bring any edge (except FL and FR) to UF WITHOUT disturbing FL or FR
  var TO_UF_KEEP_FL_FR = {
    UF: [],
    UR: ['U'],
    UB: ['U2'],
    UL: ["U'"],
    DB: ['B2', 'U2'],
    DF: ['D2', 'B2', 'U2'],
    DR: ['D', 'B2', 'U2'],
    DL: ["D'", 'B2', 'U2'],
    BL: ["B'", 'U2'],
    BR: ['B', 'U2']
  };

  // Outer-move recipes to bring any edge (except FL and FR) to DF WITHOUT disturbing FL or FR
  var TO_DF_KEEP_FL_FR = {
    DF: [],
    DL: ['D'],
    DB: ['D2'],
    DR: ["D'"],
    UB: ['B2', 'D2'],
    UF: ['U2', 'B2', 'D2'],
    UR: ['U', 'B2', 'D2'],
    UL: ["U'", 'B2', 'D2'],
    BL: ['B', 'D2'],
    BR: ["B'", 'D2']
  };

  function countMatchedWings(state) {
    var cnt = 0;
    for (var i = 0; i < EDGES.length; i++) {
      var e = EDGES[i];
      if (wingMatchesMidge(state, e, e.w1)) cnt++;
      if (wingMatchesMidge(state, e, e.w2)) cnt++;
    }
    return cnt;
  }

  // Bring any edge to UF (for OLL parity)
  var TO_UF = {
    UF: [],
    UR: ['U'],
    UB: ['U2'],
    UL: ["U'"],
    FR: ["F'"],
    FL: ['F'],
    DF: ['F2'],
    DR: ['R2', 'U'],
    DL: ['L2', "U'"],
    DB: ['B2', 'U2'],
    BR: ["R'", 'U'],
    BL: ['L', "U'"]
  };

  var FLIP_FR = ['R', 'U', "R'", 'F', "R'", "F'", 'R'];
  var FLIP_FL = ["L'", "U'", 'L', "F'", 'L', 'F', "L'"];
  var OLL_PARITY_UF = ["2R'", 'U2', '2L', 'F2', "2L'", 'F2', '2R2', 'U2', '2R', 'U2', "2R'", 'U2', 'F2', '2R2', 'F2'];

  // Verify L2E operators (keep all 6 centers + all 10 non-FL/FR edges intact)
  var L2E_OPS = [
    { name: 'flipFR', seq: FLIP_FR },
    { name: 'flipFL', seq: FLIP_FL },
    { name: 'cycTop', seq: ["2U'"].concat(FLIP_FR).concat(['2U']) },
    { name: 'cycBot', seq: ['2D'].concat(FLIP_FR).concat(["2D'"]) },
    { name: 'cycTopL', seq: ['2U'].concat(FLIP_FL).concat(["2U'"]) },
    { name: 'cycBotL', seq: ["2D'"].concat(FLIP_FL).concat(['2D']) }
  ];

  function solveL2E(ctx) {
    // Move the 2 remaining unpaired edges to FL and FR
    var unpaired = [];
    for (var i = 0; i < EDGES.length; i++) {
      if (!isEdgePaired(ctx.state, EDGES[i])) unpaired.push(EDGES[i].name);
    }
    if (unpaired.length === 2) {
      ctx.doSeq(TO_FL[unpaired[0]]);
      // Re-find the second unpaired edge (not FL)
      for (var j = 0; j < EDGES.length; j++) {
        if (EDGES[j].name !== 'FL' && !isEdgePaired(ctx.state, EDGES[j])) {
          ctx.doSeq(TO_FR_KEEP_FL[EDGES[j].name]);
          break;
        }
      }
    }

    // Small BFS over L2E_OPS (depth <= 4) to reach 0 unpaired edges,
    // or fallback to 1 unpaired edge (pure OLL parity on one edge!)
    var fl = EDGE_BY_NAME.FL;
    var fr = EDGE_BY_NAME.FR;

    function l2eKey(st) {
      return (
        st[fl.m[0]] + st[fl.m[1]] + st[fl.w1[0]] + st[fl.w1[1]] + st[fl.w2[0]] + st[fl.w2[1]] +
        st[fr.m[0]] + st[fr.m[1]] + st[fr.w1[0]] + st[fr.w1[1]] + st[fr.w2[0]] + st[fr.w2[1]]
      );
    }

    function scoreL2E(st) {
      var u = 0;
      if (!isEdgePaired(st, fl)) u++;
      if (!isEdgePaired(st, fr)) u++;
      return u;
    }

    if (scoreL2E(ctx.state) === 0) return;

    var visited = Object.create(null);
    visited[l2eKey(ctx.state)] = true;
    var queue = [{ state: ctx.state, ops: [] }];
    var bestOneUnpaired = null;

    while (queue.length > 0) {
      var cur = queue.shift();
      var sc = scoreL2E(cur.state);
      if (sc === 0) {
        for (var k = 0; k < cur.ops.length; k++) ctx.doSeq(L2E_OPS[cur.ops[k]].seq);
        return;
      }
      if (sc === 1 && !bestOneUnpaired) {
        // Check if the single unpaired edge has both of its own wings (pure OLL parity!)
        var rem = !isEdgePaired(cur.state, fl) ? fl : fr;
        var m0 = cur.state[rem.m[0]], m1 = cur.state[rem.m[1]];
        if (
          sameColorSet(cur.state[rem.w1[0]], cur.state[rem.w1[1]], m0, m1) &&
          sameColorSet(cur.state[rem.w2[0]], cur.state[rem.w2[1]], m0, m1)
        ) {
          bestOneUnpaired = cur.ops.slice();
        }
      }
      if (cur.ops.length >= 5) continue;

      for (var oi = 0; oi < L2E_OPS.length; oi++) {
        var nextState = Cube5.applyMoves(cur.state, L2E_OPS[oi].seq);
        var key = l2eKey(nextState);
        if (!visited[key]) {
          visited[key] = true;
          queue.push({ state: nextState, ops: cur.ops.concat([oi]) });
        }
      }
    }

    if (bestOneUnpaired) {
      for (var k2 = 0; k2 < bestOneUnpaired.length; k2++) {
        ctx.doSeq(L2E_OPS[bestOneUnpaired[k2]].seq);
      }
    }
  }

  function solveEdges(ctx) {
    var safety = 0;

    // Step 2A: Pair edges while >= 3 unpaired edges remain
    while (safety++ < 80) {
      var unpairedList = [];
      for (var i = 0; i < EDGES.length; i++) {
        if (!isEdgePaired(ctx.state, EDGES[i])) unpairedList.push(EDGES[i]);
      }
      if (unpairedList.length <= 2) break;

      // Pick an unpaired edge whose midge needs at least one wing located on ANOTHER edge
      var chosen = null;
      var targetWingEdge = null;
      var targetSlotIsW1 = true;

      for (var ui = 0; ui < unpairedList.length && !chosen; ui++) {
        var e = unpairedList[ui];
        var m0 = ctx.state[e.m[0]], m1 = ctx.state[e.m[1]];
        var needSlots = [];
        if (!wingMatchesMidge(ctx.state, e, e.w1)) needSlots.push(true);
        if (!wingMatchesMidge(ctx.state, e, e.w2)) needSlots.push(false);

        for (var si = 0; si < needSlots.length && !chosen; si++) {
          // Search all other edges for a wing matching (m0, m1)
          for (var ej = 0; ej < EDGES.length; ej++) {
            var oe = EDGES[ej];
            if (oe.name === e.name) continue;
            if (
              sameColorSet(ctx.state[oe.w1[0]], ctx.state[oe.w1[1]], m0, m1) ||
              sameColorSet(ctx.state[oe.w2[0]], ctx.state[oe.w2[1]], m0, m1)
            ) {
              chosen = e;
              targetWingEdge = oe;
              targetSlotIsW1 = needSlots[si];
              break;
            }
          }
        }
      }

      if (!chosen) {
        // Every remaining unpaired edge only has its own flipped wings (pure single-edge parity cases!)
        // Pick two of them and swap a wing via L2E op so they mix, or fix one with OLL parity!
        var pEdge = unpairedList[0];
        ctx.doSeq(TO_UF[pEdge.name]);
        ctx.doSeq(OLL_PARITY_UF);
        continue;
      }

      // 1. Move `chosen` to FL
      ctx.doSeq(TO_FL[chosen.name]);

      // 2. Find where the matching wing for FL's midge is now (excluding FL)
      var fl = EDGE_BY_NAME.FL;
      var fm0 = ctx.state[fl.m[0]], fm1 = ctx.state[fl.m[1]];
      var srcEdgeName = null;
      for (var ek = 0; ek < EDGES.length; ek++) {
        var cand = EDGES[ek];
        if (cand.name === 'FL') continue;
        if (
          (!wingMatchesMidge(ctx.state, cand, cand.w1) && sameColorSet(ctx.state[cand.w1[0]], ctx.state[cand.w1[1]], fm0, fm1)) ||
          (!wingMatchesMidge(ctx.state, cand, cand.w2) && sameColorSet(ctx.state[cand.w2[0]], ctx.state[cand.w2[1]], fm0, fm1))
        ) {
          srcEdgeName = cand.name;
          break;
        }
      }
      if (!srcEdgeName) continue;

      // Move srcEdge to FR without disturbing FL
      ctx.doSeq(TO_FR_KEEP_FL[srcEdgeName]);

      // 3. Determine which slice (2U or 2D') pairs FR's matching wing onto FL's unmatched wing slot!
      var fr = EDGE_BY_NAME.FR;
      function checkPairSlice(st) {
        // Try 2U (moves FR.w1 -> FL.w1)
        var s2U = Cube5.applyMove(st, '2U');
        if (!wingMatchesMidge(st, fl, fl.w1) && wingMatchesMidge(s2U, fl, fl.w1)) return '2U';
        // Try 2D' (moves FR.w2 -> FL.w2)
        var s2Dp = Cube5.applyMove(st, "2D'");
        if (!wingMatchesMidge(st, fl, fl.w2) && wingMatchesMidge(s2Dp, fl, fl.w2)) return "2D'";
        return null;
      }

      var sliceMove = checkPairSlice(ctx.state);
      if (!sliceMove) {
        // Flip FR in place and re-check
        ctx.doSeq(FLIP_FR);
        sliceMove = checkPairSlice(ctx.state);
      }
      if (!sliceMove) {
        // Flip FL in place and re-check
        ctx.doSeq(FLIP_FL);
        sliceMove = checkPairSlice(ctx.state);
      }
      if (!sliceMove) {
        ctx.doSeq(FLIP_FR);
        sliceMove = checkPairSlice(ctx.state);
      }
      if (!sliceMove) {
        throw new Error('Edge pairing slice alignment failed');
      }

      // 4. Strictly increase total matched wings without disturbing any solved centers!
      var curMatched = countMatchedWings(ctx.state);
      var sliceInv = Cube5.invertMove(sliceMove);
      var bestBufSeq = null;
      var bestGain = 0;

      // 4a. First try pure in-place slice-flip-slice on FL (touches ONLY FL & FR, zero buffer needed!)
      var inPlaceSeq = [sliceMove].concat(FLIP_FL).concat([sliceInv]);
      var inPlaceGain = countMatchedWings(Cube5.applyMoves(ctx.state, inPlaceSeq)) - curMatched;
      if (inPlaceGain > bestGain) {
        bestGain = inPlaceGain;
        bestBufSeq = inPlaceSeq;
      }

      // 4b. Try swapping FL with an unpaired buffer edge via UF (L' U L) or DF (L D' L')
      if (bestGain < 1) {
        for (var bi = 0; bi < EDGES.length; bi++) {
          var be = EDGES[bi];
          if (be.name === 'FL' || be.name === 'FR' || isEdgePaired(ctx.state, be)) continue;

          var candSeqs = [
            TO_UF_KEEP_FL_FR[be.name].concat([sliceMove, "L'", 'U', 'L', sliceInv]),
            TO_DF_KEEP_FL_FR[be.name].concat([sliceMove, 'L', "D'", "L'", sliceInv])
          ];
          for (var csi = 0; csi < candSeqs.length; csi++) {
            var testSt = Cube5.applyMoves(ctx.state, candSeqs[csi]);
            var gain = countMatchedWings(testSt) - curMatched;
            if (gain > bestGain) {
              bestGain = gain;
              bestBufSeq = candSeqs[csi];
            }
          }
          if (bestGain >= 1) break;
        }
      }

      // 4c. If every unpaired buffer had 1 matched wing in the opposing slot, flip one buffer edge at FR?
      // Even simpler: use L2E 1-step / 2-step op on (FL, FR) to strictly increase matched wings!
      if (!bestBufSeq) {
        for (var li = 0; li < L2E_OPS.length && !bestBufSeq; li++) {
          var s1 = Cube5.applyMoves(ctx.state, L2E_OPS[li].seq);
          if (countMatchedWings(s1) > curMatched) {
            bestBufSeq = L2E_OPS[li].seq;
            break;
          }
          for (var lj = 0; lj < L2E_OPS.length; lj++) {
            var s2 = Cube5.applyMoves(s1, L2E_OPS[lj].seq);
            if (countMatchedWings(s2) > curMatched) {
              bestBufSeq = L2E_OPS[li].seq.concat(L2E_OPS[lj].seq);
              break;
            }
          }
        }
      }

      // 4d. Final fallback: accept any buffer swap that moves a buffer edge into FL (changes state)
      if (!bestBufSeq) {
        for (var bi2 = 0; bi2 < EDGES.length; bi2++) {
          var be2 = EDGES[bi2];
          if (be2.name === 'FL' || be2.name === 'FR' || isEdgePaired(ctx.state, be2)) continue;
          // Bring buffer to FL, flip FL, put it back? No: just swap via UF so FL is paired!
          // Wait: if FL gained +1 and buffer lost -1, flipping buffer first via [FL<->buf] fixes it:
          // Actually: do [sliceMove, L', U, L, sliceInv] after flipping a buffer edge isn't needed if we just
          // replace FR's wing using a different unpaired edge; force pairing FL now!
          bestBufSeq = TO_UF_KEEP_FL_FR[be2.name].concat([sliceMove, "L'", 'U', 'L', sliceInv]);
          break;
        }
      }

      if (!bestBufSeq) break;
      ctx.doSeq(bestBufSeq);
    }

    // Step 2B: Last 2 Edges (L2E)
    if (countUnpairedEdges(ctx.state) === 2) {
      solveL2E(ctx);
      // Fallback for rare double-parity L2E (both edges individually flipped):
      // apply OLL parity to one edge, leaving 1 unpaired edge, then handle in Step 2C!
      if (countUnpairedEdges(ctx.state) === 2) {
        for (var r2 = 0; r2 < EDGES.length; r2++) {
          if (!isEdgePaired(ctx.state, EDGES[r2])) {
            ctx.doSeq(TO_UF[EDGES[r2].name]);
            ctx.doSeq(OLL_PARITY_UF);
            break;
          }
        }
        if (countUnpairedEdges(ctx.state) === 2) {
          solveL2E(ctx);
        }
      }
    }

    // Step 2C: Last-Edge OLL Wing Parity (if 1 unpaired edge remains)
    var remAfter = countUnpairedEdges(ctx.state);
    if (remAfter === 1) {
      for (var ri = 0; ri < EDGES.length; ri++) {
        if (!isEdgePaired(ctx.state, EDGES[ri])) {
          ctx.doSeq(TO_UF[EDGES[ri].name]);
          ctx.doSeq(OLL_PARITY_UF);
          break;
        }
      }
    }
  }

  // =========================================================================
  // PHASE 3: REDUCED 3x3x3 SOLVER (OUTER MOVES ONLY: U, R, F, D, L, B)
  // =========================================================================
  // Operates directly on the 5x5x5 facelets using only outer-layer moves,
  // tracking the 8 corners and 12 midges.

  function solve3x3(ctx) {
    // --- 3.1: D-Cross (4 bottom midges DF, DR, DB, DL) ---
    var crossTargets = [
      { color: 'F', midge: EDGE_BY_NAME.DF, face: 'F' },
      { color: 'R', midge: EDGE_BY_NAME.DR, face: 'R' },
      { color: 'B', midge: EDGE_BY_NAME.DB, face: 'B' },
      { color: 'L', midge: EDGE_BY_NAME.DL, face: 'L' }
    ];

    function findMidge(state, c0, c1) {
      for (var i = 0; i < EDGES.length; i++) {
        var e = EDGES[i];
        var a = state[e.m[0]], b = state[e.m[1]];
        if (a === c0 && b === c1) return { name: e.name, flipped: false };
        if (a === c1 && b === c0) return { name: e.name, flipped: true };
      }
      throw new Error('Midge not found: ' + c0 + c1);
    }

    for (var ci = 0; ci < crossTargets.length; ci++) {
      var t = crossTargets[ci];
      // Check if already solved
      if (ctx.state[t.midge.m[0]] === 'D' && ctx.state[t.midge.m[1]] === t.color) continue;

      var loc = findMidge(ctx.state, 'D', t.color);
      // If in D layer or E layer, bring to U layer without breaking already-solved cross edges
      var bringToU = {
        DF: ['F2'], DR: ['R2'], DB: ['B2'], DL: ['L2'],
        FR: ['R', 'U', "R'"],
        FL: ["L'", "U'", 'L'],
        BR: ["R'", 'U', 'R'],
        BL: ['L', "U'", "L'"]
      };
      if (bringToU[loc.name]) {
        ctx.doSeq(bringToU[loc.name]);
        loc = findMidge(ctx.state, 'D', t.color);
      }

      // Now it's in U layer: rotate U to align above target face
      var uOrder = ['UF', 'UR', 'UB', 'UL'];
      var curU = uOrder.indexOf(loc.name);
      var dstU = uOrder.indexOf('U' + t.color);
      var diff = (curU - dstU + 4) % 4;
      if (diff === 1) ctx.doMove('U');
      else if (diff === 2) ctx.doMove('U2');
      else if (diff === 3) ctx.doMove("U'");

      // Re-check orientation at U<face>
      var uEdge = EDGE_BY_NAME['U' + t.color];
      if (ctx.state[uEdge.m[0]] === 'D') {
        // D is on U -> simple F2 / R2 / B2 / L2 drops it right in!
        ctx.doMove(t.face + '2');
      } else {
        // D is on side -> insert cleanly without disturbing other D-cross edges
        var sideInsert = {
          F: ["U'", "R'", 'F', 'R'],
          R: ["U'", "B'", 'R', 'B'],
          B: ["U'", "L'", 'B', 'L'],
          L: ["U'", "F'", 'L', 'F']
        };
        ctx.doSeq(sideInsert[t.face]);
      }
    }

    // --- 3.2: D-Layer Corners (DFR, DRB, DBL, DLF) ---
    // Each corner slot has indices from Val.CORNER_SLOTS:
    // 0:URF, 1:UFL, 2:ULB, 3:UBR, 4:DFR, 5:DLF, 6:DBL, 7:DRB
    var dCorners = [
      { idx: 4, colors: 'DFR', above: 0, trigR: ['R', 'U', "R'", "U'"], pop: ['R', 'U', "R'"] },
      { idx: 7, colors: 'DRB', above: 3, trigR: ['B', 'U', "B'", "U'"], pop: ['B', 'U', "B'"] },
      { idx: 6, colors: 'DBL', above: 2, trigR: ['L', 'U', "L'", "U'"], pop: ['L', 'U', "L'"] },
      { idx: 5, colors: 'DLF', above: 1, trigR: ['F', 'U', "F'", "U'"], pop: ['F', 'U', "F'"] }
    ];

    function findCornerSlot(state, colorSet) {
      var sortedTarget = colorSet.split('').sort().join('');
      for (var i = 0; i < 8; i++) {
        var sl = Val.CORNER_SLOTS[i];
        var s = (state[sl[0]] + state[sl[1]] + state[sl[2]]).split('').sort().join('');
        if (s === sortedTarget) return i;
      }
      throw new Error('Corner not found: ' + colorSet);
    }

    function cornerSolved(state, slotIdx, expectedTriple) {
      var sl = Val.CORNER_SLOTS[slotIdx];
      return state[sl[0]] + state[sl[1]] + state[sl[2]] === expectedTriple;
    }

    var popByDSlot = {
      4: ['R', 'U', "R'"],
      7: ['B', 'U', "B'"],
      6: ['L', 'U', "L'"],
      5: ['F', 'U', "F'"]
    };
    var uCornerRing = [0, 3, 2, 1]; // URF -> UBR -> ULB -> UFL (CCW on U, so U' moves 0->3, U moves 3->0)

    for (var dci = 0; dci < dCorners.length; dci++) {
      var dc = dCorners[dci];
      if (cornerSolved(ctx.state, dc.idx, dc.colors)) continue;

      var cLoc = findCornerSlot(ctx.state, dc.colors);
      if (cLoc >= 4) {
        // Pop out to U layer
        ctx.doSeq(popByDSlot[cLoc]);
        cLoc = findCornerSlot(ctx.state, dc.colors);
      }

      // Rotate U so corner is directly above its target slot (`dc.above`)
      // Note: U moves URF(0) -> UFL(1) -> ULB(2) -> UBR(3) -> URF(0)
      var cwRing = [0, 1, 2, 3];
      var curPos = cwRing.indexOf(cLoc);
      var dstPos = cwRing.indexOf(dc.above);
      var uDiff = (dstPos - curPos + 4) % 4;
      if (uDiff === 1) ctx.doMove('U');
      else if (uDiff === 2) ctx.doMove('U2');
      else if (uDiff === 3) ctx.doMove("U'");

      // Repeat sexy trigger up to 5 times until solved
      for (var rep = 0; rep < 6; rep++) {
        if (cornerSolved(ctx.state, dc.idx, dc.colors)) break;
        ctx.doSeq(dc.trigR);
      }
    }

    // --- 3.3: Middle Layer Edges (FR, BR, BL, FL) ---
    var midEdges = [
      { name: 'FR', c0: 'F', c1: 'R', insFromUF: ['U', 'R', "U'", "R'", "U'", "F'", 'U', 'F'], insFromUR: ["U'", "F'", 'U', 'F', 'U', 'R', "U'", "R'"] },
      { name: 'BR', c0: 'B', c1: 'R', insFromUB: ["U'", "R'", 'U', 'R', 'U', 'B', "U'", "B'"], insFromUR: ['U', 'B', "U'", "B'", "U'", "R'", 'U', 'R'] },
      { name: 'BL', c0: 'B', c1: 'L', insFromUB: ['U', 'L', "U'", "L'", "U'", "B'", 'U', 'B'], insFromUL: ["U'", "B'", 'U', 'B', 'U', 'L', "U'", "L'"] },
      { name: 'FL', c0: 'F', c1: 'L', insFromUF: ["U'", "L'", 'U', 'L', 'U', 'F', "U'", "F'"], insFromUL: ['U', 'F', "U'", "F'", "U'", "L'", 'U', 'L'] }
    ];

    var popMidEdge = {
      FR: ['U', 'R', "U'", "R'", "U'", "F'", 'U', 'F'],
      BR: ['U', 'B', "U'", "B'", "U'", "R'", 'U', 'R'],
      BL: ['U', 'L', "U'", "L'", "U'", "B'", 'U', 'B'],
      FL: ['U', 'F', "U'", "F'", "U'", "L'", 'U', 'L']
    };

    var uEdgeRing = ['UF', 'UL', 'UB', 'UR']; // U moves UF -> UL -> UB -> UR

    for (var mei = 0; mei < midEdges.length; mei++) {
      var me = midEdges[mei];
      var eObj = EDGE_BY_NAME[me.name];
      if (ctx.state[eObj.m[0]] === me.c0 && ctx.state[eObj.m[1]] === me.c1) continue;

      var mLoc = findMidge(ctx.state, me.c0, me.c1);
      if (popMidEdge[mLoc.name]) {
        ctx.doSeq(popMidEdge[mLoc.name]);
        mLoc = findMidge(ctx.state, me.c0, me.c1);
      }

      // Now it's in U layer: align its side sticker with its matching center
      var curUIdx = uEdgeRing.indexOf(mLoc.name);
      var uEdgeCur = EDGE_BY_NAME[mLoc.name];
      var sideColor = ctx.state[uEdgeCur.m[1]]; // sticker on F/R/B/L
      var targetUName = 'U' + sideColor;
      var dstUIdx = uEdgeRing.indexOf(targetUName);
      var ud = (dstUIdx - curUIdx + 4) % 4;
      if (ud === 1) ctx.doMove('U');
      else if (ud === 2) ctx.doMove('U2');
      else if (ud === 3) ctx.doMove("U'");

      // Insert using the matching recipe
      var key = 'insFrom' + targetUName;
      ctx.doSeq(me[key]);
    }

    // --- 3.4: 2-Look OLL ---
    // 3.4a: Orient U edges (UF, UR, UB, UL)
    function uEdgeOriCount(st) {
      var c = 0;
      if (st[EDGE_BY_NAME.UF.m[0]] === 'U') c++;
      if (st[EDGE_BY_NAME.UR.m[0]] === 'U') c++;
      if (st[EDGE_BY_NAME.UB.m[0]] === 'U') c++;
      if (st[EDGE_BY_NAME.UL.m[0]] === 'U') c++;
      return c;
    }

    var ollEdgeGuard = 0;
    while (uEdgeOriCount(ctx.state) < 4 && ollEdgeGuard++ < 6) {
      var uf = ctx.state[EDGE_BY_NAME.UF.m[0]] === 'U';
      var ur = ctx.state[EDGE_BY_NAME.UR.m[0]] === 'U';
      var ub = ctx.state[EDGE_BY_NAME.UB.m[0]] === 'U';
      var ul = ctx.state[EDGE_BY_NAME.UL.m[0]] === 'U';
      if (!uf && !ur && !ub && !ul) {
        // Dot -> apply F R U R' U' F'
        ctx.doSeq(['F', 'R', 'U', "R'", "U'", "F'"]);
      } else if (ul && ur) {
        // Horizontal bar -> apply F R U R' U' F'
        ctx.doSeq(['F', 'R', 'U', "R'", "U'", "F'"]);
      } else if (uf && ub) {
        // Vertical bar -> U then F R U R' U' F'
        ctx.doSeq(['U', 'F', 'R', 'U', "R'", "U'", "F'"]);
      } else {
        // L-shape -> rotate so oriented edges are at UL and UB (9 & 12 o'clock), then F R U R' U' F'
        for (var rot = 0; rot < 4; rot++) {
          if (ctx.state[EDGE_BY_NAME.UL.m[0]] === 'U' && ctx.state[EDGE_BY_NAME.UB.m[0]] === 'U') break;
          ctx.doMove('U');
        }
        ctx.doSeq(['F', 'R', 'U', "R'", "U'", "F'"]);
      }
    }

    // 3.4b: Orient U corners via Sune (R U R' U R U2 R')
    var uCornerSlots = [0, 1, 2, 3]; // URF, UFL, ULB, UBR
    function uCornerOriCount(st) {
      var c = 0;
      for (var i = 0; i < 4; i++) {
        if (st[Val.CORNER_SLOTS[uCornerSlots[i]][0]] === 'U') c++;
      }
      return c;
    }

    var SUNE = ['R', 'U', "R'", 'U', 'R', 'U2', "R'"];
    var ollCornerGuard = 0;
    while (uCornerOriCount(ctx.state) < 4 && ollCornerGuard++ < 10) {
      var cnt = uCornerOriCount(ctx.state);
      if (cnt === 1) {
        // Put the 1 oriented corner at UFL (slot 1)
        for (var r1 = 0; r1 < 4; r1++) {
          if (ctx.state[Val.CORNER_SLOTS[1][0]] === 'U') break;
          ctx.doMove('U');
        }
      } else if (cnt === 0) {
        // Put a corner with U-sticker on L face at UFL (slot 1, sticker index 2 is on L!)
        for (var r0 = 0; r0 < 4; r0++) {
          if (ctx.state[Val.CORNER_SLOTS[1][2]] === 'U') break;
          ctx.doMove('U');
        }
      } else if (cnt === 2) {
        // Put a corner with U-sticker on F face at UFL (slot 1, sticker index 1 is on F!)
        for (var r2 = 0; r2 < 4; r2++) {
          if (ctx.state[Val.CORNER_SLOTS[1][1]] === 'U') break;
          ctx.doMove('U');
        }
      }
      ctx.doSeq(SUNE);
    }

    // --- 3.5: 2-Look PLL ---
    // 3.5a: Permute U corners using T-perm (swaps URF & UBR, plus UL & UR)
    var T_PERM = ['R', 'U', "R'", "U'", "R'", 'F', 'R2', "U'", "R'", "U'", 'R', 'U', "R'", "F'"];

    function hasHeadlightsAt(st, side) {
      // Returns true if the two U-layer corners on `side` have the same side color
      if (side === 'L') return st[fIdx('L', 0, 0)] === st[fIdx('L', 0, 4)];
      if (side === 'F') return st[fIdx('F', 0, 0)] === st[fIdx('F', 0, 4)];
      if (side === 'R') return st[fIdx('R', 0, 0)] === st[fIdx('R', 0, 4)];
      if (side === 'B') return st[fIdx('B', 0, 0)] === st[fIdx('B', 0, 4)];
      return false;
    }

    function cornersPermuted(st) {
      return hasHeadlightsAt(st, 'F') && hasHeadlightsAt(st, 'R') && hasHeadlightsAt(st, 'B') && hasHeadlightsAt(st, 'L');
    }

    var pllCGuard = 0;
    while (!cornersPermuted(ctx.state) && pllCGuard++ < 4) {
      // If any side has headlights, rotate U so headlights are on L, then T-perm
      var foundHL = false;
      for (var rh = 0; rh < 4; rh++) {
        if (hasHeadlightsAt(ctx.state, 'L')) { foundHL = true; break; }
        ctx.doMove('U');
      }
      ctx.doSeq(T_PERM);
    }

    // Align U corners with side centers
    for (var ra = 0; ra < 4; ra++) {
      if (ctx.state[fIdx('F', 0, 0)] === 'F') break;
      ctx.doMove('U');
    }

    // 3.5b: Permute U edges using Ua-perm (cycles UF -> UL -> UR -> UF, leaves UB fixed!)
    var UA_PERM = ['R', "U'", 'R', 'U', 'R', 'U', 'R', "U'", "R'", "U'", 'R2'];
    var UB_PERM = ['R2', 'U', 'R', 'U', "R'", "U'", "R'", "U'", "R'", 'U', "R'"];

    function uEdgesSolved(st) {
      return (
        st[fIdx('F', 0, 2)] === st[fIdx('F', 0, 0)] &&
        st[fIdx('R', 0, 2)] === st[fIdx('R', 0, 0)] &&
        st[fIdx('B', 0, 2)] === st[fIdx('B', 0, 0)] &&
        st[fIdx('L', 0, 2)] === st[fIdx('L', 0, 0)]
      );
    }

    var pllEGuard = 0;
    while (!uEdgesSolved(ctx.state) && pllEGuard++ < 6) {
      // Check if any side has a solved bar (corner === edge === corner); put it at B!
      for (var rb = 0; rb < 4; rb++) {
        if (ctx.state[fIdx('B', 0, 2)] === ctx.state[fIdx('B', 0, 0)]) break;
        ctx.doMove('U');
      }
      // Check whether Ua or Ub solves it directly
      if (uEdgesSolved(Cube5.applyMoves(ctx.state, UA_PERM))) {
        ctx.doSeq(UA_PERM);
      } else if (uEdgesSolved(Cube5.applyMoves(ctx.state, UB_PERM))) {
        ctx.doSeq(UB_PERM);
      } else {
        ctx.doSeq(UA_PERM);
      }
    }

    // Final AUF (align U layer with centers)
    for (var rf = 0; rf < 4; rf++) {
      if (ctx.state[fIdx('F', 0, 2)] === 'F') break;
      ctx.doMove('U');
    }
  }

  // Main entry point: returns array of move notations that solve `facelets` to SOLVED_FACELETS
  function solve(facelets) {
    var check = Val.validateFacelets(facelets);
    if (!check.valid) {
      throw new Error('Cannot solve invalid cube: ' + check.error);
    }

    var ctx = new SolverCtx(check.facelets);

    // Phase 0: Whole-cube alignment (emits actual 5Uw/5Rw/5Fw moves to play & log!)
    if (check.alignmentMoves.length > 0) {
      ctx.doSeq(check.alignmentMoves);
    }

    if (Cube5.isSolved(ctx.state)) {
      return Cube5.simplifyMoves(ctx.moves);
    }

    // Phase 1: Solve all 6 centers
    solveCenters(ctx);

    // Phase 2: Pair all 12 edges (including L2E & OLL parity)
    solveEdges(ctx);

    // Phase 3: Solve reduced 3x3x3
    solve3x3(ctx);

    var simplified = Cube5.simplifyMoves(ctx.moves);

    // Final self-check: guarantee 100% solved state
    var verifyState = Cube5.applyMoves(check.facelets, simplified);
    if (!Cube5.isSolved(verifyState)) {
      throw new Error('Solver internal verification failed: final state is not solved.');
    }

    return simplified;
  }

  var CubeSolver = {
    solve: solve
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CubeSolver;
  } else {
    root.CubeSolver = CubeSolver;
  }
})(typeof window !== 'undefined' ? window : globalThis);
