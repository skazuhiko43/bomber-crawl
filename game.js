// ===== BOMBER CRAWL =====
// Grid-based bomber game. Vanilla JS + Canvas2D, no build step required.

const TILE = 40;
const COLS = 15;
const ROWS = 13;

const FLOOR = 0;
const HARD = 1;
const SOFT = 2;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const stageNumEl = document.getElementById('stage-num');
const livesNumEl = document.getElementById('lives-num');
const bombNumEl = document.getElementById('bomb-num');
const fireNumEl = document.getElementById('fire-num');
const enemyNumEl = document.getElementById('enemy-num');
const overlay = document.getElementById('overlay');
const overlayTitle = document.getElementById('overlay-title');
const overlayText = document.getElementById('overlay-text');
const overlayBtn = document.getElementById('overlay-btn');

// ---------- Stage configs ----------
const STAGE_CONFIGS = [
  { softDensity: 0.55, enemies: [ { type: 'slow' }, { type: 'slow' }, { type: 'slow' } ] },
  { softDensity: 0.60, enemies: [ { type: 'slow' }, { type: 'slow' }, { type: 'fast' }, { type: 'slow' } ] },
  { softDensity: 0.65, enemies: [ { type: 'slow' }, { type: 'fast' }, { type: 'fast' }, { type: 'slow' }, { type: 'fast' } ] },
  { softDensity: 0.68, enemies: [ { type: 'fast' }, { type: 'fast' }, { type: 'slow' }, { type: 'fast' }, { type: 'slow' }, { type: 'fast' } ] },
  { softDensity: 0.72, enemies: [ { type: 'fast' }, { type: 'fast' }, { type: 'fast' }, { type: 'fast' }, { type: 'slow' }, { type: 'fast' }, { type: 'fast' } ] },
];

let state = null; // current mutable game state, rebuilt every stage

function inBounds(col, row) {
  return col >= 0 && col < COLS && row >= 0 && row < ROWS;
}

function generateGrid(density, safeZones) {
  const grid = [];
  for (let r = 0; r < ROWS; r++) {
    const row = [];
    for (let c = 0; c < COLS; c++) {
      if (r === 0 || r === ROWS - 1 || c === 0 || c === COLS - 1) {
        row.push(HARD);
      } else if (r % 2 === 0 && c % 2 === 0) {
        row.push(HARD);
      } else {
        row.push(FLOOR);
      }
    }
    grid.push(row);
  }
  const isSafe = (c, r) => safeZones.some(z => Math.abs(z.c - c) + Math.abs(z.r - r) <= 1);
  for (let r = 1; r < ROWS - 1; r++) {
    for (let c = 1; c < COLS - 1; c++) {
      if (grid[r][c] !== FLOOR) continue;
      if (isSafe(c, r)) continue;
      if (Math.random() < density) grid[r][c] = SOFT;
    }
  }
  return grid;
}

function makeEnemy(type, col, row) {
  const base = type === 'fast'
    ? { speed: 130, color: '#ff5d3b', dark: '#a4321c' }
    : { speed: 78, color: '#9b6bd6', dark: '#5c3a8f' };
  return {
    type, col, row,
    x: col * TILE, y: row * TILE,
    dir: { dx: 0, dy: 0 },
    speed: base.speed,
    color: base.color,
    dark: base.dark,
    alive: true,
    decisionTimer: 0,
    animFrame: Math.random() * Math.PI * 2,
  };
}

function buildStage(stageIndex) {
  const cfg = STAGE_CONFIGS[stageIndex];
  const corners = [
    { c: 1, r: 1 },
    { c: COLS - 2, r: 1 },
    { c: 1, r: ROWS - 2 },
    { c: COLS - 2, r: ROWS - 2 },
    { c: Math.floor(COLS / 2), r: 1 },
  ];
  const playerSpawn = corners[0];
  const enemySpawns = corners.slice(1);
  const safeZones = corners;
  const grid = generateGrid(cfg.softDensity, safeZones);

  const enemies = cfg.enemies.map((e, i) => {
    const spawn = enemySpawns[i % enemySpawns.length];
    return makeEnemy(e.type, spawn.c, spawn.r);
  });

  return {
    stageIndex,
    grid,
    enemies,
    bombs: [],
    explosions: [], // {col,row,life}
    items: [], // {col,row,type}
    particles: [],
    player: {
      col: playerSpawn.c, row: playerSpawn.r,
      x: playerSpawn.c * TILE, y: playerSpawn.r * TILE,
      speed: 150,
      alive: true,
      invincibleTime: 1200,
      facing: 'down',
      moving: false,
      animFrame: 0,
    },
    maxBombs: state ? state.maxBombs : 1,
    fireRange: state ? state.fireRange : 1,
    lives: state ? state.lives : 3,
    paused: false,
    cleared: false,
  };
}

