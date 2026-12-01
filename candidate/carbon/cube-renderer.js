(function (root) {
  'use strict';

  var Core = root.CarbonCubeCore;

  var COLOR_PALETTE = {
    U: '#f8fafc', // White
    R: '#ef4444', // Red
    F: '#22c55e', // Green
    D: '#facc15', // Yellow
    L: '#f97316', // Orange
    B: '#3b82f6'  // Blue
  };

  var PLASTIC_BASE = [24, 29, 38];

  // Build static mesh of all 98 surface cubies in {-2,-1,0,1,2}^3
  function buildCubieMesh() {
    var cubies = [];
    var faceSpecs = [
      { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
      { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
      { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
      { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
      { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
      { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] }
    ];

    var HALF_BODY = 0.482;
    var HALF_STICKER = 0.405;

    function makeQuad(cx, cy, cz, n, u, v, halfExtent, normalOffset) {
      var ox = cx + n[0] * normalOffset;
      var oy = cy + n[1] * normalOffset;
      var oz = cz + n[2] * normalOffset;
      var signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      return signs.map(function (sg) {
        var su = sg[0] * halfExtent;
        var sv = sg[1] * halfExtent;
        return [
          ox + u[0] * su + v[0] * sv,
          oy + u[1] * su + v[1] * sv,
          oz + u[2] * su + v[2] * sv
        ];
      });
    }

    for (var x = -2; x <= 2; x++) {
      for (var y = -2; y <= 2; y++) {
        for (var z = -2; z <= 2; z++) {
          if (Math.abs(x) !== 2 && Math.abs(y) !== 2 && Math.abs(z) !== 2) continue;

          var faces = [];
          for (var f = 0; f < 6; f++) {
            var sp = faceSpecs[f];
            var n = sp.n;
            var proj = x * n[0] + y * n[1] + z * n[2];
            var stickerIdx = -1;
            var stickerVerts = null;
            if (proj === 2) {
              var key = (x + n[0]) + ',' + (y + n[1]) + ',' + (z + n[2]);
              stickerIdx = Core.COORD_TO_INDEX[key];
              stickerVerts = makeQuad(x, y, z, n, sp.u, sp.v, HALF_STICKER, HALF_BODY + 0.003);
            }
            faces.push({
              normal: n,
              center: [x + n[0] * HALF_BODY, y + n[1] * HALF_BODY, z + n[2] * HALF_BODY],
              bodyVerts: makeQuad(x, y, z, n, sp.u, sp.v, HALF_BODY, HALF_BODY),
              stickerIdx: stickerIdx,
              stickerVerts: stickerVerts
            });
          }

          cubies.push({
            pos: [x, y, z],
            faces: faces
          });
        }
      }
    }
    return cubies;
  }

  // Rotate 3D vector p around unit axis n by right-hand angle rad
  function rotateAxisAngle(p, n, cosA, sinA) {
    var dot = p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
    var cx = n[1] * p[2] - n[2] * p[1];
    var cy = n[2] * p[0] - n[0] * p[2];
    var cz = n[0] * p[1] - n[1] * p[0];
    var oneMinusCos = 1 - cosA;
    return [
      p[0] * cosA + cx * sinA + n[0] * dot * oneMinusCos,
      p[1] * cosA + cy * sinA + n[1] * dot * oneMinusCos,
      p[2] * cosA + cz * sinA + n[2] * dot * oneMinusCos
    ];
  }

  function shadeHex(hex, factor) {
    var r = parseInt(hex.slice(1, 3), 16);
    var g = parseInt(hex.slice(3, 5), 16);
    var b = parseInt(hex.slice(5, 7), 16);
    var nr = Math.min(255, Math.max(0, Math.round(r * factor)));
    var ng = Math.min(255, Math.max(0, Math.round(g * factor)));
    var nb = Math.min(255, Math.max(0, Math.round(b * factor)));
    return 'rgb(' + nr + ',' + ng + ',' + nb + ')';
  }

  function createCubeRenderer(canvas) {
    var ctx = canvas.getContext('2d');
    var cubies = buildCubieMesh();

    // Camera orbit angles (pure view state; never mutates logical cube state!)
    var yaw = -0.60;   // ~ -34.4 deg (shows +Z Front and +X Right)
    var pitch = 0.46;  // ~ +26.4 deg (shows +Y Up)

    var currentFacelets = Core.SOLVED_FACELETS;
    var activeTurn = null; // { face, minLayer, maxLayer, angleRad }

    var cssWidth = 520;
    var cssHeight = 520;

    function syncCanvasSize() {
      var rect = canvas.getBoundingClientRect();
      var w = Math.max(240, Math.round(rect.width || 520));
      var h = Math.max(240, Math.round(rect.height || 520));
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      cssWidth = w;
      cssHeight = h;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function applyCamera(v, cosY, sinY, cosP, sinP) {
      // 1. Yaw around world Y
      var x1 = v[0] * cosY + v[2] * sinY;
      var y1 = v[1];
      var z1 = -v[0] * sinY + v[2] * cosY;
      // 2. Pitch around camera X (positive pitch tilts top +Y toward viewer +Z)
      var x2 = x1;
      var y2 = y1 * cosP - z1 * sinP;
      var z2 = y1 * sinP + z1 * cosP;
      return [x2, y2, z2];
    }

    var CAM_DIST = 12.6;
    var LIGHT_DIR = (function () {
      var lx = 0.36, ly = 0.68, lz = 0.88;
      var len = Math.hypot(lx, ly, lz);
      return [lx / len, ly / len, lz / len];
    })();

    function drawPoly(pts, fillStyle, strokeStyle, lineWidth) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      ctx.lineTo(pts[1][0], pts[1][1]);
      ctx.lineTo(pts[2][0], pts[2][1]);
      ctx.lineTo(pts[3][0], pts[3][1]);
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
      if (strokeStyle) {
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth || 1;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
    }

    function render() {
      syncCanvasSize();
      ctx.clearRect(0, 0, cssWidth, cssHeight);

      // Subtle radial studio backdrop glow inside canvas
      var cx = cssWidth * 0.5;
      var cy = cssHeight * 0.52;
      var grad = ctx.createRadialGradient(cx, cy, 20, cx, cy, Math.min(cssWidth, cssHeight) * 0.48);
      grad.addColorStop(0, 'rgba(56, 189, 248, 0.10)');
      grad.addColorStop(1, 'rgba(15, 23, 42, 0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cssWidth, cssHeight);

      var cosY = Math.cos(yaw), sinY = Math.sin(yaw);
      var cosP = Math.cos(pitch), sinP = Math.sin(pitch);
      var focal = Math.min(cssWidth, cssHeight) * 1.66;

      var hasTurn = Boolean(activeTurn && Math.abs(activeTurn.angleRad) > 1e-6);
      var turnAxis = hasTurn ? Core.FACE_NORMALS[activeTurn.face] : null;
      var cosA = hasTurn ? Math.cos(activeTurn.angleRad) : 1;
      var sinA = hasTurn ? Math.sin(activeTurn.angleRad) : 0;

      var renderQueue = [];

      for (var i = 0; i < cubies.length; i++) {
        var cubie = cubies[i];
        var inSlice = false;
        if (hasTurn) {
          var proj =
            cubie.pos[0] * turnAxis[0] +
            cubie.pos[1] * turnAxis[1] +
            cubie.pos[2] * turnAxis[2];
          var depth = 3 - proj; // 1..5 from activeTurn.face
          inSlice = depth >= activeTurn.minLayer && depth <= activeTurn.maxLayer;
        }

        for (var f = 0; f < 6; f++) {
          var face = cubie.faces[f];
          var wNormal = inSlice ? rotateAxisAngle(face.normal, turnAxis, cosA, sinA) : face.normal;
          var wCenter = inSlice ? rotateAxisAngle(face.center, turnAxis, cosA, sinA) : face.center;

          var cNormal = applyCamera(wNormal, cosY, sinY, cosP, sinP);
          var cCenter = applyCamera(wCenter, cosY, sinY, cosP, sinP);

          // View vector from face center to camera at (0, 0, CAM_DIST)
          var vx = -cCenter[0];
          var vy = -cCenter[1];
          var vz = CAM_DIST - cCenter[2];

          // Back-face culling
          if (cNormal[0] * vx + cNormal[1] * vy + cNormal[2] * vz <= 0) {
            continue;
          }

          var distSq = vx * vx + vy * vy + vz * vz;
          var ndotl = Math.max(0, cNormal[0] * LIGHT_DIR[0] + cNormal[1] * LIGHT_DIR[1] + cNormal[2] * LIGHT_DIR[2]);
          var lightFactor = 0.72 + 0.34 * ndotl;

          var projBody = new Array(4);
          for (var k = 0; k < 4; k++) {
            var bv = inSlice ? rotateAxisAngle(face.bodyVerts[k], turnAxis, cosA, sinA) : face.bodyVerts[k];
            var cb = applyCamera(bv, cosY, sinY, cosP, sinP);
            var s = focal / (CAM_DIST - cb[2]);
            projBody[k] = [cx + cb[0] * s, cy - cb[1] * s];
          }

          var projSticker = null;
          var stickerFill = null;
          if (face.stickerIdx >= 0) {
            projSticker = new Array(4);
            for (var sk = 0; sk < 4; sk++) {
              var sv = inSlice ? rotateAxisAngle(face.stickerVerts[sk], turnAxis, cosA, sinA) : face.stickerVerts[sk];
              var cs = applyCamera(sv, cosY, sinY, cosP, sinP);
              var ss = focal / (CAM_DIST - cs[2]);
              projSticker[sk] = [cx + cs[0] * ss, cy - cs[1] * ss];
            }
            var ch = currentFacelets.charAt(face.stickerIdx) || 'U';
            var baseHex = COLOR_PALETTE[ch] || '#f8fafc';
            stickerFill = shadeHex(baseHex, lightFactor);
          }

          var pr = Math.round(PLASTIC_BASE[0] * lightFactor);
          var pg = Math.round(PLASTIC_BASE[1] * lightFactor);
          var pb = Math.round(PLASTIC_BASE[2] * lightFactor);

          renderQueue.push({
            distSq: distSq,
            bodyPts: projBody,
            plasticColor: 'rgb(' + pr + ',' + pg + ',' + pb + ')',
            stickerPts: projSticker,
            stickerColor: stickerFill
          });
        }
      }

      // Painter's sort: furthest to nearest
      renderQueue.sort(function (a, b) {
        return b.distSq - a.distSq;
      });

      for (var q = 0; q < renderQueue.length; q++) {
        var item = renderQueue[q];
        drawPoly(item.bodyPts, item.plasticColor, '#0b0f17', 1.15);
        if (item.stickerPts) {
          drawPoly(item.stickerPts, item.stickerColor, 'rgba(15, 23, 42, 0.55)', 0.9);
        }
      }
    }

    // ==================== MOUSE & TOUCH ORBIT CONTROLS ====================
    var dragging = false;
    var lastX = 0;
    var lastY = 0;

    function startDrag(x, y) {
      dragging = true;
      lastX = x;
      lastY = y;
    }

    function moveDrag(x, y) {
      if (!dragging) return;
      var dx = x - lastX;
      var dy = y - lastY;
      lastX = x;
      lastY = y;

      yaw += dx * 0.0075;
      pitch += dy * 0.0075;
      if (pitch > 1.42) pitch = 1.42;
      if (pitch < -1.42) pitch = -1.42;
      render();
    }

    function endDrag() {
      dragging = false;
    }

    canvas.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      startDrag(e.clientX, e.clientY);
    });
    window.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      moveDrag(e.clientX, e.clientY);
    });
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    canvas.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      startDrag(e.clientX, e.clientY);
    });
    window.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      moveDrag(e.clientX, e.clientY);
    });
    window.addEventListener('mouseup', endDrag);

    canvas.addEventListener('touchstart', function (e) {
      if (e.touches.length === 1) {
        e.preventDefault();
        startDrag(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, { passive: false });

    canvas.addEventListener('touchmove', function (e) {
      if (dragging && e.touches.length === 1) {
        e.preventDefault();
        moveDrag(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, { passive: false });

    canvas.addEventListener('touchend', endDrag);
    canvas.addEventListener('touchcancel', endDrag);

    window.addEventListener('resize', render);

    return {
      setFacelets: function (facelets) {
        currentFacelets = facelets;
        render();
      },
      setActiveTurn: function (turnInfo) {
        activeTurn = turnInfo;
        render();
      },
      resetCamera: function () {
        yaw = -0.60;
        pitch = 0.46;
        render();
      },
      getCamera: function () {
        return { yaw: yaw, pitch: pitch };
      },
      render: render
    };
  }

  root.CarbonCubeRenderer = {
    createCubeRenderer: createCubeRenderer,
    COLOR_PALETTE: COLOR_PALETTE
  };
})(typeof self !== 'undefined' ? self : this);
