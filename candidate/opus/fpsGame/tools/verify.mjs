import { chromium } from "playwright-core";
const BASE = process.env.BASE || "http://127.0.0.1:5179/";
const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log((ok ? "PASS " : "FAIL ") + name + "  " + JSON.stringify(detail)); };
const ev = (fn, arg) => page.evaluate(fn, arg);
const snap = () => ev(() => window.__game.debug.snapshot());
const wait = (ms) => page.waitForTimeout(ms);

await page.goto(BASE + "?test");
await page.waitForFunction(() => window.__game && window.__game.state === "menu", null, { timeout: 120000 });
await ev(() => { window.__game.begin(true); window.__game.freezeRobots = true; window.__game.debug.parkRobots(); });
await page.mouse.move(640, 360);

// ---------- movement with accel
await ev(() => window.__game.debug.teleport(0, -4, 0, 0));
await page.keyboard.down("KeyW");
await wait(60); const v1 = (await snap()).vel;
await wait(500); const s2 = await snap();
await page.keyboard.up("KeyW");
await wait(40); const v3 = (await snap()).vel;
await wait(500); const s4 = await snap();
check("walk accelerates then reaches ~4.2 m/s", v1 < s2.vel && s2.vel > 3.9 && s2.vel < 4.4, { v1, v2: s2.vel });
check("walk decelerates smoothly", v3 > 0.3 && s4.vel < 0.05, { v3, v4: s4.vel });
check("moved forward (+z)", s4.pos.z > -2.5, s4.pos);
// sprint
await ev(() => window.__game.debug.teleport(0, -9, 0, 0));
await page.keyboard.down("ShiftLeft"); await page.keyboard.down("KeyW");
await wait(700); const sp = await snap();
await page.keyboard.up("KeyW"); await page.keyboard.up("ShiftLeft");
check("Shift sprint forward ~6.6 m/s", sp.vel > 6.2, { vel: sp.vel });
await ev(() => window.__game.debug.teleport(0, -9, 0, 0));
await page.keyboard.down("ShiftLeft"); await page.keyboard.down("KeyS");
await wait(600); const sb = await snap();
await page.keyboard.up("KeyS"); await page.keyboard.up("ShiftLeft");
check("Shift does not sprint backwards", sb.vel < 4.4, { vel: sb.vel });

// ---------- wall collision: container C1 (x -3.03..3.03, z -13.52..-11.08); walk north into it from z=-15.5
await ev(() => window.__game.debug.teleport(0, -15.5, 0, 0));
await page.keyboard.down("KeyW"); await wait(1500); const cw = await snap(); await page.keyboard.up("KeyW");
check("stops at container face", Math.abs(cw.pos.z - (-13.52 - 0.34)) < 0.03, cw.pos);
// diagonal into the face: should slide along x
await ev(() => window.__game.debug.teleport(0, -13.9, Math.PI / 4, 0));
await page.keyboard.down("KeyW"); await wait(800); const cs = await snap(); await page.keyboard.up("KeyW");
check("slides along cover when moving diagonally", cs.pos.x > 1.5 && Math.abs(cs.pos.z + 13.86) < 0.03, cs.pos);

// ---------- low roof rack (x -12.5..-8.4, z -1.6..3.6, underside 1.24)
await ev(() => window.__game.debug.teleport(-10.3, -4.0, 0, 0));
await page.keyboard.down("KeyW"); await wait(1500); const r1 = await snap(); await page.keyboard.up("KeyW");
check("standing player blocked by low rack edge", r1.pos.z < -1.6 - 0.3 && !r1.crouched, r1.pos);
await page.keyboard.down("ControlLeft"); await wait(300);
const cr = await snap();
check("Ctrl crouch lowers camera/collider", cr.crouched && cr.height < 1.2, { h: cr.height });
await page.keyboard.down("KeyW"); await wait(1200); await page.keyboard.up("KeyW");
await page.keyboard.up("ControlLeft"); await wait(400);
const r2 = await snap();
check("under the rack: releasing Ctrl keeps crouch", r2.pos.z > -1.0 && r2.crouched && r2.ceilingBlocked && r2.height < 1.2, r2);
await page.keyboard.down("KeyW"); await wait(2600); await page.keyboard.up("KeyW"); await wait(500);
const r3 = await snap();
check("leaving the rack stands back up", r3.pos.z > 3.9 && !r3.crouched && r3.height > 1.7, r3);