// ---------- Input ----------
const keys = { up: false, down: false, left: false, right: false };
let bombKeyLatch = false;

const KEY_MAP = {
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
};

window.addEventListener('keydown', (e) => {
  if (KEY_MAP[e.code]) { keys[KEY_MAP[e.code]] = true; e.preventDefault(); }
  if (e.code === 'Space') { if (!bombKeyLatch) placeBomb(); bombKeyLatch = true; e.preventDefault(); }
});
window.addEventListener('keyup', (e) => {
  if (KEY_MAP[e.code]) keys[KEY_MAP[e.code]] = false;
  if (e.code === 'Space') bombKeyLatch = false;
});

// mobile pad
document.querySelectorAll('.pad-btn[data-dir]').forEach(btn => {
  const dir = btn.dataset.dir;
  const on = (ev) => { ev.preventDefault(); keys[dir] = true; };
  const off = (ev) => { ev.preventDefault(); keys[dir] = false; };
  btn.addEventListener('touchstart', on);
  btn.addEventListener('touchend', off);
  btn.addEventListener('mousedown', on);
  btn.addEventListener('mouseup', off);
  btn.addEventListener('mouseleave', off);
});
const bombBtn = document.getElementById('bomb-btn');
if (bombBtn) {
  bombBtn.addEventListener('touchstart', (e) => { e.preventDefault(); placeBomb(); });
  bombBtn.addEventListener('click', (e) => { e.preventDefault(); placeBomb(); });
}

// landscape floating joystick (left) + big bomb button (right)
// Guarded with existence checks so an out-of-date HTML file (missing these
// elements) can't crash the whole script and freeze the game.
const joystickZone = document.getElementById('joystick-zone');
const joystickKnob = document.getElementById('joystick-knob');
const bombBtnLand = document.getElementById('bomb-btn-land');
const STICK_RADIUS = 42;
const STICK_DEADZONE = 14;
let stickPointerId = null;
let stickOrigin = { x: 0, y: 0 };

function resetStickKeys() {
  keys.up = keys.down = keys.left = keys.right = false;
  if (joystickKnob) joystickKnob.style.opacity = '0';
}

if (joystickZone && joystickKnob) {
  joystickZone.addEventListener('pointerdown', (e) => {
    stickPointerId = e.pointerId;
    stickOrigin = { x: e.clientX, y: e.clientY };
    joystickKnob.style.left = e.clientX + 'px';
    joystickKnob.style.top = e.clientY + 'px';
    joystickKnob.style.opacity = '1';
    joystickZone.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  joystickZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickPointerId) return;
    const dx = e.clientX - stickOrigin.x;
    const dy = e.clientY - stickOrigin.y;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, STICK_RADIUS);
    const angle = Math.atan2(dy, dx);
    joystickKnob.style.left = (stickOrigin.x + Math.cos(angle) * clampedDist) + 'px';
    joystickKnob.style.top = (stickOrigin.y + Math.sin(angle) * clampedDist) + 'px';
    if (dist < STICK_DEADZONE) {
      keys.up = keys.down = keys.left = keys.right = false;
    } else if (Math.abs(dx) > Math.abs(dy)) {
      keys.left = dx < 0; keys.right = dx > 0; keys.up = false; keys.down = false;
    } else {
      keys.up = dy < 0; keys.down = dy > 0; keys.left = false; keys.right = false;
    }
    e.preventDefault();
  });
  function endStick(e) {
    if (e.pointerId !== stickPointerId) return;
    stickPointerId = null;
    resetStickKeys();
  }
  joystickZone.addEventListener('pointerup', endStick);
  joystickZone.addEventListener('pointercancel', endStick);
}

