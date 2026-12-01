(function (global) {
  'use strict';

  const M = global.HydrogenCubeModel;
  if (!M) throw new Error('HydrogenCubeModel must be loaded before HydrogenCubeRenderer');

  const COLORS = {
    U: '#F8FAFC', // White
    R: '#EF4444', // Red
    F: '#22C55E', // Green
    D: '#FACC15', // Yellow
    L: '#F97316', // Orange
    B: '#3B82F6'  // Blue
  };

  const DARK_PLASTIC = '#111827';
  const INNER_CAP_COLOR = '#1E293B';

  function createCubeRenderer(canvas) {
    const ctx = canvas.getContext('2d');

    // Camera orientation: yaw (around Y) and pitch (around X)
    let yaw = -0.62;
    let pitch = 0.48;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    // Precompute local quad vertices for all 150 sticker slots
    // Each sticker has center = pos, normal = normal, and two tangent vectors u, v
    const STICKER_GEOM = M.SLOT_META.map(meta => {
      const [x, y, z] = meta.pos;
      const [nx, ny, nz] = meta.normal;
      let u, v;
      if (nx !== 0) {
        u = [0, 1, 0];
        v = [0, 0, 1];
      } else if (ny !== 0) {
        u = [1, 0, 0];
        v = [0, 0, 1];
      } else {
        u = [1, 0, 0];
        v = [0, 1, 0];
      }
      // Face center on the cube surface (cubie centers at -2..2, outer surface at ±2.5)
      const cx = x + nx * 0.5;
      const cy = y + ny * 0.5;
      const cz = z + nz * 0.5;
      return { cx, cy, cz, u, v, normal: [nx, ny, nz], pos: meta.pos };
    });

    function rotateAroundAxis(pt, axis, angle) {
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const [x, y, z] = pt;
      if (axis === 'x') return [x, y * c - z * s, y * s + z * c];
      if (axis === 'y') return [x * c + z * s, y, -x * s + z * c];
      return [x * c - y * s, x * s + y * c, z];
    }

    // Note: match cube-model.js rotation sign convention!
    // In cube-model.js:
    //   x: (y, z) -> (s*z, -s*y)  => +90deg has angle = -s*PI/2 in standard (y*cos - z*sin, y*sin + z*cos)?
    //   Let's check: y*cos(a) - z*sin(a) = z when a = -PI/2!
    //   y: (x, z) -> (-s*z, s*x) => x*cos(a) + z*sin(a) = -z when a = -PI/2!
    //   z: (x, y) -> (s*y, -s*x) => x*cos(a) - y*sin(a) = y when a = -PI/2!
    // So in ALL 3 axes, standard right-hand rotation by `-angleRad` matches our cube-model.js!
    function rotateForMove(pt, axis, angleRad) {
      return rotateAroundAxis(pt, axis, -angleRad);
    }

    function cameraTransform(pt) {
      // Apply yaw around Y, then pitch around X
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const x1 = pt[0] * cy + pt[2] * sy;
      const y1 = pt[1];
      const z1 = -pt[0] * sy + pt[2] * cy;

      const x2 = x1;
      const y2 = y1 * cp - z1 * sp;
      const z2 = y1 * sp + z1 * cp;
      return [x2, y2, z2];
    }

    function project(pt, width, height) {
      const fov = 14.5;
      const dist = 13.5;
      const scale = Math.min(width, height) * 0.125;
      const zCam = dist - pt[2];
      const factor = (fov / zCam) * scale;
      return [
        width * 0.5 + pt[0] * factor,
        height * 0.5 - pt[1] * factor,
        pt[2]
      ];
    }

    function makeQuad(cx, cy, cz, u, v, halfSize) {
      return [
        [cx - u[0] * halfSize - v[0] * halfSize, cy - u[1] * halfSize - v[1] * halfSize, cz - u[2] * halfSize - v[2] * halfSize],
        [cx + u[0] * halfSize - v[0] * halfSize, cy + u[1] * halfSize - v[1] * halfSize, cz + u[2] * halfSize - v[2] * halfSize],
        [cx + u[0] * halfSize + v[0] * halfSize, cy + u[1] * halfSize + v[1] * halfSize, cz + u[2] * halfSize + v[2] * halfSize],
        [cx - u[0] * halfSize + v[0] * halfSize, cy - u[1] * halfSize + v[1] * halfSize, cz - u[2] * halfSize + v[2] * halfSize]
      ];
    }

    function drawPoly(pts2d, fillStyle, strokeStyle, lineWidth) {
      ctx.beginPath();
      ctx.moveTo(pts2d[0][0], pts2d[0][1]);
      ctx.lineTo(pts2d[1][0], pts2d[1][1]);
      ctx.lineTo(pts2d[2][0], pts2d[2][1]);
      ctx.lineTo(pts2d[3][0], pts2d[3][1]);
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
      if (strokeStyle) {
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth || 1;
        ctx.stroke();
      }
    }

    function render(facelets, activeAnim) {
      const dpr = global.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const cssW = rect.width || canvas.width;
      const cssH = rect.height || canvas.height;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      // Subtle radial backdrop glow
      const grad = ctx.createRadialGradient(cssW * 0.5, cssH * 0.5, 20, cssW * 0.5, cssH * 0.5, Math.max(cssW, cssH) * 0.6);
      grad.addColorStop(0, 'rgba(56, 189, 248, 0.12)');
      grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cssW, cssH);

      const activeSet = activeAnim ? new Set(activeAnim.parsed.layers) : null;
      const animAngle = activeAnim ? activeAnim.angle : 0;
      const animAxis = activeAnim ? activeAnim.parsed.axis : null;
      const animAxisIdx = activeAnim ? activeAnim.parsed.axisIdx : 0;

      const drawList = [];

      // Add internal slice cap planes if a partial slice is rotating
      if (activeAnim && activeSet.size < 5) {
        const layers = activeAnim.parsed.layers;
        const minL = Math.min(...layers);
        const maxL = Math.max(...layers);
        const boundaries = [];
        if (minL > -2) boundaries.push(minL - 0.5);
        if (maxL < 2) boundaries.push(maxL + 0.5);
        for (const b of boundaries) {
          let c = [0, 0, 0];
          c[animAxisIdx] = b;
          let u = [0, 0, 0], v = [0, 0, 0];
          u[(animAxisIdx + 1) % 3] = 1;
          v[(animAxisIdx + 2) % 3] = 1;
          // Static cap + rotating cap
          for (const rot of [0, animAngle]) {
            const quad = makeQuad(c[0], c[1], c[2], u, v, 2.48).map(p => {
              const rp = rot !== 0 ? rotateForMove(p, animAxis, rot) : p;
              return cameraTransform(rp);
            });
            const avgZ = (quad[0][2] + quad[1][2] + quad[2][2] + quad[3][2]) * 0.25;
            drawList.push({
              z: avgZ - 0.02,
              pts: quad.map(p => project(p, cssW, cssH)),
              fill: INNER_CAP_COLOR,
              stroke: '#0F172A',
              lw: 1
            });
          }
        }
      }

      for (let i = 0; i < 150; i++) {
        const g = STICKER_GEOM[i];
        const isMoving = activeSet !== null && activeSet.has(g.pos[animAxisIdx]);

        // Transform normal to check backface culling
        let n = g.normal;
        if (isMoving) n = rotateForMove(n, animAxis, animAngle);
        const nc = cameraTransform(n);
        if (nc[2] <= -0.15) continue; // backface cull

        // Plastic base quad
        const baseQuad = makeQuad(g.cx, g.cy, g.cz, g.u, g.v, 0.495).map(p => {
          const rp = isMoving ? rotateForMove(p, animAxis, animAngle) : p;
          return cameraTransform(rp);
        });
        const baseZ = (baseQuad[0][2] + baseQuad[1][2] + baseQuad[2][2] + baseQuad[3][2]) * 0.25;
        drawList.push({
          z: baseZ,
          pts: baseQuad.map(p => project(p, cssW, cssH)),
          fill: DARK_PLASTIC,
          stroke: '#090D16',
          lw: 0.75
        });

        // Colored sticker quad (slightly raised along normal)
        const sOff = 0.008;
        const stickerQuad = makeQuad(
          g.cx + g.normal[0] * sOff,
          g.cy + g.normal[1] * sOff,
          g.cz + g.normal[2] * sOff,
          g.u,
          g.v,
          0.425
        ).map(p => {
          const rp = isMoving ? rotateForMove(p, animAxis, animAngle) : p;
          return cameraTransform(rp);
        });

        // Simple directional shading based on nc[2] and nc[1]
        const baseColor = COLORS[facelets[i]] || '#94A3B8';
        const stickerZ = (stickerQuad[0][2] + stickerQuad[1][2] + stickerQuad[2][2] + stickerQuad[3][2]) * 0.25;
        drawList.push({
          z: stickerZ + 0.005,
          pts: stickerQuad.map(p => project(p, cssW, cssH)),
          fill: baseColor,
          stroke: 'rgba(15, 23, 42, 0.35)',
          lw: 0.8
        });
      }

      // Painter's algorithm: back to front (ascending Z)
      drawList.sort((a, b) => a.z - b.z);
      for (const item of drawList) {
        drawPoly(item.pts, item.fill, item.stroke, item.lw);
      }

      ctx.restore();
    }

    // Pointer / Touch drag for free observation angle
    canvas.addEventListener('pointerdown', (e) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      if (canvas.setPointerCapture) {
        try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      yaw += dx * 0.009;
      pitch = Math.max(-1.35, Math.min(1.35, pitch + dy * 0.009));
    });

    const endDrag = (e) => {
      dragging = false;
      if (canvas.releasePointerCapture) {
        try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      }
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    function resetCamera() {
      yaw = -0.62;
      pitch = 0.48;
    }

    return { render, resetCamera };
  }

  global.HydrogenCubeRenderer = { createCubeRenderer };
})(typeof window !== 'undefined' ? window : globalThis);
