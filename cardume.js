// CARDUME - jogo de dedução social em tempo real, para 4 a 10 jogadores (com bots para completar a sala).
// Como rodar:  node cardume.js      (Node 16 ou mais novo, sem npm install)
// A pasta "visual" precisa estar ao lado deste arquivo.
// Porta padrão 3000. Para trocar:  node cardume.js 8080
'use strict';
const http = require('http');
const os = require('os');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PORT = Number(process.env.PORT || process.argv[2] || 3000);

// ---------------------------------------------------------------- regras (pode mexer!)
const CFG = Object.assign({
  minPlayers: 4,
  maxPlayers: 10,
  twoPredatorsFrom: 7,     // a partir de quantos jogadores há 2 predadores (no modo Auto)
  tasksEach: 5,            // tarefas por jogador
  speed: 235,              // velocidade de nado
  visionCrew: 400,
  visionPredator: 500,
  visionBlackout: 150,     // visão do cardume no apagão
  biteRange: 90,
  biteCooldown: 25,        // segundos entre mordidas
  firstBite: 15,           // espera no começo de cada rodada
  sabotageCooldown: 35,    // apagão, vazamento e interferência dividem esta espera
  leakSeconds: 50,         // tempo para vedar o vazamento
  lockSeconds: 10,         // quanto tempo uma sala fica trancada
  lockCooldown: 22,
  inkSeconds: 9, inkCooldown: 30, inkRadius: 170,
  disguiseSeconds: 14, disguiseCooldown: 40,
  dashSeconds: 0.35, dashCooldown: 9, dashBoost: 2.4,
  pulseCooldown: 30,       // Vigia
  shieldSeconds: 20, shieldCooldown: 45, // Médico
  examineCooldown: 10,     // Detetive
  ghostShield: 8, ghostCooldown: 40,     // bolha soprada por fantasma do cardume
  ventSeconds: 8, ventCooldown: 20,      // Engenheiro
  oxygenSeconds: 420,      // duração do oxigênio cheio
  oxygenPerTask: 3,        // % que volta a cada tarefa
  bellCooldown: 15,        // sino bloqueado no começo da rodada
  meetingSeconds: 80,
  resultSeconds: 8,
}, process.env.CFG ? JSON.parse(process.env.CFG) : {});

// opções que o anfitrião muda na sala de espera
const OPTS = {
  preds: { n: 'Predadores', v: [0, 1, 2, 3], l: ['Auto', '1', '2', '3'], d: 0 },
  tasks: { n: 'Tarefas por jogador', v: [3, 5, 7], l: ['3', '5', '7'], d: CFG.tasksEach },
  speed: { n: 'Velocidade', v: [195, 235, 285], l: ['Calma', 'Normal', 'Rápida'], d: CFG.speed },
  bite: { n: 'Espera da mordida', v: [15, 25, 35], l: ['15 s', '25 s', '35 s'], d: CFG.biteCooldown },
  oxygen: { n: 'Oxigênio', v: [600, 420, 300], l: ['Folgado', 'Normal', 'Apertado'], d: CFG.oxygenSeconds },
  meet: { n: 'Tempo de reunião', v: [45, 80, 120], l: ['45 s', '80 s', '2 min'], d: CFG.meetingSeconds },
  jobs: { n: 'Funções especiais', v: [1, 0], l: ['Ligadas', 'Desligadas'], d: 1 },
  reveal: { n: 'Revelar quem saiu', v: [1, 0], l: ['Sim', 'Não'], d: 1 },
  votes: { n: 'Votos', v: [1, 0], l: ['Abertos', 'Secretos'], d: 1 },
};
const JOBS = ['vigia', 'medico', 'detetive', 'engenheiro'];

// ---------------------------------------------------------------- mapa
const MAP = {
  w: 2400, h: 1520, r: 20,
  rooms: [
    { n: 'Domo Central', x: 950, y: 600, w: 500, h: 340, c: '#1f6f78', k: 'domo' },
    { n: 'Jardim de Corais', x: 120, y: 100, w: 460, h: 320, c: '#7a4660', k: 'coral' },
    { n: 'Sonar', x: 800, y: 80, w: 420, h: 300, c: '#2b5d86', k: 'sonar' },
    { n: 'Laboratório', x: 1750, y: 100, w: 500, h: 340, c: '#4d5796', k: 'lab' },
    { n: 'Gerador', x: 100, y: 620, w: 420, h: 320, c: '#86602c', k: 'gerador' },
    { n: 'Cozinha de Algas', x: 1850, y: 620, w: 440, h: 320, c: '#3c7a50', k: 'cozinha' },
    { n: 'Comporta', x: 140, y: 1120, w: 480, h: 300, c: '#3c6470', k: 'comporta' },
    { n: 'Depósito', x: 920, y: 1150, w: 460, h: 290, c: '#6d5a48', k: 'deposito' },
    { n: 'Aquário', x: 1780, y: 1130, w: 480, h: 300, c: '#26788f', k: 'aquario' },
  ],
  halls: [
    [570, 200, 240, 110], [1210, 200, 550, 110], [1000, 370, 110, 240], [280, 410, 110, 220],
    [510, 730, 450, 110], [1440, 730, 420, 110], [2000, 430, 110, 200], [300, 930, 110, 200],
    [2050, 930, 110, 210], [610, 1240, 320, 110], [1370, 1240, 420, 110], [1130, 930, 110, 230],
  ],
  bell: [1200, 770],
  // onde cada sabotagem é consertada
  fix: {
    dark: [{ g: 'crank', n: 'Religar a luz', x: 170, y: 634 }],
    leak: [{ g: 'patch', n: 'Vedar os furos', x: 560, y: 1134 }, { g: 'patch', n: 'Vedar os furos', x: 1842, y: 1144 }],
    jam: [{ g: 'tune', n: 'Limpar a interferência', x: 846, y: 94 }],
  },
  // tubos: só levam a outros do mesmo grupo
  vents: [
    { x: 500, y: 370, g: 0, at: 'Corais' }, { x: 160, y: 890, g: 0, at: 'Gerador' }, { x: 520, y: 1380, g: 0, at: 'Comporta' },
    { x: 870, y: 330, g: 1, at: 'Sonar' }, { x: 1400, y: 890, g: 1, at: 'Domo' }, { x: 1320, y: 1390, g: 1, at: 'Depósito' },
    { x: 1810, y: 390, g: 2, at: 'Laboratório' }, { x: 1910, y: 890, g: 2, at: 'Cozinha' }, { x: 1840, y: 1380, g: 2, at: 'Aquário' },
  ],
  stations: [
    { g: 'trim', n: 'Arrancar algas invasoras', at: 'Jardim de Corais', x: 220, y: 114 },
    { g: 'tune', n: 'Sintonizar o sonar', at: 'Sonar', x: 1152, y: 94 },
    { g: 'mix', n: 'Misturar o reagente', at: 'Laboratório', x: 2170, y: 114 },
    { g: 'hold', n: 'Estabilizar a pressão', at: 'Gerador', x: 430, y: 850 },
    { g: 'sort', n: 'Separar algas do lixo', at: 'Cozinha de Algas', x: 2262, y: 732 },
    { g: 'timing', n: 'Travar a comporta', at: 'Comporta', x: 167, y: 1328 },
    { g: 'pairs', n: 'Organizar as caixas', at: 'Depósito', x: 947, y: 1350 },
    { g: 'feed', n: 'Alimentar os peixes', at: 'Aquário', x: 2233, y: 1342 },
    { g: 'wires', n: 'Ligar os cabos', at: 'Depósito', x: 1290, y: 1164 },
    { g: 'simon', n: 'Repetir o canto da baleia', at: 'Domo Central', x: 977, y: 632 },
    { g: 'wipe', n: 'Limpar o vidro', at: 'Aquário', x: 2233, y: 1144 },
  ],
};
// obstáculos (x, y, largura, altura): móveis, sino e terminais. Não bloqueiam a visão, só a passagem.
MAP.solids = [
  [1165, 748, 70, 44], [1403, 605, 34, 32], [961, 902, 34, 32], [325, 202, 72, 46], [1874, 100, 204, 30], [1929, 249, 142, 58], [414, 620, 88, 46],
  [2126, 620, 154, 28], [1942, 740, 56, 80], [2092, 740, 56, 80], [278, 1208, 204, 124], [940, 1150, 148, 46], [1150, 1386, 94, 46],
  [1332, 1160, 36, 36], [1917, 1226, 206, 108], [2224, 1274, 32, 32],
  ...[...MAP.stations, ...Object.values(MAP.fix).flat()].map(q => [q.x - 27, q.y - 14, 54, 28]),
];
// portas: uma em cada ponta de corredor, do lado de fora da sala
const DOORS = [];
for (const [x, y, w, h] of MAP.halls) {
  const at = (px, py) => MAP.rooms.findIndex(a => px >= a.x && px <= a.x + a.w && py >= a.y && py <= a.y + a.h);
  if (w > h) {
    const a = at(x + 5, y + h / 2), b = at(x + w - 5, y + h / 2);
    DOORS.push({ r: a, x: MAP.rooms[a].x + MAP.rooms[a].w + 2, y, w: 18, h }, { r: b, x: MAP.rooms[b].x - 20, y, w: 18, h });
  } else {
    const a = at(x + w / 2, y + 5), b = at(x + w / 2, y + h - 5);
    DOORS.push({ r: a, x, y: MAP.rooms[a].y + MAP.rooms[a].h + 2, w, h: 18 }, { r: b, x, y: MAP.rooms[b].y - 20, w, h: 18 });
  }
}

// Estas funções rodam no servidor E no navegador.
function isFloor(x, y) {
  for (const a of MAP.rooms) if (x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h) return true;
  for (const a of MAP.halls) if (x >= a[0] && x <= a[0] + a[2] && y >= a[1] && y <= a[1] + a[3]) return true;
  return false;
}
function inDoor(d, x, y, r) { return x + r > d.x && x - r < d.x + d.w && y + r > d.y && y - r < d.y + d.h; }
// O corpo é um círculo: não engancha nas quinas como um quadrado.
function canStand(x, y) {
  const r = MAP.r, k = r * 0.7;
  for (const b of MAP.solids) { const ex = x - Math.max(b[0], Math.min(x, b[0] + b[2])), ey = y - Math.max(b[1], Math.min(y, b[1] + b[3])); if (ex * ex + ey * ey < r * r) return false; }
  return isFloor(x - r, y) && isFloor(x + r, y) && isFloor(x, y - r) && isFloor(x, y + r) && isFloor(x - k, y - k) && isFloor(x + k, y - k) && isFloor(x - k, y + k) && isFloor(x + k, y + k);
}
// shut = portas fechadas agora. Quem já está em cima de uma porta pode sair dela.
function swim(p, dx, dy, dist, ghost, shut) {
  const nx = p.x + dx * dist, ny = p.y + dy * dist;
  if (ghost) {
    p.x = Math.max(30, Math.min(MAP.w - 30, nx));
    p.y = Math.max(30, Math.min(MAP.h - 30, ny));
    return;
  }
  const solid = shut.filter(d => !inDoor(d, p.x, p.y, MAP.r));
  const ok = (x, y) => canStand(x, y) && !solid.some(d => inDoor(d, x, y, MAP.r));
  const goX = ok(nx, p.y); if (goX) p.x = nx;
  const goY = ok(p.x, ny); if (goY) p.y = ny;
  // bateu de frente numa quina: escorrega para o lado livre em vez de travar
  for (let k = 5; k <= 25; k += 5) for (const s of [k, -k]) {
    const m = Math.sign(s) * Math.min(k, dist * 0.8);
    if (!goX && Math.abs(dx) > 0.9 && ok(nx, p.y + s) && ok(p.x, p.y + m)) { p.y += m; return; }
    if (!goY && Math.abs(dy) > 0.9 && ok(p.x + s, ny) && ok(p.x + m, p.y)) { p.x += m; return; }
  }
}

function clearLine(a, b, shut) {
  const solid = shut.filter(k => !inDoor(k, a.x, a.y, MAP.r));
  const d = Math.hypot(b.x - a.x, b.y - a.y), n = Math.ceil(d / 12);
  for (let i = 1; i < n; i++) {
    const x = a.x + (b.x - a.x) * i / n, y = a.y + (b.y - a.y) * i / n;
    if (!isFloor(x, y) || solid.some(k => inDoor(k, x, y, 0))) return false;
  }
  return true;
}
const near = (p, x, y, r) => Math.hypot(p.x - x, p.y - y) <= r;
const now = () => Date.now() / 1000;
const pick = a => a[crypto.randomInt(a.length)];
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---------------------------------------------------------------- salas
const rooms = new Map();
const AVATARS = 10, HATS = 9, EMOTES = 6;

function newCode() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 4 }, () => L[crypto.randomInt(L.length)]).join(''); } while (rooms.has(c));
  return c;
}
const send = (p, m) => { if (p.ws) p.ws.send(JSON.stringify(m)); };
const all = (r, m) => { for (const p of r.players) send(p, m); };
const living = r => r.players.filter(p => !p.dead && !p.gone);
const shutDoors = r => r.locks.length ? DOORS.filter(d => r.locks.some(k => k.r === d.r)) : [];

function pushRoom(r) {
  all(r, {
    t: 'room', code: r.code, phase: r.phase, host: r.host, min: CFG.minPlayers, max: CFG.maxPlayers, opt: r.opt,
    players: r.players.map(p => ({ id: p.id, name: p.name, av: p.av, hat: p.hat, bot: p.bot, on: p.bot || !!p.ws, gone: p.gone, spec: p.spec, wins: p.wins })),
  });
}

function sendRole(r, p) {
  send(p, {
    t: 'start', pred: p.pred, job: p.job, tasks: p.tasks, dead: p.dead, spec: p.spec, speed: r.opt.speed, n: r.players.filter(q => q.pred).length,
    mates: p.pred ? r.players.filter(q => q.pred).map(q => q.id) : [],
  });
}

// quanto menos presas por predador, mais tempo o bot espera para caçar
function appetite(r) {
  const l = living(r), n = l.filter(p => p.pred).length || 1;
  // em dupla eles caçam em dobro, então cada um espera mais
  return Math.random() * BOT.patience * (n > 1 ? BOT.pair : 1) * Math.max(0, 4 - (l.length - n) / n);
}

function placeAtBell(r) {
  const l = r.players;
  l.forEach((p, i) => {
    const a = i / l.length * Math.PI * 2;
    p.x = MAP.bell[0] + Math.cos(a) * 150; p.y = MAP.bell[1] + Math.sin(a) * 105;
    p.ix = p.iy = 0;
  });
}

function calm(r) { r.sab = null; r.shells = []; r.locks = []; r.inks = []; }

function beginRound(r) {
  const t = now();
  r.phase = 'play'; r.roundAt = t; calm(r);
  for (const p of r.players) {
    p.biteAt = t + CFG.firstBite; p.vote = null; p.vent = null; p.disg = null; p.shield = 0; p.emote = null;
    p.dashTo = 0; p.dashAt = t; p.jobAt = t + 8; p.inkAt = p.disgAt = t + CFG.firstBite;
    p.goal = null; p.path = []; p.repAt = 0; p.helps = null; p.mem = {}; p.hungry = t + CFG.firstBite + appetite(r);
  }
  r.sabAt = r.lockAt = t + CFG.firstBite;
  placeAtBell(r);
}