if (bombBtnLand) {
  bombBtnLand.addEventListener('pointerdown', (e) => { e.preventDefault(); placeBomb(); });
}

// ---------- Collision helpers ----------
function tileBlocked(col, row, ignoreBombPass) {
  if (!inBounds(col, row)) return true;
  const t = state.grid[row][col];
  if (t === HARD || t === SOFT) return true;
  const bomb = state.bombs.find(b => b.col === col && b.row === row);
  if (bomb) {
    if (ignoreBombPass && bomb === ignoreBombPass) return false;
    return true;
  }
  return false;
}

function boxBlocked(x, y, ignoreBombPass) {
  const inset = 7;
  const pts = [
    [x + inset, y + inset],
    [x + TILE - inset, y + inset],
    [x + inset, y + TILE - inset],
    [x + TILE - inset, y + TILE - inset],
  ];
  for (const [px, py] of pts) {
    const c = Math.floor(px / TILE);
    const r = Math.floor(py / TILE);
    if (tileBlocked(c, r, ignoreBombPass)) return true;
  }
  return false;
}

function overlapsCell(x, y, col, row) {
  const inset = 7;
  const left = x + inset, right = x + TILE - inset;
  const top = y + inset, bottom = y + TILE - inset;
  const tx = col * TILE, ty = row * TILE;
  return left < tx + TILE && right > tx && top < ty + TILE && bottom > ty;
}

function moveEntity(entity, dx, dy, dt, ignoreBombPass) {
  if (dx === 0 && dy === 0) return;
  const dist = entity.speed * dt;
  const nx = entity.x + dx * dist;
  const ny = entity.y + dy * dist;
  if (!boxBlocked(nx, entity.y, ignoreBombPass)) entity.x = nx;
  if (!boxBlocked(entity.x, ny, ignoreBombPass)) entity.y = ny;
  entity.col = Math.round(entity.x / TILE);
  entity.row = Math.round(entity.y / TILE);
}

// ---------- Bombs / explosions ----------
function placeBomb() {
  if (!state || state.paused || !state.player.alive) return;
  const col = Math.round(state.player.x / TILE);
  const row = Math.round(state.player.y / TILE);
  if (state.bombs.length >= state.maxBombs) return;
  if (state.bombs.some(b => b.col === col && b.row === row)) return;
  const bomb = { col, row, timer: 2000, range: state.fireRange, playerInside: true };
  state.bombs.push(bomb);
}

function explodeBomb(bomb) {
  const cells = [{ col: bomb.col, row: bomb.row }];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [dx, dy] of dirs) {
    for (let i = 1; i <= bomb.range; i++) {
      const c = bomb.col + dx * i;
      const r = bomb.row + dy * i;
      if (!inBounds(c, r)) break;
      const t = state.grid[r][c];
      if (t === HARD) break;
      cells.push({ col: c, row: r });
      if (t === SOFT) {
        state.grid[r][c] = FLOOR;
        maybeDropItem(c, r);
        break;
      }
      const chained = state.bombs.find(b => b !== bomb && b.col === c && b.row === r && b.timer > 0);
      if (chained) chained.timer = 0;
    }
  }
  for (const cell of cells) {
    state.explosions.push({ col: cell.col, row: cell.row, life: 420, max: 420 });
  }
}

function maybeDropItem(col, row) {
  if (Math.random() > 0.35) return;
  const roll = Math.random();
  const type = roll < 0.4 ? 'bomb' : roll < 0.75 ? 'fire' : 'speed';
  state.items.push({ col, row, type });
}

// ---------- Enemy AI ----------
const DIRS = [ { dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 0, dy: -1 } ];

function centered(entity) {
  return Math.abs(entity.x - entity.col * TILE) < 3 && Math.abs(entity.y - entity.row * TILE) < 3;
}

