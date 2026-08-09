// ===== BOMBER CRAWL - Battle Client =====
const TILE = 40;
const COLS = 15;
const ROWS = 13;
const FLOOR = 0, HARD = 1, SOFT = 2;

const PLAYER_COLORS = [
  { suit: '#5ad1e6', dark: '#2a7d8f' },
  { suit: '#ff6b9d', dark: '#a8395f' },
  { suit: '#c4e05a', dark: '#7a9c2a' },
  { suit: '#ffb84d', dark: '#b3771f' },
];

const screenJoin = document.getElementById('screen-join');
const screenLobby = document.getElementById('screen-lobby');
const screenGame = document.getElementById('screen-game');
const overlay = document.getElementById('overlay');

const nameInput = document.getElementById('name-input');
const roomInput = document.getElementById('room-input');
const joinBtn = document.getElementById('join-btn');
const errorMsg = document.getElementById('error-msg');

const roomCodeDisplay = document.getElementById('room-code-display');
const playerListEl = document.getElementById('player-list');
const readyBtn = document.getElementById('ready-btn');
const startBtn = document.getElementById('start-btn');
const lobbyMsg = document.getElementById('lobby-msg');

const hudPlayers = document.getElementById('hud-players');
const hudTimer = document.getElementById('hud-timer');
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const overlayTitle = document.getElementById('overlay-title');
const overlayText = document.getElementById('overlay-text');
const rematchBtn = document.getElementById('rematch-btn');
const leaveBtn = document.getElementById('leave-btn');

let ws = null;
let myId = null;
let myColorIndex = 0;
let isHost = false;
let latestState = null;
let renderPlayers = new Map(); // id -> {x,y} smoothed positions

function showScreen(name) {
  screenJoin.classList.toggle('hidden', name !== 'join');
  screenLobby.classList.toggle('hidden', name !== 'lobby');
  screenGame.classList.toggle('hidden', name !== 'game');
}

