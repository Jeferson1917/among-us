// CARDUME - jogo de dedução social em tempo real, para 4 a 10 jogadores.
// Como rodar:  node cardume.js      (Node 16 ou mais novo, sem npm install)
// Porta padrão 3000. Para trocar:  node cardume.js 8080
'use strict';
const http = require('http');
const os = require('os');
const crypto = require('crypto');

const PORT = Number(process.env.PORT || process.argv[2] || 3000);

// ---------------------------------------------------------------- regras (pode mexer!)
const CFG = Object.assign({
  minPlayers: 4,
  maxPlayers: 10,
  twoPredatorsFrom: 7,     // a partir de quantos jogadores há 2 predadores
  tasksEach: 5,            // tarefas por jogador
  speed: 235,              // velocidade de nado
  visionCrew: 400,
  visionPredator: 500,
  visionBlackout: 150,     // visão do cardume no apagão
  biteRange: 90,
  biteCooldown: 25,        // segundos entre mordidas
  firstBite: 15,           // espera no começo de cada rodada
  blackoutCooldown: 40,
  oxygenSeconds: 420,      // duração do oxigênio cheio
  oxygenPerTask: 3,        // % que volta a cada tarefa
  bellCooldown: 15,        // sino bloqueado no começo da rodada
  meetingSeconds: 80,
  resultSeconds: 7,
}, process.env.CFG ? JSON.parse(process.env.CFG) : {});

// ---------------------------------------------------------------- mapa
const MAP = {
  w: 2400, h: 1520, r: 22,
  rooms: [
    { n: 'Domo Central', x: 950, y: 600, w: 500, h: 340, c: '#1f6f78', k: 'rings' },
    { n: 'Jardim de Corais', x: 120, y: 100, w: 460, h: 320, c: '#7a4660', k: 'dots' },
    { n: 'Sonar', x: 800, y: 80, w: 420, h: 300, c: '#2b5d86', k: 'rings' },
    { n: 'Laboratório', x: 1750, y: 100, w: 500, h: 340, c: '#4d5796', k: 'grid' },
    { n: 'Gerador', x: 100, y: 620, w: 420, h: 320, c: '#86602c', k: 'lines' },
    { n: 'Cozinha de Algas', x: 1850, y: 620, w: 440, h: 320, c: '#3c7a50', k: 'grid' },
    { n: 'Comporta', x: 140, y: 1120, w: 480, h: 300, c: '#3c6470', k: 'lines' },
    { n: 'Depósito', x: 920, y: 1150, w: 460, h: 290, c: '#6d5a48', k: 'grid' },
    { n: 'Aquário', x: 1780, y: 1130, w: 480, h: 300, c: '#26788f', k: 'dots' },
  ],
  halls: [
    [570, 200, 240, 110], [1210, 200, 550, 110], [1000, 370, 110, 240], [280, 410, 110, 220],
    [510, 730, 450, 110], [1440, 730, 420, 110], [2000, 430, 110, 200], [300, 930, 110, 200],
    [2050, 930, 110, 210], [610, 1240, 320, 110], [1370, 1240, 420, 110], [1130, 930, 110, 230],
  ],
  bell: [1200, 770],
  crank: [170, 690],
  stations: [
    { g: 'trim', n: 'Arrancar algas invasoras', at: 'Jardim de Corais', x: 220, y: 170 },
    { g: 'tune', n: 'Sintonizar o sonar', at: 'Sonar', x: 1140, y: 140 },
    { g: 'mix', n: 'Misturar o reagente', at: 'Laboratório', x: 2170, y: 170 },
    { g: 'hold', n: 'Estabilizar a pressão', at: 'Gerador', x: 430, y: 880 },
    { g: 'sort', n: 'Separar algas do lixo', at: 'Cozinha de Algas', x: 2210, y: 690 },
    { g: 'timing', n: 'Travar a comporta', at: 'Comporta', x: 220, y: 1350 },
    { g: 'pairs', n: 'Organizar as caixas', at: 'Depósito', x: 1000, y: 1375 },
    { g: 'feed', n: 'Alimentar os peixes', at: 'Aquário', x: 2180, y: 1360 },
  ],
};

// Estas funções rodam no servidor E no navegador.
function isFloor(x, y) {
  for (const a of MAP.rooms) if (x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h) return true;
  for (const a of MAP.halls) if (x >= a[0] && x <= a[0] + a[2] && y >= a[1] && y <= a[1] + a[3]) return true;
  return false;
}
function canStand(x, y) {
  const r = MAP.r;
  return isFloor(x - r, y - r) && isFloor(x + r, y - r) && isFloor(x - r, y + r) && isFloor(x + r, y + r);
}
function swim(p, dx, dy, dist, ghost) {
  const nx = p.x + dx * dist, ny = p.y + dy * dist;
  if (ghost) {
    p.x = Math.max(30, Math.min(MAP.w - 30, nx));
    p.y = Math.max(30, Math.min(MAP.h - 30, ny));
    return;
  }
  if (canStand(nx, p.y)) p.x = nx;
  if (canStand(p.x, ny)) p.y = ny;
}

function clearLine(a, b) {
  const d = Math.hypot(b.x - a.x, b.y - a.y), n = Math.ceil(d / 12);
  for (let i = 1; i < n; i++) if (!isFloor(a.x + (b.x - a.x) * i / n, a.y + (b.y - a.y) * i / n)) return false;
  return true;
}
const near = (p, x, y, r) => Math.hypot(p.x - x, p.y - y) <= r;
const now = () => Date.now() / 1000;
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---------------------------------------------------------------- salas
const rooms = new Map();
const AVATARS = 10;

function newCode() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 4 }, () => L[crypto.randomInt(L.length)]).join(''); } while (rooms.has(c));
  return c;
}
const send = (p, m) => { if (p.ws) p.ws.send(JSON.stringify(m)); };
const all = (r, m) => { for (const p of r.players) send(p, m); };
const living = r => r.players.filter(p => !p.dead && !p.gone);

function pushRoom(r) {
  all(r, {
    t: 'room', code: r.code, phase: r.phase, host: r.host, min: CFG.minPlayers, max: CFG.maxPlayers,
    players: r.players.map(p => ({ id: p.id, name: p.name, av: p.av, on: !!p.ws, gone: p.gone })),
  });
}

function sendRole(r, p) {
  send(p, {
    t: 'start', pred: p.pred, tasks: p.tasks, dead: p.dead,
    mates: p.pred ? r.players.filter(q => q.pred).map(q => q.id) : [],
  });
}

function placeAtBell(r) {
  const l = r.players;
  l.forEach((p, i) => {
    const a = i / l.length * Math.PI * 2;
    p.x = MAP.bell[0] + Math.cos(a) * 150; p.y = MAP.bell[1] + Math.sin(a) * 105;
    p.ix = p.iy = 0;
  });
}

function beginRound(r) {
  const t = now();
  r.phase = 'play'; r.shells = []; r.blackout = false; r.roundAt = t;
  for (const p of r.players) { p.biteAt = t + CFG.firstBite; p.vote = null; }
  r.blackAt = t + CFG.firstBite;
  placeAtBell(r);
}

function startGame(r) {
  r.oxygen = 100;
  const order = shuffle(r.players.slice());
  const n = order.length >= CFG.twoPredatorsFrom ? 2 : 1;
  order.forEach((p, i) => {
    p.pred = i < n; p.dead = false; p.gone = false; p.bell = 1;
    p.tasks = shuffle(MAP.stations.map((_, k) => k)).slice(0, CFG.tasksEach).map(k => ({ s: k, d: false }));
  });
  beginRound(r);
  pushRoom(r);
  for (const p of r.players) sendRole(r, p);
}

function progress(r) {
  let done = 0, total = 0;
  for (const p of r.players) if (!p.pred) for (const k of p.tasks) {
    if (k.d) { done++; total++; } else if (!p.gone) total++;
  }
  return [done, total];
}

function checkWin(r) {
  if (r.phase !== 'play') return false;
  const l = living(r), pred = l.filter(p => p.pred).length, crew = l.length - pred;
  const [d, t] = progress(r);
  if (pred === 0) return endGame(r, 'crew', 'Todos os predadores foram descobertos.');
  if (pred >= crew) return endGame(r, 'pred', 'O cardume ficou pequeno demais para se defender.');
  if (t > 0 && d >= t) return endGame(r, 'crew', 'Todas as tarefas da estação foram concluídas.');
  if (r.oxygen <= 0) return endGame(r, 'pred', 'O oxigênio da estação acabou.');
  return false;
}

function endGame(r, side, why) {
  r.phase = 'end';
  r.last = { t: 'end', side, why, preds: r.players.filter(p => p.pred).map(p => p.id) };
  all(r, r.last);
  pushRoom(r);
  return true;
}