function startGame(r) {
  r.oxygen = 100;
  const order = shuffle(r.players.slice()), N = order.length;
  const want = r.opt.preds || (N >= CFG.twoPredatorsFrom ? 2 : 1);
  const n = Math.max(1, Math.min(want, Math.floor((N - 1) / 2)));
  const jobs = shuffle(JOBS.slice());
  order.forEach((p, i) => {
    p.pred = i < n; p.dead = false; p.gone = false; p.bell = 1; p.sus = null; p.bites = p.right = p.fixes = 0; p.spec = false;
    p.job = !p.pred && r.opt.jobs ? jobs[(i - n) % jobs.length] : null;
    p.tasks = shuffle(MAP.stations.map((_, k) => k)).slice(0, r.opt.tasks).map(k => ({ s: k, d: false }));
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
  if (r.sab && r.sab.k === 'leak' && now() > r.sab.until) return endGame(r, 'pred', 'Ninguém vedou os furos: a água tomou a estação.');
  return false;
}

function endGame(r, side, why) {
  r.phase = 'end';
  for (const p of r.players) if (!p.gone && !p.spec && p.pred === (side === 'pred')) p.wins++;
  r.last = {
    t: 'end', side, why, preds: r.players.filter(p => p.pred).map(p => p.id),
    stats: r.players.filter(p => !p.spec).map(p => [p.id, p.pred ? p.bites : p.tasks.filter(k => k.d).length, p.dead ? 1 : 0, p.job, p.right, p.fixes]),
  };
  pushRoom(r); // antes do resultado, para o placar já chegar atualizado
  all(r, r.last);
  return true;
}

function meetMsg(r) {
  return {
    t: 'meet', by: r.meet.by, found: r.meet.found, at: r.meet.at, left: Math.max(0, r.until - now()), total: r.opt.meet,
    dead: r.players.filter(p => p.dead || p.gone).map(p => p.id),
    voted: r.players.filter(p => p.vote !== null).map(p => p.id),
  };
}

const roomAt = (x, y) => MAP.rooms.find(a => x >= a.x && x <= a.x + a.w && y >= a.y && y <= a.y + a.h);
function callMeeting(r, by, found) {
  const place = roomAt(by.x, by.y);
  const t = now();
  for (const p of r.players) { const a = roomAt(p.x, p.y); p.was = a ? a.n : null; p.replies = 0; p.replyAt = 0; }
  r.phase = 'meet';
  r.until = t + r.opt.meet; r.accuse = {};
  r.meet = { by: by.id, found, shell: r.shells.find(s => s.id === found) || null, at: found ? (place ? place.n : 'um corredor') : null };
  calm(r);
  for (const p of r.players) {
    p.vote = null; p.vent = null; p.disg = null;
    if (p.bot) { p.sayAt = t + 3 + Math.random() * 8; p.voteAt = t + 12 + Math.random() * Math.max(4, r.opt.meet * 0.35); }
  }
  placeAtBell(r);
  all(r, meetMsg(r));
}

function closeVote(r) {
  const count = {};
  for (const p of living(r)) { const v = p.vote === null ? 'skip' : p.vote; count[v] = (count[v] || 0) + 1; }
  const top = Object.entries(count).sort((a, b) => b[1] - a[1]), voters = living(r).map(p => [p.id, p.vote === null ? 'skip' : p.vote]);
  let out = null;
  if (top.length && top[0][0] !== 'skip' && (!top[1] || top[1][1] < top[0][1])) out = r.players.find(p => p.id === top[0][0]);
  if (out) { out.dead = true; out.jobAt = now() + CFG.resultSeconds + 10; }
  for (const p of living(r)) { const v = r.players.find(q => q.id === p.vote); if (v && v.pred && !p.pred) p.right++; }
  for (const p of r.players) if (out && p.sus === out.id) p.sus = null;
  r.phase = 'result'; r.until = now() + CFG.resultSeconds;
  all(r, {
    t: 'result', who: r.opt.votes ? voters : null, out: out ? out.id : null, pred: out && r.opt.reveal ? out.pred : null, count,
    rest: r.opt.reveal ? living(r).filter(p => p.pred).length : null,
  });
}

function maybeCloseVote(r) {
  if (r.phase !== 'meet') return;
  const l = living(r);
  if (l.every(p => p.vote !== null)) return closeVote(r);
  // só faltam bots: ninguém precisa ficar esperando
  if (l.every(p => p.bot || p.vote !== null)) for (const p of l) if (p.bot) p.voteAt = Math.min(p.voteAt, now() + 0.6 + Math.random() * 2);
}

function dropPlayer(r, p) {
  if (!p.spec && ['play', 'meet', 'result'].includes(r.phase)) {
    p.gone = true; p.dead = true; p.token = null;
    if (r.host === p.id) passHost(r);
    pushRoom(r); checkWin(r); maybeCloseVote(r);
  } else {
    r.players = r.players.filter(q => q !== p);
    if (r.host === p.id) passHost(r);
    pushRoom(r);
  }
  if (!r.players.some(q => !q.gone && !q.bot)) rooms.delete(r.code);
}
function passHost(r) {
  const h = r.players.find(q => q.ws && !q.gone) || r.players.find(q => !q.gone && !q.bot);
  if (h) r.host = h.id;
}

// ---------------------------------------------------------------- visão e ações
const inInk = (r, q) => r.inks.some(k => near(q, k.x, k.y, CFG.inkRadius));
function visionOf(r, p) {
  return p.dead ? 1e9 : p.pred ? CFG.visionPredator : r.sab && r.sab.k === 'dark' ? CFG.visionBlackout : CFG.visionCrew;
}
function sees(r, p, q, shut) {
  if (p.dead) return true;
  if (!near(p, q.x, q.y, visionOf(r, p)) || !clearLine(p, q, shut || shutDoors(r))) return false;
  return p.pred || near(p, q.x, q.y, 70) || !(inInk(r, p) || inInk(r, q));
}
// efeito visual para quem consegue enxergar o ponto
function effect(r, k, x, y) {
  for (const p of r.players) if (p.ws && sees(r, p, { x, y })) send(p, { t: 'fx', k, x: Math.round(x), y: Math.round(y) });
}
const tell = (p, m, good) => send(p, { t: 'tell', m, good: !!good });

function prey(r, p) {
  const shut = shutDoors(r);
  return living(r).filter(q => !q.pred && q.vent === null && near(p, q.x, q.y, CFG.biteRange) && clearLine(p, q, shut))
    .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
}
function bite(r, p) {
  const t = now();
  if (!p.pred || p.dead || p.vent !== null || t < p.biteAt) return;
  const v = prey(r, p);
  if (!v) return;
  if (v.shield > t) {
    v.shield = 0; p.biteAt = t + r.opt.bite / 2;
    effect(r, 'pop', v.x, v.y);
    tell(p, 'A bolha protetora segurou a mordida!');
    tell(v, 'Alguém tentou te morder, e a bolha estourou!');
    return;
  }
  v.dead = true; v.jobAt = t + 10; p.biteAt = t + r.opt.bite; p.bites++;
  effect(r, 'bite', v.x, v.y);
  // bots que estavam olhando lembram de quem viram (o disfarce engana!)
  for (const q of living(r)) if (q.bot && !q.pred && sees(r, q, v) && sees(r, q, p)) q.sus = p.disg ? p.disg.id : p.id;
  r.shells.push({ id: v.id, x: Math.round(v.x), y: Math.round(v.y), t, by: p.id });
  send(v, { t: 'bitten', by: p.disg ? p.disg.id : p.id });
  checkWin(r);
}
function report(r, p) {
  if (p.dead || p.vent !== null) return;
  const shut = shutDoors(r), s = r.shells.find(q => near(p, q.x, q.y, 130) && clearLine(p, q, shut));
  if (s) callMeeting(r, p, s.id);
}
function doTask(r, p, s) {
  const k = p.tasks.find(q => q.s === s);
  if (p.pred || !k || k.d || p.vent !== null) return;
  const st = MAP.stations[s];
  if (!near(p, st.x, st.y, 130)) return;
  k.d = true; r.oxygen = Math.min(100, r.oxygen + CFG.oxygenPerTask);
  send(p, { t: 'tasks', tasks: p.tasks });
  effect(r, 'done', st.x, st.y);
  checkWin(r);
}
function startSab(r, p, k) {
  const t = now();
  if (!p.pred || p.gone || r.sab || t < r.sabAt || !Object.prototype.hasOwnProperty.call(MAP.fix, k)) return;
  r.sab = { k, until: k === 'leak' ? t + CFG.leakSeconds : 0, fix: MAP.fix[k].map(() => false) };
  for (const b of r.players) if (b.bot) b.helps = Math.random() < (k === 'leak' ? 0.9 : 0.5) ? crypto.randomInt(MAP.fix[k].length) : null;
}
function doFix(r, p, i) {
  if (!r.sab || p.dead || p.vent !== null || !(i in r.sab.fix) || r.sab.fix[i]) return;
  const f = MAP.fix[r.sab.k][i];
  if (!near(p, f.x, f.y, 130)) return;
  r.sab.fix[i] = true; p.fixes++;
  effect(r, 'done', f.x, f.y);
  if (r.sab.fix.every(Boolean)) { r.sab = null; r.sabAt = now() + CFG.sabotageCooldown; }
}
function lockRoom(r, p, i) {
  const t = now();
  if (!p.pred || p.dead || t < r.lockAt || !MAP.rooms[i]) return;
  r.locks.push({ r: i, until: t + CFG.lockSeconds }); r.lockAt = t + CFG.lockCooldown;
}
function ink(r, p) {
  const t = now();
  if (!p.pred || p.dead || p.vent !== null || t < p.inkAt) return;
  r.inks.push({ x: Math.round(p.x), y: Math.round(p.y), until: t + CFG.inkSeconds }); p.inkAt = t + CFG.inkCooldown;
}
function disguise(r, p) {
  const t = now();
  if (!p.pred || p.dead || t < p.disgAt) return;
  const l = living(r).filter(q => !q.pred && !r.players.some(o => o.disg && o.disg.id === q.id));
  if (!l.length) return;
  p.disg = { id: pick(l).id, until: t + CFG.disguiseSeconds }; p.disgAt = t + CFG.disguiseCooldown;
  effect(r, 'swap', p.x, p.y);
}
function useVent(r, p, to) {
  const t = now();
  if (p.dead || !(p.pred || p.job === 'engenheiro')) return;
  if (p.vent === null) {
    if (!p.pred && t < p.jobAt) return;
    const i = MAP.vents.findIndex(v => near(p, v.x, v.y, 95));
    if (i < 0) return;
    effect(r, 'vent', MAP.vents[i].x, MAP.vents[i].y);
    p.vent = i; p.ventTo = p.pred ? Infinity : t + CFG.ventSeconds;
    p.x = MAP.vents[i].x; p.y = MAP.vents[i].y;
  } else if (to === -1) {
    const v = MAP.vents[p.vent];
    p.vent = null; if (!p.pred) p.jobAt = t + CFG.ventCooldown;
    effect(r, 'vent', v.x, v.y);
  } else if (MAP.vents[to] && MAP.vents[to].g === MAP.vents[p.vent].g) {
    p.vent = to; p.x = MAP.vents[to].x; p.y = MAP.vents[to].y;
  }
}
function ability(r, p) {
  const t = now();
  if (p.dead) {
    // fantasma do cardume sopra uma bolha curta em quem estiver por perto
    if (p.pred || p.spec || t < p.jobAt) return;
    const q = living(r).filter(o => o.vent === null && near(p, o.x, o.y, 140)).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
    if (!q) return;
    q.shield = Math.max(q.shield, t + CFG.ghostShield); p.jobAt = t + CFG.ghostCooldown;
    tell(p, 'Você soprou uma bolha em ' + q.name + '.', true); tell(q, 'Um fantasma soprou uma bolha em você. Ela dura pouco!', true);
    return;
  }
  if (p.dead || p.vent !== null || t < p.jobAt) return;
  if (r.sab && r.sab.k === 'jam') return tell(p, 'A interferência travou sua habilidade.');
  if (p.job === 'vigia') {
    p.jobAt = t + CFG.pulseCooldown;
    send(p, { t: 'pulse', at: living(r).filter(q => q !== p && q.vent === null).map(q => [Math.round(q.x), Math.round(q.y)]) });
  } else if (p.job === 'medico') {
    const shut = shutDoors(r);
    const q = living(r).filter(o => o !== p && o.vent === null && near(p, o.x, o.y, 140) && clearLine(p, o, shut))
      .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0] || p;
    q.shield = t + CFG.shieldSeconds; p.jobAt = t + CFG.shieldCooldown;
    // o nome mostrado é o da aparência, para não entregar um disfarce
    const look = q.disg ? r.players.find(o => o.id === q.disg.id) : q;
    tell(p, q === p ? 'Você se protegeu com uma bolha.' : 'Você protegeu ' + look.name + '.', true);
    if (q !== p) tell(q, 'Alguém colocou uma bolha protetora em você.', true);
  } else if (p.job === 'detetive') {
    const s = r.shells.find(q => near(p, q.x, q.y, 130));
    if (!s) return;
    p.jobAt = t + CFG.examineCooldown;
    const others = shuffle(living(r).filter(q => q !== p && q.id !== s.by));
    const names = shuffle([r.players.find(q => q.id === s.by), ...others.slice(0, others.length > 4 ? 2 : 1)]).map(q => q.name);
    tell(p, 'Mordida há ' + Math.max(1, Math.round(t - s.t)) + ' s. As marcas de dente batem com: ' + names.join(' ou ') + '.', true);
  }
}
// mood: 1 acusa quem for citado, -1 defende, 0 só conversa. Sem informar, o servidor deduz pelo texto.
function say(r, p, text, mood) {
  const ghost = p.dead && r.phase !== 'end' && r.phase !== 'lobby';
  for (const q of r.players) if (!ghost || q.dead) send(q, { t: 'chat', id: p.id, m: text, ghost });
  if (r.phase === 'meet' && !ghost) {
    const low = text.toLowerCase(), ask = /\bonde\b/.test(low);
    if (mood === undefined) mood = /n[ãa]o (foi|é|era|acho)|inocente|\bconfio/.test(low) ? -1 : ask ? 0 : 1;
    const named = living(r).filter(q => q !== p && low.includes(q.name.toLowerCase()));
    for (const q of named) r.accuse[q.id] = (r.accuse[q.id] || 0) + mood;
    // gente falando com um bot recebe resposta; "onde?" para todos é respondido por dois deles
    if (!p.bot) for (const q of named.length ? named : ask ? shuffle(living(r).filter(o => o.bot)).slice(0, 2) : []) if (q.bot && q.replies < 2 && !q.replyAt) { q.replies++; q.replyAt = now() + 1.2 + Math.random() * 2.2; q.replyMood = named.length && mood > 0 ? 1 : 0; }
  }
}

// ---------------------------------------------------------------- bots
const BOT_NAMES = ['Bolota', 'Marujo', 'Tainha', 'Pipoca', 'Lambari', 'Espuma', 'Sardinha', 'Maresia', 'Conchita', 'Garoupa'];
// calibragem dos bots: tempo em cada tarefa, paciência do predador (maior = caça menos) e faro do cardume (peso extra do palpite certo)
// pair: paciência extra com 2 ou mais predadores. solo: faro do cardume quando só há um
const BOT = { work: 13, workVar: 10, patience: 45, pair: 1.5, intuition: 0.38, solo: 0.05 };
const CELL = 40, GW = Math.ceil(MAP.w / CELL), GH = Math.ceil(MAP.h / CELL);
const GRID = Array.from({ length: GW * GH }, (_, i) => canStand((i % GW) * CELL + 20, Math.floor(i / GW) * CELL + 20));
function cellNear(x, y) {
  let best = -1, bd = 1e9;
  for (let i = 0; i < GRID.length; i++) if (GRID[i]) {
    const d = Math.hypot((i % GW) * CELL + 20 - x, Math.floor(i / GW) * CELL + 20 - y);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
function route(a, b) {
  const s = cellNear(a.x, a.y), g = cellNear(b.x, b.y), from = new Int32Array(GRID.length).fill(-1), q = [g];
  from[g] = g;
  for (let h = 0; h < q.length && from[s] < 0; h++) {
    const c = q[h], x = c % GW, y = Math.floor(c / GW);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = x + dx, ny = y + dy, n = ny * GW + nx;
      if (nx < 0 || ny < 0 || nx >= GW || ny >= GH || !GRID[n] || from[n] >= 0) continue;
      if (dx && dy && !(GRID[y * GW + nx] && GRID[ny * GW + x])) continue;
      from[n] = c; q.push(n);
    }
  }
  const out = [];
  if (from[s] >= 0) for (let c = s; c !== g; c = from[c]) out.push({ x: (from[c] % GW) * CELL + 20, y: Math.floor(from[c] / GW) * CELL + 20 });
  return out;
}
function addBot(r) {
  const p = newPlayer(r, pick(BOT_NAMES.filter(n => !r.players.some(q => q.name === n))));
  p.bot = true; p.hat = crypto.randomInt(HATS);
}
function goTo(b, key, x, y) {
  if (b.goal && b.goal.key === key) return;
  b.goal = { key, x, y, wait: 0 };
  b.path = b.dead ? [{ x, y }] : route(b, { x, y });
  b.stuckAt = now() + 2; b.sx = b.x; b.sy = b.y;
}
// anda até o objetivo; devolve true quando terminou de esperar lá
function follow(b, t, work) {
  while (b.path.length && near(b, b.path[0].x, b.path[0].y, 14)) b.path.shift();
  if (b.path.length) {
    const dx = b.path[0].x - b.x, dy = b.path[0].y - b.y, d = Math.hypot(dx, dy) || 1;
    b.ix = dx / d; b.iy = dy / d;
    if (t > b.stuckAt) {
      if (near(b, b.sx, b.sy, 12)) b.goal = null;
      b.stuckAt = t + 2; b.sx = b.x; b.sy = b.y;
    }
    return false;
  }
  b.ix = b.iy = 0;
  if (!b.goal.wait) b.goal.wait = t + work;
  return t > b.goal.wait;
}
// o bot lembra quem viu, onde e quando; é isso que ele usa para votar
function remember(r, b, t, shut) {
  if (b.dead || t < (b.memAt || 0)) return;
  b.memAt = t + 0.5;
  for (const q of living(r)) if (q !== b && q.vent === null && sees(r, b, q, shut)) (b.mem[q.disg ? q.disg.id : q.id] = b.mem[q.disg ? q.disg.id : q.id] || []).push([t, q.x, q.y]);
}
function suspicion(r, b) {
  const s = r.meet.shell, out = [];
  for (const q of living(r)) {
    if (q === b || (b.pred && q.pred)) continue;
    let v = Math.random() * 0.5 + (r.accuse[q.id] || 0) * 0.55;
    if (b.sus === q.id) v += 4;
    if (!b.pred && q.pred) v += r.players.length > 4 && r.players.filter(o => o.pred).length === 1 ? BOT.solo : BOT.intuition;
    if (s) {
      // visto perto da concha na hora da mordida pesa contra; visto longe é álibi
      let close = 0, alibi = 0;
      for (const [t, x, y] of b.mem[q.id] || []) { const dt = Math.abs(t - s.t), d = Math.hypot(x - s.x, y - s.y); if (dt < 9) close = Math.max(close, 1.3 * (1 - d / 650)); if (dt < 3 && d > 500) alibi = 1; }
      v += Math.max(0, close) - alibi;
    }
    out.push([q.id, v]);
  }
  return out.sort((a, c) => c[1] - a[1]);
}
function rush(b, t) { if (t >= b.dashAt && (b.ix || b.iy)) { b.dashTo = t + CFG.dashSeconds; b.dashAt = t + CFG.dashCooldown * (1.2 + Math.random()); } }
function botPlay(r, b, t) {
  const shut = shutDoors(r);
  remember(r, b, t, shut);
  if (b.vent !== null) { if (Math.random() < 0.03) useVent(r, b, -1); return; }
  if (!b.dead) {
    const s = r.shells.find(q => sees(r, b, q, shut));
    if (s && !(b.pred && t - s.t < 12)) {
      if (!b.repAt) b.repAt = t + 0.7 + Math.random() * 1.3;
      if (t > b.repAt) {
        if (near(b, s.x, s.y, 110)) {
          return report(r, b);
        }
        goTo(b, 'shell', s.x, s.y); follow(b, t, 0); return;
      }
    }
    if (b.pred) {
      const seen = living(r).filter(q => !q.pred && q.vent === null && sees(r, b, q, shut));
      if (t >= b.biteAt && t >= b.hungry && (seen.length === 1 || (seen.length === 2 && r.sab && r.sab.k === 'dark'))) {
        const v = seen[0];
        if (near(b, v.x, v.y, CFG.biteRange - 12)) {
          bite(r, b); b.goal = null; b.hungry = b.biteAt + appetite(r);
          if (r.phase === 'play' && Math.random() < 0.4) ink(r, b);
          return;
        }
        goTo(b, 'hunt' + v.id + Math.floor(t * 2.5), v.x, v.y); follow(b, t, 0); if (near(b, v.x, v.y, 230) && Math.random() < 0.03) rush(b, t); return;
      }
      if (t > r.sabAt && !r.sab && Math.random() < 0.002) startSab(r, b, pick(['dark', 'dark', 'leak', 'jam']));
      if (t > r.lockAt && seen.length === 1 && Math.random() < 0.004) lockRoom(r, b, MAP.rooms.findIndex(a => b.x > a.x && b.x < a.x + a.w && b.y > a.y && b.y < a.y + a.h));
      if (t > b.disgAt && !seen.length && Math.random() < 0.002) disguise(r, b);
    } else if (b.job === 'medico' && t > b.jobAt && Math.random() < 0.004) ability(r, b);
    if (r.sab && b.helps !== null && !r.sab.fix[b.helps] && !b.pred) {
      const f = MAP.fix[r.sab.k][b.helps];
      goTo(b, 'fix' + b.helps, f.x, f.y);
      if (r.sab.k === 'leak' && !near(b, f.x, f.y, 260)) rush(b, t);
      if (follow(b, t, 2.5 + Math.random() * 2)) { doFix(r, b, b.helps); b.goal = null; }
      return;
    }
  }
  if (!b.goal || !/^(task|wander)/.test(b.goal.key)) {
    const todo = b.pred ? [] : b.tasks.filter(k => !k.d).map(k => k.s);
    const s = todo.length ? pick(todo) : crypto.randomInt(MAP.stations.length), st = MAP.stations[s];
    goTo(b, (todo.length ? 'task' : 'wander') + s, st.x + crypto.randomInt(50) - 25, st.y + (st.y < 300 || st.y === 665 || st.y === 690 || st.y === 1190 || st.y === 1215 ? 45 : -45));
  }
  if (follow(b, t, BOT.work + Math.random() * BOT.workVar)) {
    if (b.goal.key.startsWith('task')) doTask(r, b, Number(b.goal.key.slice(4)));
    b.goal = null;
    if (Math.random() < 0.12) b.emote = { i: crypto.randomInt(EMOTES), until: t + 2.5 };
  }
}
function botMeet(r, b, t) {
  if (b.dead || b.vote !== null) return;
  const name = id => r.players.find(p => p.id === id).name, alive = id => living(r).some(p => p.id === id);
  if (b.sus && !alive(b.sus)) b.sus = null;
  // o predador só mente sobre o lugar quando estava perto demais da concha
  const where = () => { const lie = b.pred && r.meet.at && (!b.was || b.was === r.meet.at); const at = lie ? pick(MAP.rooms.filter(a => a.n !== r.meet.at)).n : b.was; return at ? 'Eu estava em: ' + at + '.' : 'Eu estava passando por um corredor.'; };
  if (b.replyAt && t > b.replyAt) { b.replyAt = 0; say(r, b, (b.replyMood ? pick(['Eu não! ', 'Tá me acusando por quê? ', 'Juro que não fui eu. ']) : '') + where(), 0); }
  if (b.sayAt && t > b.sayAt) {
    b.sayAt = 0;
    const list = suspicion(r, b), top = list[0], s = r.meet.shell, spot = s && roomAt(s.x, s.y);
    const last = id => (b.mem[id] || []).filter(m => !s || Math.abs(m[0] - s.t) < 12).pop();
    // quem este bot viu longe da concha na hora da mordida
    const safe = s && !b.pred && living(r).filter(q => q !== b && (b.mem[q.id] || []).some(m => Math.abs(m[0] - s.t) < 3 && Math.hypot(m[1] - s.x, m[2] - s.y) > 500))[0];
    if (top && top[1] > (b.pred ? 0.3 : 0.95)) {
      const m = last(top[0]), at = m && roomAt(m[1], m[2]);
      if (b.sus === top[0]) say(r, b, pick(['Eu vi! Foi ', 'Tenho certeza, foi ']) + name(top[0]) + '!', 1);
      else if (at && !b.pred) {
        const w = name(top[0]), hot = spot && at === spot, said = r.accuse[top[0]] > 0;
        say(r, b, pick(said ? ['Também vi ' + w + ' por ali.', 'Concordo, ' + w + ' tava em: ' + at.n + '.', w + ' de novo? Também achei estranho.']
          : hot ? ['Vi ' + w + ' em: ' + at.n + ', bem onde acharam a concha.', w + ' tava do lado da concha!', 'O que ' + w + ' fazia em: ' + at.n + '?']
            : ['Vi ' + w + ' em: ' + at.n + ', perto da hora da mordida.', w + ' passou por: ' + at.n + ' e sumiu.']), 1);
      }
      else say(r, b, pick(['Eu desconfio de ', 'Pra mim foi ', 'Votem em ']) + name(top[0]) + '.', 1);
    } else if (safe) say(r, b, name(safe.id) + ' estava longe da concha comigo olhando. Não foi.', -1);
    else say(r, b, Math.random() < 0.6 ? where() : pick(['Não vi nada.', 'Alguém viu alguma coisa?', 'Quem estava sozinho?', 'Glub glub.']), 0);
  }
  if (t > b.voteAt) {
    // vota em quem parece mais suspeito; só pula quando não tem pista nenhuma, e nem sempre
    const top = suspicion(r, b)[0];
    b.vote = !top || Math.random() < (top[1] > 0.9 ? 0.04 : top[1] > 0.5 ? 0.18 : 0.4) ? 'skip' : top[0];
    all(r, { t: 'voted', id: b.id });
    maybeCloseVote(r);
  }
}

// ---------------------------------------------------------------- laço do jogo
// O temporizador do Windows só acorda a cada ~15,6 ms. Pedir 33 ms dava 46; por isso o passo é de 15 e o envio sai a cada dois.
let lastTick = now(), step = 0;
setInterval(() => {
  const t = now(), dt = Math.min(0.1, t - lastTick);
  lastTick = t; step++;
  for (const r of [...rooms.values()]) {
    for (const p of r.players.slice()) {
      if (!p.ws && !p.bot && !p.gone && t - p.lostAt > (r.phase === 'lobby' || r.phase === 'end' ? 8 : 30)) dropPlayer(r, p);
    }
    if (r.phase === 'play') {
      r.locks = r.locks.filter(k => k.until > t);
      r.inks = r.inks.filter(k => k.until > t);
      for (const p of r.players) {
        if (p.bot && !p.gone && r.phase === 'play' && step % 2) botPlay(r, p, t);
        if (p.disg && p.disg.until < t) { p.disg = null; if (!p.dead && p.vent === null) effect(r, 'swap', p.x, p.y); }
        if (p.vent !== null && t > p.ventTo) useVent(r, p, -1);
      }
      if (r.phase !== 'play') continue; // um bot pode ter convocado reunião ou encerrado a partida
      const shut = shutDoors(r);
      for (const p of r.players) {
        if ((p.ix || p.iy) && p.vent === null) swim(p, p.ix, p.iy, r.opt.speed * dt * (p.dashTo > t ? CFG.dashBoost : 1), p.dead, shut);
      }
      r.oxygen -= 100 / r.opt.oxygen * dt * (r.sab && r.sab.k === 'dark' ? 2 : 1);
      if (checkWin(r)) continue;
      if (step % 2) snapshot(r, t);
    } else if (r.phase === 'meet') {
      for (const p of r.players) if (p.bot && r.phase === 'meet') botMeet(r, p, t);
      if (r.phase === 'meet' && t > r.until) closeVote(r);
    } else if (r.phase === 'result' && t > r.until) {
      beginRound(r);
      if (!checkWin(r)) all(r, { t: 'round' });
    }
  }
}, 15);

function snapshot(r, t) {
  const [done, total] = progress(r), shut = shutDoors(r), left = at => Math.ceil(Math.max(0, at - t));
  const jam = !!r.sab && r.sab.k === 'jam';
  for (const p of r.players) {
    if (!p.ws) continue;
    const vis = visionOf(r, p), insider = p.dead || p.pred;
    const m = {
      t: 's', ts: Math.round(t * 1000), me: [Math.round(p.x), Math.round(p.y)], dead: p.dead, vis: p.dead ? 0 : vis,
      // disfarçado aparece com o id de outro jogador + "~"
      pl: r.players.filter(q => q !== p && !q.gone && (!q.dead || p.dead) && (q.vent === null || p.dead) && sees(r, p, q, shut))
        .map(q => [q.disg && !insider ? q.disg.id + '~' : q.id, Math.round(q.x), Math.round(q.y), q.dead ? 1 : 0,
          q.emote && q.emote.until > t ? q.emote.i : -1, q.shield > t && (p.job === 'medico' || p.dead) ? 1 : 0]),
      sh: r.shells.filter(s => sees(r, p, s, shut)).map(s => [s.id, s.x, s.y]),
      ox: Math.max(0, Math.round(r.oxygen * 10) / 10), tk: jam && !p.dead && !p.pred ? null : [done, total],
      sab: r.sab ? { k: r.sab.k, left: r.sab.until ? left(r.sab.until) : 0, fix: r.sab.fix } : null,
      lk: r.locks.map(k => k.r), ink: r.inks.map(k => [k.x, k.y, Math.round((k.until - t) * 10) / 10]),
      bell: p.bell ? left(r.roundAt + CFG.bellCooldown) : -1,
      dash: p.dead ? 0 : left(p.dashAt), job: left(p.jobAt), vent: p.vent, em: p.emote && p.emote.until > t ? p.emote.i : -1, sd: p.shield > t ? 1 : 0,
    };
    if (p.pred) Object.assign(m, {
      bite: left(p.biteAt), sabcd: left(r.sabAt), lockcd: left(r.lockAt), inkcd: left(p.inkAt), disgcd: left(p.disgAt), look: p.disg ? p.disg.id : null,
    });
    send(p, m);
  }
}

// ---------------------------------------------------------------- mensagens dos jogadores
function cleanText(s, n) { return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n); }

function newPlayer(r, name) {
  const used = new Set(r.players.map(p => p.av));
  const free = shuffle(Array.from({ length: AVATARS }, (_, i) => i).filter(i => !used.has(i)));
  const p = {
    id: crypto.randomBytes(4).toString('hex'), token: crypto.randomBytes(16).toString('hex'),
    name, av: free[0], hat: 0, bot: false, x: 0, y: 0, ix: 0, iy: 0, tasks: [], vote: null, dead: false, gone: false, pred: false,
    job: null, vent: null, disg: null, emote: null, shield: 0, path: [], goal: null, bites: 0, right: 0, fixes: 0, wins: 0, spec: false,
    dashAt: 0, dashTo: 0, jobAt: 0, biteAt: 0, inkAt: 0, disgAt: 0, bell: 0, mem: {},
  };
  r.players.push(p);
  return p;
}

function onJoin(ws, m) {
  if (ws.player) return;
  const fail = e => ws.send(JSON.stringify({ t: 'error', e }));
  let r;
  if (m.code) {
    r = rooms.get(cleanText(m.code, 4).toUpperCase());
    if (!r) return fail('Não achei essa sala. Confira o código.');
    const back = m.token && r.players.find(p => !p.bot && p.token === m.token);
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
    const same = r.players.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (same && !same.bot) return fail('Já tem alguém com esse nome na sala.');
    // gente de verdade tem prioridade sobre bot
    if (r.phase !== 'lobby' && same) return fail('Já tem alguém com esse nome na sala.');
    const spare = r.phase === 'lobby' && (same || (r.players.length >= CFG.maxPlayers && r.players.find(p => p.bot)));
    if (spare) r.players = r.players.filter(p => p !== spare);
    if (r.players.length >= CFG.maxPlayers) return fail('A sala está cheia.');
  } else {
    if (rooms.size >= 200) return fail('O servidor está cheio agora.');
    r = { code: newCode(), phase: 'lobby', players: [], host: null, oxygen: 100, opt: {} };
    for (const k in OPTS) r.opt[k] = OPTS[k].d;
    calm(r);
    rooms.set(r.code, r);
  }
  const p = newPlayer(r, name);
  if (!r.host) r.host = p.id;
  // partida em andamento: entra assistindo, como fantasma, e joga na próxima
  const live = ['play', 'meet', 'result'].includes(r.phase);
  if (r.phase !== 'lobby') { p.spec = p.dead = true; p.x = MAP.bell[0]; p.y = MAP.bell[1]; }
  attach(r, p, ws);
  if (live) sendRole(r, p);
  if (r.phase === 'meet') send(p, meetMsg(r));
  if (r.phase === 'end') send(p, r.last);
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
  const t = now(), playing = r.phase === 'play', isHost = r.host === p.id, lobby = r.phase === 'lobby';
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
      if (lobby && a >= 0 && a < AVATARS && !r.players.some(q => q.av === a)) { p.av = a; pushRoom(r); }
      break;
    }
    case 'hat': if (lobby && m.h >= 0 && m.h < HATS) { p.hat = m.h | 0; pushRoom(r); } break;
    case 'opt':
      if (isHost && lobby && Object.prototype.hasOwnProperty.call(OPTS, m.k) && OPTS[m.k].v.includes(m.v)) { r.opt[m.k] = m.v; pushRoom(r); }
      break;
    case 'bot': if (isHost && lobby && r.players.length < CFG.maxPlayers) { addBot(r); pushRoom(r); } break;
    case 'kick': {
      const q = isHost && lobby && r.players.find(o => o.id === m.id && o !== p);
      if (!q) break;
      if (q.ws) { send(q, { t: 'error', e: 'O anfitrião tirou você da sala.' }); q.ws.player = q.ws.room = null; q.ws = null; }
      dropPlayer(r, q);
      break;
    }
    case 'begin': if (isHost && lobby && r.players.length >= CFG.minPlayers) startGame(r); break;
    case 'again':
      if (isHost && r.phase === 'end') {
        r.players = r.players.filter(q => !q.gone); for (const q of r.players) q.spec = q.dead = false; r.phase = 'lobby'; pushRoom(r);
      }
      break;
    case 'task': if (playing) doTask(r, p, m.s); break;
    case 'fix': if (playing) doFix(r, p, m.i); break;
    case 'sab': if (playing) startSab(r, p, m.k); break;
    case 'lock': if (playing) lockRoom(r, p, m.r); break;
    case 'ink': if (playing) ink(r, p); break;
    case 'disguise': if (playing) disguise(r, p); break;
    case 'vent': if (playing) useVent(r, p, m.to); break;
    case 'ability': if (playing) ability(r, p); break;
    case 'bite': if (playing) bite(r, p); break;
    case 'report': if (playing) report(r, p); break;
    case 'dash': if (playing && p.vent === null && (p.dead || t >= p.dashAt)) { p.dashTo = t + CFG.dashSeconds; if (!p.dead) p.dashAt = t + CFG.dashCooldown; } break; // fantasma não tem recarga
    case 'emote':
      if (playing && m.i >= 0 && m.i < EMOTES && !(p.emote && p.emote.until - 2 > t)) p.emote = { i: m.i | 0, until: t + 2.5 };
      break;
    case 'bell':
      if (playing && !p.dead && p.vent === null && p.bell > 0 && t >= r.roundAt + CFG.bellCooldown && !(r.sab && r.sab.k === 'leak') && near(p, ...MAP.bell, 130)) {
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
      if (!text || playing || t - (p.chatAt || 0) < 0.4) return;
      p.chatAt = t;
      say(r, p, text);
      break;
    }
  }
}

