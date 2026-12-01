// 5x5x5 Professor's Cube core model, geometry, and move engine.
// Pure browser-native JS (also UMD-compatible for Node self-tests).
(function (root) {
  'use strict';

  var FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
  var FACE_INDEX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
  var N = 5;
  var FACE_SIZE = 25;
  var TOTAL_FACELETS = 150;

  var SOLVED_FACELETS =
    'UUUUUUUUUUUUUUUUUUUUUUUUU' +
    'RRRRRRRRRRRRRRRRRRRRRRRRR' +
    'FFFFFFFFFFFFFFFFFFFFFFFFF' +
    'DDDDDDDDDDDDDDDDDDDDDDDDD' +
    'LLLLLLLLLLLLLLLLLLLLLLLLL' +
    'BBBBBBBBBBBBBBBBBBBBBBBBB';

  // Face outward normals
  var NORMALS = {
    U: [0, 1, 0],
    R: [1, 0, 0],
    F: [0, 0, 1],
    D: [0, -1, 0],
    L: [-1, 0, 0],
    B: [0, 0, -1]
  };

  // Convert (faceIdx, row 0..4, col 0..4) -> { pos: [x,y,z], normal: [nx,ny,nz] }
  // x in [-2..2] (L..R), y in [-2..2] (D..U), z in [-2..2] (B..F)
  function faceletTo3D(faceIdx, r, c) {
    var u = c - 2;
    var v = 2 - r;
    switch (faceIdx) {
      case 0: // U: r=0 -> z=-2(B), r=4 -> z=+2(F), c=0 -> x=-2(L), c=4 -> x=+2(R)
        return { pos: [u, 2, r - 2], normal: [0, 1, 0] };
      case 1: // R: r=0 -> y=+2(U), c=0 -> z=+2(F), c=4 -> z=-2(B)
        return { pos: [2, v, 2 - c], normal: [1, 0, 0] };
      case 2: // F: r=0 -> y=+2(U), c=0 -> x=-2(L), c=4 -> x=+2(R)
        return { pos: [u, v, 2], normal: [0, 0, 1] };
      case 3: // D: r=0 -> z=+2(F), r=4 -> z=-2(B), c=0 -> x=-2(L), c=4 -> x=+2(R)
        return { pos: [u, -2, 2 - r], normal: [0, -1, 0] };
      case 4: // L: r=0 -> y=+2(U), c=0 -> z=-2(B), c=4 -> z=+2(F)
        return { pos: [-2, v, c - 2], normal: [-1, 0, 0] };
      case 5: // B: r=0 -> y=+2(U), c=0 -> x=+2(R), c=4 -> x=-2(L)
        return { pos: [2 - c, v, -2], normal: [0, 0, -1] };
    }
  }

  // Build bidirectional lookup tables between facelet index (0..149) and 3D key
  var IDX_TO_3D = new Array(TOTAL_FACELETS);
  var KEY_TO_IDX = Object.create(null);

  function key3D(pos, normal) {
    return pos[0] + ',' + pos[1] + ',' + pos[2] + '|' + normal[0] + ',' + normal[1] + ',' + normal[2];
  }

  for (var f = 0; f < 6; f++) {
    for (var r = 0; r < N; r++) {
      for (var c = 0; c < N; c++) {
        var idx = f * FACE_SIZE + r * N + c;
        var d = faceletTo3D(f, r, c);
        IDX_TO_3D[idx] = d;
        KEY_TO_IDX[key3D(d.pos, d.normal)] = idx;
      }
    }
  }

  // Clockwise 90 deg rotation when looking straight at `face` from outside
  function rotateVecCW(face, v) {
    var x = v[0], y = v[1], z = v[2];
    switch (face) {
      case 'U': return [-z, y, x];
      case 'D': return [z, y, -x];
      case 'R': return [x, z, -y];
      case 'L': return [x, -z, y];
      case 'F': return [y, -x, z];
      case 'B': return [-y, x, z];
    }
  }

  function rotateVec(face, v, turns) {
    var t = ((turns % 4) + 4) % 4;
    var res = [v[0], v[1], v[2]];
    for (var i = 0; i < t; i++) {
      res = rotateVecCW(face, res);
    }
    return res;
  }

  // Parse move string into { face, startLayer, endLayer, turns, raw }
  // Examples:
  //   R -> [1,1], Rw -> [1,2], 3Rw -> [1,3], 4Rw -> [1,4], 5Rw -> [1,5]
  //   2R -> [2,2], 3R -> [3,3], 4R -> [4,4]
  //   2-3Rw -> [2,3], 2-4Rw -> [2,4]
  //   Suffixes: '' (1), "'" (3), '2' (2)
  function parseMove(moveStr) {
    if (typeof moveStr !== 'string') return null;
    var s = moveStr.trim();
    var m = /^(?:(\d+)(?:-(\d+))?)?([URFDLB])(w)?(['2])?$/.exec(s);
    if (!m) return null;

    var n1 = m[1] ? parseInt(m[1], 10) : null;
    var n2 = m[2] ? parseInt(m[2], 10) : null;
    var face = m[3];
    var wide = Boolean(m[4]);
    var suffix = m[5] || '';
    var turns = suffix === "'" ? 3 : (suffix === '2' ? 2 : 1);

    var startLayer, endLayer;
    if (n1 !== null && n2 !== null) {
      if (!wide || n1 < 1 || n2 > 5 || n1 > n2) return null;
      startLayer = n1;
      endLayer = n2;
    } else if (n1 !== null) {
      if (n1 < 1 || n1 > 5) return null;
      if (wide) {
        startLayer = 1;
        endLayer = n1;
      } else {
        startLayer = n1;
        endLayer = n1;
      }
    } else {
      if (wide) {
        startLayer = 1;
        endLayer = 2;
      } else {
        startLayer = 1;
        endLayer = 1;
      }
    }

    return {
      face: face,
      startLayer: startLayer,
      endLayer: endLayer,
      turns: turns,
      notation: formatMove(face, startLayer, endLayer, turns)
    };
  }

  function formatMove(face, startLayer, endLayer, turns) {
    var t = ((turns % 4) + 4) % 4;
    if (t === 0) return '';
    var suffix = t === 1 ? '' : (t === 2 ? '2' : "'");
    var prefix;
    if (startLayer === 1 && endLayer === 1) {
      prefix = face;
    } else if (startLayer === 1 && endLayer === 2) {
      prefix = face + 'w';
    } else if (startLayer === 1 && endLayer >= 3) {
      prefix = endLayer + face + 'w';
    } else if (startLayer === endLayer) {
      prefix = startLayer + face;
    } else {
      prefix = startLayer + '-' + endLayer + face + 'w';
    }
    return prefix + suffix;
  }

  // Precompute/cache permutation arrays for moves
  // perm[dstIdx] = srcIdx (meaning newState[dstIdx] = oldState[srcIdx])
  var PERM_CACHE = Object.create(null);

  function getMovePerm(moveStr) {
    var parsed = typeof moveStr === 'string' ? parseMove(moveStr) : moveStr;
    if (!parsed) throw new Error('Invalid move: ' + moveStr);
    var key = parsed.notation;
    if (PERM_CACHE[key]) return PERM_CACHE[key];

    var perm = new Int16Array(TOTAL_FACELETS);
    for (var i = 0; i < TOTAL_FACELETS; i++) perm[i] = i;

    var normal = NORMALS[parsed.face];
    for (var srcIdx = 0; srcIdx < TOTAL_FACELETS; srcIdx++) {
      var info = IDX_TO_3D[srcIdx];
      var dot = info.pos[0] * normal[0] + info.pos[1] * normal[1] + info.pos[2] * normal[2];
      var depth = 3 - dot; // 1..5
      if (depth >= parsed.startLayer && depth <= parsed.endLayer) {
        var newPos = rotateVec(parsed.face, info.pos, parsed.turns);
        var newNormal = rotateVec(parsed.face, info.normal, parsed.turns);
        var dstIdx = KEY_TO_IDX[key3D(newPos, newNormal)];
        perm[dstIdx] = srcIdx;
      }
    }

    PERM_CACHE[key] = perm;
    return perm;
  }

  function applyMoveArray(arr, moveStr) {
    var perm = getMovePerm(moveStr);
    var out = new Array(TOTAL_FACELETS);
    for (var i = 0; i < TOTAL_FACELETS; i++) {
      out[i] = arr[perm[i]];
    }
    return out;
  }

  function applyMove(facelets, moveStr) {
    var perm = getMovePerm(moveStr);
    var out = new Array(TOTAL_FACELETS);
    for (var i = 0; i < TOTAL_FACELETS; i++) {
      out[i] = facelets[perm[i]];
    }
    return out.join('');
  }

  function applyMoves(facelets, moves) {
    var cur = facelets.split('');
    for (var i = 0; i < moves.length; i++) {
      cur = applyMoveArray(cur, moves[i]);
    }
    return cur.join('');
  }

  function isSolved(facelets) {
    return facelets === SOLVED_FACELETS;
  }

  // Precompute all 24 legal whole-cube orientations via BFS over 5Uw, 5Rw, 5Fw
  // Maps center-signature string "URFDLB" -> shortest sequence of whole-cube moves to return to "URFDLB"
  var CENTER_INDICES = [12, 37, 62, 87, 112, 137];
  var ALIGNMENT_MAP = Object.create(null);

  (function buildAlignments() {
    var genMoves = ['5Uw', "5Uw'", '5Uw2', '5Rw', "5Rw'", '5Rw2', '5Fw', "5Fw'", '5Fw2'];
    var invMove = {
      '5Uw': "5Uw'", "5Uw'": '5Uw', '5Uw2': '5Uw2',
      '5Rw': "5Rw'", "5Rw'": '5Rw', '5Rw2': '5Rw2',
      '5Fw': "5Fw'", "5Fw'": '5Fw', '5Fw2': '5Fw2'
    };

    function getSig(stateArr) {
      return (
        stateArr[12] + stateArr[37] + stateArr[62] +
        stateArr[87] + stateArr[112] + stateArr[137]
      );
    }

    var startArr = SOLVED_FACELETS.split('');
    var startSig = getSig(startArr);
    ALIGNMENT_MAP[startSig] = [];
    var queue = [{ arr: startArr, movesToSolve: [] }];

    while (queue.length > 0) {
      var cur = queue.shift();
      for (var i = 0; i < genMoves.length; i++) {
        var mv = genMoves[i];
        var nextArr = applyMoveArray(cur.arr, mv);
        var sig = getSig(nextArr);
        if (!ALIGNMENT_MAP[sig]) {
          // If mv took cur -> next, then invMove[mv] followed by cur.movesToSolve takes next -> solved!
          var solveSeq = [invMove[mv]].concat(cur.movesToSolve);
          ALIGNMENT_MAP[sig] = solveSeq;
          queue.push({ arr: nextArr, movesToSolve: solveSeq });
        }
      }
    }
  })();

  function getCenterSignature(facelets) {
    return (
      facelets[12] + facelets[37] + facelets[62] +
      facelets[87] + facelets[112] + facelets[137]
    );
  }

  function getAlignmentMoves(facelets) {
    var sig = getCenterSignature(facelets);
    var seq = ALIGNMENT_MAP[sig];
    return seq ? seq.slice() : null;
  }

  function invertMove(moveStr) {
    var p = parseMove(moveStr);
    if (!p) throw new Error('Invalid move: ' + moveStr);
    return formatMove(p.face, p.startLayer, p.endLayer, (4 - p.turns) % 4);
  }

  function simplifyMoves(moves) {
    // Merge adjacent moves on the same face & exact same layer range
    var out = [];
    for (var i = 0; i < moves.length; i++) {
      var m = parseMove(moves[i]);
      if (!m || m.turns === 0) continue;
      if (out.length > 0) {
        var prev = out[out.length - 1];
        if (
          prev.face === m.face &&
          prev.startLayer === m.startLayer &&
          prev.endLayer === m.endLayer
        ) {
          var combined = (prev.turns + m.turns) % 4;
          if (combined === 0) {
            out.pop();
          } else {
            prev.turns = combined;
            prev.notation = formatMove(prev.face, prev.startLayer, prev.endLayer, combined);
          }
          continue;
        }
      }
      out.push(m);
    }
    var res = new Array(out.length);
    for (var j = 0; j < out.length; j++) res[j] = out[j].notation;
    return res;
  }

  var Cube5 = {
    FACES: FACES,
    FACE_INDEX: FACE_INDEX,
    N: N,
    FACE_SIZE: FACE_SIZE,
    TOTAL_FACELETS: TOTAL_FACELETS,
    SOLVED_FACELETS: SOLVED_FACELETS,
    NORMALS: NORMALS,
    IDX_TO_3D: IDX_TO_3D,
    CENTER_INDICES: CENTER_INDICES,
    faceletTo3D: faceletTo3D,
    rotateVec: rotateVec,
    parseMove: parseMove,
    formatMove: formatMove,
    invertMove: invertMove,
    getMovePerm: getMovePerm,
    applyMove: applyMove,
    applyMoveArray: applyMoveArray,
    applyMoves: applyMoves,
    isSolved: isSolved,
    getCenterSignature: getCenterSignature,
    getAlignmentMoves: getAlignmentMoves,
    simplifyMoves: simplifyMoves
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Cube5;
  } else {
    root.Cube5 = Cube5;
  }
})(typeof window !== 'undefined' ? window : globalThis);
