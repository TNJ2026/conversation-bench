// Application controller, animation scheduler, UI wiring, and window.benchCube API.
(function (root) {
  'use strict';

  var Cube5 = root.Cube5;
  var Val = root.CubeValidator;
  var Solver = root.CubeSolver;
  var CubeRenderer = root.CubeRenderer;

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function initApp() {
    var canvas = document.getElementById('cube-canvas');
    var btnScramble = document.querySelector('[data-testid="cube-scramble"]');
    var inputImport = document.querySelector('[data-testid="cube-import-input"]');
    var btnImport = document.querySelector('[data-testid="cube-import"]');
    var btnSolve = document.querySelector('[data-testid="cube-solve"]');
    var btnReset = document.querySelector('[data-testid="cube-reset"]');
    var elError = document.querySelector('[data-testid="cube-error"]');

    var elStatus = document.getElementById('status-text');
    var elMoveCount = document.getElementById('move-count');
    var elProgress = document.getElementById('progress-text');
    var elLogBox = document.getElementById('move-log-box');
    var elSpeedSelect = document.getElementById('speed-select');
    var btnResetView = document.getElementById('btn-reset-view');

    var renderer = new CubeRenderer(canvas);
    window.addEventListener('resize', function () { renderer.resize(); });

    // Core logical state
    var state = {
      facelets: Cube5.SOLVED_FACELETS,
      animating: false,
      moveLog: []
    };

    // Monotonic cancellation token: incremented on reset() or successful import()
    var runToken = 0;
    var activeRaf = null;
    var activeTimer = null;

    function getMoveDurationMs(mode) {
      var speed = elSpeedSelect ? elSpeedSelect.value : 'fast';
      if (mode === 'scramble') {
        return speed === 'slow' ? 140 : (speed === 'normal' ? 80 : 48);
      }
      // Solve playback duration per turn (always >= 2 animation frames so every turn visibly rotates)
      return speed === 'slow' ? 150 : (speed === 'normal' ? 75 : 32);
    }

    function showError(msg) {
      elError.textContent = msg;
      elError.hidden = false;
    }

    function hideError() {
      elError.textContent = '';
      elError.hidden = true;
    }

    function syncUI(statusMsg, progressMsg) {
      if (statusMsg !== undefined) elStatus.textContent = statusMsg;
      if (progressMsg !== undefined) elProgress.textContent = progressMsg;
      elMoveCount.textContent = String(state.moveLog.length);
      btnSolve.disabled = state.animating;
      btnScramble.disabled = state.animating;

      if (state.moveLog.length === 0) {
        elLogBox.textContent = '（暂无转动记录）';
      } else {
        elLogBox.textContent = state.moveLog.join(' ');
        elLogBox.scrollTop = elLogBox.scrollHeight;
      }
    }

    function cancelActiveRun() {
      runToken++;
      if (activeRaf !== null) {
        cancelAnimationFrame(activeRaf);
        activeRaf = null;
      }
      if (activeTimer !== null) {
        clearTimeout(activeTimer);
        activeTimer = null;
      }
      renderer.setActiveAnim(null);
      state.animating = false;
    }

    // Play a single move animation in 3D, committing logical state & moveLog ONLY upon completion
    function playSingleMove(moveStr, durationMs, token, onDone) {
      var parsed = Cube5.parseMove(moveStr);
      if (!parsed) {
        onDone();
        return;
      }
      // Target angle in radians: turns=1 -> +90 deg, turns=3 -> -90 deg, turns=2 -> +180 deg
      var targetAngle = parsed.turns === 3
        ? -Math.PI / 2
        : (parsed.turns === 2 ? Math.PI : Math.PI / 2);

      var startTime = null;
      var framesRendered = 0;

      function step(ts) {
        if (token !== runToken) {
          activeRaf = null;
          return;
        }
        if (startTime === null) startTime = ts;
        var elapsed = ts - startTime;
        var rawT = durationMs > 0 ? Math.min(1, elapsed / durationMs) : 1;
        framesRendered++;

        // Ensure at least 1 intermediate rotated frame is painted before committing
        if (rawT < 1 || framesRendered < 2) {
          var visualT = rawT >= 1 ? 0.65 : easeInOutCubic(rawT);
          renderer.setActiveAnim({
            face: parsed.face,
            startLayer: parsed.startLayer,
            endLayer: parsed.endLayer,
            turns: parsed.turns,
            angle: targetAngle * visualT
          });
          activeRaf = requestAnimationFrame(step);
          return;
        }

        // Animation complete: clear anim transform, commit logical state, record move!
        activeRaf = null;
        if (token !== runToken) return;

        state.facelets = Cube5.applyMove(state.facelets, parsed.notation);
        state.moveLog.push(parsed.notation);
        renderer.activeAnim = null;
        renderer.setFacelets(state.facelets);
        onDone();
      }

      activeRaf = requestAnimationFrame(step);
    }

    function playMoveQueue(moves, mode, token, label) {
      var idx = 0;
      var total = moves.length;

      function next() {
        if (token !== runToken) return;
        if (idx >= total) {
          state.animating = false;
          var doneMsg = Cube5.isSolved(state.facelets) ? '已复原' : '就绪';
          syncUI(doneMsg, total > 0 ? (total + ' / ' + total) : '');
          return;
        }

        var mv = moves[idx];
        syncUI(label + '：' + mv, (idx + 1) + ' / ' + total);
        var dur = getMoveDurationMs(mode);

        playSingleMove(mv, dur, token, function () {
          if (token !== runToken) return;
          idx++;
          elMoveCount.textContent = String(state.moveLog.length);
          next();
        });
      }

      next();
    }

    // Generate a 24-move scramble containing both outer layers and inner layers
    function generateScrambleMoves(count) {
      var outerPool = [
        'U', "U'", 'U2', 'R', "R'", 'R2', 'F', "F'", 'F2',
        'D', "D'", 'D2', 'L', "L'", 'L2', 'B', "B'", 'B2'
      ];
      var innerPool = [
        'Uw', "Uw'", 'Rw', "Rw'", 'Fw', "Fw'", 'Dw', "Dw'", 'Lw', "Lw'", 'Bw', "Bw'",
        '2U', "2U'", '2R', "2R'", '2F', "2F'", '2D', "2D'", '2L', "2L'", '2B', "2B'",
        '3U', "3U'", '3R', "3R'", '3F', "3F'", '3Rw', '2-3Rw', '2-3Uw'
      ];

      var seq = [];
      var lastFace = '';
      var hasOuter = false;
      var hasInner = false;

      for (var i = 0; i < count; i++) {
        var pickInner = (i % 2 === 1);
        var pool = pickInner ? innerPool : outerPool;
        var mv = '';
        for (var tries = 0; tries < 10; tries++) {
          mv = pool[Math.floor(Math.random() * pool.length)];
          var p = Cube5.parseMove(mv);
          if (p.face !== lastFace) {
            lastFace = p.face;
            break;
          }
        }
        if (pickInner) hasInner = true;
        else hasOuter = true;
        seq.push(mv);
      }

      // Guarantee both outer and inner layer turns are present
      if (!hasOuter) seq[0] = 'R';
      if (!hasInner) seq[1] = '2U';
      return seq;
    }

    // --- Event Handlers ---
    btnScramble.addEventListener('click', function () {
      if (state.animating) return;
      hideError();
      var myToken = ++runToken;
      state.animating = true;
      var moves = generateScrambleMoves(24);
      syncUI('正在打乱…', '0 / ' + moves.length);
      playMoveQueue(moves, 'scramble', myToken, '打乱');
    });

    btnImport.addEventListener('click', function () {
      var raw = inputImport.value;
      var res = Val.validateFacelets(raw);
      if (!res.valid) {
        // Invalid/unreachable: show error, preserve current state AND moveLog!
        showError(res.error);
        return;
      }

      // Valid import: cancel any running work, update baseline, clear moveLog
      cancelActiveRun();
      hideError();
      state.facelets = res.facelets;
      state.moveLog = [];
      renderer.setFacelets(state.facelets);
      syncUI(Cube5.isSolved(state.facelets) ? '已导入（已复原）' : '已导入合法局面', '');
    });

    btnSolve.addEventListener('click', function () {
      if (state.animating) return;
      hideError();

      if (Cube5.isSolved(state.facelets)) {
        syncUI('已复原', '');
        return;
      }

      var myToken = ++runToken;
      state.animating = true;
      syncUI('正在计算还原步骤…', '');

      // Run solver asynchronously so UI paints immediately and reset() can cancel cleanly
      var startFacelets = state.facelets;
      activeTimer = setTimeout(function () {
        activeTimer = null;
        if (myToken !== runToken) return;

        var moves;
        try {
          moves = Solver.solve(startFacelets);
        } catch (err) {
          if (myToken !== runToken) return;
          state.animating = false;
          showError('求解失败：' + (err && err.message ? err.message : String(err)));
          syncUI('求解出错', '');
          return;
        }

        if (myToken !== runToken) return;

        if (moves.length === 0) {
          state.animating = false;
          syncUI('已复原', '');
          return;
        }

        playMoveQueue(moves, 'solve', myToken, '求解');
      }, 16);
    });

    btnReset.addEventListener('click', function () {
      cancelActiveRun();
      hideError();
      state.facelets = Cube5.SOLVED_FACELETS;
      state.moveLog = [];
      renderer.setFacelets(state.facelets);
      syncUI('已重置', '');
    });

    if (btnResetView) {
      btnResetView.addEventListener('click', function () {
        renderer.resetView();
      });
    }

    // Expose required benchmark contract API
    root.benchCube = {
      getState: function () {
        return {
          facelets: state.facelets,
          animating: state.animating,
          moveLog: state.moveLog.slice()
        };
      }
    };

    // Initial render
    hideError();
    renderer.setFacelets(state.facelets);
    syncUI('就绪', '');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})(window);