function pickEnemyDirection(enemy) {
  const open = DIRS.filter(d => !tileBlocked(enemy.col + d.dx, enemy.row + d.dy));
  if (open.length === 0) { enemy.dir = { dx: 0, dy: 0 }; return; }
  const reversed = { dx: -enemy.dir.dx, dy: -enemy.dir.dy };
  let candidates = open.filter(d => !(d.dx === reversed.dx && d.dy === reversed.dy));
  if (candidates.length === 0) candidates = open;

  if (enemy.type === 'fast' && Math.random() < 0.55) {
    const pc = state.player.col, pr = state.player.row;
    candidates.sort((a, b) => {
      const da = Math.abs((enemy.col + a.dx) - pc) + Math.abs((enemy.row + a.dy) - pr);
      const db = Math.abs((enemy.col + b.dx) - pc) + Math.abs((enemy.row + b.dy) - pr);
      return da - db;
    });
    enemy.dir = candidates[0];
  } else {
    enemy.dir = candidates[Math.floor(Math.random() * candidates.length)];
  }
}

function updateEnemy(enemy, dt) {
  if (!enemy.alive) return;
  enemy.animFrame += dt * 6;
  enemy.decisionTimer -= dt * 1000;
  if (centered(enemy) && (enemy.decisionTimer <= 0 || tileBlocked(enemy.col + enemy.dir.dx, enemy.row + enemy.dir.dy))) {
    pickEnemyDirection(enemy);
    enemy.decisionTimer = 600 + Math.random() * 700;
  }
  moveEntity(enemy, enemy.dir.dx, enemy.dir.dy, dt, null);
}

// ---------- Damage ----------
function explosionHits(col, row) {
  return state.explosions.some(ex => ex.col === col && ex.row === row);
}

function checkPlayerDamage() {
  const p = state.player;
  if (!p.alive || p.invincibleTime > 0) return;
  const col = Math.round(p.x / TILE), row = Math.round(p.y / TILE);
  if (explosionHits(col, row)) { killPlayer(); return; }
  for (const e of state.enemies) {
    if (!e.alive) continue;
    if (Math.abs(e.x - p.x) < TILE - 14 && Math.abs(e.y - p.y) < TILE - 14) { killPlayer(); return; }
  }
}

function checkEnemyDamage() {
  for (const e of state.enemies) {
    if (!e.alive) continue;
    const col = Math.round(e.x / TILE), row = Math.round(e.y / TILE);
    if (explosionHits(col, row)) e.alive = false;
  }
}

function killPlayer() {
  state.player.alive = false;
  state.lives -= 1;
  setTimeout(() => {
    if (state.lives <= 0) {
      showOverlay('GAME OVER', 'ステージ ' + (state.stageIndex + 1) + ' で力尽きた…', 'RESTART FROM STAGE 1');
    } else {
      respawnStage();
    }
  }, 700);
}

function respawnStage() {
  const keepLives = state.lives;
  const keepBombs = state.maxBombs;
  const keepFire = state.fireRange;
  state = buildStage(state.stageIndex);
  state.lives = keepLives;
  state.maxBombs = keepBombs;
  state.fireRange = keepFire;
}

function collectItems() {
  const p = state.player;
  const col = Math.round(p.x / TILE), row = Math.round(p.y / TILE);
  state.items = state.items.filter(item => {
    if (item.col === col && item.row === row) {
      if (item.type === 'bomb') state.maxBombs = Math.min(8, state.maxBombs + 1);
      if (item.type === 'fire') state.fireRange = Math.min(8, state.fireRange + 1);
      if (item.type === 'speed') state.player.speed = Math.min(230, state.player.speed + 18);
      return false;
    }
    return true;
  });
}

// ---------- Overlay ----------
let onOverlayAction = null;
function showOverlay(title, text, btnLabel) {
  overlayTitle.textContent = title;
  overlayText.textContent = text;
  overlayBtn.textContent = btnLabel;
  overlay.classList.add('show');
  state.paused = true;
}
overlayBtn.addEventListener('click', () => { if (onOverlayAction) onOverlayAction(); });

function startGame(fresh) {
  overlay.classList.remove('show');
  if (fresh) {
    state = buildStage(0);
    state.maxBombs = 1;
    state.fireRange = 1;
    state.lives = 3;
  }
}

onOverlayAction = () => startGame(true);

// ---------- Main loop ----------
let lastTime = performance.now();

