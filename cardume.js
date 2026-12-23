// CARDUME - jogo de dedução social em tempo real, para 4 a 10 jogadores (com bots para completar a sala).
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
};
const JOBS = ['vigia', 'medico', 'detetive', 'engenheiro'];

// ---------------------------------------------------------------- mapa
const MAP = {
  w: 2400, h: 1520, r: 22,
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
    dark: [{ g: 'crank', n: 'Religar a luz', x: 170, y: 690 }],
    leak: [{ g: 'patch', n: 'Vedar os furos', x: 540, y: 1180 }, { g: 'patch', n: 'Vedar os furos', x: 1860, y: 1190 }],
    jam: [{ g: 'tune', n: 'Limpar a interferência', x: 880, y: 140 }],
  },
  // tubos: só levam a outros do mesmo grupo
  vents: [
    { x: 500, y: 370, g: 0, at: 'Corais' }, { x: 160, y: 890, g: 0, at: 'Gerador' }, { x: 520, y: 1380, g: 0, at: 'Comporta' },
    { x: 870, y: 330, g: 1, at: 'Sonar' }, { x: 1400, y: 890, g: 1, at: 'Domo' }, { x: 1320, y: 1390, g: 1, at: 'Depósito' },
    { x: 1810, y: 390, g: 2, at: 'Laboratório' }, { x: 1910, y: 890, g: 2, at: 'Cozinha' }, { x: 1840, y: 1380, g: 2, at: 'Aquário' },
  ],
  stations: [
    { g: 'trim', n: 'Arrancar algas invasoras', at: 'Jardim de Corais', x: 220, y: 170 },
    { g: 'tune', n: 'Sintonizar o sonar', at: 'Sonar', x: 1140, y: 140 },
    { g: 'mix', n: 'Misturar o reagente', at: 'Laboratório', x: 2170, y: 170 },
    { g: 'hold', n: 'Estabilizar a pressão', at: 'Gerador', x: 430, y: 880 },
    { g: 'sort', n: 'Separar algas do lixo', at: 'Cozinha de Algas', x: 2210, y: 690 },
    { g: 'timing', n: 'Travar a comporta', at: 'Comporta', x: 220, y: 1350 },
    { g: 'pairs', n: 'Organizar as caixas', at: 'Depósito', x: 1000, y: 1375 },
    { g: 'feed', n: 'Alimentar os peixes', at: 'Aquário', x: 2180, y: 1360 },
    { g: 'wires', n: 'Ligar os cabos', at: 'Depósito', x: 1310, y: 1215 },
    { g: 'simon', n: 'Repetir o canto da baleia', at: 'Domo Central', x: 1010, y: 665 },
    { g: 'wipe', n: 'Limpar o vidro', at: 'Aquário', x: 2210, y: 1190 },
  ],
};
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
function canStand(x, y) {
  const r = MAP.r;
  return isFloor(x - r, y - r) && isFloor(x + r, y - r) && isFloor(x - r, y + r) && isFloor(x + r, y + r);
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
  if (ok(nx, p.y)) p.x = nx;
  if (ok(p.x, ny)) p.y = ny;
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
    players: r.players.map(p => ({ id: p.id, name: p.name, av: p.av, hat: p.hat, bot: p.bot, on: p.bot || !!p.ws, gone: p.gone })),
  });
}

function sendRole(r, p) {
  send(p, {
    t: 'start', pred: p.pred, job: p.job, tasks: p.tasks, dead: p.dead, speed: r.opt.speed, n: r.players.filter(q => q.pred).length,
    mates: p.pred ? r.players.filter(q => q.pred).map(q => q.id) : [],
  });
}

// quanto menos presas por predador, mais tempo o bot espera para caçar
function appetite(r) {
  const l = living(r), n = l.filter(p => p.pred).length || 1;
  return Math.random() * BOT.patience * Math.max(0, 4 - (l.length - n) / n);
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
    p.goal = null; p.path = []; p.repAt = 0; p.helps = null; p.hungry = t + CFG.firstBite + appetite(r);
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
    p.pred = i < n; p.dead = false; p.gone = false; p.bell = 1; p.sus = null; p.bites = 0;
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
  r.last = {
    t: 'end', side, why, preds: r.players.filter(p => p.pred).map(p => p.id),
    stats: r.players.map(p => [p.id, p.pred ? p.bites : p.tasks.filter(k => k.d).length, p.dead ? 1 : 0, p.job]),
  };
  all(r, r.last);
  pushRoom(r);
  return true;
}

function meetMsg(r) {
  return {
    t: 'meet', by: r.meet.by, found: r.meet.found, at: r.meet.at, left: Math.max(0, r.until - now()), total: r.opt.meet,
    dead: r.players.filter(p => p.dead || p.gone).map(p => p.id),
    voted: r.players.filter(p => p.vote !== null).map(p => p.id),
  };
}

