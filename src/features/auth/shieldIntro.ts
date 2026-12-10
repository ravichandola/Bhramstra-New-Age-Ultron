/**
 * The sign-in intro, drawn on two canvases: a calm backdrop (particles that drift and lean away from the
 * pointer, a faint matrix rain) and the one-off scene (scan beam, Brahmastra charge, bugs breaking on the
 * hex shield, shield lock). Classes on the root drive the CSS half: charge, locked, show-tag, leaving, show-app.
 * Only transforms, opacity and canvas drawing move, so it stays at 60 fps.
 */

const GLYPHS = '01アイウエオカキクケコサシスセソ<>/{}#$%';
const WORD = 'BHRAMASTRA';

type Sprite = HTMLCanvasElement;

function sprite(r: number, g: number, b: number, size = 64): Sprite {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const x = c.getContext('2d');
  if (x) {
    const grad = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, `rgba(${r},${g},${b},1)`);
    grad.addColorStop(0.22, `rgba(${r},${g},${b},0.5)`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    x.fillStyle = grad;
    x.fillRect(0, 0, size, size);
  }
  return c;
}

let SPR: Record<'cyan' | 'fire' | 'red' | 'white', Sprite> | null = null;
function sprites() {
  SPR ??= { cyan: sprite(34, 211, 238), fire: sprite(255, 106, 43), red: sprite(255, 61, 78), white: sprite(255, 255, 255) };
  return SPR;
}

function glow(ctx: CanvasRenderingContext2D, spr: Sprite, x: number, y: number, size: number, alpha: number): void {
  if (alpha <= 0) return;
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(spr, x - size / 2, y - size / 2, size, size);
  ctx.globalAlpha = 1;
}

const outCubic = (p: number) => 1 - Math.pow(1 - p, 3);
const inCubic = (p: number) => p * p * p;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

function fitCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): { w: number; h: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w, h };
}

// ───────── Backdrop ─────────

/** Starts the backdrop. Returns a stop function. With `still` it draws one frame and stops. */
export function startBackdrop(canvas: HTMLCanvasElement, still: boolean): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => undefined;
  const S = sprites();
  let { w: W, h: H } = fitCanvas(canvas, ctx);
  type P = { x: number; y: number; z: number; vx: number; vy: number; s: number; fire: boolean; tw: number };
  type C = { x: number; y: number; speed: number; len: number; glyphs: string[] };
  let particles: P[] = [];
  let columns: C[] = [];
  const mouse = { x: 0, y: 0, tx: 0, ty: 0, px: -999, py: -999 };

  const init = () => {
    const n = Math.round(Math.min(80, Math.max(30, (W * H) / 7000)));
    particles = Array.from({ length: n }, () => ({
      x: Math.random() * W, y: Math.random() * H, z: 0.3 + Math.random() * 0.7,
      vx: (Math.random() - 0.5) * 0.012, vy: -(0.004 + Math.random() * 0.012),
      s: 5 + Math.random() * 9, fire: Math.random() < 0.2, tw: Math.random() * 6.28,
    }));
    columns = [];
    for (let x = 9; x < W; x += 18) {
      if (Math.random() > 0.28) continue;
      columns.push({
        x, y: Math.random() * H, speed: 0.015 + Math.random() * 0.03, len: 6 + Math.floor(Math.random() * 8),
        glyphs: Array.from({ length: 14 }, () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)]!),
      });
    }
  };

  const draw = (dt: number, now: number) => {
    ctx.clearRect(0, 0, W, H);
    ctx.font = '13px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    for (const col of columns) {
      col.y += col.speed * dt;
      if (col.y - col.len * 16 > H) col.y = -Math.random() * H * 0.5;
      if (Math.random() < 0.02) col.glyphs[Math.floor(Math.random() * col.glyphs.length)] = GLYPHS[Math.floor(Math.random() * GLYPHS.length)]!;
      for (let k = 0; k < col.len; k++) {
        ctx.fillStyle = `rgba(61,232,160,${k === 0 ? 0.2 : 0.09 * (1 - k / col.len)})`;
        ctx.fillText(col.glyphs[k % col.glyphs.length]!, col.x, col.y - k * 16);
      }
    }
    mouse.x += (mouse.tx - mouse.x) * 0.05;
    mouse.y += (mouse.ty - mouse.y) * 0.05;
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const dx = p.x - mouse.px, dy = p.y - mouse.py, d = Math.hypot(dx, dy);
      if (d < 90 && d > 0.1) {
        p.x += (dx / d) * (90 - d) * 0.015;
        p.y += (dy / d) * (90 - d) * 0.015;
      }
      if (p.y < -20) { p.y = H + 20; p.x = Math.random() * W; }
      if (p.x < -20) p.x = W + 20;
      else if (p.x > W + 20) p.x = -20;
      const twinkle = 0.55 + 0.45 * Math.sin(now * 0.002 + p.tw);
      glow(ctx, p.fire ? S.fire : S.cyan, p.x + mouse.x * p.z * 16, p.y + mouse.y * p.z * 16, p.s * p.z * 2, 0.55 * p.z * twinkle);
    }
  };

  const onMove = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    mouse.tx = ((e.clientX - r.left) / W) * 2 - 1;
    mouse.ty = ((e.clientY - r.top) / H) * 2 - 1;
    mouse.px = e.clientX - r.left;
    mouse.py = e.clientY - r.top;
  };
  const onLeave = () => { mouse.px = mouse.py = -999; mouse.tx = mouse.ty = 0; };
  const onResize = () => { ({ w: W, h: H } = fitCanvas(canvas, ctx)); init(); if (still) draw(0, 0); };

  init();
  if (still) {
    draw(0, 0);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }
  let raf = 0;
  let last = performance.now();
  const frame = (now: number) => {
    draw(Math.min(48, now - last), now);
    last = now;
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  window.addEventListener('pointermove', onMove, { passive: true });
  document.addEventListener('pointerleave', onLeave);
  window.addEventListener('resize', onResize);
  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerleave', onLeave);
    window.removeEventListener('resize', onResize);
  };
}