function update(dt) {
  if (!state || state.paused) return;
  const p = state.player;

  if (p.alive) {
    let dx = 0, dy = 0;
    if (keys.left) { dx = -1; p.facing = 'left'; }
    else if (keys.right) { dx = 1; p.facing = 'right'; }
    else if (keys.up) { dy = -1; p.facing = 'up'; }
    else if (keys.down) { dy = 1; p.facing = 'down'; }
    p.moving = dx !== 0 || dy !== 0;
    if (p.moving) p.animFrame += dt * 8;

    const activeBomb = state.bombs.find(b => b.playerInside);
    if (activeBomb && !overlapsCell(p.x, p.y, activeBomb.col, activeBomb.row)) {
      activeBomb.playerInside = false;
    }
    moveEntity(p, dx, dy, dt, (activeBomb && activeBomb.playerInside) ? activeBomb : null);
    if (p.invincibleTime > 0) p.invincibleTime -= dt * 1000;
    collectItems();
  }

  for (const e of state.enemies) updateEnemy(e, dt);

  for (const b of state.bombs) b.timer -= dt * 1000;
  const toExplode = state.bombs.filter(b => b.timer <= 0);
  for (const b of toExplode) explodeBomb(b);
  state.bombs = state.bombs.filter(b => b.timer > 0);

  for (const ex of state.explosions) ex.life -= dt * 1000;
  state.explosions = state.explosions.filter(ex => ex.life > 0);

  checkEnemyDamage();
  state.enemies = state.enemies.filter(e => e.alive || flagDeath(e));
  checkPlayerDamage();

  updateHud();

  const remaining = state.enemies.filter(e => e.alive).length;
  if (remaining === 0 && !state.cleared && p.alive) {
    state.cleared = true;
    if (state.stageIndex >= STAGE_CONFIGS.length - 1) {
      showOverlay('YOU WIN!', '全ステージクリア！お見事！', 'PLAY AGAIN');
    } else {
      showOverlay('STAGE CLEAR', 'ステージ ' + (state.stageIndex + 2) + ' へ進む', 'NEXT STAGE');
      const nextIndex = state.stageIndex + 1;
      onOverlayAction = () => {
        const keepLives = state.lives, keepBombs = state.maxBombs, keepFire = state.fireRange;
        state = buildStage(nextIndex);
        state.lives = keepLives; state.maxBombs = keepBombs; state.fireRange = keepFire;
        overlay.classList.remove('show');
        onOverlayAction = () => startGame(true);
      };
    }
  }
}

function flagDeath(e) {
  if (!e.alive) {
    for (let i = 0; i < 8; i++) {
      state.particles.push({
        x: e.x + TILE / 2, y: e.y + TILE / 2,
        vx: (Math.random() - 0.5) * 140, vy: (Math.random() - 0.5) * 140,
        life: 500, color: e.color,
      });
    }
  }
  return false;
}

function updateHud() {
  stageNumEl.textContent = state.stageIndex + 1;
  livesNumEl.textContent = Math.max(0, state.lives);
  bombNumEl.textContent = state.maxBombs;
  fireNumEl.textContent = state.fireRange;
  enemyNumEl.textContent = state.enemies.filter(e => e.alive).length;
}

// ---------- Rendering ----------
function drawFloor() {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#3a4a3a' : '#33422f';
      ctx.fillRect(c * TILE, r * TILE, TILE, TILE);
    }
  }
}

function drawWalls() {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const t = state.grid[r][c];
      const x = c * TILE, y = r * TILE;
      if (t === HARD) {
        ctx.fillStyle = '#545b64';
        ctx.fillRect(x, y, TILE, TILE);
        ctx.fillStyle = '#3d434a';
        ctx.fillRect(x, y, TILE, 4);
        ctx.fillRect(x, y, 4, TILE);
        ctx.fillStyle = '#6d747c';
        ctx.fillRect(x + TILE - 4, y, 4, TILE);
        ctx.fillRect(x, y + TILE - 4, TILE, 4);
        ctx.fillStyle = '#2b3036';
        ctx.beginPath();
        ctx.arc(x + 6, y + 6, 2, 0, 7); ctx.arc(x + TILE - 6, y + 6, 2, 0, 7);
        ctx.arc(x + 6, y + TILE - 6, 2, 0, 7); ctx.arc(x + TILE - 6, y + TILE - 6, 2, 0, 7);
        ctx.fill();
      } else if (t === SOFT) {
        ctx.fillStyle = '#a9612f';
        ctx.fillRect(x, y, TILE, TILE);
        ctx.strokeStyle = '#7a4420';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 2, y + 2, TILE - 4, TILE - 4);
        ctx.beginPath();
        ctx.moveTo(x + 2, y + TILE / 2); ctx.lineTo(x + TILE - 2, y + TILE / 2);
        ctx.moveTo(x + TILE / 2, y + 2); ctx.lineTo(x + TILE / 2, y + TILE / 2 - 2);
        ctx.moveTo(x + TILE / 2, y + TILE / 2 + 2); ctx.lineTo(x + TILE / 2, y + TILE - 2);
        ctx.stroke();
      }
    }
  }
}