// ---------- pause: Esc & blur
await page.keyboard.down("KeyW");
await page.keyboard.press("Escape"); await wait(100);
let p = await snap();
const keysAfterEsc = await ev(() => window.__game.keys.size);
check("Esc pauses and clears keys", p.state === "paused" && keysAfterEsc === 0, { state: p.state, keys: keysAfterEsc });
await page.keyboard.up("KeyW");
const posPaused = p.pos; await wait(400); p = await snap();
check("game frozen while paused", p.pos.z === posPaused.z, p.pos);
await ev(() => window.__game.begin(false)); await wait(100);
await page.keyboard.down("KeyD");
await ev(() => window.dispatchEvent(new Event("blur"))); await wait(100);
p = await snap();
check("window blur auto-pauses and clears key state", p.state === "paused" && (await ev(() => window.__game.keys.size)) === 0, { state: p.state });
await page.keyboard.up("KeyD");
await ev(() => window.__game.begin(false));

// ---------- ADS
await ev(() => window.__game.debug.teleport(0, -6, 0, 0));
const fov0 = (await snap()).fov;
await page.mouse.down({ button: "right" }); await wait(500);
const a1 = await snap();
check("hold RMB aims: ads=1 & FOV narrows", a1.ads > 0.99 && a1.fov < fov0 - 0.3, { fov0, fov: a1.fov, ads: a1.ads });
const sens = await ev(() => { const g = window.__game; const y0 = g.yaw; g.look(100, 0); const d = g.yaw - y0; g.yaw = y0; return d; });
await page.mouse.up({ button: "right" }); await wait(500);
const sensHip = await ev(() => { const g = window.__game; const y0 = g.yaw; g.look(100, 0); const d = g.yaw - y0; g.yaw = y0; return d; });
check("ADS lowers mouse sensitivity", sens < sensHip * 0.5, { ads: sens, hip: sensHip });

// ---------- firing, empty, reload
await ev(() => window.__game.debug.teleport(0, -6, 0, -0.05));
let s = await snap();
await page.mouse.down(); await wait(560); await page.mouse.up(); await wait(100);
let s5 = await snap();
check("LMB auto fire consumes ammo (~600 rpm)", s5.ammo <= s.ammo - 4 && s5.ammo >= s.ammo - 7, { before: s.ammo, after: s5.ammo });
await ev(() => { window.__game.ammo = 1; });
await page.mouse.down(); await wait(400); await page.mouse.up(); await wait(50);
s5 = await snap();
const hint = await ev(() => document.getElementById("hint").textContent);
check("empty magazine stops firing + dry-fire hint", s5.ammo === 0 && hint.includes("空仓"), { ammo: s5.ammo, hint });
const res0 = s5.reserve;
await page.keyboard.press("KeyR"); await wait(300);
const rl = await snap();
await page.mouse.down(); await wait(300); await page.mouse.up();
const rl2 = await snap();
check("reload started, cannot fire while reloading", rl.reloading && rl2.ammo === 0, { reloading: rl.reloading, ammo: rl2.ammo });
await wait(2100);
const rd = await snap();
check("reload completes: 24 in mag, reserve reduced", rd.ammo === 24 && rd.reserve === res0 - 24 && !rd.reloading, { ammo: rd.ammo, reserve: rd.reserve });

// ---------- muzzle blocked near a container edge
const edge = [];
for (let x = -3.4; x <= -2.95; x += 0.05) {
  await ev((x) => { const g = window.__game; g.freezeRobots = true; g.debug.parkRobots(); g.debug.teleport(x, -13.86, 0, 0); }, x);
  await wait(120); // let real frames update the weapon transform
  edge.push(await ev((x) => { const g = window.__game; g.ammo = 24; g.bloom = 0; g.debug.shootRaw(); const ls = g.debug.snapshot().lastShot; return { x: +x.toFixed(2), blocked: ls.blocked, surface: ls.surface, hitZ: ls.hit && ls.hit.z, aimZ: ls.aim.z }; }, x));
}
const blockedCase = edge.find((e) => e.blocked && e.aimZ > -11 && e.hitZ < -12.5 && e.surface === "metal");
check("edge case: view clear past the container but muzzle blocked -> hits the near container", !!blockedCase, blockedCase || edge);
console.log("edge sweep:", JSON.stringify(edge.filter((e, i) => i % 2 === 0)));