// ---------------------------------------------------------------- WebSocket mínimo (RFC 6455)
class Socket {
  constructor(s, proxied) {
    this.s = s; this.buf = Buffer.alloc(0); this.parts = []; this.partLen = 0; this.alive = true;
    this.local = !proxied && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(s.remoteAddress);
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
  const fake = /vethernet|wsl|docker|virtualbox|vmware|hyper-v|loopback/i;
  const nets = Object.entries(os.networkInterfaces()).filter(([n]) => !fake.test(n));
  for (const [, list] of nets) for (const a of list) {
    if ((a.family === 'IPv4' || a.family === 4) && !a.internal && !a.address.startsWith('169.254.')) out.push('http://' + a.address + ':' + PORT);
  }
  return out;
}

const VISUAL = {};
for (const f of ['three.min.js', 'mundo3d.js']) {
  let data;
  try { data = fs.readFileSync(path.join(__dirname, 'visual', f)); } catch (e) { console.error('Falta o arquivo visual/' + f + '. Copie a pasta "visual" junto com o cardume.js.'); process.exit(1); }
  VISUAL['/' + f] = { gz: zlib.gzipSync(data), v: crypto.createHash('sha1').update(data).digest('hex').slice(0, 10) };
}
const server = http.createServer((req, res) => {
  const file = VISUAL[req.url.split('?')[0]];
  if (file) { res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Encoding': 'gzip', 'Cache-Control': 'public, max-age=31536000, immutable' }); return res.end(file.gz); }
  if (req.url.split('?')[0] !== '/') { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(PAGE);
});
server.on('upgrade', (req, s) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) return s.destroy();
  const acc = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n');
  sockets.add(new Socket(s, !!(req.headers['x-forwarded-for'] || req.headers['cf-connecting-ip'])));
});
server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? 'A porta ' + PORT + ' já está em uso. Tente: node cardume.js 8080' : e);
  process.exit(1);
});