function drawItems() {
  for (const item of state.items) {
    const x = item.col * TILE + TILE / 2, y = item.row * TILE + TILE / 2;
    ctx.save();
    ctx.translate(x, y);
    if (item.type === 'bomb') {
      ctx.fillStyle = '#20242b';
      ctx.beginPath(); ctx.arc(0, 2, 11, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffb84d'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(4, -16); ctx.stroke();
    } else if (item.type === 'fire') {
      ctx.fillStyle = '#ff8a3d';
      ctx.beginPath();
      ctx.moveTo(0, -12); ctx.quadraticCurveTo(9, 0, 0, 13); ctx.quadraticCurveTo(-9, 0, 0, -12);
      ctx.fill();
      ctx.fillStyle = '#ffe08a';
      ctx.beginPath(); ctx.ellipse(0, 4, 3.5, 6, 0, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.strokeStyle = '#5ad1e6'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(4, -12); ctx.lineTo(-4, 1); ctx.lineTo(3, 1); ctx.lineTo(-4, 13);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawBombs() {
  for (const b of state.bombs) {
    const x = b.col * TILE + TILE / 2, y = b.row * TILE + TILE / 2;
    const pulse = 1 + Math.sin(performance.now() / (b.timer < 500 ? 60 : 160)) * 0.08;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = '#1b1f26';
    ctx.beginPath(); ctx.arc(0, 2, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3a4048';
    ctx.beginPath(); ctx.arc(-4, -3, 3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffb84d'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -11); ctx.quadraticCurveTo(6, -18, 2, -22); ctx.stroke();
    ctx.fillStyle = b.timer < 500 ? '#ff5d3b' : '#ffd66b';
    ctx.beginPath(); ctx.arc(2, -22, 2.4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

function drawExplosions() {
  for (const ex of state.explosions) {
    const x = ex.col * TILE, y = ex.row * TILE;
    const t = ex.life / ex.max;
    ctx.save();
    ctx.globalAlpha = 0.55 + t * 0.45;
    const grad = ctx.createRadialGradient(x + TILE / 2, y + TILE / 2, 2, x + TILE / 2, y + TILE / 2, TILE / 1.4);
    grad.addColorStop(0, '#fff3c4');
    grad.addColorStop(0.4, '#ffb84d');
    grad.addColorStop(1, '#ff5d3b');
    ctx.fillStyle = grad;
    ctx.fillRect(x + 2, y + 2, TILE - 4, TILE - 4);
    ctx.restore();
  }
}

function drawParticles(dt) {
  state.particles.forEach(p => { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt * 1000; });
  state.particles = state.particles.filter(p => p.life > 0);
  for (const p of state.particles) {
    ctx.globalAlpha = Math.max(0, p.life / 500);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    ctx.globalAlpha = 1;
  }
}

function drawCharacterBase(x, y, bodyColor, darkColor, bob, eyesDir, blink) {
  ctx.save();
  ctx.translate(x + TILE / 2, y + TILE / 2 + bob);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(0, 15 - bob, 12, 4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = bodyColor;
  ctx.beginPath(); ctx.ellipse(0, 2, 13, 14, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = darkColor;
  ctx.beginPath(); ctx.ellipse(0, 10, 13, 6, 0, 0, Math.PI * 2); ctx.fill();
  let ex1 = -5, ex2 = 5, ey = -2;
  if (eyesDir === 'left') { ex1 = -7; ex2 = 1; }
  if (eyesDir === 'right') { ex1 = -1; ex2 = 7; }
  if (eyesDir === 'up') { ey = -5; }
  if (eyesDir === 'down') { ey = 1; }
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(ex1, ey, 4, 0, Math.PI * 2); ctx.arc(ex2, ey, 4, 0, Math.PI * 2); ctx.fill();
  if (!blink) {
    ctx.fillStyle = '#20242b';
    ctx.beginPath(); ctx.arc(ex1, ey, 2, 0, Math.PI * 2); ctx.arc(ex2, ey, 2, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function roundRectPath(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Chibi (three-head-tall) hero sprite: oversized round head, small body,
// stubby limbs, a flowing cape, and big sparkly eyes for a cute-hero look.
function drawPlayer() {
  const p = state.player;
  if (!p.alive) return;
  if (p.invincibleTime > 0 && Math.floor(performance.now() / 90) % 2 === 0) return;

  const walking = p.moving;
  const swing = walking ? Math.sin(p.animFrame) : 0;
  const bob = walking ? Math.abs(Math.cos(p.animFrame)) * -1.5 : 0;

  const SUIT = '#5ad1e6';
  const SUIT_DARK = '#2a7d8f';
  const SKIN = '#ffe3c2';
  const SKIN_SHADE = '#f4c99a';
  const HAIR = '#2a2f38';
  const CAPE = '#ff5d3b';
  const CAPE_DARK = '#c73f22';
  const BOOT = '#3a4048';
  const BLUSH = 'rgba(255, 140, 140, 0.55)';
  const STAR = '#ffd66b';

  ctx.save();
  ctx.translate(p.x + TILE / 2, p.y + TILE / 2 + bob);
  const facingLeft = p.facing === 'left';
  const SCALE = 0.8; // shrink so the sprite reads clearly inside one tile
  ctx.scale(facingLeft ? -SCALE : SCALE, SCALE);

  // ground shadow
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(0, 12.5, 10, 3, 0, 0, Math.PI * 2);
  ctx.fill();

  // cape, flows behind and waves gently while walking
  const wave = walking ? swing * 3 : Math.sin(performance.now() / 350) * 1.2;
  ctx.fillStyle = CAPE;
  ctx.beginPath();
  ctx.moveTo(-6, -8);
  ctx.quadraticCurveTo(-13 + wave, 0, -9 + wave * 1.4, 11);
  ctx.quadraticCurveTo(-3, 6, 0, 8);
  ctx.quadraticCurveTo(3, 6, 8 - wave, 10);
  ctx.quadraticCurveTo(12 - wave, 0, 6, -8);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = CAPE_DARK;
  ctx.beginPath();
  ctx.moveTo(-9 + wave * 1.4, 11);
  ctx.quadraticCurveTo(-3, 6, 0, 8);
  ctx.quadraticCurveTo(-2, 9, -4 + wave, 12);
  ctx.closePath();
  ctx.fill();

  const legLift = walking ? Math.max(0, swing) * 2.5 : 0;
  const legLift2 = walking ? Math.max(0, -swing) * 2.5 : 0;

  // stubby legs
  ctx.fillStyle = BOOT;
  roundRectPath(-5.5, 5 - legLift2, 5, 7 + legLift2, 2.5);
  ctx.fill();
  roundRectPath(0.5, 5 - legLift, 5, 7 + legLift, 2.5);
  ctx.fill();

  // small round body
  ctx.fillStyle = SUIT;
  roundRectPath(-7, -8, 14, 13, 6);
  ctx.fill();
  ctx.fillStyle = SUIT_DARK;
  roundRectPath(-7, 1, 14, 4, 3);
  ctx.fill();

  // chest emblem (little star badge)
  ctx.fillStyle = STAR;
  drawStar(0, -2, 3, 5);

  // stubby arms
  ctx.fillStyle = SUIT;
  ctx.beginPath();
  ctx.ellipse(7.5, -3 + swing * 1.5, 3, 4.5, 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(-7.5, -3 - swing * 1.5, 3, 4.5, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = SKIN;
  ctx.beginPath();
  ctx.arc(7.5, 0 + swing * 1.5, 2.6, 0, Math.PI * 2);
  ctx.arc(-7.5, 0 - swing * 1.5, 2.6, 0, Math.PI * 2);
  ctx.fill();

  // oversized head (this is what makes it read as "three heads tall")
  ctx.fillStyle = SKIN;
  ctx.beginPath();
  ctx.arc(0, -19, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = SKIN_SHADE;
  ctx.beginPath();
  ctx.arc(0, -14.5, 9, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.fill();

  // hair
  ctx.fillStyle = HAIR;
  ctx.beginPath();
  ctx.arc(0, -21, 12.3, Math.PI * 0.98, Math.PI * 2.02);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-9, -27);
  ctx.quadraticCurveTo(-12, -22, -9.5, -17);
  ctx.quadraticCurveTo(-11.5, -23, -6, -26.5);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(6, -28);
  ctx.quadraticCurveTo(10, -25, 8, -19);
  ctx.quadraticCurveTo(11, -25, 5, -27.5);
  ctx.closePath();
  ctx.fill();

  // face, direction-dependent
  if (p.facing === 'up') {
    // back of head: just the hair dome, no face
  } else if (p.facing === 'down') {
    ctx.fillStyle = BLUSH;
    ctx.beginPath(); ctx.ellipse(-7, -16, 2.4, 1.7, 0, 0, Math.PI * 2);
    ctx.ellipse(7, -16, 2.4, 1.7, 0, 0, Math.PI * 2); ctx.fill();
    drawBigEye(-4, -19, facingLeft);
    drawBigEye(4, -19, facingLeft);
    ctx.strokeStyle = '#c98f5e';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, -13.5, 1.8, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else {
    // left / right, drawn as "right-facing" then mirrored via ctx.scale
    ctx.fillStyle = BLUSH;
    ctx.beginPath(); ctx.ellipse(6, -15.5, 2.6, 1.8, 0, 0, Math.PI * 2); ctx.fill();
    drawBigEye(5, -19, false);
    ctx.fillStyle = SKIN_SHADE;
    ctx.beginPath();
    ctx.moveTo(10.5, -20);
    ctx.lineTo(13, -18.5);
    ctx.lineTo(10.5, -17.5);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

function drawBigEye(x, y, mirrored) {
  ctx.fillStyle = '#20242b';
  ctx.beginPath();
  ctx.ellipse(x, y, 2.6, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x + (mirrored ? -1 : 1) * 0.9, y - 1, 1.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x + (mirrored ? 0.6 : -0.6), y + 1.2, 0.6, 0, Math.PI * 2);
  ctx.fill();
}

function drawStar(cx, cy, outerR, points) {
  const innerR = outerR * 0.45;
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (Math.PI / points) * i - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function drawEnemies() {
  for (const e of state.enemies) {
    if (!e.alive) continue;
    const bob = Math.sin(e.animFrame) * 2;
    let dir = 'down';
    if (e.dir.dx < 0) dir = 'left'; else if (e.dir.dx > 0) dir = 'right';
    else if (e.dir.dy < 0) dir = 'up'; else if (e.dir.dy > 0) dir = 'down';
    drawCharacterBase(e.x, e.y, e.color, e.dark, bob, dir, false);
  }
}

function render(dt) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!state) return;
  drawFloor();
  drawWalls();
  drawItems();
  drawExplosions();
  drawBombs();
  const all = [state.player, ...state.enemies].sort((a, b) => a.y - b.y);
  for (const ent of all) {
    if (ent === state.player) drawPlayer();
    else if (ent.alive) {
      const bob = Math.sin(ent.animFrame) * 2;
      let dir = 'down';
      if (ent.dir.dx < 0) dir = 'left'; else if (ent.dir.dx > 0) dir = 'right';
      else if (ent.dir.dy < 0) dir = 'up'; else if (ent.dir.dy > 0) dir = 'down';
      drawCharacterBase(ent.x, ent.y, ent.color, ent.dark, bob, dir, false);
    }
  }
  drawParticles(dt);
}

function loop(now) {
  const dt = Math.min(0.033, (now - lastTime) / 1000);
  lastTime = now;
  update(dt);
  render(dt);
  requestAnimationFrame(loop);
}

startGame(true);
requestAnimationFrame(loop);
