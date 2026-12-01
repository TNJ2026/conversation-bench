// Pure Canvas 2D 3D Perspective Renderer for the 5x5x5 Cube
// Supports smooth 3D layer rotation animation and mouse/touch orbit camera.
(function (root) {
  'use strict';

  var Cube5 = root.Cube5;

  var COLORS = {
    U: '#f8fafc', // Crisp White
    R: '#ef4444', // Vibrant Red
    F: '#22c55e', // Emerald Green
    D: '#facc15', // Warm Yellow
    L: '#f97316', // Bright Orange
    B: '#3b82f6'  // Royal Blue
  };

  var BODY_COLOR = '#121620';
  var BODY_STROKE = '#07090e';

  // 6 unit face quad definitions for a single cubie of half-size h
  var CUBIE_FACES = [
    { dir: [0, 1, 0],  verts: [[-1, 1, -1], [1, 1, -1], [1, 1, 1], [-1, 1, 1]] },  // +Y (U)
    { dir: [1, 0, 0],  verts: [[1, 1, 1], [1, 1, -1], [1, -1, -1], [1, -1, 1]] },  // +X (R)
    { dir: [0, 0, 1],  verts: [[-1, 1, 1], [1, 1, 1], [1, -1, 1], [-1, -1, 1]] },  // +Z (F)
    { dir: [0, -1, 0], verts: [[-1, -1, 1], [1, -1, 1], [1, -1, -1], [-1, -1, -1]] }, // -Y (D)
    { dir: [-1, 0, 0], verts: [[-1, 1, -1], [-1, 1, 1], [-1, -1, 1], [-1, -1, -1]] }, // -X (L)
    { dir: [0, 0, -1], verts: [[1, 1, -1], [-1, 1, -1], [-1, -1, -1], [1, -1, -1]] }  // -Z (B)
  ];

  // Precompute all 98 outer cubies and map their outward faces to facelet index 0..149
  var CUBIES = (function buildCubies() {
    var list = [];
    // Map "x,y,z|nx,ny,nz" -> facelet index
    var map = Object.create(null);
    for (var i = 0; i < 150; i++) {
      var d = Cube5.IDX_TO_3D[i];
      var k = d.pos[0] + ',' + d.pos[1] + ',' + d.pos[2] + '|' + d.normal[0] + ',' + d.normal[1] + ',' + d.normal[2];
      map[k] = i;
    }

    for (var x = -2; x <= 2; x++) {
      for (var y = -2; y <= 2; y++) {
        for (var z = -2; z <= 2; z++) {
          if (Math.abs(x) < 2 && Math.abs(y) < 2 && Math.abs(z) < 2) continue;
          var stickers = new Array(6);
          for (var fi = 0; fi < 6; fi++) {
            var n = CUBIE_FACES[fi].dir;
            var key = x + ',' + y + ',' + z + '|' + n[0] + ',' + n[1] + ',' + n[2];
            stickers[fi] = map[key] !== undefined ? map[key] : -1;
          }
          list.push({ x: x, y: y, z: z, stickers: stickers });
        }
      }
    }
    return list;
  })();

  function rotateAroundAxis(v, axis, angle) {
    var cos = Math.cos(angle);
    var sin = Math.sin(angle);
    var x = v[0], y = v[1], z = v[2];
    var ux = axis[0], uy = axis[1], uz = axis[2];
    var dot = ux * x + uy * y + uz * z;
    var cx = uy * z - uz * y;
    var cy = uz * x - ux * z;
    var cz = ux * y - uy * x;
    return [
      x * cos + cx * sin + ux * dot * (1 - cos),
      y * cos + cy * sin + uy * dot * (1 - cos),
      z * cos + cz * sin + uz * dot * (1 - cos)
    ];
  }

  function hexToRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  var RGB_MAP = Object.create(null);
  for (var k in COLORS) RGB_MAP[k] = hexToRgb(COLORS[k]);

  function shadeColor(rgb, factor) {
    var r = Math.max(0, Math.min(255, Math.round(rgb[0] * factor)));
    var g = Math.max(0, Math.min(255, Math.round(rgb[1] * factor)));
    var b = Math.max(0, Math.min(255, Math.round(rgb[2] * factor)));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }

  function CubeRenderer(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.yaw = -0.62;   // ~ -35.5 deg (shows F & R cleanly)
    this.pitch = 0.46;  // ~ +26.4 deg (shows U cleanly)
    this.facelets = Cube5.SOLVED_FACELETS;
    this.activeAnim = null; // { face, startLayer, endLayer, turns, angle }

    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;
    this._bindOrbit();
    this.resize();
  }

  CubeRenderer.prototype._bindOrbit = function () {
    var self = this;
    var el = this.canvas;

    el.addEventListener('pointerdown', function (e) {
      self._dragging = true;
      self._lastX = e.clientX;
      self._lastY = e.clientY;
      if (el.setPointerCapture) {
        try { el.setPointerCapture(e.pointerId); } catch (_) {}
      }
      el.style.cursor = 'grabbing';
    });

    el.addEventListener('pointermove', function (e) {
      if (!self._dragging) return;
      var dx = e.clientX - self._lastX;
      var dy = e.clientY - self._lastY;
      self._lastX = e.clientX;
      self._lastY = e.clientY;
      self.yaw += dx * 0.0085;
      self.pitch = Math.max(-1.35, Math.min(1.35, self.pitch + dy * 0.0085));
      self.render();
    });

    function endDrag(e) {
      if (!self._dragging) return;
      self._dragging = false;
      if (el.releasePointerCapture && e.pointerId !== undefined) {
        try { el.releasePointerCapture(e.pointerId); } catch (_) {}
      }
      el.style.cursor = 'grab';
    }

    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
  };

  CubeRenderer.prototype.resize = function () {
    var rect = this.canvas.getBoundingClientRect();
    var w = Math.max(300, Math.round(rect.width || 560));
    var h = Math.max(300, Math.round(rect.height || 480));
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas.width !== w * dpr || this.canvas.height !== h * dpr) {
      this.canvas.width = w * dpr;
      this.canvas.height = h * dpr;
    }
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.render();
  };

  CubeRenderer.prototype.setFacelets = function (facelets) {
    this.facelets = facelets;
    this.render();
  };

  CubeRenderer.prototype.setActiveAnim = function (anim) {
    this.activeAnim = anim;
    this.render();
  };

  CubeRenderer.prototype.resetView = function () {
    this.yaw = -0.62;
    this.pitch = 0.46;
    this.render();
  };

  CubeRenderer.prototype.render = function () {
    var ctx = this.ctx;
    var w = this.width;
    var h = this.height;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Clear with subtle radial studio backdrop
    ctx.clearRect(0, 0, w, h);
    var grad = ctx.createRadialGradient(w * 0.5, h * 0.48, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.62);
    grad.addColorStop(0, 'rgba(56, 189, 248, 0.13)');
    grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.04)');
    grad.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Camera trig (world -> camera: rotateY(yaw), then rotateX(pitch))
    var cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    var cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);

    var camDist = 14.2;
    var focal = Math.min(w, h) * 1.52;
    var cxScreen = w * 0.5;
    var cyScreen = h * 0.5;

    function toCam(p) {
      // Yaw around Y
      var x1 = p[0] * cy + p[2] * sy;
      var y1 = p[1];
      var z1 = -p[0] * sy + p[2] * cy;
      // Pitch around X
      var x2 = x1;
      var y2 = y1 * cp - z1 * sp;
      var z2 = y1 * sp + z1 * cp;
      return [x2, y2, z2];
    }

    function project(cp3) {
      var z = camDist - cp3[2];
      var s = focal / z;
      return [cxScreen + cp3[0] * s, cyScreen - cp3[1] * s, z];
    }

    // Light direction in camera space (upper-left-front)
    var lx = -0.35, ly = 0.55, lz = 0.76;

    var anim = this.activeAnim;
    var animNormal = anim ? Cube5.NORMALS[anim.face] : null;
    // Clockwise looking at face = negative angle around +normal
    var animAngle = anim ? -anim.angle : 0;

    var half = 0.485;
    var stickerInset = 0.84;
    var quads = [];

    for (var ci = 0; ci < CUBIES.length; ci++) {
      var cubie = CUBIES[ci];
      var inAnim = false;
      if (anim) {
        var dot = cubie.x * animNormal[0] + cubie.y * animNormal[1] + cubie.z * animNormal[2];
        var depth = 3 - dot;
        if (depth >= anim.startLayer && depth <= anim.endLayer) {
          inAnim = true;
        }
      }

      for (var fi = 0; fi < 6; fi++) {
        var fDef = CUBIE_FACES[fi];
        var stickerIdx = cubie.stickers[fi];

        // Skip strictly internal plastic faces when not animating, to keep rendering super fast
        if (!anim && stickerIdx === -1) continue;

        var nWorld = inAnim ? rotateAroundAxis(fDef.dir, animNormal, animAngle) : fDef.dir;
        var nCam = toCam(nWorld);

        // Compute quad center in world space to do perspective backface culling
        var fcWorld = [
          cubie.x + fDef.dir[0] * half,
          cubie.y + fDef.dir[1] * half,
          cubie.z + fDef.dir[2] * half
        ];
        if (inAnim) fcWorld = rotateAroundAxis(fcWorld, animNormal, animAngle);
        var fcCam = toCam(fcWorld);

        // Vector from face center to camera (0, 0, camDist)
        var vx = -fcCam[0], vy = -fcCam[1], vz = camDist - fcCam[2];
        if (nCam[0] * vx + nCam[1] * vy + nCam[2] * vz <= 0) continue;

        // Project 4 plastic body vertices
        var pts = new Array(4);
        var avgZ = 0;
        for (var vi = 0; vi < 4; vi++) {
          var v = fDef.verts[vi];
          var pw = [
            cubie.x + v[0] * half,
            cubie.y + v[1] * half,
            cubie.z + v[2] * half
          ];
          if (inAnim) pw = rotateAroundAxis(pw, animNormal, animAngle);
          var pc = toCam(pw);
          var pr = project(pc);
          pts[vi] = pr;
          avgZ += pr[2];
        }
        avgZ *= 0.25;

        // Lighting factor
        var ndl = Math.max(0, nCam[0] * lx + nCam[1] * ly + nCam[2] * lz);
        var light = 0.72 + 0.32 * ndl;

        var stickerPts = null;
        var stickerColor = null;
        if (stickerIdx !== -1) {
          var ch = this.facelets[stickerIdx];
          stickerColor = shadeColor(RGB_MAP[ch] || [200, 200, 200], light);
          stickerPts = new Array(4);
          var cx2 = (pts[0][0] + pts[1][0] + pts[2][0] + pts[3][0]) * 0.25;
          var cy2 = (pts[0][1] + pts[1][1] + pts[2][1] + pts[3][1]) * 0.25;
          for (var si = 0; si < 4; si++) {
            stickerPts[si] = [
              cx2 + (pts[si][0] - cx2) * stickerInset,
              cy2 + (pts[si][1] - cy2) * stickerInset
            ];
          }
        }

        quads.push({
          z: avgZ,
          pts: pts,
          stickerPts: stickerPts,
          stickerColor: stickerColor
        });
      }
    }

    // Painter's algorithm: farthest first (largest z = camDist - zCam)
    quads.sort(function (a, b) { return b.z - a.z; });

    ctx.lineJoin = 'round';
    ctx.lineWidth = 1;

    for (var qi = 0; qi < quads.length; qi++) {
      var q = quads[qi];
      var p = q.pts;

      // Dark plastic cubie face
      ctx.beginPath();
      ctx.moveTo(p[0][0], p[0][1]);
      ctx.lineTo(p[1][0], p[1][1]);
      ctx.lineTo(p[2][0], p[2][1]);
      ctx.lineTo(p[3][0], p[3][1]);
      ctx.closePath();
      ctx.fillStyle = BODY_COLOR;
      ctx.fill();
      ctx.strokeStyle = BODY_STROKE;
      ctx.stroke();

      // Colored inset sticker
      if (q.stickerPts) {
        var sp = q.stickerPts;
        ctx.beginPath();
        ctx.moveTo(sp[0][0], sp[0][1]);
        ctx.lineTo(sp[1][0], sp[1][1]);
        ctx.lineTo(sp[2][0], sp[2][1]);
        ctx.lineTo(sp[3][0], sp[3][1]);
        ctx.closePath();
        ctx.fillStyle = q.stickerColor;
        ctx.fill();
      }
    }

    ctx.restore();
  };

  root.CubeRenderer = CubeRenderer;
})(window);
