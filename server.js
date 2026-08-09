// ===== BOMBER CRAWL - Battle Server =====
// Authoritative Node.js server for 2-4 player network battles.
// Run with: npm install && node server.js
// Then have players open http://<your-ip>:PORT/multiplayer.html in a browser.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const TILE = 40;
const COLS = 15;
const ROWS = 13;
const FLOOR = 0, HARD = 1, SOFT = 2;
const TICK_MS = 1000 / 30;
const MATCH_SECONDS = 180;
const START_LIVES = 3;
const RESPAWN_INVINCIBLE_MS = 1800;

const PLAYER_COLORS = [
  { suit: '#5ad1e6', dark: '#2a7d8f', label: 'サイアン' },
  { suit: '#ff6b9d', dark: '#a8395f', label: 'ピンク' },
  { suit: '#c4e05a', dark: '#7a9c2a', label: 'ライム' },
  { suit: '#ffb84d', dark: '#b3771f', label: 'オレンジ' },
];

const CORNERS = [
  { c: 1, r: 1 },
  { c: COLS - 2, r: 1 },
  { c: 1, r: ROWS - 2 },
  { c: COLS - 2, r: ROWS - 2 },
];

// ---------------- Static file server ----------------
const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

const server = http.createServer((req, res) => {
  let reqPath = req.url.split('?')[0];
  if (reqPath === '/') reqPath = '/multiplayer.html';
  const filePath = path.join(PUBLIC_DIR, reqPath);
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('Forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, path: '/ws' });

// ---------------- Grid generation (mirrors single-player logic) ----------------
function inBounds(c, r) { return c >= 0 && c < COLS && r >= 0 && r < ROWS; }

function generateGrid(density, safeZones) {
  const grid = [];
  for (let r = 0; r < ROWS; r++) {
    const row = [];
    for (let c = 0; c < COLS; c++) {
      if (r === 0 || r === ROWS - 1 || c === 0 || c === COLS - 1) row.push(HARD);
      else if (r % 2 === 0 && c % 2 === 0) row.push(HARD);
      else row.push(FLOOR);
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

// ---------------- Room management ----------------
const rooms = new Map();

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function createRoom(codeRequested) {
  const code = (codeRequested && !rooms.has(codeRequested)) ? codeRequested : makeRoomCode();
  const room = {
    code,
    players: new Map(),
    status: 'lobby', // lobby | playing | over
    grid: null,
    bombs: [],
    explosions: [],
    items: [],
    timeLeft: MATCH_SECONDS,
    tickHandle: null,
    winnerId: null,
  };
  rooms.set(code, room);
  return room;
}

function getOrCreateRoom(code) {
  if (code && rooms.has(code)) return rooms.get(code);
  return createRoom(code);
}

function roomPlayerList(room) {
  return Array.from(room.players.values()).map(p => ({
    id: p.id, name: p.name, ready: p.ready, isHost: p.isHost,
    colorIndex: p.colorIndex, lives: p.lives, alive: p.alive,
  }));
}

function broadcast(room, msg) {
  const data = JSON.stringify(msg);
  for (const p of room.players.values()) {
    if (p.ws.readyState === 1) p.ws.send(data);
  }
}

function broadcastLobby(room) {
  broadcast(room, {
    type: 'lobby',
    code: room.code,
    players: roomPlayerList(room),
    canStart: room.players.size >= 2 && room.players.size <= 4,
  });
}

function assignColorIndex(room) {
  const used = new Set(Array.from(room.players.values()).map(p => p.colorIndex));
  for (let i = 0; i < PLAYER_COLORS.length; i++) if (!used.has(i)) return i;
  return 0;
}

function nextHost(room) {
  const first = room.players.values().next().value;
  if (first) first.isHost = true;
}

// ---------------- Game logic ----------------
function tileBlocked(room, col, row, ignoreBombId) {
  if (!inBounds(col, row)) return true;
  const t = room.grid[row][col];
  if (t === HARD || t === SOFT) return true;
  const bomb = room.bombs.find(b => b.col === col && b.row === row);
  if (bomb) {
    if (ignoreBombId && bomb.id === ignoreBombId) return false;
    return true;
  }
  return false;
}

function boxBlocked(room, x, y, ignoreBombId) {
  const inset = 7;
  const pts = [
    [x + inset, y + inset], [x + TILE - inset, y + inset],
    [x + inset, y + TILE - inset], [x + TILE - inset, y + TILE - inset],
  ];
  for (const [px, py] of pts) {
    if (tileBlocked(room, Math.floor(px / TILE), Math.floor(py / TILE), ignoreBombId)) return true;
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

let bombIdCounter = 1;

function placeBombForPlayer(room, player) {
  if (!player.alive || room.status !== 'playing') return;
  const col = Math.round(player.x / TILE), row = Math.round(player.y / TILE);
  const myBombs = room.bombs.filter(b => b.ownerId === player.id).length;
  if (myBombs >= player.maxBombs) return;
  if (room.bombs.some(b => b.col === col && b.row === row)) return;
  const bomb = { id: bombIdCounter++, col, row, timer: 2000, range: player.fireRange, ownerId: player.id, ownerInside: true };
  room.bombs.push(bomb);
}

function explodeBomb(room, bomb) {
  const cells = [{ col: bomb.col, row: bomb.row }];
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [dx, dy] of dirs) {
    for (let i = 1; i <= bomb.range; i++) {
      const c = bomb.col + dx * i, r = bomb.row + dy * i;
      if (!inBounds(c, r)) break;
      const t = room.grid[r][c];
      if (t === HARD) break;
      cells.push({ col: c, row: r });
      if (t === SOFT) {
        room.grid[r][c] = FLOOR;
        maybeDropItem(room, c, r);
        break;
      }
      const chained = room.bombs.find(b => b !== bomb && b.col === c && b.row === r && b.timer > 0);
      if (chained) chained.timer = 0;
    }
  }
  for (const cell of cells) room.explosions.push({ col: cell.col, row: cell.row, life: 420 });
}

function maybeDropItem(room, col, row) {
  if (Math.random() > 0.32) return;
  const roll = Math.random();
  const type = roll < 0.4 ? 'bomb' : roll < 0.75 ? 'fire' : 'speed';
  room.items.push({ col, row, type });
}

function explosionHits(room, col, row) {
  return room.explosions.some(ex => ex.col === col && ex.row === row);
}

function eliminatePlayerCheck(room, player) {
  if (!player.alive || player.invincibleTime > 0) return;
  const col = Math.round(player.x / TILE), row = Math.round(player.y / TILE);
  if (!explosionHits(room, col, row)) return;
  player.lives -= 1;
  if (player.lives <= 0) {
    player.lives = 0;
    player.alive = false;
  } else {
    respawnPlayer(room, player);
  }
}

function respawnPlayer(room, player) {
  const corner = CORNERS[player.colorIndex % CORNERS.length];
  player.x = corner.c * TILE; player.y = corner.r * TILE;
  player.col = corner.c; player.row = corner.r;
  player.invincibleTime = RESPAWN_INVINCIBLE_MS;
}

function collectItems(room, player) {
  const col = Math.round(player.x / TILE), row = Math.round(player.y / TILE);
  room.items = room.items.filter(item => {
    if (item.col === col && item.row === row) {
      if (item.type === 'bomb') player.maxBombs = Math.min(6, player.maxBombs + 1);
      if (item.type === 'fire') player.fireRange = Math.min(6, player.fireRange + 1);
      if (item.type === 'speed') player.speed = Math.min(220, player.speed + 16);
      return false;
    }
    return true;
  });
}

function startMatch(room) {
  const playerArr = Array.from(room.players.values());
  const safeZones = CORNERS.slice(0, playerArr.length);
  room.grid = generateGrid(0.55, safeZones);
  room.bombs = [];
  room.explosions = [];
  room.items = [];
  room.timeLeft = MATCH_SECONDS;
  room.status = 'playing';
  room.winnerId = null;

  playerArr.forEach((p, i) => {
    const corner = CORNERS[i % CORNERS.length];
    p.colorIndex = i % PLAYER_COLORS.length;
    p.x = corner.c * TILE; p.y = corner.r * TILE;
    p.col = corner.c; p.row = corner.r;
    p.lives = START_LIVES;
    p.alive = true;
    p.speed = 150;
    p.maxBombs = 1;
    p.fireRange = 1;
    p.facing = 'down';
    p.moving = false;
    p.animFrame = 0;
    p.invincibleTime = 1000;
    p.dir = { up: false, down: false, left: false, right: false };
    p.bombQueued = 0;
  });

  broadcast(room, { type: 'starting' });
  if (room.tickHandle) clearInterval(room.tickHandle);
  room.tickHandle = setInterval(() => tick(room), TICK_MS);
}

function endMatch(room, reason) {
  room.status = 'over';
  if (room.tickHandle) { clearInterval(room.tickHandle); room.tickHandle = null; }
  const alivePlayers = Array.from(room.players.values()).filter(p => p.lives > 0);
  let winner = null;
  if (reason === 'timeup') {
    const maxLives = Math.max(...Array.from(room.players.values()).map(p => p.lives));
    const topPlayers = Array.from(room.players.values()).filter(p => p.lives === maxLives);
    winner = topPlayers.length === 1 ? topPlayers[0] : null;
  } else if (alivePlayers.length === 1) {
    winner = alivePlayers[0];
  }
  room.winnerId = winner ? winner.id : null;
  broadcast(room, {
    type: 'matchOver',
    winnerId: room.winnerId,
    winnerName: winner ? winner.name : null,
    players: roomPlayerList(room),
  });
  for (const p of room.players.values()) p.ready = false;
  broadcastLobby(room);
}

function tick(room) {
  if (room.status !== 'playing') return;

  for (const player of room.players.values()) {
    if (player.alive) {
      let dx = 0, dy = 0;
      if (player.dir.left) { dx = -1; player.facing = 'left'; }
      else if (player.dir.right) { dx = 1; player.facing = 'right'; }
      else if (player.dir.up) { dy = -1; player.facing = 'up'; }
      else if (player.dir.down) { dy = 1; player.facing = 'down'; }
      player.moving = dx !== 0 || dy !== 0;
      if (player.moving) player.animFrame += (TICK_MS / 1000) * 8;

      const myBomb = room.bombs.find(b => b.ownerId === player.id && b.ownerInside);
      if (myBomb && !overlapsCell(player.x, player.y, myBomb.col, myBomb.row)) myBomb.ownerInside = false;
      const ignoreId = (myBomb && myBomb.ownerInside) ? myBomb.id : null;

      if (dx !== 0 || dy !== 0) {
        const dist = player.speed * (TICK_MS / 1000);
        const nx = player.x + dx * dist, ny = player.y + dy * dist;
        if (!boxBlocked(room, nx, player.y, ignoreId)) player.x = nx;
        if (!boxBlocked(room, player.x, ny, ignoreId)) player.y = ny;
        player.col = Math.round(player.x / TILE);
        player.row = Math.round(player.y / TILE);
      }

      if (player.invincibleTime > 0) player.invincibleTime -= TICK_MS;

      while (player.bombQueued > 0) { placeBombForPlayer(room, player); player.bombQueued--; }

      collectItems(room, player);
    }
  }

  for (const b of room.bombs) b.timer -= TICK_MS;
  const toExplode = room.bombs.filter(b => b.timer <= 0);
  for (const b of toExplode) explodeBomb(room, b);
  room.bombs = room.bombs.filter(b => b.timer > 0);

  for (const ex of room.explosions) ex.life -= TICK_MS;
  room.explosions = room.explosions.filter(ex => ex.life > 0);

  for (const player of room.players.values()) eliminatePlayerCheck(room, player);

  room.timeLeft -= TICK_MS / 1000;

  broadcast(room, {
    type: 'state',
    grid: room.grid,
    players: Array.from(room.players.values()).map(p => ({
      id: p.id, name: p.name, x: p.x, y: p.y, facing: p.facing, moving: p.moving,
      animFrame: p.animFrame, colorIndex: p.colorIndex, alive: p.alive, lives: p.lives,
      invincible: p.invincibleTime > 0,
    })),
    bombs: room.bombs.map(b => ({ col: b.col, row: b.row, timer: b.timer })),
    explosions: room.explosions.map(e => ({ col: e.col, row: e.row, life: e.life })),
    items: room.items,
    timeLeft: Math.max(0, room.timeLeft),
  });

  const remaining = Array.from(room.players.values()).filter(p => p.lives > 0);
  if (remaining.length <= 1) { endMatch(room, 'elimination'); return; }
  if (room.timeLeft <= 0) { endMatch(room, 'timeup'); return; }
}

// ---------------- WebSocket handling ----------------
let playerIdCounter = 1;

wss.on('connection', (ws) => {
  const playerId = 'p' + (playerIdCounter++);
  let currentRoom = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }

    if (msg.type === 'join') {
      const name = (msg.name || 'プレイヤー').toString().slice(0, 12);
      const codeReq = (msg.room || '').toString().toUpperCase().slice(0, 8);
      const room = getOrCreateRoom(codeReq || null);
      if (room.status === 'playing') {
        ws.send(JSON.stringify({ type: 'error', message: '対戦は既に進行中です。別の部屋コードを試してください。' }));
        return;
      }
      if (room.players.size >= 4) {
        ws.send(JSON.stringify({ type: 'error', message: 'この部屋は満員です（最大4人）。' }));
        return;
      }
      currentRoom = room;
      const player = {
        id: playerId, ws, name, ready: false, isHost: room.players.size === 0,
        colorIndex: assignColorIndex(room),
        x: 0, y: 0, col: 0, row: 0, speed: 150, maxBombs: 1, fireRange: 1,
        facing: 'down', moving: false, animFrame: 0, invincibleTime: 0,
        lives: START_LIVES, alive: true,
        dir: { up: false, down: false, left: false, right: false },
        bombQueued: 0,
      };
      room.players.set(playerId, player);
      ws.send(JSON.stringify({ type: 'joined', playerId, room: room.code, colorIndex: player.colorIndex }));
      broadcastLobby(room);
      return;
    }

    if (!currentRoom) return;
    const player = currentRoom.players.get(playerId);
    if (!player) return;

    if (msg.type === 'ready') {
      player.ready = !!msg.ready;
      broadcastLobby(currentRoom);
    } else if (msg.type === 'start') {
      if (player.isHost && currentRoom.players.size >= 2 && currentRoom.players.size <= 4 && currentRoom.status !== 'playing') {
        startMatch(currentRoom);
      }
    } else if (msg.type === 'input') {
      player.dir = {
        up: !!msg.up, down: !!msg.down, left: !!msg.left, right: !!msg.right,
      };
    } else if (msg.type === 'bomb') {
      player.bombQueued = Math.min(3, player.bombQueued + 1);
    } else if (msg.type === 'rematch') {
      if (player.isHost && currentRoom.status === 'over') {
        startMatch(currentRoom);
      }
    }
  });

  ws.on('close', () => {
    if (!currentRoom) return;
    const wasHost = currentRoom.players.get(playerId)?.isHost;
    currentRoom.players.delete(playerId);
    if (currentRoom.players.size === 0) {
      if (currentRoom.tickHandle) clearInterval(currentRoom.tickHandle);
      rooms.delete(currentRoom.code);
      return;
    }
    if (wasHost) nextHost(currentRoom);
    if (currentRoom.status === 'playing') {
      const remaining = Array.from(currentRoom.players.values()).filter(p => p.lives > 0);
      if (remaining.length <= 1) endMatch(currentRoom, 'elimination');
    } else {
      broadcastLobby(currentRoom);
    }
  });
});

server.listen(PORT, () => {
  console.log(`BOMBER CRAWL battle server running:`);
  console.log(`  http://localhost:${PORT}/multiplayer.html`);
  console.log(`Share your local network IP with friends, e.g. http://<your-ip>:${PORT}/multiplayer.html`);
});