function connect() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}/ws`);
  ws.addEventListener('open', () => {
    errorMsg.textContent = '';
  });
  ws.addEventListener('close', () => {
    errorMsg.textContent = 'サーバーとの接続が切れました。ページを再読み込みしてください。';
  });
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    handleMessage(msg);
  });
}

function send(msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}

joinBtn.addEventListener('click', () => {
  const name = nameInput.value.trim() || 'プレイヤー';
  const room = roomInput.value.trim().toUpperCase();
  if (!ws) connect();
  const trySend = () => send({ type: 'join', name, room });
  if (ws.readyState === 1) trySend();
  else ws.addEventListener('open', trySend, { once: true });
});

readyBtn.addEventListener('click', () => {
  readyBtn.classList.toggle('active');
  const nowReady = readyBtn.textContent === '準備完了';
  send({ type: 'ready', ready: nowReady });
  readyBtn.textContent = nowReady ? '準備解除' : '準備完了';
});

startBtn.addEventListener('click', () => send({ type: 'start' }));
rematchBtn.addEventListener('click', () => { send({ type: 'rematch' }); overlay.classList.remove('show'); });
leaveBtn.addEventListener('click', () => location.reload());

function handleMessage(msg) {
  if (msg.type === 'error') {
    errorMsg.textContent = msg.message;
    return;
  }
  if (msg.type === 'joined') {
    myId = msg.playerId;
    myColorIndex = msg.colorIndex;
    roomCodeDisplay.textContent = msg.room;
    showScreen('lobby');
    return;
  }
  if (msg.type === 'lobby') {
    renderLobby(msg);
    return;
  }
  if (msg.type === 'starting') {
    showScreen('game');
    renderPlayers.clear();
    return;
  }
  if (msg.type === 'state') {
    latestState = msg;
    updateHud(msg);
    return;
  }
  if (msg.type === 'matchOver') {
    const isMe = msg.winnerId === myId;
    overlayTitle.textContent = msg.winnerName ? 'MATCH OVER' : 'DRAW';
    overlayText.textContent = msg.winnerName
      ? (isMe ? 'あなたの勝利！おめでとう！' : `${msg.winnerName} の勝利！`)
      : '引き分けでした';
    rematchBtn.style.display = isHost ? 'block' : 'none';
    overlay.classList.add('show');
    return;
  }
}

function renderLobby(msg) {
  roomCodeDisplay.textContent = msg.code;
  playerListEl.innerHTML = '';
  isHost = false;
  msg.players.forEach(p => {
    if (p.id === myId && p.isHost) isHost = true;
    const li = document.createElement('li');
    const color = PLAYER_COLORS[p.colorIndex] || PLAYER_COLORS[0];
    li.innerHTML = `
      <span><span class="swatch" style="background:${color.suit}"></span>${escapeHtml(p.name)}${p.isHost ? ' 👑' : ''}${p.id === myId ? '（あなた）' : ''}</span>
      <span class="ready-tag ${p.ready ? 'yes' : 'no'}">${p.ready ? 'READY' : '準備中'}</span>
    `;
    playerListEl.appendChild(li);
  });
  startBtn.disabled = !(isHost && msg.canStart);
  startBtn.style.display = isHost ? 'block' : 'none';
  lobbyMsg.textContent = msg.players.length < 2
    ? 'あと1人以上参加すると開始できます'
    : (isHost ? '準備ができたら「ゲーム開始」を押してください' : 'ホストの開始を待っています…');
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function updateHud(state) {
  hudPlayers.innerHTML = '';
  state.players.forEach(p => {
    const color = PLAYER_COLORS[p.colorIndex] || PLAYER_COLORS[0];
    const div = document.createElement('div');
    div.className = 'hud-player' + (p.lives <= 0 ? ' dead' : '');
    div.innerHTML = `<span class="swatch" style="background:${color.suit}"></span>${escapeHtml(p.name)} ${'♥'.repeat(Math.max(0, p.lives))}`;
    hudPlayers.appendChild(div);
  });
  const t = Math.max(0, Math.ceil(state.timeLeft));
  const m = Math.floor(t / 60), s = t % 60;
  hudTimer.textContent = `${m}:${s.toString().padStart(2, '0')}`;
}

// ---------------- Input ----------------
const keys = { up: false, down: false, left: false, right: false };
let lastSent = '';
let bombLatch = false;

const KEY_MAP = {
  ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
};

function sendInputIfChanged() {
  const sig = `${keys.up}${keys.down}${keys.left}${keys.right}`;
  if (sig !== lastSent) {
    lastSent = sig;
    send({ type: 'input', up: keys.up, down: keys.down, left: keys.left, right: keys.right });
  }
}

window.addEventListener('keydown', (e) => {
  if (KEY_MAP[e.code]) { keys[KEY_MAP[e.code]] = true; sendInputIfChanged(); e.preventDefault(); }
  if (e.code === 'Space') { if (!bombLatch) send({ type: 'bomb' }); bombLatch = true; e.preventDefault(); }
});
window.addEventListener('keyup', (e) => {
  if (KEY_MAP[e.code]) { keys[KEY_MAP[e.code]] = false; sendInputIfChanged(); }
  if (e.code === 'Space') bombLatch = false;
});

document.querySelectorAll('.pad-btn[data-dir]').forEach(btn => {
  const dir = btn.dataset.dir;
  const on = (ev) => { ev.preventDefault(); keys[dir] = true; sendInputIfChanged(); };
  const off = (ev) => { ev.preventDefault(); keys[dir] = false; sendInputIfChanged(); };
  btn.addEventListener('touchstart', on); btn.addEventListener('touchend', off);
  btn.addEventListener('mousedown', on); btn.addEventListener('mouseup', off); btn.addEventListener('mouseleave', off);
});
const bombBtnEl = document.getElementById('bomb-btn');
if (bombBtnEl) {
  bombBtnEl.addEventListener('touchstart', (e) => { e.preventDefault(); send({ type: 'bomb' }); });
  bombBtnEl.addEventListener('click', (e) => { e.preventDefault(); send({ type: 'bomb' }); });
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
  sendInputIfChanged();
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
    sendInputIfChanged();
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
  bombBtnLand.addEventListener('pointerdown', (e) => { e.preventDefault(); send({ type: 'bomb' }); });
}


// ---------------- Rendering ----------------
function drawFloor() {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#3a4a3a' : '#33422f';
      ctx.fillRect(c * TILE, r * TILE, TILE, TILE);
    }
  }
}

function drawWalls(grid) {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const t = grid[r][c];
      const x = c * TILE, y = r * TILE;
      if (t === HARD) {
        ctx.fillStyle = '#545b64'; ctx.fillRect(x, y, TILE, TILE);
        ctx.fillStyle = '#3d434a'; ctx.fillRect(x, y, TILE, 4); ctx.fillRect(x, y, 4, TILE);
        ctx.fillStyle = '#6d747c'; ctx.fillRect(x + TILE - 4, y, 4, TILE); ctx.fillRect(x, y + TILE - 4, TILE, 4);
        ctx.fillStyle = '#2b3036';
        ctx.beginPath();
        ctx.arc(x + 6, y + 6, 2, 0, 7); ctx.arc(x + TILE - 6, y + 6, 2, 0, 7);
        ctx.arc(x + 6, y + TILE - 6, 2, 0, 7); ctx.arc(x + TILE - 6, y + TILE - 6, 2, 0, 7);
        ctx.fill();
      } else if (t === SOFT) {
        ctx.fillStyle = '#a9612f'; ctx.fillRect(x, y, TILE, TILE);
        ctx.strokeStyle = '#7a4420'; ctx.lineWidth = 2;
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

function drawItems(items) {
  for (const item of items) {
    const x = item.col * TILE + TILE / 2, y = item.row * TILE + TILE / 2;
    ctx.save(); ctx.translate(x, y);
    if (item.type === 'bomb') {
      ctx.fillStyle = '#20242b'; ctx.beginPath(); ctx.arc(0, 2, 11, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffb84d'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(4, -16); ctx.stroke();
    } else if (item.type === 'fire') {
      ctx.fillStyle = '#ff8a3d';
      ctx.beginPath(); ctx.moveTo(0, -12); ctx.quadraticCurveTo(9, 0, 0, 13); ctx.quadraticCurveTo(-9, 0, 0, -12); ctx.fill();
      ctx.fillStyle = '#ffe08a'; ctx.beginPath(); ctx.ellipse(0, 4, 3.5, 6, 0, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.strokeStyle = '#5ad1e6'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(4, -12); ctx.lineTo(-4, 1); ctx.lineTo(3, 1); ctx.lineTo(-4, 13); ctx.stroke();
    }
    ctx.restore();
  }
}

function drawBombs(bombs) {
  for (const b of bombs) {
    const x = b.col * TILE + TILE / 2, y = b.row * TILE + TILE / 2;
    const pulse = 1 + Math.sin(performance.now() / (b.timer < 500 ? 60 : 160)) * 0.08;
    ctx.save(); ctx.translate(x, y); ctx.scale(pulse, pulse);
    ctx.fillStyle = '#1b1f26'; ctx.beginPath(); ctx.arc(0, 2, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3a4048'; ctx.beginPath(); ctx.arc(-4, -3, 3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffb84d'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -11); ctx.quadraticCurveTo(6, -18, 2, -22); ctx.stroke();
    ctx.fillStyle = b.timer < 500 ? '#ff5d3b' : '#ffd66b';
    ctx.beginPath(); ctx.arc(2, -22, 2.4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
}

function drawExplosions(explosions) {
  for (const ex of explosions) {
    const x = ex.col * TILE, y = ex.row * TILE;
    const t = ex.life / 420;
    ctx.save(); ctx.globalAlpha = 0.55 + t * 0.45;
    const grad = ctx.createRadialGradient(x + TILE / 2, y + TILE / 2, 2, x + TILE / 2, y + TILE / 2, TILE / 1.4);
    grad.addColorStop(0, '#fff3c4'); grad.addColorStop(0.4, '#ffb84d'); grad.addColorStop(1, '#ff5d3b');
    ctx.fillStyle = grad; ctx.fillRect(x + 2, y + 2, TILE - 4, TILE - 4);
    ctx.restore();
  }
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

function drawBigEye(x, y, mirrored) {
  ctx.fillStyle = '#20242b';
  ctx.beginPath(); ctx.ellipse(x, y, 2.6, 3.2, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(x + (mirrored ? -1 : 1) * 0.9, y - 1, 1.1, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x + (mirrored ? 0.6 : -0.6), y + 1.2, 0.6, 0, Math.PI * 2); ctx.fill();
}

function drawStar(cx, cy, outerR, points) {
  const innerR = outerR * 0.45;
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (Math.PI / points) * i - Math.PI / 2;
    const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath(); ctx.fill();
}

// Chibi hero, parametrized by suit color, with a floating name tag.
function drawHero(x, y, colorIndex, facing, moving, animFrame, invincible, name, alive) {
  const color = PLAYER_COLORS[colorIndex] || PLAYER_COLORS[0];
  const SUIT = color.suit, SUIT_DARK = color.dark;
  const SKIN = '#ffe3c2', SKIN_SHADE = '#f4c99a', HAIR = '#2a2f38';
  // Cape matches the player's own color (not a fixed red) so the whole
  // silhouette reads as "their color" at a glance during battle.
  const CAPE = color.suit, CAPE_DARK = color.dark, BOOT = '#3a4048';
  const BLUSH = 'rgba(255, 140, 140, 0.55)', STAR = '#ffd66b';

  if (!alive) {
    ctx.save();
    ctx.globalAlpha = 0.3;
    ctx.translate(x + TILE / 2, y + TILE / 2);
    ctx.fillStyle = '#8a8f98';
    ctx.beginPath(); ctx.arc(0, -14, 9, 0, Math.PI * 2); ctx.fill();
    ctx.font = '8px monospace'; ctx.fillStyle = '#e8e6df'; ctx.textAlign = 'center';
    ctx.fillText(name, 0, -30);
    ctx.restore();
    return;
  }
  if (invincible && Math.floor(performance.now() / 90) % 2 === 0) return;

  const swing = moving ? Math.sin(animFrame) : 0;
  const bob = moving ? Math.abs(Math.cos(animFrame)) * -1.5 : 0;

  ctx.save();
  ctx.translate(x + TILE / 2, y + TILE / 2 + bob);

  // name tag drawn before shrinking, so it stays legible
  ctx.font = 'bold 8px monospace';
  ctx.fillStyle = '#e8e6df'; ctx.textAlign = 'center';
  ctx.fillText(name, 0, -33);

  const facingLeft = facing === 'left';
  const SCALE = 0.8; // shrink so the sprite reads clearly inside one tile
  ctx.scale(facingLeft ? -SCALE : SCALE, SCALE);

  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(0, 12.5, 10, 3, 0, 0, Math.PI * 2); ctx.fill();

  const wave = moving ? swing * 3 : Math.sin(performance.now() / 350) * 1.2;
  ctx.fillStyle = CAPE;
  ctx.beginPath();
  ctx.moveTo(-6, -8);
  ctx.quadraticCurveTo(-13 + wave, 0, -9 + wave * 1.4, 11);
  ctx.quadraticCurveTo(-3, 6, 0, 8);
  ctx.quadraticCurveTo(3, 6, 8 - wave, 10);
  ctx.quadraticCurveTo(12 - wave, 0, 6, -8);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = CAPE_DARK;
  ctx.beginPath();
  ctx.moveTo(-9 + wave * 1.4, 11); ctx.quadraticCurveTo(-3, 6, 0, 8);
  ctx.quadraticCurveTo(-2, 9, -4 + wave, 12); ctx.closePath(); ctx.fill();

  const legLift = moving ? Math.max(0, swing) * 2.5 : 0;
  const legLift2 = moving ? Math.max(0, -swing) * 2.5 : 0;
  ctx.fillStyle = BOOT;
  roundRectPath(-5.5, 5 - legLift2, 5, 7 + legLift2, 2.5); ctx.fill();
  roundRectPath(0.5, 5 - legLift, 5, 7 + legLift, 2.5); ctx.fill();

  ctx.fillStyle = SUIT;
  roundRectPath(-7, -8, 14, 13, 6); ctx.fill();
  ctx.fillStyle = SUIT_DARK;
  roundRectPath(-7, 1, 14, 4, 3); ctx.fill();

  ctx.fillStyle = STAR;
  drawStar(0, -2, 3, 5);

  ctx.fillStyle = SUIT;
  ctx.beginPath(); ctx.ellipse(7.5, -3 + swing * 1.5, 3, 4.5, 0.2, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(-7.5, -3 - swing * 1.5, 3, 4.5, -0.2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = SKIN;
  ctx.beginPath();
  ctx.arc(7.5, 0 + swing * 1.5, 2.6, 0, Math.PI * 2);
  ctx.arc(-7.5, 0 - swing * 1.5, 2.6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = SKIN;
  ctx.beginPath(); ctx.arc(0, -19, 12, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = SKIN_SHADE;
  ctx.beginPath(); ctx.arc(0, -14.5, 9, 0.15 * Math.PI, 0.85 * Math.PI); ctx.fill();

  ctx.fillStyle = HAIR;
  ctx.beginPath(); ctx.arc(0, -21, 12.3, Math.PI * 0.98, Math.PI * 2.02); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-9, -27); ctx.quadraticCurveTo(-12, -22, -9.5, -17); ctx.quadraticCurveTo(-11.5, -23, -6, -26.5);
  ctx.closePath(); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(6, -28); ctx.quadraticCurveTo(10, -25, 8, -19); ctx.quadraticCurveTo(11, -25, 5, -27.5);
  ctx.closePath(); ctx.fill();

  if (facing === 'up') {
    // back of head only
  } else if (facing === 'down') {
    ctx.fillStyle = BLUSH;
    ctx.beginPath(); ctx.ellipse(-7, -16, 2.4, 1.7, 0, 0, Math.PI * 2); ctx.ellipse(7, -16, 2.4, 1.7, 0, 0, Math.PI * 2); ctx.fill();
    drawBigEye(-4, -19, facingLeft); drawBigEye(4, -19, facingLeft);
    ctx.strokeStyle = '#c98f5e'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, -13.5, 1.8, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  } else {
    ctx.fillStyle = BLUSH;
    ctx.beginPath(); ctx.ellipse(6, -15.5, 2.6, 1.8, 0, 0, Math.PI * 2); ctx.fill();
    drawBigEye(5, -19, false);
    ctx.fillStyle = SKIN_SHADE;
    ctx.beginPath(); ctx.moveTo(10.5, -20); ctx.lineTo(13, -18.5); ctx.lineTo(10.5, -17.5); ctx.closePath(); ctx.fill();
  }

  ctx.restore();
}

function render(dt) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!latestState) return;
  drawFloor();
  drawWalls(latestState.grid);
  drawItems(latestState.items);
  drawExplosions(latestState.explosions);
  drawBombs(latestState.bombs);

  // smooth player positions toward latest server values
  for (const p of latestState.players) {
    if (!renderPlayers.has(p.id)) renderPlayers.set(p.id, { x: p.x, y: p.y });
    const rp = renderPlayers.get(p.id);
    const lerp = Math.min(1, dt * 18);
    rp.x += (p.x - rp.x) * lerp;
    rp.y += (p.y - rp.y) * lerp;
  }

  const sorted = [...latestState.players].sort((a, b) => a.y - b.y);
  for (const p of sorted) {
    const rp = renderPlayers.get(p.id) || { x: p.x, y: p.y };
    drawHero(rp.x, rp.y, p.colorIndex, p.facing, p.moving, p.animFrame, p.invincible, p.name, p.alive);
  }
}

let lastTime = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  if (!screenGame.classList.contains('hidden')) render(dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