// ───────── Intro scene ─────────

export interface IntroElements {
  root: HTMLElement;
  fx: HTMLCanvasElement;
  stage: HTMLElement;
  stageIn: HTMLElement;
  title: HTMLElement;
  logoSlot: HTMLElement;
}

export interface IntroControls {
  /** Jump to the end: the card shows at once. */
  skip: () => void;
  /** Stop everything without settling (unmount). */
  dispose: () => void;
}

/** Plays the intro once. `onSettled` fires when the emblem rests in the logo. */
export function playIntro(el: IntroElements, onSettled: () => void): IntroControls {
  const ctx = el.fx.getContext('2d');
  const S = sprites();
  const timers: number[] = [];
  const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
  let raf = 0;
  let finished = false;
  let { w: W, h: H } = ctx ? fitCanvas(el.fx, ctx) : { w: 0, h: 0 };

  let center = { x: 0, y: 0 };
  let R = 100;
  let cells: { x: number; y: number }[] = [];
  const measure = () => {
    const f = el.fx.getBoundingClientRect();
    const r = el.stage.getBoundingClientRect();
    center = { x: r.left - f.left + r.width / 2, y: r.top - f.top + r.height / 2 };
    R = r.width * 0.46;
    cells = [];
    const s = 8.5, w = Math.sqrt(3) * s, h = 1.5 * s;
    const rows = Math.ceil((R + 12) / h), cols = Math.ceil((R + 12) / w) + 1;
    for (let row = -rows; row <= rows; row++) {
      for (let col = -cols; col <= cols; col++) {
        const x = col * w + (row & 1 ? w / 2 : 0), y = row * h, d = Math.hypot(x, y);
        if (d > R - 26 && d < R + 4) cells.push({ x: center.x + x, y: center.y + y });
      }
    }
  };
  measure();

  const hexPath = (c: CanvasRenderingContext2D, x: number, y: number, s: number) => {
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 180) * (60 * i - 30);
      if (i) c.lineTo(x + s * Math.cos(a), y + s * Math.sin(a));
      else c.moveTo(x + s * Math.cos(a), y + s * Math.sin(a));
    }
    c.closePath();
  };

  const SPAWNS = [1980, 2100, 2230, 2350, 2470, 2600, 2720, 2850];
  const ANGLES = [-150, 25, -75, 160, -20, 100, -115, 55];
  type Bug = { ang: number; t0: number; dur: number; from: number };
  type Shard = { x: number; y: number; vx: number; vy: number; t0: number; life: number; size: number; spr: Sprite };
  type Ripple = { x: number; y: number; ang: number; t0: number };
  const bugs: Bug[] = [];
  const shards: Shard[] = [];
  const ripples: Ripple[] = [];
  const energy: { a: number; d: number; v: number; fire: boolean }[] = [];
  const rings: number[] = [];
  let nextBug = 0, lastRing = 0, lockAt = -1;

  const impact = (b: Bug, t: number) => {
    const x = center.x + Math.cos(b.ang) * (R + 2), y = center.y + Math.sin(b.ang) * (R + 2);
    for (let i = 0; i < 18; i++) {
      const a = b.ang + (Math.random() - 0.5) * 2.4, sp = 0.05 + Math.random() * 0.2;
      shards.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t0: t, life: 420 + Math.random() * 420, size: 1.2 + Math.random() * 2.2,
        spr: Math.random() < 0.5 ? S.red : Math.random() < 0.6 ? S.fire : S.white });
    }
    ripples.push({ x, y, ang: b.ang, t0: t });
    el.stageIn.classList.remove('hit');
    void el.stageIn.offsetWidth;
    el.stageIn.classList.add('hit');
  };

  const drawBug = (c: CanvasRenderingContext2D, x: number, y: number, heading: number, now: number) => {
    glow(c, S.red, x, y, 34, 0.85);
    c.save();
    c.translate(x, y);
    c.rotate(heading);
    const wig = Math.sin(now * 0.045) * 1.4;
    c.strokeStyle = '#ff9aa4';
    c.lineWidth = 1.2;
    c.lineCap = 'round';
    c.beginPath();
    for (let i = -1; i <= 1; i++) {
      const w = i % 2 === 0 ? wig : -wig;
      c.moveTo(i * 3, -3); c.lineTo(i * 3 - 2 + w, -7.5);
      c.moveTo(i * 3, 3); c.lineTo(i * 3 - 2 - w, 7.5);
    }
    c.stroke();
    c.fillStyle = '#ff3d4e';
    c.beginPath(); c.ellipse(0, 0, 6.2, 4.4, 0, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(7, 0, 2.7, 0, Math.PI * 2); c.fill();
    c.restore();
  };

  const draw = (c: CanvasRenderingContext2D, t: number, dt: number, now: number) => {
    c.clearRect(0, 0, W, H);
    const { x: cx, y: cy } = center;

    if (t < 1450) {
      let L = 0, point = 1;
      if (t < 400) point = outCubic(t / 400);
      else if (t < 1000) L = outCubic((t - 400) / 600) * W * 0.92;
      else L = (1 - inCubic(clamp01((t - 1000) / 400))) * W * 0.92;
      if (L > 1) {
        const g = c.createLinearGradient(cx - L / 2, 0, cx + L / 2, 0);
        g.addColorStop(0, 'rgba(34,211,238,0)'); g.addColorStop(0.35, 'rgba(34,211,238,0.9)');
        g.addColorStop(0.5, 'rgba(255,255,255,1)'); g.addColorStop(0.65, 'rgba(34,211,238,0.9)');
        g.addColorStop(1, 'rgba(34,211,238,0)');
        c.fillStyle = g;
        c.fillRect(cx - L / 2, cy - 1, L, 2);
        c.globalAlpha = 0.45;
        c.drawImage(S.cyan, cx - L / 2, cy - 12, L, 24);
        c.globalAlpha = 1;
      }
      glow(c, S.cyan, cx, cy, 20 + 60 * point, point);
      glow(c, S.white, cx, cy, 8 + 14 * point, point);
    }

    if (t > 1000 && t < 4500) {
      const fade = t < 1300 ? (t - 1000) / 300 : t > 3900 ? 1 - (t - 3900) / 600 : 1;
      glow(c, S.fire, cx, cy, R * 1.6 * (1 + 0.08 * Math.sin(now * 0.012)), 0.38 * clamp01(fade));
    }
    if (t > 1000 && t < 2100) {
      for (let i = 0; i < Math.round(dt * 0.25); i++) {
        energy.push({ a: Math.random() * Math.PI * 2, d: R * (1.15 + Math.random() * 0.8), v: 0.1 + Math.random() * 0.12, fire: Math.random() < 0.6 });
      }
      if (t - lastRing > 260) { rings.push(t); lastRing = t; }
    }
    for (let i = energy.length - 1; i >= 0; i--) {
      const e = energy[i]!;
      e.v *= 1 + 0.004 * dt;
      e.d -= e.v * dt;
      if (e.d < R * 0.32) { energy.splice(i, 1); continue; }
      glow(c, e.fire ? S.fire : S.cyan, cx + Math.cos(e.a) * e.d, cy + Math.sin(e.a) * e.d, 9, clamp01((R * 1.9 - e.d) / (R * 0.6)));
    }
    c.lineWidth = 1.5;
    for (let i = rings.length - 1; i >= 0; i--) {
      const p = (t - rings[i]!) / 650;
      if (p >= 1) { rings.splice(i, 1); continue; }
      c.strokeStyle = `rgba(255,140,60,${Math.sin(p * Math.PI) * 0.45})`;
      c.beginPath(); c.arc(cx, cy, R * (1.35 - p), 0, Math.PI * 2); c.stroke();
    }
    if (t > 1100 && t < 4700) {
      const fade = clamp01((t - 1100) / 300) * (t > 4300 ? 1 - (t - 4300) / 400 : 1);
      for (let i = 0; i < 5; i++) {
        const tilt = (i * Math.PI) / 5, dirn = i % 2 ? 1 : -1;
        for (let k = 0; k < 6; k++) {
          const a = (i * Math.PI * 2) / 5 + dirn * ((t - 1100) * 0.0034 - k * 0.06);
          const ex = Math.cos(a) * R * 0.74, ey = Math.sin(a) * R * 0.3;
          glow(c, k === 0 ? S.white : i % 2 ? S.fire : S.cyan,
            cx + ex * Math.cos(tilt) - ey * Math.sin(tilt), cy + ex * Math.sin(tilt) + ey * Math.cos(tilt),
            k === 0 ? 10 : 9 - k, fade * (1 - k / 6));
        }
      }
    }

    while (nextBug < SPAWNS.length && t >= SPAWNS[nextBug]!) {
      bugs.push({ ang: ((ANGLES[nextBug]! + (Math.random() - 0.5) * 18) * Math.PI) / 180, t0: t, dur: 520 + Math.random() * 120, from: Math.hypot(W, H) / 2 + 30 });
      nextBug++;
    }
    for (let i = bugs.length - 1; i >= 0; i--) {
      const b = bugs[i]!;
      const p = clamp01((t - b.t0) / b.dur);
      const d = b.from - (b.from - (R + 2)) * Math.pow(p, 1.7);
      for (let k = 1; k <= 4; k++) {
        glow(c, S.red, cx + Math.cos(b.ang) * (d + k * 9), cy + Math.sin(b.ang) * (d + k * 9), 18 - k * 3, 0.5 - k * 0.1);
      }
      drawBug(c, cx + Math.cos(b.ang) * d, cy + Math.sin(b.ang) * d, b.ang + Math.PI, now);
      if (p >= 1) { bugs.splice(i, 1); impact(b, t); }
    }
    for (let i = shards.length - 1; i >= 0; i--) {
      const s = shards[i]!, age = t - s.t0;
      if (age > s.life) { shards.splice(i, 1); continue; }
      const drag = Math.pow(0.985, dt / 16);
      s.vx *= drag; s.vy *= drag; s.x += s.vx * dt; s.y += s.vy * dt;
      const a = 1 - age / s.life;
      glow(c, s.spr, s.x, s.y, s.size * 5, a);
      c.fillStyle = `rgba(255,220,220,${a})`;
      c.fillRect(s.x - s.size / 2, s.y - s.size / 2, s.size, s.size);
    }

    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i]!, age = t - r.t0;
      if (age > 700) { ripples.splice(i, 1); continue; }
      const wave = age * 0.24, fade = 1 - age / 700;
      c.lineWidth = 1.1;
      for (const cell of cells) {
        const d = Math.hypot(cell.x - r.x, cell.y - r.y);
        if (d > 130) continue;
        const k = 1 - Math.abs(d - wave) / 16;
        if (k <= 0) continue;
        c.strokeStyle = `rgba(103,232,249,${(k * fade * (1 - d / 130) * 0.95).toFixed(3)})`;
        c.beginPath(); hexPath(c, cell.x, cell.y, 8); c.stroke();
      }
      const span = 0.5 * (0.4 + age / 700);
      c.strokeStyle = `rgba(165,243,252,${fade * 0.9})`;
      c.lineWidth = 2;
      c.beginPath(); c.arc(cx, cy, R + 2, r.ang - span, r.ang + span); c.stroke();
      glow(c, S.cyan, r.x, r.y, 70 * (1 - fade * 0.4), fade * 0.8);
    }

    if (lockAt >= 0 && t - lockAt < 650) {
      const a = 1 - (t - lockAt) / 650;
      c.lineWidth = 1.1;
      c.strokeStyle = `rgba(103,232,249,${(a * 0.6).toFixed(3)})`;
      c.beginPath();
      for (const cell of cells) hexPath(c, cell.x, cell.y, 8);
      c.stroke();
      glow(c, S.cyan, cx, cy, R * 3 * (1 + (1 - a) * 0.3), a * 0.35);
    }
  };

  const typeTitle = () => {
    el.title.textContent = '';
    const spans = [...WORD].map((ch) => {
      const s = document.createElement('span');
      s.textContent = ch;
      s.setAttribute('aria-hidden', 'true');
      el.title.appendChild(s);
      return s;
    });
    const rand = () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)]!;
    spans.forEach((s, i) => {
      at(i * 55, () => { s.textContent = rand(); s.classList.add('on', 'scramble'); });
      at(i * 55 + 28, () => { s.textContent = rand(); });
      at(i * 55 + 58, () => { s.textContent = WORD[i]!; s.classList.remove('scramble'); });
    });
    at(WORD.length * 55 + 70, () => el.title.classList.add('glitch'));
    at(WORD.length * 55 + 800, () => el.title.classList.remove('glitch'));
  };

  const flyToLogo = () => {
    el.root.classList.add('leaving');
    const slot = el.logoSlot.getBoundingClientRect();
    const box = el.stage.getBoundingClientRect();
    const dx = slot.left + slot.width / 2 - (box.left + box.width / 2);
    const dy = slot.top + slot.height / 2 - (box.top + box.height / 2);
    el.stage.style.transition = 'transform 0.85s cubic-bezier(0.65, 0, 0.35, 1)';
    el.stage.style.transform = `translate(${dx}px, ${dy}px) scale(${slot.width / box.width})`;
    el.fx.style.opacity = '0';
    el.root.classList.add('show-app');
    at(880, settle);
  };

  const settle = () => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    timers.forEach(clearTimeout);
    el.root.classList.add('show-app', 'leaving', 'settled');
    onSettled();
  };

  const start = performance.now();
  let last = start;
  const frame = (now: number) => {
    if (ctx) draw(ctx, now - start, Math.min(48, now - last), now);
    last = now;
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  at(1000, () => el.root.classList.add('charge'));
  at(3500, () => { el.root.classList.add('locked'); lockAt = performance.now() - start; });
  at(3550, typeTitle);
  at(4000, () => el.root.classList.add('show-tag'));
  at(4550, flyToLogo);

  const onResize = () => { if (ctx) ({ w: W, h: H } = fitCanvas(el.fx, ctx)); measure(); };
  window.addEventListener('resize', onResize);

  return {
    skip: () => {
      if (finished) return;
      el.root.classList.add('quick');
      settle();
    },
    dispose: () => {
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      if (!finished) {
        el.root.classList.remove('charge', 'locked', 'show-tag', 'leaving', 'show-app');
        el.stage.style.transition = '';
        el.stage.style.transform = '';
        el.fx.style.opacity = '';
      }
    },
  };
}