// ================================================================ NAVEGADOR
function client() {
  const $ = id => document.getElementById(id);
  const COLOR = ['#a86ff0', '#ff5f4a', '#ffd04a', '#ff8a24', '#ff85c2', '#e23d57', '#3fcf78', '#3f95ff', '#4fd8ee', '#ffa07a'], HATS = 9, TAU = Math.PI * 2;
  let W3;
  const EMO = ['👍', '❓', '😱', '😂', '❤️', '👀'];
  const GHOST = { b: 'Soprar bolha', i: 'shield' };
  const JOB = {
    vigia: { n: 'Vigia', b: 'Pulso', i: 'radar', d: 'Seu pulso de sonar mostra por alguns segundos onde está todo mundo.' },
    medico: { n: 'Médico', b: 'Proteger', i: 'shield', d: 'Você coloca uma bolha que segura uma mordida em quem estiver perto.' },
    detetive: { n: 'Detetive', b: 'Examinar', i: 'lens', d: 'Perto de uma concha, você descobre quando foi a mordida e quem são os suspeitos.' },
    engenheiro: { n: 'Engenheiro', b: 'Tubo', i: 'pipe', d: 'Você pode viajar pelos tubos da estação por alguns segundos.' },
  };
  const SAB = {
    dark: { n: 'Apagão', i: 'bulb', d: 'O cardume quase não enxerga e o oxigênio cai em dobro.', a: 'Apagão! Religue a luz no Gerador.' },
    leak: { n: 'Vazamento', i: 'drop', d: 'Dois furos para vedar antes do tempo acabar.', a: 'Vazamento! Vedem os furos na Comporta e no Aquário.' },
    jam: { n: 'Interferência', i: 'jam', d: 'Some com tarefas, setas e habilidades do cardume.', a: 'Interferência! Limpe o sinal no Sonar.' },
  };
  const PATHS = {
    hand: '<path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11m0-1V4a1.5 1.5 0 0 1 3 0v7m0-5a1.5 1.5 0 0 1 3 0v8c0 4-2 7-6 7-3 0-4.500-1.500-6-4l-2-4c-.6-1.500 1.200-2.500 2.200-1.200L8 14"/>',
    report: '<path d="M4 10v4h3l7 4V6L7 10zM17 9c1.300 1.500 1.300 4.500 0 6M19.500 6.500c3 3 3 8 0 11"/>',
    dash: '<path d="M3 8h9M2 12h7M3 16h9M13 5l7 7-7 7"/>',
    bite: '<path d="M3 6c5-2 13-2 18 0l-2.500 6L16 7.500 13.500 13 12 8l-1.500 5L8 7.500 5.500 12zM5 18l2.500-3 2 3.500L12 15l2.500 3.500 2-3.500L19 18c-4 3-10 3-14 0z"/>',
    bolt: '<path d="M13 2 5 13.500h6L10 22l9-12h-6.500z"/>',
    ink: '<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11zM9 15a3 3 0 0 0 3 3"/>',
    mask: '<path d="M3 7c6 2 12 2 18 0 0 7-3 11-6 11-2 0-2-2-3-2s-1 2-3 2c-3 0-6-4-6-11zM7 11.500c1.500-1 3-1 4 0M13 11.500c1.500-1 3-1 4 0"/>',
    radar: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.500"/><path d="M12 12 18 6"/>',
    shield: '<path d="M12 3 5 6v6c0 4.500 3 7.500 7 9 4-1.500 7-4.500 7-9V6zM12 8.500v6M9 11.500h6"/>',
    lens: '<circle cx="10.500" cy="10.500" r="6.500"/><path d="m15.500 15.500 5.500 5.500"/>',
    pipe: '<path d="M4 9h6a5 5 0 0 1 5 5v6M4 4h7a9 9 0 0 1 9 9v7M3 3v7M14 21h7"/>',
    map: '<path d="m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14"/>',
    sound: '<path d="M4 9.500v5h4l5 4v-13l-5 4zM16.500 9c1.500 1.600 1.500 4.400 0 6"/>',
    mute: '<path d="M4 9.500v5h4l5 4v-13l-5 4zM16.500 9.500l5 5M21.500 9.500l-5 5"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.300-1 .8-1 1.700M12 17v.1"/>',
    face: '<circle cx="12" cy="12" r="9"/><path d="M8.500 14.500c1.800 2.200 5.200 2.200 7 0M9 9.500v.1M15 9.500v.1"/>',
    bulb: '<path d="M9 17c0-3-3-4-3-8a6 6 0 0 1 12 0c0 4-3 5-3 8zM10 20.500h4M4 4l16 16"/>',
    drop: '<path d="M2 18c2-2 4-2 6 0s4 2 6 0 4-2 8 0M12 3c3 4 4 5.500 4 7.500a4 4 0 0 1-8 0C8 8.500 9 7 12 3z"/>',
    jam: '<path d="M3 12h3l2-6 3 13 3-10 2 5 1-2h4"/>',
    bell: '<path d="M5 17h14c-2-2-2-4-2-7a5 5 0 0 0-10 0c0 3 0 5-2 7zM10 20h4"/>',
  };
  const icon = n => '<svg viewBox="0 0 24 24" aria-hidden="true">' + PATHS[n] + '</svg>';

  let ws, me = null, room = null, role = null, snap = null, phase = 'home', retry = null;
  let pos = { x: 0, y: 0 }, ghosts = {}, mine = {}, myVote = null, meetEnd = 0, meetTotal = 80, deadSet = new Set(), votedSet = new Set(), gameOpen = false;
  let pulse = null, dashUntil = 0, dashHold = false, scene = null, shut = [], buf = {}, hist = [], lag = null, late = 0, delay = 0.075, fixX = 0, fixY = 0, movedAt = 0;
  const store = {
    get() { try { return JSON.parse(sessionStorage.getItem('cardume')); } catch (e) { return null; } },
    set(v) { try { v ? sessionStorage.setItem('cardume', JSON.stringify(v)) : sessionStorage.removeItem('cardume'); } catch (e) { } },
  };
  const pref = { get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { } } };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const who = id => { const k = String(id).replace('~', ''); return (room && room.players.find(p => p.id === k)) || { name: '?', av: 0, hat: 0 }; };
  const tx = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };

  // ---- retratos dos bichos na interface: foto do boneco 3D, tirada uma vez
  function pic(p, size, o) {
    const c = el('canvas', 'pic'); c.width = c.height = size * 2; c.style.width = c.style.height = size + 'px';
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(W3.portrait(p.av, p.hat, o && (o.dead ? 'dead' : o.evil ? 'evil' : '')), 0, 0, size * 2, size * 2); return c;
  }

  // ---- som
  let ac, master, muted = pref.get('cardume-mudo') === '1';
  function audio() {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); master.gain.value = muted ? 0 : 1; master.connect(ac.destination);
      // zumbido grave do fundo do mar
      const f = ac.createBiquadFilter(), g = ac.createGain(), l = ac.createOscillator(), lg = ac.createGain(); f.type = 'lowpass'; f.frequency.value = 190; g.gain.value = 0.035;
      for (const h of [55, 82.6, 110.4]) { const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = h; o.connect(f); o.start(); }
      l.frequency.value = 0.08; lg.gain.value = 70; l.connect(lg); lg.connect(f.frequency); l.start(); f.connect(g); g.connect(master);
    }
    if (ac.state === 'suspended') ac.resume();
  }
  function beep(f, d, type, to, vol, wait) {
    try {
      audio();
      const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + (wait || 0);
      o.type = type || 'sine'; o.frequency.setValueAtTime(f, t);
      if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
      g.gain.setValueAtTime(vol || 0.1, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
      o.connect(g); g.connect(master); o.start(t); o.stop(t + d);
    } catch (e) { }
  }
  function hiss(d, freq, vol) {
    try {
      audio();
      const n = ac.sampleRate * d, b = ac.createBuffer(1, n, ac.sampleRate), a = b.getChannelData(0); for (let i = 0; i < n; i++) a[i] = (Math.random() * 2 - 1) * (1 - i / n);
      const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = b; f.type = 'bandpass'; f.frequency.value = freq; g.gain.value = vol || 0.25; s.connect(f); f.connect(g); g.connect(master); s.start();
    } catch (e) { }
  }
  const tune = (notes, type, gap) => notes.forEach((n, i) => beep(n, 0.35, type || 'triangle', 0, 0.09, i * (gap || 0.11)));
  const SFX = {
    good: () => tune([523, 659, 784]), bad: () => beep(120, 0.25, 'square', 0, 0.06), tick: () => beep(600, 0.07), dash: () => hiss(0.35, 900, 0.3),
    bite: () => { hiss(0.25, 400, 0.6); beep(170, 0.5, 'sawtooth', 40, 0.14); }, vent: () => { hiss(0.3, 300, 0.4); beep(140, 0.25, 'triangle', 260); },
    door: () => { beep(90, 0.3, 'square', 45, 0.09); hiss(0.15, 1200, 0.2); }, ink: () => { hiss(0.6, 250, 0.5); }, sonar: () => { beep(880, 1.2, 'sine', 700, 0.12); beep(880, 1.0, 'sine', 700, 0.05, 0.35); },
    alarm: () => { for (let i = 0; i < 2; i++) { beep(520, 0.22, 'square', 390, 0.045, i * 0.5); beep(390, 0.22, 'square', 520, 0.045, i * 0.5 + 0.25); } }, pop: () => beep(500, 0.12, 'sine', 1200),
  };
  function setMute(v) { muted = v; pref.set('cardume-mudo', v ? '1' : ''); if (master) master.gain.value = v ? 0 : 1; for (const b of document.querySelectorAll('.bmute')) { b.innerHTML = icon(v ? 'mute' : 'sound'); b.setAttribute('aria-label', v ? 'Ligar som' : 'Desligar som'); } }
  for (const b of document.querySelectorAll('.bmute')) b.onclick = () => { setMute(!muted); if (!muted) SFX.pop(); b.blur(); };
  setMute(muted);

  // ---- conexão
  function connect(first) {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
    ws.onopen = () => { $('net').hidden = true; last = ''; if (first) tx(first); };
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
    pref.set('cardume-nome', name); SFX.pop();
    const m = { t: 'join', name, code };
    if (ws && ws.readyState === 1) tx(m); else connect(m);
  }

  function show(id) { for (const s of ['home', 'lobby', 'game']) $(s).hidden = s !== id; }
  function goHome() { store.set(null); room = role = snap = null; phase = 'home'; closeAll(); show('home'); }
  function closeAll() { closeGame(); closeMap(); scene = null; clearTimeout(bannerT); for (const i of ['meet', 'banner', 'end']) $(i).hidden = true; $('game').className = ''; }

  let invite = '';
  $('invite').onclick = async () => {
    const b = $('invite'), ok = () => { b.textContent = 'Convite copiado!'; SFX.pop(); setTimeout(() => { b.textContent = 'Copiar convite'; }, 1800); };
    b.blur();
    if (navigator.share && matchMedia('(pointer:coarse)').matches) { try { await navigator.share({ title: 'Cardume', text: 'Bora jogar Cardume!', url: invite }); } catch (e) { } return; }
    try { await navigator.clipboard.writeText(invite); return ok(); } catch (e) { }
    // fora de https o navegador não libera a área de transferência: usa o jeito antigo
    const i = el('input'); i.value = invite; document.body.append(i); i.select(); let done = false; try { done = document.execCommand('copy'); } catch (e) { } i.remove(); done ? ok() : prompt('Copie o convite:', invite);
  };
  let wantHat = Number(pref.get('cardume-chapeu')) || 0;
  function handle(m) {
    switch (m.t) {
      case 'error': store.set(null); goHome(); $('err').textContent = m.e; SFX.bad(); break;
      case 'joined':
        me = m.id; store.set({ code: m.code, token: m.token });
        if (wantHat) { tx({ t: 'hat', h: wantHat }); }
        invite = (/^(localhost|127\.|\[::1\])/.test(location.hostname) && m.urls[0] || location.origin) + '/?sala=' + m.code;
        history.replaceState(null, '', location.pathname);
        $('urls').replaceChildren();
        if (m.urls.length) {
          $('urls').append(el('p', '', 'Quem estiver na mesma rede entra por:'));
          for (const u of m.urls) $('urls').append(el('code', '', u));
        }
        break;
      case 'room':
        if (room && m.phase === 'lobby' && m.players.length > room.players.length) SFX.pop();
        room = m;
        if (m.phase === 'lobby') { if (phase !== 'lobby') { phase = 'lobby'; role = snap = null; closeAll(); show('lobby'); } drawLobby(); }
        if (phase === 'meet') drawVotes();
        if (m.phase === 'end') { if (phase === 'end') $('again').hidden = room.host !== me; $('e4').hidden = room.host === me; }
        break;
      case 'start':
        role = m; phase = 'play'; if (!m.tasks.some(k => k.d)) saved = {}; ghosts = {}; mine = {}; buf = {}; hist = []; lag = null; late = 0; W3.reset(); pulse = null; snap = null; closeAll(); show('game'); buildActs(); drawTasks();
        if (m.spec) banner('Você está assistindo', 'A partida já tinha começado. Passeie como fantasma: na próxima você joga!', '', 4200, { k: 'none' });
        $('ghosttag').textContent = m.spec ? 'Assistindo: você joga na próxima' : 'Você é um fantasma'; $('tasks').hidden = !!m.spec;
        if (!m.dead) {
          const others = m.mates.filter(i => i !== me).map(i => who(i).name), j = JOB[m.job];
          banner(m.pred ? 'Você é o predador' : j ? 'Você é ' + j.n : 'Você é do cardume',
            m.pred ? 'Finja que trabalha, morda quem ficar sozinho e não seja descoberto.' + (others.length ? '\nSeu parceiro: ' + others.join(', ') + '.' : '')
              : (j ? j.d + '\n' : 'Faça suas tarefas antes que o oxigênio acabe.\n') + (m.n > 1 ? 'Há ' + m.n + ' predadores entre vocês.' : 'Há 1 predador entre vocês.'),
            m.pred ? 'bad' : 'good', 5000, { k: 'role', pred: m.pred });
          tune(m.pred ? [165, 156, 110] : [330, 415, 494, 659], m.pred ? 'sawtooth' : 'triangle', m.pred ? 0.28 : 0.13);
        }
        break;
      case 's': onSnap(m); break;
      case 'tasks': role.tasks = m.tasks; drawTasks(); SFX.good(); toast('Tarefa concluída! O oxigênio subiu.', true); break;
      case 'bitten': closeGame(); closeMap(); SFX.bite(); W3.shake(14); banner('Você foi mordido', 'Agora você é um fantasma: atravessa paredes, vê todo mundo, tem impulso infinito, termina suas tarefas e ainda pode soprar uma bolha para proteger alguém.', 'bad', 5200, { k: 'bitten', by: m.by }); break;
      case 'fx': onFx(m); break;
      case 'tell': toast(m.m, m.good, 6500); m.good ? SFX.good() : SFX.alarm(); break;
      case 'pulse': pulse = { at: m.at, t: performance.now() / 1000 }; SFX.sonar(); break;
      case 'meet': openMeet(m); break;
      case 'voted': votedSet.add(m.id); drawVotes(); SFX.tick(); break;
      case 'chat': addChat(m); break;
      case 'result': showResult(m); break;
      case 'round': phase = 'play'; snap = null; ghosts = {}; buf = {}; hist = []; W3.reset(); pulse = null; closeAll(); break;
      case 'end': showEnd(m); break;
    }
  }

  function onSnap(m) {
    if (phase !== 'play' || !role) return;
    const old = snap;
    if (!old) { pos.x = m.me[0]; pos.y = m.me[1]; }
    snap = m; track(m);
    const a = old && old.sab, b = m.sab;
    if (b && (!a || a.k !== b.k)) { SFX.alarm(); if (b.k === 'dark') beep(200, 0.8, 'sawtooth', 45); if (b.k === 'leak') W3.shake(9); }
    if (a && !b) { tune([392, 523]); toast('Problema resolvido!', true); }
    if (b && b.k === 'leak' && a && a.left !== b.left && (b.left <= 10 || b.left % 5 === 0)) beep(b.left <= 10 ? 880 : 600, 0.12, 'square', 0, 0.05);
    for (const r of m.lk) if (old && !old.lk.includes(r)) { const q = MAP.rooms[r]; if (dist(q.x + q.w / 2, q.y + q.h / 2) < 620) SFX.door(); }
    if (old && m.ink.length > old.ink.length) { const k = m.ink[m.ink.length - 1]; if (dist(k[0], k[1]) < 600) SFX.ink(); }
    if (old && old.vent !== m.vent) { SFX.vent(); drawVent(); pos.x = m.me[0]; pos.y = m.me[1]; hist = []; }
    if (!old) drawVent();
    if (old && !!old.sab !== !!m.sab || !old || (a && b && a.k !== b.k)) drawTasks();
    drawHud(); if (mapOpen) drawMap();
  }

  // ---- partículas
  const spawn = (k, x, y, n, o) => W3.burst(k, x, y, n, { v: o.v * 0.02, up: (o.up || 0) * 0.02, r: (o.r || 4) * 0.022, m: o.m, s: (o.s || 10) * 0.02, c: o.c });
  function onFx(m) {
    if (m.k === 'bite') { SFX.bite(); W3.shake(9); spawn('dot', m.x, m.y, 22, { v: 190, c: '#ff5a5a', r: 5, m: 0.7 }); spawn('bub', m.x, m.y, 18, { v: 120, up: 60, r: 7, m: 1.4 }); W3.wave(m.x, m.y, '#ff6b57', 120); }
    if (m.k === 'vent') { W3.vent(m.x, m.y); if (dist(m.x, m.y) > 60) SFX.vent(); spawn('bub', m.x, m.y, 14, { v: 60, up: 90, r: 6, m: 1.2, s: 30 }); }
    if (m.k === 'pop') { SFX.pop(); W3.wave(m.x, m.y, '#7fe8ff', 90); spawn('bub', m.x, m.y, 20, { v: 170, r: 5, m: 0.7 }); }
    if (m.k === 'swap') { spawn('dot', m.x, m.y, 16, { v: 90, c: '#c78bf0', r: 6, m: 0.7, s: 30 }); W3.wave(m.x, m.y, '#c78bf0', 70); }
    if (m.k === 'done') { spawn('star', m.x, m.y - 14, 14, { v: 110, up: 50, c: '#ffd58a', r: 5, m: 0.9 }); W3.wave(m.x, m.y, '#ffd58a', 70); }
  }

  // ---- sala de espera
  function drawLobby() {
    const host = room.host === me, my = who(me), n = room.players.length;
    $('code').textContent = room.code;
    $('count').textContent = n + ' de ' + room.max + ' jogadores';
    const cards = room.players.map(p => {
      const d = el('div', 'person' + (p.on ? '' : ' off') + (p.id === me ? ' me' : ''));
      d.style.setProperty('--c', COLOR[p.av]);
      d.append(pic(p, 74), el('b', '', p.name), el('small', '', (p.wins ? '🏆 ' + p.wins + ' · ' : '') + (p.id === room.host ? 'anfitrião' : p.bot ? 'bot' : p.id === me ? 'você' : p.on ? 'pronto' : 'caiu')));
      if (p.id !== me && host) { const x = el('button', 'kick', '×'); x.setAttribute('aria-label', 'Tirar ' + p.name); x.onclick = () => { if (p.bot || confirm('Tirar ' + p.name + ' da sala?')) tx({ t: 'kick', id: p.id }); }; d.append(x); }
      return d;
    });
    if (host && n < room.max) { const b = el('button', 'person add'); b.append(el('span', 'plus', '+'), el('b', '', 'Adicionar bot')); b.onclick = () => tx({ t: 'bot' }); cards.push(b); }
    $('people').replaceChildren(...cards);
    $('avatars').replaceChildren(...COLOR.map((_, i) => {
      const b = el('button', 'av' + (i === my.av ? ' on' : '')); b.append(pic({ av: i, hat: 0 }, 46)); b.setAttribute('aria-label', 'Bicho ' + (i + 1));
      b.disabled = i !== my.av && room.players.some(p => p.av === i);
      b.onclick = () => tx({ t: 'avatar', a: i });
      return b;
    }));
    $('hats').replaceChildren(...Array.from({ length: HATS }, (_, i) => {
      const b = el('button', 'av' + (i === my.hat ? ' on' : '')); b.append(pic({ av: my.av, hat: i }, 46)); b.setAttribute('aria-label', i ? 'Chapéu ' + i : 'Sem chapéu');
      b.onclick = () => { wantHat = i; pref.set('cardume-chapeu', i); tx({ t: 'hat', h: i }); };
      return b;
    }));
    $('opts').replaceChildren(...Object.entries(OPTS).map(([k, o]) => {
      const d = el('div', 'opt'), seg = el('div', 'seg'), i = o.v.indexOf(room.opt[k]); d.append(el('span', '', o.n));
      if (host) o.v.forEach((v, j) => { const b = el('button', i === j ? 'on' : '', o.l[j]); b.setAttribute('aria-pressed', i === j); b.onclick = () => tx({ t: 'opt', k, v }); seg.append(b); });
      else seg.append(el('b', '', i < 0 ? room.opt[k] : o.l[i]));
      d.append(seg); return d;
    }));
    const miss = room.min - n;
    $('begin').hidden = !host;
    $('begin').disabled = miss > 0;
    $('wait').textContent = miss > 0 ? (miss === 1 ? 'Falta 1 jogador' : 'Faltam ' + miss + ' jogadores') + (host ? '. Complete com bots, se quiser.' : '.') : host ? 'Todo mundo aí? Pode começar.' : 'Esperando o anfitrião começar.';
  }

  // ---- avisos
  let bannerT, toastT;
  function banner(a, b, cls, ms, sc) {
    $('banner').className = 'overlay ' + cls; $('banner').hidden = false;
    $('b1').textContent = a; $('b2').textContent = b; $('b3').replaceChildren();
    scene = Object.assign({ mood: cls, t0: performance.now() / 1000 }, sc);
    clearTimeout(bannerT);
    if (ms) bannerT = setTimeout(() => { $('banner').hidden = true; scene = null; }, ms);
  }
  function toast(s, good, ms) { const q = $('toast'); q.textContent = s; q.className = good ? 'good' : ''; q.hidden = true; void q.offsetWidth; q.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { q.hidden = true; }, ms || 3000); }

  // ---- HUD
  const jammed = () => snap && snap.sab && snap.sab.k === 'jam' && !role.pred && !snap.dead;
  function drawTasks() {
    if (jammed()) { $('tasks').replaceChildren(el('h3', '', 'Sem sinal'), el('div', 'static')); return; }
    $('tasks').replaceChildren(el('h3', '', role.pred ? 'Tarefas (de mentira)' : 'Suas tarefas'), ...role.tasks.map(k => {
      const s = MAP.stations[k.s];
      const d = el('div', k.d ? 'done' : '', s.n);
      d.append(el('small', '', s.at));
      return d;
    }));
  }
  const dist = (x, y) => Math.hypot(pos.x - x, pos.y - y);
  function target() {
    if (!snap || !role || snap.vent !== null) return null;
    if (!snap.dead && snap.sab) { const f = MAP.fix[snap.sab.k]; for (let i = 0; i < f.length; i++) if (!snap.sab.fix[i] && dist(f[i].x, f[i].y) < 95) return { k: 'fix', i, f: f[i], l: 'Consertar' }; }
    for (const q of role.tasks) {
      const s = MAP.stations[q.s];
      if (!q.d && dist(s.x, s.y) < 95) return { k: 'task', s: q.s, l: role.pred ? 'Fingir' : 'Usar' };
    }
    if (!snap.dead && role.pred && nearVent() >= 0) return { k: 'vent', l: 'Entrar no tubo' };
    if (!snap.dead && dist(...MAP.bell) < 95) { const lk = snap.sab && snap.sab.k === 'leak'; return { k: 'bell', l: snap.bell < 0 ? 'Sino usado' : lk ? 'Vede os furos!' : snap.bell > 0 ? 'Sino em ' + snap.bell : 'Tocar sino', off: snap.bell !== 0 || lk }; }
    return null;
  }
  const nearVent = () => MAP.vents.findIndex(v => dist(v.x, v.y) < 88);
  const ACTS = [['use', 'hand', 'Espaço'], ['report', 'report', 'R'], ['dash', 'dash', 'E'], ['job', '', 'G'], ['bite', 'bite', 'Q'], ['sabot', 'bolt', 'F'], ['ink', 'ink', 'C'], ['disguise', 'mask', 'V']];
  const btn = {};
  function buildActs() {
    $('acts').replaceChildren(...ACTS.map(([id, ic, key]) => {
      const b = el('button', 'act ' + id + (['bite', 'sabot', 'ink', 'disguise'].includes(id) ? ' red' : '')), l = el('span', 'lbl');
      b.innerHTML = icon(id === 'job' ? (JOB[role.job] || JOB.vigia).i : ic); b.append(l, el('i', 'cd'), el('kbd', '', key));
      b.onclick = e => { b.blur(); if (id === 'dash' && snap && snap.dead && e.detail) return; act(id); }; // fantasma: o impulso já saiu ao apertar
      if (id === 'dash') { b.onpointerdown = () => { dashHold = true; if (snap && snap.dead) act('dash'); }; b.oncontextmenu = e => e.preventDefault(); }
      btn[id] = { b, l, n: b.querySelector('.cd'), s: '' }; return b;
    }));
  }
  function setBtn(id, label, cd, max, off, hidden) {
    const q = btn[id], s = [label, cd, off, hidden].join('|'); if (q.s === s) return; q.s = s;
    q.b.hidden = !!hidden; q.b.disabled = !!off || cd > 0; q.l.textContent = label; q.n.textContent = cd > 0 ? cd : '';
    q.b.style.setProperty('--p', cd > 0 ? Math.min(100, cd / max * 100) + '%' : '0%');
  }
  function drawHud() {
    $('oxbar').style.width = snap.ox + '%'; $('oxbar').className = snap.ox < 25 ? 'low' : '';
    $('oxn').textContent = Math.ceil(snap.ox) + '%';
    $('tkbar').style.width = (snap.tk && snap.tk[1] ? snap.tk[0] / snap.tk[1] * 100 : 0) + '%';
    $('tkn').textContent = snap.tk ? snap.tk[0] + '/' + snap.tk[1] : '??';
    const t = target(), inV = snap.vent !== null, alive = !snap.dead, pr = role.pred && alive, j = JOB[role.job], R = RULES;
    setBtn('use', t ? t.l : 'Usar', 0, 1, !t || t.off || inV);
    setBtn('report', 'Reportar', 0, 1, inV || !snap.sh.some(s => dist(s[1], s[2]) < 125), !alive);
    setBtn('dash', snap.dead ? 'Impulso ∞' : 'Impulso', snap.dash, R.dashCooldown, inV);
    const jobMax = { vigia: R.pulseCooldown, medico: R.shieldCooldown, detetive: R.examineCooldown, engenheiro: R.ventCooldown }[role.job];
    const jobOk = role.job === 'engenheiro' ? nearVent() >= 0 : role.job === 'detetive' ? snap.sh.some(s => dist(s[1], s[2]) < 125) : true;
    if (snap.dead) { const help = !role.pred && !role.spec; if (!btn.job.ghost) { btn.job.ghost = true; btn.job.b.querySelector('svg').outerHTML = icon(GHOST.i); } setBtn('job', GHOST.b, snap.job, R.ghostCooldown, !snap.pl.some(q => !q[3] && dist(q[1], q[2]) < 135), !help); }
    else setBtn('job', j ? j.b : '', snap.job, jobMax, inV || !jobOk || (jammed() && role.job !== 'engenheiro'), !alive || !j);
    const prey = pr && snap.pl.some(q => !q[3] && !role.mates.includes(q[0]) && dist(q[1], q[2]) < 88);
    setBtn('bite', 'Morder', snap.bite || 0, room.opt.bite, !prey || inV, !pr);
    setBtn('sabot', 'Sabotar', 0, 1, false, !role.pred);
    setBtn('ink', 'Tinta', snap.inkcd || 0, R.inkCooldown, inV, !pr);
    setBtn('disguise', snap.look ? 'Disfarçado' : 'Disfarce', snap.look ? 0 : snap.disgcd || 0, R.disguiseCooldown, !!snap.look, !pr);
    const s = snap.sab, al = $('alert'); al.hidden = !s;
    if (s) { al.className = s.k; const left = s.fix.filter(x => !x).length; $('altext').textContent = SAB[s.k].a + (s.k === 'leak' && left === 1 ? ' Falta um!' : ''); $('altime').textContent = s.left ? s.left + 's' : ''; }
    $('game').className = s ? 'sab-' + s.k : snap.ox < 15 ? 'sab-leak' : '';
    $('ghosttag').hidden = !snap.dead;
  }
  function act(a) {
    if (phase !== 'play' || !snap || gameOpen || !$('banner').hidden) return;
    if (a === 'sabot') return role.pred ? toggleMap() : undefined;
    if (btn[a] && (btn[a].b.disabled || btn[a].b.hidden)) return;
    if (a === 'use') {
      const t = target();
      if (!t || t.off) return;
      closeMap();
      if (t.k === 'bell') return tx({ t: 'bell' });
      if (t.k === 'vent') return tx({ t: 'vent' });
      if (t.k === 'fix') return openGame(t.f.g, t.f.n, () => tx({ t: 'fix', i: t.i }));
      const s = MAP.stations[t.s];
      return openGame(s.g, s.n, () => tx({ t: 'task', s: t.s }), t.s);
    }
    if (a === 'dash') { dashUntil = performance.now() / 1000 + RULES.dashSeconds; SFX.dash(); spawn('bub', pos.x, pos.y, 14, { v: 70, r: 6, m: 0.9, s: 24 }); return tx({ t: 'dash' }); }
    if (a === 'job') return tx({ t: role.job === 'engenheiro' && !snap.dead ? 'vent' : 'ability' });
    tx({ t: a });
  }
  function emote(i) { tx({ t: 'emote', i }); $('emotes').classList.remove('open'); }
  $('emotes').append(...EMO.map((e, i) => { const b = el('button', '', e); b.title = 'Tecla ' + (i + 1); b.onclick = () => { b.blur(); emote(i); }; return b; }));
  $('bemote').innerHTML = icon('face'); $('bemote').onclick = () => { $('bemote').blur(); $('emotes').classList.toggle('open'); };
  $('bmap').innerHTML = icon('map'); $('bmap').onclick = () => { $('bmap').blur(); toggleMap(); };
  for (const b of document.querySelectorAll('.bhelp')) { b.innerHTML = icon('help'); b.onclick = () => { b.blur(); $('help').hidden = false; }; }
  $('hclose').onclick = () => { $('help').hidden = true; };
  $('help').onclick = e => { if (e.target === $('help')) $('help').hidden = true; };

  function drawVent() {
    const v = $('vent'); v.hidden = !snap || snap.vent === null; if (v.hidden) return;
    const g = MAP.vents[snap.vent].g;
    const list = MAP.vents.map((q, i) => [q, i]).filter(([q, i]) => q.g === g && i !== snap.vent).map(([q, i], n) => { const b = el('button', 'btn alt', q.at); b.append(el('kbd', '', n + 1)); b.dataset.k = n + 1; b.onclick = () => { b.blur(); tx({ t: 'vent', to: i }); }; return b; });
    const o = el('button', 'btn', 'Sair aqui'); o.append(el('kbd', '', 'Espaço')); o.dataset.k = 'sair'; o.onclick = () => { o.blur(); tx({ t: 'vent', to: -1 }); };
    v.replaceChildren(el('p', '', 'Tubo: ' + MAP.vents[snap.vent].at), ...list, o);
  }

  // ---- mapa (e painel de sabotagem do predador)
  let mapOpen = false; const mapEl = {};
  function toggleMap() { mapOpen ? closeMap() : openMap(); }
  function closeMap() { mapOpen = false; $('map').hidden = true; }
  function openMap() {
    if (!snap || phase !== 'play' || gameOpen) return;
    mapOpen = true; const pr = role.pred, live = !snap.dead, short = n => n.replace('Jardim de ', '').replace(' de Algas', '').replace(' Central', '');
    $('maptitle').textContent = pr ? 'Sabotagem' : 'Mapa da estação';
    $('maphint').textContent = pr ? (live ? 'Clique em uma sala para trancar as portas dela por ' + RULES.lockSeconds + ' segundos.' : 'Mesmo fora do jogo, você ainda pode sabotar para ajudar seu parceiro.') : 'Pontos amarelos são suas tarefas.';
    $('mapsvg').innerHTML = MAP.halls.map(h => '<rect class="hl" x="' + h[0] + '" y="' + h[1] + '" width="' + h[2] + '" height="' + h[3] + '"/>').join('')
      + MAP.rooms.map((r, i) => '<g class="rm" data-i="' + i + '"><rect x="' + r.x + '" y="' + r.y + '" width="' + r.w + '" height="' + r.h + '" rx="26" style="--c:' + r.c + '"/><text x="' + (r.x + r.w / 2) + '" y="' + (r.y + r.h / 2 + 18) + '">' + short(r.n) + '</text></g>').join('') + '<g id="mapdots"></g>';
    $('mapsvg').setAttribute('class', pr && live ? 'pred' : '');
    for (const g of $('mapsvg').querySelectorAll('.rm')) { mapEl[g.dataset.i] = g; if (pr && live) g.onclick = () => { if (snap.lockcd > 0) return SFX.bad(); tx({ t: 'lock', r: +g.dataset.i }); SFX.tick(); }; }
    $('sabs').hidden = !pr;
    $('sabs').replaceChildren(...Object.entries(SAB).map(([k, s]) => { const b = el('button', 'sab'); b.dataset.k = k; b.innerHTML = icon(s.i); const d = el('div'); d.append(el('b', '', s.n), el('small', '', s.d)); b.append(d); b.onclick = () => { tx({ t: 'sab', k }); closeMap(); }; return b; }));
    $('map').hidden = false; drawMap();
  }
  function drawMap() {
    const pr = role.pred; let s = '';
    if (!jammed()) for (const k of role.tasks) if (!k.d) { const q = MAP.stations[k.s]; s += '<circle class="tk" cx="' + q.x + '" cy="' + q.y + '" r="26"/>'; }
    if (role.pred || role.job === 'engenheiro') for (const v of MAP.vents) s += '<rect class="vt" x="' + (v.x - 20) + '" y="' + (v.y - 20) + '" width="40" height="40" rx="8"/>';
    if (snap.sab) MAP.fix[snap.sab.k].forEach((f, i) => { if (!snap.sab.fix[i]) s += '<circle class="fx" cx="' + f.x + '" cy="' + f.y + '" r="38"/>'; });
    s += '<circle class="me" cx="' + pos.x + '" cy="' + pos.y + '" r="30" style="fill:' + COLOR[who(me).av] + '"/>';
    $('mapdots').innerHTML = s;
    MAP.rooms.forEach((_, i) => mapEl[i].classList.toggle('lock', snap.lk.includes(i)));
    $('mapsvg').classList.toggle('wait', pr && snap.lockcd > 0);
    if (pr) {
      for (const b of $('sabs').children) b.disabled = !!snap.sab || snap.sabcd > 0;
      $('mapcd').textContent = (snap.sab ? 'Sabotagem em andamento.' : snap.sabcd ? 'Sabotagem em ' + snap.sabcd + ' s.' : 'Sabotagem pronta.') + (snap.dead ? '' : snap.lockcd ? ' Portas em ' + snap.lockcd + ' s.' : ' Portas prontas.');
    } else $('mapcd').textContent = '';
  }
  $('mapclose').onclick = closeMap;

  // ---- reunião
  function openMeet(m) {
    phase = 'meet'; myVote = m.voted.includes(me) ? 'x' : null; deadSet = new Set(m.dead); votedSet = new Set(m.voted); meetEnd = Date.now() + m.left * 1000; meetTotal = m.total;
    closeGame(); closeMap(); $('vent').hidden = true; $('alert').hidden = true; $('toast').hidden = true; $('game').className = '';
    $('mTitle').textContent = m.found ? 'Acharam a concha de ' + who(m.found).name : 'Tocaram o sino';
    $('mBy').textContent = (m.found ? 'Quem encontrou: ' : 'Quem chamou: ') + who(m.by).name + (m.at ? ', em: ' + m.at : '');
    $('chat').replaceChildren(); $('meet').hidden = false; $('say').value = '';
    const dead = deadSet.has(me);
    $('quick').replaceChildren(...(dead ? [] : ['Onde?', 'Eu vi!', 'Não fui eu', 'Bora pular']).map(q => { const b = el('button', '', q); b.type = 'button'; b.onclick = () => tx({ t: 'chat', m: q }); return b; }));
    $('say').placeholder = dead ? 'Só fantasmas vão ler' : 'Quem foi?';
    drawVotes();
    if (m.left > m.total - 3) { banner(m.found ? 'Concha encontrada!' : 'Reunião de emergência', m.found ? who(m.found).name + ' não nada mais com a gente.' : who(m.by).name + ' tocou o sino.', m.found ? 'bad' : '', 2300, { k: 'meet', found: m.found, by: m.by }); $('banner').classList.add('slam'); } else { $('banner').hidden = true; scene = null; }
    if (m.found) { beep(300, 0.9, 'sawtooth', 90, 0.12); hiss(0.4, 500, 0.4); } else { for (let i = 0; i < 3; i++) { beep(988, 0.9, 'triangle', 0, 0.09, i * 0.35); beep(1480, 0.6, 'sine', 0, 0.05, i * 0.35); } }
  }
  function drawVotes() {
    const dead = deadSet.has(me), can = !dead && !myVote, keep = $('votes').scrollTop;
    const list = room.players.filter(p => !p.spec).map(p => {
      const out = deadSet.has(p.id) || p.gone, v = votedSet.has(p.id);
      const b = el('button', 'vote' + (out ? ' out' : '') + (myVote === p.id ? ' mine' : '') + (v ? ' done' : ''));
      b.style.setProperty('--c', COLOR[p.av]);
      b.disabled = out || !can;
      b.append(pic(p, 42, { dead: out }), el('b', '', p.name + (p.id === me ? ' (você)' : '')),
        el('small', '', p.gone ? 'saiu' : out ? 'fora' : v ? 'já votou' : can ? 'votar' : ''));
      b.onclick = () => { myVote = p.id; tx({ t: 'vote', v: p.id }); drawVotes(); };
      return b;
    });
    const s = el('button', 'vote skip' + (myVote === 'skip' ? ' mine' : ''), 'Pular voto');
    s.disabled = !can;
    s.onclick = () => { myVote = 'skip'; tx({ t: 'vote', v: 'skip' }); drawVotes(); };
    $('votes').replaceChildren(...list, s); $('votes').scrollTop = keep;
  }
  function addChat(m) {
    const p = who(m.id), d = el('div', 'msg' + (m.ghost ? ' ghost' : '') + (m.id === me ? ' me' : '')), t = el('div'), b = el('b', '', p.name);
    b.style.color = COLOR[p.av];
    t.append(b, el('span', '', m.m)); d.append(pic(p, 32), t);
    // só desce sozinho se a pessoa já estava no fim (ou se a mensagem é dela)
    const c = $('chat'), end = c.scrollHeight - c.scrollTop - c.clientHeight < 60; c.append(d); if (end || m.id === me) c.scrollTop = 1e9; if (m.id !== me) beep(720, 0.06, 'sine', 900, 0.05);
  }
  $('chatform').onsubmit = e => { e.preventDefault(); const v = $('say').value.trim(); if (v) tx({ t: 'chat', m: v }); $('say').value = ''; };
  let lastSec = 0;
  setInterval(() => { if (phase !== 'meet') return; const s = Math.max(0, Math.ceil((meetEnd - Date.now()) / 1000)); $('mTime').textContent = s + 's'; $('mbar').style.width = Math.min(100, s / meetTotal * 100) + '%'; $('mTime').className = s <= 10 ? 'low' : ''; if (s !== lastSec && s <= 5 && s > 0) SFX.tick(); lastSec = s; }, 250);

  function showResult(m) {
    phase = 'result'; $('meet').hidden = true;
    const order = Object.entries(m.count).sort((a, b) => b[1] - a[1]), n = m.who ? '' : order.map(c => (c[0] === 'skip' ? 'Pular' : who(c[0]).name) + ': ' + c[1]).join('  ·  ');
    // votos abertos: cada alvo com o rosto de quem votou nele
    const ballots = () => { if (m.who) $('b3').replaceChildren(...order.map(([id]) => { const d = el('div', 'ballot'), v = el('span'); if (id !== 'skip') { d.style.setProperty('--c', COLOR[who(id).av]); d.append(pic(who(id), 36)); } v.append(...m.who.filter(q => q[1] === id).map(q => { const c = pic(who(q[0]), 28); c.title = who(q[0]).name; return c; })); d.append(el('b', '', id === 'skip' ? 'Pularam' : who(id).name), v); return d; })); };
    const rest = m.rest === null ? '' : m.rest === 0 ? 'Não sobrou nenhum predador.' : m.rest === 1 ? 'Ainda resta 1 predador.' : 'Ainda restam ' + m.rest + ' predadores.';
    if (m.out) {
      banner('', '', m.pred === null ? '' : m.pred ? 'good' : 'bad', 0, { k: 'eject', id: m.out }); hiss(1.2, 500, 0.4);
      const msg = who(m.out).name + (m.pred === null ? ' foi para fora da estação.' : m.pred ? ' era um predador!' : ' não era um predador...');
      for (let i = 1; i <= msg.length; i++) setTimeout(() => { if (phase === 'result') { $('b1').textContent = msg.slice(0, i); if (i % 2) beep(340, 0.03, 'square', 0, 0.02); } }, 1100 + i * 55);
      setTimeout(() => { if (phase === 'result') { $('b2').textContent = rest + (n && '\n' + n); ballots(); } }, 1500 + msg.length * 55);
    } else banner('Ninguém saiu', 'Empate ou maioria pulou. ' + rest + (n && '\n' + n), '', 0, { k: 'none' });
    if (!m.out) ballots();
  }
  function showEnd(m) {
    phase = 'end'; closeAll(); show('game');
    const won = role && (m.side === 'pred') === role.pred, cls = won ? 'good' : 'bad';
    $('end').className = 'overlay ' + cls; $('end').hidden = false;
    $('e0').textContent = role ? (won ? 'Vitória' : 'Derrota') : 'Fim de jogo';
    $('e1').textContent = m.side === 'pred' ? (m.preds.length > 1 ? 'Os predadores venceram' : 'O predador venceu') : 'O cardume venceu';
    $('e2').textContent = m.why;
    $('e3').replaceChildren(...m.stats.map(([id, n, dead, job, right, fixes]) => {
      const p = who(id), pr = m.preds.includes(id), d = el('div', 'stat' + (pr ? ' pred' : '') + (dead ? ' out' : '')); d.style.setProperty('--c', COLOR[p.av]);
      d.append(pic(p, 44, { evil: pr }), el('b', '', p.name), el('small', '', pr ? 'Predador · ' + (n === 1 ? '1 mordida' : n + ' mordidas') : (job ? JOB[job].n + ' · ' : '') + (n === 1 ? '1 tarefa' : n + ' tarefas') + (right ? ' · ' + (right === 1 ? '1 voto certo' : right + ' votos certos') : '') + (fixes ? ' · ' + (fixes === 1 ? '1 conserto' : fixes + ' consertos') : ''))); return d;
    }));
    const board = room.players.filter(p => p.wins).sort((a, b) => b.wins - a.wins).slice(0, 4).map(p => p.name + ' ' + p.wins); $('e5').textContent = board.length ? '🏆 Vitórias na sala: ' + board.join('  ·  ') : '';
    $('again').hidden = room.host !== me; $('e4').hidden = room.host === me;
    scene = { k: 'end', mood: cls, won, t0: performance.now() / 1000, ids: m.stats.map(s => s[0]).filter(i => m.preds.includes(i) === (m.side === 'pred')), evil: m.side === 'pred' };
    tune(won ? [392, 523, 659, 784, 1047] : [330, 294, 247, 196], 'triangle', 0.16);
  }
  $('again').onclick = () => tx({ t: 'again' });

  // ---- minijogos
  let cleanup = [];
  function closeGame() { gameOpen = false; $('mini').hidden = true; cleanup.forEach(f => f()); cleanup = []; $('gbody').replaceChildren(); }
  const rnd = n => Math.floor(Math.random() * n);
  function every(ms, f) { const i = setInterval(f, ms); cleanup.push(() => clearInterval(i)); }
  function later(ms, f) { const i = setTimeout(f, ms); cleanup.push(() => clearTimeout(i)); }
  let saved = {}; // progresso de cada tarefa: fechar o painel ou ter reunião não apaga
  function openGame(g, title, done, key) {
    closeGame(); gameOpen = true; sendInput();
    $('gtitle').textContent = title; $('mini').hidden = false; $('gdone').hidden = true;
    let ended = false;
    GAMES[g]($('gbody'), () => {
      if (ended) return;
      ended = true; $('ghelp').textContent = 'Pronto!'; $('gdone').hidden = false;
      done(); delete saved[key]; // avisa o servidor já: fechar durante o "Pronto!" não perde a tarefa
      later(650, closeGame);
    }, s => { $('ghelp').textContent = s; }, key === undefined ? {} : saved[key] = saved[key] || {});
  }
  $('gclose').onclick = () => closeGame();

  const GAMES = {
    trim(b, win, help, S) {
      help('Arranque as algas 🌿 e deixe as conchas 🐚 em paz.');
      const f = el('div', 'field'); b.append(f);
      let left = 0;
      const add = weed => {
        const x = el('button', 'thing sway', weed ? '🌿' : '🐚');
        x.style.left = 4 + rnd(82) + '%'; x.style.top = 4 + rnd(76) + '%'; x.style.animationDelay = -rnd(20) / 10 + 's';
        if (weed) { left++; x.style.zIndex = 2; }
        x.onclick = () => { if (x.dataset.gone) return; if (weed) { x.dataset.gone = 1; x.className = 'thing yank'; later(300, () => x.remove()); beep(300 + rnd(200), 0.1); S.n = --left; if (left === 0) win(); } else { SFX.bad(); add(true); S.n = left; } };
        f.append(x);
      };
      for (let i = 0, n = S.n || 8; i < n; i++) add(true);
      for (let i = 0; i < 5; i++) add(false);
    },
    tune(b, win, help, S) {
      help('Ajuste os dois controles até a onda clara cobrir a escura.');
      const c = el('canvas'); c.width = 840; c.height = 320; c.className = 'wave';
      const mk = (n, k) => { const l = el('label', 'slide', n), i = el('input'); i.type = 'range'; i.min = 0; i.max = 100; i.value = S[k] = S[k] === undefined ? (rnd(2) ? rnd(15) : 85 + rnd(15)) : S[k]; i.oninput = () => { S[k] = +i.value; }; l.append(i); return [l, i]; };
      const [l1, a] = mk('Frequência', 'a'), [l2, h] = mk('Força', 'h'), ta = S.ta = S.ta || 30 + rnd(40), th = S.th = S.th || 35 + rnd(35);
      b.append(c, l1, l2);
      const g = c.getContext('2d'); g.scale(2, 2); let ok = 0, ph = 0;
      const wave = (f, p, col, w) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); for (let x = 0; x <= 420; x += 3) g.lineTo(x, 80 + Math.sin(x * (0.02 + f * 0.0008) + ph) * (10 + p * 0.6)); g.stroke(); };
      every(40, () => {
        ph += 0.06; g.clearRect(0, 0, 420, 160); g.strokeStyle = 'rgba(127,224,200,.1)'; g.lineWidth = 1; for (let x = 0; x < 420; x += 28) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 160); g.stroke(); }
        wave(ta, th, '#2f7a90', 11); wave(+a.value, +h.value, ok ? '#7fe0c8' : '#ffd58a', 3);
        ok = Math.abs(a.value - ta) < 5 && Math.abs(h.value - th) < 7 ? ok + 1 : 0;
        if (ok > 16) win();
      });
    },
    mix(b, win, help, S) {
      const goal = S.goal = S.goal || 11 + rnd(12); let v = S.v || 0, n = S.n || 0;
      const jar = el('div', 'jar'), liq = el('i'), mark = el('u'), o = el('div', 'big'), row = el('div', 'row'); jar.append(liq, mark, o); b.append(jar, row); mark.style.bottom = goal / 30 * 100 + '%';
      const up = () => { S.v = v; S.n = n; o.textContent = v + ' / ' + goal + ' ml'; liq.style.height = Math.min(100, v / 30 * 100) + '%'; help('Chegue exatamente em ' + goal + ' ml usando no máximo 9 doses. Doses: ' + n); };
      for (const d of [3, 5, -4]) {
        const x = el('button', 'btn', (d > 0 ? '+' : '') + d);
        x.onclick = () => { if (v === goal) return; v = Math.max(0, v + d); n++; beep(250 + v * 15, 0.12); if (v !== goal && n >= 9) { v = n = 0; SFX.bad(); } up(); if (v === goal) win(); };
        row.append(x);
      }
      const z = el('button', 'btn alt', 'Zerar'); z.onclick = () => { if (v !== goal) { v = n = 0; up(); } }; row.append(z); up();
    },
    hold(b, win, help, S) {
      help('Segure o botão para subir a pressão e mantenha dentro da faixa verde.');
      const m = el('div', 'meter'), z = el('i', 'zone'), n = el('i', 'needle'), pr = el('div', 'prog'), pi = el('i'), k = el('button', 'btn wide', 'Segurar');
      const lo = S.lo = S.lo || 40 + rnd(25); z.style.left = lo + '%'; z.style.width = '22%';
      m.append(z, n); pr.append(pi); b.append(m, pr, k);
      let down = false, v = 5, s = 0, ok = S.ok || 0;
      k.onpointerdown = e => { e.preventDefault(); down = true; };
      const off = () => { down = false; };
      window.addEventListener('pointerup', off); window.addEventListener('pointercancel', off);
      cleanup.push(() => { window.removeEventListener('pointerup', off); window.removeEventListener('pointercancel', off); });
      every(30, () => {
        s += down ? 0.16 : -0.14; s *= 0.94; v += s; if (v < 0) { v = 0; s = 0; } if (v > 98) { v = 98; s = 0; }
        const hit = v > lo && v < lo + 22; z.classList.toggle('hit', hit);
        n.style.left = v + '%'; ok = S.ok = Math.max(0, ok + (hit ? 1.3 : -0.5)); pi.style.width = Math.min(100, ok) + '%';
        if (ok >= 100) win();
      });
    },
    sort(b, win, help, S) {
      const G = ['🌿', '🍃', '🌱', '☘️'], L = ['🥫', '🔩', '👟', '🔋'];
      let good = S.n || 0, alga;
      const o = el('div', 'big'), row = el('div', 'row'); b.append(o, row);
      const next = () => { S.n = good; help('Mande cada item para o lugar certo. ' + good + ' de 9'); alga = rnd(2) === 0; o.textContent = (alga ? G : L)[rnd(4)]; o.classList.remove('drop'); void o.offsetWidth; o.classList.add('drop'); };
      for (const [n, k] of [['🍲 Panela', true], ['🗑️ Lixeira', false]]) {
        const x = el('button', 'btn', n);
        x.onclick = () => { if (good >= 9) return; if (k === alga) { good++; beep(450, 0.08); } else { good = Math.max(0, good - 2); SFX.bad(); } if (good >= 9) { o.textContent = '🍲'; win(); } else next(); };
        row.append(x);
      }
      next();
    },
    timing(b, win, help, S) {
      const m = el('div', 'meter'), z = el('i', 'zone'), n = el('i', 'needle'), k = el('button', 'btn wide', 'Travar');
      m.append(z, n); b.append(m, k);
      let hit = S.n || 0, t = 0, v = 0, lo;
      const place = () => { S.n = hit; lo = 8 + rnd(68); z.style.left = lo + '%'; z.style.width = '17%'; help('Aperte quando a agulha passar pela faixa verde. ' + hit + ' de 3'); };
      k.onclick = () => { if (hit >= 3) return; if (v > lo - 1 && v < lo + 17) { hit++; beep(500, 0.1); } else { hit = Math.max(0, hit - 1); SFX.bad(); } place(); if (hit >= 3) win(); };
      every(25, () => { t += 0.045 + hit * 0.008; v = 49 + Math.sin(t) * 49; n.style.left = v + '%'; });
      place();
    },
    pairs(b, win, help, S) {
      help('Ache os pares de caixas.');
      const f = ['⚓', '🔧', '💡', '🧭'], d = S.d = S.d || [...f, ...f].map(v => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map(x => x[1]), got = S.got = S.got || [], g = el('div', 'cards');
      let open = [], ok = got.length; b.append(g);
      d.forEach(v => {
        const x = el('button', 'card' + (got.includes(v) ? ' up ok' : ''), got.includes(v) ? v : '');
        x.onclick = () => {
          if (open.length === 2 || x.textContent) return;
          x.textContent = v; x.classList.add('up'); open.push(x); beep(350, 0.06);
          if (open.length < 2) return;
          if (open[0].textContent === v) { open.forEach(q => q.classList.add('ok')); open = []; got.push(v); beep(620, 0.12); if (++ok === 4) win(); }
          else later(650, () => { open.forEach(q => { q.textContent = ''; q.classList.remove('up'); }); open = []; });
        };
        g.append(x);
      });
    },
    feed(b, win, help, S) {
      const f = el('div', 'field'); b.append(f); const fed = S.fed = S.fed || []; help('Toque nos peixes famintos para alimentar.');
      const fish = Array.from({ length: 6 }, (_, i) => {
        const x = el('button', 'thing'), o = { x: rnd(80), y: rnd(75), vx: (0.5 + Math.random() * 0.6) * (rnd(2) ? 1 : -1), vy: 0.3 + Math.random() * 0.4, e: x };
        x.append(pic({ av: [2, 3, 8][i % 3], hat: 0 }, 50)); x.setAttribute('aria-label', 'Peixe');
        const heart = () => { o.fed = true; x.replaceChildren('💖'); x.classList.add('heart'); };
        x.onpointerdown = () => { if (o.fed) return; heart(); fed.push(i); beep(500, 0.12, 'sine', 800); if (fed.length === 6) win(); };
        if (fed.includes(i)) { heart(); x.style.left = o.x + '%'; x.style.top = o.y + '%'; }
        f.append(x); return o;
      });
      every(30, () => fish.forEach(o => {
        if (o.fed) return;
        o.x += o.vx; o.y += o.vy; if (o.x < 0 || o.x > 85) o.vx *= -1; if (o.y < 0 || o.y > 78) o.vy *= -1;
        o.x = Math.max(0, Math.min(85, o.x)); o.y = Math.max(0, Math.min(78, o.y));
        o.e.style.left = o.x + '%'; o.e.style.top = o.y + '%'; o.e.style.transform = o.vx > 0 ? '' : 'scaleX(-1)';
      }));
    },
    wires(b, win, help, S) {
      help('Ligue cada cabo ao conector da mesma cor. Toque na esquerda e depois na direita.');
      const C = ['#ff6b57', '#ffd58a', '#7fe0c8', '#4f9dff'], GL = ['▲', '●', '■', '◆'], mix = () => [0, 1, 2, 3].map(i => [Math.random(), i]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
      const f = el('div', 'wires'), L = S.L = S.L || mix(), R = S.R = S.R || mix(), tied = S.tied = S.tied || []; let sel = -1, ok = tied.length; b.append(f);
      f.innerHTML = '<svg viewBox="0 0 100 100" preserveAspectRatio="none"></svg>';
      const plug = (c, i, side) => { const x = el('button', 'plug ' + side, GL[c]); x.style.background = C[c]; x.style.top = 6 + i * 24 + '%'; f.append(x); return x; };
      const lb = L.map((c, i) => { const x = plug(c, i, 'l'); x.onclick = () => { if (x.dataset.ok) return; lb.forEach(q => q.classList.remove('on')); x.classList.add('on'); sel = i; beep(300, 0.06); }; return x; });
      const cable = (l, i) => { const y0 = 15 + l * 24, y1 = 15 + i * 24; f.firstChild.insertAdjacentHTML('beforeend', '<path d="M12 ' + y0 + ' C45 ' + y0 + ' 55 ' + y1 + ' 88 ' + y1 + '" stroke="' + C[R[i]] + '"/>'); };
      R.forEach((c, i) => { const x = plug(c, i, 'r'); if (tied.includes(c)) { const l = L.indexOf(c); cable(l, i); x.dataset.ok = lb[l].dataset.ok = 1; } x.onclick = () => {
        if (sel < 0 || x.dataset.ok) return;
        if (L[sel] !== c) { SFX.bad(); lb[sel].classList.remove('on'); sel = -1; return; }
        cable(sel, i); tied.push(c);
        x.dataset.ok = lb[sel].dataset.ok = 1; lb[sel].classList.remove('on'); sel = -1; beep(500 + ok * 90, 0.12); if (++ok === 4) win();
      }; });
    },
    simon(b, win, help, S) {
      const N = [330, 415, 494, 659], g = el('div', 'simon'), seq = S.seq = S.seq || [rnd(4), rnd(4)]; let at = -1, turn = 0; b.append(g);
      const pads = N.map((f, i) => { const x = el('button', 'pad p' + i); x.setAttribute('aria-label', 'Nota ' + (i + 1)); x.onclick = () => {
        if (at < 0) return; turn++; lit(i, 180);
        if (seq[at] !== i) { at = -1; SFX.bad(); help('Quase! Ouça de novo.'); return later(900, play); }
        if (++at === seq.length) { at = -1; if (seq.length === 4) return win(); seq.push(rnd(4)); later(700, play); }
      }; g.append(x); return x; });
      const lit = (i, ms) => { pads[i].classList.add('lit'); beep(N[i], ms / 1000 + 0.12, 'sine', N[i] * 0.94, 0.12); later(ms, () => pads[i].classList.remove('lit')); };
      const play = () => { help('Ouça a baleia...'); seq.forEach((i, k) => later(350 + k * 520, () => lit(i, 330))); later(350 + seq.length * 520, () => { at = 0; help('Agora repita: ' + seq.length + ' notas.'); const k = ++turn; later(6000, () => { if (k === turn) { at = -1; play(); } }); }); }; // sem resposta: toca de novo
      play();
    },
    wipe(b, win, help, S) {
      help('Esfregue o vidro até sair toda a sujeira.');
      const f = el('div', 'field'), c = el('canvas', 'grime'); c.width = 440; c.height = 260; f.append(...[1, 4, 8].map((av, i) => { const p = pic({ av, hat: 0 }, 70); p.style.cssText += 'position:absolute;left:' + (10 + i * 32) + '%;top:' + (20 + i * 14) + '%'; return p; }), c); b.append(f);
      const g = c.getContext('2d'), GX = 11, GY = 6, clean = S.clean = S.clean || new Set(); let old = null, won = false;
      g.fillStyle = '#4b6a3f'; g.fillRect(0, 0, 440, 260); for (let i = 0; i < 260; i++) { g.fillStyle = ['rgba(120,150,80,.5)', 'rgba(50,75,45,.6)', 'rgba(90,110,60,.6)'][i % 3]; g.beginPath(); g.arc(Math.random() * 440, Math.random() * 260, 6 + Math.random() * 16, 0, TAU); g.fill(); }
      g.globalCompositeOperation = 'destination-out'; g.lineCap = 'round'; g.lineWidth = 56;
      for (const q of clean) { g.beginPath(); g.arc((q % GX + 0.5) * 40, (Math.floor(q / GX) + 0.5) * 43.3, 32, 0, TAU); g.fill(); }
      const rub = e => {
        if (won) return; const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 440, y = (e.clientY - r.top) / r.height * 260;
        g.beginPath(); g.moveTo(old ? old[0] : x, old ? old[1] : y); g.lineTo(x + 0.1, y); g.stroke();
        const n = old ? Math.ceil(Math.hypot(x - old[0], y - old[1]) / 14) || 1 : 1;
        for (let k = 0; k <= n; k++) { const X = old ? old[0] + (x - old[0]) * k / n : x, Y = old ? old[1] + (y - old[1]) * k / n : y; for (let i = 0; i < GX; i++) for (let j = 0; j < GY; j++) if (Math.hypot((i + 0.5) * 40 - X, (j + 0.5) * 43.3 - Y) < 30) clean.add(i + j * GX); }
        old = [x, y]; if (clean.size >= GX * GY * 0.9) { won = true; g.clearRect(0, 0, 440, 260); win(); }
      };
      c.onpointerdown = e => { old = null; c.setPointerCapture(e.pointerId); rub(e); };
      c.onpointermove = e => { if (e.buttons || e.pointerType === 'touch') rub(e); };
    },
    crank(b, win, help) {
      help('Toque rápido para girar a manivela até a luz voltar.');
      const w = el('div', 'wheel', '⚙️'), pr = el('div', 'prog'), pi = el('i'), k = el('button', 'btn wide', 'Girar'); pr.append(pi); b.append(w, pr, k); let v = 0, a = 0;
      k.onclick = () => { v += 8; a += 40; w.style.transform = 'rotate(' + a + 'deg)'; beep(100 + v * 4, 0.07, 'triangle'); if (v >= 100) win(); };
      every(50, () => { if (v < 100) v = Math.max(0, v - 0.6); pi.style.width = Math.min(100, v) + '%'; w.style.filter = 'brightness(' + (0.5 + v / 100) + ')'; });
    },
    patch(b, win, help) {
      const f = el('div', 'field'); b.append(f); let ok = 0; const all = 7; help('Tape cada furo antes que a água abra outro. 0 de ' + all);
      const hole = () => {
        const x = el('button', 'thing hole', '💦'); x.style.left = 5 + rnd(78) + '%'; x.style.top = 5 + rnd(70) + '%';
        x.onpointerdown = () => { if (x.dataset.ok || ok >= all) return; x.dataset.ok = 1; x.textContent = '🩹'; x.className = 'thing patched'; ok++; beep(260 + ok * 50, 0.1, 'square', 0, 0.06); help('Tape cada furo antes que a água abra outro. ' + ok + ' de ' + all); if (ok >= all) win(); };
        f.append(x);
      };
      for (let i = 0; i < 3; i++) hole();
      every(520, () => { if (ok < all && f.querySelectorAll('.hole').length < 4) hole(); });
    },
  };

  // ---- controles
  const keys = {}; let joy = null, last = '0,0';
  const KEY = { KeyW: 'u', ArrowUp: 'u', KeyS: 'd', ArrowDown: 'd', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r' };
  const HOT = { Space: 'use', KeyQ: 'bite', KeyF: 'sabot', KeyC: 'ink', KeyV: 'disguise', KeyG: 'job', KeyE: 'dash', KeyR: 'report' };
  function dir() {
    if (gameOpen || phase !== 'play' || scene || (snap && snap.vent !== null)) return [0, 0];
    if (joy) { const d = Math.hypot(joy.dx, joy.dy); if (d < 10) return [0, 0]; const k = Math.min(1, d / 45) / d; return [joy.dx * k, joy.dy * k]; }
    const x = (keys.r ? 1 : 0) - (keys.l ? 1 : 0), y = (keys.d ? 1 : 0) - (keys.u ? 1 : 0), d = Math.hypot(x, y) || 1;
    return [x / d, y / d];
  }
  function sendInput() { const [x, y] = dir(), s = x.toFixed(2) + ',' + y.toFixed(2); if (s !== last) { last = s; tx({ t: 'i', x: +x.toFixed(2), y: +y.toFixed(2) }); } }
  window.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    if (e.code === 'Escape') { if (!$('help').hidden) $('help').hidden = true; else if (gameOpen) closeGame(); else closeMap(); return; }
    if (phase !== 'play') return;
    if (KEY[e.code]) { if (!gameOpen) e.preventDefault(); keys[KEY[e.code]] = true; return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!gameOpen && (e.code === 'Space' || e.code === 'Tab')) e.preventDefault();
    if (e.repeat || gameOpen) return;
    const n = /^(Digit|Numpad)([1-6])$/.exec(e.code);
    if (snap && snap.vent !== null) { const b = [...$('vent').querySelectorAll('button')].find(q => q.dataset.k === (n ? n[2] : e.code === 'Space' || e.code === 'KeyG' ? 'sair' : '')); if (b) b.click(); return; }
    if (e.code === 'KeyM' || e.code === 'Tab') return toggleMap();
    if (n) return emote(n[2] - 1);
    if (e.code === 'KeyE') dashHold = true;
    if (HOT[e.code]) act(HOT[e.code]);
  });
  for (const n of ['pointerup', 'pointercancel']) window.addEventListener(n, () => { dashHold = false; });
  window.addEventListener('keyup', e => { if (e.code === 'KeyE') dashHold = false; if (KEY[e.code]) keys[KEY[e.code]] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; joy = null; dashHold = false; });
  const cv = $('pad');
  cv.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse' && !joy) { joy = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 }; cv.setPointerCapture(e.pointerId); } });
  cv.addEventListener('pointermove', e => { if (joy && e.pointerId === joy.id) { joy.dx = e.clientX - joy.x; joy.dy = e.clientY - joy.y; } });
  for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, e => { if (joy && e.pointerId === joy.id) joy = null; });

  // ---- mundo 3D (mundo3d.js): aqui só decidimos o que mostrar
  const ICON = { trim: '🌿', tune: '📡', mix: '🧪', hold: '🌡️', sort: '🍲', timing: '🔒', pairs: '📦', feed: '🐟', wires: '🔌', simon: '🐋', wipe: '🧽', crank: '💡', patch: '💧' };
  W3 = Mundo3D({ MAP, DOORS, RULES, COLOR, ICON, EMO, isFloor, inDoor, canvas: $('gl') });
  window.addEventListener('resize', () => W3.resize());
  const clock = () => performance.now() / 1000, HOME = { k: 'home', mood: '', t0: clock() };
  const cast = { get me() { return who(me); }, get players() { return room ? room.players.filter(p => !p.gone) : []; }, get mates() { return role ? role.mates.filter(i => i !== me).map(who) : []; }, who, out: p => deadSet.has(p.id) || p.gone };

  // Outros jogadores: guardamos as últimas posições e mostramos um instante no passado, sempre entre dois pontos conhecidos.
  function track(m) {
    const at = m.ts / 1000, d = clock() - at; lag = lag === null ? d : Math.min(lag + 0.0004, d);
    late = Math.min(0.3, Math.max(d - lag, late - 0.0012));
    for (const q of m.pl) { const b = buf[q[0]] = buf[q[0]] || []; b.push([at, q[1], q[2]]); if (b.length > 14) b.shift(); }
    // Eu: se o servidor está em um ponto por onde passei há pouco, é só atraso da rede; senão, corrige aos poucos.
    let best = 1e9, bx = 0, by = 0; for (const h of hist) { const x = m.me[0] - h[1], y = m.me[1] - h[2], e = Math.hypot(x, y); if (e < best) { best = e; bx = x; by = y; } }
    if (best > 150) { pos.x = m.me[0]; pos.y = m.me[1]; hist = []; fixX = fixY = 0; } else if (best > (clock() - movedAt > 0.35 ? 1.2 : 9)) { fixX = bx; fixY = by; } else fixX = fixY = 0;
  }
  function sample(b, at) {
    let i = b.length - 1; while (i > 0 && b[i][0] > at) i--;
    const p = b[i], q = b[Math.min(i + 1, b.length - 1)], w = q[0] - p[0], k = w > 0 ? Math.max(0, Math.min(1, (at - p[0]) / w)) : 0, dx = q[1] - p[1], dy = q[2] - p[2];
    return Math.hypot(dx, dy) > 200 ? { x: q[1], y: q[2], vx: 0, vy: 0 } : { x: p[1] + dx * k, y: p[2] + dy * k, vx: w ? dx / w : 0, vy: w ? dy / w : 0 };
  }
  function turn(g, vx, vy, t) { const mv = Math.hypot(vx, vy) > 25; if (mv) { g.yaw = Math.atan2(vx, vy); g.at = t; } else if (t - (g.at || 0) > 0.9) g.yaw = g.yaw > 0 ? 0.3 : -0.3; g.mv = mv; return mv; }

  const arrows = []; let joyOn = null;
  function drawArrows(t, jam) {
    const goals = jam ? [] : role.tasks.filter(k => !k.d).map(k => [MAP.stations[k.s].x, MAP.stations[k.s].y, '#ffd58a', 0]);
    if (snap.sab && !snap.dead) MAP.fix[snap.sab.k].forEach((f, i) => { if (!snap.sab.fix[i]) goals.push([f.x, f.y, '#ff6b57', 1]); });
    if (pulse) for (const q of pulse.at) goals.push([q[0], q[1], '#7fe8ff', 0]);
    const W = window.innerWidth, H = window.innerHeight; let n = 0;
    for (const [x, y, c, big] of goals) {
      const s = W3.project(x, y); if (s[2] && s[0] > 40 && s[0] < W - 40 && s[1] > 40 && s[1] < H - 40) continue;
      const a = Math.atan2((y - pos.y) * 0.83, x - pos.x), R = Math.min(W, H) * 0.35 + (big ? Math.sin(t * 7) * 6 + 10 : 0);
      let e = arrows[n]; if (!e) { e = arrows[n] = el('i'); $('arrows').append(e); } e.hidden = false; e.style.background = c;
      e.style.transform = 'translate(' + (W / 2 + Math.cos(a) * R).toFixed(1) + 'px,' + (H / 2 + Math.sin(a) * R).toFixed(1) + 'px) rotate(' + a.toFixed(3) + 'rad) scale(' + (big ? 1.7 : 1) + ')'; n++;
    }
    for (; n < arrows.length; n++) if (!arrows[n].hidden) arrows[n].hidden = true;
  }
  function drawJoy() { const j = $('joy'); if (!!joy !== joyOn) { joyOn = !!joy; j.hidden = !joy; } if (joy) { const d = Math.hypot(joy.dx, joy.dy) || 1, k = Math.min(1, 45 / d); j.style.transform = 'translate(' + joy.x + 'px,' + joy.y + 'px)'; j.firstChild.style.transform = 'translate(' + joy.dx * k + 'px,' + joy.dy * k + 'px)'; } }

  let lt = performance.now(), warmAt = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    const raw = ts - lt, dt = Math.max(0, Math.min(0.05, raw / 1000)), t = clock(); lt = ts;
    sendInput(); drawJoy();
    document.body.classList.toggle('cine', !!scene);
    if (scene) { W3.stage(scene, cast, t - scene.t0, dt, t); return W3.adapt(raw, true); }
    if ($('game').hidden) { if (t > warmAt) { warmAt = t + 0.12; if (W3.warm()) lt = performance.now(); } W3.stage(HOME, cast, t, dt, t); return W3.adapt(raw, true); }
    if (!snap || !role || phase !== 'play') return;
    const [ix, iy] = dir(), mv = !!(ix || iy), my = who(me);
    // fantasma segurando o impulso: renova antes de acabar, sem limite
    if (dashHold && snap.dead && mv && dashUntil - t < 0.1 && $('banner').hidden) { dashUntil = t + RULES.dashSeconds; tx({ t: 'dash' }); spawn('bub', pos.x, pos.y, 5, { v: 60, r: 5, m: 0.7, s: 20 }); }
    const boost = t < dashUntil;
    shut = snap.lk.length ? DOORS.filter(d => snap.lk.includes(d.r)) : [];
    if (mv) { movedAt = t; swim(pos, ix, iy, role.speed * dt * (boost ? RULES.dashBoost : 1), snap.dead, shut); }
    if (fixX || fixY) { const k = 1 - Math.exp(-dt * 9), x = fixX * k, y = fixY * k; pos.x += x; pos.y += y; fixX -= x; fixY -= y; for (const h of hist) { h[1] += x; h[2] += y; } }
    hist.push([t, pos.x, pos.y]); while (hist.length && hist[0][0] < t - 0.5) hist.shift();

    const list = [], at = t - lag - (delay += (Math.max(0.075, Math.min(0.28, late + 0.045)) - delay) * Math.min(1, dt * 2));
    for (const q of snap.pl) {
      const b = buf[q[0]]; if (!b) continue; const p = sample(b, at), g = ghosts[q[0]] = ghosts[q[0]] || { yaw: 0.3 }; turn(g, p.vx, p.vy, t);
      const w = who(q[0]); list.push({ key: q[0], p: w, name: w.name, x: p.x, y: p.y, mv: g.mv, yaw: g.yaw, dead: q[3], em: q[4], shield: q[5], mate: role.pred && role.mates.includes(q[0]) });
    }
    if (mine.yaw === undefined) mine.yaw = 0.3; turn(mine, ix * 200, iy * 200, t);
    if (snap.vent === null) { const look = snap.look ? who(snap.look) : my; list.push({ key: 'eu', p: look, name: snap.look ? look.name + ' (você)' : my.name, x: pos.x, y: pos.y, mv, yaw: mine.yaw, dead: snap.dead, em: snap.em, shield: snap.sd, mate: role.pred, boost: boost && mv }); }
    if (pulse && t - pulse.t > 4.5) pulse = null;
    const jam = jammed();
    W3.game({ pos, list, snap, shut, pulse, tasks: new Set(jam ? [] : role.tasks.filter(k => !k.d).map(k => k.s)), pipes: !snap.dead && (role.pred || (role.job === 'engenheiro' && !snap.job)), seeInk: role.pred || snap.dead, av: id => who(id).av }, dt, t);
    drawArrows(t, jam); W3.adapt(raw, t - movedAt > 0.25);
  }
  requestAnimationFrame(frame);

  // ---- início
  $('title').replaceChildren(...[...'Cardume'].map((c, i) => { const s = el('span', '', c); s.style.animationDelay = i * 0.13 + 's'; return s; }));
  $('name').value = pref.get('cardume-nome');
  { const c = /[?&]sala=([a-z]{4})\b/i.exec(location.search); if (c) { $('codein').value = c[1].toUpperCase(); $('home').classList.add('invited'); $('err').textContent = 'Convite para a sala ' + c[1].toUpperCase() + '. Escreva seu nome e toque em Entrar.'; } }
  $('create').onclick = () => enter('');
  $('joinform').onsubmit = e => { e.preventDefault(); const c = $('codein').value.trim(); if (c.length !== 4) { $('err').textContent = 'O código da sala tem 4 letras.'; return; } enter(c); };
  $('begin').onclick = () => tx({ t: 'begin' });
  $('leave').onclick = () => { tx({ t: 'leave' }); goHome(); };
  const s = store.get();
  if (s) connect({ t: 'join', code: s.code, token: s.token });
}