function meetMsg(r) {
  return {
    t: 'meet', by: r.meet.by, found: r.meet.found, left: Math.max(0, r.until - now()),
    dead: r.players.filter(p => p.dead || p.gone).map(p => p.id),
    voted: r.players.filter(p => p.vote !== null).map(p => p.id),
  };
}

function callMeeting(r, by, found) {
  r.phase = 'meet'; r.blackout = false; r.shells = [];
  r.until = now() + CFG.meetingSeconds;
  r.meet = { by: by.id, found };
  for (const p of r.players) p.vote = null;
  placeAtBell(r);
  all(r, meetMsg(r));
}

function closeVote(r) {
  const count = {};
  for (const p of living(r)) { const v = p.vote === null ? 'skip' : p.vote; count[v] = (count[v] || 0) + 1; }
  const top = Object.entries(count).sort((a, b) => b[1] - a[1]);
  let out = null;
  if (top.length && top[0][0] !== 'skip' && (!top[1] || top[1][1] < top[0][1])) out = r.players.find(p => p.id === top[0][0]);
  if (out) out.dead = true;
  r.phase = 'result'; r.until = now() + CFG.resultSeconds;
  all(r, { t: 'result', out: out ? out.id : null, pred: out ? out.pred : false, count });
}

function maybeCloseVote(r) {
  if (r.phase === 'meet' && living(r).every(p => p.vote !== null)) closeVote(r);
}

function dropPlayer(r, p) {
  if (['play', 'meet', 'result'].includes(r.phase)) {
    p.gone = true; p.dead = true; p.token = null;
    if (r.host === p.id) passHost(r);
    pushRoom(r); checkWin(r); maybeCloseVote(r);
  } else {
    r.players = r.players.filter(q => q !== p);
    if (r.host === p.id) passHost(r);
    pushRoom(r);
  }
  if (!r.players.some(q => !q.gone)) rooms.delete(r.code);
}
function passHost(r) {
  const h = r.players.find(q => q.ws && !q.gone) || r.players.find(q => !q.gone);
  if (h) r.host = h.id;
}

// ---------------------------------------------------------------- laço do jogo
let lastTick = now();
setInterval(() => {
  const t = now(), dt = Math.min(0.1, t - lastTick);
  lastTick = t;
  for (const r of [...rooms.values()]) {
    for (const p of r.players.slice()) {
      if (!p.ws && !p.gone && t - p.lostAt > (r.phase === 'lobby' || r.phase === 'end' ? 8 : 30)) dropPlayer(r, p);
    }
    if (r.phase === 'play') {
      for (const p of r.players) if (p.ix || p.iy) swim(p, p.ix, p.iy, CFG.speed * dt, p.dead);
      r.oxygen -= 100 / CFG.oxygenSeconds * dt * (r.blackout ? 2 : 1);
      if (checkWin(r)) continue;
      snapshot(r, t);
    } else if (r.phase === 'meet' && t > r.until) closeVote(r);
    else if (r.phase === 'result' && t > r.until) {
      beginRound(r);
      if (!checkWin(r)) all(r, { t: 'round' });
    }
  }
}, 33);

function snapshot(r, t) {
  const [done, total] = progress(r);
  for (const p of r.players) {
    if (!p.ws) continue;
    const vis = p.dead ? 1e9 : p.pred ? CFG.visionPredator : r.blackout ? CFG.visionBlackout : CFG.visionCrew;
    const sees = q => p.dead || (near(p, q.x, q.y, vis) && clearLine(p, q));
    send(p, {
      t: 's', me: [Math.round(p.x), Math.round(p.y)], dead: p.dead, vis: p.dead ? 0 : vis,
      pl: r.players.filter(q => q !== p && !q.gone && (!q.dead || p.dead) && sees(q))
        .map(q => [q.id, Math.round(q.x), Math.round(q.y), q.dead ? 1 : 0]),
      sh: r.shells.filter(sees).map(s => [s.id, s.x, s.y]),
      ox: Math.max(0, Math.round(r.oxygen * 10) / 10), tk: [done, total], bo: r.blackout,
      bell: p.bell ? Math.ceil(Math.max(0, r.roundAt + CFG.bellCooldown - t)) : -1,
      bite: p.pred ? Math.ceil(Math.max(0, p.biteAt - t)) : 0,
      black: p.pred ? Math.ceil(Math.max(0, r.blackAt - t)) : 0,
    });
  }
}

// ---------------------------------------------------------------- mensagens dos jogadores
function cleanText(s, n) { return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n); }

function onJoin(ws, m) {
  if (ws.player) return;
  const fail = e => ws.send(JSON.stringify({ t: 'error', e }));
  let r;
  if (m.code) {
    r = rooms.get(cleanText(m.code, 4).toUpperCase());
    if (!r) return fail('Não achei essa sala. Confira o código.');
    const back = m.token && r.players.find(p => p.token === m.token);
    if (back) {
      if (back.ws) { back.ws.player = null; back.ws.close(); }
      attach(r, back, ws);
      if (['play', 'meet', 'result'].includes(r.phase)) sendRole(r, back);
      if (r.phase === 'meet') send(back, meetMsg(r));
      if (r.phase === 'end') send(back, r.last);
      return;
    }
  }
  const name = cleanText(m.name, 14);
  if (!name) return fail('Escreva um nome primeiro.');
  if (r) {
    if (r.phase !== 'lobby') return fail('A partida já começou. Espere a próxima rodada.');
    if (r.players.length >= CFG.maxPlayers) return fail('A sala está cheia.');
    if (r.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return fail('Já tem alguém com esse nome na sala.');
  } else {
    if (rooms.size >= 200) return fail('O servidor está cheio agora.');
    r = { code: newCode(), phase: 'lobby', players: [], host: null, shells: [], oxygen: 100 };
    rooms.set(r.code, r);
  }
  const used = new Set(r.players.map(p => p.av));
  const free = shuffle(Array.from({ length: AVATARS }, (_, i) => i).filter(i => !used.has(i)));
  const p = {
    id: crypto.randomBytes(4).toString('hex'), token: crypto.randomBytes(16).toString('hex'),
    name, av: free[0], x: 0, y: 0, ix: 0, iy: 0, tasks: [], vote: null, dead: false, gone: false, pred: false,
  };
  r.players.push(p);
  if (!r.host) r.host = p.id;
  attach(r, p, ws);
}

function attach(r, p, ws) {
  p.ws = ws; ws.player = p; ws.room = r;
  send(p, { t: 'joined', id: p.id, token: p.token, code: r.code, urls: ws.local ? lanUrls() : [] });
  pushRoom(r);
}

function onMessage(ws, m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'join') return onJoin(ws, m);
  const p = ws.player, r = ws.room;
  if (!p || p.gone) return;
  const t = now(), playing = r.phase === 'play', isHost = r.host === p.id;
  switch (m.t) {
    case 'i': {
      let x = Number(m.x), y = Number(m.y);
      if (!isFinite(x) || !isFinite(y)) return;
      const d = Math.hypot(x, y);
      if (d > 1) { x /= d; y /= d; }
      p.ix = x; p.iy = y;
      break;
    }
    case 'leave': p.ws = null; ws.player = null; dropPlayer(r, p); break;
    case 'avatar': {
      const a = m.a | 0;
      if (r.phase === 'lobby' && a >= 0 && a < AVATARS && !r.players.some(q => q.av === a)) { p.av = a; pushRoom(r); }
      break;
    }
    case 'begin': if (isHost && r.phase === 'lobby' && r.players.length >= CFG.minPlayers) startGame(r); break;
    case 'again':
      if (isHost && r.phase === 'end') {
        r.players = r.players.filter(q => !q.gone); r.phase = 'lobby'; pushRoom(r);
      }
      break;
    case 'task': {
      const k = p.tasks.find(q => q.s === m.s);
      if (!playing || p.pred || !k || k.d) return;
      const s = MAP.stations[k.s];
      if (!near(p, s.x, s.y, 130)) return;
      k.d = true; r.oxygen = Math.min(100, r.oxygen + CFG.oxygenPerTask);
      send(p, { t: 'tasks', tasks: p.tasks });
      checkWin(r);
      break;
    }
    case 'crank':
      if (playing && !p.dead && r.blackout && near(p, ...MAP.crank, 130)) { r.blackout = false; r.blackAt = t + CFG.blackoutCooldown; }
      break;
    case 'blackout':
      if (playing && p.pred && !p.dead && !r.blackout && t >= r.blackAt) r.blackout = true;
      break;
    case 'bite': {
      if (!playing || !p.pred || p.dead || t < p.biteAt) return;
      const v = living(r).filter(q => !q.pred && near(p, q.x, q.y, CFG.biteRange) && clearLine(p, q))
        .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
      if (!v) return;
      v.dead = true; p.biteAt = t + CFG.biteCooldown;
      r.shells.push({ id: v.id, x: Math.round(v.x), y: Math.round(v.y) });
      send(v, { t: 'bitten' });
      checkWin(r);
      break;
    }
    case 'report': {
      if (!playing || p.dead) return;
      const s = r.shells.find(q => near(p, q.x, q.y, 130) && clearLine(p, q));
      if (s) callMeeting(r, p, s.id);
      break;
    }
    case 'bell':
      if (playing && !p.dead && p.bell > 0 && t >= r.roundAt + CFG.bellCooldown && near(p, ...MAP.bell, 130)) {
        p.bell--; callMeeting(r, p, null);
      }
      break;
    case 'vote': {
      if (r.phase !== 'meet' || p.dead || p.vote !== null) return;
      if (m.v !== 'skip' && !living(r).some(q => q.id === m.v)) return;
      p.vote = m.v;
      all(r, { t: 'voted', id: p.id });
      maybeCloseVote(r);
      break;
    }
    case 'chat': {
      const text = cleanText(m.m, 160);
      if (!text || r.phase === 'play' || t - (p.chatAt || 0) < 0.4) return;
      p.chatAt = t;
      const ghost = p.dead && r.phase !== 'end' && r.phase !== 'lobby';
      for (const q of r.players) if (!ghost || q.dead) send(q, { t: 'chat', id: p.id, m: text, ghost });
      break;
    }
  }
}

