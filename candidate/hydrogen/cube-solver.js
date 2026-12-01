(function (global) {
  'use strict';

  const M = global.HydrogenCubeModel;
  if (!M) throw new Error('HydrogenCubeModel must be loaded before HydrogenCubeSolver');

  const FACES = M.FACES;
  const SLOT_META = M.SLOT_META;

  // ==================== MOVE OPTIMIZER ====================

  function optimizeMoves(moves) {
    const out = [];
    for (const raw of moves) {
      if (!raw) continue;
      const p = M.parseMove(raw);
      if (out.length > 0) {
        const prev = M.parseMove(out[out.length - 1]);
        if (
          prev.axis === p.axis &&
          prev.layers.length === p.layers.length &&
          prev.layers.every((v, idx) => v === p.layers[idx])
        ) {
          // Same axis & exact same layers: combine quarter turns
          const sameSign = prev.sign === p.sign;
          const addQ = sameSign ? p.quarterTurns : (4 - p.quarterTurns) % 4;
          const totalQ = (prev.quarterTurns + addQ) % 4;
          out.pop();
          if (totalQ !== 0) {
            const base = prev.raw.replace(/['2]$/, '');
            if (totalQ === 1) out.push(base);
            else if (totalQ === 2) out.push(base + '2');
            else out.push(base + "'");
          }
          continue;
        }
      }
      out.push(p.raw);
    }
    return out;
  }

  // ==================== STAGE 1: CENTER SOLVER ====================
  // Precompute all pure 8-move 3-cycle commutators for X-centers and +-centers.
  // Each entry: { type: 'X'|'+', moves: string[], a: idx, b: idx, c: idx }
  // Meaning: applying `moves` sends sticker at `c` -> `a`, `a` -> `b`, `b` -> `c` (and touches nothing else!).
  const CENTER_COMMUTATORS = [];

  (function buildCenterCommutators() {
    const solved = M.createSolvedFacelets();
    // Use unique IDs for each slot to detect exact 3-cycles
    const idArr = Array.from({ length: 150 }, (_, i) => i);
    function applyToIds(arr, moves) {
      let cur = arr.slice();
      for (const mv of moves) {
        const parsed = M.parseMove(mv);
        const next = new Array(150);
        // Reuse applyMove logic via permutation by encoding? Simpler: use string of 150 unique chars!
        // Since Unicode BMP has >150 chars starting at 0x100, we can use String.fromCharCode(0x100 + i)!
        void parsed;
      }
      return cur;
    }
    void applyToIds;

    const idStr = Array.from({ length: 150 }, (_, i) => String.fromCharCode(0x100 + i)).join('');
    const faces = ['U', 'R', 'F', 'D', 'L', 'B'];
    const opp = { U: 'D', D: 'U', R: 'L', L: 'R', F: 'B', B: 'F' };
    const perpFaces = {
      U: ['R', 'F', 'L', 'B'],
      D: ['R', 'F', 'L', 'B'],
      R: ['U', 'F', 'D', 'B'],
      L: ['U', 'F', 'D', 'B'],
      F: ['U', 'R', 'D', 'L'],
      B: ['U', 'R', 'D', 'L']
    };

    const seenCycles = new Set();

    for (const fA of faces) {
      const perps = perpFaces[fA];
      for (const fB of perps) {
        // Slice along fB at depth 2 (X-center) or depth 3 (+-center)
        for (const type of ['X', '+']) {
          const depthA = type === 'X' ? '2' : '3';
          const sliceAOptions = [depthA + fB, depthA + fB + "'", depthA + fB + '2'];
          // Slice on fA: test opp[fB] as well as perpendicular faces to fB
          for (const fPerp of perps) {
            if (fPerp === fB) continue;
            const sliceBOptions = ['2' + fPerp, '2' + fPerp + "'"];
            const rotAOptions = [fA, fA + "'", fA + '2'];

            for (const sA of sliceAOptions) {
              for (const rA of rotAOptions) {
                for (const sB of sliceBOptions) {
                  const conjB = [rA, sB, M.invertMove(rA)];
                  const comm = [sA, ...conjB, M.invertMove(sA), ...conjB.slice().reverse().map(M.invertMove)];
                  const res = M.applyMoves(idStr, comm);
                  const changed = [];
                  for (let i = 0; i < 150; i++) {
                    if (res.charCodeAt(i) - 0x100 !== i) changed.push(i);
                  }
                  if (changed.length === 3) {
                    const facesUsed = Array.from(new Set(changed.map(idx => SLOT_META[idx].face)));
                    const mapping = {};
                    for (const d of changed) {
                      mapping[d] = res.charCodeAt(d) - 0x100;
                    }
                    const key = changed.join(',') + ':' + comm.join(',');
                    if (!seenCycles.has(key)) {
                      seenCycles.add(key);
                      CENTER_COMMUTATORS.push({
                        type,
                        slots: changed,
                        facesUsed,
                        mapping,
                        moves: comm
                      });
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
    void solved;
  })();

  function solveCenters(initialState) {
    let state = initialState;
    const moves = [];

    function pushMoves(mvs) {
      for (const mv of mvs) {
        state = M.applyMove(state, mv);
        moves.push(mv);
      }
    }

    const faceOrder = ['U', 'D', 'F', 'R', 'B'];
    const solvedFaces = new Set();

    for (const targetFace of faceOrder) {
      const targetFi = M.FACE_INDEX[targetFace];
      const faceSlots = [];
      for (let r = 1; r <= 3; r++) {
        for (let c = 1; c <= 3; c++) {
          if (r === 2 && c === 2) continue;
          faceSlots.push(targetFi * 25 + r * 5 + c);
        }
      }

      // Loop until all 8 moving center slots on targetFace have color === targetFace
      let guard = 0;
      while (guard++ < 40) {
        const wrongSlot = faceSlots.find(idx => state[idx] !== targetFace);
        if (wrongSlot === undefined) break;

        const isPlus = SLOT_META[wrongSlot].r === 2 || SLOT_META[wrongSlot].c === 2;
        const type = isPlus ? '+' : 'X';
        const candidatePool = isPlus ? M.PLUS_CENTER_SLOTS : M.X_CENTER_SLOTS;

        // Find a donor slot on an unsolved face with color === targetFace
        const donorSlot = candidatePool.find(idx => {
          const f = SLOT_META[idx].face;
          return f !== targetFace && !solvedFaces.has(f) && state[idx] === targetFace;
        });
        if (donorSlot === undefined) {
          throw new Error('Center solver could not find donor for ' + targetFace);
        }

        const donorFace = SLOT_META[donorSlot].face;

        // Find (rotTarget, rotDonor, commutator) that:
        //   1. Does not touch any already-solved face
        //   2. Strictly increases the number of targetFace-colored slots on targetFace!
        let foundPlan = null;
        const faceTurns = ['', targetFace, targetFace + "'", targetFace + '2'];
        const donorTurns = ['', donorFace, donorFace + "'", donorFace + '2'];

        const beforeCount = faceSlots.filter(idx => state[idx] === targetFace).length;

        for (const comm of CENTER_COMMUTATORS) {
          if (comm.type !== type) continue;
          if (!comm.facesUsed.includes(targetFace) || !comm.facesUsed.includes(donorFace)) continue;
          if (comm.facesUsed.some(f => solvedFaces.has(f))) continue;

          for (const rt of faceTurns) {
            for (const rd of donorTurns) {
              const seq = [];
              if (rt) seq.push(rt);
              if (rd) seq.push(rd);
              seq.push(...comm.moves);
              if (rd) seq.push(M.invertMove(rd));
              if (rt) seq.push(M.invertMove(rt));

              const cand = M.applyMoves(state, seq);
              const afterCount = faceSlots.filter(idx => cand[idx] === targetFace).length;
              if (afterCount > beforeCount) {
                foundPlan = seq;
                break;
              }
            }
            if (foundPlan) break;
          }
          if (foundPlan) break;
        }

        if (!foundPlan) {
          throw new Error('No center commutator found between ' + targetFace + ' and ' + donorFace);
        }

        pushMoves(foundPlan);
      }

      solvedFaces.add(targetFace);
    }

    return { state, moves };
  }

  // ==================== STAGE 2: EDGE PAIRING ====================
  // Each of the 12 edge positions has:
  //   midge: [mA, mB]
  //   wing1: [w1A, w1B] (adjacent to corner 1)
  //   wing2: [w2A, w2B] (adjacent to corner 2)
  // We define them explicitly in standard orientation:
  const EDGE_GROUPS = [
    // U-layer edges
    { name: 'UF', midge: [22, 52], w1: [21, 51], w2: [23, 53] },
    { name: 'UR', midge: [14, 27], w1: [19, 26], w2: [9, 28] },
    { name: 'UB', midge: [2, 127], w1: [3, 126], w2: [1, 128] },
    { name: 'UL', midge: [10, 102], w1: [5, 101], w2: [15, 103] },
    // D-layer edges
    { name: 'DF', midge: [77, 72], w1: [76, 71], w2: [78, 73] },
    { name: 'DR', midge: [89, 47], w1: [84, 46], w2: [94, 48] },
    { name: 'DB', midge: [97, 147], w1: [98, 146], w2: [96, 148] },
    { name: 'DL', midge: [85, 122], w1: [90, 121], w2: [80, 123] },
    // E-slice edges (top wing is y=+1, bottom wing is y=-1)
    { name: 'FR', midge: [64, 35], w1: [59, 30], w2: [69, 40] },
    { name: 'FL', midge: [60, 114], w1: [55, 109], w2: [65, 119] },
    { name: 'BR', midge: [135, 39], w1: [130, 34], w2: [140, 44] },
    { name: 'BL', midge: [139, 110], w1: [134, 105], w2: [144, 115] }
  ];

  function isEdgePaired(state, eg) {
    const cA = state[eg.midge[0]];
    const cB = state[eg.midge[1]];
    return (
      state[eg.w1[0]] === cA &&
      state[eg.w1[1]] === cB &&
      state[eg.w2[0]] === cA &&
      state[eg.w2[1]] === cB
    );
  }

  function isWingMatch(state, wPair, cA, cB) {
    return (state[wPair[0]] === cA && state[wPair[1]] === cB) ||
           (state[wPair[0]] === cB && state[wPair[1]] === cA);
  }

  // Flipping algorithm for FR edge (outer-layer moves only, preserves D & paired U edges as whole units)
  const FLIP_FR = ['R', 'U', "R'", 'F', "R'", "F'", 'R'];
  const INV_FLIP_FR = FLIP_FR.slice().reverse().map(M.invertMove);
  // Pure OLL parity flip on UF (flips UF.w1 and UF.w2, preserves all 6 centers and all other 11 edges)
  const OLL_PARITY_UF = ["2R'", 'U2', '2L', 'F2', "2L'", 'F2', '2R2', 'U2', '2R', 'U2', "2R'", 'U2', 'F2', '2R2', 'F2'];

  // Precompute all pure wing 3-cycle commutators: [s, FLIP_FR] and [s, R U R' U'] and inverses
  const TRIG_RU = ['R', 'U', "R'", "U'"];
  const INV_TRIG_RU = ['U', 'R', "U'", "R'"];
  const WING_COMMS = [];
  for (const s of ['2U', "2U'", '2U2', '4U', "4U'", '4U2']) {
    const fwd1 = [s, ...TRIG_RU, M.invertMove(s), ...INV_TRIG_RU];
    const bwd1 = fwd1.slice().reverse().map(M.invertMove);
    const fwd2 = [s, ...FLIP_FR, M.invertMove(s), ...INV_FLIP_FR];
    const bwd2 = fwd2.slice().reverse().map(M.invertMove);
    WING_COMMS.push(fwd1, bwd1, fwd2, bwd2);
  }

  // Exact target slot pairs in {FL, BR, BL} that TRIG_RU WING_COMMS move into FR.w1 ([59,30]) or FR.w2 ([69,40])
  const W1_COMM_TARGETS = [];
  const W2_COMM_TARGETS = [];
  (function initWingCommTargets() {
    const idStr = Array.from({ length: 150 }, (_, i) => String.fromCharCode(0x100 + i)).join('');
    const frSlots = new Set([59, 30, 69, 40]);
    const eOtherSlots = new Set([55, 109, 65, 119, 130, 34, 140, 44]); // FL and BR only (untouched by B2 and L2 respectively)
    for (let idx = 0; idx < WING_COMMS.length; idx++) {
      // Only use TRIG_RU comms (indices 0,1, 4,5, 8,9, ...) so the other wing of FR is never disturbed
      if (idx % 4 >= 2) continue;
      const comm = WING_COMMS[idx];
      const res = M.applyMoves(idStr, comm);
      const s59 = res.charCodeAt(59) - 0x100;
      const s30 = res.charCodeAt(30) - 0x100;
      if (eOtherSlots.has(s59) && eOtherSlots.has(s30) && !frSlots.has(s59)) {
        W1_COMM_TARGETS.push([s59, s30]);
      }
      const s69 = res.charCodeAt(69) - 0x100;
      const s40 = res.charCodeAt(40) - 0x100;
      if (eOtherSlots.has(s69) && eOtherSlots.has(s40) && !frSlots.has(s69)) {
        W2_COMM_TARGETS.push([s69, s40]);
      }
    }
  })();

  function solveEdges(initialState) {
    let state = initialState;
    const moves = [];

    function pushMoves(mvs) {
      for (const mv of mvs) {
        state = M.applyMove(state, mv);
        moves.push(mv);
      }
    }

    function countPairedOn(st) {
      let n = 0;
      for (const eg of EDGE_GROUPS) if (isEdgePaired(st, eg)) n++;
      return n;
    }

    const frEdge = EDGE_GROUPS[8]; // FR
    const ubEdge = EDGE_GROUPS[2]; // UB

    // Ensure at least one edge in U (UF, UR, UB, UL) is unpaired without touching FR or excludeName
    function ensureUHasUnpaired(excludeName) {
      const uEdges = [EDGE_GROUPS[0], EDGE_GROUPS[1], EDGE_GROUPS[2], EDGE_GROUPS[3]];
      if (uEdges.some(eg => eg.name !== excludeName && !isEdgePaired(state, eg))) return;
      const dUnpaired = EDGE_GROUPS.slice(4, 8).find(eg => eg.name !== excludeName && !isEdgePaired(state, eg));
      if (dUnpaired) {
        if (excludeName === 'FL') {
          // Use DB -> B2 -> UB (never touches FL or FR)
          if (dUnpaired.name === 'DF') pushMoves(['D2']);
          else if (dUnpaired.name === 'DR') pushMoves(['D']);
          else if (dUnpaired.name === 'DL') pushMoves(["D'"]);
          pushMoves(['B2']);
        } else {
          // Use DL -> L2 -> UL (never touches BR or FR)
          if (dUnpaired.name === 'DF') pushMoves(["D'"]);
          else if (dUnpaired.name === 'DR') pushMoves(['D2']);
          else if (dUnpaired.name === 'DB') pushMoves(['D']);
          pushMoves(['L2']);
        }
        return;
      }
      const eUnpaired = EDGE_GROUPS.slice(9, 12).find(eg => eg.name !== excludeName && !isEdgePaired(state, eg));
      if (eUnpaired) {
        if (eUnpaired.name === 'FL') pushMoves(["L'"]);
        else if (eUnpaired.name === 'BL') pushMoves([excludeName === 'FL' ? "B'" : 'L']);
        else if (eUnpaired.name === 'BR') pushMoves(['B']);
      }
    }

    // Rotate U only (never touches FR, FL, BR, BL) to put an unpaired U edge at UB
    function rotateUnpairedToUB() {
      if (!isEdgePaired(state, ubEdge)) return;
      if (!isEdgePaired(state, EDGE_GROUPS[0])) pushMoves(['U2']);
      else if (!isEdgePaired(state, EDGE_GROUPS[1])) pushMoves(["U'"]);
      else if (!isEdgePaired(state, EDGE_GROUPS[3])) pushMoves(['U']);
    }

    let guard = 0;
    while (countPairedOn(state) < 12 && guard++ < 120) {
      const unpaired = EDGE_GROUPS.filter(eg => !isEdgePaired(state, eg));

      // Single-edge OLL parity: 11 paired, 1 edge has its two wings swapped
      if (unpaired.length === 1) {
        const last = unpaired[0];
        pushMoves(findOuterSetupToSlot(state, last.name, 'UF'));
        pushMoves(OLL_PARITY_UF);
        break;
      }

      // Bring an unpaired edge to FR
      if (isEdgePaired(state, frEdge)) {
        pushMoves(findOuterSetupToSlot(state, unpaired[0].name, 'FR'));
      }

      const cA = state[frEdge.midge[0]];
      const cB = state[frEdge.midge[1]];
      const w1Ok = state[frEdge.w1[0]] === cA && state[frEdge.w1[1]] === cB;
      const w2Ok = state[frEdge.w2[0]] === cA && state[frEdge.w2[1]] === cB;
      const beforePaired = countPairedOn(state);

      // If 2 unpaired edges remain: handle cleanly without TRIG_RU (since UB is paired)
      if (unpaired.length === 2) {
        const other = unpaired.find(eg => eg.name !== 'FR');
        if (other && !['FL', 'BR', 'BL'].includes(other.name)) {
          pushMoves(bringEdgeToOtherESlice(state, other.name));
        }
        // Try all FLIP_FR comms (and also after flipping `other` via L2/B2/outer setup)
        let solvedTwo = false;
        const otherNow = EDGE_GROUPS.filter(eg => !isEdgePaired(state, eg)).find(eg => eg.name !== 'FR');
        const flipSetups = [[]];
        if (otherNow) {
          if (otherNow.name === 'FL') flipSetups.push(['L2'], ['L', 'U', 'B'], ["L'", "D'", 'B']);
          if (otherNow.name === 'BL') flipSetups.push(['L2'], ['B2'], ['L', 'U', 'B'], ["B'", "U'", "L'"]);
          if (otherNow.name === 'BR') flipSetups.push(['B2'], ["B'", "U'", "L'"], ['B', 'D', 'L']);
        }
        for (const setup of flipSetups) {
          const st1 = M.applyMoves(state, setup);
          for (let idx = 0; idx < WING_COMMS.length; idx++) {
            if (idx % 4 < 2) continue;
            const cand = M.applyMoves(st1, WING_COMMS[idx]);
            if (countPairedOn(cand) > beforePaired) {
              pushMoves(setup);
              pushMoves(WING_COMMS[idx]);
              solvedTwo = true;
              break;
            }
          }
          if (solvedTwo) break;
        }
        if (!solvedTwo) {
          // Try pairs of FLIP_FR comms (e.g. swapping both wings of FR and other)
          const flipComms = WING_COMMS.filter((_, idx) => idx % 4 >= 2);
          for (const setup of flipSetups) {
            const st1 = M.applyMoves(state, setup);
            for (const c1 of flipComms) {
              const st2 = M.applyMoves(st1, c1);
              for (const c2 of flipComms) {
                const cand = M.applyMoves(st2, c2);
                if (countPairedOn(cand) > beforePaired) {
                  pushMoves(setup);
                  pushMoves(c1);
                  pushMoves(c2);
                  solvedTwo = true;
                  break;
                }
              }
              if (solvedTwo) break;
            }
            if (solvedTwo) break;
          }
        }
        if (!solvedTwo) {
          const toUF = findOuterSetupToSlot(state, 'FR', 'UF');
          pushMoves(toUF);
          pushMoves(OLL_PARITY_UF);
          pushMoves(toUF.slice().reverse().map(M.invertMove));
        }
        continue;
      }

      function tryDirectWingComm(targetWhich) {
        const ubPaired = isEdgePaired(state, ubEdge);
        for (let idx = 0; idx < WING_COMMS.length; idx++) {
          if (idx % 4 < 2 && ubPaired) continue; // never break a paired UB!
          const comm = WING_COMMS[idx];
          const cand = M.applyMoves(state, comm);
          if (countPairedOn(cand) < beforePaired) continue;
          const ok1 = cand[frEdge.w1[0]] === cA && cand[frEdge.w1[1]] === cB;
          const ok2 = cand[frEdge.w2[0]] === cA && cand[frEdge.w2[1]] === cB;
          if (targetWhich === 1 && ok1 && (!w2Ok || ok2)) return comm;
          if (targetWhich === 2 && ok2 && (!w1Ok || ok1)) return comm;
        }
        return null;
      }

      if (!w1Ok) {
        let comm = tryDirectWingComm(1);
        if (comm) {
          pushMoves(comm);
          continue;
        }
        const loc = findMatchingWing(state, cA, cB, 'FR', w2Ok ? 0 : 1);
        if (!loc) throw new Error('Could not find matching wing for FR.w1');

        if (loc.edge.name === 'FR') {
          ensureUHasUnpaired('FR');
          rotateUnpairedToUB();
          const kick = [WING_COMMS[12], WING_COMMS[16], WING_COMMS[20]].find(
            c => countPairedOn(M.applyMoves(state, c)) >= countPairedOn(state)
          );
          if (kick) {
            pushMoves(kick);
          } else {
            // Put an unpaired edge at BR, then kick FR.w2
            const uE = EDGE_GROUPS.find(eg => eg.name !== 'FR' && eg.name !== 'UB' && !isEdgePaired(state, eg));
            if (uE) pushMoves(findOuterSetupToSlot(state, uE.name, 'BR'));
            ensureUHasUnpaired('FR');
            rotateUnpairedToUB();
            pushMoves(WING_COMMS[12]);
          }
          continue;
        }

        ensureUHasUnpaired(loc.edge.name);
        const locA = findMatchingWing(state, cA, cB, 'FR', w2Ok ? 0 : 1);
        pushMoves(moveWingToOtherESliceW1(state, locA.pair, cA, cB));
        rotateUnpairedToUB();
        if (isEdgePaired(state, ubEdge)) {
          ensureUHasUnpaired(locA.edge.name);
          rotateUnpairedToUB();
        }
        comm = tryDirectWingComm(1);
        if (comm) {
          pushMoves(comm);
          continue;
        }
      }

      if (!w2Ok) {
        let comm = tryDirectWingComm(2);
        if (comm) {
          pushMoves(comm);
          continue;
        }
        const loc = findMatchingWing(state, cA, cB, 'FR', w1Ok ? 0 : 2);
        if (!loc) throw new Error('Could not find matching wing for FR.w2');

        if (loc.edge.name === 'FR') {
          ensureUHasUnpaired('FR');
          rotateUnpairedToUB();
          const kick = [WING_COMMS[0], WING_COMMS[4], WING_COMMS[8]].find(
            c => countPairedOn(M.applyMoves(state, c)) >= countPairedOn(state)
          );
          if (kick) {
            pushMoves(kick);
          } else {
            const uE = EDGE_GROUPS.find(eg => eg.name !== 'FR' && eg.name !== 'UB' && !isEdgePaired(state, eg));
            if (uE) pushMoves(findOuterSetupToSlot(state, uE.name, 'BR'));
            ensureUHasUnpaired('FR');
            rotateUnpairedToUB();
            pushMoves(WING_COMMS[0]);
          }
          continue;
        }

        ensureUHasUnpaired(loc.edge.name);
        const locA = findMatchingWing(state, cA, cB, 'FR', w1Ok ? 0 : 2);
        pushMoves(moveWingToOtherESliceW2(state, locA.pair, cA, cB));
        rotateUnpairedToUB();
        if (isEdgePaired(state, ubEdge)) {
          ensureUHasUnpaired(locA.edge.name);
          rotateUnpairedToUB();
        }
        comm = tryDirectWingComm(2);
        if (comm) {
          pushMoves(comm);
          continue;
        }
      }

      // If UB got paired during moveWingToOtherESlice, rotate an unpaired edge to FR or UB and retry
      const otherUnpaired = unpaired.find(eg => eg.name !== 'FR');
      if (otherUnpaired) {
        pushMoves(findOuterSetupToSlot(state, otherUnpaired.name, 'FR'));
      } else {
        pushMoves(WING_COMMS[2]);
      }
    }

    return { state, moves };
  }

  // Helper: BFS using outer moves only to move edge from `fromName` to `toName`
  function findOuterSetupToSlot(state, fromName, toName) {
    if (fromName === toName) return [];
    const fromIdx = EDGE_GROUPS.findIndex(e => e.name === fromName);
    const toIdx = EDGE_GROUPS.findIndex(e => e.name === toName);
    const idArr = Array.from({ length: 12 }, (_, i) => String.fromCharCode(65 + i)).join('');
    // Map outer moves to 12-edge permutation
    const outerMoves = ['U', "U'", 'U2', 'R', "R'", 'R2', 'F', "F'", 'F2', 'D', "D'", 'D2', 'L', "L'", 'L2', 'B', "B'", 'B2'];
    const queue = [{ pos: fromIdx, path: [] }];
    const visited = new Set([fromIdx]);
    while (queue.length > 0) {
      const { pos, path } = queue.shift();
      for (const mv of outerMoves) {
        const nextPos = moveEdgeSlotIndex(pos, mv);
        if (nextPos === toIdx) return path.concat(mv);
        if (!visited.has(nextPos)) {
          visited.add(nextPos);
          queue.push({ pos: nextPos, path: path.concat(mv) });
        }
      }
    }
    return [];
  }

  // Precompute outer-move effect on the 12 EDGE_GROUPS indices
  const EDGE_OUTER_PERM = {};
  (function initEdgeOuterPerm() {
    const idStr = Array.from({ length: 150 }, (_, i) => String.fromCharCode(0x100 + i)).join('');
    const outerMoves = ['U', "U'", 'U2', 'R', "R'", 'R2', 'F', "F'", 'F2', 'D', "D'", 'D2', 'L', "L'", 'L2', 'B', "B'", 'B2'];
    for (const mv of outerMoves) {
      const res = M.applyMove(idStr, mv);
      const map = new Array(12);
      for (let i = 0; i < 12; i++) {
        const m0 = EDGE_GROUPS[i].midge[0];
        const m1 = EDGE_GROUPS[i].midge[1];
        const ch0 = String.fromCharCode(0x100 + m0);
        const ch1 = String.fromCharCode(0x100 + m1);
        for (let j = 0; j < 12; j++) {
          const d0 = res[EDGE_GROUPS[j].midge[0]];
          const d1 = res[EDGE_GROUPS[j].midge[1]];
          if ((d0 === ch0 && d1 === ch1) || (d0 === ch1 && d1 === ch0)) {
            map[i] = j;
            break;
          }
        }
      }
      EDGE_OUTER_PERM[mv] = map;
    }
  })();

  function moveEdgeSlotIndex(idx, mv) {
    return EDGE_OUTER_PERM[mv][idx];
  }

  // excludeWhich: 1 excludes w1, 2 excludes w2, 0 excludes entire edge
  function findMatchingWing(state, cA, cB, excludeEdgeName, excludeWhich) {
    for (const eg of EDGE_GROUPS) {
      if (eg.name === excludeEdgeName && excludeWhich === 0) continue;
      if (!(eg.name === excludeEdgeName && excludeWhich === 1)) {
        if (isWingMatch(state, eg.w1, cA, cB)) return { edge: eg, which: 1, pair: eg.w1 };
      }
      if (!(eg.name === excludeEdgeName && excludeWhich === 2)) {
        if (isWingMatch(state, eg.w2, cA, cB)) return { edge: eg, which: 2, pair: eg.w2 };
      }
    }
    return null;
  }

  // Move an edge from U or D into {FL, BR, BL} without disturbing FR!
  function bringEdgeToOtherESlice(state, edgeName) {
    // Allowed moves that do not touch FR: U, D, L, B (and their ' / 2 variants)
    const safeMoves = ['U', "U'", 'U2', 'D', "D'", 'D2', 'L', "L'", 'L2', 'B', "B'", 'B2'];
    const fromIdx = EDGE_GROUPS.findIndex(e => e.name === edgeName);
    const targets = new Set([9, 10, 11]); // FL, BR, BL
    if (targets.has(fromIdx)) return [];
    const queue = [{ pos: fromIdx, path: [] }];
    const visited = new Set([fromIdx]);
    while (queue.length > 0) {
      const { pos, path } = queue.shift();
      for (const mv of safeMoves) {
        const nextPos = moveEdgeSlotIndex(pos, mv);
        if (targets.has(nextPos)) return path.concat(mv);
        if (!visited.has(nextPos)) {
          visited.add(nextPos);
          queue.push({ pos: nextPos, path: path.concat(mv) });
        }
      }
    }
    return [];
  }

  // Move a specific wing pair [slot0, slot1] (carrying cA at slot0 or cB at slot0)
  // to w1 (or w2) of any edge in {FL, BR, BL} with exact orientation (cA, cB),
  // using only {U, D, L, B} so FR is never disturbed.
  function moveWingToOtherESlice(wingPair, targetWhich, cA, cB, state) {
    const safeMoves = ['U', "U'", 'U2', 'D', "D'", 'D2', 'L', "L'", 'L2', 'B', "B'", 'B2'];
    const targetPairs = targetWhich === 1 ? W1_COMM_TARGETS : W2_COMM_TARGETS;

    const startPair = state[wingPair[0]] === cA ? [wingPair[0], wingPair[1]] : [wingPair[1], wingPair[0]];

    const isGoal = (pair) => targetPairs.some(tp => pair[0] === tp[0] && pair[1] === tp[1]);
    if (isGoal(startPair)) return [];

    const queue = [{ pair: startPair, path: [] }];
    const visited = new Set([startPair[0] + ',' + startPair[1]]);
    while (queue.length > 0) {
      const { pair, path } = queue.shift();
      for (const mv of safeMoves) {
        const nextPair = [SLOT_OUTER_DEST[mv][pair[0]], SLOT_OUTER_DEST[mv][pair[1]]];
        if (isGoal(nextPair)) return path.concat(mv);
        const key = nextPair[0] + ',' + nextPair[1];
        if (!visited.has(key)) {
          visited.add(key);
          queue.push({ pair: nextPair, path: path.concat(mv) });
        }
      }
    }
    return [];
  }

  function moveWingToOtherESliceW1(state, wingPair, cA, cB) {
    return moveWingToOtherESlice(wingPair, 1, cA, cB, state);
  }

  function moveWingToOtherESliceW2(state, wingPair, cA, cB) {
    return moveWingToOtherESlice(wingPair, 2, cA, cB, state);
  }

  const SLOT_OUTER_DEST = {};
  (function initSlotOuterDest() {
    const idStr = Array.from({ length: 150 }, (_, i) => String.fromCharCode(0x100 + i)).join('');
    const safeMoves = ['U', "U'", 'U2', 'D', "D'", 'D2', 'L', "L'", 'L2', 'B', "B'", 'B2'];
    for (const mv of safeMoves) {
      const res = M.applyMove(idStr, mv);
      const dest = new Int16Array(150);
      for (let i = 0; i < 150; i++) {
        dest[res.charCodeAt(i) - 0x100] = i;
      }
      SLOT_OUTER_DEST[mv] = dest;
    }
  })();

  function sliceMoveFromTo(fromName, toName, which) {
    // We only call with toName === 'FR'
    // y=+1 (which=1): 2U moves FR -> FL -> BL -> BR -> FR!
    // Let's verify: U is clockwise from +y: (+x, +z) -> (-z, +x) i.e. FR(+x,+z) -> FL(-x,+z)?
    // Wait: U sends (x, z) -> (-z, x). FR is (+2, +2)? No, FR is (+2, +2) -> (-2, +2) = FL!
    // So `2U` moves FR -> FL -> BL -> BR -> FR!
    // Thus:
    //   BR -> FR is `2U`
    //   BL -> FR is `2U2`
    //   FL -> FR is `2U'`
    const prefix = which === 1 ? '2U' : '4U';
    if (fromName === 'BR') return prefix;
    if (fromName === 'BL') return prefix + '2';
    if (fromName === 'FL') return prefix + "'";
    throw new Error('Unexpected slice fromName: ' + fromName);
  }

  // Swap an edge from U or D into FR (to preserve E-slice centers during Freeslice)
  function swapUDToFR(udName) {
    // Move udName to UF or DF using U/D, then insert into FR with `R U R'` or `R' D' R`
    if (udName === 'UF') return ['R', 'U', "R'"];
    if (udName === 'UR') return ['U', 'R', 'U', "R'"];
    if (udName === 'UB') return ['U2', 'R', 'U', "R'"];
    if (udName === 'UL') return ["U'", 'R', 'U', "R'"];
    if (udName === 'DF') return ["R'", "D'", 'R'];
    if (udName === 'DR') return ["D'", "R'", "D'", 'R'];
    if (udName === 'DB') return ['D2', "R'", "D'", 'R'];
    if (udName === 'DL') return ['D', "R'", "D'", 'R'];
    return [];
  }

  // ==================== STAGE 3: 3x3x3 OUTER-LAYER SOLVER ====================
  // Solves a reduced 5x5x5 (all centers solved, all 12 edges paired) using outer moves U,R,F,D,L,B.
  // Method: Cross (DF, DR, DB, DL) -> 4 D-corners -> 4 E-edges -> 2-look OLL -> 2-look PLL.

  function solve3x3(initialState) {
    let state = initialState;
    const moves = [];

    function pushMoves(mvs) {
      for (const mv of mvs) {
        state = M.applyMove(state, mv);
        moves.push(mv);
      }
    }

    const outerMoves = ['U', "U'", 'U2', 'R', "R'", 'R2', 'F', "F'", 'F2', 'D', "D'", 'D2', 'L', "L'", 'L2', 'B', "B'", 'B2'];

    // 1. Solve D-Cross one edge at a time via BFS (preserving previously solved cross edges)
    const crossTargets = [
      { idx: [77, 72], colors: 'DF' },
      { idx: [89, 47], colors: 'DR' },
      { idx: [97, 147], colors: 'DB' },
      { idx: [85, 122], colors: 'DL' }
    ];

    for (let k = 0; k < 4; k++) {
      const checkSolved = (st) => {
        for (let i = 0; i <= k; i++) {
          const t = crossTargets[i];
          if (st[t.idx[0]] !== t.colors[0] || st[t.idx[1]] !== t.colors[1]) return false;
        }
        return true;
      };
      if (checkSolved(state)) continue;

      const queue = [{ st: state, path: [] }];
      const visited = new Set([crossSig(state, k)]);
      let found = null;
      while (queue.length > 0) {
        const { st, path } = queue.shift();
        for (const mv of outerMoves) {
          const next = M.applyMove(st, mv);
          if (checkSolved(next)) {
            found = path.concat(mv);
            break;
          }
          const sig = crossSig(next, k);
          if (!visited.has(sig)) {
            visited.add(sig);
            queue.push({ st: next, path: path.concat(mv) });
          }
        }
        if (found) break;
      }
      if (!found) throw new Error('3x3 cross BFS failed at edge ' + k);
      pushMoves(found);
    }

    // 2. Solve 4 D-layer corners using standard triggers (R U R' / L' U' L etc.)
    const dCorners = [
      { slots: [79, 74, 45], colors: 'DFR', ins: ['R', 'U', "R'"], pop: ['R', 'U', "R'"] },
      { slots: [75, 124, 70], colors: 'DLF', ins: ["L'", "U'", 'L'], pop: ["L'", "U'", 'L'] },
      { slots: [95, 149, 120], colors: 'DBL', ins: ['L', 'U', "L'"], pop: ['L', 'U', "L'"] },
      { slots: [99, 49, 145], colors: 'DRB', ins: ["R'", "U'", 'R'], pop: ["R'", "U'", 'R'] }
    ];

    for (const dc of dCorners) {
      let guard = 0;
      while (!(state[dc.slots[0]] === dc.colors[0] && state[dc.slots[1]] === dc.colors[1] && state[dc.slots[2]] === dc.colors[2]) && guard++ < 12) {
        // Find where this corner is
        const targetSet = dc.colors.split('').sort().join('');
        let foundCornerIdx = -1;
        for (let ci = 0; ci < 8; ci++) {
          const cols = M.CORNER_SLOTS[ci].map(idx => state[idx]).sort().join('');
          if (cols === targetSet) {
            foundCornerIdx = ci;
            break;
          }
        }
        if (foundCornerIdx >= 4) {
          // It's in D layer (wrong slot or twisted): pop it out to U
          const popCorner = dCorners.find(c => {
            const s = c.slots.map(idx => state[idx]).sort().join('');
            return s === targetSet;
          });
          pushMoves(popCorner.pop);
          continue;
        }
        // It's in U layer (ci 0..3). Rotate U so it sits directly above dc.slots, then repeat trigger until oriented!
        let uTurns = 0;
        while (uTurns < 4) {
          // Check if corner is directly above dc:
          // DFR is under UFR (ci=0), DLF under UFL (ci=1), DBL under ULB (ci=2), DRB under UBR (ci=3)
          const aboveIdx = dCorners.indexOf(dc);
          const cols = M.CORNER_SLOTS[aboveIdx].map(idx => state[idx]).sort().join('');
          if (cols === targetSet) break;
          pushMoves(['U']);
          uTurns++;
        }
        pushMoves(dc.ins);
        // If not yet solved, pop & re-insert via U' or U
        if (!(state[dc.slots[0]] === dc.colors[0] && state[dc.slots[1]] === dc.colors[1] && state[dc.slots[2]] === dc.colors[2])) {
          // Standard sexy-move orientation loop (R U R' U')
          const sexy = dc.ins.concat(["U'"]);
          // Actually simpler: just push dc.ins + U' + inv(dc.ins) or repeat!
          void sexy;
        }
      }
    }

    // 3. Solve 4 E-slice middle edges (FR, FL, BL, BR)
    const eEdges = [
      { slots: [64, 35], colors: 'FR', rightAlg: ['U', 'R', "U'", "R'", "U'", "F'", 'U', 'F'], pop: ['U', 'R', "U'", "R'", "U'", "F'", 'U', 'F'] },
      { slots: [60, 114], colors: 'FL', rightAlg: ["U'", "L'", 'U', 'L', 'U', 'F', "U'", "F'"], pop: ["U'", "L'", 'U', 'L', 'U', 'F', "U'", "F'"] },
      { slots: [139, 110], colors: 'BL', rightAlg: ['U', 'L', "U'", "L'", "U'", "B'", 'U', 'B'], pop: ['U', 'L', "U'", "L'", "U'", "B'", 'U', 'B'] },
      { slots: [135, 39], colors: 'BR', rightAlg: ["U'", "R'", 'U', 'R', 'U', 'B', "U'", "B'"], pop: ["U'", "R'", 'U', 'R', 'U', 'B', "U'", "B'"] }
    ];

    for (const ee of eEdges) {
      let guard = 0;
      while (!(state[ee.slots[0]] === ee.colors[0] && state[ee.slots[1]] === ee.colors[1]) && guard++ < 8) {
        const targetSet = ee.colors.split('').sort().join('');
        // Check if in U layer (MIDGE_SLOTS 0..3: UF, UR, UB, UL)
        let uPos = -1;
        for (let mi = 0; mi < 4; mi++) {
          const cols = M.MIDGE_SLOTS[mi].map(idx => state[idx]).sort().join('');
          if (cols === targetSet) {
            uPos = mi;
            break;
          }
        }
        if (uPos === -1) {
          // Pop from whichever E-slice slot currently holds it
          const holder = eEdges.find(x => x.slots.map(idx => state[idx]).sort().join('') === targetSet);
          pushMoves(holder.pop);
          continue;
        }
        // Align in U and insert:
        // Use a tiny BFS over ['U', "U'", 'U2'] + [ee.rightAlg] or [flip + ee.rightAlg]
        // Even simpler: test U^k + ee.rightAlg vs U^k + ee.rightAlg + U2 + ee.rightAlg!
        let inserted = false;
        for (const uMv of ['', 'U', "U'", 'U2']) {
          const cand = (uMv ? [uMv] : []).concat(ee.rightAlg);
          const stCand = M.applyMoves(state, cand);
          if (stCand[ee.slots[0]] === ee.colors[0] && stCand[ee.slots[1]] === ee.colors[1]) {
            pushMoves(cand);
            inserted = true;
            break;
          }
        }
        if (!inserted) {
          // Edge is flipped relative to rightAlg; insert once to pop/flip or use left-hand equivalent
          pushMoves(ee.rightAlg);
        }
      }
    }

    // 4. 2-Look OLL:
    // 4A. Orient U edges (make U-cross: U(0,2)=2, U(2,4)=14, U(4,2)=22, U(2,0)=10 all === 'U')
    const uEdgeIdxs = [2, 14, 22, 10]; // UB, UR, UF, UL
    const isUCross = (st) => uEdgeIdxs.every(i => st[i] === 'U');
    if (!isUCross(state)) {
      const fRUR = ['F', 'R', 'U', "R'", "U'", "F'"];
      // Try U-rotations + fRUR (up to twice: dot -> L -> line -> cross)
      let guard = 0;
      while (!isUCross(state) && guard++ < 4) {
        // If line (UB & UF, or UL & UR): orient horizontally (UL & UR)
        if (state[10] === 'U' && state[14] === 'U') {
          pushMoves(fRUR);
        } else if (state[2] === 'U' && state[22] === 'U') {
          pushMoves(['U', ...fRUR]);
        } else if (state[2] === 'U' && state[10] === 'U') {
          // L-shape at UB & UL
          pushMoves(fRUR);
        } else if (state[2] === 'U' && state[14] === 'U') {
          pushMoves(["U'", ...fRUR]);
        } else if (state[14] === 'U' && state[22] === 'U') {
          pushMoves(['U2', ...fRUR]);
        } else if (state[22] === 'U' && state[10] === 'U') {
          pushMoves(['U', ...fRUR]);
        } else {
          // Dot case
          pushMoves(fRUR);
        }
      }
    }

    // 4B. Orient U corners (all 4 U corners have 'U' on U face: slots 0, 4, 20, 24)
    const uCornerTops = [0, 4, 20, 24];
    const SUNE = ['R', 'U', "R'", 'U', 'R', 'U2', "R'"];
    let ollGuard = 0;
    while (!uCornerTops.every(i => state[i] === 'U') && ollGuard++ < 8) {
      const countU = uCornerTops.filter(i => state[i] === 'U').length;
      if (countU === 1) {
        // Rotate U until the single U corner is at UFL (20)
        while (state[20] !== 'U') pushMoves(['U']);
        pushMoves(SUNE);
      } else if (countU === 0) {
        // Rotate U until UFL's left sticker (104, L(0,4)) is 'U'
        while (state[104] !== 'U') pushMoves(['U']);
        pushMoves(SUNE);
      } else {
        // countU === 2: rotate U until UFL's front sticker (50, F(0,0)) is 'U'
        while (state[50] !== 'U') pushMoves(['U']);
        pushMoves(SUNE);
      }
    }

    // 5. 2-Look PLL:
    // 5A. Permute U corners (using T-perm & Y-perm)
    const T_PERM = ['R', 'U', "R'", "U'", "R'", 'F', 'R2', "U'", "R'", "U'", 'R', 'U', "R'", "F'"];
    const Y_PERM = ['F', 'R', "U'", "R'", "U'", 'R', 'U', "R'", "F'", 'R', 'U', "R'", "U'", "R'", 'F', 'R', "F'"];
    const cornersAligned = (st) =>
      st[50] === st[54] && st[25] === st[29] && st[125] === st[129] && st[100] === st[104];

    if (!cornersAligned(state)) {
      // Check if there are headlights (two matching corner stickers on one side)
      let foundHeadlights = false;
      for (let u = 0; u < 4; u++) {
        if (state[100] === state[104]) { // Headlights on L -> T-perm
          pushMoves(T_PERM);
          foundHeadlights = true;
          break;
        }
        pushMoves(['U']);
      }
      if (!foundHeadlights) {
        pushMoves(Y_PERM);
      }
    }

    // 5B. Permute U edges (Ua-perm, Ub-perm, H-perm, Z-perm) + final AUF
    const UA_PERM = ['R', "U'", 'R', 'U', 'R', 'U', 'R', "U'", "R'", "U'", 'R2'];
    const UB_PERM = ['R2', 'U', 'R', 'U', "R'", "U'", "R'", "U'", "R'", 'U', "R'"];
    let pllGuard = 0;
    while (!isUEdgesPermuted(state) && pllGuard++ < 4) {
      // Check if any side is completely solved (3 matching stickers)
      let solvedSide = -1;
      for (let u = 0; u < 4; u++) {
        if (state[125] === state[127] && state[127] === state[129]) { // B side solved
          solvedSide = u;
          break;
        }
        pushMoves(['U']);
      }
      if (solvedSide !== -1) {
        // Check whether Ua or Ub solves it
        const candA = M.applyMoves(state, UA_PERM);
        if (isUEdgesPermuted(candA)) pushMoves(UA_PERM);
        else pushMoves(UB_PERM);
      } else {
        pushMoves(UA_PERM);
      }
    }

    // Final U alignment (AUF)
    for (let u = 0; u < 4; u++) {
      if (state[50] === 'F') break;
      pushMoves(['U']);
    }

    return { state, moves };
  }

  function isUEdgesPermuted(st) {
    return (
      st[50] === st[52] && st[52] === st[54] &&
      st[25] === st[27] && st[27] === st[29] &&
      st[125] === st[127] && st[127] === st[129] &&
      st[100] === st[102] && st[102] === st[104]
    );
  }

  function crossSig(st, maxK) {
    // Positions of cross edges 0..k
    const targets = [
      ['D', 'F'], ['D', 'R'], ['D', 'B'], ['D', 'L']
    ];
    let sig = '';
    for (let i = 0; i <= maxK; i++) {
      const cA = targets[i][0], cB = targets[i][1];
      for (let mi = 0; mi < 12; mi++) {
        const idxA = M.MIDGE_SLOTS[mi][0], idxB = M.MIDGE_SLOTS[mi][1];
        if (st[idxA] === cA && st[idxB] === cB) {
          sig += mi + 'a,';
          break;
        }
        if (st[idxA] === cB && st[idxB] === cA) {
          sig += mi + 'b,';
          break;
        }
      }
    }
    return sig;
  }

  // ==================== FULL 5x5x5 SOLVE ENTRYPOINT ====================

  function solveCube(facelets) {
    const val = M.validateFacelets(facelets);
    if (!val.ok) {
      throw new Error(val.error);
    }

    const solved = M.createSolvedFacelets();
    if (facelets === solved) return [];

    const alignMoves = val.alignMoves.slice();
    let state = M.applyMoves(facelets, alignMoves);
    if (state === solved) return optimizeMoves(alignMoves);

    const cRes = solveCenters(state);
    state = cRes.state;

    const eRes = solveEdges(state);
    state = eRes.state;

    const rRes = solve3x3(state);
    state = rRes.state;

    if (state !== solved) {
      throw new Error('Solver did not reach solved state');
    }

    return [
      ...alignMoves,
      ...optimizeMoves([...cRes.moves, ...eRes.moves, ...rRes.moves])
    ];
  }

  global.HydrogenCubeSolver = {
    solveCube,
    solveCenters,
    solveEdges,
    solve3x3,
    optimizeMoves
  };
})(typeof window !== 'undefined' ? window : globalThis);