const CLIENT_RULES = {};
for (const k of ['dashSeconds', 'dashCooldown', 'dashBoost', 'pulseCooldown', 'shieldCooldown', 'examineCooldown', 'ghostCooldown', 'ventCooldown', 'inkSeconds', 'inkCooldown', 'inkRadius', 'disguiseCooldown', 'lockSeconds', 'leakSeconds']) CLIENT_RULES[k] = CFG[k];

const PAGE = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Cardume</title>
<style>
:root{color-scheme:dark;--bg:#04141f;--panel:#0c2a3a;--deep:#071e2b;--line:#2f6074;--ink:#eaf7f7;--dim:#a3c6cd;--amber:#ffd58a;--coral:#ff6b57;--sea:#7fe0c8}
*{box-sizing:border-box}[hidden]{display:none!important}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:16px/1.45 "Trebuchet MS","Segoe UI",sans-serif;-webkit-user-select:none;user-select:none}
h1,h2,h3,p{margin:0}button,input{font:inherit;color:inherit}button{cursor:pointer;touch-action:manipulation}button:disabled{cursor:default}
:focus-visible{outline:3px solid var(--amber);outline-offset:2px}
svg{fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.pic{display:block;flex:none}.person .pic{animation:float 2.6s ease-in-out infinite}.person:nth-child(2n) .pic{animation-delay:-1.1s}.person:nth-child(3n) .pic{animation-delay:-1.9s}@keyframes float{50%{transform:translateY(-5px) rotate(3deg)}}
#gl{position:fixed;z-index:0;inset:0;width:100%;height:100%}
.page{position:relative;z-index:1;min-height:100%;display:grid;place-items:center;padding:24px 16px}
.box{width:min(440px,100%);display:grid;gap:16px;background:rgba(6,30,43,.86);border:2px solid var(--line);border-radius:26px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,.45),inset 0 2px 0 rgba(255,255,255,.08);animation:rise .5s cubic-bezier(.2,1.3,.4,1)}
#home .box{text-align:center}
h1{font-size:clamp(56px,15vw,84px);line-height:1;letter-spacing:-2px;color:var(--amber);font-weight:900;text-shadow:0 3px 0 #b5762a,0 6px 0 #6e4217,0 14px 24px rgba(0,0,0,.5);margin:-4px 0 4px}
h1 span{display:inline-block;animation:bob 2.6s ease-in-out infinite}
.box>p{color:var(--dim)}label{display:grid;gap:6px;text-align:left}
input[type=text]{width:100%;min-width:0;background:var(--deep);border:2px solid var(--line);border-radius:14px;padding:12px 14px}input[type=text]:focus{border-color:var(--amber);outline:0}
.btn{background:linear-gradient(#ffe2a8,#ffc566);color:#2b1a00;border:0;border-radius:14px;padding:13px 20px;font-weight:700;box-shadow:0 4px 0 #a86c1f;transition:transform .08s,box-shadow .08s,filter .15s}
.btn:not(:disabled):hover{filter:brightness(1.08)}.btn:not(:disabled):active{transform:translateY(4px);box-shadow:0 0 0 #a86c1f}
.btn.alt{background:#154459;color:var(--ink);box-shadow:0 4px 0 #082532}.btn:disabled{opacity:.4}.btn.wide{width:100%;padding:20px}
form.join{display:grid;grid-template-columns:1fr auto;gap:10px}#codein{text-transform:uppercase;letter-spacing:4px}#codein::placeholder{letter-spacing:0;text-transform:none}
#err{color:#ffa093;min-height:1.4em}#err:empty{min-height:0;display:none}
.tools{position:absolute;top:14px;right:14px;display:flex;gap:8px;z-index:2}.ib{width:44px;height:44px;padding:9px;border-radius:14px;background:rgba(6,30,43,.85);border:2px solid var(--line);display:grid;place-items:center}.ib:hover{border-color:var(--amber)}.ib svg{width:22px;height:22px;display:block}
#lobby .box{width:min(980px,100%)}
.top{display:flex;justify-content:space-between;align-items:end;gap:18px;flex-wrap:wrap}
#code{font-size:58px;font-weight:900;letter-spacing:10px;line-height:1;color:var(--amber);user-select:text;-webkit-user-select:text}
#urls{display:grid;gap:2px;color:var(--dim);font-size:14px}#urls code{font:700 16px Consolas,monospace;color:var(--sea);user-select:text;-webkit-user-select:text}
.split{display:grid;grid-template-columns:1.25fr 1fr;gap:26px}.split>div{display:grid;gap:14px;align-content:start;min-width:0}.split h3{font-size:16px;color:var(--amber)}
#people{display:grid;grid-template-columns:repeat(auto-fill,minmax(108px,1fr));gap:10px}
.person{position:relative;display:grid;justify-items:center;align-content:center;background:linear-gradient(color-mix(in srgb,var(--c,#2f6074) 34%,#0b2a3a),#0a2331);border:2px solid var(--line);border-radius:18px;padding:12px 6px 10px;min-width:0;animation:rise .4s cubic-bezier(.2,1.4,.4,1)}
.person.me{border-color:var(--amber)}.person b{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.person small{color:var(--dim)}.person.off{opacity:.5}
.person.add{border-style:dashed;background:none;min-height:146px;color:var(--dim)}.person.add:hover{border-color:var(--amber);color:var(--ink)}.plus{font-size:40px;line-height:1}
.kick{position:absolute;top:6px;right:6px;width:28px;height:28px;border-radius:9px;border:0;background:#0a1b27;font-size:18px;line-height:1;padding:0}.kick:hover{background:var(--coral);color:#2a0500}
.avs{display:flex;flex-wrap:wrap;gap:7px}.av{width:52px;height:52px;padding:3px;border-radius:15px;background:var(--deep);border:2px solid var(--line);display:grid;place-items:center;transition:transform .12s}.av:not(:disabled):hover{transform:translateY(-3px)}.av.on{border-color:var(--amber);background:#1b4a5c}.av:disabled{opacity:.22}
#opts{display:grid;gap:8px}.opt{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:14px}.seg{display:flex;background:var(--deep);border-radius:11px;padding:3px}.seg button{border:0;background:none;border-radius:8px;padding:6px 10px;color:var(--dim);white-space:nowrap}.seg button:hover{color:var(--ink)}.seg .on{background:var(--amber);color:#2b1a00;font-weight:700}.seg .on:hover{color:#2b1a00}.seg b{padding:5px 10px}
.go{position:sticky;bottom:0;margin:0 -28px -28px;padding:14px 28px;background:#0a2635;border-top:2px solid var(--line);border-radius:0 0 24px 24px;z-index:1;display:flex;gap:12px;align-items:center;flex-wrap:wrap}.go p{flex:1 1 180px;color:var(--dim)}#begin{padding:15px 32px;font-size:18px}
.row{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}

#game{z-index:1;position:fixed;inset:0;overflow:hidden}#pad{position:absolute;inset:0;touch-action:none}#arrows,#joy{position:absolute;left:0;top:0;pointer-events:none}#arrows i{position:absolute;left:-13px;top:-11px;width:26px;height:22px;clip-path:polygon(100% 50%,0 0,24% 50%,0 100%);will-change:transform}#joy{width:0;height:0}#joy::before{content:"";position:absolute;left:-50px;top:-50px;width:100px;height:100px;border-radius:50%;border:3px solid rgba(255,255,255,.45)}#joy i{position:absolute;left:-22px;top:-22px;width:44px;height:44px;border-radius:50%;background:rgba(255,213,138,.8)}body.cine :is(.hud,.acts,.side,#alert,#toast,#vent,#meet,#map,#mini,#emotes,#arrows){visibility:hidden}#game.sab-leak::before{content:"";position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 0 170px rgba(255,50,50,.7);animation:alarm 1.1s ease-in-out infinite;will-change:opacity}
#game::after{content:"";position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 0 130px rgba(0,8,14,.65)}
#game.sab-jam::after{background:repeating-linear-gradient(0deg,rgba(160,240,255,.05) 0 2px,transparent 2px 5px);animation:flick .16s steps(2) infinite}
.hud{position:absolute;top:12px;left:12px;width:min(280px,56vw);display:grid;gap:8px;pointer-events:none;z-index:1}
.bars,#tasks{background:rgba(6,28,40,.84);border:2px solid rgba(47,96,116,.7);border-radius:16px;padding:10px 12px}
.bars{display:grid;gap:7px}.bar{display:grid;grid-template-columns:66px 1fr 42px;gap:8px;align-items:center;font-size:14px}.bar span:last-child{text-align:right;font-variant-numeric:tabular-nums}
.bar span:nth-child(2){height:14px;background:#04141d;border-radius:8px;overflow:hidden;padding:2px}.bar i{display:block;height:100%;border-radius:6px;transition:width .4s}
#oxbar{background:linear-gradient(90deg,#3aa9dc,#8be4ff,#3aa9dc)}#oxbar.low{background:linear-gradient(90deg,#d9485c,#ff9a85,#d9485c)}#tkbar{background:linear-gradient(90deg,#3fae8f,#a5f3dd,#3fae8f)}
#tasks{font-size:14px;display:grid;gap:5px}#tasks h3{font-size:14px;color:var(--amber)}#tasks small{display:block;color:var(--dim);line-height:1.1;font-size:12px}#tasks .done{opacity:.45;text-decoration:line-through}
.static{height:90px;border-radius:8px;background:repeating-linear-gradient(0deg,#16394a 0 3px,#0a202c 3px 5px,#2c5a6b 5px 6px);animation:static .3s steps(4) infinite}
#ghosttag{justify-self:start;background:rgba(220,246,255,.16);border-radius:10px;padding:4px 12px;font-size:14px;font-weight:700}
#alert{position:absolute;z-index:2;top:14px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:14px;background:#7d1c2c;border:2px solid var(--coral);border-radius:16px;padding:10px 18px;font-weight:700;max-width:min(560px,40vw);animation:pulse 1s ease-in-out infinite}#alert.dark{background:#1c2140;border-color:#8a94e8}#alert.jam{background:#123c46;border-color:#74dcec}#altime{font-size:28px;line-height:1;font-variant-numeric:tabular-nums}#altime:empty{display:none}
.acts{position:absolute;z-index:1;right:16px;bottom:18px;display:grid;grid-template-columns:repeat(4,88px);gap:12px 8px;direction:rtl;pointer-events:none}
.act{direction:ltr;pointer-events:auto;position:relative;border:0;background:none;padding:0;display:grid;justify-items:center;gap:3px;font-size:13px;font-weight:700;line-height:1.1;text-shadow:0 1px 3px #000,0 0 6px #000}
.act svg{width:66px;height:66px;padding:15px;border-radius:50%;color:#2b1a00;background:radial-gradient(circle at 35% 25%,#fff0c9,#ffc25c 70%);border:3px solid #0a1b27;box-shadow:0 0 0 3px var(--amber),0 6px 14px rgba(0,0,0,.45);transition:transform .1s}
.act.red svg{color:#fff;background:radial-gradient(circle at 35% 25%,#ff9d86,#c22f3f 75%);box-shadow:0 0 0 3px var(--coral),0 6px 14px rgba(0,0,0,.45)}.act.job svg{color:#04302b;background:radial-gradient(circle at 35% 25%,#d5fff2,#4fc2a4 75%);box-shadow:0 0 0 3px var(--sea),0 6px 14px rgba(0,0,0,.45)}
.act:not(:disabled):hover svg{transform:scale(1.07)}.act:not(:disabled):active svg{transform:scale(.92)}.act.use:not(:disabled) svg,.act.report:not(:disabled) svg,.act.bite:not(:disabled) svg{animation:ready 1s ease-in-out infinite}
.act:disabled{color:#8fb0b8}.act:disabled svg,.act.red:disabled svg,.act.job:disabled svg{color:#7d9ba4;background:conic-gradient(#0c2431 var(--p,0%),#1d4252 0);box-shadow:0 0 0 3px var(--line)}
.cd{position:absolute;top:0;left:50%;width:66px;margin-left:-33px;line-height:66px;text-align:center;font-size:26px;font-style:normal;color:#fff;font-variant-numeric:tabular-nums}
.act kbd{position:absolute;top:-5px;left:50%;margin-left:16px;font:700 11px Consolas,monospace;background:#0a1b27;border:1px solid var(--line);border-radius:6px;padding:2px 5px;color:var(--ink);text-shadow:none}.act.use kbd{left:auto;right:0;margin:0}.invited #err{color:var(--amber)}
.lbl{max-width:88px;text-align:center}
@media(pointer:coarse){.act kbd,#vent kbd{display:none}}
.side{position:absolute;z-index:1;top:12px;right:14px;display:flex;gap:8px}
#emotes{position:absolute;z-index:2;top:64px;right:14px;display:none;grid-template-columns:repeat(3,1fr);gap:4px;background:rgba(6,28,40,.94);border:2px solid var(--line);border-radius:16px;padding:6px}#emotes.open{display:grid;animation:rise .2s}#emotes button{font-size:24px;width:48px;height:46px;border:0;border-radius:10px;background:none;padding:0}#emotes button:hover{background:#1b4a5c}
#toast{position:absolute;z-index:3;top:88px;left:50%;transform:translateX(-50%);background:var(--coral);color:#2a0500;font-weight:700;padding:11px 20px;border-radius:14px;text-align:center;max-width:min(520px,90vw);box-shadow:0 8px 24px rgba(0,0,0,.4);animation:drop .35s cubic-bezier(.2,1.5,.4,1)}#toast.good{background:var(--sea);color:#04302b}
#vent{position:absolute;z-index:2;left:50%;top:62%;transform:translateX(-50%);display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center;background:rgba(6,28,40,.92);border:2px solid var(--line);border-radius:18px;padding:12px 16px}#vent p{font-weight:700}#vent kbd{font:700 12px Consolas,monospace;margin-left:8px;opacity:.7}
.overlay{position:absolute;inset:0;display:grid;align-content:start;justify-items:center;gap:14px;text-align:center;padding:52vh 24px 24px;white-space:pre-line;z-index:7;overflow:auto}
.overlay h2{font-size:clamp(32px,6.4vw,64px);line-height:1.05;text-wrap:balance;font-weight:900;text-shadow:0 4px 0 rgba(0,0,0,.35),0 10px 30px rgba(0,0,0,.5);animation:zoom .6s cubic-bezier(.2,1.4,.4,1)}.overlay.good h2{color:var(--sea)}.overlay.bad h2{color:#ff8d7c}.overlay p{max-width:56ch;color:#d5eaec;font-size:18px;text-shadow:0 1px 6px rgba(0,0,0,.7)}
.overlay.slam{padding-top:58vh}#end{padding-top:34vh}#e0{font-size:20px;font-weight:700;color:var(--amber)}
#b3{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;max-width:900px}.ballot{display:flex;align-items:center;gap:8px;background:rgba(4,20,31,.8);border:2px solid var(--c,var(--line));border-radius:14px;padding:5px 12px;animation:rise .3s}.ballot span{display:flex;flex-wrap:wrap}.ballot span .pic{margin-left:-6px}.ballot span .pic:first-child{margin-left:0}#invite{margin-top:10px;padding:8px 16px;font-size:16px}.invited #joinform .btn{background:var(--amber);color:#2a1a00}#e3{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;max-width:900px}.stat{display:grid;grid-template-columns:auto 1fr;column-gap:8px;align-items:center;text-align:left;background:rgba(4,20,31,.75);border:2px solid var(--line);border-radius:14px;padding:5px 14px 5px 6px}.stat .pic{grid-row:span 2}.stat b,.stat small{line-height:1.2}.stat small{color:var(--dim)}.stat.pred{border-color:var(--coral)}.stat.out b{text-decoration:line-through;opacity:.7}
.modal{position:absolute;inset:0;display:grid;grid-template-rows:minmax(0,1fr);place-items:center;padding:14px;background:rgba(3,16,25,.62);z-index:4}#help{position:fixed;z-index:9}
.card-in{position:relative;width:min(500px,100%);max-height:100%;overflow:auto;background:linear-gradient(#113a4d,#0a2635);border:2px solid var(--line);border-radius:24px;padding:20px;display:grid;gap:14px;box-shadow:0 24px 60px rgba(0,0,0,.5),inset 0 2px 0 rgba(255,255,255,.1);animation:rise .3s cubic-bezier(.2,1.4,.4,1)}
.head{display:flex;justify-content:space-between;align-items:center;gap:12px}.head h2{font-size:22px;line-height:1.2}#ghelp{color:var(--dim);min-height:2.9em}#gbody{display:grid;gap:16px}
#gdone{position:absolute;inset:0;display:grid;place-items:center;background:rgba(6,40,44,.72);font-size:110px;color:var(--sea);border-radius:22px;z-index:5;pointer-events:none}#gdone span{animation:zoom .4s cubic-bezier(.2,1.6,.4,1)}
.x{background:#154459;border:0;border-radius:11px;padding:8px 14px}.x:hover{background:#1f5a73}
.field{position:relative;height:270px;background:linear-gradient(#15657c,#0a3344 70%,#3d3a2b);border:3px solid #07202d;border-radius:18px;overflow:hidden}.thing{position:absolute;background:none;border:0;font-size:36px;padding:6px;line-height:1}
.sway{animation:sway 2s ease-in-out infinite;transform-origin:50% 90%}.yank{animation:yank .3s forwards}.heart{animation:yank .9s forwards}.hole{animation:spurt .3s infinite}.patched{animation:zoom .25s}
.wave{width:100%;background:var(--deep);border:3px solid #07202d;border-radius:18px}.slide{display:grid;grid-template-columns:100px 1fr;align-items:center}.slide input{accent-color:var(--amber);height:34px;width:100%}
.big{font-size:60px;text-align:center;line-height:1.3;font-variant-numeric:tabular-nums}.big.drop{animation:drop .25s}
.jar{position:relative;height:190px;width:190px;margin:auto;border:4px solid #a9cbd3;border-top:0;border-radius:6px 6px 40px 40px;overflow:hidden;background:rgba(4,20,31,.6);display:grid;place-items:center}.jar i{position:absolute;left:0;right:0;bottom:0;background:linear-gradient(#ff9ecb,#a14fc0);transition:height .3s}.jar u{position:absolute;left:0;right:0;border-top:3px dashed var(--amber)}.jar .big{position:relative;font-size:26px;font-weight:700;text-shadow:0 2px 6px #000}
.meter,.prog{position:relative;height:54px;background:var(--deep);border:3px solid #07202d;border-radius:14px;overflow:hidden}.prog{height:18px;border-radius:10px}.prog i{display:block;height:100%;width:0;background:linear-gradient(90deg,#3fae8f,#a5f3dd)}
.zone{position:absolute;top:0;bottom:0;background:#2f9e77;transition:left .2s}.zone.hit{background:#5fe0ae}.needle{position:absolute;top:0;bottom:0;width:7px;border-radius:4px;background:var(--amber);box-shadow:0 0 12px var(--amber)}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:9px}.card{height:86px;font-size:36px;background:repeating-linear-gradient(45deg,#9a6d40 0 12px,#8b6038 12px 24px);border:3px solid #3b2714;border-radius:13px;padding:0;transition:transform .2s}.card:hover{transform:translateY(-2px)}.card.up{background:#1d566c;border-color:var(--line);transform:rotateY(360deg)}.card.ok{border-color:var(--sea);opacity:.65}
.wires{position:relative;height:270px;background:var(--deep);border:3px solid #07202d;border-radius:18px}.wires svg{position:absolute;inset:0;width:100%;height:100%}.wires path{fill:none;stroke-width:9px;vector-effect:non-scaling-stroke;stroke-linecap:round}.plug{position:absolute;width:64px;height:18%;border:3px solid #07202d;border-radius:10px;color:#0a1b27;font-size:20px;line-height:1;padding:0}.plug.l{left:10px}.plug.r{right:10px}.plug.on{box-shadow:0 0 0 4px #fff}
.simon{display:grid;grid-template-columns:1fr 1fr;gap:12px;width:min(300px,100%);margin:auto}.pad{height:112px;border:4px solid #07202d;opacity:.5;transition:opacity .1s,transform .1s;border-radius:16px}.p0{background:#ff6b57;border-top-left-radius:80px}.p1{background:#ffd58a;border-top-right-radius:80px}.p2{background:#7fe0c8;border-bottom-left-radius:80px}.p3{background:#4f9dff;border-bottom-right-radius:80px}.pad.lit{opacity:1;transform:scale(1.05);box-shadow:0 0 26px rgba(255,255,255,.5)}
.grime{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab}.wheel{font-size:110px;line-height:1.15;text-align:center;transition:transform .15s,filter .2s}
#map{background:rgba(3,16,25,.3);pointer-events:none;place-items:center}#map .card-in{width:min(780px,100%);pointer-events:auto;background:rgba(9,38,53,.95);gap:10px}#mapsvg{width:100%;max-height:52vh;display:block;overflow:visible}#maphint,#mapcd{color:var(--dim);font-size:14px}#mapcd{font-variant-numeric:tabular-nums}#mapcd:empty{display:none}
#mapsvg .hl{fill:#2d5364;stroke:none}#mapsvg .rm rect{fill:color-mix(in srgb,var(--c) 80%,#06202c);stroke:#7fa9b5;stroke-width:9}#mapsvg text{fill:var(--ink);stroke:none;font-size:54px;font-weight:700;text-anchor:middle}#mapsvg.pred .rm{cursor:pointer}#mapsvg.pred .rm:hover rect{stroke:var(--coral);stroke-width:16}#mapsvg.wait .rm{opacity:.7}#mapsvg .rm.lock rect{stroke:var(--coral);stroke-width:22;stroke-dasharray:40 24}
#mapsvg #mapdots{pointer-events:none}#mapsvg .tk{fill:var(--amber);stroke:#0a1b27;stroke-width:8}#mapsvg .fx{fill:var(--coral);stroke:#fff;stroke-width:8;animation:blink .6s infinite alternate}#mapsvg .me{stroke:#fff;stroke-width:12}#mapsvg .vt{fill:#0a1b27;stroke:#ff8a7a;stroke-width:8}
#sabs{display:grid;grid-template-columns:repeat(3,1fr);gap:9px}.sab{display:flex;gap:10px;align-items:center;text-align:left;background:linear-gradient(#a8303f,#6f1a2b);border:0;border-radius:15px;padding:10px 12px;box-shadow:0 4px 0 #3d0d18}.sab svg{width:34px;height:34px;flex:none}.sab b{display:block}.sab small{display:block;line-height:1.2;color:#ffd9d2}.sab:disabled{filter:grayscale(.8) brightness(.7)}.sab:not(:disabled):hover{filter:brightness(1.15)}
.talk{width:min(980px,100%);height:min(680px,100%);background:linear-gradient(#113a4d,#0a2635);border:2px solid var(--line);border-radius:26px;padding:18px;display:grid;grid-template-rows:auto auto minmax(0,1fr);gap:12px;box-shadow:0 24px 60px rgba(0,0,0,.5);animation:rise .35s cubic-bezier(.2,1.3,.4,1)}
.talk .cols{display:grid;grid-template-columns:1.15fr 1fr;grid-template-rows:minmax(0,1fr);gap:16px;min-height:0}#votes{display:grid;grid-template-columns:1fr 1fr;gap:9px;align-content:start;overflow:auto;padding:3px}
.vote{display:flex;align-items:center;gap:8px;background:linear-gradient(90deg,color-mix(in srgb,var(--c,#2f6074) 36%,#0a2331),#0a2331 70%);border:2px solid var(--line);border-radius:15px;padding:7px 10px;text-align:left;min-width:0;transition:transform .1s}.vote b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}.vote small{color:var(--dim);white-space:nowrap}
.vote:not(:disabled):hover{border-color:var(--amber);transform:translateY(-2px)}.vote.mine{border-color:var(--amber);box-shadow:0 0 0 2px var(--amber)}.vote.done small{color:var(--sea)}.vote.out{opacity:.42}.vote.skip{grid-column:1/-1;justify-content:center;font-weight:700;background:#0a2331;padding:12px}
#mTime{font-size:34px;font-weight:900;color:var(--amber);font-variant-numeric:tabular-nums}#mTime.low{color:var(--coral);animation:pulse .6s infinite}#mBy{color:var(--dim)}.mb{height:7px;border-radius:5px;background:var(--deep);overflow:hidden}#mbar{display:block;height:100%;background:var(--amber);transition:width .3s linear}
.chatbox{display:grid;grid-template-rows:minmax(0,1fr) auto auto;min-width:0;gap:8px;min-height:0}#chat{min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#3f7f96 transparent;background:rgba(4,20,31,.6);border-radius:16px;padding:12px;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text}
.msg{display:flex;gap:7px;align-items:end;margin-bottom:8px;animation:rise .2s}.msg>div{background:#174a5e;border-radius:14px 14px 14px 4px;padding:6px 12px;min-width:0}.msg b{display:block;font-size:13px;line-height:1.2}.msg.me{flex-direction:row-reverse}.msg.me>div{background:#28657c;border-radius:14px 14px 4px 14px}.msg.ghost{opacity:.6;font-style:italic}
#quick{display:flex;gap:6px;flex-wrap:wrap}#quick button{border:2px solid var(--line);background:none;border-radius:12px;padding:4px 11px;font-size:14px}#quick button:hover{border-color:var(--amber)}
#chatform{display:grid;grid-template-columns:1fr auto;gap:8px;min-width:0}
#help .card-in{width:min(680px,100%)}#help ul{margin:0;padding-left:20px;display:grid;gap:5px;color:var(--dim)}#help b{color:var(--ink)}#help h3{color:var(--amber);font-size:17px}
#net{position:fixed;top:0;left:0;right:0;background:var(--coral);color:#2a0500;text-align:center;font-weight:700;padding:6px;z-index:10}
@keyframes rise{from{opacity:0;transform:translateY(18px) scale(.97)}}@keyframes drop{from{opacity:0;translate:0 -24px}}@keyframes zoom{from{opacity:0;transform:scale(1.7)}}@keyframes bob{50%{transform:translateY(-9px) rotate(3deg)}}
@keyframes pulse{50%{filter:brightness(1.35)}}@keyframes ready{50%{transform:scale(1.09)}}@keyframes blink{to{opacity:.35}}@keyframes flick{50%{opacity:.6}}@keyframes static{to{background-position:0 23px}}
@keyframes alarm{from,to{opacity:0}50%{opacity:1}}@keyframes sway{50%{transform:rotate(9deg)}}@keyframes yank{to{opacity:0;transform:translateY(-70px) rotate(25deg)}}@keyframes spurt{50%{transform:scale(1.18)}}
@media(max-width:900px){#alert{top:auto;bottom:calc(50% + 74px);max-width:90vw;width:max-content;font-size:14px;padding:7px 14px}.acts{grid-template-columns:repeat(4,68px);right:10px;gap:9px 4px}.act svg{width:54px;height:54px;padding:12px}.cd{width:54px;margin-left:-27px;line-height:54px;font-size:21px}.act{font-size:12px}.lbl{max-width:68px}}
@media(max-width:700px){.split{grid-template-columns:1fr}.box{padding:20px}.go{margin:0 -20px -20px;padding:12px 20px;gap:8px}.go p{flex-basis:100%;font-size:14px}.go .btn{flex:1;padding:12px 8px!important;font-size:16px!important}#lobby{padding-top:70px}#people{grid-template-columns:repeat(3,1fr)}.person.add{min-height:0}#e3{display:grid;grid-template-columns:1fr 1fr;width:100%}.stat{font-size:13px;padding:3px 6px 3px 3px;column-gap:4px}.stat b{overflow:hidden;text-overflow:ellipsis}.vote:not(.done):not(.out) small{display:none}.talk{padding:12px}.talk .cols{grid-template-columns:1fr;grid-template-rows:minmax(0,1.15fr) minmax(0,1fr)}.vote{padding:4px 7px}.vote small{font-size:12px}#tasks small{display:none}#tasks{font-size:13px}.hud{width:min(220px,52vw)}.bar{grid-template-columns:1fr 38px;font-size:12px}.bar span:first-child{display:none}#sabs{grid-template-columns:1fr}.sab small{display:none}.side .bhelp{display:none}#code{font-size:46px}.av{width:52px;height:52px}#quick button{font-size:13px;padding:3px 9px}}
@media(max-height:520px){.talk{padding:10px 14px;gap:7px}.head h2{font-size:18px}#mBy{font-size:13px}#mTime{font-size:24px}#quick{display:none}.vote{padding:2px 8px}.vote.skip{padding:7px}.card-in{padding:12px;gap:8px}#ghelp{min-height:0}#tasks small{display:none}#tasks{font-size:12px;gap:2px}.overlay{padding-top:46vh}}
@media(prefers-reduced-motion:reduce){*,*::after{animation-duration:.01s!important;animation-iteration-count:1!important}}
</style></head><body>
<div id="net" hidden>Conexão caiu. Tentando voltar...</div>
<canvas id="gl"></canvas>
<main id="home" class="page"><div class="tools"><button class="ib bmute"></button></div><div class="box">
  <h1 id="title" aria-label="Cardume">Cardume</h1>
  <p>Uma estação no fundo do mar, oxigênio acabando e um predador disfarçado no grupo.</p>
  <label>Seu nome<input id="name" type="text" maxlength="14" autocomplete="off"></label>
  <button id="create" class="btn">Criar sala</button>
  <form id="joinform" class="join"><input id="codein" type="text" maxlength="4" placeholder="Código da sala" aria-label="Código da sala" autocomplete="off"><button class="btn alt">Entrar</button></form>
  <div id="err" role="alert"></div>
  <button class="btn alt" onclick="document.getElementById('help').hidden=false">Como jogar</button>
</div></main>
<main id="lobby" class="page" hidden><div class="tools"><button class="ib bhelp" aria-label="Como jogar"></button><button class="ib bmute"></button></div><div class="box">
  <div class="top"><div><p>Código da sala</p><div id="code"></div><button id="invite" class="btn alt">Copiar convite</button></div><div id="urls"></div></div>
  <div class="split"><div><h3 id="count"></h3><div id="people"></div></div>
  <div><h3>Seu bicho</h3><div id="avatars" class="avs"></div><h3>Chapéu</h3><div id="hats" class="avs"></div><h3>Regras da partida</h3><div id="opts"></div></div></div>
  <div class="go"><p id="wait"></p><button id="leave" class="btn alt">Sair da sala</button><button id="begin" class="btn">Começar partida</button></div>
</div></main>
<main id="game" hidden><div id="pad"></div><div id="arrows"></div><div id="joy" hidden><i></i></div>
  <div class="hud"><div class="bars"><div class="bar"><span>Oxigênio</span><span><i id="oxbar"></i></span><span id="oxn"></span></div>
  <div class="bar"><span>Tarefas</span><span><i id="tkbar"></i></span><span id="tkn"></span></div></div><div id="ghosttag" hidden>Você é um fantasma</div><div id="tasks"></div></div>
  <div id="alert" hidden><span id="altext"></span><span id="altime"></span></div>
  <div class="side"><button id="bemote" class="ib" aria-label="Reações"></button><button id="bmap" class="ib" aria-label="Mapa"></button><button class="ib bhelp" aria-label="Como jogar"></button><button class="ib bmute"></button></div><div id="emotes"></div>
  <div id="acts" class="acts"></div>
  <div id="vent" hidden></div>
  <div id="toast" hidden></div>
  <div id="map" class="modal" hidden><div class="card-in"><div class="head"><h2 id="maptitle"></h2><button id="mapclose" class="x">Fechar</button></div><p id="maphint"></p><svg id="mapsvg" viewBox="80 60 2240 1400"></svg><div id="sabs"></div><p id="mapcd"></p></div></div>
  <div id="mini" class="modal" hidden><div class="card-in"><div class="head"><h2 id="gtitle"></h2><button id="gclose" class="x">Fechar</button></div><p id="ghelp"></p><div id="gbody"></div><div id="gdone" hidden><span>✔</span></div></div></div>
  <div id="meet" class="modal" hidden><div class="talk"><div class="head"><div><h2 id="mTitle"></h2><p id="mBy"></p></div><div id="mTime"></div></div><div class="mb"><i id="mbar"></i></div>
    <div class="cols"><div id="votes"></div><div class="chatbox"><div id="chat"></div><div id="quick"></div><form id="chatform"><input id="say" type="text" maxlength="160" placeholder="Quem foi?" aria-label="Mensagem" autocomplete="off"><button class="btn">Enviar</button></form></div></div></div></div>
  <div id="banner" class="overlay" hidden><h2 id="b1"></h2><p id="b2"></p><div id="b3"></div></div>
  <div id="end" class="overlay" hidden><p id="e0"></p><h2 id="e1"></h2><p id="e2"></p><div id="e3"></div><p id="e5"></p><button id="again" class="btn">Jogar de novo</button><p id="e4">Esperando o anfitrião abrir a próxima.</p></div>
</main>
<div id="help" class="modal" hidden><div class="card-in"><div class="head"><h2>Como jogar</h2><button id="hclose" class="x">Fechar</button></div>
  <h3>Cardume</h3><ul><li>Termine todas as tarefas ou descubra os predadores nas reuniões.</li><li>Achou uma concha? Alguém foi mordido: <b>reporte</b>.</li><li>Cada tarefa devolve oxigênio. Se ele acabar, o predador vence.</li><li><b>Vigia</b> vê todos pelo sonar, <b>Médico</b> protege de uma mordida, <b>Detetive</b> examina conchas e <b>Engenheiro</b> usa os tubos.</li><li>Virou fantasma? Termine suas tarefas e <b>sopre uma bolha</b> em quem estiver perto para protegê-lo.</li></ul>
  <h3>Predador</h3><ul><li><b>Morda</b> quem estiver sozinho e fuja pelos <b>tubos</b>.</li><li><b>Sabote</b>: apagão, vazamento, interferência ou portas trancadas.</li><li>Solte <b>tinta</b> para ninguém enxergar em volta, ou use o <b>disfarce</b> para parecer outro jogador.</li><li>Descobriram você? Se restar um parceiro, continue <b>sabotando</b> como fantasma.</li></ul>
  <h3>Teclas</h3><ul><li><b>WASD</b> ou setas nadam, <b>E</b> dá um impulso, <b>Espaço</b> usa, <b>R</b> reporta, <b>G</b> usa a função.</li><li><b>Q</b> morde, <b>F</b> sabota, <b>C</b> tinta, <b>V</b> disfarce.</li><li><b>M</b> abre o mapa e <b>1 a 6</b> mostram reações. No celular, arraste o dedo para nadar.</li></ul></div></div>
<script src="/three.min.js?v=${VISUAL['/three.min.js'].v}"></script>
<script src="/mundo3d.js?v=${VISUAL['/mundo3d.js'].v}"></script>
<script>
const MAP=${JSON.stringify(MAP)},DOORS=${JSON.stringify(DOORS)},OPTS=${JSON.stringify(OPTS)},RULES=${JSON.stringify(CLIENT_RULES)};
${isFloor}
${inDoor}
${canStand}
${swim}
try{(${client})();}catch(e){console.error(e);document.getElementById('err').textContent=/webgl/i.test(e)?'Seu navegador está sem aceleração 3D (WebGL). Ative nas configurações ou use outro navegador.':'Erro ao abrir o jogo: '+e.message;}
</script></body></html>`;

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  CARDUME no ar!\n\n  Neste PC:       http://localhost:' + PORT);
  for (const u of lanUrls()) console.log('  Mesma rede:     ' + u);
  console.log('\n  Para parar: Ctrl + C\n');
});