// ---------------------------------------------------------------- WebSocket mínimo (RFC 6455)
class Socket {
  constructor(s) {
    this.s = s; this.buf = Buffer.alloc(0); this.parts = []; this.partLen = 0; this.alive = true;
    this.local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(s.remoteAddress);
    s.setNoDelay(true);
    s.on('data', d => { this.buf = Buffer.concat([this.buf, d]); this.read(); });
    s.on('close', () => this.lost());
    s.on('error', () => s.destroy());
  }
  frame(op, data) {
    if (this.s.destroyed || !this.s.writable) return;
    const n = data.length;
    let h;
    if (n < 126) h = Buffer.from([0x80 | op, n]);
    else if (n < 65536) { h = Buffer.alloc(4); h[0] = 0x80 | op; h[1] = 126; h.writeUInt16BE(n, 2); }
    else { h = Buffer.alloc(10); h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
    this.s.write(Buffer.concat([h, data]));
  }
  send(str) { if (this.s.writableLength < 1e6) this.frame(1, Buffer.from(str)); }
  close() { this.frame(8, Buffer.alloc(0)); this.s.end(); }
  read() {
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const op = b[0] & 15, fin = b[0] & 128;
      let n = b[1] & 127, o = 2;
      if (!(b[1] & 128) || n === 127) return this.s.destroy();
      if (n === 126) { if (b.length < 4) return; n = b.readUInt16BE(2); o = 4; }
      if (n + this.partLen > 16384) return this.s.destroy();
      if (b.length < o + 4 + n) return;
      const mask = b.subarray(o, o + 4), data = Buffer.from(b.subarray(o + 4, o + 4 + n));
      for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
      this.buf = b.subarray(o + 4 + n);
      this.alive = true;
      if (op === 8) return this.close();
      if (op === 9) { this.frame(10, data); continue; }
      if (op === 10) continue;
      this.parts.push(data); this.partLen += n;
      if (!fin) continue;
      const text = Buffer.concat(this.parts).toString();
      this.parts = []; this.partLen = 0;
      let m;
      try { m = JSON.parse(text); } catch (e) { continue; }
      onMessage(this, m);
    }
  }
  lost() {
    sockets.delete(this);
    const p = this.player;
    if (p && p.ws === this) { p.ws = null; p.ix = p.iy = 0; p.lostAt = now(); pushRoom(this.room); }
  }
}
const sockets = new Set();
setInterval(() => {
  for (const w of sockets) {
    if (!w.alive) { w.s.destroy(); continue; }
    w.alive = false; w.frame(9, Buffer.alloc(0));
  }
}, 20000);

function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list) {
    if ((a.family === 'IPv4' || a.family === 4) && !a.internal && !a.address.startsWith('169.254.')) out.push('http://' + a.address + ':' + PORT);
  }
  return out;
}

const server = http.createServer((req, res) => {
  if (req.url.split('?')[0] !== '/') { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(PAGE);
});
server.on('upgrade', (req, s) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) return s.destroy();
  const acc = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n');
  sockets.add(new Socket(s));
});
server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? 'A porta ' + PORT + ' já está em uso. Tente: node cardume.js 8080' : e);
  process.exit(1);
});

