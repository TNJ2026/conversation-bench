(function (global) {
  'use strict';

  const M = global.HydrogenCubeModel;
  const S = global.HydrogenCubeSolver;
  const R = global.HydrogenCubeRenderer;

  const canvas = document.querySelector('[data-testid="cube-view"]');
  const btnScramble = document.querySelector('[data-testid="cube-scramble"]');
  const inputImport = document.querySelector('[data-testid="cube-import-input"]');
  const btnImport = document.querySelector('[data-testid="cube-import"]');
  const btnSolve = document.querySelector('[data-testid="cube-solve"]');
  const btnReset = document.querySelector('[data-testid="cube-reset"]');
  const elError = document.querySelector('[data-testid="cube-error"]');

  const elMoveCount = document.getElementById('status-moves');
  const elStatusText = document.getElementById('status-text');
  const elSpeedRange = document.getElementById('speed-range');
  const elSpeedValue = document.getElementById('speed-value');

  const renderer = R.createCubeRenderer(canvas);

  // Core state
  let facelets = M.createSolvedFacelets();
  let animating = false;
  let moveLog = [];
  let currentOpId = 0;

  // Animation queue state
  let moveQueue = [];
  let activeAnim = null;
  let moveDurationMs = 20;

  function easeInOutQuad(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  function updateUI() {
    btnSolve.disabled = animating;
    btnScramble.disabled = animating;
    btnImport.disabled = animating;
    if (elMoveCount) elMoveCount.textContent = String(moveLog.length);
    if (elStatusText) {
      if (animating) {
        elStatusText.textContent = moveQueue.length > 0 || activeAnim ? '旋转播放中…' : '正在计算求解…';
      } else {
        elStatusText.textContent = facelets === M.createSolvedFacelets() ? '已复原' : '就绪';
      }
    }
  }

  function showError(msg) {
    elError.textContent = msg;
    elError.hidden = false;
  }

  function hideError() {
    elError.textContent = '';
    elError.hidden = true;
  }

  function playQueue(opId, onDone) {
    if (opId !== currentOpId) return;

    if (!activeAnim) {
      if (moveQueue.length === 0) {
        animating = false;
        updateUI();
        if (onDone) onDone();
        return;
      }
      const nextMove = moveQueue.shift();
      activeAnim = {
        move: nextMove,
        parsed: M.parseMove(nextMove),
        startTime: performance.now(),
        angle: 0
      };
    }

    const stepFrame = (now) => {
      if (opId !== currentOpId) return;
      if (!activeAnim) return;

      const elapsed = now - activeAnim.startTime;
      const rawT = Math.min(1, elapsed / moveDurationMs);
      const easedT = easeInOutQuad(rawT);
      activeAnim.angle = activeAnim.parsed.angleRad * easedT;

      if (rawT >= 1) {
        // Commit logical state ONLY after the move animation completes
        facelets = M.applyMove(facelets, activeAnim.move);
        moveLog.push(activeAnim.move);
        activeAnim = null;
        updateUI();
        playQueue(opId, onDone);
      } else {
        global.requestAnimationFrame(stepFrame);
      }
    };

    global.requestAnimationFrame(stepFrame);
  }

  // Continuous render loop for smooth camera orbit + active animations
  function renderLoop() {
    renderer.render(facelets, activeAnim);
    global.requestAnimationFrame(renderLoop);
  }
  global.requestAnimationFrame(renderLoop);

  // Actions
  btnScramble.addEventListener('click', () => {
    if (animating) return;
    hideError();
    const opId = ++currentOpId;
    animating = true;
    moveQueue = M.generateScramble(26);
    activeAnim = null;
    updateUI();
    playQueue(opId);
  });

  btnImport.addEventListener('click', () => {
    if (animating) return;
    const raw = (inputImport.value || '').trim();
    const val = M.validateFacelets(raw);
    if (!val.ok) {
      showError(val.error);
      return;
    }
    hideError();
    facelets = raw;
    moveLog = [];
    activeAnim = null;
    moveQueue = [];
    updateUI();
  });

  btnSolve.addEventListener('click', () => {
    if (animating) return;
    hideError();
    const solved = M.createSolvedFacelets();
    if (facelets === solved) {
      updateUI();
      return;
    }

    const opId = ++currentOpId;
    animating = true;
    activeAnim = null;
    moveQueue = [];
    updateUI();

    const startFacelets = facelets;
    global.setTimeout(() => {
      if (opId !== currentOpId) return;
      try {
        const solution = S.solveCube(startFacelets);
        if (opId !== currentOpId) return;
        moveQueue = solution;
        updateUI();
        playQueue(opId);
      } catch (err) {
        if (opId !== currentOpId) return;
        animating = false;
        showError('求解失败：' + (err && err.message ? err.message : String(err)));
        updateUI();
      }
    }, 0);
  });

  btnReset.addEventListener('click', () => {
    currentOpId++;
    animating = false;
    activeAnim = null;
    moveQueue = [];
    facelets = M.createSolvedFacelets();
    moveLog = [];
    hideError();
    updateUI();
  });

  if (elSpeedRange) {
    elSpeedRange.addEventListener('input', () => {
      moveDurationMs = parseInt(elSpeedRange.value, 10) || 45;
      if (elSpeedValue) elSpeedValue.textContent = moveDurationMs + ' ms/步';
    });
  }

  // Acceptance contract
  global.benchCube = {
    getState: function () {
      return {
        facelets: facelets,
        animating: animating,
        moveLog: moveLog.slice()
      };
    }
  };

  updateUI();
})(window);