// ---------- shared cover: pillar P2 (3.5,-8.0, 0.84 wide, 4.2 high)
await ev(() => { const g = window.__game; g.hp = 100; g.debug.parkRobots([2]); g.debug.setRobot(2, 3.5, -1.0, Math.PI); g.freezeRobots = false; g.debug.teleport(3.5, -9.25, 0, 0); });
await wait(2500);
let sc = await snap();
check("robot behind pillar cannot see / hit player", sc.hp === 100 && !sc.robots[2].sees && sc.robots[2].shots === 0, { hp: sc.hp, r: sc.robots[2] });
// player shoots at the robot through the pillar: bullet must stop on the concrete
await ev(() => { const g = window.__game; g.debug.lookAt(3.5, 0.8, -1.0); g.ammo = 24; g.debug.shootRaw(); });
sc = await snap();
check("player bullet stopped by the same pillar", sc.lastShot.surface === "concrete" && sc.robots[2].hp === 100, sc.lastShot);
// step out: robot should alert (beep+lamp) then attack
await ev(() => window.__game.debug.teleport(5.0, -9.25, 0, 0));
await wait(250);
const al = await snap();
await wait(2200);
const at = await snap();
check("robot alerts (bright indicator) when it sees the player", ["alert", "attack"].includes(al.robots[2].state) && al.robots[2].indicator > 3, al.robots[2]);
check("robot attacks after the warning (fires, damages)", at.robots[2].state === "attack" && at.robots[2].shots > 0 && at.hp < 100, { r: at.robots[2], hp: at.hp });
// hide again -> search last known position
await ev(() => window.__game.debug.teleport(3.5, -9.25, 0, 0));
await wait(2000);
const se = await snap();
check("robot loses sight and searches", se.robots[2].state === "search", se.robots[2]);
const searchStart = se.robots[2];
await wait(2500);
const se2 = await snap();
check("searching robot moves toward last seen position", Math.hypot(se2.robots[2].x - searchStart.x, se2.robots[2].z - searchStart.z) > 0.8 || se2.robots[2].state !== "search", { from: searchStart, to: se2.robots[2] });

// ---------- detour pathing around containers
const path = await ev(() => { const g = window.__game; const p = g.nav.findPath(-9.8, -4.0, -3.5, -4.0); return p; });
const pl = path ? path.reduce((acc, p, i, a) => acc + (i ? Math.hypot(p.x - a[i - 1].x, p.z - a[i - 1].z) : Math.hypot(p.x + 9.8, p.z + 4.0)), 0) : -1;
check("nav path detours around container CW1 (longer than straight line)", path && path.length >= 2 && pl > 7.5, { len: pl.toFixed(2), pts: path && path.length });

// ---------- patrol
await ev(() => { const g = window.__game; g.resetGame(); g.freezeRobots = false; g.debug.teleport(0.2, -15.6, Math.PI, 0); });
const p0 = (await snap()).robots;
await wait(3000);
const p1 = (await snap()).robots;
check("robots patrol (move along waypoints)", p1.filter((r, i) => Math.hypot(r.x - p0[i].x, r.z - p0[i].z) > 1.0 && r.state === "patrol").length >= 3, p1);

// ---------- kill -> stop, lamp off
await ev(() => { const g = window.__game; g.freezeRobots = false; g.debug.parkRobots([0]); g.debug.setRobot(0, 0, -3, Math.PI); g.debug.teleport(0, -9.5, 0, 0); g.hp = 100; });
await wait(1200);
for (let i = 0; i < 12; i++) {
  const st = await ev(() => { const g = window.__game; const r = g.robotsArr[0]; g.debug.lookAt(r.pos.x, 0.5, r.pos.z); g.ammo = 24; g.fireCD = 0; g.weapon.ads = 1; g.bloom = 0; g.debug.shootRaw(); return r.state; });
  if (st === "dead") break;
  await wait(120);
}
const k0 = await snap();
await wait(1500);
const k1 = await snap();
check("killed robot stops moving & shooting, indicator off", k0.robots[0].state === "dead" && k1.robots[0].x === k0.robots[0].x && k1.robots[0].shots === k0.robots[0].shots && k1.robots[0].indicator < 0.1, { k0: k0.robots[0], k1: k1.robots[0] });
check("HUD enemy count updates", (await ev(() => document.getElementById("enemyVal").textContent)) === "3", {});

// ---------- win & restart
await ev(() => { const g = window.__game; g.robotsArr.forEach((r) => r.alive && r.takeHit(999, g.pos)); });
await wait(1600);
let w = await snap();
check("all robots down -> victory", w.state === "won", { state: w.state });
await page.keyboard.press("Enter"); await wait(300);
w = await snap();
check("restart restores 4 robots, 100 HP, 24/96", w.state === "playing" && w.hp === 100 && w.ammo === 24 && w.reserve === 96 && w.robots.every((r) => r.state === "patrol" && r.hp === 100), w);
// lose & restart
await ev(() => { const g = window.__game; g.damagePlayer(200, g.pos.add(new g.pos.constructor(0, 0, 5))); });
await wait(200);
w = await snap();
check("HP zero -> failure screen", w.state === "lost", { state: w.state });
await ev(() => document.getElementById("restartBtn").click()); await wait(300);
w = await snap();
check("restart after failure restores state", w.state === "playing" && w.hp === 100 && w.ammo === 24 && w.reserve === 96 && w.robots.filter((r) => r.state !== "dead").length === 4, { hp: w.hp, ammo: w.ammo });

console.log("errors:", errors.slice(0, 10));
console.log(`SUMMARY ${results.filter((r) => r.ok).length}/${results.length} passed`);
await browser.close();
