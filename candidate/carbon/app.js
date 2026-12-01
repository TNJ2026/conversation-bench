(function () {
  'use strict';

  var Core = window.CarbonCubeCore;
  var Solver = window.CarbonCubeSolver;
  var RendererMod = window.CarbonCubeRenderer;

  // ==================== DOM ELEMENTS ====================
  var canvas = document.querySelector('[data-testid="cube-view"]');
  var btnScramble = document.querySelector('[data-testid="cube-scramble"]');
  var inputImport = document.querySelector('[data-testid="cube-import-input"]');
  var btnImport = document.querySelector('[data-testid="cube-import"]');
  var btnSolve = document.querySelector('[data-testid="cube-solve"]');
  var btnReset = document.querySelector('[data-testid="cube-reset"]');
  var errorBox = document.querySelector('[data-testid="cube-error"]');

  var btnResetView = document.getElementById('btn-reset-view');
  var btnCopyState = document.getElementById('btn-copy-state');
  var speedSelect = document.getElementById('anim-speed');
  var statusBadge = document.getElementById('status-badge');
  var moveCountEl = document.getElementById('move-count');
  var moveLogBox = document.getElementById('move-log-box');
  var quickTurnBar = document.getElementById('quick-turn-bar');

  var renderer = RendererMod.createCubeRenderer(canvas);

  // ==================== CORE RUNTIME STATE ====================
  var currentFacelets = Core.SOLVED_FACELETS;
  var completedMoveLog = [];
  var isCalculating = false;
  var isPlaying = false;

  // Monotonically incremented cancellation token; invalidated on reset/import
  var activeRunId = 0;
  var activeWorker = null;
  var activeWorkerUrl = null;
  var activeRafId = null;
  var activeFallbackTimer = null;

  function isBusy() {
    return isCalculating || isPlaying;
  }

  function getTurnDurationMs() {
    var val = speedSelect ? parseInt(speedSelect.value, 10) : 36;
    return Number.isFinite(val) && val >= 16 ? val : 36;
  }

  // ==================== ERROR DISPLAY & UI SYNC ====================
  function hideImportError() {
    errorBox.hidden = true;
    errorBox.textContent = '';
  }

  function showImportError(msg) {
    errorBox.textContent = msg;
    errorBox.hidden = false;
  }

  function updateUI(progressText) {
    var busy = isBusy();
    btnSolve.disabled = busy;
    btnScramble.disabled = busy;
    btnImport.disabled = busy;

    var quickBtns = quickTurnBar ? quickTurnBar.querySelectorAll('button') : [];
    for (var i = 0; i < quickBtns.length; i++) {
      quickBtns[i].disabled = busy;
    }

    moveCountEl.textContent = String(completedMoveLog.length);
    moveLogBox.textContent = completedMoveLog.length > 0 ? completedMoveLog.join(' ') : '（暂无记录）';

    if (isCalculating) {
      statusBadge.textContent = '求解计算中…';
      statusBadge.className = 'badge badge-working';
    } else if (isPlaying) {
      statusBadge.textContent = progressText || '旋转播放中…';
      statusBadge.className = 'badge badge-working';
    } else if (currentFacelets === Core.SOLVED_FACELETS) {
      statusBadge.textContent = '已复原';
      statusBadge.className = 'badge badge-solved';
    } else {
      statusBadge.textContent = '待复原';
      statusBadge.className = 'badge badge-scrambled';
    }
  }

  // ==================== CANCELLATION PRIMITIVE ====================
  function cancelActiveExecution() {
    activeRunId++;
    if (activeWorker) {
      try {
        activeWorker.terminate();
      } catch (_) {}
      activeWorker = null;
    }
    if (activeWorkerUrl) {
      try {
        URL.revokeObjectURL(activeWorkerUrl);
      } catch (_) {}
      activeWorkerUrl = null;
    }
    if (activeRafId !== null) {
      window.cancelAnimationFrame(activeRafId);
      activeRafId = null;
    }
    if (activeFallbackTimer !== null) {
      window.clearTimeout(activeFallbackTimer);
      activeFallbackTimer = null;
    }
    isCalculating = false;
    isPlaying = false;
    renderer.setActiveTurn(null);
  }

  // ==================== STEP-BY-STEP MOVE ANIMATOR ====================
  // Strictly plays each move visually in the 3D view and commits logical state ONLY when each move finishes!
  function playMoveSequence(moves, runId) {
    if (runId !== activeRunId) return;
    if (!moves || moves.length === 0) {
      isCalculating = false;
      isPlaying = false;
      renderer.setActiveTurn(null);
      renderer.setFacelets(currentFacelets);
      updateUI();
      return;
    }

    isCalculating = false;
    isPlaying = true;

    var total = moves.length;
    var index = 0;
    var currentParsed = Core.parseMove(moves[0]);
    var moveStartTime = null;
    var renderedMidFrame = false;

    updateUI('旋转播放中 (1 / ' + total + ')');

    function easeInOutQuad(t) {
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    }

    function stepFrame(now) {
      if (runId !== activeRunId) return;

      if (moveStartTime === null) {
        moveStartTime = now;
      }

      var duration = getTurnDurationMs();
      if (Math.abs(currentParsed.angleSign) === 2) {
        duration = Math.round(duration * 1.22);
      }

      var rawT = (now - moveStartTime) / duration;

      // Guarantee every single move renders at least one genuine intermediate 3D rotation frame
      // before committing its logical state on a subsequent frame!
      if (!renderedMidFrame) {
        var midT = Math.min(0.75, Math.max(0.28, rawT));
        var easedMid = easeInOutQuad(midT);
        var midAngle = -currentParsed.angleSign * (Math.PI / 2) * easedMid;
        renderer.setActiveTurn({
          face: currentParsed.face,
          minLayer: currentParsed.minLayer,
          maxLayer: currentParsed.maxLayer,
          angleRad: midAngle
        });
        renderedMidFrame = true;
        activeRafId = window.requestAnimationFrame(stepFrame);
        return;
      }

      if (rawT < 1) {
        var eased = easeInOutQuad(Math.max(0, rawT));
        var angleRad = -currentParsed.angleSign * (Math.PI / 2) * eased;
        renderer.setActiveTurn({
          face: currentParsed.face,
          minLayer: currentParsed.minLayer,
          maxLayer: currentParsed.maxLayer,
          angleRad: angleRad
        });
        activeRafId = window.requestAnimationFrame(stepFrame);
        return;
      }

      // Current move finished rotating: commit logical facelets & moveLog now!
      var finishedToken = moves[index];
      currentFacelets = Core.applyMove(currentFacelets, finishedToken);
      completedMoveLog.push(finishedToken);
      renderer.setActiveTurn(null);
      renderer.setFacelets(currentFacelets);

      index++;
      if (index >= total) {
        activeRafId = null;
        isPlaying = false;
        updateUI();
        moveLogBox.scrollTop = moveLogBox.scrollHeight;
        return;
      }

      currentParsed = Core.parseMove(moves[index]);
      moveStartTime = now;
      renderedMidFrame = false;
      updateUI('旋转播放中 (' + (index + 1) + ' / ' + total + ')');
      moveLogBox.scrollTop = moveLogBox.scrollHeight;
      activeRafId = window.requestAnimationFrame(stepFrame);
    }

    activeRafId = window.requestAnimationFrame(stepFrame);
  }

  // ==================== ASYNC SOLVE LAUNCHER (BLOB WORKER + FALLBACK) ====================
  function startAsyncSolve() {
    if (isBusy()) return;
    hideImportError();

    // Even when already solved, check state cleanly
    if (currentFacelets === Core.SOLVED_FACELETS) {
      updateUI();
      return;
    }

    var runId = ++activeRunId;
    var snapshotFacelets = currentFacelets;
    isCalculating = true;
    updateUI();

    var workerScript = [
      '(' + Core._factory.toString() + ')(self);',
      '(' + Solver._factory.toString() + ')(self);',
      'self.onmessage = function (ev) {',
      '  var d = ev.data;',
      '  try {',
      '    var moves = self.CarbonCubeSolver.solve(d.facelets);',
      '    self.postMessage({ runId: d.runId, ok: true, moves: moves });',
      '  } catch (err) {',
      '    self.postMessage({ runId: d.runId, ok: false, error: String((err && err.message) || err) });',
      '  }',
      '};'
    ].join('\n');

    var launchedWorker = false;
    if (typeof window.Worker === 'function' && typeof window.Blob === 'function' && window.URL && window.URL.createObjectURL) {
      try {
        var blob = new Blob([workerScript], { type: 'application/javascript' });
        var url = URL.createObjectURL(blob);
        var worker = new Worker(url);
        activeWorker = worker;
        activeWorkerUrl = url;
        launchedWorker = true;

        worker.onmessage = function (ev) {
          var res = ev.data;
          if (!res || res.runId !== activeRunId) return;
          if (activeWorker) {
            activeWorker.terminate();
            activeWorker = null;
          }
          if (activeWorkerUrl) {
            URL.revokeObjectURL(activeWorkerUrl);
            activeWorkerUrl = null;
          }
          if (!res.ok) {
            isCalculating = false;
            updateUI();
            return;
          }
          playMoveSequence(res.moves, runId);
        };

        worker.onerror = function () {
          if (runId !== activeRunId) return;
          if (activeWorker) {
            activeWorker.terminate();
            activeWorker = null;
          }
          if (activeWorkerUrl) {
            URL.revokeObjectURL(activeWorkerUrl);
            activeWorkerUrl = null;
          }
          // Fallback to async timer if Blob Worker encountered file:// policy restriction
          runFallbackTimerSolve(snapshotFacelets, runId);
        };

        worker.postMessage({ runId: runId, facelets: snapshotFacelets });
      } catch (_) {
        launchedWorker = false;
      }
    }

    if (!launchedWorker) {
      runFallbackTimerSolve(snapshotFacelets, runId);
    }
  }

  function runFallbackTimerSolve(snapshotFacelets, runId) {
    activeFallbackTimer = window.setTimeout(function () {
      activeFallbackTimer = null;
      if (runId !== activeRunId) return;
      try {
        var moves = Solver.solve(snapshotFacelets);
        if (runId !== activeRunId) return;
        playMoveSequence(moves, runId);
      } catch (_) {
        if (runId !== activeRunId) return;
        isCalculating = false;
        updateUI();
      }
    }, 24);
  }

  // ==================== BUTTON HANDLERS ====================

  // 1. Scramble: contains outer layer AND inner layer moves
  btnScramble.addEventListener('click', function () {
    if (isBusy()) return;
    hideImportError();
    var scrambleMoves = Core.generateScramble();
    currentFacelets = Core.applyMoves(currentFacelets, scrambleMoves);
    completedMoveLog.push.apply(completedMoveLog, scrambleMoves);
    renderer.setFacelets(currentFacelets);
    updateUI();
    moveLogBox.scrollTop = moveLogBox.scrollHeight;
  });

  // 2. Import 150-char URFDLB state
  btnImport.addEventListener('click', function () {
    if (isBusy()) return;
    var raw = inputImport.value;
    var result = Core.validateFacelets(raw);
    if (!result.valid) {
      // Unreachable or malformed: show error AND strictly preserve current state & completed moveLog!
      showImportError(result.error);
      return;
    }
    hideImportError();
    currentFacelets = result.facelets;
    completedMoveLog = [];
    renderer.setActiveTurn(null);
    renderer.setFacelets(currentFacelets);
    updateUI();
  });

  // 3. Solve from currentFacelets (never reversing history!)
  btnSolve.addEventListener('click', function () {
    startAsyncSolve();
  });

  // 4. Reset: immediately cancels active computation & animation, restores solved state, clears moveLog
  btnReset.addEventListener('click', function () {
    cancelActiveExecution();
    hideImportError();
    currentFacelets = Core.SOLVED_FACELETS;
    completedMoveLog = [];
    renderer.setFacelets(currentFacelets);
    updateUI();
  });

  // Auxiliary controls (do not affect test contract)
  if (btnResetView) {
    btnResetView.addEventListener('click', function () {
      renderer.resetCamera();
    });
  }

  if (btnCopyState) {
    btnCopyState.addEventListener('click', function () {
      inputImport.value = currentFacelets;
      hideImportError();
    });
  }

  if (quickTurnBar) {
    quickTurnBar.addEventListener('click', function (ev) {
      var target = ev.target.closest('button[data-move]');
      if (!target || isBusy()) return;
      var mv = target.getAttribute('data-move');
      if (!Core.parseMove(mv)) return;
      hideImportError();
      var runId = ++activeRunId;
      playMoveSequence([mv], runId);
    });
  }

  // ==================== ACCEPTANCE CONTRACT API ====================
  window.benchCube = {
    getState: function () {
      return {
        facelets: String(currentFacelets),
        animating: Boolean(isBusy()),
        moveLog: completedMoveLog.slice()
      };
    }
  };

  // Initial render
  hideImportError();
  renderer.setFacelets(currentFacelets);
  updateUI();
})();