function callMeeting(r, by, found) {
  const place = MAP.rooms.find(a => by.x >= a.x && by.x <= a.x + a.w && by.y >= a.y && by.y <= a.y + a.h);
  const t = now();
  r.phase = 'meet'; calm(r);
  r.until = t + r.opt.meet; r.accuse = {};
  r.meet = { by: by.id, found, at: found ? (place ? place.n : 'um corredor') : null };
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
  const top = Object.entries(count).sort((a, b) => b[1] - a[1]);
  let out = null;
  if (top.length && top[0][0] !== 'skip' && (!top[1] || top[1][1] < top[0][1])) out = r.players.find(p => p.id === top[0][0]);
  if (out) out.dead = true;
  for (const p of r.players) if (out && p.sus === out.id) p.sus = null;
  r.phase = 'result'; r.until = now() + CFG.resultSeconds;
  all(r, {
    t: 'result', out: out ? out.id : null, pred: out && r.opt.reveal ? out.pred : null, count,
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
  if (['play', 'meet', 'result'].includes(r.phase)) {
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
  v.dead = true; p.biteAt = t + r.opt.bite; p.bites++;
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
  if (!p.pred || p.dead || r.sab || t < r.sabAt || !Object.prototype.hasOwnProperty.call(MAP.fix, k)) return;
  r.sab = { k, until: k === 'leak' ? t + CFG.leakSeconds : 0, fix: MAP.fix[k].map(() => false) };
  for (const b of r.players) if (b.bot) b.helps = Math.random() < (k === 'leak' ? 0.9 : 0.5) ? crypto.randomInt(MAP.fix[k].length) : null;
}
function doFix(r, p, i) {
  if (!r.sab || p.dead || p.vent !== null || !(i in r.sab.fix) || r.sab.fix[i]) return;
  const f = MAP.fix[r.sab.k][i];
  if (!near(p, f.x, f.y, 130)) return;
  r.sab.fix[i] = true;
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
function say(r, p, text) {
  const ghost = p.dead && r.phase !== 'end' && r.phase !== 'lobby';
  for (const q of r.players) if (!ghost || q.dead) send(q, { t: 'chat', id: p.id, m: text, ghost });
  if (r.phase === 'meet' && !ghost) {
    const low = text.toLowerCase();
    for (const q of living(r)) if (q !== p && low.includes(q.name.toLowerCase())) r.accuse[q.id] = (r.accuse[q.id] || 0) + 1;
  }
}

// ---------------------------------------------------------------- bots
const BOT_NAMES = ['Bolota', 'Marujo', 'Tainha', 'Pipoca', 'Lambari', 'Espuma', 'Sardinha', 'Maresia', 'Conchita', 'Garoupa'];
// calibragem dos bots: tempo em cada tarefa, paciência do predador (maior = caça menos) e chance de desconfiar de quem estava perto
const BOT = { work: 7, workVar: 8, patience: 28, guess: 0.6 };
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
function botPlay(r, b, t) {
  const shut = shutDoors(r);
  if (b.vent !== null) { if (Math.random() < 0.03) useVent(r, b, -1); return; }
  if (!b.dead) {
    const s = r.shells.find(q => sees(r, b, q, shut));
    if (s && !(b.pred && t - s.t < 12)) {
      if (!b.repAt) b.repAt = t + 0.7 + Math.random() * 1.3;
      if (t > b.repAt) {
        if (near(b, s.x, s.y, 110)) {
          // sem testemunho, desconfia de quem estava por perto
          const close = living(r).filter(q => q !== b && !(b.pred && q.pred) && near(q, s.x, s.y, 420) && sees(r, b, q, shut));
          if (!b.sus && close.length && Math.random() < BOT.guess) b.sus = pick(close).id;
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
        goTo(b, 'hunt' + v.id + Math.floor(t * 2.5), v.x, v.y); follow(b, t, 0); return;
      }
      if (t > r.sabAt && !r.sab && Math.random() < 0.002) startSab(r, b, pick(['dark', 'dark', 'leak', 'jam']));
      if (t > r.lockAt && seen.length === 1 && Math.random() < 0.004) lockRoom(r, b, MAP.rooms.findIndex(a => b.x > a.x && b.x < a.x + a.w && b.y > a.y && b.y < a.y + a.h));
      if (t > b.disgAt && !seen.length && Math.random() < 0.002) disguise(r, b);
    } else if (b.job === 'medico' && t > b.jobAt && Math.random() < 0.004) ability(r, b);
    if (r.sab && b.helps !== null && !r.sab.fix[b.helps] && !b.pred) {
      const f = MAP.fix[r.sab.k][b.helps];
      goTo(b, 'fix' + b.helps, f.x, f.y);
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
  if (b.sayAt && t > b.sayAt) {
    b.sayAt = 0;
    const at = pick(MAP.rooms).n, others = living(r).filter(q => q !== b && !(b.pred && q.pred));
    if (b.sus) say(r, b, pick(['Eu desconfio de ', 'Pra mim foi ', 'Estava bem perto da concha: ']) + name(b.sus) + '!');
    else if (b.pred && others.length && Math.random() < 0.45) say(r, b, pick(['Achei estranho o jeito de ', 'Fiquem de olho em ']) + pick(others).name);
    else if (Math.random() < 0.7) say(r, b, pick(['Não vi nada.', 'Eu estava em: ' + at, 'Alguém viu alguma coisa?', 'Melhor pular sem prova.', 'Quem estava sozinho?', 'Glub glub.']));
  }
  if (t > b.voteAt) {
    const heard = Object.entries(r.accuse).filter(([id]) => id !== b.id && alive(id) && !(b.pred && r.players.find(p => p.id === id).pred)).sort((a, c) => c[1] - a[1])[0];
    const others = living(r).filter(q => q !== b && !(b.pred && q.pred));
    if (b.sus) b.vote = b.sus;
    else if (heard && Math.random() < (b.pred ? 0.8 : 0.6)) b.vote = heard[0];
    else b.vote = others.length && Math.random() < 0.15 ? pick(others).id : 'skip';
    all(r, { t: 'voted', id: b.id });
    maybeCloseVote(r);
  }
}

// ---------------------------------------------------------------- laço do jogo
let lastTick = now();
setInterval(() => {
  const t = now(), dt = Math.min(0.1, t - lastTick);
  lastTick = t;
  for (const r of [...rooms.values()]) {
    for (const p of r.players.slice()) {
      if (!p.ws && !p.bot && !p.gone && t - p.lostAt > (r.phase === 'lobby' || r.phase === 'end' ? 8 : 30)) dropPlayer(r, p);
    }
    if (r.phase === 'play') {
      r.locks = r.locks.filter(k => k.until > t);
      r.inks = r.inks.filter(k => k.until > t);
      for (const p of r.players) {
        if (p.bot && !p.gone && r.phase === 'play') botPlay(r, p, t);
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
      snapshot(r, t);
    } else if (r.phase === 'meet') {
      for (const p of r.players) if (p.bot && r.phase === 'meet') botMeet(r, p, t);
      if (r.phase === 'meet' && t > r.until) closeVote(r);
    } else if (r.phase === 'result' && t > r.until) {
      beginRound(r);
      if (!checkWin(r)) all(r, { t: 'round' });
    }
  }
}, 33);

function snapshot(r, t) {
  const [done, total] = progress(r), shut = shutDoors(r), left = at => Math.ceil(Math.max(0, at - t));
  const jam = !!r.sab && r.sab.k === 'jam';
  for (const p of r.players) {
    if (!p.ws) continue;
    const vis = visionOf(r, p), insider = p.dead || p.pred;
    const m = {
      t: 's', me: [Math.round(p.x), Math.round(p.y)], dead: p.dead, vis: p.dead ? 0 : vis,
      // disfarçado aparece com o id de outro jogador + "~"
      pl: r.players.filter(q => q !== p && !q.gone && (!q.dead || p.dead) && (q.vent === null || p.dead) && sees(r, p, q, shut))
        .map(q => [q.disg && !insider ? q.disg.id + '~' : q.id, Math.round(q.x), Math.round(q.y), q.dead ? 1 : 0,
          q.emote && q.emote.until > t ? q.emote.i : -1, q.shield > t && p.job === 'medico' ? 1 : 0]),
      sh: r.shells.filter(s => sees(r, p, s, shut)).map(s => [s.id, s.x, s.y]),
      ox: Math.max(0, Math.round(r.oxygen * 10) / 10), tk: jam && !p.dead && !p.pred ? null : [done, total],
      sab: r.sab ? { k: r.sab.k, left: r.sab.until ? left(r.sab.until) : 0, fix: r.sab.fix } : null,
      lk: r.locks.map(k => k.r), ink: r.inks.map(k => [k.x, k.y, Math.round((k.until - t) * 10) / 10]),
      bell: p.bell ? left(r.roundAt + CFG.bellCooldown) : -1,
      dash: left(p.dashAt), job: left(p.jobAt), vent: p.vent, em: p.emote && p.emote.until > t ? p.emote.i : -1, sd: p.shield > t ? 1 : 0,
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
    job: null, vent: null, disg: null, emote: null, shield: 0, path: [], goal: null, bites: 0,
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
    if (r.phase !== 'lobby') return fail('A partida já começou. Espere a próxima rodada.');
    const same = r.players.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (same && !same.bot) return fail('Já tem alguém com esse nome na sala.');
    // gente de verdade tem prioridade sobre bot
    const spare = same || (r.players.length >= CFG.maxPlayers && r.players.find(p => p.bot));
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
    case 'unbot': if (isHost && lobby) { r.players = r.players.filter(q => !(q.bot && q.id === m.id)); pushRoom(r); } break;
    case 'begin': if (isHost && lobby && r.players.length >= CFG.minPlayers) startGame(r); break;
    case 'again':
      if (isHost && r.phase === 'end') {
        r.players = r.players.filter(q => !q.gone); r.phase = 'lobby'; pushRoom(r);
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
    case 'dash': if (playing && p.vent === null && t >= p.dashAt) { p.dashTo = t + CFG.dashSeconds; p.dashAt = t + CFG.dashCooldown; } break;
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


// ================================================================ ARTE (roda só no navegador)
function makeArt() {
  const COLOR = ['#b07be0', '#ff6b57', '#f0cf5e', '#ff9438', '#f08fc4', '#d9485c', '#4fc27f', '#4f9dff', '#74dcec', '#ffb08f'];
  const INK = '#0a1b27', TAU = Math.PI * 2;
  const memo = {};
  // clareia (k > 0) ou escurece (k < 0) uma cor
  function tone(hex, k) {
    const key = hex + k;
    if (memo[key]) return memo[key];
    const n = parseInt(hex.slice(1), 16), to = k > 0 ? 255 : 10, a = Math.abs(k);
    return (memo[key] = 'rgb(' + [n >> 16, n >> 8 & 255, n & 255].map(v => Math.round(v + (to - v) * a)).join(',') + ')');
  }
  function paint(g, c, lw) { g.fillStyle = c; g.fill(); if (lw !== 0) { g.strokeStyle = INK; g.lineWidth = lw || 3; g.stroke(); } }
  function oval(g, x, y, rx, ry, c, lw, rot) { g.beginPath(); g.ellipse(x, y, rx, ry, rot || 0, 0, TAU); paint(g, c, lw); }
  function poly(g, pts, c, lw) { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); paint(g, c, lw); }
  // tira com contorno, para tentáculos, patas e antenas
  function limb(g, x0, y0, cx, cy, x1, y1, w, c) {
    for (const [lw, col] of [[w + 5, INK], [w, c]]) { g.strokeStyle = col; g.lineWidth = lw; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0, y0); g.quadraticCurveTo(cx, cy, x1, y1); g.stroke(); }
  }
  function body(g, c, y0, y1) { const k = g.createLinearGradient(0, y0, 0, y1); k.addColorStop(0, tone(c, 0.3)); k.addColorStop(0.5, c); k.addColorStop(1, tone(c, -0.32)); return k; }
  function shine(g, x, y, rx, ry, rot) { g.fillStyle = 'rgba(255,255,255,.38)'; g.beginPath(); g.ellipse(x, y, rx, ry, rot || -0.5, 0, TAU); g.fill(); }
  function eye(g, x, y, r, o) {
    if (o.dead) { g.strokeStyle = INK; g.lineWidth = 3; g.lineCap = 'round'; const d = r * 0.6; g.beginPath(); g.moveTo(x - d, y - d); g.lineTo(x + d, y + d); g.moveTo(x + d, y - d); g.lineTo(x - d, y + d); g.stroke(); return; }
    const shut = (o.t * 0.27 + o.av * 0.37) % 1 > 0.965;
    if (shut) { g.strokeStyle = INK; g.lineWidth = 3; g.lineCap = 'round'; g.beginPath(); g.arc(x, y - 1, r * 0.8, 0.3, Math.PI - 0.3); g.stroke(); return; }
    oval(g, x, y, r, r * 1.08, '#fff', 2.4);
    g.fillStyle = o.evil ? '#c4162a' : INK; g.beginPath(); g.arc(x + r * 0.3, y + r * 0.08, r * 0.55, 0, TAU); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(x + r * 0.48, y - r * 0.2, r * 0.2, 0, TAU); g.fill();
    if (o.evil) { g.strokeStyle = INK; g.lineWidth = 3.4; g.beginPath(); g.moveTo(x - r, y - r * 1.35); g.lineTo(x + r * 1.1, y - r * 0.55); g.stroke(); }
  }
  function mouth(g, x, y, r, o) {
    if (o.evil) { poly(g, [[x - r * 1.3, y - 1], [x + r * 1.4, y - 2], [x + r * 0.9, y + r], [x - r * 0.7, y + r]], '#5a0b18', 2.2); poly(g, [[x - r, y], [x - r * 0.4, y + r * 0.7], [x, y]], '#fff', 0); poly(g, [[x + r * 0.2, y], [x + r * 0.6, y + r * 0.7], [x + r, y - 1]], '#fff', 0); return; }
    g.strokeStyle = INK; g.lineWidth = 2.6; g.lineCap = 'round'; g.beginPath(); g.arc(x, y - 2, r, 0.25, Math.PI - 0.25); g.stroke();
  }

  // cada bicho olha para a direita e cabe em um raio de uns 30
  const BEAST = [
    function polvo(g, c, o, w) {
      for (let i = -2; i <= 2; i++) limb(g, i * 8, 8, i * 10 + w * 4, 18, i * 11 + Math.sin(o.p + i * 1.3) * 5, 27 + Math.cos(o.p + i) * 2, 7, i % 2 ? c : tone(c, -0.15));
      g.beginPath(); g.moveTo(-21, 6); g.bezierCurveTo(-30, -38, 30, -38, 21, 6); g.quadraticCurveTo(0, 20, -21, 6); paint(g, body(g, c, -28, 14));
      shine(g, -10, -17, 4, 7, 0.6); g.fillStyle = tone(c, -0.2); for (const [x, y, r] of [[-15, -5, 2.4], [-18, 2, 1.8], [2, -23, 2]]) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }
      eye(g, 0, -6, 6, o); eye(g, 14, -6, 5.4, o); mouth(g, 8, 6, 4, o); return [0, -24];
    },
    function caranguejo(g, c, o, w) {
      for (const s of [-1, 1]) for (let i = 0; i < 3; i++) limb(g, s * 15, 9 + i * 3, s * (27 + i), 9 + i * 4, s * (28 - i * 3) + Math.sin(o.p * 1.4 + i * 2 + s) * 3, 20 + i * 4, 4, tone(c, -0.18));
      for (const s of [-1, 1]) { const y = -14 + Math.sin(o.p + s) * 3; limb(g, s * 20, 2, s * 31, 0, s * 30, y + 6, 5, c); g.beginPath(); g.moveTo(s * 30, y); g.arc(s * 30, y, 9.5, -Math.PI / 2 + 0.42, -Math.PI / 2 - 0.42 + TAU); g.closePath(); paint(g, c); }
      limb(g, -6, -8, -7, -14, -6, -19, 3.4, c); limb(g, 9, -8, 10, -14, 10, -19, 3.4, c);
      g.beginPath(); g.moveTo(-25, 2); g.bezierCurveTo(-22, -17, 22, -17, 25, 2); g.bezierCurveTo(20, 22, -20, 22, -25, 2); paint(g, body(g, c, -14, 18));
      shine(g, -13, -4, 6, 3); eye(g, -6, -20, 5.6, o); eye(g, 10, -20, 5.6, o); mouth(g, 4, 5, 6, o); return [2, -26];
    },
    function baiacu(g, c, o) {
      const s = 1 + Math.sin(o.p * 0.6) * 0.04;
      poly(g, [[-20, 0], [-34, -10 + Math.sin(o.p) * 4], [-30, 0], [-34, 10 + Math.sin(o.p) * 4]], tone(c, -0.2));
      for (let i = 0; i < 12; i++) { const a = i / 12 * TAU + 0.2, r = 23 * s; poly(g, [[Math.cos(a - 0.13) * r, Math.sin(a - 0.13) * r], [Math.cos(a) * (r + 9), Math.sin(a) * (r + 9)], [Math.cos(a + 0.13) * r, Math.sin(a + 0.13) * r]], tone(c, -0.25), 2.4); }
      oval(g, 0, 0, 24 * s, 23 * s, body(g, c, -22, 22));
      g.save(); g.beginPath(); g.ellipse(0, 0, 22.5 * s, 21.5 * s, 0, 0, TAU); g.clip(); g.fillStyle = 'rgba(255,250,230,.75)'; g.beginPath(); g.ellipse(4, 20, 22, 14, 0, 0, TAU); g.fill(); g.restore();
      shine(g, -11, -12, 6, 4); oval(g, -8, 4, 5, 7 + Math.sin(o.p * 1.5) * 1.6, tone(c, -0.15), 2.4, 0.5);
      eye(g, 4, -6, 6.4, o); eye(g, 17, -5, 5.2, o); mouth(g, 13, 6, 4, o); return [0, -24];
    },
    function palhaco(g, c, o) {
      const f = Math.sin(o.p * 1.3) * 6;
      poly(g, [[-20, 0], [-35, -13 + f], [-31, f * 0.5], [-35, 13 + f]], c);
      poly(g, [[-12, -14], [0, -27], [12, -14]], tone(c, -0.12)); poly(g, [[-6, 14], [-8, 25], [6, 15]], tone(c, -0.12));
      oval(g, 0, 0, 27, 18, body(g, c, -18, 18));
      g.save(); g.beginPath(); g.ellipse(0, 0, 25.6, 16.6, 0, 0, TAU); g.clip();
      for (const [x, w] of [[-14, 7], [2, 8]]) { g.strokeStyle = INK; g.lineWidth = w + 4; g.beginPath(); g.moveTo(x, -22); g.quadraticCurveTo(x + 7, 0, x, 22); g.stroke(); g.strokeStyle = '#fff'; g.lineWidth = w; g.stroke(); }
      g.restore(); g.beginPath(); g.ellipse(0, 0, 27, 18, 0, 0, TAU); g.strokeStyle = INK; g.lineWidth = 3; g.stroke();
      oval(g, -5, 5, 6, 4 + Math.sin(o.p) * 1.5, tone(c, 0.15), 2.4, 0.5); eye(g, 16, -4, 5.8, o); mouth(g, 20, 6, 3.6, o); return [4, -18];
    },
    function lula(g, c, o, w) {
      for (let i = -2; i <= 2; i++) limb(g, i * 6, 12, i * 7 + w * 3, 20, i * 8 + Math.sin(o.p * 1.2 + i) * 4, 29 + (i % 2 ? 3 : 0), 5, tone(c, i % 2 ? 0.1 : -0.12));
      poly(g, [[-8, -24], [-27, -14 + Math.sin(o.p) * 3], [-13, -7]], tone(c, -0.15)); poly(g, [[8, -24], [27, -14 - Math.sin(o.p) * 3], [13, -7]], tone(c, -0.15));
      g.beginPath(); g.moveTo(0, -35); g.bezierCurveTo(20, -24, 19, 0, 16, 11); g.quadraticCurveTo(0, 19, -16, 11); g.bezierCurveTo(-19, 0, -20, -24, 0, -35); paint(g, body(g, c, -34, 16));
      shine(g, -7, -17, 3.4, 8, 0.25); eye(g, -3, 1, 5.8, o); eye(g, 10, 1, 5.4, o); mouth(g, 4, 10, 3.4, o); return [0, -29];
    },
    function lagosta(g, c, o) {
      limb(g, 16, -8, 28, -26, 20 + Math.sin(o.p) * 4, -34, 1.6, c); limb(g, 19, -7, 34, -20, 33 + Math.cos(o.p) * 3, -30, 1.6, c);
      for (let i = 0; i < 3; i++) limb(g, -4 + i * 6, 10, -4 + i * 7, 17, -6 + i * 7 + Math.sin(o.p * 1.5 + i * 2) * 4, 24, 3, tone(c, -0.2));
      const f = Math.sin(o.p) * 3; poly(g, [[-28, 4 + f], [-38, -5 + f], [-35, 4 + f], [-39, 13 + f]], tone(c, -0.15));
      for (let i = 3; i >= 0; i--) oval(g, -10 - i * 6, 3 + f * i / 4, 8, 11 - i * 1.6, tone(c, i % 2 ? -0.08 : 0.08), 2.6);
      g.beginPath(); g.moveTo(-10, -6); g.bezierCurveTo(2, -18, 22, -14, 24, 0); g.bezierCurveTo(22, 14, 2, 17, -10, 10); g.closePath(); paint(g, body(g, c, -14, 14));
      for (const y of [8]) { limb(g, 14, y, 24, 18, 29, 12, 5, c); g.beginPath(); g.moveTo(31, 6 + f * 0.4); g.arc(31, 6 + f * 0.4, 9.5, -0.5, TAU - 1.3); g.closePath(); paint(g, c); }
      shine(g, 0, -7, 6, 2.6, -0.3); eye(g, 9, -9, 5.4, o); eye(g, 20, -8, 5, o); mouth(g, 16, 2, 3.8, o); return [6, -15];
    },
    function tartaruga(g, c, o) {
      const a = Math.sin(o.p), sk = tone(c, 0.35);
      for (const [x, y, r] of [[-15, 12, 2.4 + a * 0.35], [10, 13, 1.1 - a * 0.45]]) { g.save(); g.translate(x, y); g.rotate(r); oval(g, 9, 0, 12, 5.4, sk, 2.6); g.restore(); }
      poly(g, [[-24, 8], [-33, 12], [-23, 13]], sk, 2.6); oval(g, 23, -2, 11.5, 10.5, sk);
      g.beginPath(); g.moveTo(-27, 10); g.bezierCurveTo(-27, -28, 17, -28, 18, 10); g.closePath(); paint(g, body(g, c, -22, 12));
      g.strokeStyle = tone(c, -0.4); g.lineWidth = 2.4; g.beginPath(); g.moveTo(-10, -9); g.lineTo(1, -9); g.lineTo(6, 0); g.lineTo(1, 9); g.moveTo(-10, -9); g.lineTo(-16, 0); g.lineTo(-10, 9); g.moveTo(-10, -9); g.lineTo(-13, -16); g.moveTo(1, -9); g.lineTo(4, -16); g.moveTo(6, 0); g.lineTo(16, 0); g.moveTo(-16, 0); g.lineTo(-25, 0); g.stroke();
      oval(g, -4, 11, 24, 3.6, tone(c, 0.5), 2.4); shine(g, -14, -10, 5, 3); eye(g, 26, -5, 4.8, o); mouth(g, 28, 3, 3, o); return [22, -11];
    },
    function baleia(g, c, o) {
      const f = Math.sin(o.p) * 5;
      if (!o.dead) for (let i = 0; i < 3; i++) { const k = (o.t * 0.9 + i / 3) % 1; g.globalAlpha *= 1 - k; g.fillStyle = '#d9f6ff'; g.beginPath(); g.arc(3 + (i - 1) * 9 * k, -22 - Math.sin(k * Math.PI) * 13, 2.6, 0, TAU); g.fill(); g.globalAlpha /= (1 - k) || 1; }
      poly(g, [[-27, -4], [-38, -17 + f], [-29, -13 + f], [-22, -21 + f], [-19, -4]], tone(c, -0.12));
      g.beginPath(); g.moveTo(-29, -7); g.bezierCurveTo(-18, 2, -16, -21, 7, -21); g.bezierCurveTo(34, -21, 34, 18, 8, 19); g.bezierCurveTo(-14, 20, -26, 10, -29, -7); paint(g, body(g, c, -21, 20));
      g.save(); g.clip(); g.fillStyle = 'rgba(240,250,255,.85)'; g.beginPath(); g.ellipse(9, 18, 27, 10, -0.08, 0, TAU); g.fill(); g.strokeStyle = tone(c, -0.1); g.lineWidth = 1.6; for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(-6 + i * 7, 11); g.lineTo(-3 + i * 7, 20); g.stroke(); } g.restore();
      oval(g, -3, 12, 9, 5, tone(c, -0.18), 2.4, 0.5 + Math.sin(o.p) * 0.25); shine(g, -2, -12, 7, 3.4, -0.2); eye(g, 17, -4, 5.4, o); mouth(g, 22, 5, 4, o); return [6, -20];
    },
    function golfinho(g, c, o) {
      const f = Math.sin(o.p * 1.2) * 5;
      poly(g, [[-25, 4], [-38, -4 + f], [-33, 5 + f], [-36, 15 + f]], tone(c, -0.15));
      g.beginPath(); g.moveTo(-9, -13); g.quadraticCurveTo(-13, -26, -19, -28); g.quadraticCurveTo(-1, -30, 7, -13); g.closePath(); paint(g, tone(c, -0.15));
      g.beginPath(); g.moveTo(-28, 5); g.bezierCurveTo(-16, -20, 14, -22, 23, -6); g.lineTo(35, -1); g.quadraticCurveTo(37, 4, 31, 5); g.lineTo(21, 7); g.bezierCurveTo(10, 18, -10, 17, -28, 5); paint(g, body(g, c, -17, 16));
      g.save(); g.clip(); g.fillStyle = 'rgba(245,252,255,.85)'; g.beginPath(); g.ellipse(6, 15, 28, 8, -0.12, 0, TAU); g.fill(); g.restore();
      oval(g, 0, 12, 9, 4.6, tone(c, -0.2), 2.4, 0.9 + Math.sin(o.p) * 0.25); shine(g, -1, -10, 8, 3, -0.15); eye(g, 14, -4, 5.4, o); mouth(g, 25, 3, 4, o); return [6, -17];
    },
    function camarao(g, c, o) {
      limb(g, 17, -14, 32, -30, 12 + Math.sin(o.p) * 4, -36, 1.6, c); limb(g, 19, -13, 36, -22, 35 + Math.cos(o.p) * 3, -33, 1.6, c);
      for (let i = 0; i < 4; i++) limb(g, -8 + i * 6, 8, -6 + i * 7, 15, -8 + i * 7 + Math.sin(o.p * 1.6 + i * 1.5) * 4, 21, 2.6, tone(c, -0.18));
      poly(g, [[-18, 19], [-10, 31], [-4, 24], [2, 29], [-6, 14]], tone(c, -0.12));
      for (let i = 5; i >= 0; i--) { const a = -2.0 - i * 0.5; oval(g, -3 + Math.cos(a) * 15, 3 + Math.sin(a) * 14, 10.5 - i * 0.7, 9.5 - i * 0.6, tone(c, i % 2 ? 0.22 : 0), 2.6, a); }
      oval(g, 8, -5, 17, 13, body(g, c, -16, 9), 3, 0.15); shine(g, 0, -11, 6, 2.6, -0.2); eye(g, 9, -8, 5.6, o); eye(g, 20, -6, 5, o); mouth(g, 17, 2, 3.6, o); return [7, -17];
    },
  ];

  const HAT = [
    null,
    function capitao(g) { g.beginPath(); g.moveTo(-14, 0); g.bezierCurveTo(-22, -15, 22, -15, 14, 0); g.closePath(); paint(g, '#f4f8fb', 2.6); g.beginPath(); g.rect(-13, -3, 26, 6); paint(g, '#20466b', 2.4); oval(g, 9, 4, 10, 3, '#12283c', 2.2, 0.1); oval(g, 1, -5, 3, 3, '#ffd15c', 1.6); },
    function coroa(g) { poly(g, [[-13, 3], [-15, -12], [-7, -5], [0, -16], [7, -5], [15, -12], [13, 3]], '#ffce4a', 2.6); for (const [x, c] of [[-7, '#ff5a6e'], [0, '#5ad1ff'], [7, '#67e08e']]) { g.fillStyle = c; g.beginPath(); g.arc(x, -1, 2.1, 0, TAU); g.fill(); } },
    function festa(g, t) { poly(g, [[-10, 3], [2, -24], [12, 2]], '#ff5f9e', 2.6); g.strokeStyle = '#ffe37a'; g.lineWidth = 3; g.beginPath(); g.moveTo(-6, -5); g.lineTo(9, -7); g.moveTo(-2, -14); g.lineTo(5, -15); g.stroke(); oval(g, 2 + Math.sin(t * 6), -25, 4, 4, '#7fe0c8', 2.2); },
    function pirata(g) { g.beginPath(); g.moveTo(-22, 2); g.quadraticCurveTo(-13, -4, -11, -14); g.quadraticCurveTo(0, -21, 11, -14); g.quadraticCurveTo(13, -4, 22, 2); g.quadraticCurveTo(0, -6, -22, 2); paint(g, '#2a2f3d', 2.6); g.strokeStyle = '#ffce4a'; g.lineWidth = 2; g.beginPath(); g.moveTo(-19, 0); g.quadraticCurveTo(0, -8, 19, 0); g.stroke(); oval(g, 0, -11, 4, 3.6, '#fff', 0); g.fillStyle = '#2a2f3d'; g.fillRect(-2.6, -12, 2, 2); g.fillRect(0.8, -12, 2, 2); },
    function flor(g, t) { g.save(); g.translate(-3, -3); g.rotate(Math.sin(t * 2) * 0.15); for (let i = 0; i < 5; i++) { const a = i / 5 * TAU; oval(g, Math.cos(a) * 6.5, Math.sin(a) * 6.5, 5, 5, '#ff9ed2', 2); } oval(g, 0, 0, 4.2, 4.2, '#ffd75c', 2); g.restore(); },
    function cartola(g) { g.beginPath(); g.rect(-9, -21, 18, 22); paint(g, '#333a4d', 2.6); g.fillStyle = '#ff6b57'; g.fillRect(-7.6, -7, 15.2, 5); oval(g, 0, 1, 17, 3.6, '#333a4d', 2.6); },
    function lanterna(g, t) { limb(g, -4, 2, -2, -22, 14, -20, 2.2, '#8b98a8'); const k = 0.6 + Math.sin(t * 5) * 0.25, h = g.createRadialGradient(15, -17, 0, 15, -17, 19); h.addColorStop(0, 'rgba(255,240,150,' + k + ')'); h.addColorStop(1, 'rgba(255,240,150,0)'); g.fillStyle = h; g.beginPath(); g.arc(15, -17, 19, 0, TAU); g.fill(); oval(g, 15, -17, 4.6, 4.6, '#fff3b0', 2); },
    function laco(g) { poly(g, [[0, -4], [-14, -12], [-13, 5]], '#ff5a6e', 2.6); poly(g, [[0, -4], [14, -12], [13, 5]], '#ff5a6e', 2.6); oval(g, 0, -3.5, 4, 4.4, '#ff8d9b', 2.4); },
  ];

  // o = { t, mv: nadando, f: -1..1 direção, dead, evil, tilt }
  function creature(g, av, hat, o) {
    const p = o.t * (o.mv ? 11 : 3) + av * 1.7;
    o.av = av; o.p = p;
    g.save(); g.lineJoin = 'round';
    g.translate(0, Math.sin(p * 0.6) * (o.mv ? 3 : 2));
    const f = o.f === undefined ? 1 : o.f, sx = Math.sign(f || 1) * Math.max(0.15, Math.abs(f)), sq = Math.sin(p) * (o.mv ? 0.05 : 0.025);
    g.scale(sx * (1 + sq), 1 - sq); g.rotate((o.tilt || 0) + (o.mv ? 0.06 : 0));
    if (o.dead) g.globalAlpha *= 0.55;
    const top = BEAST[av](g, COLOR[av], o, Math.sin(p));
    if (HAT[hat]) { g.translate(top[0], top[1] + 2); g.rotate(-0.06 + Math.sin(p) * 0.03); HAT[hat](g, o.t); }
    g.restore();
    if (o.dead) { // fantasma vive dentro de uma bolha
      g.save(); g.strokeStyle = 'rgba(220,246,255,.75)'; g.lineWidth = 2.5; g.fillStyle = 'rgba(190,235,250,.12)'; const r = 41 + Math.sin(o.t * 3 + av) * 1.5;
      g.beginPath(); g.arc(0, -2, r, 0, TAU); g.fill(); g.stroke(); g.lineWidth = 4; g.beginPath(); g.arc(0, -2, r - 7, 3.7, 4.5); g.stroke(); g.restore();
    }
  }
  function shell(g, av, t) {
    const c = COLOR[av]; g.save(); g.lineJoin = 'round'; g.rotate(-0.18);
    g.beginPath(); g.moveTo(-7, 16);
    for (let i = 0; i <= 6; i++) { const a = Math.PI * (1.08 + i / 6 * 0.84), b = Math.PI * (1.08 + (i + 0.5) / 6 * 0.84); g.lineTo(Math.cos(a) * 28, 12 + Math.sin(a) * 30); if (i < 6) g.quadraticCurveTo(Math.cos(b) * 34, 12 + Math.sin(b) * 37, Math.cos(a + 0.44) * 28, 12 + Math.sin(a + 0.44) * 30); }
    g.lineTo(7, 16); g.closePath(); paint(g, body(g, c, -22, 18));
    g.strokeStyle = tone(c, -0.45); g.lineWidth = 2.4; for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(i * 2, 13); g.lineTo(i * 9.5, -14 + Math.abs(i) * 3.4); g.stroke(); }
    g.fillStyle = INK; for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(9 + i * 5, -24 + i * 5.5); g.lineTo(5 + i * 5, -9 + i * 4); g.lineTo(15 + i * 4, -17 + i * 6); g.fill(); }
    oval(g, 0, 16, 9, 4, tone(c, -0.2), 2.6); g.restore();
  }

  // ---- mar de fundo (menu, revelação de papel e fim de jogo)
  const kelp = Array.from({ length: 22 }, (_, i) => ({ x: (i * 0.618) % 1, h: 0.1 + (i * 37 % 10) / 42, w: 9 + i % 4 * 4, d: i % 3 }));
  function sea(g, w, h, t, mood) {
    const M = { bad: ['#5e1a33', '#2b0d22', '#0d0611'], good: ['#2aa195', '#0c4a5c', '#04202e'] }[mood] || ['#1f7f8f', '#0b3a50', '#041826'];
    const k = g.createLinearGradient(0, 0, 0, h); k.addColorStop(0, M[0]); k.addColorStop(0.5, M[1]); k.addColorStop(1, M[2]); g.fillStyle = k; g.fillRect(0, 0, w, h);
    g.save(); g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 7; i++) {
      const x = w * (i + 0.5) / 7 + Math.sin(t * 0.2 + i * 2) * 60, a = 0.03 + Math.sin(t * 0.5 + i * 1.7) * 0.018, s = 40 + i % 3 * 40;
      const r = g.createLinearGradient(0, 0, 0, h * 0.85); r.addColorStop(0, 'rgba(190,255,245,' + a * 1.8 + ')'); r.addColorStop(1, 'rgba(190,255,245,0)');
      g.fillStyle = r; g.beginPath(); g.moveTo(x - s * 0.4, -10); g.lineTo(x + s * 0.4, -10); g.lineTo(x + s * 1.6 - 160, h * 0.85); g.lineTo(x - s * 1.6 - 160, h * 0.85); g.fill();
    }
    g.restore();
    for (let d = 0; d < 3; d++) {
      g.fillStyle = ['rgba(4,30,44,.45)', 'rgba(3,22,34,.7)', M[2]][d];
      g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w + 40; x += 40) g.lineTo(x, h - h * (0.2 - d * 0.06) - Math.sin(x * 0.004 * (d + 1) + d * 4) * 34 - Math.sin(x * 0.013 + d) * 12); g.lineTo(w, h); g.fill();
      for (const s of kelp) if (s.d === d) {
        const bx = s.x * w, by = h + 5, H = h * s.h * 1.5, sw = Math.sin(t * 0.8 + s.x * 20) * 24;
        g.beginPath(); g.moveTo(bx - s.w, by); g.bezierCurveTo(bx - s.w + sw * 0.3, by - H * 0.4, bx + sw - s.w, by - H * 0.7, bx + sw, by - H); g.bezierCurveTo(bx + sw + s.w * 0.6, by - H * 0.6, bx + s.w + sw * 0.3, by - H * 0.35, bx + s.w, by); g.fill();
      }
    }
    g.strokeStyle = 'rgba(215,250,255,.35)'; g.lineWidth = 1.5;
    for (let i = 0; i < 34; i++) { const y = h - ((i * 173 + t * (26 + i % 5 * 14)) % (h + 60)), x = (i * 397) % w + Math.sin(t + i) * 12; g.beginPath(); g.arc(x, y, 2 + i % 5 * 1.6, 0, TAU); g.stroke(); }
  }
  return { COLOR, HAT, TAU, INK, tone, paint, oval, poly, limb, creature, shell, sea };
}

// ---- estação: a parte parada é pintada uma vez só
function paintStation(A, scale) {
  const c = document.createElement('canvas'); c.width = MAP.w * scale; c.height = MAP.h * scale;
  const g = c.getContext('2d'), { tone, oval, poly, limb, TAU } = A;
  g.scale(scale, scale); g.lineJoin = 'round';
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const box = (x, y, w, h, r, col) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); if (col) { g.fillStyle = col; g.fill(); } };
  const rects = [...MAP.halls.map(h => ({ x: h[0], y: h[1], w: h[2], h: h[3], c: '#2d5364', hall: true })), ...MAP.rooms];

  const grass = (x, y, n, h, col) => { for (let i = 0; i < n; i++) { g.strokeStyle = tone(col, rnd() * 0.5 - 0.25); g.lineWidth = 5; g.lineCap = 'round'; const a = x + (i - n / 2) * 7; g.beginPath(); g.moveTo(a, y); g.quadraticCurveTo(a + rnd() * 16 - 8, y - h * 0.6, a + rnd() * 26 - 13, y - h * (0.6 + rnd() * 0.5)); g.stroke(); } };
  const coral = (x, y, h, col) => { const br = (x0, y0, a, l, w) => { if (l < 7) return; const x1 = x0 + Math.cos(a) * l, y1 = y0 + Math.sin(a) * l; g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); br(x1, y1, a - 0.45 - rnd() * 0.2, l * 0.7, w * 0.75); br(x1, y1, a + 0.4 + rnd() * 0.25, l * 0.7, w * 0.75); }; br(x, y, -Math.PI / 2, h, h * 0.3); };
  const porthole = (x, y, s) => { oval(g, x, y, s, s, '#8fb3bb', 3); oval(g, x, y, s - 5, s - 5, '#0d4256', 2); g.fillStyle = 'rgba(160,235,245,.35)'; g.beginPath(); g.arc(x - s * 0.2, y - s * 0.2, s * 0.35, 0, TAU); g.fill(); };
  const crate = (x, y, w, h, col) => { g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(x + 5, y + 6, w, h); box(x, y, w, h, 4, tone(col, 0.05)); g.strokeStyle = tone(col, -0.55); g.lineWidth = 3; g.stroke(); box(x + 5, y + 5, w - 10, h - 10, 2, tone(col, -0.18)); g.strokeStyle = tone(col, 0.15); g.lineWidth = 4; g.beginPath(); g.moveTo(x + 7, y + 7); g.lineTo(x + w - 7, y + h - 7); g.stroke(); };
  const screen = (x, y, w, h, col) => { box(x, y, w, h, 5, '#0b1c28'); g.strokeStyle = '#7fa3ad'; g.lineWidth = 3; g.stroke(); g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); for (let i = 6; i < w - 6; i += 4) g.lineTo(x + i, y + h / 2 + Math.sin(i * 0.3 + x) * h * 0.2 * rnd() * 2); g.stroke(); };
  const pipe = (x0, y0, x1, y1, col) => { for (const [w, k] of [[18, -0.6], [13, -0.05], [4, 0.4]]) { g.strokeStyle = tone(col, k); g.lineWidth = w; g.lineCap = 'butt'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); } };
  const FLOOR = {
    domo(r, mx, my) {
      for (const [R, c, w] of [[150, 'rgba(255,213,138,.32)', 5], [138, 'rgba(127,224,200,.2)', 2], [78, 'rgba(255,213,138,.28)', 3]]) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(mx, my, R, 0, TAU); g.stroke(); }
      for (let i = 0; i < 16; i++) { const a = i / 16 * TAU, l = i % 4 ? (i % 2 ? 92 : 108) : 134; g.fillStyle = i % 2 ? 'rgba(127,224,200,.13)' : 'rgba(255,213,138,.17)'; g.beginPath(); g.moveTo(mx + Math.cos(a) * l, my + Math.sin(a) * l); g.lineTo(mx + Math.cos(a + 0.14) * 78, my + Math.sin(a + 0.14) * 78); g.lineTo(mx + Math.cos(a - 0.14) * 78, my + Math.sin(a - 0.14) * 78); g.fill(); }
    },
    coral(r) {
      for (let i = 0; i < 9; i++) { g.fillStyle = 'rgba(240,205,150,.13)'; g.beginPath(); g.ellipse(r.x + rnd() * r.w, r.y + rnd() * r.h, 40 + rnd() * 60, 22 + rnd() * 34, rnd(), 0, TAU); g.fill(); }
      for (let i = 0; i < 46; i++) { g.fillStyle = ['rgba(255,190,170,.35)', 'rgba(255,235,190,.3)', 'rgba(190,150,220,.35)'][i % 3]; g.beginPath(); g.arc(r.x + rnd() * r.w, r.y + rnd() * r.h, 2 + rnd() * 4, 0, TAU); g.fill(); }
      coral(r.x + 26, r.y + r.h - 6, 30, '#c05a86'); coral(r.x + r.w - 130, r.y + r.h - 4, 24, '#d98a5a');
    },
    sonar(r, mx, my) { g.fillStyle = 'rgba(8,30,44,.55)'; g.beginPath(); g.arc(mx, my, 112, 0, TAU); g.fill(); g.strokeStyle = 'rgba(120,230,255,.28)'; g.lineWidth = 2; for (const R of [112, 76, 40]) { g.beginPath(); g.arc(mx, my, R, 0, TAU); g.stroke(); } g.beginPath(); g.moveTo(mx - 112, my); g.lineTo(mx + 112, my); g.moveTo(mx, my - 112); g.lineTo(mx, my + 112); g.stroke(); },
    lab(r, mx, my) {
      g.strokeStyle = 'rgba(180,200,255,.2)'; g.lineWidth = 3; for (let x = -3; x <= 3; x++) for (let y = -2; y <= 2; y++) { const X = mx + x * 62 + (y % 2 ? 31 : 0), Y = my + y * 54; g.beginPath(); for (let i = 0; i < 7; i++) { const a = i / 6 * TAU + Math.PI / 6; g.lineTo(X + Math.cos(a) * 30, Y + Math.sin(a) * 30); } g.stroke(); }
      box(mx - 90, my - 26, 180, 62, 12, 'rgba(0,0,0,.3)'); box(mx - 90, my - 36, 180, 62, 12, '#7180b8'); g.strokeStyle = '#1b2344'; g.lineWidth = 3; g.stroke(); box(mx - 82, my - 29, 164, 42, 8, '#a7b4e2');
      for (const [x, c] of [[-60, '#ff7f9c'], [-34, '#7fe0c8'], [44, '#ffd58a']]) { poly(g, [[mx + x - 4, my - 34], [mx + x + 4, my - 34], [mx + x + 5, my - 20], [mx + x + 12, my], [mx + x - 12, my], [mx + x - 5, my - 20]], c, 2.4); }
    },
    gerador(r, mx, my) {
      g.save(); g.lineWidth = 15; g.strokeStyle = 'rgba(255,196,74,.2)'; for (let x = r.x - 20; x < r.x + r.w; x += 34) { g.beginPath(); g.moveTo(x, r.y + r.h); g.lineTo(x + 26, r.y + r.h - 22); g.stroke(); } g.restore();
      g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.arc(mx, my, 100, 0, TAU); g.fill(); g.strokeStyle = 'rgba(255,196,74,.35)'; g.lineWidth = 5; g.setLineDash([22, 14]); g.beginPath(); g.arc(mx, my, 100, 0, TAU); g.stroke(); g.setLineDash([]);
      g.strokeStyle = '#1c130a'; g.lineWidth = 8; g.beginPath(); g.moveTo(mx + 90, my + 20); g.bezierCurveTo(mx + 150, my + 40, mx + 90, my + 90, mx + 130, my + 115); g.moveTo(mx - 90, my - 20); g.bezierCurveTo(mx - 150, my - 30, mx - 90, my - 70, mx - 120, my - 80); g.stroke();
    },
    cozinha(r) {
      for (let i = 0; i < 4; i++) { const x = r.x + 70 + i * 78, y = r.y + r.h - 122; g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(x + 4, y + 5, 54, 84); box(x, y, 54, 84, 8, '#4a3626'); g.strokeStyle = '#1d140c'; g.lineWidth = 3; g.stroke(); for (let k = 0; k < 3; k++) grass(x + 27, y + 30 + k * 24, 5, 24, '#5cc46e'); }
    },
    comporta(r, mx, my) {
      g.fillStyle = 'rgba(0,0,0,.3)'; box(mx - 110, my - 62, 220, 140, 16, 'rgba(5,25,36,.75)'); g.save(); box(mx - 100, my - 52, 200, 120, 10); g.clip(); g.fillStyle = '#0b4a60'; g.fillRect(mx - 100, my - 52, 200, 120); g.strokeStyle = 'rgba(150,230,245,.2)'; g.lineWidth = 3; for (let x = -100; x < 100; x += 22) { g.beginPath(); g.moveTo(mx + x, my - 52); g.lineTo(mx + x, my + 68); g.stroke(); } g.restore();
      g.strokeStyle = 'rgba(255,196,74,.5)'; g.lineWidth = 8; g.setLineDash([18, 14]); box(mx - 110, my - 62, 220, 140, 16); g.stroke(); g.setLineDash([]);
    },
    deposito(r) {
      g.strokeStyle = 'rgba(255,213,138,.2)'; g.lineWidth = 4; for (let i = 0; i < 3; i++) g.strokeRect(r.x + 150 + i * 70, r.y + 110, 58, 74);
      crate(r.x + 158, r.y + 122, 44, 44, '#a87b4c'); crate(r.x + 230, r.y + 128, 40, 40, '#5e8a94'); crate(r.x + r.w - 60, r.y + 120, 46, 46, '#a87b4c'); crate(r.x + r.w - 52, r.y + 172, 38, 38, '#8a5a4a');
    },
    aquario(r, mx, my) { box(mx - 130, my - 58, 260, 124, 60, '#5f97a6'); g.strokeStyle = '#0a2733'; g.lineWidth = 3; g.stroke(); box(mx - 120, my - 49, 240, 106, 52, '#0c6079'); },
  };
  const WALL = {
    domo(r) { for (const x of [150, 210, 270, 330, 390]) porthole(r.x + x, r.y - 25, 17); grass(r.x + 462, r.y + 10, 7, 44, '#58b97a'); box(r.x + 440, r.y + 2, 44, 20, 5, '#8a5a44'); g.strokeStyle = '#1d140c'; g.lineWidth = 3; g.stroke(); },
    coral(r) { const C = ['#ff7f9c', '#ffb36b', '#c78bf0', '#ff6b7f', '#f2d06b']; for (let i = 0; i < 9; i++) if (i !== 1 && i !== 2) coral(r.x + 30 + i * 50, r.y + 12, 17 + rnd() * 9, C[i % 5]); for (let i = 0; i < 5; i++) grass(r.x + 180 + i * 60, r.y + 10, 5, 34, '#4fb58a'); },
    sonar(r) { screen(r.x + 130, r.y - 42, 160, 36, '#7fe8ff'); screen(r.x + 60, r.y - 38, 54, 28, '#7fe0c8'); pipe(r.x + 385, r.y - 46, r.x + 385, r.y, '#5b8a97'); },
    lab(r) { for (let i = 0; i < 4; i++) { const x = r.x + 130 + i * 62, c = ['#7fe0c8', '#b18cff', '#ff8fb0', '#8fd0ff'][i]; box(x, r.y - 44, 36, 58, 10, '#16203a'); g.strokeStyle = '#93a1c9'; g.lineWidth = 3; g.stroke(); box(x + 4, r.y - 24, 28, 34, 7, c); g.fillStyle = 'rgba(255,255,255,.4)'; g.fillRect(x + 8, r.y - 38, 4, 40); } },
    gerador(r) { for (const y of [-34, -17]) pipe(r.x, r.y + y, r.x + r.w, r.y + y, y === -34 ? '#c98a3c' : '#7b8d96'); for (const x of [150, 330]) { oval(g, r.x + x, r.y - 24, 15, 15, '#e9eef0', 3); g.strokeStyle = '#d9485c'; g.lineWidth = 3; g.beginPath(); g.moveTo(r.x + x, r.y - 24); g.lineTo(r.x + x + 8, r.y - 32); g.stroke(); } },
    cozinha(r) { box(r.x + 60, r.y - 14, 250, 32, 6, '#c9d6d2'); g.strokeStyle = '#20342b'; g.lineWidth = 3; g.stroke(); for (const [x, c] of [[90, '#e0674f'], [160, '#4f7fa8'], [250, '#e8b04e']]) { box(r.x + x, r.y - 34, 38, 28, 7, c); g.strokeStyle = '#20342b'; g.lineWidth = 3; g.stroke(); oval(g, r.x + x + 19, r.y - 34, 20, 5, tone(c, 0.3), 2.6); } },
    comporta(r) { const x = r.x + 330, y = r.y - 18; oval(g, x, y, 40, 40, '#7f98a0', 4); oval(g, x, y, 29, 29, '#c0503f', 3); g.strokeStyle = '#f0d9c8'; g.lineWidth = 5; for (let i = 0; i < 4; i++) { const a = i * Math.PI / 4; g.beginPath(); g.moveTo(x + Math.cos(a) * 26, y + Math.sin(a) * 26); g.lineTo(x - Math.cos(a) * 26, y - Math.sin(a) * 26); g.stroke(); } oval(g, x, y, 8, 8, '#f0d9c8', 3); porthole(r.x + 60, r.y - 24, 16); porthole(r.x + 105, r.y - 24, 16); },
    deposito(r) { crate(r.x + 16, r.y - 42, 52, 52, '#a87b4c'); crate(r.x + 74, r.y - 30, 42, 42, '#5e8a94'); crate(r.x + 26, r.y - 74, 38, 34, '#8a5a4a'); crate(r.x + 128, r.y - 40, 52, 52, '#b98a55'); },
    aquario(r) { box(r.x + 60, r.y - 43, 190, 38, 16, '#0d5b74'); g.strokeStyle = '#8fb3bb'; g.lineWidth = 4; g.stroke(); box(r.x + 395, r.y - 43, 70, 38, 16, '#0d5b74'); g.stroke(); },
  };

  // casco
  g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 40; g.shadowOffsetY = 26;
  for (const r of rects) box(r.x - 24, r.y - 64, r.w + 48, r.h + 92, r.hall ? 14 : 34, '#0a1f2c');
  g.shadowColor = 'transparent'; g.shadowBlur = g.shadowOffsetY = 0;
  for (const r of rects) box(r.x - 19, r.y - 59, r.w + 38, r.h + 82, r.hall ? 11 : 30, '#5b8a97');
  for (const r of rects) box(r.x - 13, r.y - 53, r.w + 26, r.h + 70, r.hall ? 8 : 25, '#2b4f5f');
  for (const r of rects) { g.fillStyle = 'rgba(255,255,255,.22)'; for (let x = r.x + 14; x < r.x + r.w - 6; x += 46) { g.beginPath(); g.arc(x, r.y + r.h + 9, 2.4, 0, TAU); g.fill(); } }
  // face das paredes de cima
  for (const r of rects) {
    const k = g.createLinearGradient(0, r.y - 46, 0, r.y); k.addColorStop(0, tone(r.c, 0.22)); k.addColorStop(0.15, tone(r.c, -0.1)); k.addColorStop(1, tone(r.c, -0.5));
    g.fillStyle = k; g.fillRect(r.x, r.y - 46, r.w, 47); g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(r.x, r.y - 8, r.w, 9);
    g.strokeStyle = 'rgba(0,0,0,.2)'; g.lineWidth = 2; for (let x = r.x + 80; x < r.x + r.w; x += 80) { g.beginPath(); g.moveTo(x, r.y - 44); g.lineTo(x, r.y); g.stroke(); }
  }
  // chão
  for (const r of rects) {
    g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
    const mx = r.x + r.w / 2, my = r.y + r.h / 2, base = tone(r.c, -0.42);
    g.fillStyle = base; g.fillRect(r.x, r.y, r.w, r.h);
    const s = r.hall ? 55 : 64;
    for (let y = r.y, j = 0; y < r.y + r.h; y += s, j++) for (let x = r.x, i = 0; x < r.x + r.w; x += s, i++) {
      g.fillStyle = 'rgba(' + (rnd() > 0.5 ? '255,255,255,' : '0,0,0,') + rnd() * 0.055 + ')'; g.fillRect(x, y, s, s);
      g.strokeStyle = 'rgba(0,0,0,.2)'; g.lineWidth = 2; g.strokeRect(x, y, s, s); g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 1; g.strokeRect(x + 2, y + 2, s, s);
    }
    if (r.hall) {
      const wide = r.w > r.h; g.strokeStyle = 'rgba(127,224,200,.28)'; g.lineWidth = 3; g.setLineDash([16, 14]); g.beginPath();
      if (wide) { g.moveTo(r.x, my); g.lineTo(r.x + r.w, my); } else { g.moveTo(mx, r.y); g.lineTo(mx, r.y + r.h); } g.stroke(); g.setLineDash([]);
    } else {
      const k = g.createRadialGradient(mx, my, 30, mx, my, r.w * 0.62); k.addColorStop(0, tone(r.c, 0.12).replace('rgb', 'rgba').replace(')', ',.5)')); k.addColorStop(1, 'rgba(0,0,0,.18)'); g.fillStyle = k; g.fillRect(r.x, r.y, r.w, r.h);
      FLOOR[r.k](r, mx, my);
    }
    // sombra junto da parede
    const sh = g.createLinearGradient(0, r.y, 0, r.y + 34); sh.addColorStop(0, 'rgba(0,0,0,.42)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
    if (!r.hall || r.w > r.h) { g.fillStyle = sh; g.fillRect(r.x, r.y, r.w, 34); }
    g.restore();
  }
  for (const r of MAP.rooms) {
    WALL[r.k](r);
    g.save(); g.globalAlpha = 0.2; g.fillStyle = '#fff'; g.font = '800 23px "Trebuchet MS",Verdana,sans-serif'; g.textAlign = 'center'; if ('letterSpacing' in g) g.letterSpacing = '4px';
    g.fillText(r.n.toUpperCase(), r.x + r.w / 2, r.y + r.h - 24); g.restore();
  }
  return c;
}