// ================================================================ NAVEGADOR
function client() {
  const $ = id => document.getElementById(id);
  const EMOJI = ['🐙', '🦀', '🐡', '🐠', '🦑', '🦞', '🐢', '🐳', '🐬', '🦐'];
  const COLOR = ['#b07be0', '#ff6b57', '#e8c65a', '#ff9f43', '#e58fb8', '#d94f5c', '#57c785', '#5aa9ff', '#7fd8e8', '#ffb199'];
  const FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
  let ws, me = null, room = null, role = null, snap = null, phase = 'home', retry = null;
  let pos = { x: 0, y: 0 }, ghosts = {}, myVote = null, meetEnd = 0, deadSet = new Set(), votedSet = new Set(), gameOpen = false;
  const store = {
    get() { try { return JSON.parse(sessionStorage.getItem('cardume')); } catch (e) { return null; } },
    set(v) { try { v ? sessionStorage.setItem('cardume', JSON.stringify(v)) : sessionStorage.removeItem('cardume'); } catch (e) { } },
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const who = id => (room && room.players.find(p => p.id === id)) || { name: '?', av: 0 };
  const tx = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };

  // ---- som
  let ac;
  function beep(f, d, type, to) {
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
      o.type = type || 'sine'; o.frequency.setValueAtTime(f, t);
      if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
      g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
      o.connect(g); g.connect(ac.destination); o.start(); o.stop(t + d);
    } catch (e) { }
  }

  // ---- conexão
  function connect(first) {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
    ws.onopen = () => { $('net').hidden = true; if (first) tx(first); };
    ws.onmessage = e => handle(JSON.parse(e.data));
    ws.onclose = () => {
      const s = store.get();
      if (!s) return;
      $('net').hidden = false;
      clearTimeout(retry);
      retry = setTimeout(() => connect({ t: 'join', code: s.code, token: s.token }), 1200);
    };
  }
  function enter(code) {
    const name = $('name').value.trim();
    $('err').textContent = '';
    if (!name) { $('err').textContent = 'Escreva um nome primeiro.'; return $('name').focus(); }
    try { localStorage.setItem('cardume-nome', name); } catch (e) { }
    const m = { t: 'join', name, code };
    if (ws && ws.readyState === 1) tx(m); else connect(m);
  }

  function show(id) { for (const s of ['home', 'lobby', 'game']) $(s).hidden = s !== id; }
  function goHome() { store.set(null); room = role = snap = null; phase = 'home'; closeAll(); show('home'); }
  function closeAll() { closeGame(); for (const i of ['meet', 'banner', 'end']) $(i).hidden = true; }

  function handle(m) {
    switch (m.t) {
      case 'error': store.set(null); goHome(); $('err').textContent = m.e; break;
      case 'joined':
        me = m.id; store.set({ code: m.code, token: m.token });
        $('urls').replaceChildren();
        if (m.urls.length) {
          $('urls').append(el('p', '', 'Quem estiver na mesma rede entra por:'));
          for (const u of m.urls) $('urls').append(el('code', '', u));
        }
        break;
      case 'room':
        room = m;
        if (m.phase === 'lobby') { phase = 'lobby'; role = snap = null; closeAll(); show('lobby'); drawLobby(); }
        if (phase === 'meet') drawVotes();
        if (m.phase === 'end') $('again').hidden = room.host !== me;
        break;
      case 'start':
        role = m; phase = 'play'; ghosts = {}; pos = { x: 0, y: 0 }; snap = null; closeAll(); show('game'); resize(); drawTasks();
        if (!m.dead) {
          const others = m.mates.filter(i => i !== me).map(i => who(i).name);
          banner(m.pred ? 'Você é o PREDADOR' : 'Você é do CARDUME',
            m.pred ? 'Finja que trabalha, morda quem ficar sozinho e não seja descoberto.' + (others.length ? ' Seu parceiro: ' + others.join(', ') + '.' : '')
              : 'Faça suas tarefas antes que o oxigênio acabe. Alguém aqui não é quem diz ser.',
            m.pred ? 'bad' : 'good', 4500);
          beep(m.pred ? 110 : 330, 0.8, 'triangle', m.pred ? 70 : 520);
        }
        break;
      case 's':
        if (phase !== 'play') return;
        if (!snap) { pos.x = m.me[0]; pos.y = m.me[1]; }
        if (snap && m.bo && !snap.bo) { beep(200, 0.7, 'sawtooth', 50); toast('Apagão! Gire a manivela no Gerador.'); }
        snap = m; drawHud(); break;
      case 'tasks': role.tasks = m.tasks; drawTasks(); beep(520, 0.25, 'sine', 900); break;
      case 'bitten': closeGame(); beep(160, 0.6, 'square', 40); banner('Você foi mordido', 'Virou bolha: atravessa paredes, vê todo mundo e ainda pode terminar suas tarefas.', 'bad', 4500); break;
      case 'meet': openMeet(m); break;
      case 'voted': votedSet.add(m.id); drawVotes(); beep(600, 0.08); break;
      case 'chat': addChat(m); break;
      case 'result': showResult(m); break;
      case 'round': phase = 'play'; snap = null; ghosts = {}; $('meet').hidden = true; $('banner').hidden = true; break;
      case 'end': showEnd(m); break;
    }
  }

  // ---- sala de espera
  function drawLobby() {
    $('code').textContent = room.code;
    $('count').textContent = room.players.length + ' de ' + room.max + ' jogadores';
    $('people').replaceChildren(...room.players.map(p => {
      const d = el('div', 'person' + (p.on ? '' : ' off'));
      d.style.setProperty('--c', COLOR[p.av]);
      d.append(el('span', 'face', EMOJI[p.av]), el('b', '', p.name + (p.id === me ? ' (você)' : '')));
      if (p.id === room.host) d.append(el('small', '', 'anfitrião'));
      return d;
    }));
    const mine = who(me);
    $('avatars').replaceChildren(...EMOJI.map((e, i) => {
      const b = el('button', 'av' + (i === mine.av ? ' on' : ''), e);
      b.disabled = i !== mine.av && room.players.some(p => p.av === i);
      b.onclick = () => tx({ t: 'avatar', a: i });
      return b;
    }));
    const host = room.host === me, miss = room.min - room.players.length;
    $('begin').hidden = !host;
    $('begin').disabled = miss > 0;
    $('wait').textContent = miss > 0 ? (miss === 1 ? 'Falta 1 jogador.' : 'Faltam ' + miss + ' jogadores.') : host ? 'Todo mundo aí? Pode começar.' : 'Esperando o anfitrião começar.';
  }

  // ---- avisos
  let bannerT, toastT;
  function banner(a, b, cls, ms) {
    $('banner').className = 'overlay ' + cls; $('banner').hidden = false;
    $('b1').textContent = a; $('b2').textContent = b;
    clearTimeout(bannerT);
    if (ms) bannerT = setTimeout(() => { $('banner').hidden = true; }, ms);
  }
  function toast(s) { $('toast').textContent = s; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, 3500); }

  // ---- HUD
  function drawTasks() {
    $('tasks').replaceChildren(el('h3', '', role.pred ? 'Tarefas (de mentira)' : 'Suas tarefas'), ...role.tasks.map(k => {
      const s = MAP.stations[k.s];
      const d = el('div', k.d ? 'done' : '', s.n);
      d.append(el('small', '', s.at));
      return d;
    }));
  }
  const dist = (x, y) => Math.hypot(pos.x - x, pos.y - y);
  function target() {
    if (!snap || !role) return null;
    if (!snap.dead && snap.bo && dist(...MAP.crank) < 95) return { k: 'crank', l: 'Religar luz' };
    for (const q of role.tasks) {
      const s = MAP.stations[q.s];
      if (!q.d && dist(s.x, s.y) < 95) return { k: 'task', s: q.s, l: role.pred ? 'Fingir' : 'Usar' };
    }
    if (!snap.dead && dist(...MAP.bell) < 95) return { k: 'bell', l: snap.bell < 0 ? 'Sino usado' : snap.bell > 0 ? 'Sino ' + snap.bell : 'Tocar sino', off: snap.bell !== 0 };
    return null;
  }
  function setBtn(id, label, off, hidden) { const b = $(id); b.hidden = !!hidden; b.disabled = !!off; if (b.firstChild.nodeValue !== label) b.firstChild.nodeValue = label; }
  function drawHud() {
    $('oxbar').style.width = snap.ox + '%';
    $('oxbar').className = snap.ox < 25 ? 'low' : '';
    $('oxn').textContent = Math.ceil(snap.ox) + '%';
    $('tkbar').style.width = (snap.tk[1] ? snap.tk[0] / snap.tk[1] * 100 : 0) + '%';
    $('tkn').textContent = snap.tk[0] + '/' + snap.tk[1];
    const t = target();
    setBtn('bUse', t ? t.l : 'Usar', !t || t.off);
    setBtn('bRep', 'Reportar', !snap.sh.some(s => dist(s[1], s[2]) < 125), snap.dead);
    const pr = role.pred && !snap.dead;
    const prey = snap.pl.some(q => !q[3] && !role.mates.includes(q[0]) && dist(q[1], q[2]) < 88);
    setBtn('bBite', snap.bite ? 'Morder ' + snap.bite : 'Morder', snap.bite > 0 || !prey, !pr);
    setBtn('bBlack', snap.bo ? 'Apagão ativo' : snap.black ? 'Apagão ' + snap.black : 'Apagão', snap.bo || snap.black > 0, !pr);
  }
  function act(a) {
    if (phase !== 'play' || !snap || gameOpen) return;
    if (a === 'use') {
      const t = target();
      if (!t || t.off) return;
      if (t.k === 'bell') return tx({ t: 'bell' });
      if (t.k === 'crank') return openGame('crank', 'Religar a luz', () => tx({ t: 'crank' }));
      const s = MAP.stations[t.s];
      openGame(s.g, s.n, () => tx({ t: 'task', s: t.s }));
    } else tx({ t: a });
  }
  $('bUse').onclick = () => act('use'); $('bRep').onclick = () => act('report');
  $('bBite').onclick = () => act('bite'); $('bBlack').onclick = () => act('blackout');

  // ---- reunião
  function openMeet(m) {
    phase = 'meet'; myVote = m.voted.includes(me) ? 'x' : null; deadSet = new Set(m.dead); votedSet = new Set(m.voted); meetEnd = Date.now() + m.left * 1000;
    closeGame(); $('banner').hidden = true;
    $('mTitle').textContent = m.found ? 'Acharam a concha de ' + who(m.found).name : 'Tocaram o sino';
    $('mBy').textContent = (m.found ? 'Quem encontrou: ' : 'Quem chamou: ') + who(m.by).name;
    $('chat').replaceChildren(); $('meet').hidden = false; $('say').value = '';
    drawVotes(); beep(700, 0.9, 'triangle', 350);
  }
  function drawVotes() {
    const dead = deadSet.has(me), can = !dead && !myVote;
    const list = room.players.map(p => {
      const out = deadSet.has(p.id) || p.gone;
      const b = el('button', 'vote' + (out ? ' out' : '') + (myVote === p.id ? ' mine' : ''));
      b.style.setProperty('--c', COLOR[p.av]);
      b.disabled = out || !can;
      b.append(el('span', 'face', EMOJI[p.av]), el('b', '', p.name + (p.id === me ? ' (você)' : '')),
        el('small', '', p.gone ? 'saiu' : out ? 'fora' : votedSet.has(p.id) ? 'já votou' : can ? 'votar' : ''));
      b.onclick = () => { myVote = p.id; tx({ t: 'vote', v: p.id }); drawVotes(); };
      return b;
    });
    const s = el('button', 'vote skip' + (myVote === 'skip' ? ' mine' : ''), 'Pular voto');
    s.disabled = !can;
    s.onclick = () => { myVote = 'skip'; tx({ t: 'vote', v: 'skip' }); drawVotes(); };
    $('votes').replaceChildren(...list, s);
  }
  function addChat(m) {
    const p = who(m.id), d = el('div', m.ghost ? 'ghost' : ''), b = el('b', '', EMOJI[p.av] + ' ' + p.name + ': ');
    b.style.color = COLOR[p.av];
    d.append(b, document.createTextNode(m.m));
    $('chat').append(d); $('chat').scrollTop = 1e9;
  }
  $('chatform').onsubmit = e => { e.preventDefault(); const v = $('say').value.trim(); if (v) tx({ t: 'chat', m: v }); $('say').value = ''; };
  setInterval(() => { if (phase === 'meet') $('mTime').textContent = Math.max(0, Math.ceil((meetEnd - Date.now()) / 1000)) + 's'; }, 250);

  function showResult(m) {
    phase = 'result'; $('meet').hidden = true;
    const n = Object.entries(m.count).sort((a, b) => b[1] - a[1]).map(c => (c[0] === 'skip' ? 'Pular' : who(c[0]).name) + ': ' + c[1]).join('  ·  ');
    if (m.out) banner(who(m.out).name + ' foi para fora da estação', (m.pred ? 'Era um predador!' : 'Não era um predador...') + '\n' + n, m.pred ? 'good' : 'bad');
    else banner('Ninguém saiu', 'Empate ou maioria pulou.\n' + n, '');
  }
  function showEnd(m) {
    phase = 'end'; closeAll();
    const won = role && (m.side === 'pred') === role.pred;
    $('end').className = 'overlay ' + (won ? 'good' : 'bad'); $('end').hidden = false;
    $('e1').textContent = m.side === 'pred' ? 'Os predadores venceram' : 'O cardume venceu';
    $('e2').textContent = m.why;
    $('e3').textContent = (m.preds.length > 1 ? 'Predadores: ' : 'Predador: ') + m.preds.map(i => EMOJI[who(i).av] + ' ' + who(i).name).join(', ');
    $('again').hidden = room.host !== me; $('e4').hidden = room.host === me;
    beep(won ? 400 : 200, 1, 'triangle', won ? 800 : 90);
  }
  $('again').onclick = () => tx({ t: 'again' });

  // ---- minijogos
  let cleanup = [];
  function closeGame() { gameOpen = false; $('mini').hidden = true; cleanup.forEach(f => f()); cleanup = []; $('gbody').replaceChildren(); }
  const rnd = n => Math.floor(Math.random() * n);
  function every(ms, f) { const i = setInterval(f, ms); cleanup.push(() => clearInterval(i)); }
  function openGame(g, title, done) {
    closeGame(); gameOpen = true; sendInput();
    $('gtitle').textContent = title; $('mini').hidden = false;
    let ended = false;
    GAMES[g]($('gbody'), () => {
      if (ended) return;
      ended = true; $('ghelp').textContent = 'Pronto!';
      const t = setTimeout(() => { closeGame(); done(); }, 450);
      cleanup.push(() => clearTimeout(t));
    }, s => { $('ghelp').textContent = s; });
  }
  $('gclose').onclick = closeGame;

  const GAMES = {
    trim(b, win, help) {
      help('Arranque as algas 🌿 e deixe as conchas 🐚 em paz.');
      const f = el('div', 'field'); b.append(f);
      let left = 0;
      const add = weed => {
        const x = el('button', 'thing', weed ? '🌿' : '🐚');
        x.style.left = 4 + rnd(82) + '%'; x.style.top = 4 + rnd(76) + '%';
        if (weed) { left++; x.style.zIndex = 2; }
        x.onclick = () => { if (weed) { x.remove(); beep(300 + rnd(200), 0.1); if (--left === 0) win(); } else { beep(120, 0.2, 'square'); add(true); } };
        f.append(x);
      };
      for (let i = 0; i < 8; i++) add(true);
      for (let i = 0; i < 5; i++) add(false);
    },
    tune(b, win, help) {
      help('Ajuste os dois controles até a onda clara cobrir a escura.');
      const c = el('canvas'); c.width = 420; c.height = 160; c.className = 'wave';
      const mk = n => { const l = el('label', 'slide', n), i = el('input'); i.type = 'range'; i.min = 0; i.max = 100; i.value = rnd(2) ? rnd(15) : 85 + rnd(15); l.append(i); return [l, i]; };
      const [l1, a] = mk('Frequência'), [l2, h] = mk('Força'), ta = 30 + rnd(40), th = 35 + rnd(35);
      b.append(c, l1, l2);
      const g = c.getContext('2d'); let ok = 0, ph = 0;
      const wave = (f, p, col, w) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); for (let x = 0; x <= 420; x += 3) g.lineTo(x, 80 + Math.sin(x * (0.02 + f * 0.0008) + ph) * (10 + p * 0.6)); g.stroke(); };
      every(40, () => {
        ph += 0.06; g.clearRect(0, 0, 420, 160); wave(ta, th, '#27667a', 9); wave(+a.value, +h.value, '#ffd58a', 3);
        ok = Math.abs(a.value - ta) < 5 && Math.abs(h.value - th) < 7 ? ok + 1 : 0;
        if (ok > 16) win();
      });
    },
    mix(b, win, help) {
      const goal = 11 + rnd(12); let v = 0, n = 0;
      const o = el('div', 'big'), row = el('div', 'row'); b.append(o, row);
      const up = () => { o.textContent = v + ' / ' + goal + ' ml'; help('Chegue exatamente em ' + goal + ' ml usando no máximo 9 doses. Doses: ' + n); };
      for (const d of [3, 5, -4]) {
        const x = el('button', 'btn', (d > 0 ? '+' : '') + d);
        x.onclick = () => { if (v === goal) return; v = Math.max(0, v + d); n++; beep(250 + v * 15, 0.12); if (v !== goal && n >= 9) { v = n = 0; beep(120, 0.3, 'square'); } up(); if (v === goal) win(); };
        row.append(x);
      }
      const z = el('button', 'btn alt', 'Zerar'); z.onclick = () => { if (v !== goal) { v = n = 0; up(); } }; row.append(z); up();
    },
    hold(b, win, help) {
      help('Segure o botão para subir a pressão e mantenha dentro da faixa verde.');
      const m = el('div', 'meter'), z = el('i', 'zone'), n = el('i', 'needle'), pr = el('div', 'prog'), pi = el('i'), k = el('button', 'btn wide', 'Segurar');
      const lo = 40 + rnd(25); z.style.left = lo + '%'; z.style.width = '22%';
      m.append(z, n); pr.append(pi); b.append(m, pr, k);
      let down = false, v = 5, s = 0, ok = 0;
      k.onpointerdown = e => { e.preventDefault(); down = true; };
      const off = () => { down = false; };
      window.addEventListener('pointerup', off); window.addEventListener('pointercancel', off);
      cleanup.push(() => { window.removeEventListener('pointerup', off); window.removeEventListener('pointercancel', off); });
      every(30, () => {
        s += down ? 0.16 : -0.14; s *= 0.94; v += s; if (v < 0) { v = 0; s = 0; } if (v > 98) { v = 98; s = 0; }
        n.style.left = v + '%'; ok = Math.max(0, ok + (v > lo && v < lo + 22 ? 1.3 : -0.5)); pi.style.width = Math.min(100, ok) + '%';
        if (ok >= 100) win();
      });
    },
    sort(b, win, help) {
      const A = ['🌿', '🍃', '🌱', '☘️'], L = ['🥫', '🔩', '👟', '🔋'];
      let good = 0, alga;
      const o = el('div', 'big'), row = el('div', 'row'); b.append(o, row);
      const next = () => { help('Mande cada item para o lugar certo. ' + good + ' de 9'); alga = rnd(2) === 0; o.textContent = (alga ? A : L)[rnd(4)]; };
      for (const [n, k] of [['Panela', true], ['Lixeira', false]]) {
        const x = el('button', 'btn', n);
        x.onclick = () => { if (good >= 9) return; if (k === alga) { good++; beep(450, 0.08); } else { good = Math.max(0, good - 2); beep(120, 0.2, 'square'); } if (good >= 9) { o.textContent = '🍲'; win(); } else next(); };
        row.append(x);
      }
      next();
    },
    timing(b, win, help) {
      const m = el('div', 'meter'), z = el('i', 'zone'), n = el('i', 'needle'), k = el('button', 'btn wide', 'Travar');
      m.append(z, n); b.append(m, k);
      let hit = 0, t = 0, v = 0, lo;
      const place = () => { lo = 8 + rnd(68); z.style.left = lo + '%'; z.style.width = '17%'; help('Aperte quando a agulha passar pela faixa verde. ' + hit + ' de 3'); };
      k.onclick = () => { if (hit >= 3) return; if (v > lo - 1 && v < lo + 17) { hit++; beep(500, 0.1); } else { hit = Math.max(0, hit - 1); beep(120, 0.2, 'square'); } place(); if (hit >= 3) win(); };
      every(25, () => { t += 0.045 + hit * 0.008; v = 49 + Math.sin(t) * 49; n.style.left = v + '%'; });
      place();
    },
    pairs(b, win, help) {
      help('Ache os pares de caixas.');
      const f = ['⚓', '🔧', '💡', '🧭'], d = [...f, ...f].sort(() => Math.random() - 0.5), g = el('div', 'cards');
      let open = [], ok = 0; b.append(g);
      d.forEach(v => {
        const x = el('button', 'card', '');
        x.onclick = () => {
          if (open.length === 2 || x.textContent) return;
          x.textContent = v; open.push(x); beep(350, 0.06);
          if (open.length < 2) return;
          if (open[0].textContent === v) { open.forEach(q => q.classList.add('ok')); open = []; if (++ok === 4) win(); }
          else { const t = setTimeout(() => { open.forEach(q => { q.textContent = ''; }); open = []; }, 650); cleanup.push(() => clearTimeout(t)); }
        };
        g.append(x);
      });
    },
    feed(b, win, help) {
      const f = el('div', 'field'); b.append(f); let left = 6; help('Toque nos peixes famintos para alimentar.');
      const fish = Array.from({ length: 6 }, () => {
        const x = el('button', 'thing', '🐟'), o = { x: rnd(80), y: rnd(75), vx: (0.5 + Math.random() * 0.6) * (rnd(2) ? 1 : -1), vy: 0.3 + Math.random() * 0.4, e: x };
        x.onpointerdown = () => { if (o.fed) return; o.fed = true; x.textContent = '💖'; beep(500, 0.12, 'sine', 800); if (--left === 0) win(); };
        f.append(x); return o;
      });
      every(30, () => fish.forEach(o => {
        if (o.fed) return;
        o.x += o.vx; o.y += o.vy; if (o.x < 0 || o.x > 85) o.vx *= -1; if (o.y < 0 || o.y > 78) o.vy *= -1;
        o.x = Math.max(0, Math.min(85, o.x)); o.y = Math.max(0, Math.min(78, o.y));
        o.e.style.left = o.x + '%'; o.e.style.top = o.y + '%'; o.e.style.transform = o.vx > 0 ? 'scaleX(-1)' : '';
      }));
    },
    crank(b, win, help) {
      help('Toque rápido para girar a manivela até a luz voltar.');
      const pr = el('div', 'prog'), pi = el('i'), k = el('button', 'btn wide', 'Girar'); pr.append(pi); b.append(pr, k); let v = 0;
      k.onclick = () => { v += 8; beep(100 + v * 4, 0.07, 'triangle'); if (v >= 100) win(); };
      every(50, () => { if (v < 100) v = Math.max(0, v - 0.6); pi.style.width = Math.min(100, v) + '%'; });
    },
  };

  // ---- controles
  const keys = {}; let joy = null, last = '0,0';
  const KEY = { KeyW: 'u', ArrowUp: 'u', KeyS: 'd', ArrowDown: 'd', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r' };
  function dir() {
    if (gameOpen || phase !== 'play') return [0, 0];
    if (joy) { const d = Math.hypot(joy.dx, joy.dy); if (d < 10) return [0, 0]; const k = Math.min(1, d / 45) / d; return [joy.dx * k, joy.dy * k]; }
    const x = (keys.r ? 1 : 0) - (keys.l ? 1 : 0), y = (keys.d ? 1 : 0) - (keys.u ? 1 : 0), d = Math.hypot(x, y) || 1;
    return [x / d, y / d];
  }
  function sendInput() { const [x, y] = dir(), s = x.toFixed(2) + ',' + y.toFixed(2); if (s !== last) { last = s; tx({ t: 'i', x: +x.toFixed(2), y: +y.toFixed(2) }); } }
  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    if (e.code === 'Escape' && gameOpen) return closeGame();
    if (phase !== 'play') return;
    if (KEY[e.code]) { if (!gameOpen) e.preventDefault(); keys[KEY[e.code]] = true; return; }
    if (e.repeat) return;
    if (e.code === 'KeyE') act('use'); if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey) act('report'); if (e.code === 'KeyQ') act('bite'); if (e.code === 'KeyF') act('blackout');
  });
  window.addEventListener('keyup', e => { if (KEY[e.code]) keys[KEY[e.code]] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; joy = null; });
  const cv = $('cv'), cx = cv.getContext('2d');
  cv.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse' && !joy) { joy = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 }; cv.setPointerCapture(e.pointerId); } });
  cv.addEventListener('pointermove', e => { if (joy && e.pointerId === joy.id) { joy.dx = e.clientX - joy.x; joy.dy = e.clientY - joy.y; } });
  for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, e => { if (joy && e.pointerId === joy.id) joy = null; });

  // ---- desenho
  let W = 0, H = 0, S = 1, dpr = 1;
  const fog = document.createElement('canvas'), fx = fog.getContext('2d');
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1); W = window.innerWidth; H = window.innerHeight; S = Math.max(W, H) / 1200;
    cv.width = W * dpr; cv.height = H * dpr; fog.width = W; fog.height = H;
  }
  window.addEventListener('resize', resize); resize();

  const world = document.createElement('canvas'); world.width = MAP.w; world.height = MAP.h;
  (function paint() {
    const g = world.getContext('2d');
    const rects = [...MAP.halls.map(h => ({ x: h[0], y: h[1], w: h[2], h: h[3], c: '#24485a' })), ...MAP.rooms];
    g.lineJoin = 'round';
    for (const [w, c] of [[34, '#0b2230'], [22, '#4f7f8c'], [12, '#163646']]) { g.strokeStyle = c; g.lineWidth = w; for (const r of rects) g.strokeRect(r.x, r.y, r.w, r.h); }
    for (const r of rects) {
      g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
      g.fillStyle = r.c; g.fillRect(r.x, r.y, r.w, r.h);
      g.fillStyle = 'rgba(4,20,32,.38)'; g.fillRect(r.x, r.y, r.w, r.h);
      g.strokeStyle = g.fillStyle = 'rgba(255,255,255,.055)'; g.lineWidth = 3;
      const mx = r.x + r.w / 2, my = r.y + r.h / 2;
      if (r.k === 'rings') for (let i = 45; i < 340; i += 45) { g.beginPath(); g.arc(mx, my, i, 0, 7); g.stroke(); }
      if (r.k === 'grid') { for (let x = r.x; x < r.x + r.w; x += 50) { g.beginPath(); g.moveTo(x, r.y); g.lineTo(x, r.y + r.h); g.stroke(); } for (let y = r.y; y < r.y + r.h; y += 50) { g.beginPath(); g.moveTo(r.x, y); g.lineTo(r.x + r.w, y); g.stroke(); } }
      if (r.k === 'lines') for (let x = -r.h; x < r.w; x += 40) { g.beginPath(); g.moveTo(r.x + x, r.y); g.lineTo(r.x + x + r.h, r.y + r.h); g.stroke(); }
      if (r.k === 'dots') for (let i = 0; i < 45; i++) { g.beginPath(); g.arc(r.x + i * 97 % r.w, r.y + i * 61 % r.h, 5 + i % 5 * 4, 0, 7); g.fill(); }
      if (r.n) { g.fillStyle = 'rgba(230,246,248,.4)'; g.font = '700 26px "Trebuchet MS",sans-serif'; g.textAlign = 'center'; g.fillText(r.n, mx, r.y + 46); }
      g.restore();
    }
  })();

  function post(x, y, icon, col, on, t) {
    if (on) { cx.strokeStyle = col; cx.lineWidth = 4; cx.globalAlpha = 0.5 + Math.sin(t * 4) * 0.35; cx.beginPath(); cx.arc(x, y, 38 + Math.sin(t * 4) * 3, 0, 7); cx.stroke(); cx.globalAlpha = 1; }
    cx.fillStyle = '#0c2431'; cx.beginPath(); cx.roundRect ? cx.roundRect(x - 27, y - 27, 54, 54, 12) : cx.rect(x - 27, y - 27, 54, 54); cx.fill();
    cx.strokeStyle = on ? col : '#4f7f8c'; cx.lineWidth = 3; cx.stroke();
    cx.fillStyle = '#fff'; cx.font = '28px ' + FONT; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(icon, x, y + 2);
  }
  const ICON = { trim: '🌿', tune: '📡', mix: '🧪', hold: '⚙️', sort: '🍲', timing: '🔒', pairs: '📦', feed: '🐟' };
  function creature(p, x, y, dead, t, moving) {
    const bob = Math.sin(t * (moving ? 11 : 3) + p.av) * (moving ? 4 : 2);
    cx.save(); cx.translate(x, y + bob); if (dead) cx.globalAlpha = 0.5;
    cx.fillStyle = COLOR[p.av]; cx.globalAlpha *= 0.4; cx.beginPath(); cx.arc(0, 0, 29, 0, 7); cx.fill(); cx.globalAlpha /= 0.4;
    cx.strokeStyle = dead ? '#dff6ff' : COLOR[p.av]; cx.lineWidth = 3; cx.stroke();
    cx.fillStyle = '#fff'; cx.font = '34px ' + FONT; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(EMOJI[p.av], 0, 2);
    cx.font = '700 17px "Trebuchet MS",sans-serif'; cx.lineWidth = 4; cx.strokeStyle = '#04121b';
    cx.fillStyle = role.pred && role.mates.includes(p.id) ? '#ff8a7a' : '#eefafa'; cx.strokeText(p.name, 0, -44); cx.fillText(p.name, 0, -44); cx.restore();
  }

  let lt = performance.now();
  function frame(ts) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (ts - lt) / 1000), t = ts / 1000; lt = ts;
    sendInput();
    if (!snap || !role || $('game').hidden) return;
    const [ix, iy] = dir(), mv = !!(ix || iy);
    // previsão local: anda na hora e corrige devagar para a posição do servidor
    if (mv) swim(pos, ix, iy, SPEED * dt, snap.dead);
    const ex = snap.me[0] - pos.x, ey = snap.me[1] - pos.y, e = Math.hypot(ex, ey);
    if (e > 130) { pos.x = snap.me[0]; pos.y = snap.me[1]; } else { const k = 1 - Math.exp(-dt * (mv ? 2 : 10)); pos.x += ex * k; pos.y += ey * k; }

    const Z = S * dpr;
    cx.setTransform(1, 0, 0, 1, 0, 0); cx.fillStyle = '#04141f'; cx.fillRect(0, 0, cv.width, cv.height);
    cx.setTransform(Z, 0, 0, Z, cv.width / 2 - pos.x * Z, cv.height / 2 - pos.y * Z);
    cx.fillStyle = 'rgba(140,210,225,.18)';
    for (let i = 0; i < 90; i++) { cx.beginPath(); cx.arc(i * 397 % MAP.w, MAP.h - (i * 211 + t * (12 + i % 7 * 4)) % MAP.h, 2 + i % 4, 0, 7); cx.fill(); }
    cx.drawImage(world, 0, 0);
    MAP.stations.forEach((s, i) => post(s.x, s.y, ICON[s.g], '#ffd58a', role.tasks.some(k => k.s === i && !k.d), t));
    post(...MAP.crank, '💡', '#ff6b57', snap.bo, t);
    post(...MAP.bell, '🔔', '#7fe0c8', !snap.dead && snap.bell === 0, t);
    for (const s of snap.sh) {
      const p = who(s[0]); cx.fillStyle = COLOR[p.av]; cx.globalAlpha = 0.35; cx.beginPath(); cx.ellipse(s[1], s[2] + 8, 34, 18, 0, 0, 7); cx.fill(); cx.globalAlpha = 1;
      cx.fillStyle = '#fff'; cx.font = '36px ' + FONT; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText('🐚', s[1], s[2]);
    }
    const seen = {};
    for (const q of snap.pl) {
      const g = ghosts[q[0]] || { x: q[1], y: q[2] }, k = 1 - Math.exp(-dt * 16), m = Math.hypot(q[1] - g.x, q[2] - g.y) > 2;
      g.x += (q[1] - g.x) * k; g.y += (q[2] - g.y) * k; seen[q[0]] = g;
      creature(who(q[0]), g.x, g.y, q[3], t, m);
    }
    ghosts = seen;
    creature(who(me), pos.x, pos.y, snap.dead, t, mv);

    if (snap.vis) { // escuridão com linha de visão
      const px = W / 2, py = H / 2, R = snap.vis;
      fx.globalCompositeOperation = 'source-over'; fx.clearRect(0, 0, W, H); fx.fillStyle = 'rgba(2,10,17,.86)'; fx.fillRect(0, 0, W, H);
      const gr = fx.createRadialGradient(px, py, R * S * 0.55, px, py, R * S); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      fx.globalCompositeOperation = 'destination-out'; fx.fillStyle = gr; fx.beginPath();
      for (let i = 0; i < 240; i++) {
        const a = i / 240 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); let d = 0;
        while (d < R && isFloor(pos.x + c * d, pos.y + s * d)) d += 9;
        d = Math.min(R, d + 14); fx.lineTo(px + c * d * S, py + s * d * S);
      }
      fx.fill(); cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.drawImage(fog, 0, 0, W, H);
    }
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // setas apontando para os objetivos fora da tela
    const goals = role.tasks.filter(k => !k.d).map(k => [MAP.stations[k.s].x, MAP.stations[k.s].y, '#ffd58a']);
    if (snap.bo && !snap.dead) goals.push([...MAP.crank, '#ff6b57']);
    for (const [gx, gy, c] of goals) {
      const dx = (gx - pos.x) * S, dy = (gy - pos.y) * S;
      if (Math.abs(dx) < W / 2 - 40 && Math.abs(dy) < H / 2 - 40) continue;
      const a = Math.atan2(dy, dx), R = Math.min(W, H) * 0.36;
      cx.save(); cx.translate(W / 2 + Math.cos(a) * R, H / 2 + Math.sin(a) * R); cx.rotate(a); cx.fillStyle = c; cx.globalAlpha = 0.85;
      cx.beginPath(); cx.moveTo(12, 0); cx.lineTo(-7, 8); cx.lineTo(-3, 0); cx.lineTo(-7, -8); cx.fill(); cx.restore();
    }
    if (joy) { cx.strokeStyle = 'rgba(255,255,255,.4)'; cx.lineWidth = 2; cx.beginPath(); cx.arc(joy.x, joy.y, 48, 0, 7); cx.stroke(); const d = Math.hypot(joy.dx, joy.dy) || 1, k = Math.min(1, 45 / d); cx.fillStyle = 'rgba(255,213,138,.7)'; cx.beginPath(); cx.arc(joy.x + joy.dx * k, joy.y + joy.dy * k, 20, 0, 7); cx.fill(); }
  }
  requestAnimationFrame(frame);

  // ---- início
  try { $('name').value = localStorage.getItem('cardume-nome') || ''; } catch (e) { }
  $('create').onclick = () => enter('');
  $('joinform').onsubmit = e => { e.preventDefault(); const c = $('codein').value.trim(); if (c.length !== 4) { $('err').textContent = 'O código da sala tem 4 letras.'; return; } enter(c); };
  $('begin').onclick = () => tx({ t: 'begin' });
  $('leave').onclick = () => { tx({ t: 'leave' }); goHome(); };
  const s = store.get();
  if (s) connect({ t: 'join', code: s.code, token: s.token });
}