// ================================================================ NAVEGADOR
function client() {
  const $ = id => document.getElementById(id);
  const A = makeArt(), { COLOR, TAU } = A;
  const EMO = ['👍', '❓', '😱', '😂', '❤️', '👀'];
  const FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
  const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;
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
  let parts = [], waves = [], pulse = null, shake = 0, dashUntil = 0, doorK = DOORS.map(() => 0), ventFx = {}, darkK = 0, scene = null, shut = [];
  const store = {
    get() { try { return JSON.parse(sessionStorage.getItem('cardume')); } catch (e) { return null; } },
    set(v) { try { v ? sessionStorage.setItem('cardume', JSON.stringify(v)) : sessionStorage.removeItem('cardume'); } catch (e) { } },
  };
  const pref = { get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { } } };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const who = id => { const k = String(id).replace('~', ''); return (room && room.players.find(p => p.id === k)) || { name: '?', av: 0, hat: 0 }; };
  const tx = m => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };

  // ---- retratos dos bichos dentro da interface (animados)
  const pics = new Set();
  function pic(p, size, o) {
    const c = el('canvas', 'pic'); c.width = c.height = size * 2; c.style.width = c.style.height = size + 'px';
    pics.add({ c, p, o: o || {}, size, seen: false }); return c;
  }
  function drawPics(t) {
    for (const q of pics) {
      if (!q.c.isConnected) { if (q.seen || t - (q.t0 = q.t0 || t) > 2) pics.delete(q); continue; }
      q.seen = true; if (!q.c.offsetParent) continue;
      const g = q.c.getContext('2d'), k = q.size * 2 / 92;
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, q.c.width, q.c.height); g.setTransform(k, 0, 0, k, q.size, q.size + 6 * k);
      A.creature(g, q.p.av, q.p.hat, Object.assign({ t }, q.o));
    }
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

  function show(id) { for (const s of ['home', 'lobby', 'game']) $(s).hidden = s !== id; $('bg').hidden = id === 'game'; }
  function goHome() { store.set(null); room = role = snap = null; phase = 'home'; closeAll(); show('home'); }
  function closeAll() { closeGame(); closeMap(); scene = null; clearTimeout(bannerT); for (const i of ['meet', 'banner', 'end']) $(i).hidden = true; $('game').className = ''; }

  let wantHat = Number(pref.get('cardume-chapeu')) || 0;
  function handle(m) {
    switch (m.t) {
      case 'error': store.set(null); goHome(); $('err').textContent = m.e; SFX.bad(); break;
      case 'joined':
        me = m.id; store.set({ code: m.code, token: m.token });
        if (wantHat) { tx({ t: 'hat', h: wantHat }); }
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
        if (m.phase === 'end') { $('again').hidden = room.host !== me; $('e4').hidden = room.host === me; }
        break;
      case 'start':
        role = m; phase = 'play'; ghosts = {}; mine = {}; parts = []; waves = []; pulse = null; snap = null; closeAll(); show('game'); resize(); buildActs(); drawTasks();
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
      case 'bitten': closeGame(); closeMap(); SFX.bite(); shake = 14; banner('Você foi mordido', 'Agora você é um fantasma: atravessa paredes, vê todo mundo e ainda pode terminar suas tarefas.', 'bad', 5200, { k: 'bitten', by: m.by }); break;
      case 'fx': onFx(m); break;
      case 'tell': toast(m.m, m.good, 6500); m.good ? SFX.good() : SFX.alarm(); break;
      case 'pulse': pulse = { at: m.at, t: performance.now() / 1000 }; SFX.sonar(); break;
      case 'meet': openMeet(m); break;
      case 'voted': votedSet.add(m.id); drawVotes(); SFX.tick(); break;
      case 'chat': addChat(m); break;
      case 'result': showResult(m); break;
      case 'round': phase = 'play'; snap = null; ghosts = {}; parts = []; waves = []; pulse = null; closeAll(); break;
      case 'end': showEnd(m); break;
    }
  }

  function onSnap(m) {
    if (phase !== 'play' || !role) return;
    const old = snap;
    if (!old) { pos.x = m.me[0]; pos.y = m.me[1]; }
    snap = m;
    const a = old && old.sab, b = m.sab;
    if (b && (!a || a.k !== b.k)) { SFX.alarm(); if (b.k === 'dark') beep(200, 0.8, 'sawtooth', 45); if (b.k === 'leak') shake = 9; }
    if (a && !b) { tune([392, 523]); toast('Problema resolvido!', true); }
    if (b && b.k === 'leak' && a && a.left !== b.left && (b.left <= 10 || b.left % 5 === 0)) beep(b.left <= 10 ? 880 : 600, 0.12, 'square', 0, 0.05);
    for (const r of m.lk) if (old && !old.lk.includes(r)) { const q = MAP.rooms[r]; if (dist(q.x + q.w / 2, q.y + q.h / 2) < 620) SFX.door(); }
    if (old && m.ink.length > old.ink.length) { const k = m.ink[m.ink.length - 1]; if (dist(k[0], k[1]) < 600) SFX.ink(); }
    if (old && old.vent !== m.vent) { SFX.vent(); drawVent(); pos.x = m.me[0]; pos.y = m.me[1]; }
    if (!old) drawVent();
    if (old && !!old.sab !== !!m.sab || !old || (a && b && a.k !== b.k)) drawTasks();
    drawHud(); if (mapOpen) drawMap();
  }

  // ---- partículas
  function spawn(k, x, y, n, o) {
    if (parts.length > 260) return;
    for (let i = 0; i < n; i++) { const a = Math.random() * TAU, v = (o.v || 60) * (0.3 + Math.random()); parts.push({ k, x: x + (Math.random() - 0.5) * (o.s || 10), y: y + (Math.random() - 0.5) * (o.s || 10), vx: Math.cos(a) * v, vy: Math.sin(a) * v - (o.up || 0), r: (o.r || 4) * (0.5 + Math.random()), l: 0, m: (o.m || 0.8) * (0.6 + Math.random() * 0.8), c: o.c || '#d9f6ff' }); }
  }
  function onFx(m) {
    if (m.k === 'bite') { SFX.bite(); shake = 9; spawn('dot', m.x, m.y, 22, { v: 190, c: '#ff5a5a', r: 5, m: 0.7 }); spawn('bub', m.x, m.y, 18, { v: 120, up: 60, r: 7, m: 1.4 }); waves.push({ x: m.x, y: m.y, t: 0, c: '#ff6b57', r: 120, k: 'bite' }); }
    if (m.k === 'vent') { ventFx[m.x + ',' + m.y] = 1; if (dist(m.x, m.y) > 60) SFX.vent(); spawn('bub', m.x, m.y, 14, { v: 60, up: 90, r: 6, m: 1.2, s: 30 }); }
    if (m.k === 'pop') { SFX.pop(); waves.push({ x: m.x, y: m.y, t: 0, c: '#7fe8ff', r: 90 }); spawn('bub', m.x, m.y, 20, { v: 170, r: 5, m: 0.7 }); }
    if (m.k === 'swap') { spawn('dot', m.x, m.y, 16, { v: 90, c: '#c78bf0', r: 6, m: 0.7, s: 30 }); waves.push({ x: m.x, y: m.y, t: 0, c: '#c78bf0', r: 70 }); }
    if (m.k === 'done') { spawn('star', m.x, m.y - 14, 14, { v: 110, up: 50, c: '#ffd58a', r: 5, m: 0.9 }); waves.push({ x: m.x, y: m.y, t: 0, c: '#ffd58a', r: 70 }); }
  }

  // ---- sala de espera
  function drawLobby() {
    const host = room.host === me, my = who(me), n = room.players.length;
    $('code').textContent = room.code;
    $('count').textContent = n + ' de ' + room.max + ' jogadores';
    const cards = room.players.map(p => {
      const d = el('div', 'person' + (p.on ? '' : ' off') + (p.id === me ? ' me' : ''));
      d.style.setProperty('--c', COLOR[p.av]);
      d.append(pic(p, 74), el('b', '', p.name), el('small', '', p.id === room.host ? 'anfitrião' : p.bot ? 'bot' : p.id === me ? 'você' : p.on ? 'pronto' : 'caiu'));
      if (p.bot && host) { const x = el('button', 'kick', '×'); x.setAttribute('aria-label', 'Tirar ' + p.name); x.onclick = () => tx({ t: 'unbot', id: p.id }); d.append(x); }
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
    $('hats').replaceChildren(...A.HAT.map((_, i) => {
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
    $('b1').textContent = a; $('b2').textContent = b;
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
  const ACTS = [['use', 'hand', 'E'], ['report', 'report', 'R'], ['dash', 'dash', 'Espaço'], ['job', '', 'G'], ['bite', 'bite', 'Q'], ['sabot', 'bolt', 'F'], ['ink', 'ink', 'C'], ['disguise', 'mask', 'V']];
  const btn = {};
  function buildActs() {
    $('acts').replaceChildren(...ACTS.map(([id, ic, key]) => {
      const b = el('button', 'act ' + id + (['bite', 'sabot', 'ink', 'disguise'].includes(id) ? ' red' : '')), l = el('span', 'lbl');
      b.innerHTML = icon(id === 'job' ? (JOB[role.job] || JOB.vigia).i : ic); b.append(l, el('i', 'cd'), el('kbd', '', key));
      b.onclick = () => { b.blur(); act(id); }; btn[id] = { b, l, n: b.querySelector('.cd'), s: '' }; return b;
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
    setBtn('dash', 'Impulso', snap.dash, R.dashCooldown, inV);
    const jobMax = { vigia: R.pulseCooldown, medico: R.shieldCooldown, detetive: R.examineCooldown, engenheiro: R.ventCooldown }[role.job];
    const jobOk = role.job === 'engenheiro' ? nearVent() >= 0 : role.job === 'detetive' ? snap.sh.some(s => dist(s[1], s[2]) < 125) : true;
    setBtn('job', j ? j.b : '', snap.job, jobMax, inV || !jobOk || (jammed() && role.job !== 'engenheiro'), !alive || !j);
    const prey = pr && snap.pl.some(q => !q[3] && !role.mates.includes(q[0]) && dist(q[1], q[2]) < 88);
    setBtn('bite', 'Morder', snap.bite || 0, room.opt.bite, !prey || inV, !pr);
    setBtn('sabot', 'Sabotar', 0, 1, false, !pr);
    setBtn('ink', 'Tinta', snap.inkcd || 0, R.inkCooldown, inV, !pr);
    setBtn('disguise', snap.look ? 'Disfarçado' : 'Disfarce', snap.look ? 0 : snap.disgcd || 0, R.disguiseCooldown, !!snap.look, !pr);
    const s = snap.sab, al = $('alert'); al.hidden = !s;
    if (s) { al.className = s.k; const left = s.fix.filter(x => !x).length; $('altext').textContent = SAB[s.k].a + (s.k === 'leak' && left === 1 ? ' Falta um!' : ''); $('altime').textContent = s.left ? s.left + 's' : ''; }
    $('game').className = s ? 'sab-' + s.k : snap.ox < 15 ? 'sab-leak' : '';
    $('ghosttag').hidden = !snap.dead;
  }
  function act(a) {
    if (phase !== 'play' || !snap || gameOpen || !$('banner').hidden) return;
    if (a === 'sabot') return role.pred && !snap.dead ? toggleMap() : undefined;
    if (btn[a] && (btn[a].b.disabled || btn[a].b.hidden)) return;
    if (a === 'use') {
      const t = target();
      if (!t || t.off) return;
      closeMap();
      if (t.k === 'bell') return tx({ t: 'bell' });
      if (t.k === 'vent') return tx({ t: 'vent' });
      if (t.k === 'fix') return openGame(t.f.g, t.f.n, () => tx({ t: 'fix', i: t.i }));
      const s = MAP.stations[t.s];
      return openGame(s.g, s.n, () => tx({ t: 'task', s: t.s }));
    }
    if (a === 'dash') { dashUntil = performance.now() / 1000 + RULES.dashSeconds; SFX.dash(); spawn('bub', pos.x, pos.y, 14, { v: 70, r: 6, m: 0.9, s: 24 }); return tx({ t: 'dash' }); }
    if (a === 'job') return tx({ t: role.job === 'engenheiro' ? 'vent' : 'ability' });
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
    const o = el('button', 'btn', 'Sair aqui'); o.append(el('kbd', '', 'E')); o.dataset.k = 'E'; o.onclick = () => { o.blur(); tx({ t: 'vent', to: -1 }); };
    v.replaceChildren(el('p', '', 'Tubo: ' + MAP.vents[snap.vent].at), ...list, o);
  }

  // ---- mapa (e painel de sabotagem do predador)
  let mapOpen = false; const mapEl = {};
  function toggleMap() { mapOpen ? closeMap() : openMap(); }
  function closeMap() { mapOpen = false; $('map').hidden = true; }
  function openMap() {
    if (!snap || phase !== 'play' || gameOpen) return;
    mapOpen = true; const pr = role.pred && !snap.dead, short = n => n.replace('Jardim de ', '').replace(' de Algas', '').replace(' Central', '');
    $('maptitle').textContent = pr ? 'Sabotagem' : 'Mapa da estação';
    $('maphint').textContent = pr ? 'Clique em uma sala para trancar as portas dela por ' + RULES.lockSeconds + ' segundos.' : 'Pontos amarelos são suas tarefas.';
    $('mapsvg').innerHTML = MAP.halls.map(h => '<rect class="hl" x="' + h[0] + '" y="' + h[1] + '" width="' + h[2] + '" height="' + h[3] + '"/>').join('')
      + MAP.rooms.map((r, i) => '<g class="rm" data-i="' + i + '"><rect x="' + r.x + '" y="' + r.y + '" width="' + r.w + '" height="' + r.h + '" rx="26" style="--c:' + r.c + '"/><text x="' + (r.x + r.w / 2) + '" y="' + (r.y + r.h / 2 + 18) + '">' + short(r.n) + '</text></g>').join('') + '<g id="mapdots"></g>';
    $('mapsvg').setAttribute('class', pr ? 'pred' : '');
    for (const g of $('mapsvg').querySelectorAll('.rm')) { mapEl[g.dataset.i] = g; if (pr) g.onclick = () => { if (snap.lockcd > 0) return SFX.bad(); tx({ t: 'lock', r: +g.dataset.i }); SFX.tick(); }; }
    $('sabs').hidden = !pr;
    $('sabs').replaceChildren(...Object.entries(SAB).map(([k, s]) => { const b = el('button', 'sab'); b.dataset.k = k; b.innerHTML = icon(s.i); const d = el('div'); d.append(el('b', '', s.n), el('small', '', s.d)); b.append(d); b.onclick = () => { tx({ t: 'sab', k }); closeMap(); }; return b; }));
    $('map').hidden = false; drawMap();
  }
  function drawMap() {
    const pr = role.pred && !snap.dead; let s = '';
    if (!jammed()) for (const k of role.tasks) if (!k.d) { const q = MAP.stations[k.s]; s += '<circle class="tk" cx="' + q.x + '" cy="' + q.y + '" r="26"/>'; }
    if (role.pred || role.job === 'engenheiro') for (const v of MAP.vents) s += '<rect class="vt" x="' + (v.x - 20) + '" y="' + (v.y - 20) + '" width="40" height="40" rx="8"/>';
    if (snap.sab) MAP.fix[snap.sab.k].forEach((f, i) => { if (!snap.sab.fix[i]) s += '<circle class="fx" cx="' + f.x + '" cy="' + f.y + '" r="38"/>'; });
    s += '<circle class="me" cx="' + pos.x + '" cy="' + pos.y + '" r="30" style="fill:' + COLOR[who(me).av] + '"/>';
    $('mapdots').innerHTML = s;
    MAP.rooms.forEach((_, i) => mapEl[i].classList.toggle('lock', snap.lk.includes(i)));
    $('mapsvg').classList.toggle('wait', pr && snap.lockcd > 0);
    if (pr) {
      for (const b of $('sabs').children) b.disabled = !!snap.sab || snap.sabcd > 0;
      $('mapcd').textContent = (snap.sab ? 'Sabotagem em andamento.' : snap.sabcd ? 'Sabotagem em ' + snap.sabcd + ' s.' : 'Sabotagem pronta.') + (snap.lockcd ? ' Portas em ' + snap.lockcd + ' s.' : ' Portas prontas.');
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
    drawVotes(); shake = 0;
    if (m.left > m.total - 3) { banner(m.found ? 'Concha encontrada!' : 'Reunião de emergência', m.found ? who(m.found).name + ' não nada mais com a gente.' : who(m.by).name + ' tocou o sino.', m.found ? 'bad' : '', 2300, { k: 'meet', found: m.found, by: m.by }); $('banner').classList.add('slam'); } else { $('banner').hidden = true; scene = null; }
    if (m.found) { beep(300, 0.9, 'sawtooth', 90, 0.12); hiss(0.4, 500, 0.4); } else { for (let i = 0; i < 3; i++) { beep(988, 0.9, 'triangle', 0, 0.09, i * 0.35); beep(1480, 0.6, 'sine', 0, 0.05, i * 0.35); } }
  }
  function drawVotes() {
    const dead = deadSet.has(me), can = !dead && !myVote, keep = $('votes').scrollTop;
    const list = room.players.map(p => {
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
    $('chat').append(d); $('chat').scrollTop = 1e9; if (m.id !== me) beep(720, 0.06, 'sine', 900, 0.05);
  }
  $('chatform').onsubmit = e => { e.preventDefault(); const v = $('say').value.trim(); if (v) tx({ t: 'chat', m: v }); $('say').value = ''; };
  let lastSec = 0;
  setInterval(() => { if (phase !== 'meet') return; const s = Math.max(0, Math.ceil((meetEnd - Date.now()) / 1000)); $('mTime').textContent = s + 's'; $('mbar').style.width = Math.min(100, s / meetTotal * 100) + '%'; $('mTime').className = s <= 10 ? 'low' : ''; if (s !== lastSec && s <= 5 && s > 0) SFX.tick(); lastSec = s; }, 250);

  function showResult(m) {
    phase = 'result'; $('meet').hidden = true;
    const n = Object.entries(m.count).sort((a, b) => b[1] - a[1]).map(c => (c[0] === 'skip' ? 'Pular' : who(c[0]).name) + ': ' + c[1]).join('  ·  ');
    const rest = m.rest === null ? '' : m.rest === 0 ? 'Não sobrou nenhum predador.' : m.rest === 1 ? 'Ainda resta 1 predador.' : 'Ainda restam ' + m.rest + ' predadores.';
    if (m.out) {
      banner('', '', m.pred === null ? '' : m.pred ? 'good' : 'bad', 0, { k: 'eject', id: m.out }); hiss(1.2, 500, 0.4);
      const msg = who(m.out).name + (m.pred === null ? ' foi para fora da estação.' : m.pred ? ' era um predador!' : ' não era um predador...');
      for (let i = 1; i <= msg.length; i++) setTimeout(() => { if (phase === 'result') { $('b1').textContent = msg.slice(0, i); if (i % 2) beep(340, 0.03, 'square', 0, 0.02); } }, 1100 + i * 55);
      setTimeout(() => { if (phase === 'result') $('b2').textContent = rest + '\n' + n; }, 1500 + msg.length * 55);
    } else banner('Ninguém saiu', 'Empate ou maioria pulou. ' + rest + '\n' + n, '', 0, { k: 'none' });
  }
  function showEnd(m) {
    phase = 'end'; closeAll();
    const won = role && (m.side === 'pred') === role.pred, cls = won ? 'good' : 'bad';
    $('end').className = 'overlay ' + cls; $('end').hidden = false;
    $('e0').textContent = role ? (won ? 'Vitória' : 'Derrota') : 'Fim de jogo';
    $('e1').textContent = m.side === 'pred' ? (m.preds.length > 1 ? 'Os predadores venceram' : 'O predador venceu') : 'O cardume venceu';
    $('e2').textContent = m.why;
    $('e3').replaceChildren(...m.stats.map(([id, n, dead, job]) => {
      const p = who(id), pr = m.preds.includes(id), d = el('div', 'stat' + (pr ? ' pred' : '') + (dead ? ' out' : '')); d.style.setProperty('--c', COLOR[p.av]);
      d.append(pic(p, 44, { evil: pr }), el('b', '', p.name), el('small', '', pr ? 'Predador · ' + (n === 1 ? '1 mordida' : n + ' mordidas') : (job ? JOB[job].n + ' · ' : '') + (n === 1 ? '1 tarefa' : n + ' tarefas'))); return d;
    }));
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
  function openGame(g, title, done) {
    closeGame(); gameOpen = true; sendInput();
    $('gtitle').textContent = title; $('mini').hidden = false; $('gdone').hidden = true;
    let ended = false;
    GAMES[g]($('gbody'), () => {
      if (ended) return;
      ended = true; $('ghelp').textContent = 'Pronto!'; $('gdone').hidden = false;
      later(650, () => { closeGame(); done(); });
    }, s => { $('ghelp').textContent = s; });
  }
  $('gclose').onclick = () => closeGame();

  const GAMES = {
    trim(b, win, help) {
      help('Arranque as algas 🌿 e deixe as conchas 🐚 em paz.');
      const f = el('div', 'field'); b.append(f);
      let left = 0;
      const add = weed => {
        const x = el('button', 'thing sway', weed ? '🌿' : '🐚');
        x.style.left = 4 + rnd(82) + '%'; x.style.top = 4 + rnd(76) + '%'; x.style.animationDelay = -rnd(20) / 10 + 's';
        if (weed) { left++; x.style.zIndex = 2; }
        x.onclick = () => { if (x.dataset.gone) return; if (weed) { x.dataset.gone = 1; x.className = 'thing yank'; later(300, () => x.remove()); beep(300 + rnd(200), 0.1); if (--left === 0) win(); } else { SFX.bad(); add(true); } };
        f.append(x);
      };
      for (let i = 0; i < 8; i++) add(true);
      for (let i = 0; i < 5; i++) add(false);
    },
    tune(b, win, help) {
      help('Ajuste os dois controles até a onda clara cobrir a escura.');
      const c = el('canvas'); c.width = 840; c.height = 320; c.className = 'wave';
      const mk = n => { const l = el('label', 'slide', n), i = el('input'); i.type = 'range'; i.min = 0; i.max = 100; i.value = rnd(2) ? rnd(15) : 85 + rnd(15); l.append(i); return [l, i]; };
      const [l1, a] = mk('Frequência'), [l2, h] = mk('Força'), ta = 30 + rnd(40), th = 35 + rnd(35);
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
    mix(b, win, help) {
      const goal = 11 + rnd(12); let v = 0, n = 0;
      const jar = el('div', 'jar'), liq = el('i'), mark = el('u'), o = el('div', 'big'), row = el('div', 'row'); jar.append(liq, mark, o); b.append(jar, row); mark.style.bottom = goal / 30 * 100 + '%';
      const up = () => { o.textContent = v + ' / ' + goal + ' ml'; liq.style.height = Math.min(100, v / 30 * 100) + '%'; help('Chegue exatamente em ' + goal + ' ml usando no máximo 9 doses. Doses: ' + n); };
      for (const d of [3, 5, -4]) {
        const x = el('button', 'btn', (d > 0 ? '+' : '') + d);
        x.onclick = () => { if (v === goal) return; v = Math.max(0, v + d); n++; beep(250 + v * 15, 0.12); if (v !== goal && n >= 9) { v = n = 0; SFX.bad(); } up(); if (v === goal) win(); };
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
        const hit = v > lo && v < lo + 22; z.classList.toggle('hit', hit);
        n.style.left = v + '%'; ok = Math.max(0, ok + (hit ? 1.3 : -0.5)); pi.style.width = Math.min(100, ok) + '%';
        if (ok >= 100) win();
      });
    },
    sort(b, win, help) {
      const G = ['🌿', '🍃', '🌱', '☘️'], L = ['🥫', '🔩', '👟', '🔋'];
      let good = 0, alga;
      const o = el('div', 'big'), row = el('div', 'row'); b.append(o, row);
      const next = () => { help('Mande cada item para o lugar certo. ' + good + ' de 9'); alga = rnd(2) === 0; o.textContent = (alga ? G : L)[rnd(4)]; o.classList.remove('drop'); void o.offsetWidth; o.classList.add('drop'); };
      for (const [n, k] of [['🍲 Panela', true], ['🗑️ Lixeira', false]]) {
        const x = el('button', 'btn', n);
        x.onclick = () => { if (good >= 9) return; if (k === alga) { good++; beep(450, 0.08); } else { good = Math.max(0, good - 2); SFX.bad(); } if (good >= 9) { o.textContent = '🍲'; win(); } else next(); };
        row.append(x);
      }
      next();
    },
    timing(b, win, help) {
      const m = el('div', 'meter'), z = el('i', 'zone'), n = el('i', 'needle'), k = el('button', 'btn wide', 'Travar');
      m.append(z, n); b.append(m, k);
      let hit = 0, t = 0, v = 0, lo;
      const place = () => { lo = 8 + rnd(68); z.style.left = lo + '%'; z.style.width = '17%'; help('Aperte quando a agulha passar pela faixa verde. ' + hit + ' de 3'); };
      k.onclick = () => { if (hit >= 3) return; if (v > lo - 1 && v < lo + 17) { hit++; beep(500, 0.1); } else { hit = Math.max(0, hit - 1); SFX.bad(); } place(); if (hit >= 3) win(); };
      every(25, () => { t += 0.045 + hit * 0.008; v = 49 + Math.sin(t) * 49; n.style.left = v + '%'; });
      place();
    },
    pairs(b, win, help) {
      help('Ache os pares de caixas.');
      const f = ['⚓', '🔧', '💡', '🧭'], d = [...f, ...f].map(v => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map(x => x[1]), g = el('div', 'cards');
      let open = [], ok = 0; b.append(g);
      d.forEach(v => {
        const x = el('button', 'card', '');
        x.onclick = () => {
          if (open.length === 2 || x.textContent) return;
          x.textContent = v; x.classList.add('up'); open.push(x); beep(350, 0.06);
          if (open.length < 2) return;
          if (open[0].textContent === v) { open.forEach(q => q.classList.add('ok')); open = []; beep(620, 0.12); if (++ok === 4) win(); }
          else later(650, () => { open.forEach(q => { q.textContent = ''; q.classList.remove('up'); }); open = []; });
        };
        g.append(x);
      });
    },
    feed(b, win, help) {
      const f = el('div', 'field'); b.append(f); let left = 6; help('Toque nos peixes famintos para alimentar.');
      const fish = Array.from({ length: 6 }, (_, i) => {
        const x = el('button', 'thing'), o = { x: rnd(80), y: rnd(75), vx: (0.5 + Math.random() * 0.6) * (rnd(2) ? 1 : -1), vy: 0.3 + Math.random() * 0.4, e: x }; o.o = { mv: true, f: 1 };
        x.append(pic({ av: [2, 3, 8][i % 3], hat: 0 }, 50, o.o)); x.setAttribute('aria-label', 'Peixe');
        x.onpointerdown = () => { if (o.fed) return; o.fed = true; x.replaceChildren('💖'); x.classList.add('heart'); beep(500, 0.12, 'sine', 800); if (--left === 0) win(); };
        f.append(x); return o;
      });
      every(30, () => fish.forEach(o => {
        if (o.fed) return;
        o.x += o.vx; o.y += o.vy; if (o.x < 0 || o.x > 85) o.vx *= -1; if (o.y < 0 || o.y > 78) o.vy *= -1;
        o.x = Math.max(0, Math.min(85, o.x)); o.y = Math.max(0, Math.min(78, o.y));
        o.e.style.left = o.x + '%'; o.e.style.top = o.y + '%'; o.o.f = o.vx > 0 ? 1 : -1;
      }));
    },
    wires(b, win, help) {
      help('Ligue cada cabo ao conector da mesma cor. Toque na esquerda e depois na direita.');
      const C = ['#ff6b57', '#ffd58a', '#7fe0c8', '#4f9dff'], S = ['▲', '●', '■', '◆'], mix = () => [0, 1, 2, 3].map(i => [Math.random(), i]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
      const f = el('div', 'wires'), L = mix(), R = mix(); let sel = -1, ok = 0; b.append(f);
      f.innerHTML = '<svg viewBox="0 0 100 100" preserveAspectRatio="none"></svg>';
      const plug = (c, i, side) => { const x = el('button', 'plug ' + side, S[c]); x.style.background = C[c]; x.style.top = 6 + i * 24 + '%'; f.append(x); return x; };
      const lb = L.map((c, i) => { const x = plug(c, i, 'l'); x.onclick = () => { if (x.dataset.ok) return; lb.forEach(q => q.classList.remove('on')); x.classList.add('on'); sel = i; beep(300, 0.06); }; return x; });
      R.forEach((c, i) => { const x = plug(c, i, 'r'); x.onclick = () => {
        if (sel < 0 || x.dataset.ok) return;
        if (L[sel] !== c) { SFX.bad(); lb[sel].classList.remove('on'); sel = -1; return; }
        const y0 = 15 + sel * 24, y1 = 15 + i * 24; f.firstChild.insertAdjacentHTML('beforeend', '<path d="M12 ' + y0 + ' C45 ' + y0 + ' 55 ' + y1 + ' 88 ' + y1 + '" stroke="' + C[c] + '"/>');
        x.dataset.ok = lb[sel].dataset.ok = 1; lb[sel].classList.remove('on'); sel = -1; beep(500 + ok * 90, 0.12); if (++ok === 4) win();
      }; });
    },
    simon(b, win, help) {
      const N = [330, 415, 494, 659], g = el('div', 'simon'), seq = [rnd(4), rnd(4)]; let at = -1; b.append(g);
      const pads = N.map((f, i) => { const x = el('button', 'pad p' + i); x.setAttribute('aria-label', 'Nota ' + (i + 1)); x.onclick = () => {
        if (at < 0) return; lit(i, 180);
        if (seq[at] !== i) { at = -1; SFX.bad(); help('Quase! Ouça de novo.'); return later(900, play); }
        if (++at === seq.length) { at = -1; if (seq.length === 4) return win(); seq.push(rnd(4)); later(700, play); }
      }; g.append(x); return x; });
      const lit = (i, ms) => { pads[i].classList.add('lit'); beep(N[i], ms / 1000 + 0.12, 'sine', N[i] * 0.94, 0.12); later(ms, () => pads[i].classList.remove('lit')); };
      const play = () => { help('Ouça a baleia...'); seq.forEach((i, k) => later(350 + k * 520, () => lit(i, 330))); later(350 + seq.length * 520, () => { at = 0; help('Agora repita: ' + seq.length + ' notas.'); }); };
      play();
    },
    wipe(b, win, help) {
      help('Esfregue o vidro até sair toda a sujeira.');
      const f = el('div', 'field'), c = el('canvas', 'grime'); c.width = 440; c.height = 260; f.append(...[1, 4, 8].map((av, i) => { const p = pic({ av, hat: 0 }, 70, { f: i % 2 ? 1 : -1 }); p.style.cssText += 'position:absolute;left:' + (10 + i * 32) + '%;top:' + (20 + i * 14) + '%'; return p; }), c); b.append(f);
      const g = c.getContext('2d'), GX = 11, GY = 6, clean = new Set(); let old = null, won = false;
      g.fillStyle = '#4b6a3f'; g.fillRect(0, 0, 440, 260); for (let i = 0; i < 260; i++) { g.fillStyle = ['rgba(120,150,80,.5)', 'rgba(50,75,45,.6)', 'rgba(90,110,60,.6)'][i % 3]; g.beginPath(); g.arc(Math.random() * 440, Math.random() * 260, 6 + Math.random() * 16, 0, TAU); g.fill(); }
      g.globalCompositeOperation = 'destination-out'; g.lineCap = 'round'; g.lineWidth = 56;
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
  const HOT = { KeyE: 'use', KeyQ: 'bite', KeyF: 'sabot', KeyC: 'ink', KeyV: 'disguise', KeyG: 'job', Space: 'dash', KeyR: 'report' };
  function dir() {
    if (gameOpen || phase !== 'play' || (snap && snap.vent !== null)) return [0, 0];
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
    if (snap && snap.vent !== null) { const b = [...$('vent').querySelectorAll('button')].find(q => q.dataset.k === (n ? n[2] : e.code === 'KeyE' || e.code === 'KeyG' ? 'E' : '')); if (b) b.click(); return; }
    if (e.code === 'KeyM' || e.code === 'Tab') return toggleMap();
    if (n) return emote(n[2] - 1);
    if (HOT[e.code]) act(HOT[e.code]);
  });
  window.addEventListener('keyup', e => { if (KEY[e.code]) keys[KEY[e.code]] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; joy = null; });
  const cv = $('cv'), cx = cv.getContext('2d');
  cv.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse' && !joy) { joy = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 }; cv.setPointerCapture(e.pointerId); } });
  cv.addEventListener('pointermove', e => { if (joy && e.pointerId === joy.id) { joy.dx = e.clientX - joy.x; joy.dy = e.clientY - joy.y; } });
  for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, e => { if (joy && e.pointerId === joy.id) joy = null; });

  // ---- desenho
  let W = 0, H = 0, S = 1, dpr = 1;
  const FS = 0.5, fog = document.createElement('canvas'), fx = fog.getContext('2d'), bg = $('bg'), bx = bg.getContext('2d'), sc = $('scene'), sx = sc.getContext('2d');
  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1); W = window.innerWidth; H = window.innerHeight; S = Math.max(W, H * 1.35) / 1200;
    for (const c of [cv, sc]) { c.width = W * dpr; c.height = H * dpr; }
    bg.width = W; bg.height = H; fog.width = Math.ceil(W * FS); fog.height = Math.ceil(H * FS);
  }
  window.addEventListener('resize', resize); resize();

  let world = null;
  const hullPath = new Path2D();
  for (const [x, y, w, h] of [...MAP.halls, ...MAP.rooms.map(r => [r.x, r.y, r.w, r.h])]) hullPath.rect(x - 14, y - 54, w + 28, h + 70);
  // mancha de luz reaproveitada
  const glows = {};
  function glow(c, x, y, r, a) {
    if (!glows[c]) { const k = document.createElement('canvas'); k.width = k.height = 128; const g = k.getContext('2d'), q = g.createRadialGradient(64, 64, 0, 64, 64, 64); q.addColorStop(0, c); q.addColorStop(1, c.length === 7 ? c + '00' : 'transparent'); g.fillStyle = q; g.fillRect(0, 0, 128, 128); glows[c] = k; }
    cx.globalAlpha = a; cx.drawImage(glows[c], x - r, y - r, r * 2, r * 2); cx.globalAlpha = 1;
  }
  // reflexos de água no chão (textura que se repete sem emenda)
  const caustic = (() => {
    const N = 192, k = document.createElement('canvas'); k.width = k.height = N; const g = k.getContext('2d'), im = g.createImageData(N, N), P = Array.from({ length: 20 }, () => [Math.random() * N, Math.random() * N]);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let a = 1e9, b = 1e9; for (const p of P) { let dx = Math.abs(p[0] - x), dy = Math.abs(p[1] - y); dx = Math.min(dx, N - dx); dy = Math.min(dy, N - dy); const d = Math.sqrt(dx * dx + dy * dy); if (d < a) { b = a; a = d; } else if (d < b) b = d; } const v = Math.max(0, 1 - (b - a) / 9), i = (y * N + x) * 4; im.data[i] = 190; im.data[i + 1] = 255; im.data[i + 2] = 245; im.data[i + 3] = v * v * 255; }
    g.putImageData(im, 0, 0); return cx.createPattern(k, 'repeat');
  })();
  const floorPath = new Path2D(); for (const [x, y, w, h] of [...MAP.halls, ...MAP.rooms.map(r => [r.x, r.y, r.w, r.h])]) floorPath.rect(x, y, w, h);

  const rr = (g, x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  const ICON = { trim: '🌿', tune: '📡', mix: '🧪', hold: '🌡️', sort: '🍲', timing: '🔒', pairs: '📦', feed: '🐟', wires: '🔌', simon: '🐋', wipe: '🧽', crank: '💡', patch: '💧' };
  function consoleAt(x, y, g, col, on, t) {
    cx.save(); cx.translate(x, y);
    cx.fillStyle = 'rgba(0,0,0,.35)'; cx.beginPath(); cx.ellipse(0, 25, 34, 10, 0, 0, TAU); cx.fill();
    A.poly(cx, [[-20, -4], [20, -4], [26, 25], [-26, 25]], '#3d6575', 3); A.poly(cx, [[-14, 6], [14, 6], [17, 19], [-17, 19]], '#264654', 2);
    cx.fillStyle = on ? col : '#5b8a97'; for (let i = -1; i <= 1; i++) { cx.globalAlpha = on && (Math.floor(t * 3) + i) % 3 === 0 ? 1 : 0.45; cx.beginPath(); cx.arc(i * 8, 12, 2.4, 0, TAU); cx.fill(); } cx.globalAlpha = 1;
    rr(cx, -27, -34, 54, 38, 9); A.paint(cx, '#6f98a4', 3); rr(cx, -22, -29, 44, 28, 6); A.paint(cx, on ? '#12384a' : '#0d2836', 2);
    cx.globalAlpha = on ? 1 : 0.5; cx.fillStyle = '#fff'; cx.font = '20px ' + FONT; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(ICON[g], 0, -14); cx.globalAlpha = 1;
    if (on) {
      rr(cx, -27, -34, 54, 38, 9); cx.strokeStyle = col; cx.lineWidth = 3; cx.globalAlpha = 0.6 + Math.sin(t * 4) * 0.4; cx.stroke(); cx.globalAlpha = 1;
      const b = -48 - Math.abs(Math.sin(t * 3)) * 8; A.poly(cx, [[-9, b - 10], [9, b - 10], [0, b]], col, 2.6);
    }
    cx.restore();
  }
  function bellAt(x, y, on, t) {
    cx.save(); cx.translate(x, y); cx.fillStyle = 'rgba(0,0,0,.35)'; cx.beginPath(); cx.ellipse(0, 24, 44, 15, 0, 0, TAU); cx.fill();
    A.oval(cx, 0, 18, 40, 15, '#7e6a45', 3); A.oval(cx, 0, 13, 33, 11, '#a88f5e', 2.4);
    cx.rotate(on ? Math.sin(t * 3) * 0.09 : 0);
    A.limb(cx, 0, 4, 0, 6, 0, 10, 5, '#8a5a22');
    cx.beginPath(); cx.moveTo(-23, 6); cx.bezierCurveTo(-16, -2, -19, -31, 0, -33); cx.bezierCurveTo(19, -31, 16, -2, 23, 6); cx.closePath();
    const k = cx.createLinearGradient(-22, 0, 22, 0); k.addColorStop(0, '#c98b25'); k.addColorStop(0.35, '#ffe08a'); k.addColorStop(1, '#b8761c'); A.paint(cx, k, 3); A.oval(cx, 0, -35, 5, 5, '#ffd15c', 2.6);
    cx.strokeStyle = '#8a5a22'; cx.lineWidth = 2.4; cx.beginPath(); cx.moveTo(-18, -2); cx.quadraticCurveTo(0, 4, 18, -2); cx.stroke();
    cx.restore();
  }
  function ventAt(v, t, dt, usable) {
    const key = v.x + ',' + v.y, o = ventFx[key] = Math.max(0, (ventFx[key] || 0) - dt * 1.8), s = Math.sin(o * Math.PI);
    cx.save(); cx.translate(v.x, v.y); A.oval(cx, 0, 3, 34, 25, '#1a3a48', 3); A.oval(cx, 0, 0, 32, 23, '#6c929e', 3); A.oval(cx, 0, 0, 24, 16, '#061722', 2);
    cx.translate(0, -s * 20); cx.scale(1, 1 - s * 0.55); A.oval(cx, 0, 0, 24, 16, '#355a69', 2.4); cx.strokeStyle = '#0a1f2b'; cx.lineWidth = 4; for (let i = -2; i <= 2; i++) { const w = Math.sqrt(1 - (i * 5.5 / 15) ** 2) * 18; cx.beginPath(); cx.moveTo(-w, i * 5.5); cx.lineTo(w, i * 5.5); cx.stroke(); }
    cx.restore();
    if (usable) { cx.strokeStyle = '#ff8a7a'; cx.globalAlpha = 0.35 + Math.sin(t * 3) * 0.2; cx.lineWidth = 3; cx.beginPath(); cx.ellipse(v.x, v.y, 40, 30, 0, 0, TAU); cx.stroke(); cx.globalAlpha = 1; }
  }
  function doorAt(d, k) {
    const hor = d.w > d.h, L = (hor ? d.w : d.h) / 2 * k;
    for (const s of [0, 1]) {
      const x = hor ? (s ? d.x + d.w - L : d.x) : d.x, y = hor ? d.y - 14 : (s ? d.y + d.h - L : d.y) - 14, w = hor ? L : d.w, h = hor ? d.h + 14 : L + (s ? 14 : 0);
      cx.fillStyle = '#c0503f'; cx.fillRect(x, y, w, h); cx.save(); cx.beginPath(); cx.rect(x, y, w, h); cx.clip(); cx.strokeStyle = '#ffd58a'; cx.lineWidth = 6; for (let i = -140; i < 260; i += 22) { cx.beginPath(); cx.moveTo(d.x + i, y - 5); cx.lineTo(d.x + i - 130, y + 125); cx.stroke(); } cx.restore();
      cx.strokeStyle = '#0a1b27'; cx.lineWidth = 3; cx.strokeRect(x, y, w, h);
    }
  }
  function gear(x, y, r, n, a, c) { cx.save(); cx.translate(x, y); cx.rotate(a); cx.beginPath(); for (let i = 0; i < n * 2; i++) { const b = i / n * Math.PI, q = i % 2 ? r : r * 0.8; cx.lineTo(Math.cos(b - 0.08) * q, Math.sin(b - 0.08) * q); cx.lineTo(Math.cos(b + 0.1) * q, Math.sin(b + 0.1) * q); } cx.closePath(); A.paint(cx, c, 3); for (let i = 0; i < 4; i++) { cx.fillStyle = 'rgba(0,0,0,.35)'; cx.beginPath(); cx.arc(Math.cos(i * TAU / 4) * r * 0.45, Math.sin(i * TAU / 4) * r * 0.45, r * 0.16, 0, TAU); cx.fill(); } A.oval(cx, 0, 0, r * 0.2, r * 0.2, '#1c130a', 0); cx.restore(); }
  function minnow(x, y, s, f, c, t) { cx.fillStyle = c; cx.beginPath(); cx.ellipse(x, y, s, s * 0.5, 0, 0, TAU); cx.fill(); const w = Math.sin(t * 12 + x) * s * 0.3; cx.beginPath(); cx.moveTo(x - f * s * 0.7, y); cx.lineTo(x - f * s * 1.7, y - s * 0.6 + w); cx.lineTo(x - f * s * 1.7, y + s * 0.6 + w); cx.fill(); }

  // partes vivas de cada sala
  const LIVE = {
    domo(r, mx, my, t) { glow('#7fe0c8', mx, my, 230, 0.13 + Math.sin(t) * 0.03); },
    coral(r, mx, my, t) {
      const C = ['#ff8fb0', '#ffc27a', '#b98cf0'];
      for (let i = 0; i < 7; i++) { const x = r.x + 60 + i * 61, y = r.y + r.h - 16 - (i % 2) * 14; for (let k = -2; k <= 2; k++) { const s = Math.sin(t * 1.6 + i + k * 0.5) * 6; cx.strokeStyle = C[i % 3]; cx.lineWidth = 5; cx.lineCap = 'round'; cx.beginPath(); cx.moveTo(x + k * 3, y); cx.quadraticCurveTo(x + k * 6, y - 14, x + k * 8 + s, y - 24); cx.stroke(); } }
      glow('#ff8fb0', mx, r.y + r.h, 200, 0.12);
    },
    sonar(r, mx, my, t) {
      cx.save(); cx.translate(mx, my); cx.rotate(t * 1.3); for (let i = 0; i < 14; i++) { cx.fillStyle = 'rgba(120,235,255,' + (0.24 * (1 - i / 14)) + ')'; cx.beginPath(); cx.moveTo(0, 0); cx.arc(0, 0, 110, -i * 0.07 - 0.07, -i * 0.07); cx.fill(); } cx.restore();
      for (let i = 0; i < 4; i++) { const a = i * 1.9 + 0.6, q = 40 + i * 19, k = 1 - ((t * 1.3 - a) / TAU % 1 + 1) % 1; cx.fillStyle = 'rgba(160,250,255,' + (1 - k < 0.55 ? 1 - (1 - k) * 1.8 : 0) + ')'; cx.beginPath(); cx.arc(mx + Math.cos(a) * q, my + Math.sin(a) * q, 5, 0, TAU); cx.fill(); }
      glow('#7fe8ff', mx, my, 200, 0.12);
    },
    lab(r, mx, my, t) { const C = ['#7fe0c8', '#b18cff', '#ff8fb0', '#8fd0ff']; for (let i = 0; i < 4; i++) { const x = r.x + 148 + i * 62; glow(C[i], x, r.y - 6, 70, 0.3 + Math.sin(t * 2 + i) * 0.1); cx.fillStyle = 'rgba(255,255,255,.75)'; for (let k = 0; k < 3; k++) { const q = (t * 0.5 + k / 3 + i * 0.2) % 1; cx.beginPath(); cx.arc(x + Math.sin(t * 3 + k * 2) * 7, r.y + 8 - q * 30, 2.4, 0, TAU); cx.fill(); } } },
    gerador(r, mx, my, t) { const on = !(snap.sab && snap.sab.k === 'dark'), a = on ? t : Math.sin(t * 9) * 0.02; gear(mx - 26, my + 8, 56, 12, a, '#c98a3c'); gear(mx + 49, my - 30, 34, 8, -a * 1.5 + 0.2, '#8b98a0'); if (on) glow('#ffc44a', mx, my, 190, 0.2 + Math.sin(t * 9) * 0.05); else if (Math.random() < 0.08) spawn('dot', mx, my, 4, { v: 150, c: '#ffe08a', r: 3, m: 0.4 }); },
    cozinha(r, mx, my, t) { for (const x of [109, 179, 269]) for (let k = 0; k < 3; k++) { const q = (t * 0.4 + k / 3 + x) % 1; cx.fillStyle = 'rgba(235,255,245,' + 0.32 * (1 - q) + ')'; cx.beginPath(); cx.arc(r.x + x + Math.sin(t * 2 + k * 2 + x) * 6, r.y - 38 - q * 40, 6 + q * 11, 0, TAU); cx.fill(); } glow('#7fe08a', mx, my + 60, 210, 0.11); },
    comporta(r, mx, my, t) { cx.save(); rr(cx, mx - 100, my - 52, 200, 120, 10); cx.clip(); cx.strokeStyle = 'rgba(170,240,255,.3)'; cx.lineWidth = 4; for (let y = 0; y < 5; y++) { cx.beginPath(); for (let x = -100; x <= 100; x += 10) cx.lineTo(mx + x, my - 38 + y * 26 + Math.sin(x * 0.06 + t * 2 + y) * 5); cx.stroke(); } cx.restore(); glow('#74dcec', mx, my, 170, 0.13); },
    deposito(r, mx, my, t) { glow('#ffd58a', r.x + 90, r.y + 30, 150, 0.14 + (Math.sin(t * 17) > 0.94 ? -0.08 : 0)); glow('#ffd58a', r.x + r.w - 90, r.y + 90, 150, 0.14); },
    aquario(r, mx, my, t) {
      cx.save(); rr(cx, mx - 120, my - 49, 240, 106, 52); cx.clip(); for (let i = 0; i < 9; i++) { const f = i % 2 ? 1 : -1, x = mx + f * (((t * (18 + i * 5) + i * 71) % 300) - 150); minnow(x, my - 34 + i * 10 + Math.sin(t * 2 + i) * 5, 8 + i % 3 * 3, f, ['#ffd58a', '#ff9f7a', '#a8f0e0'][i % 3], t); } cx.fillStyle = 'rgba(200,250,255,.1)'; cx.beginPath(); cx.ellipse(mx - 40, my - 30, 60, 12, -0.1, 0, TAU); cx.fill(); cx.restore();
      cx.save(); cx.beginPath(); cx.rect(r.x + 64, r.y - 40, 182, 32); cx.clip(); for (let i = 0; i < 4; i++) { const f = i % 2 ? 1 : -1; minnow(r.x + 155 + f * (((t * (22 + i * 6) + i * 61) % 240) - 120), r.y - 32 + i * 6, 6, f, '#ffe3a8', t); } cx.restore(); glow('#5ad1ff', mx, my, 230, 0.17);
    },
  };

  function ocean(t, cxw, cyw) {
    const vw = W / S / 2 + 60, vh = H / S / 2 + 60;
    const k = cx.createLinearGradient(0, -200, 0, MAP.h + 200); k.addColorStop(0, '#12566b'); k.addColorStop(0.5, '#0a3347'); k.addColorStop(1, '#051a28'); cx.fillStyle = k; cx.fillRect(cxw - vw, cyw - vh, vw * 2, vh * 2);
    // rochas distantes, com paralaxe
    for (let i = 0; i < 26; i++) { const x = (i * 211 % 2900) - 250 + cxw * 0.25 - 300, y = (i * 173 % 1900) - 150 + cyw * 0.25 - 190, r = 60 + i * 37 % 90; if (Math.abs(x - cxw) > vw + r || Math.abs(y - cyw) > vh + r) continue; cx.fillStyle = 'rgba(3,20,31,.45)'; cx.beginPath(); cx.ellipse(x, y, r * 1.4, r, i, 0, TAU); cx.fill(); cx.fillStyle = 'rgba(60,140,150,.1)'; cx.beginPath(); cx.ellipse(x - r * 0.2, y - r * 0.3, r, r * 0.6, i, 0, TAU); cx.fill(); }
    cx.save(); cx.globalCompositeOperation = 'lighter'; for (let i = 0; i < 9; i++) { const x = i * 330 + Math.sin(t * 0.2 + i) * 70; cx.fillStyle = 'rgba(120,230,235,' + (0.03 + Math.sin(t * 0.6 + i * 2) * 0.015) + ')'; cx.beginPath(); cx.moveTo(x, -400); cx.lineTo(x + 100, -400); cx.lineTo(x - 420, MAP.h + 300); cx.lineTo(x - 660, MAP.h + 300); cx.fill(); } cx.restore();
    for (let s = 0; s < 7; s++) { const f = s % 2 ? 1 : -1, bx0 = f * (((t * (28 + s * 6) + s * 520) % 3300) - 1650) + 1200, by0 = [40, 480, 1060, 1480, 540, 1000, 40][s]; for (let i = 0; i < 9; i++) minnow(bx0 + (i * 47 % 120) + Math.sin(t + i) * 8, by0 + (i * 29 % 70) + Math.cos(t * 1.4 + i) * 7, 7 + i % 3 * 2, f, 'rgba(150,225,230,.5)', t); }
    for (let i = 0; i < 6; i++) { const x = [690, 1560, 720, 1650, 2330, 40][i], y = [560, 540, 1060, 1040, 540, 1010][i] + Math.sin(t * 0.5 + i * 2) * 34, p = 1 + Math.sin(t * 2 + i) * 0.12; cx.strokeStyle = 'rgba(240,170,220,.4)'; cx.lineWidth = 3; for (let q = -2; q <= 2; q++) { cx.beginPath(); cx.moveTo(x + q * 7, y); cx.quadraticCurveTo(x + q * 7 + Math.sin(t * 2 + q) * 8, y + 22, x + q * 6 + Math.sin(t * 2 + q + 1) * 10, y + 44); cx.stroke(); } cx.fillStyle = 'rgba(245,170,220,.55)'; cx.beginPath(); cx.ellipse(x, y, 24 * p, 20 / p, 0, Math.PI, TAU); cx.fill(); glow('#f5aadc', x, y, 60, 0.25); }
    cx.strokeStyle = 'rgba(190,240,250,.3)'; cx.lineWidth = 1.6; for (let i = 0; i < 90; i++) { cx.beginPath(); cx.arc(i * 397 % MAP.w, MAP.h - (i * 211 + t * (12 + i % 7 * 4)) % MAP.h, 2 + i % 4, 0, TAU); cx.stroke(); }
  }

  function person(p, g, dead, t, o) {
    cx.fillStyle = 'rgba(0,0,0,.3)'; if (!dead) { cx.beginPath(); cx.ellipse(g.x, g.y + 29, 23, 7, 0, 0, TAU); cx.fill(); }
    cx.save(); cx.translate(g.x, g.y); cx.scale(1.02, 1.02);
    A.creature(cx, p.av, p.hat, { t, mv: g.mv, f: g.f, tilt: g.tilt, dead });
    if (o.shield) { cx.strokeStyle = 'rgba(127,232,255,.9)'; cx.fillStyle = 'rgba(127,232,255,.14)'; cx.lineWidth = 3; cx.beginPath(); cx.arc(0, -2, 43 + Math.sin(t * 5) * 2, 0, TAU); cx.fill(); cx.stroke(); }
    cx.font = '700 16px "Trebuchet MS",Verdana,sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.lineWidth = 4.5; cx.lineJoin = 'round'; cx.strokeStyle = 'rgba(4,18,27,.9)'; cx.fillStyle = o.mate ? '#ff8a7a' : '#f3fbfb';
    cx.strokeText(p.name, 0, -56); cx.fillText(p.name, 0, -56);
    if (o.em >= 0) { const a = Math.min(1, (g.emT = (g.emT || 0) + o.dt * 7)), s = a < 1 ? a * 1.15 : 1 + Math.sin(t * 6) * 0.04; cx.translate(30, -80); cx.scale(s, s); cx.fillStyle = '#f3fbfb'; cx.strokeStyle = '#0a1b27'; cx.lineWidth = 3; rr(cx, -22, -21, 44, 40, 15); cx.stroke(); cx.fill(); cx.beginPath(); cx.moveTo(-14, 15); cx.lineTo(-21, 30); cx.lineTo(-2, 18); cx.fill(); cx.font = '24px ' + FONT; cx.fillStyle = '#000'; cx.fillText(EMO[o.em], 0, 1); } else g.emT = 0;
    cx.restore();
  }
  // suaviza direção, inclinação e solta bolhas de quem nada
  function motion(g, dx, dy, mv, dt, ghost) {
    if (mv && Math.abs(dx) > 0.12) g.ft = dx > 0 ? 1 : -1;
    g.ft = g.ft || 1; g.f = g.f === undefined ? g.ft : g.f + (g.ft - g.f) * (1 - Math.exp(-dt * 14)); g.mv = mv;
    g.tilt = (g.tilt || 0) + ((mv ? dy * 0.3 : 0) - (g.tilt || 0)) * (1 - Math.exp(-dt * 8));
    if (mv && !ghost && Math.random() < dt * 7) spawn('bub', g.x - g.ft * 22, g.y + 6, 1, { v: 14, up: 34, r: 4, m: 1 });
  }

  function drawParts(dt) {
    parts = parts.filter(p => (p.l += dt) < p.m);
    for (const p of parts) {
      p.x += p.vx * dt; p.y += p.vy * dt; const q = Math.exp(-dt * 2.6); p.vx *= q; if (p.k !== 'bub') p.vy *= q;
      const a = 1 - p.l / p.m; cx.globalAlpha = a;
      if (p.k === 'bub') { cx.strokeStyle = p.c; cx.lineWidth = 1.8; cx.beginPath(); cx.arc(p.x + Math.sin(p.l * 8) * 3, p.y, p.r, 0, TAU); cx.stroke(); }
      else if (p.k === 'star') { cx.fillStyle = p.c; const r = p.r * 1.8 * a; cx.beginPath(); for (let i = 0; i < 8; i++) { const b = i / 8 * TAU + p.l * 3, s = i % 2 ? r * 0.4 : r; cx.lineTo(p.x + Math.cos(b) * s, p.y + Math.sin(b) * s); } cx.fill(); }
      else { cx.fillStyle = p.c; cx.beginPath(); cx.arc(p.x, p.y, p.r * a, 0, TAU); cx.fill(); }
    }
    cx.globalAlpha = 1;
    waves = waves.filter(w => (w.t += dt * 1.7) < 1);
    for (const w of waves) {
      cx.globalAlpha = 1 - w.t; cx.strokeStyle = w.c; cx.lineWidth = 8 * (1 - w.t) + 1; cx.beginPath(); cx.arc(w.x, w.y, w.r * Math.sqrt(w.t), 0, TAU); cx.stroke();
      if (w.k === 'bite') jaws(cx, w.x, w.y, 46, Math.min(1, w.t * 3.2)); cx.globalAlpha = 1;
    }
  }
  function jaws(g, x, y, r, k) { // k: 0 aberta, 1 fechada
    const o = r * 0.9 * (1 - k); g.save(); g.translate(x, y); g.fillStyle = '#fff'; g.strokeStyle = '#0a1b27'; g.lineWidth = Math.max(2, r * 0.05); g.lineJoin = 'round';
    for (const s of [-1, 1]) for (let i = -3; i <= 3; i++) { const b = s * (o + r * 0.34 - Math.abs(i) * r * 0.045); g.beginPath(); g.moveTo((i - 0.5) * r * 0.3, b); g.lineTo((i + 0.5) * r * 0.3, b); g.lineTo(i * r * 0.3 + (s > 0 ? r * 0.08 : 0), b - s * r * 0.42); g.closePath(); g.fill(); g.stroke(); }
    g.restore();
  }

  const clock = () => performance.now() / 1000;
  let lt = performance.now();
  function frame(ts) {
    requestAnimationFrame(frame);
    const dt = Math.max(0, Math.min(0.05, (ts - lt) / 1000)), t = ts / 1000; lt = ts;
    if (!bg.hidden) drawHome(t);
    drawPics(t);
    sc.hidden = !scene; if (scene) drawScene(clock() - scene.t0, t);
    sendInput();
    if (!snap || !role || $('game').hidden || phase !== 'play' || (scene && scene.k !== 'meet')) return;
    if (!world) world = paintStation(A, W * dpr > 1100 ? 1.5 : 1);
    const [ix, iy] = dir(), mv = !!(ix || iy), my = who(me);
    shut = snap.lk.length ? DOORS.filter(d => snap.lk.includes(d.r)) : [];
    // previsão local: anda na hora e corrige devagar para a posição do servidor
    const boost = clock() < dashUntil ? RULES.dashBoost : 1;
    if (mv) swim(pos, ix, iy, role.speed * dt * boost, snap.dead, shut);
    const ex = snap.me[0] - pos.x, ey = snap.me[1] - pos.y, e = Math.hypot(ex, ey);
    if (e > 150) { pos.x = snap.me[0]; pos.y = snap.me[1]; } else { const k = 1 - Math.exp(-dt * (mv ? 2 : 10)); pos.x += ex * k; pos.y += ey * k; }
    if (boost > 1 && mv) spawn('bub', pos.x, pos.y, 2, { v: 40, r: 5, m: 0.6, s: 26 });
    darkK += ((snap.sab && snap.sab.k === 'dark' ? 1 : 0) - darkK) * (1 - Math.exp(-dt * 5));

    shake = Math.max(0, shake - dt * 22); const q = CALM ? 0 : shake, Z = S * dpr, qx = Math.sin(t * 71) * q, qy = Math.cos(t * 83) * q;
    cx.setTransform(Z, 0, 0, Z, cv.width / 2 - (pos.x + qx) * Z, cv.height / 2 - (pos.y + qy) * Z);
    ocean(t, pos.x, pos.y);
    cx.drawImage(world, 0, 0, MAP.w, MAP.h);
    const vw = W / S / 2 + 80, vh = H / S / 2 + 80;
    for (const r of MAP.rooms) if (r.x - 40 < pos.x + vw && r.x + r.w + 40 > pos.x - vw && r.y - 80 < pos.y + vh && r.y + r.h + 40 > pos.y - vh) LIVE[r.k](r, r.x + r.w / 2, r.y + r.h / 2, t);
    // reflexos de água
    cx.save(); cx.clip(floorPath); cx.globalCompositeOperation = 'lighter'; cx.fillStyle = caustic;
    for (const [a, s, d] of [[0.09, 1.7, 1], [0.07, 2.3, -1]]) { cx.save(); cx.globalAlpha = a * (1 - darkK * 0.8); const ox = Math.sin(t * 0.25 * d) * 60 + t * 9 * d, oy = Math.cos(t * 0.21) * 50; cx.translate(ox, oy); cx.scale(s, s); cx.fillRect((pos.x - vw - ox) / s, (pos.y - vh - oy) / s, vw * 2 / s, vh * 2 / s); cx.restore(); }
    cx.restore();
    if (snap.sab && snap.sab.k === 'leak') {
      cx.save(); cx.clip(floorPath); cx.fillStyle = 'rgba(90,200,240,' + (0.1 + (RULES.leakSeconds - snap.sab.left) / RULES.leakSeconds * 0.26) + ')'; cx.fillRect(pos.x - vw, pos.y - vh, vw * 2, vh * 2); cx.restore();
      MAP.fix.leak.forEach((f, i) => { if (!snap.sab.fix[i] && dist(f.x, f.y) < 800) spawn('dot', f.x, f.y - 24, 2, { v: 210, c: '#a8ecff', r: 5, m: 0.6 }); });
    }
    const pipes = !snap.dead && (role.pred || (role.job === 'engenheiro' && !snap.job));
    for (const v of MAP.vents) ventAt(v, t, dt, pipes);

    // tudo que fica em pé é desenhado de trás para a frente
    const list = [], jam = jammed();
    MAP.stations.forEach((s, i) => list.push([s.y + 10, () => consoleAt(s.x, s.y, s.g, '#ffd58a', !jam && role.tasks.some(k => k.s === i && !k.d), t)]));
    for (const k in MAP.fix) MAP.fix[k].forEach((f, i) => list.push([f.y + 10, () => { const on = !!snap.sab && snap.sab.k === k && !snap.sab.fix[i]; if (on) glow('#ff6b57', f.x, f.y, 90, 0.5 + Math.sin(t * 7) * 0.25); consoleAt(f.x, f.y, f.g, '#ff6b57', on, t); }]));
    list.push([MAP.bell[1] + 12, () => { const on = !snap.dead && snap.bell === 0 && !(snap.sab && snap.sab.k === 'leak'); if (on) glow('#ffd58a', ...MAP.bell, 80, 0.35); bellAt(...MAP.bell, on, t); }]);
    for (const s of snap.sh) list.push([s[2] - 5, () => {
      const p = who(s[0]); cx.save(); cx.translate(s[1], s[2]); cx.fillStyle = COLOR[p.av]; cx.globalAlpha = 0.35; cx.beginPath(); cx.ellipse(0, 18, 46, 18, 0, 0, TAU); cx.fill(); cx.globalAlpha = 1; A.shell(cx, p.av, t); cx.restore();
      if (Math.random() < 0.06) spawn('bub', s[1], s[2] - 8, 1, { v: 10, up: 40, r: 4, m: 1.2 });
    }]);
    const seen = {};
    for (const o of snap.pl) {
      const g = ghosts[o[0]] || { x: o[1], y: o[2] }, k = 1 - Math.exp(-dt * 16), dx = o[1] - g.x, dy = o[2] - g.y, d = Math.hypot(dx, dy);
      if (d > 220) { g.x = o[1]; g.y = o[2]; } else { g.x += dx * k; g.y += dy * k; }
      seen[o[0]] = g; motion(g, dx / (d || 1), dy / (d || 1), d > 2, dt, o[3]);
      list.push([g.y + 24, () => person(who(o[0]), g, o[3], t, { em: o[4], shield: o[5], dt, mate: role.pred && role.mates.includes(o[0]) })]);
    }
    ghosts = seen;
    mine.x = pos.x; mine.y = pos.y; motion(mine, ix, iy, mv, dt, snap.dead);
    if (snap.vent === null) list.push([pos.y + 25, () => { const look = snap.look ? who(snap.look) : my; person({ av: look.av, hat: look.hat, name: snap.look ? look.name + ' (você)' : my.name }, mine, snap.dead, t, { em: snap.em, shield: snap.sd, dt, mate: role.pred }); }]);
    list.sort((a, b) => a[0] - b[0]).forEach(o => o[1]());
    DOORS.forEach((d, i) => { const on = snap.lk.includes(d.r); doorK[i] = Math.max(0, Math.min(1, doorK[i] + (on ? dt : -dt) * 5)); if (doorK[i] > 0.02) doorAt(d, doorK[i]); });
    for (const [x, y, left] of snap.ink) {
      const a = Math.min(1, left / 1.5), born = Math.min(1, (RULES.inkSeconds - left) * 3), R = RULES.inkRadius * born;
      for (let i = 0; i < 13; i++) { const b = i * 2.4 + t * 0.12, q2 = R * (i ? 0.25 + i / 13 * 0.6 : 0); cx.globalAlpha = a * (role.pred || snap.dead ? 0.34 : 0.72); cx.fillStyle = i % 2 ? '#1a1030' : '#0d0a1c'; cx.beginPath(); cx.arc(x + Math.cos(b) * q2, y + Math.sin(b) * q2, R * (0.42 + Math.sin(t * 1.3 + i) * 0.05), 0, TAU); cx.fill(); } cx.globalAlpha = 1;
    }
    drawParts(dt);

    if (snap.vis) { // escuridão com linha de visão
      const px = W / 2 * FS, py = H / 2 * FS, R = snap.vis, K = S * FS;
      fx.setTransform(1, 0, 0, 1, 0, 0); fx.globalCompositeOperation = 'source-over'; fx.clearRect(0, 0, fog.width, fog.height); fx.fillStyle = 'rgba(2,10,17,' + (0.28 + darkK * 0.5) + ')'; fx.fillRect(0, 0, fog.width, fog.height);
      fx.setTransform(K, 0, 0, K, px - (pos.x + qx) * K, py - (pos.y + qy) * K); fx.fillStyle = 'rgba(2,10,17,' + (0.76 + darkK * 0.14) + ')'; fx.fill(hullPath);
      fx.setTransform(1, 0, 0, 1, 0, 0);
      const gr = fx.createRadialGradient(px, py, R * K * 0.5, px, py, R * K); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      fx.globalCompositeOperation = 'destination-out'; fx.fillStyle = gr; fx.beginPath();
      const solid = shut.filter(d => !inDoor(d, pos.x, pos.y, MAP.r));
      for (let i = 0; i < 300; i++) {
        const a = i / 300 * TAU, c = Math.cos(a), s = Math.sin(a); let d = 0;
        const open = q => { const x = pos.x + c * q, y = pos.y + s * q; return isFloor(x, y) && !solid.some(k => inDoor(k, x, y, 0)); };
        while (d < R && open(d)) d += 10;
        if (d > 0 && d < R) { let lo = d - 10; for (let j = 0; j < 4; j++) { const mid = (lo + d) / 2; if (open(mid)) lo = mid; else d = mid; } } // borda sem serrilhado
        d = Math.min(R, d + 12 + Math.max(0, -s) * 40); fx.lineTo(px + c * d * K, py + s * d * K);
      }
      fx.fill(); cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.imageSmoothingQuality = 'high'; cx.drawImage(fog, 0, 0, W, H);
    }
    // pulso do Vigia aparece por cima da escuridão
    if (pulse) {
      const a = clock() - pulse.t; if (a > 4.5) pulse = null; else {
        cx.setTransform(Z, 0, 0, Z, cv.width / 2 - pos.x * Z, cv.height / 2 - pos.y * Z);
        cx.strokeStyle = '#7fe8ff'; cx.lineWidth = 6; cx.globalAlpha = Math.max(0, 1 - a / 1.6); cx.beginPath(); cx.arc(pos.x, pos.y, a * 1100, 0, TAU); cx.stroke();
        for (const [x, y] of pulse.at) { const l = a - dist(x, y) / 1100; if (l < 0) continue; const f = Math.max(0, 1 - l / 3); cx.globalAlpha = f; cx.fillStyle = '#7fe8ff'; cx.beginPath(); cx.arc(x, y, 11, 0, TAU); cx.fill(); cx.lineWidth = 3; cx.beginPath(); cx.arc(x, y, 14 + (l * 34) % 40, 0, TAU); cx.stroke(); }
        cx.globalAlpha = 1;
      }
    }
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // setas apontando para os objetivos fora da tela
    const goals = jam ? [] : role.tasks.filter(k => !k.d).map(k => [MAP.stations[k.s].x, MAP.stations[k.s].y, '#ffd58a', 0]);
    if (snap.sab && !snap.dead) MAP.fix[snap.sab.k].forEach((f, i) => { if (!snap.sab.fix[i]) goals.push([f.x, f.y, '#ff6b57', 1]); });
    if (pulse) for (const [x, y] of pulse.at) goals.push([x, y, '#7fe8ff', 0]);
    for (const [gx, gy, c, big] of goals) {
      const dx = (gx - pos.x) * S, dy = (gy - pos.y) * S;
      if (Math.abs(dx) < W / 2 - 40 && Math.abs(dy) < H / 2 - 40) continue;
      const a = Math.atan2(dy, dx), R = Math.min(W, H) * 0.36 + (big ? Math.sin(t * 7) * 6 + 8 : 0), s = big ? 1.7 : 1;
      cx.save(); cx.translate(W / 2 + Math.cos(a) * R, H / 2 + Math.sin(a) * R); cx.rotate(a); cx.scale(s, s); A.poly(cx, [[13, 0], [-8, 9], [-3, 0], [-8, -9]], c, 2); cx.restore();
    }
    if (joy) { cx.strokeStyle = 'rgba(255,255,255,.4)'; cx.lineWidth = 2; cx.beginPath(); cx.arc(joy.x, joy.y, 48, 0, TAU); cx.stroke(); const d = Math.hypot(joy.dx, joy.dy) || 1, k = Math.min(1, 45 / d); cx.fillStyle = 'rgba(255,213,138,.7)'; cx.beginPath(); cx.arc(joy.x + joy.dx * k, joy.y + joy.dy * k, 20, 0, TAU); cx.fill(); }
  }

  // ---- cenas de tela cheia
  function drawHome(t) {
    A.sea(bx, W, H, t);
    for (let i = 0; i < 10; i++) { const f = i % 2 ? 1 : -1, sp = 26 + i * 7 % 40, L = W + 260, x = W / 2 + f * (((t * sp + i * L * 0.37) % L) - L / 2), y = H * (0.1 + (i * 0.17) % 0.78) + Math.sin(t * 0.7 + i) * 22, s = 0.7 + (i * 3 % 5) * 0.16; bx.save(); bx.translate(x, y); bx.scale(s, s); bx.globalAlpha = 0.45 + s * 0.4; A.creature(bx, i, (i * 5) % 9, { t, mv: true, f, tilt: Math.cos(t * 0.7 + i) * 0.12 }); bx.restore(); }
  }
  const ease = k => 1 - Math.pow(1 - Math.max(0, Math.min(1, k)), 3);
  function hero(p, x, y, s, o) { sx.save(); sx.translate(x, y); sx.scale(s, s); A.creature(sx, p.av, p.hat, o); sx.restore(); }
  function rays(x, y, c, t) { sx.save(); sx.translate(x, y); sx.rotate(t * 0.12); sx.fillStyle = c; const R = Math.max(W, H); for (let i = 0; i < 12; i++) { sx.beginPath(); sx.moveTo(0, 0); sx.arc(0, 0, R, i / 12 * TAU, (i + 0.45) / 12 * TAU); sx.fill(); } sx.restore(); }
  function drawScene(a, t) {
    sx.setTransform(dpr, 0, 0, dpr, 0, 0); sx.globalAlpha = 1; const U = Math.min(W, H) / 700, X = W / 2, Y = H * 0.33, my = who(me);
    if (scene.k === 'meet') {
      const k = ease(a * 3), h = H * 0.62 * k; sx.clearRect(0, 0, W, H); sx.fillStyle = 'rgba(3,16,25,.8)'; sx.fillRect(0, 0, W, H);
      sx.save(); sx.translate(X, H / 2); sx.rotate(-0.05); sx.fillStyle = scene.found ? '#a3253a' : '#1f7f8f'; sx.fillRect(-W, -h / 2, W * 2, h); sx.fillStyle = scene.found ? '#5e1a33' : '#0c4a5c'; sx.fillRect(-W, -h / 2 + 12, W * 2, h - 24);
      sx.fillStyle = 'rgba(255,255,255,.07)'; for (let i = 0; i < 16; i++) sx.fillRect(((i * 217 + t * 900) % (W * 2)) - W, -h / 2 + 20 + i * 37 % Math.max(1, h - 40), 190, 4); sx.restore();
      const s = 3 * U * (1 + (1 - ease(a * 4)) * 1.4); sx.save(); sx.translate(X, H * 0.4); sx.scale(s, s); sx.rotate(Math.sin(t * 20) * 0.04 * Math.max(0, 1 - a)); if (scene.found) A.shell(sx, who(scene.found).av, t); else A.creature(sx, who(scene.by).av, who(scene.by).hat, { t }); sx.restore(); return;
    }
    A.sea(sx, W, H, t, scene.mood);
    if (scene.k === 'role') {
      rays(X, Y, scene.pred ? 'rgba(255,80,90,.09)' : 'rgba(255,235,170,.07)', t);
      const mates = role ? role.mates.filter(i => i !== me) : [];
      if (scene.pred) mates.forEach((id, i) => hero(who(id), X + (i % 2 ? -1 : 1) * 210 * U, Y + 40 * U, 2.4 * U * ease(a * 2 - 0.6), { t, evil: true, f: i % 2 ? 1 : -1 }));
      else if (room) { const o = room.players.filter(p => p.id !== me); o.forEach((p, i) => { const s = i % 2 ? 1 : -1, n = Math.floor(i / 2) + 1; hero(p, X + s * (90 + n * 82) * U, Y + (20 + n * 14) * U, 1.7 * U * ease(a * 2 - n * 0.2) * (1 - n * 0.07), { t: t + i, f: -s }); }); }
      hero(my, X, Y, 4.2 * U * ease(a * 1.8) * (1 + Math.sin(t * 2) * 0.02), { t, evil: scene.pred });
    } else if (scene.k === 'bitten') {
      if (a < 0.9) { sx.fillStyle = 'rgba(120,8,24,' + (0.9 - a) + ')'; sx.fillRect(0, 0, W, H); }
      const up = ease((a - 0.9) * 0.9);
      hero(my, X, Y - up * 20 * U, 3.6 * U, { t, dead: a > 0.5, f: 1 });
      if (a < 1.3) { sx.save(); sx.globalAlpha = Math.min(1, (1.3 - a) * 2.5); jaws(sx, X, Y, 230 * U, a < 0.45 ? Math.pow(a / 0.45, 3) : 1 - ease((a - 0.6) * 1.6)); sx.restore(); }
    } else if (scene.k === 'eject') {
      const p = who(scene.id), x = -120 + (W + 240) * Math.min(1, a / 6.2), y = H * 0.27 + Math.sin(a * 1.3) * 34; sx.save(); sx.translate(x, y); sx.rotate(a * 1.5); sx.scale(2.6 * U, 2.6 * U); A.creature(sx, p.av, p.hat, { t, dead: false }); sx.restore();
      sx.strokeStyle = 'rgba(220,250,255,.6)'; sx.lineWidth = 2; for (let i = 0; i < 16; i++) { const q = (a * 0.7 + i / 16) % 1; sx.globalAlpha = 1 - q; sx.beginPath(); sx.arc(x - 40 - q * 190, y - q * 70 + Math.sin(i * 7) * 34, 4 + i % 5 * 2, 0, TAU); sx.stroke(); } sx.globalAlpha = 1;
    } else if (scene.k === 'none') {
      const n = room ? room.players.filter(p => !deadSet.has(p.id) && !p.gone) : []; n.forEach((p, i) => hero(p, X + (i - (n.length - 1) / 2) * Math.min(96 * U, W / (n.length + 1)), H * 0.28 + Math.sin(t * 2 + i) * 10, 1.7 * U, { t: t + i, f: i < n.length / 2 ? 1 : -1 }));
    } else if (scene.k === 'end') {
      rays(X, H * 0.2, scene.evil ? 'rgba(255,80,90,.08)' : 'rgba(255,235,170,.08)', t);
      const n = scene.ids, w = Math.min(120 * U, (W - 40) / n.length); n.forEach((id, i) => hero(who(id), X + (i - (n.length - 1) / 2) * w, H * 0.2 - Math.abs(Math.sin(t * 3 + i * 0.7)) * 22 * U, Math.min(2.4 * U, w / 58) * ease(a * 2 - i * 0.12), { t: t + i, evil: scene.evil, f: i < n.length / 2 ? 1 : -1 }));
      if (scene.won) for (let i = 0; i < 70; i++) { const y = ((i * 97 + a * (90 + i % 5 * 30)) % (H + 60)) - 30; sx.save(); sx.translate((i * 151) % W + Math.sin(t * 2 + i) * 18, y); sx.rotate(t * 3 + i); sx.fillStyle = COLOR[i % 10]; sx.fillRect(-5, -3, 10, 6); sx.restore(); }
    }
  }
  requestAnimationFrame(frame);

  // ---- início
  $('title').replaceChildren(...[...'Cardume'].map((c, i) => { const s = el('span', '', c); s.style.animationDelay = i * 0.13 + 's'; return s; }));
  $('name').value = pref.get('cardume-nome');
  $('create').onclick = () => enter('');
  $('joinform').onsubmit = e => { e.preventDefault(); const c = $('codein').value.trim(); if (c.length !== 4) { $('err').textContent = 'O código da sala tem 4 letras.'; return; } enter(c); };
  $('begin').onclick = () => tx({ t: 'begin' });
  $('leave').onclick = () => { tx({ t: 'leave' }); goHome(); };
  const s = store.get();
  if (s) connect({ t: 'join', code: s.code, token: s.token });
}

const CLIENT_RULES = {};
for (const k of ['dashSeconds', 'dashCooldown', 'dashBoost', 'pulseCooldown', 'shieldCooldown', 'examineCooldown', 'ventCooldown', 'inkSeconds', 'inkCooldown', 'inkRadius', 'disguiseCooldown', 'lockSeconds', 'leakSeconds']) CLIENT_RULES[k] = CFG[k];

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
.pic{display:block;flex:none}
#bg{position:fixed;inset:0;width:100%;height:100%}
.page{position:relative;min-height:100%;display:grid;place-items:center;padding:24px 16px}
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

#game{position:fixed;inset:0;overflow:hidden}#cv,#scene{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none}#scene{z-index:6;pointer-events:none}
#game::after{content:"";position:absolute;inset:0;pointer-events:none;box-shadow:inset 0 0 130px rgba(0,8,14,.65)}
#game.sab-leak::after{animation:alarm 1.1s ease-in-out infinite}#game.sab-jam::after{background:repeating-linear-gradient(0deg,rgba(160,240,255,.05) 0 2px,transparent 2px 5px);animation:flick .16s steps(2) infinite}
.hud{position:absolute;top:12px;left:12px;width:min(280px,56vw);display:grid;gap:8px;pointer-events:none;z-index:1}
.bars,#tasks{background:rgba(6,28,40,.84);border:2px solid rgba(47,96,116,.7);border-radius:16px;padding:10px 12px}
.bars{display:grid;gap:7px}.bar{display:grid;grid-template-columns:66px 1fr 42px;gap:8px;align-items:center;font-size:14px}.bar span:last-child{text-align:right;font-variant-numeric:tabular-nums}
.bar span:nth-child(2){height:14px;background:#04141d;border-radius:8px;overflow:hidden;padding:2px}.bar i{display:block;height:100%;border-radius:6px;transition:width .4s;background-size:200% 100%!important;animation:flow 2.4s linear infinite}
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
.act kbd{position:absolute;top:-5px;left:50%;margin-left:16px;font:700 11px Consolas,monospace;background:#0a1b27;border:1px solid var(--line);border-radius:6px;padding:2px 5px;color:var(--ink);text-shadow:none}
.lbl{max-width:88px;text-align:center}
@media(pointer:coarse){.act kbd,#vent kbd{display:none}}
.side{position:absolute;z-index:1;top:12px;right:14px;display:flex;gap:8px}
#emotes{position:absolute;z-index:2;top:64px;right:14px;display:none;grid-template-columns:repeat(3,1fr);gap:4px;background:rgba(6,28,40,.94);border:2px solid var(--line);border-radius:16px;padding:6px}#emotes.open{display:grid;animation:rise .2s}#emotes button{font-size:24px;width:48px;height:46px;border:0;border-radius:10px;background:none;padding:0}#emotes button:hover{background:#1b4a5c}
#toast{position:absolute;z-index:3;top:88px;left:50%;transform:translateX(-50%);background:var(--coral);color:#2a0500;font-weight:700;padding:11px 20px;border-radius:14px;text-align:center;max-width:min(520px,90vw);box-shadow:0 8px 24px rgba(0,0,0,.4);animation:drop .35s cubic-bezier(.2,1.5,.4,1)}#toast.good{background:var(--sea);color:#04302b}
#vent{position:absolute;z-index:2;left:50%;top:62%;transform:translateX(-50%);display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:center;background:rgba(6,28,40,.92);border:2px solid var(--line);border-radius:18px;padding:12px 16px}#vent p{font-weight:700}#vent kbd{font:700 12px Consolas,monospace;margin-left:8px;opacity:.7}
.overlay{position:absolute;inset:0;display:grid;align-content:start;justify-items:center;gap:14px;text-align:center;padding:52vh 24px 24px;white-space:pre-line;z-index:7;overflow:auto}
.overlay h2{font-size:clamp(32px,6.4vw,64px);line-height:1.05;text-wrap:balance;font-weight:900;text-shadow:0 4px 0 rgba(0,0,0,.35),0 10px 30px rgba(0,0,0,.5);animation:zoom .6s cubic-bezier(.2,1.4,.4,1)}.overlay.good h2{color:var(--sea)}.overlay.bad h2{color:#ff8d7c}.overlay p{max-width:56ch;color:#d5eaec;font-size:18px;text-shadow:0 1px 6px rgba(0,0,0,.7)}
.overlay.slam{padding-top:58vh}#end{padding-top:34vh}#e0{font-size:20px;font-weight:700;color:var(--amber)}
#e3{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;max-width:900px}.stat{display:grid;grid-template-columns:auto 1fr;column-gap:8px;align-items:center;text-align:left;background:rgba(4,20,31,.75);border:2px solid var(--line);border-radius:14px;padding:5px 14px 5px 6px}.stat .pic{grid-row:span 2}.stat b,.stat small{line-height:1.2}.stat small{color:var(--dim)}.stat.pred{border-color:var(--coral)}.stat.out b{text-decoration:line-through;opacity:.7}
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
.talk{width:min(980px,100%);height:min(680px,100%);background:linear-gradient(#113a4d,#0a2635);border:2px solid var(--line);border-radius:26px;padding:18px;display:grid;grid-template-rows:auto auto 1fr;gap:12px;box-shadow:0 24px 60px rgba(0,0,0,.5);animation:rise .35s cubic-bezier(.2,1.3,.4,1)}
.talk .cols{display:grid;grid-template-columns:1.15fr 1fr;gap:16px;min-height:0}#votes{display:grid;grid-template-columns:1fr 1fr;gap:9px;align-content:start;overflow:auto;padding:3px}
.vote{display:flex;align-items:center;gap:8px;background:linear-gradient(90deg,color-mix(in srgb,var(--c,#2f6074) 36%,#0a2331),#0a2331 70%);border:2px solid var(--line);border-radius:15px;padding:7px 10px;text-align:left;min-width:0;transition:transform .1s}.vote b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}.vote small{color:var(--dim);white-space:nowrap}
.vote:not(:disabled):hover{border-color:var(--amber);transform:translateY(-2px)}.vote.mine{border-color:var(--amber);box-shadow:0 0 0 2px var(--amber)}.vote.done small{color:var(--sea)}.vote.out{opacity:.42}.vote.skip{grid-column:1/-1;justify-content:center;font-weight:700;background:#0a2331;padding:12px}
#mTime{font-size:34px;font-weight:900;color:var(--amber);font-variant-numeric:tabular-nums}#mTime.low{color:var(--coral);animation:pulse .6s infinite}#mBy{color:var(--dim)}.mb{height:7px;border-radius:5px;background:var(--deep);overflow:hidden}#mbar{display:block;height:100%;background:var(--amber);transition:width .3s linear}
.chatbox{display:grid;grid-template-rows:1fr auto auto;gap:8px;min-height:0}#chat{overflow:auto;background:rgba(4,20,31,.6);border-radius:16px;padding:12px;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text}
.msg{display:flex;gap:7px;align-items:end;margin-bottom:8px;animation:rise .2s}.msg>div{background:#174a5e;border-radius:14px 14px 14px 4px;padding:6px 12px;min-width:0}.msg b{display:block;font-size:13px;line-height:1.2}.msg.me{flex-direction:row-reverse}.msg.me>div{background:#28657c;border-radius:14px 14px 4px 14px}.msg.ghost{opacity:.6;font-style:italic}
#quick{display:flex;gap:6px;flex-wrap:wrap}#quick button{border:2px solid var(--line);background:none;border-radius:12px;padding:4px 11px;font-size:14px}#quick button:hover{border-color:var(--amber)}
#chatform{display:grid;grid-template-columns:1fr auto;gap:8px;min-width:0}
#help .card-in{width:min(680px,100%)}#help ul{margin:0;padding-left:20px;display:grid;gap:5px;color:var(--dim)}#help b{color:var(--ink)}#help h3{color:var(--amber);font-size:17px}
#net{position:fixed;top:0;left:0;right:0;background:var(--coral);color:#2a0500;text-align:center;font-weight:700;padding:6px;z-index:10}
@keyframes rise{from{opacity:0;transform:translateY(18px) scale(.97)}}@keyframes drop{from{opacity:0;translate:0 -24px}}@keyframes zoom{from{opacity:0;transform:scale(1.7)}}@keyframes bob{50%{transform:translateY(-9px) rotate(3deg)}}
@keyframes flow{to{background-position:-200% 0}}@keyframes pulse{50%{filter:brightness(1.35)}}@keyframes ready{50%{transform:scale(1.09)}}@keyframes blink{to{opacity:.35}}@keyframes flick{50%{opacity:.6}}@keyframes static{to{background-position:0 23px}}
@keyframes alarm{50%{box-shadow:inset 0 0 170px rgba(255,50,50,.62)}}@keyframes sway{50%{transform:rotate(9deg)}}@keyframes yank{to{opacity:0;transform:translateY(-70px) rotate(25deg)}}@keyframes spurt{50%{transform:scale(1.18)}}
@media(max-width:900px){#alert{top:auto;bottom:calc(50% + 74px);max-width:90vw;width:max-content;font-size:14px;padding:7px 14px}.acts{grid-template-columns:repeat(4,68px);right:10px;gap:9px 4px}.act svg{width:54px;height:54px;padding:12px}.cd{width:54px;margin-left:-27px;line-height:54px;font-size:21px}.act{font-size:12px}.lbl{max-width:68px}}
@media(max-width:700px){.split{grid-template-columns:1fr}.box{padding:20px}.go{margin:0 -20px -20px;padding:12px 20px;gap:8px}.go p{flex-basis:100%;font-size:14px}.go .btn{flex:1;padding:12px 8px!important;font-size:16px!important}#lobby{padding-top:70px}#people{grid-template-columns:repeat(3,1fr)}.person.add{min-height:0}#e3{display:grid;grid-template-columns:1fr 1fr;width:100%}.stat{font-size:13px;padding:3px 6px 3px 3px;column-gap:4px}.stat b{overflow:hidden;text-overflow:ellipsis}.vote:not(.done):not(.out) small{display:none}.talk{padding:12px}.talk .cols{grid-template-columns:1fr;grid-template-rows:1.15fr 1fr}.vote{padding:4px 7px}.vote small{font-size:12px}#tasks small{display:none}#tasks{font-size:13px}.hud{width:min(220px,52vw)}.bar{grid-template-columns:1fr 38px;font-size:12px}.bar span:first-child{display:none}#sabs{grid-template-columns:1fr}.sab small{display:none}.side .bhelp{display:none}#code{font-size:46px}.av{width:52px;height:52px}#quick button{font-size:13px;padding:3px 9px}}
@media(max-height:520px){.talk{padding:10px 14px;gap:7px}.head h2{font-size:18px}#mBy{font-size:13px}#mTime{font-size:24px}#quick{display:none}.vote{padding:2px 8px}.vote.skip{padding:7px}.card-in{padding:12px;gap:8px}#ghelp{min-height:0}#tasks small{display:none}#tasks{font-size:12px;gap:2px}.overlay{padding-top:46vh}}
@media(prefers-reduced-motion:reduce){*,*::after{animation-duration:.01s!important;animation-iteration-count:1!important}}
</style></head><body>
<div id="net" hidden>Conexão caiu. Tentando voltar...</div>
<canvas id="bg"></canvas>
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
  <div class="top"><div><p>Código da sala</p><div id="code"></div></div><div id="urls"></div></div>
  <div class="split"><div><h3 id="count"></h3><div id="people"></div></div>
  <div><h3>Seu bicho</h3><div id="avatars" class="avs"></div><h3>Chapéu</h3><div id="hats" class="avs"></div><h3>Regras da partida</h3><div id="opts"></div></div></div>
  <div class="go"><p id="wait"></p><button id="leave" class="btn alt">Sair da sala</button><button id="begin" class="btn">Começar partida</button></div>
</div></main>
<main id="game" hidden><canvas id="cv"></canvas>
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
  <canvas id="scene" hidden></canvas>
  <div id="banner" class="overlay" hidden><h2 id="b1"></h2><p id="b2"></p></div>
  <div id="end" class="overlay" hidden><p id="e0"></p><h2 id="e1"></h2><p id="e2"></p><div id="e3"></div><button id="again" class="btn">Jogar de novo</button><p id="e4">Esperando o anfitrião abrir a próxima.</p></div>
</main>
<div id="help" class="modal" hidden><div class="card-in"><div class="head"><h2>Como jogar</h2><button id="hclose" class="x">Fechar</button></div>
  <h3>Cardume</h3><ul><li>Termine todas as tarefas ou descubra os predadores nas reuniões.</li><li>Achou uma concha? Alguém foi mordido: <b>reporte</b>.</li><li>Cada tarefa devolve oxigênio. Se ele acabar, o predador vence.</li><li><b>Vigia</b> vê todos pelo sonar, <b>Médico</b> protege de uma mordida, <b>Detetive</b> examina conchas e <b>Engenheiro</b> usa os tubos.</li></ul>
  <h3>Predador</h3><ul><li><b>Morda</b> quem estiver sozinho e fuja pelos <b>tubos</b>.</li><li><b>Sabote</b>: apagão, vazamento, interferência ou portas trancadas.</li><li>Solte <b>tinta</b> para ninguém enxergar em volta, ou use o <b>disfarce</b> para parecer outro jogador.</li></ul>
  <h3>Teclas</h3><ul><li><b>WASD</b> ou setas nadam, <b>Espaço</b> dá um impulso, <b>E</b> usa, <b>R</b> reporta, <b>G</b> usa a função.</li><li><b>Q</b> morde, <b>F</b> sabota, <b>C</b> tinta, <b>V</b> disfarce.</li><li><b>M</b> abre o mapa e <b>1 a 6</b> mostram reações. No celular, arraste o dedo para nadar.</li></ul></div></div>
<script>
const MAP=${JSON.stringify(MAP)},DOORS=${JSON.stringify(DOORS)},OPTS=${JSON.stringify(OPTS)},RULES=${JSON.stringify(CLIENT_RULES)};
${isFloor}
${inDoor}
${canStand}
${swim}
${makeArt}
${paintStation}
(${client})();
</script></body></html>`;

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n  CARDUME no ar!\n\n  Neste PC:       http://localhost:' + PORT);
  for (const u of lanUrls()) console.log('  Mesma rede:     ' + u);
  console.log('\n  Para parar: Ctrl + C\n');
});