const PAGE = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Cardume</title>
<style>
:root{--bg:#04141f;--panel:#0c2a3a;--line:#2a5667;--ink:#e8f6f6;--dim:#9cc0c8;--amber:#ffd58a;--coral:#ff6b57;--sea:#7fe0c8}
*{box-sizing:border-box}[hidden]{display:none!important}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:16px/1.45 "Trebuchet MS","Segoe UI",sans-serif;-webkit-user-select:none;user-select:none}
h1,h2,h3,p{margin:0}button,input{font:inherit;color:inherit}button{cursor:pointer;touch-action:manipulation}button:disabled{cursor:default}
:focus-visible{outline:3px solid var(--amber);outline-offset:2px}
.page{min-height:100%;display:grid;place-items:center;padding:24px 16px;background:radial-gradient(ellipse at 50% -10%,#1d6375 0,#0a2c3d 45%,var(--bg) 80%)}
.box{width:min(460px,100%);display:grid;gap:18px}
h1{font-size:64px;line-height:1;letter-spacing:-2px;color:var(--amber)}
.box>p{color:var(--dim)}
input[type=text]{width:100%;background:#071e2b;border:2px solid var(--line);border-radius:12px;padding:12px 14px}
.btn{background:var(--amber);color:#2b1a00;border:0;border-radius:12px;padding:13px 20px;font-weight:700}
.btn.alt{background:transparent;color:var(--ink);border:2px solid var(--line)}.btn:disabled{opacity:.4}.btn.wide{width:100%;padding:20px}
form.join{display:grid;grid-template-columns:1fr auto;gap:10px}#codein{text-transform:uppercase;letter-spacing:4px}
#err{color:#ffa093;min-height:1.4em}
#code{font-size:58px;font-weight:700;letter-spacing:10px;line-height:1;color:var(--amber)}
#urls{display:grid;gap:4px;color:var(--dim)}#urls code{font:700 17px Consolas,monospace;color:var(--sea);user-select:text;-webkit-user-select:text}
#people{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px}
.person,.vote{display:flex;align-items:center;gap:10px;background:var(--panel);border:2px solid var(--line);border-radius:12px;padding:8px 10px;text-align:left;min-width:0}
.person b,.vote b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.person small,.vote small{margin-left:auto;color:var(--dim);white-space:nowrap}
.face{font-size:24px;line-height:38px;width:38px;height:38px;text-align:center;border-radius:50%;box-shadow:inset 0 0 0 3px var(--c);flex:none}
.off{opacity:.5}.avs{display:flex;flex-wrap:wrap;gap:6px}.av{font-size:24px;width:46px;height:46px;padding:0;border-radius:12px;background:var(--panel);border:2px solid var(--line)}.av.on{border-color:var(--amber)}.av:disabled{opacity:.25}
.row{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
#game{position:fixed;inset:0;overflow:hidden}#cv{width:100%;height:100%;display:block;touch-action:none}
.hud{position:absolute;top:12px;left:12px;width:min(270px,60vw);display:grid;gap:8px;pointer-events:none}
.bar{display:grid;grid-template-columns:70px 1fr 44px;gap:8px;align-items:center;font-size:14px;text-shadow:0 1px 3px #000}
.bar span:nth-child(2){height:12px;background:#071e2b;border:1px solid var(--line);border-radius:6px;overflow:hidden}.bar i{display:block;height:100%}
#oxbar{background:#5ac8f0}#oxbar.low{background:var(--coral)}#tkbar{background:var(--sea)}
#tasks{background:rgba(6,26,38,.8);border-radius:12px;padding:10px 12px;font-size:14px;display:grid;gap:4px}
#tasks h3{font-size:14px;color:var(--amber)}#tasks small{display:block;color:var(--dim);line-height:1.1;font-size:12px}#tasks .done{opacity:.45;text-decoration:line-through}
.acts{position:absolute;right:14px;bottom:18px;display:grid;grid-template-columns:repeat(2,104px);gap:10px;direction:rtl}
.acts button{direction:ltr;height:72px;border-radius:18px;border:2px solid var(--amber);background:rgba(12,42,58,.94);font-weight:700;font-size:15px;padding:4px;line-height:1.15}
.acts button:disabled{border-color:var(--line);color:#6f929c}.acts .red{border-color:var(--coral)}.acts kbd{display:block;font:12px Consolas,monospace;color:var(--dim)}
@media(pointer:coarse){.acts kbd{display:none}}
#toast{position:absolute;top:22%;left:50%;transform:translateX(-50%);background:var(--coral);color:#2a0500;font-weight:700;padding:10px 18px;border-radius:12px;text-align:center}
.overlay{position:absolute;inset:0;display:grid;place-content:center;justify-items:center;gap:14px;text-align:center;padding:24px;background:rgba(3,16,25,.93);white-space:pre-line;z-index:5}
.overlay h2{font-size:clamp(30px,6vw,56px);line-height:1.05;text-wrap:balance}.overlay.good h2{color:var(--sea)}.overlay.bad h2{color:var(--coral)}.overlay p{max-width:52ch;color:var(--dim);font-size:18px}
.modal{position:absolute;inset:0;display:grid;place-items:center;padding:14px;background:rgba(3,16,25,.72);z-index:4}
.card-in{width:min(480px,100%);background:var(--panel);border:2px solid var(--line);border-radius:18px;padding:18px;display:grid;gap:14px}
.head{display:flex;justify-content:space-between;align-items:center;gap:12px}#ghelp{color:var(--dim)}#gbody{display:grid;gap:16px}
.x{background:none;border:2px solid var(--line);border-radius:10px;padding:6px 12px}
.field{position:relative;height:260px;background:#0a3a4c;border-radius:12px;overflow:hidden}.thing{position:absolute;background:none;border:0;font-size:32px;padding:6px;line-height:1}
.wave{width:100%;background:#071e2b;border-radius:12px}.slide{display:grid;grid-template-columns:100px 1fr;align-items:center}.slide input{accent-color:var(--amber);height:34px;width:100%}
.big{font-size:52px;text-align:center;line-height:1.3;font-variant-numeric:tabular-nums}
.meter,.prog{position:relative;height:44px;background:#071e2b;border-radius:10px;overflow:hidden}.prog{height:14px}.prog i{display:block;height:100%;width:0;background:var(--sea)}
.zone{position:absolute;top:0;bottom:0;background:#2f9e77}.needle{position:absolute;top:0;bottom:0;width:6px;background:var(--amber)}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.card{height:80px;font-size:34px;background:#174457;border:2px solid var(--line);border-radius:10px;padding:0}.card.ok{border-color:var(--sea);opacity:.6}
.talk{width:min(900px,100%);height:min(620px,100%);background:var(--panel);border:2px solid var(--line);border-radius:18px;padding:16px;display:grid;grid-template-rows:auto 1fr;gap:12px}
.talk .cols{display:grid;grid-template-columns:1.1fr 1fr;gap:14px;min-height:0}#votes{display:grid;gap:7px;align-content:start;overflow:auto;padding:3px}
.vote{background:#0a2230}.vote:not(:disabled):hover{border-color:var(--amber)}.vote.mine{border-color:var(--amber)}.vote.out{opacity:.4}.vote.skip{justify-content:center;font-weight:700}
#mTime{font-size:28px;font-weight:700;color:var(--amber);font-variant-numeric:tabular-nums}#mBy{color:var(--dim)}
.chatbox{display:grid;grid-template-rows:1fr auto;gap:8px;min-height:0}#chat{overflow:auto;background:#071e2b;border-radius:12px;padding:10px;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text}#chat .ghost{opacity:.55;font-style:italic}
#chatform{display:grid;grid-template-columns:1fr auto;gap:8px;min-width:0}
@media(max-width:640px){.talk .cols{grid-template-columns:1fr;grid-template-rows:1.2fr 1fr}.vote{padding:4px 8px}#tasks small{display:none}.acts{grid-template-columns:repeat(2,88px)}.acts button{height:62px;font-size:14px}h1{font-size:52px}}
#net{position:fixed;top:0;left:0;right:0;background:var(--coral);color:#2a0500;text-align:center;font-weight:700;padding:6px;z-index:9}
</style></head><body>
<div id="net" hidden>Conexão caiu. Tentando voltar...</div>
<main id="home" class="page"><div class="box">
  <div><h1>Cardume</h1></div>
  <p>Uma estação no fundo do mar, oxigênio acabando e um predador disfarçado no grupo. De 4 a 10 jogadores.</p>
  <label>Seu nome<input id="name" type="text" maxlength="14" autocomplete="off"></label>
  <button id="create" class="btn">Criar sala</button>
  <form id="joinform" class="join"><input id="codein" type="text" maxlength="4" placeholder="Código" aria-label="Código da sala" autocomplete="off"><button class="btn alt">Entrar</button></form>
  <div id="err" role="alert"></div>
</div></main>
<main id="lobby" class="page" hidden><div class="box">
  <div><p>Código da sala</p><div id="code"></div></div>
  <div id="urls"></div>
  <div id="count"></div><div id="people"></div>
  <div><p>Escolha seu bicho</p><div id="avatars" class="avs"></div></div>
  <p id="wait"></p>
  <button id="begin" class="btn">Começar partida</button><button id="leave" class="btn alt">Sair da sala</button>
</div></main>
<main id="game" hidden><canvas id="cv"></canvas>
  <div class="hud"><div class="bar"><span>Oxigênio</span><span><i id="oxbar"></i></span><span id="oxn"></span></div>
  <div class="bar"><span>Tarefas</span><span><i id="tkbar"></i></span><span id="tkn"></span></div><div id="tasks"></div></div>
  <div class="acts"><button id="bUse">Usar<kbd>E</kbd></button><button id="bRep">Reportar<kbd>R</kbd></button><button id="bBite" class="red">Morder<kbd>Q</kbd></button><button id="bBlack" class="red">Apagão<kbd>F</kbd></button></div>
  <div id="toast" hidden></div>
  <div id="mini" class="modal" hidden><div class="card-in"><div class="head"><h2 id="gtitle"></h2><button id="gclose" class="x">Fechar</button></div><p id="ghelp"></p><div id="gbody"></div></div></div>
  <div id="meet" class="modal" hidden><div class="talk"><div class="head"><div><h2 id="mTitle"></h2><p id="mBy"></p></div><div id="mTime"></div></div>
    <div class="cols"><div id="votes"></div><div class="chatbox"><div id="chat"></div><form id="chatform"><input id="say" type="text" maxlength="160" placeholder="Quem foi?" aria-label="Mensagem" autocomplete="off"><button class="btn">Enviar</button></form></div></div></div></div>
  <div id="banner" class="overlay" hidden><h2 id="b1"></h2><p id="b2"></p></div>
  <div id="end" class="overlay" hidden><h2 id="e1"></h2><p id="e2"></p><p id="e3"></p><button id="again" class="btn">Jogar de novo</button><p id="e4">Esperando o anfitrião abrir a próxima.</p></div>
</main>
<script>
const MAP=${JSON.stringify(MAP)},SPEED=${CFG.speed};
${isFloor}
${canStand}
${swim}
(${client})();
</script></body></html>`;

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  CARDUME no ar!\n\n  Neste PC:       http://localhost:' + PORT);
  for (const u of lanUrls()) console.log('  Mesma rede:     ' + u);
  console.log('\n  Para parar: Ctrl + C\n');
});