// CARDUME - parte visual em 3D (Three.js). O servidor e as regras ficam em cardume.js.
'use strict';
function Mundo3D(o) {
  const { MAP, DOORS, RULES, COLOR, ICON, EMO, isFloor, inDoor } = o, T = THREE, TAU = Math.PI * 2;
  const U = 0.02;                       // 1 pixel do mapa = 0,02 unidade 3D
  const FONT = '"Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), ease = k => 1 - Math.pow(1 - clamp(k, 0, 1), 3);
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h || w; return c; };
  let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  // clareia ou escurece misturando como o olho percebe (sRGB), para não lavar as cores
  const tones = {}, tone = (hex, k) => { const id = hex + (k = Math.round(k * 50) / 50); if (tones[id]) return tones[id]; const n = parseInt(hex.slice(1), 16), to = k > 0 ? [255, 255, 255] : [10, 20, 32], a = Math.abs(k); return (tones[id] = '#' + [n >> 16, n >> 8 & 255, n & 255].map((v, i) => Math.round(v + (to[i] - v) * a).toString(16).padStart(2, '0')).join('')); };

  // ---------------------------------------------------------------- montagem de malhas
  const M4 = new T.Matrix4(), Q = new T.Quaternion(), E = new T.Euler(), V1 = new T.Vector3(), V2 = new T.Vector3();
  // junta várias formas coloridas em uma malha só (menos trabalho para a placa de vídeo)
  class Bag {
    constructor() { this.l = []; }
    add(g, col, p, r, s) {
      const n = g.attributes.position.count, c = new Float32Array(n * 3), k = new T.Color(), P = g.attributes.position;
      for (let i = 0; i < n; i++) { if (typeof col === 'function') k.set(col(P.getX(i), P.getY(i), P.getZ(i))); else if (!i) k.set(col); c[i * 3] = k.r; c[i * 3 + 1] = k.g; c[i * 3 + 2] = k.b; }
      g.setAttribute('color', new T.BufferAttribute(c, 3)); g.deleteAttribute('uv');
      if (!g.index) g.setIndex([...Array(n).keys()]);
      s = s === undefined ? [1, 1, 1] : typeof s === 'number' ? [s, s, s] : s;
      g.applyMatrix4(M4.compose(V1.set(...(p || [0, 0, 0])), Q.setFromEuler(E.set(...(r || [0, 0, 0]))), V2.set(...s)));
      this.l.push(g); return this;
    }
    geo() { return T.mergeGeometries(this.l); }
  }
  const sph = (r, a = 24, b = 16) => new T.SphereGeometry(r, a, b), cone = (r, h, n = 14) => new T.ConeGeometry(r, h, n), cyl = (a, b, h, n = 20) => new T.CylinderGeometry(a, b, h, n), box = (x, y, z) => new T.BoxGeometry(x, y, z), tor = (r, t, arc = TAU) => new T.TorusGeometry(r, t, 10, 28, arc);
  // tubo que afina: tentáculos, patas, antenas e corais
  function tube(pts, r0, r1, seg = 12, rad = 8) {
    const c = new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p))), g = new T.TubeGeometry(c, seg, 1, rad), P = g.attributes.position;
    for (let i = 0; i <= seg; i++) { const m = c.getPointAt(i / seg), r = (r0 + (r1 - r0) * i / seg) * (i === seg ? 0.05 : 1); for (let j = 0; j <= rad; j++) { const k = i * (rad + 1) + j; P.setXYZ(k, m.x + (P.getX(k) - m.x) * r, m.y + (P.getY(k) - m.y) * r, m.z + (P.getZ(k) - m.z) * r); } }
    return g;
  }
  function slab(pts, h) { const s = new T.Shape(); pts.forEach((p, i) => i ? s.lineTo(p[0], p[1]) : s.moveTo(p[0], p[1])); return new T.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelSize: h * 0.35, bevelThickness: h * 0.35, bevelSegments: 3, curveSegments: 8 }); }
  // barbatana arredondada no plano XY, com a base em x = 0
  function fin(l, w, th) { const s = new T.Shape(); s.moveTo(0, -w * 0.35); s.bezierCurveTo(l * 0.5, -w * 0.75, l * 1.05, -w * 0.5, l, 0); s.bezierCurveTo(l * 0.95, w * 0.4, l * 0.4, w * 0.6, 0, w * 0.35); const g = new T.ExtrudeGeometry(s, { depth: th, bevelEnabled: true, bevelSize: th * 0.6, bevelThickness: th * 0.6, bevelSegments: 3, curveSegments: 10 }); g.translate(0, 0, -th / 2); return g; }

  // ---------------------------------------------------------------- escuridão com linha de visão (feita na placa de vídeo)
  const RANGE = 11;
  const uni = { uVis: { value: null }, uC: { value: new T.Vector2() }, uOn: { value: 0 }, uDark: { value: 0 }, uCau: { value: null }, uT: { value: 0 }, uLit: { value: 1 } };
  function fogged(m, water, deep) {
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, uni);
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;varying float vUp;').replace('#include <project_vertex>', '#include <project_vertex>\nvec4 wpp=vec4(transformed,1.);\n#ifdef USE_INSTANCING\nwpp=instanceMatrix*wpp;\n#endif\nvWP=(modelMatrix*wpp).xyz;vUp=normal.y;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;varying float vUp;uniform sampler2D uVis;uniform sampler2D uCau;uniform vec2 uC;uniform float uOn;uniform float uDark;uniform float uT;uniform float uLit;')
        .replace('#include <opaque_fragment>', (water ? 'if(uLit>0.&&vUp>.5){vec2 q=vWP.xz*.16;float c=texture2D(uCau,q+vec2(uT*.018,uT*.012)).r*texture2D(uCau,q*1.27-vec2(uT*.014,-uT*.02)).r;outgoingLight+=vec3(.16,.36,.36)*c*uLit*(vWP.y<-1.?.25:1.);}\n' : '')
          + (deep ? 'if(uOn>0.)outgoingLight*=vec3(.5,.8,1.)*mix(.75,.3,uDark);\n#include <opaque_fragment>' : 'if(uOn>0.){vec2 u=(vWP.xz-uC)/' + RANGE.toFixed(1) + '*.5+.5;float v=0.;if(u.x>0.&&u.x<1.&&u.y>0.&&u.y<1.){const float e=.006;v=(texture2D(uVis,u).r*2.+texture2D(uVis,u+vec2(e,0.)).r+texture2D(uVis,u-vec2(e,0.)).r+texture2D(uVis,u+vec2(0.,e)).r+texture2D(uVis,u-vec2(0.,e)).r)/6.;}float g=dot(outgoingLight,vec3(.3,.6,.1));vec3 nite=mix(outgoingLight*vec3(.16,.26,.36),vec3(.10,.24,.36)*g,.35)*mix(.82,.3,uDark);outgoingLight=vWP.y<-1.?outgoingLight*vec3(.5,.8,1.)*mix(.75,.3,uDark):mix(nite,outgoingLight,v);}\n#include <opaque_fragment>'));
    };
    m.customProgramCacheKey = () => 'fog' + (water ? 1 : 0) + (deep ? 1 : 0); return m;
  }
  const std = (x = {}) => new T.MeshStandardMaterial(Object.assign({ vertexColors: true, roughness: 0.42 }, x));
  const MAT = fogged(std()), GHOST = std({ transparent: true, opacity: 0.45, depthWrite: false }), WORLD = fogged(new T.MeshLambertMaterial({ vertexColors: true }), true), SEA = fogged(new T.MeshLambertMaterial({ vertexColors: true }), true, true);
  const BUBBLE = new T.MeshStandardMaterial({ color: '#bfefff', transparent: true, opacity: 0.24, roughness: 0.08, depthWrite: false }), SHIELD = new T.MeshStandardMaterial({ color: '#6fe6ff', emissive: '#2aa8d0', transparent: true, opacity: 0.32, roughness: 0.1, depthWrite: false });

  // ---------------------------------------------------------------- personagens: olham para +Z, corpo com raio de uns 0,5
  const DARK = '#16222e', WHITE = '#ffffff', PINK = '#ff8fa3';
  // rosto: normal, malvado e fantasma são malhas trocadas na hora
  function face(x, y, z, r, my, mz, mw) {
    const eyes = new Bag(), evil = new Bag(), dead = new Bag(), body = new Bag();
    for (const s of [-1, 1]) {
      eyes.add(sph(r), WHITE, [s * x, 0, 0], [0, s * 0.25, 0], [1, 1.12, 0.62]).add(sph(r * 0.62), DARK, [s * x * 0.94, 0, r * 0.38], 0, [1, 1.15, 0.5]).add(sph(r * 0.22, 10, 8), WHITE, [s * x * 0.94 + r * 0.2, r * 0.27, r * 0.66]).add(sph(r * 0.1, 8, 6), WHITE, [s * x * 0.94 - r * 0.2, -r * 0.24, r * 0.66]);
      evil.add(sph(r), '#ffe9d6', [s * x, y, z], [0, s * 0.25, 0], [1, 1.05, 0.62]).add(sph(r * 0.52), '#d3122b', [s * x * 0.9, y - r * 0.1, z + r * 0.42], 0, [1, 1.1, 0.5]).add(sph(r * 0.26, 10, 8), '#200308', [s * x * 0.9, y - r * 0.1, z + r * 0.66], 0, [0.6, 1.3, 0.4]).add(new T.CapsuleGeometry ? new T.CapsuleGeometry(r * 0.2, r * 1.5, 4, 8) : box(r * 1.9, r * 0.4, r * 0.4), DARK, [s * x, y + r * 0.86, z + r * 0.34], [0, 0, s * 0.42]);
      for (const q of [-1, 1]) dead.add(box(r * 1.7, r * 0.36, r * 0.3), DARK, [s * x, y, z + r * 0.35], [0, 0, q * 0.78]);
      body.add(sph(r * 0.42, 12, 8), PINK, [s * (x + r * 0.75), y - r * 1.18, z - r * 0.1], [0, s * 0.5, 0], [1.1, 0.65, 0.35]);
    }
    body.add(tor(mw, 0.021, Math.PI * 0.8), DARK, [0, my + mw * 0.45, mz], [0.1, 0, Math.PI * 1.1]);
    evil.add(sph(mw * 1.5), '#4a0713', [0, my, mz - 0.01], 0, [1.15, 0.52, 0.45]);
    for (const s of [-1, 1]) evil.add(cone(mw * 0.3, mw * 0.75, 8), WHITE, [s * mw * 0.85, my + mw * 0.12, mz + mw * 0.5], [Math.PI, 0, 0]);
    dead.add(tor(mw * 0.7, 0.022, Math.PI), DARK, [0, my - mw * 0.4, mz]);
    return { body, eyes: { g: eyes.geo(), y, z }, evil: evil.geo(), dead: dead.geo() };
  }
  // peças móveis: [malha, posição, eixo, amplitude, velocidade, fase]
  const KIND = [
    function polvo(c) {
      const f = face(0.18, 0.12, 0.4, 0.145, -0.1, 0.465, 0.075), b = f.body, parts = [], d = tone(c, -0.18);
      b.add(sph(0.5, 40, 28), (x, y) => tone(c, clamp(y * 0.45, -0.2, 0.22)), [0, 0.12, 0], 0, [1, 1.06, 0.95]).add(sph(0.36), d, [0, -0.26, 0], 0, [1, 0.6, 1]);
      for (const [x, y, z, r] of [[-0.3, 0.42, 0.22, 0.05], [0.26, 0.5, 0.1, 0.06], [-0.1, 0.62, 0.05, 0.045], [0.4, 0.3, -0.1, 0.06], [-0.42, 0.2, -0.12, 0.055]]) b.add(sph(r, 12, 8), tone(c, -0.3), [x, y, z], 0, [1, 1, 1]);
      for (let i = 0; i < 8; i++) { const a = i / 8 * TAU + 0.39, g = new Bag().add(tube([[0, 0, 0], [0.16, -0.12, 0], [0.32, -0.2, 0], [0.45, -0.12, 0], [0.42, -0.02, 0]], 0.115, 0.04), i % 2 ? c : tone(c, -0.1)); for (let k = 0; k < 3; k++) g.add(sph(0.034, 8, 6), tone(c, 0.55), [0.18 + k * 0.1, -0.215 - (k === 1 ? 0.035 : 0), 0]); parts.push([g.geo(), [Math.cos(a) * 0.2, -0.27, Math.sin(a) * 0.2], 'z', 0.24, 1, i * 0.9, -a]); }
      return { f, parts, hat: [0, 0.62, 0, 1] };
    },
    function caranguejo(c) {
      const f = face(0.17, 0.44, 0.24, 0.135, -0.02, 0.43, 0.09), b = f.body, parts = [];
      b.l.splice(0, 2); for (const s of [-1, 1]) b.add(sph(0.055, 12, 8), PINK, [s * 0.27, 0.03, 0.38], 0, [1.1, 0.65, 0.35]).add(tube([[s * 0.15, 0.12, 0.1], [s * 0.17, 0.3, 0.18]], 0.055, 0.05), c);
      b.add(sph(0.5, 40, 24), (x, y) => y < -0.12 ? tone(c, 0.55) : tone(c, clamp(y * 0.5, -0.1, 0.2)), [0, 0, 0], 0, [1.08, 0.62, 0.85]);
      for (const [x, z] of [[-0.25, -0.1], [0.22, -0.15], [0, -0.2]]) b.add(sph(0.06, 12, 8), tone(c, 0.3), [x, 0.27, z], 0, [1, 0.4, 1]);
      for (const s of [-1, 1]) { for (let i = 0; i < 3; i++) parts.push([new Bag().add(tube([[0, 0, 0], [s * 0.2, 0.06, 0], [s * 0.33, -0.26, 0]], 0.065, 0.03), tone(c, -0.15)).geo(), [s * 0.42, -0.1, 0.12 - i * 0.2], 'z', 0.25, 1.4, i * 2 + s]);
        parts.push([new Bag().add(tube([[0, 0, 0], [s * 0.16, 0.05, 0.1], [s * 0.2, 0.14, 0.2]], 0.075, 0.07), c).add(sph(0.2), c, [s * 0.22, 0.27, 0.26], [0, 0, s * -0.2], [0.75, 1.05, 0.6]).add(cone(0.1, 0.27), tone(c, 0.1), [s * 0.14, 0.46, 0.27], [0, 0, s * -0.2], [1, 1, 0.75]).add(cone(0.075, 0.2), tone(c, -0.12), [s * 0.33, 0.43, 0.27], [0, 0, s * 0.25], [1, 1, 0.75]).geo(), [s * 0.45, 0, 0.14], 'x', 0.16, 0.8, s]); }
      return { f, parts, hat: [0, 0.32, -0.06, 1] };
    },
    function baiacu(c) {
      const f = face(0.2, 0.1, 0.41, 0.15, -0.13, 0.485, 0.065), b = f.body, parts = [];
      b.add(sph(0.53, 40, 28), (x, y, z) => y < -0.12 + z * 0.16 ? '#fff6dc' : tone(c, clamp(y * 0.4, -0.1, 0.18)));
      for (let i = 0; i < 46; i++) { const y = 1 - (i + 0.5) / 46 * 2, a = i * 2.4, r = Math.sqrt(1 - y * y), n = [Math.cos(a) * r, y, Math.sin(a) * r]; if (n[2] > 0.62 && y < 0.62 && y > -0.6) continue; const q = new T.Euler().setFromQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(...n))); b.add(cone(0.05, 0.17, 8), tone(c, -0.28), n.map(v => v * 0.57), [q.x, q.y, q.z]); }
      for (const s of [-1, 1]) parts.push([new Bag().add(fin(0.26, 0.3, 0.05), tone(c, -0.12), [0, 0, 0], [0, s > 0 ? 0 : Math.PI, 0]).geo(), [s * 0.5, -0.05, 0.05], 'y', 0.5, 1.6, s > 0 ? 0 : Math.PI]);
      parts.push([new Bag().add(fin(0.3, 0.38, 0.05), tone(c, -0.15), [0, 0, 0], [0, Math.PI / 2, 0]).geo(), [0, 0, -0.5], 'y', 0.45, 1.2, 0]);
      return { f, parts, hat: [0, 0.5, 0, 1], puff: 0.05 };
    },
    function palhaco(c) {
      const f = face(0.19, 0.1, 0.44, 0.14, -0.12, 0.555, 0.08), b = f.body, parts = [], O = '#ffffff';
      b.add(sph(0.5, 36, 48).rotateX(Math.PI / 2), (x, y, z) => { const q = z + x * x * 0.5; for (const [a, w] of [[0.16, 0.085], [-0.2, 0.08]]) { const e = Math.abs(q - a); if (e < w) return O; if (e < w + 0.035) return DARK; } return tone(c, clamp(y * 0.4, -0.12, 0.15)); }, [0, 0, 0], 0, [0.88, 0.95, 1.2]);
      b.add(fin(0.27, 0.5, 0.05), tone(c, -0.08), [0, 0.38, -0.04], [0, Math.PI / 2, Math.PI / 2, 'YXZ']);
      parts.push([new Bag().add(fin(0.4, 0.55, 0.05), c, [0, 0, 0], [0, Math.PI / 2, 0]).add(fin(0.43, 0.3, 0.035), DARK, [0, 0, -0.03], [0, Math.PI / 2, 0]).geo(), [0, 0, -0.55], 'y', 0.5, 1.3, 0]);
      for (const s of [-1, 1]) parts.push([new Bag().add(fin(0.3, 0.32, 0.05), tone(c, 0.1), [0, 0, 0], [0.3, s > 0 ? 0 : Math.PI, 0]).geo(), [s * 0.4, -0.12, 0.1], 'y', 0.5, 1.5, s > 0 ? 0 : Math.PI]);
      return { f, parts, hat: [0, 0.45, 0.16, 0.95] };
    },
    function lula(c) {
      const f = face(0.16, 0, 0.3, 0.14, -0.19, 0.345, 0.065), b = f.body, parts = [];
      b.add(new T.LatheGeometry([[0, 0.92], [0.09, 0.86], [0.24, 0.62], [0.35, 0.3], [0.38, 0], [0.33, -0.24], [0.2, -0.33], [0, -0.35]].map(p => new T.Vector2(...p)).reverse(), 32), (x, y) => tone(c, clamp((y - 0.2) * 0.35, -0.15, 0.25)));
      for (const [x, y, z] of [[0.2, 0.5, 0.17], [-0.17, 0.6, 0.12], [-0.27, 0.36, 0.14], [0.05, 0.72, 0.13]]) b.add(sph(0.04, 10, 8), tone(c, -0.25), [x, y, z], 0, [1, 1.2, 0.6]);
      for (const s of [-1, 1]) parts.push([new Bag().add(fin(0.34, 0.45, 0.05), tone(c, -0.12), [0, 0, 0], [0, s > 0 ? 0 : Math.PI, 0.25]).geo(), [s * 0.2, 0.55, 0], 'y', 0.35, 1, s > 0 ? 0 : Math.PI]);
      for (let i = 0; i < 8; i++) { const a = i / 8 * TAU + 0.2, L = i % 4 === 1 ? 1.35 : 1; parts.push([new Bag().add(tube([[0, 0, 0], [0.05, -0.15 * L, 0], [0.13, -0.3 * L, 0], [0.09, -0.4 * L, 0]], 0.075, 0.035), i % 2 ? tone(c, 0.14) : tone(c, -0.1)).geo(), [Math.cos(a) * 0.18, -0.26, Math.sin(a) * 0.18], 'z', 0.3, 1.2, i, -a]); }
      return { f, parts, hat: [0, 0.82, 0, 0.72] };
    },
    function lagosta(c) {
      const f = face(0.16, 0.24, 0.36, 0.13, 0, 0.5, 0.08), b = f.body, parts = [];
      b.add(sph(0.5, 32, 24), (x, y) => tone(c, clamp(y * 0.5, -0.2, 0.18)), [0, 0, 0.05], 0, [0.78, 0.72, 1]);
      const tail = new Bag(); for (let i = 0; i < 4; i++) tail.add(sph(0.3 - i * 0.035), i % 2 ? tone(c, 0.12) : tone(c, -0.08), [0, -0.02 - i * 0.03, -0.08 - i * 0.16], 0, [1, 0.8, 0.55]); for (const a of [-0.75, 0, 0.75]) tail.add(fin(0.3, 0.24, 0.04), tone(c, -0.12), [0, -0.14, -0.66], [Math.PI / 2, 0, Math.PI / 2 + a]); parts.push([tail.geo(), [0, 0, -0.32], 'x', 0.16, 1, 0]);
      for (const s of [-1, 1]) {
        parts.push([new Bag().add(tube([[0, 0, 0], [s * 0.12, 0.35, 0.1], [s * 0.35, 0.55, -0.1], [s * 0.5, 0.5, -0.4]], 0.028, 0.012, 16, 6), tone(c, -0.1)).geo(), [s * 0.1, 0.28, 0.4], 'z', 0.1, 0.7, s]);
        for (let i = 0; i < 3; i++) parts.push([new Bag().add(tube([[0, 0, 0], [s * 0.15, 0, 0], [s * 0.24, -0.24, 0]], 0.045, 0.02, 8, 6), tone(c, -0.2)).geo(), [s * 0.3, -0.18, 0.22 - i * 0.18], 'z', 0.25, 1.5, i * 2 + s]);
        parts.push([new Bag().add(tube([[0, 0, 0], [s * 0.2, -0.04, 0.12], [s * 0.2, 0, 0.3]], 0.08, 0.07), c).add(sph(0.18), c, [s * 0.2, 0.02, 0.42], 0, [0.8, 0.65, 1.1]).add(cone(0.09, 0.28), tone(c, 0.12), [s * 0.12, 0.02, 0.62], [Math.PI / 2, 0, 0]).add(cone(0.07, 0.22), tone(c, -0.12), [s * 0.29, 0.02, 0.6], [Math.PI / 2, 0, 0]).geo(), [s * 0.33, -0.05, 0.24], 'y', 0.18, 0.8, s]);
      }
      return { f, parts, hat: [0, 0.33, 0.1, 0.9] };
    },
    function tartaruga(c) {
      const f = face(0.13, 0.17, 0.79, 0.115, -0.01, 0.885, 0.07), b = f.body, parts = [], sk = tone(c, 0.42);
      b.add(sph(0.27, 28, 20), sk, [0, 0.12, 0.66], 0, [1, 1, 0.92]).add(tube([[0, 0, 0.3], [0, 0.06, 0.55]], 0.17, 0.19), sk);
      const cs = [[0, 0]]; for (let i = 0; i < 6; i++) cs.push([Math.cos(i / 6 * TAU) * 0.33, Math.sin(i / 6 * TAU) * 0.33]);
      b.add(sph(0.56, 64, 40), (x, y, z) => { let m = 9, n = 9; for (const q of cs) { const d = Math.hypot(x - q[0], z - q[1]); if (d < m) { n = m; m = d; } else if (d < n) n = d; } return n - m < 0.045 || Math.hypot(x, z) > 0.52 ? tone(c, -0.42) : tone(c, clamp(y * 0.3 - 0.08, -0.1, 0.12)); }, [0, 0.02, -0.05], 0, [1, 0.82, 1.06]);
      b.add(tor(0.52, 0.075), tone(c, 0.6), [0, -0.05, -0.05], [Math.PI / 2, 0, 0], [1, 1.06, 1]).add(sph(0.5, 28, 14), tone(c, 0.7), [0, -0.1, -0.05], 0, [0.98, 0.42, 1.04]).add(cone(0.08, 0.22), sk, [0, -0.06, -0.68], [-Math.PI / 2, 0, 0]);
      for (const s of [-1, 1]) { parts.push([new Bag().add(fin(0.5, 0.3, 0.07), sk, [0, 0, 0], [Math.PI / 2, s > 0 ? 0 : Math.PI, 0]).geo(), [s * 0.42, -0.08, 0.28], 'z', 0.42, 1, s > 0 ? 0 : Math.PI, s * -0.35]); parts.push([new Bag().add(fin(0.28, 0.24, 0.06), sk, [0, 0, 0], [Math.PI / 2, s > 0 ? 0 : Math.PI, 0]).geo(), [s * 0.36, -0.1, -0.42], 'z', 0.35, 1, s > 0 ? 2 : 2 + Math.PI, s * 0.5]); }
      return { f, parts, hat: [0, 0.36, 0.64, 0.78], s: 0.88 };
    },
    function baleia(c) {
      const f = face(0.3, 0.03, 0.47, 0.105, -0.14, 0.62, 0.12), b = f.body, parts = [];
      b.add(sph(0.56, 40, 32), (x, y, z) => { if (y < -0.1 - z * 0.05) return Math.abs((x * 9) % 1) < 0.16 && z > 0 ? '#cfe2ee' : '#f6fbff'; return tone(c, clamp(y * 0.45, -0.05, 0.2)); }, [0, 0, 0], 0, [1, 0.92, 1.14]);
      b.add(tor(0.05, 0.022), tone(c, -0.3), [0, 0.51, 0.05], [Math.PI / 2, 0, 0]);
      parts.push([new Bag().add(tube([[0, 0, 0.12], [0, 0.06, -0.15], [0, 0.22, -0.34]], 0.24, 0.1), c).add(fin(0.36, 0.3, 0.06), tone(c, -0.08), [0.02, 0.24, -0.34], [Math.PI / 2 - 0.3, 0, 0.35]).add(fin(0.36, 0.3, 0.06), tone(c, -0.08), [-0.02, 0.24, -0.34], [Math.PI / 2 + 0.3, Math.PI, 0.35]).geo(), [0, 0, -0.52], 'x', 0.25, 0.9, 0]);
      for (const s of [-1, 1]) parts.push([new Bag().add(fin(0.36, 0.3, 0.06), tone(c, -0.1), [0, 0, 0], [Math.PI / 2, s > 0 ? 0 : Math.PI, 0]).geo(), [s * 0.5, -0.16, 0.1], 'z', 0.35, 0.9, s > 0 ? 0 : Math.PI, s * -0.35]);
      const sp = new Bag(); for (const [x, y, r] of [[0, 0.1, 0.045], [0, 0.22, 0.055], [-0.12, 0.31, 0.06], [0.12, 0.31, 0.06], [-0.19, 0.22, 0.04], [0.19, 0.22, 0.04]]) sp.add(sph(r, 10, 8), '#c9f2ff', [x, y, 0]); parts.push([sp.geo(), [0, 0.52, 0.05], 'y', 0.5, 0.6, 0]);
      return { f, parts, hat: [0, 0.47, 0.26, 0.9], s: 0.95 };
    },
    function golfinho(c) {
      const f = face(0.24, 0.12, 0.38, 0.11, -0.02, 0.78, 0.07), b = f.body, parts = [];
      const two = (x, y, z) => y < -0.08 ? '#f4fbff' : tone(c, clamp(y * 0.45, -0.05, 0.2));
      b.add(sph(0.48, 36, 28), two, [0, 0, 0], 0, [0.9, 0.9, 1.25]).add(sph(0.2), (x, y) => y < -0.02 ? '#f4fbff' : tone(c, 0.08), [0, -0.05, 0.62], 0, [0.85, 0.55, 1.15]);
      b.add(slab([[-0.2, 0], [0.18, 0], [0.02, 0.18], [-0.2, 0.34], [-0.14, 0.14]], 0.05), tone(c, -0.12), [-0.025, 0.38, -0.08], [0, -Math.PI / 2, 0]);
      parts.push([new Bag().add(tube([[0, 0, 0.15], [0, 0.02, -0.15], [0, 0.06, -0.36]], 0.24, 0.08), c).add(fin(0.32, 0.26, 0.05), tone(c, -0.12), [0, 0.07, -0.34], [Math.PI / 2, 0, 0.45]).add(fin(0.32, 0.26, 0.05), tone(c, -0.12), [0, 0.07, -0.34], [Math.PI / 2, Math.PI, 0.45]).geo(), [0, 0, -0.45], 'x', 0.35, 1.1, 0]);
      for (const s of [-1, 1]) parts.push([new Bag().add(fin(0.34, 0.24, 0.05), tone(c, -0.12), [0, 0, 0], [Math.PI / 2, s > 0 ? 0 : Math.PI, 0]).geo(), [s * 0.38, -0.16, 0.18], 'z', 0.35, 1, s > 0 ? 0 : Math.PI, s * -0.45]);
      return { f, parts, hat: [0, 0.4, 0.2, 0.85], s: 0.95 };
    },
    function camarao(c) {
      const f = face(0.17, 0.18, 0.4, 0.135, -0.07, 0.5, 0.075), b = f.body, parts = [];
      b.add(sph(0.45, 32, 24), (x, y) => tone(c, clamp(y * 0.5, -0.1, 0.25)), [0, 0.05, 0.1], 0, [0.88, 0.9, 1]);
      const t = new Bag(); for (let i = 0; i < 6; i++) { const a = 0.5 + i * 0.5; t.add(sph(0.34 - i * 0.032), i % 2 ? tone(c, 0.4) : tone(c, -0.05), [0, -0.36 + Math.cos(a) * 0.4, -Math.sin(a) * 0.4], [a, 0, 0], [0.95, 0.85, 0.5]); } for (const a of [-0.5, 0.5]) t.add(fin(0.28, 0.2, 0.04), tone(c, -0.15), [0, -0.74, 0.02], [0.9, 0, -Math.PI / 2 + a]); parts.push([t.geo(), [0, 0.05, -0.1], 'x', 0.1, 1, 0]);
      for (const s of [-1, 1]) { parts.push([new Bag().add(tube([[0, 0, 0], [s * 0.1, 0.3, 0.12], [s * 0.3, 0.5, 0], [s * 0.42, 0.52, -0.3]], 0.024, 0.01, 16, 6), tone(c, -0.15)).geo(), [s * 0.09, 0.38, 0.36], 'z', 0.12, 0.8, s]); for (let i = 0; i < 4; i++) parts.push([new Bag().add(tube([[0, 0, 0], [s * 0.08, -0.13, 0.03], [s * 0.05, -0.25, 0.08]], 0.04, 0.016, 8, 6), tone(c, -0.1)).geo(), [s * 0.18, -0.24, 0.3 - i * 0.12], 'x', 0.4, 1.6, i * 1.4]); }
      return { f, parts, hat: [0, 0.42, 0.14, 0.9] };
    },
  ];
  const HATS = [
    null,
    b => b.add(cyl(0.24, 0.26, 0.12), '#1f4a73', [0, 0.04, 0]).add(sph(0.33, 28, 16), '#f7fafc', [0, 0.14, 0], 0, [1, 0.42, 1]).add(cyl(0.2, 0.2, 0.03), DARK, [0, 0.01, 0.16], [0.25, 0, 0], [1, 1, 0.9]).add(sph(0.055, 12, 8), '#ffd15c', [0, 0.09, 0.27]),
    b => { b.add(cyl(0.25, 0.23, 0.13, 28), '#ffc93c', [0, 0.05, 0]); for (let i = 0; i < 7; i++) { const a = i / 7 * TAU + 0.22; b.add(cone(0.07, 0.17, 8), '#ffc93c', [Math.cos(a) * 0.22, 0.18, Math.sin(a) * 0.22]).add(sph(0.035, 10, 8), ['#ff5a6e', '#5ad1ff', '#67e08e'][i % 3], [Math.cos(a) * 0.22, 0.28, Math.sin(a) * 0.22]); } },
    b => b.add(new T.ConeGeometry(0.21, 0.5, 28, 14), (x, y, z) => ((y * 6 + Math.atan2(x, z) * 0.35 + 9) % 1) < 0.4 ? '#ffe37a' : '#ff5f9e', [0, 0.22, 0]).add(sph(0.075), '#7fe0c8', [0, 0.48, 0]),
    b => { b.add(sph(0.29, 28, 14), '#2b3142', [0, 0.06, 0], 0, [1, 0.72, 0.85]).add(cyl(0.44, 0.4, 0.05, 32), '#2b3142', [0, 0.02, 0]).add(slab([[-0.46, 0], [0.46, 0], [0.3, 0.2], [0, 0.3], [-0.3, 0.2]], 0.045), '#2b3142', [0, 0.02, 0.24], [-0.22, 0, 0]).add(box(0.7, 0.03, 0.02), '#ffc93c', [0, 0.055, 0.3], [-0.22, 0, 0]).add(sph(0.075, 14, 10), WHITE, [0, 0.17, 0.29], 0, [1, 0.9, 0.4]); for (const s of [-1, 1]) b.add(sph(0.02, 8, 6), DARK, [s * 0.028, 0.175, 0.32]); },
    b => { for (let i = 0; i < 6; i++) { const a = i / 6 * TAU; b.add(sph(0.095, 14, 10), '#ff8fcb', [0.12 + Math.cos(a) * 0.12, 0.08 + Math.sin(a) * 0.12, 0.12], 0, [1, 1, 0.5]); } b.add(sph(0.08, 14, 10), '#ffd75c', [0.12, 0.08, 0.16], 0, [1, 1, 0.6]).add(fin(0.18, 0.12, 0.02), '#58b97a', [0, 0.02, 0.08], [0, 0, 2.7]); },
    b => b.add(cyl(0.36, 0.36, 0.045, 32), '#333a4d', [0, 0.02, 0]).add(cyl(0.24, 0.215, 0.38, 32), '#333a4d', [0, 0.2, 0]).add(cyl(0.226, 0.226, 0.085, 32), '#ff6b57', [0, 0.085, 0]),
    b => b.add(tube([[0, 0, 0], [0, 0.3, 0.02], [0, 0.42, 0.2], [0, 0.3, 0.34]], 0.032, 0.02), '#8b98a8').add(sph(0.1), '#fff3a8', [0, 0.26, 0.36]),
    b => { for (const s of [-1, 1]) b.add(sph(0.18, 18, 12), '#ff4d68', [s * 0.17, 0.1, 0], [0, 0, s * 0.35], [1, 0.75, 0.5]).add(cone(0.06, 0.2, 10), '#e23a55', [s * 0.08, -0.02, 0.06], [0, 0, s * 0.6]); b.add(sph(0.075, 14, 10), '#ff8d9b', [0, 0.08, 0.04]); },
  ];
  const kinds = {}, hats = {};
  function kind(av) {
    if (kinds[av]) return kinds[av];
    const k = KIND[av](COLOR[av]);
    return (kinds[av] = { body: k.f.body.geo(), eyes: k.f.eyes, evil: k.f.evil, dead: k.f.dead, parts: k.parts, hat: k.hat, s: k.s || 1, puff: k.puff || 0 });
  }
  function hatGeo(h) { if (!hats[h] && HATS[h]) { const b = new Bag(); HATS[h](b); hats[h] = b.geo(); } return hats[h]; }
  const ballGeo = sph(0.92, 28, 20);
  class Boneco {
    constructor(av, hat) {
      const k = kind(av), g = this.root = new T.Group(), b = this.b = new T.Group(), mk = q => { const m = new T.Mesh(q, MAT); m.castShadow = true; return m; };
      this.k = k; this.av = av; this.hat = hat; g.add(b); b.scale.setScalar(k.s);
      b.add(mk(k.body)); this.eyes = mk(k.eyes.g); this.eyes.position.set(0, k.eyes.y, k.eyes.z); this.evil = mk(k.evil); this.deadF = mk(k.dead); b.add(this.eyes, this.evil, this.deadF);
      this.parts = k.parts.map(q => { const p = new T.Group(), m = mk(q[0]); p.position.set(...q[1]); p.add(m); if (['y', 'z', 'x'].includes(q[2]) && q[6] !== undefined && q[2] === 'z' && Math.abs(q[6]) >= 0 && k.parts.length > 7 && q[6] !== 0 && (av === 0 || av === 4)) p.rotation.y = q[6]; b.add(p); return { m, a: q[2], amp: q[3], sp: q[4], ph: q[5], base: av === 0 || av === 4 ? 0 : q[6] || 0 }; });
      if (hatGeo(hat)) { this.h = mk(hatGeo(hat)); this.h.position.set(k.hat[0], k.hat[1], k.hat[2]); this.h.scale.setScalar(k.hat[3]); b.add(this.h); }
      this.ball = new T.Mesh(ballGeo, BUBBLE); this.ball.visible = false; g.add(this.ball);
      this.yaw = 0; this.tilt = 0; this.ph = av * 1.7; this.mode = '';
    }
    // s = { t, dt, mv, yaw, dead, evil, shield, still }
    pose(s) {
      this.ph += (s.dt || 0) * (s.mv ? 11 : 2.8); const p = this.ph, q = this.b;
      if (s.yaw !== undefined) { let d = (s.yaw - this.yaw) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; this.yaw += s.dt ? d * (1 - Math.exp(-s.dt * 11)) : d; this.lean = (this.lean || 0) + (clamp(d * -0.5, -0.4, 0.4) - (this.lean || 0)) * (1 - Math.exp(-(s.dt || 1) * 9)); }
      this.tilt += ((s.mv ? 0.2 : 0) - this.tilt) * (1 - Math.exp(-(s.dt || 1) * 8));
      q.rotation.set(this.tilt + Math.sin(p * 0.5) * 0.03, this.yaw, (this.lean || 0) + Math.sin(p * 0.5) * (s.mv ? 0.05 : 0.02), 'YXZ');
      q.position.y = Math.sin(p * 0.5) * (s.mv ? 0.05 : 0.035);
      const w = Math.sin(p) * (s.mv ? 0.035 : 0.018) + this.k.puff * Math.sin(p * 0.4), z = this.k.s; q.scale.set(z * (1 + w), z * (1 - w), z * (1 + w));
      for (const a of this.parts) a.m.rotation[a.a] = a.base + Math.sin(p * a.sp * 0.8 + a.ph) * a.amp * (s.mv ? 1.25 : 0.7);
      if (this.h) this.h.rotation.z = Math.sin(p * 0.5) * 0.05;
      const m = s.dead ? 'd' : s.evil ? 'e' : 'n';
      if (m !== this.mode) { this.mode = m; this.eyes.visible = m === 'n'; this.evil.visible = m === 'e'; this.deadF.visible = m === 'd'; q.traverse(c => { if (c.isMesh) { c.material = m === 'd' ? GHOST : MAT; c.castShadow = m !== 'd'; } }); }
      const bl = ((s.t || 1) * 0.27 + this.av * 0.37) % 1; this.eyes.scale.y = bl > 0.965 && !s.still ? 0.12 : 1;
      this.ball.visible = !!(s.dead || s.shield); this.ball.material = s.shield ? SHIELD : BUBBLE; if (this.ball.visible) this.ball.scale.setScalar(1 + Math.sin(p * 0.6) * 0.025);
    }
  }
  // concha mordida: o que sobra de quem foi pego
  const shells = {};
  function shellGeo(av) {
    if (shells[av]) return shells[av];
    const b = new Bag(), c = COLOR[av], half = up => { const g = new T.PlaneGeometry(1, 1, 60, 14), P = g.attributes.position; for (let i = 0; i < P.count; i++) { const a = P.getX(i) * 2.5, v = P.getY(i) + 0.5, rib = Math.cos(a * 13), bite = up && a > 0.35 && a < 0.95 ? 0.2 * Math.abs(Math.sin((a - 0.35) * 10.5)) + 0.06 : 0, r = v * (0.62 + rib * 0.025 * v - bite * v); P.setXYZ(i, Math.sin(a) * r, (Math.sin(v * 2.7) * 0.2 + rib * 0.018 * v) * (up ? 1 : -1), -Math.cos(a) * r + 0.3); } if (!up) { const I = g.index.array; for (let i = 0; i < I.length; i += 3) { const x = I[i]; I[i] = I[i + 1]; I[i + 1] = x; } } g.computeVertexNormals(); return g; };
    b.add(half(false), tone(c, -0.12), [0, 0.16, 0]).add(half(true), (x, y, z) => tone(c, Math.cos(Math.atan2(x, 0.3 - z) * 13) * 0.16 + 0.04), [0, 0.22, 0.1], [0.55, 0, 0]).add(sph(0.12), WHITE, [0.02, 0.3, -0.02]).add(sph(0.11), tone(c, -0.2), [0, 0.18, 0.32], 0, [1.7, 0.8, 0.7]);
    return (shells[av] = b.geo());
  }
  const SHELL = fogged(std({ side: T.DoubleSide }));

  // ---------------------------------------------------------------- texturas pequenas feitas na hora
  const tex = (c, rep) => { const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; if (rep) t.wrapS = t.wrapT = T.RepeatWrapping; return t; };
  uni.uCau.value = (() => { const N = 128, c = canvas(N), g = c.getContext('2d'), im = g.createImageData(N, N), P = Array.from({ length: 16 }, () => [rnd() * N, rnd() * N]); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let a = 1e9, b = 1e9; for (const p of P) { let dx = Math.abs(p[0] - x), dy = Math.abs(p[1] - y); dx = Math.min(dx, N - dx); dy = Math.min(dy, N - dy); const d = Math.hypot(dx, dy); if (d < a) { b = a; a = d; } else if (d < b) b = d; } const v = Math.max(0, 1 - (b - a) / 13), i = (y * N + x) * 4; im.data[i] = im.data[i + 1] = im.data[i + 2] = 40 + v * 215; im.data[i + 3] = 255; } g.putImageData(im, 0, 0); const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; return t; })();
  const glowTex = (() => { const c = canvas(64), g = c.getContext('2d'), k = g.createRadialGradient(32, 32, 0, 32, 32, 32); k.addColorStop(0, '#fff'); k.addColorStop(0.4, 'rgba(255,255,255,.35)'); k.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = k; g.fillRect(0, 0, 64, 64); return tex(c); })();
  const glowMat = (col, a) => new T.MeshBasicMaterial({ map: glowTex, color: col, transparent: true, opacity: a, depthWrite: false, blending: T.AdditiveBlending });
  const floorTex = (() => { const c = canvas(256), g = c.getContext('2d'); g.fillStyle = '#e9e9e9'; g.fillRect(0, 0, 256, 256); for (let i = 0; i < 4; i++) { const x = i % 2 * 128, y = (i >> 1) * 128; g.fillStyle = ['#f4f4f4', '#dedede', '#e2e2e2', '#efefef'][i]; g.fillRect(x + 3, y + 3, 122, 122); g.fillStyle = '#ffffff'; g.fillRect(x + 3, y + 3, 122, 3); g.fillStyle = '#b4b4b4'; g.fillRect(x + 3, y + 121, 122, 4); g.fillStyle = '#9b9b9b'; for (const [a, b] of [[12, 12], [116, 12], [12, 114], [116, 114]]) { g.beginPath(); g.arc(x + a, y + b, 2.6, 0, TAU); g.fill(); } } g.strokeStyle = '#777'; g.lineWidth = 3; g.strokeRect(0, 0, 256, 256); g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 256); g.moveTo(0, 128); g.lineTo(256, 128); g.stroke(); return tex(c, true); })();
  const stripe = (() => { const c = canvas(64), g = c.getContext('2d'); g.fillStyle = '#d2503f'; g.fillRect(0, 0, 64, 64); g.fillStyle = '#ffd58a'; for (const x of [-32, 32]) { g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 32, 64); g.lineTo(x + 96, 0); g.lineTo(x + 64, 0); g.fill(); } return tex(c, true); })();

  // ---------------------------------------------------------------- partículas: tudo em um desenho só
  class Dust {
    constructor(n, scene) {
      this.n = n; this.l = []; const g = this.g = new T.BufferGeometry(); this.p = new Float32Array(n * 3); this.c = new Float32Array(n * 4); this.k = new Float32Array(n * 2);
      g.setAttribute('position', new T.BufferAttribute(this.p, 3)); g.setAttribute('aC', new T.BufferAttribute(this.c, 4)); g.setAttribute('aK', new T.BufferAttribute(this.k, 2));
      this.m = new T.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { uS: { value: 1 } }, vertexShader: 'attribute vec4 aC;attribute vec2 aK;varying vec4 vC;varying float vK;uniform float uS;void main(){vC=aC;vK=aK.y;vec4 m=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*m;gl_PointSize=aK.x*uS/-m.z;}', fragmentShader: 'varying vec4 vC;varying float vK;void main(){vec2 p=gl_PointCoord*2.-1.;float d=length(p),a;if(vK<.5){a=smoothstep(1.,.86,d)*(.16+smoothstep(.55,.95,d)*.75)+smoothstep(.3,.12,length(p-vec2(-.35,-.38)));}else if(vK<1.5)a=smoothstep(1.,.5,d);else a=smoothstep(.9,.4,pow(abs(p.x),.55)+pow(abs(p.y),.55));gl_FragColor=vec4(vC.rgb,vC.a*min(a,1.));\n#include <colorspace_fragment>\n}' });
      const q = new T.Points(g, this.m); q.frustumCulled = false; q.renderOrder = 5; scene.add(q);
    }
    add(k, x, y, z, vx, vy, vz, r, life, col) { if (this.l.length < this.n) this.l.push({ k, x, y, z, vx, vy, vz, r, t: 0, m: life, c: col }); }
    burst(k, x, y, z, n, o) { const c = new T.Color(o.c || '#d9f6ff'); for (let i = 0; i < n; i++) { const a = Math.random() * TAU, v = (o.v || 1) * (0.3 + Math.random()), e = Math.random() * 1.2 - 0.2; this.add(k, x + (Math.random() - 0.5) * (o.s || 0.2), y + Math.random() * 0.2, z + (Math.random() - 0.5) * (o.s || 0.2), Math.cos(a) * v, e * v + (o.up || 0), Math.sin(a) * v, (o.r || 0.08) * (0.5 + Math.random()), (o.m || 0.8) * (0.6 + Math.random() * 0.8), c); } }
    step(dt, px) {
      this.m.uniforms.uS.value = px; const l = this.l; let n = 0;
      for (let i = 0; i < l.length; i++) { const p = l[i]; if ((p.t += dt) >= p.m) continue; const q = Math.exp(-dt * 2.6); p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vx *= q; p.vz *= q; if (p.k) p.vy *= q; const a = 1 - p.t / p.m; this.p[n * 3] = p.x + (p.k ? 0 : Math.sin(p.t * 7 + i) * 0.04); this.p[n * 3 + 1] = p.y; this.p[n * 3 + 2] = p.z; this.c[n * 4] = p.c.r; this.c[n * 4 + 1] = p.c.g; this.c[n * 4 + 2] = p.c.b; this.c[n * 4 + 3] = Math.min(1, a * 1.6); this.k[n * 2] = p.r * 2 * (p.k ? a * 0.6 + 0.4 : 1); this.k[n * 2 + 1] = p.k; l[n++] = p; }
      l.length = n; this.g.setDrawRange(0, n); for (const k of ['position', 'aC', 'aK']) this.g.attributes[k].needsUpdate = true;
    }
  }
  const DK = { bub: 0, dot: 1, star: 2 };

  // ---------------------------------------------------------------- a estação
  const RECTS = [...MAP.halls.map(h => ({ x: h[0], y: h[1], w: h[2], h: h[3], c: '#4a7488', hall: true })), ...MAP.rooms];
  // paredes = bordas da união de todas as salas e corredores
  const SEG = (() => {
    const xs = [...new Set(RECTS.flatMap(r => [r.x, r.x + r.w]))].sort((a, b) => a - b), ys = [...new Set(RECTS.flatMap(r => [r.y, r.y + r.h]))].sort((a, b) => a - b), out = [];
    const on = (i, j) => i >= 0 && j >= 0 && i < xs.length - 1 && j < ys.length - 1 && isFloor((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2);
    const run = (n, m, f, put) => { for (let a = 0; a < n; a++) for (const s of ['a', 'b']) { let st = -1; for (let b = 0; b <= m; b++) { const y = b < m && f(a, b, s); if (y && st < 0) st = b; if (!y && st >= 0) { put(a, st, b, s); st = -1; } } } };
    run(ys.length, xs.length - 1, (j, i, s) => s === 'a' ? on(i, j) && !on(i, j - 1) : on(i, j - 1) && !on(i, j), (j, a, b, s) => out.push({ d: s === 'a' ? 'n' : 's', x1: xs[a], x2: xs[b], y1: ys[j], y2: ys[j] }));
    run(xs.length, ys.length - 1, (i, j, s) => s === 'a' ? on(i, j) && !on(i - 1, j) : on(i - 1, j) && !on(i, j), (i, a, b, s) => out.push({ d: s === 'a' ? 'w' : 'e', x1: xs[i], x2: xs[i], y1: ys[a], y2: ys[b] }));
    return out;
  })();

  const scene = new T.Scene(); scene.background = new T.Color('#06222f');
  const hemi = new T.HemisphereLight('#d6f6ff', '#3a5a6c', 1.6), sun = new T.DirectionalLight('#fff1d8', 2.2); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 11, bottom: -11, near: 1, far: 40 }); scene.add(hemi, sun, sun.target);
  const dust = new Dust(420, scene), live = [];
  const X = v => v * U;

  function buildStation() {
    const W = 14 * U, HN = 1.25, HS = 0.32, w = new Bag(), f = new Bag();
    // chão com ladrilhos (a cor vem do vértice, o desenho vem da textura)
    const fl = []; RECTS.forEach((r, i) => { const g = new T.PlaneGeometry(X(r.w), X(r.h)); g.rotateX(-Math.PI / 2); g.translate(X(r.x + r.w / 2), r.hall ? -0.012 - i * 0.0005 : 0, X(r.y + r.h / 2)); const P = g.attributes.position, c = new Float32Array(P.count * 3), uv = g.attributes.uv, k = new T.Color(tone(r.c, r.hall ? -0.12 : 0.1)); for (let j = 0; j < P.count; j++) { c.set([k.r, k.g, k.b], j * 3); uv.setXY(j, P.getX(j) / 2.4, P.getZ(j) / 2.4); } g.setAttribute('color', new T.BufferAttribute(c, 3)); fl.push(g); });
    const floor = new T.Mesh(T.mergeGeometries(fl), fogged(new T.MeshLambertMaterial({ vertexColors: true, map: floorTex }), true)); floor.receiveShadow = true; scene.add(floor);
    for (const r of RECTS) f.add(box(X(r.w) + W * 2.4, 1.1, X(r.h) + W * 2.4), '#2c5163', [X(r.x + r.w / 2), -0.62, X(r.y + r.h / 2)]).add(box(X(r.w) + W * 3.4, 0.16, X(r.h) + W * 3.4), '#7fb0bd', [X(r.x + r.w / 2), -0.3, X(r.y + r.h / 2)]);
    for (const s of SEG) {
      const hor = s.d === 'n' || s.d === 's', h = s.d === 'n' ? HN : s.d === 's' ? HS : 0.62, o = (s.d === 'n' || s.d === 'w' ? -7 : 7), room = MAP.rooms.find(r => { const mx = (s.x1 + s.x2) / 2 - (hor ? 0 : o), my = (s.y1 + s.y2) / 2 - (hor ? o : 0); return mx > r.x && mx < r.x + r.w && my > r.y && my < r.y + r.h; }), col = room ? room.c : '#4a7488';
      let a = hor ? s.x1 : s.y1, b = hor ? s.x2 : s.y2; if (hor) { if (!isFloor(a - 7, s.y1 + o)) a -= 14; if (!isFloor(b + 7, s.y1 + o)) b += 14; }
      const L = X(b - a), M = X((a + b) / 2), F = X((hor ? s.y1 : s.x1) + o), at = y => hor ? [M, y, F] : [F, y, M], d = (y, t) => hor ? box(L, y, t) : box(t, y, L);
      w.add(d(h, W), tone(col, -0.05), at(h / 2)).add(d(0.09, W + 0.08), '#a9d3da', at(h + 0.03)).add(d(0.14, W + 0.06), tone(col, -0.5), at(0.07));
      if (s.d === 'n') { for (let q = a + 40; q < b - 20; q += 80) w.add(box(0.07, h, 0.06), tone(col, -0.3), [X(q), h / 2, F + W / 2]); w.add(box(L, 0.05, 0.04), tone(col, 0.35), [M, 0.88, F + W / 2]); }
    }
    PROPS(w);
    const st = new T.Mesh(w.geo(), WORLD); st.castShadow = st.receiveShadow = true; scene.add(st); const hull = new T.Mesh(f.geo(), WORLD); scene.add(hull);
    // nome das salas no chão
    for (const r of MAP.rooms) { const c = canvas(512, 64), g = c.getContext('2d'); g.font = '800 40px "Trebuchet MS",Verdana,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; if ('letterSpacing' in g) g.letterSpacing = '6px'; g.fillText(r.n.toUpperCase(), 256, 34); const m = new T.Mesh(new T.PlaneGeometry(6, 0.75), fogged(new T.MeshBasicMaterial({ map: tex(c), transparent: true, opacity: 0.4, depthWrite: false }))); m.rotation.x = -Math.PI / 2; m.position.set(X(r.x + r.w / 2), 0.02, X(r.y + r.h) - 0.55); scene.add(m); }
    // linha tracejada dos corredores
    const ln = new Bag(); for (const [x, y, hw, hh] of MAP.halls) { const wide = hw > hh, n = Math.floor((wide ? hw : hh) / 36); for (let i = 0; i < n; i++) ln.add(box(wide ? 0.34 : 0.07, 0.02, wide ? 0.07 : 0.34), '#7fe0c8', [X(wide ? x + 24 + i * 36 : x + hw / 2), 0.006, X(wide ? y + hh / 2 : y + 24 + i * 36)]); } scene.add(new T.Mesh(ln.geo(), WORLD));
  }

  // decoração parada
  function PROPS(w) {
    const R = {}; for (const r of MAP.rooms) R[r.k] = r; const C = ['#ff6f91', '#ffb06b', '#b983ff', '#ff5a74', '#ffd45c', '#5fe0c0'];
    const coral = (x, y, h, c) => { const go = (p, a, b, l, r, n) => { const q = [p[0] + Math.cos(a) * Math.sin(b) * l, p[1] + Math.cos(b) * l, p[2] + Math.sin(a) * Math.sin(b) * l * 0.6]; w.add(tube([p, q], r, r * 0.75, 3, 6), c).add(sph(r * 0.95, 8, 6), tone(c, n ? 0 : 0.35), q); if (n) { go(q, a + 0.5, b + 0.45, l * 0.75, r * 0.75, n - 1); go(q, a + 2.9, b + 0.5 * rnd() + 0.2, l * 0.75, r * 0.75, n - 1); } }; go([X(x), 0, X(y)], rnd() * 6, 0.1, h, h * 0.2, 2); go([X(x) + 0.12, 0, X(y)], rnd() * 6, 0.6, h * 0.7, h * 0.17, 1); };
    const plant = (x, y, n, h, c) => { for (let i = 0; i < n; i++) { const a = i / n * TAU, q = 0.12 + rnd() * 0.16; w.add(tube([[X(x), 0.1, X(y)], [X(x) + Math.cos(a) * q * 0.5, h * 0.6, X(y) + Math.sin(a) * q * 0.5], [X(x) + Math.cos(a) * q * 2, h * (0.8 + rnd() * 0.3), X(y) + Math.sin(a) * q * 2]], 0.05, 0.015, 6, 5), tone(c, rnd() * 0.3 - 0.15)); } };
    const pot = (x, y) => { w.add(cyl(0.3, 0.22, 0.36), '#c9785a', [X(x), 0.18, X(y)]).add(cyl(0.33, 0.33, 0.08), '#e0906e', [X(x), 0.36, X(y)]); plant(x, y, 9, 0.95, '#45b877'); };
    const crate = (x, y, s, c, z = 0, r = 0) => { const h = X(s), p = [X(x), z + h / 2, X(y)]; w.add(box(h, h, h), c, p, [0, r, 0]); for (const q of [-1, 1]) w.add(box(h * 1.05, h * 0.13, h * 1.05), tone(c, -0.25), [p[0], p[1] + q * h * 0.44, p[2]], [0, r, 0]); w.add(box(h * 0.14, h, h * 1.05), tone(c, 0.18), p, [0, r, 0]).add(box(h * 1.05, h, h * 0.14), tone(c, 0.18), p, [0, r, 0]); };
    const port = (x, y, s) => w.add(tor(s, s * 0.22), '#d5e7ea', [X(x), 0.68, X(y) + 0.02]).add(cyl(s, s, 0.05, 24), '#0d5f7c', [X(x), 0.68, X(y)], [Math.PI / 2, 0, 0]).add(sph(s * 0.3, 10, 8), '#8fe4f2', [X(x) - s * 0.35, 0.68 + s * 0.35, X(y) + 0.03], 0, [1, 1, 0.2]);
    const disc = (x, y, r0, r1, c, h) => { const g = new T.RingGeometry(r0, r1, 56); g.rotateX(-Math.PI / 2); w.add(g, c, [X(x), h || 0.012, X(y)]); };
    let r = R.domo, mx = r.x + r.w / 2, my = r.y + r.h / 2;
    disc(mx, my, 2.75, 2.88, '#ffd58a'); disc(mx, my, 1.5, 1.57, '#ffd58a'); for (let i = 0; i < 16; i++) { const a = i / 16 * TAU, l = i % 4 ? (i % 2 ? 1.9 : 2.2) : 2.65, g = new T.BufferGeometry(), v = (q, b) => [Math.cos(b) * q, 0, Math.sin(b) * q]; g.setAttribute('position', new T.BufferAttribute(new Float32Array([...v(1.58, a + 0.16), ...v(l, a), ...v(1.58, a - 0.16)].reverse().reduce((o2, _, i2, s) => { if (i2 % 3 === 0) o2.push(s[i2 + 2], s[i2 + 1], s[i2]); return o2; }, [])), 3)); g.computeVertexNormals(); if (g.attributes.normal.getY(0) < 0) { const P = g.attributes.position, t = [P.getX(0), P.getZ(0)]; P.setXYZ(0, P.getX(1), 0, P.getZ(1)); P.setXYZ(1, t[0], 0, t[1]); g.computeVertexNormals(); } w.add(g, i % 2 ? '#5fc7b4' : '#e8bd72', [X(mx), 0.012, X(my)]); }
    for (const x of [150, 210, 270, 330]) port(r.x + x, r.y, 0.27); pot(r.x + 470, r.y + 20); pot(r.x + 28, r.y + 318);
    r = R.coral; for (let i = 0; i < 26; i++) { const x = r.x + 20 + rnd() * (r.w - 40), y = r.y + 20 + rnd() * (r.h - 40); w.add(sph(0.3 + rnd() * 0.5, 14, 8), i % 2 ? '#e9c79a' : '#d8a98a', [X(x), 0, X(y)], 0, [1, 0.03, 0.7]); if (i % 3 === 0) for (let k = 0; k < 5; k++) w.add(cone(0.045, 0.2, 6), '#ff8f5e', [X(x) + Math.cos(k * TAU / 5) * 0.09, 0.03, X(y) + Math.sin(k * TAU / 5) * 0.09], [Math.PI / 2, 0, -k * TAU / 5 - Math.PI / 2, 'YXZ'], [1, 1, 0.5]); }
    for (let i = 0; i < 9; i++) if (i !== 1 && i !== 2) coral(r.x + 28 + i * 50, r.y + 6, 0.26 + rnd() * 0.12, C[i % 6]); for (const [x, y] of [[20, 220], [18, 300], [445, 255]]) coral(r.x + x, r.y + y, 0.3, C[(x + y) % 6]);
    w.add(sph(0.75, 12, 8), '#8d7a86', [X(365), 0.05, X(225)], [0, 0.5, 0], [0.95, 0.6, 0.6]).add(sph(0.4, 10, 7), '#a08c98', [X(338), 0.05, X(235)], 0, [1, 0.8, 0.8]); coral(368, 218, 0.36, '#ff6f91'); coral(345, 228, 0.24, '#5fe0c0');
    r = R.sonar; mx = r.x + r.w / 2; my = r.y + r.h / 2; { const g = new T.CircleGeometry(2.25, 56); g.rotateX(-Math.PI / 2); w.add(g, '#0d3448', [X(mx), 0.01, X(my)]); } for (const q of [2.2, 1.5, 0.8]) disc(mx, my, q - 0.03, q + 0.03, '#58c4dc', 0.02); w.add(box(4.4, 0.012, 0.03), '#3d91a8', [X(mx), 0.02, X(my)]).add(box(0.03, 0.012, 4.4), '#3d91a8', [X(mx), 0.02, X(my)]);
    for (const [x, q, c] of [[110, 1.5, '#12495c'], [210, 1.9, '#12495c'], [298, 1, '#12495c']]) w.add(box(q, 0.75, 0.1), '#c8dde2', [X(r.x + x), 0.72, X(r.y)]).add(box(q - 0.14, 0.62, 0.1), c, [X(r.x + x), 0.72, X(r.y) + 0.03]); w.add(tube([[X(r.x + 385), 0, X(r.y) + 0.1], [X(r.x + 385), 1.2, X(r.y) + 0.1]], 0.1, 0.1), '#8fb0ba');
    r = R.lab; for (let i = 0; i < 4; i++) { const x = r.x + 142 + i * 56; if (x > 1998 - 0 && x < 2112) { /* parede livre */ } w.add(cyl(0.33, 0.36, 0.16), '#c4cfe8', [X(x), 0.08, X(r.y + 12)]).add(cyl(0.33, 0.33, 0.1), '#c4cfe8', [X(x), 1.05, X(r.y + 12)]); }
    w.add(box(2.8, 0.1, 1.12), '#dfe6fb', [X(2000), 0.62, X(278)]).add(box(2.6, 0.55, 0.92), '#6c79b5', [X(2000), 0.3, X(278)]); for (const [x, c] of [[-50, '#ff7f9c'], [-26, '#7fe0c8'], [0, '#ffd58a'], [44, '#9cc7ff']]) w.add(cone(0.17, 0.32, 16), c, [X(2000 + x), 0.83, X(280)]).add(cyl(0.05, 0.05, 0.2), '#eaf6ff', [X(2000 + x), 1, X(280)]); w.add(box(0.42, 0.3, 0.06), '#1b2550', [X(2022), 0.86, X(268)], [-0.2, 0, 0]);
    r = R.gerador; mx = r.x + r.w / 2; my = r.y + r.h / 2; { const g = new T.CircleGeometry(2.05, 48); g.rotateX(-Math.PI / 2); w.add(g, '#2a1d0e', [X(mx), 0.01, X(my)]); } w.add(tor(2.05, 0.09), '#ffc44a', [X(mx), 0.02, X(my)], [Math.PI / 2, 0, 0]);
    for (const [x0, x1] of [[14, 172], [306, 410]]) for (const y of [0.55, 0.85]) w.add(cyl(0.08, 0.08, X(x1 - x0), 12), y > 0.6 ? '#e09a45' : '#9fb0b8', [X(r.x + (x0 + x1) / 2), y, X(r.y) + 0.08], [0, 0, Math.PI / 2]); w.add(cyl(0.44, 0.44, 1.7, 28), '#c98a3c', [X(r.x + 358), 0.5, X(r.y + 24)], [0, 0, Math.PI / 2]); for (const q of [-0.6, 0, 0.6]) w.add(cyl(0.48, 0.48, 0.12, 28), '#ffce6e', [X(r.x + 358) + q, 0.5, X(r.y + 24)], [0, 0, Math.PI / 2]);
    r = R.cozinha; w.add(box(3, 0.6, 0.55), '#dce8e4', [X(2203), 0.3, X(r.y + 14)]).add(box(3.1, 0.08, 0.62), '#8a5f40', [X(2203), 0.63, X(r.y + 14)]); for (const [x, c] of [[2145, '#e0674f'], [2190, '#4f8fc0'], [2240, '#e8b04e']]) w.add(cyl(0.26, 0.24, 0.32), c, [X(x), 0.83, X(r.y + 13)]).add(tor(0.26, 0.03), tone(c, 0.4), [X(x), 0.99, X(r.y + 13)], [Math.PI / 2, 0, 0]);
    for (const x of [1960, 2050, 2140]) { w.add(box(1.12, 0.34, 1.6), '#8a5f40', [X(x), 0.17, X(780)]).add(box(0.94, 0.3, 1.42), '#3d2a1b', [X(x), 0.21, X(780)]); for (let k = 0; k < 3; k++) plant(x + (k % 2 ? 9 : -9), 755 + k * 25, 6, 0.95, '#4cc46a'); }
    r = R.comporta; w.add(box(4, 0.3, 0.2), '#e6b84c', [X(380), 0.15, X(1212)]).add(box(4, 0.3, 0.2), '#e6b84c', [X(380), 0.15, X(1328)]).add(box(0.2, 0.3, 2.4), '#e6b84c', [X(282), 0.15, X(1270)]).add(box(0.2, 0.3, 2.4), '#e6b84c', [X(478), 0.15, X(1270)]); for (let i = 0; i < 10; i++) for (const y of [1212, 1328]) w.add(box(0.18, 0.31, 0.21), '#22303a', [X(292 + i * 19.5), 0.151, X(y)]);
    w.add(tor(0.62, 0.12), '#c5d6da', [X(r.x + 345), 0.72, X(r.y) + 0.05]).add(cyl(0.6, 0.6, 0.12, 32), '#c0503f', [X(r.x + 345), 0.72, X(r.y) + 0.02], [Math.PI / 2, 0, 0]); for (let i = 0; i < 4; i++) w.add(box(1, 0.08, 0.08), '#ffe2cf', [X(r.x + 345), 0.72, X(r.y) + 0.13], [0, 0, i * Math.PI / 4]); port(r.x + 60, r.y, 0.26); port(r.x + 112, r.y, 0.26);
    r = R.deposito; crate(964, 1174, 44, '#c08a52'); crate(1012, 1172, 40, '#5f9aa6'); crate(1062, 1175, 46, '#c08a52', 0, 0.12); crate(985, 1172, 34, '#a8624e', 0.88, 0.3); crate(1172, 1408, 42, '#c08a52', 0, 0.1); crate(1222, 1410, 40, '#a8624e'); crate(1350, 1178, 34, '#5f9aa6', 0, 0.2);
    r = R.aquario; w.add(box(4.1, 0.5, 2.1), '#7fb4c2', [X(2020), 0.25, X(1280)]); for (const x of [120, 200]) port(r.x + x, r.y, 0.3); port(r.x + 430, r.y, 0.3); pot(2240, 1290);
  }

  // coisas que se mexem na estação
  let gears = [], sweep, bellTop, fishes, jelly = [], leakMesh, poolA, poolB;
  const mesh = (g, m, p, sh) => { const q = new T.Mesh(g, m); if (p) q.position.set(...p); q.castShadow = !!sh; scene.add(q); return q; };
  const waterMat = a => fogged(new T.MeshStandardMaterial({ color: '#35b7dc', transparent: true, opacity: a, roughness: 0.12, depthWrite: false }), true);
  const consoles = [], markers = [], vents = [], doors = [];
  function buildLive() {
    const gear = (r, n, c) => { const s = new T.Shape(); for (let i = 0; i < n * 4; i++) { const a = i / (n * 4) * TAU, q = i % 4 < 2 ? r : r * 0.8; i ? s.lineTo(Math.cos(a) * q, Math.sin(a) * q) : s.moveTo(q, 0); } for (let i = 0; i < 4; i++) { const h = new T.Shape(), a = i * TAU / 4; h.absarc(Math.cos(a) * r * 0.45, Math.sin(a) * r * 0.45, r * 0.16, 0, TAU, true); s.holes.push(h); } const g = new T.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.02, bevelSegments: 2, curveSegments: 8 }); g.rotateX(-Math.PI / 2); return new Bag().add(g, c).add(cyl(r * 0.22, r * 0.22, 0.2), tone(c, -0.4), [0, 0.1, 0]).geo(); };
    gears = [mesh(gear(1.12, 10, '#d99a45'), WORLD, [X(310 - 27), 0.02, X(788)]), mesh(gear(0.72, 7, '#a9b8c0'), WORLD, [X(310 + 49), 0.02, X(750)])];
    { const g = new T.CircleGeometry(2.2, 24, 0, 1.1), n = g.attributes.position.count, c = new Float32Array(n * 3); for (let i = 1; i < n; i++) { const k = (i - 1) / (n - 2); c.set([0.25 * k, 0.85 * k, k], i * 3); } g.setAttribute('color', new T.BufferAttribute(c, 3)); g.rotateX(-Math.PI / 2); sweep = mesh(g, new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, blending: T.AdditiveBlending, depthWrite: false }), [X(1010), 0.03, X(230)]); }
    // sino
    mesh(new Bag().add(cyl(0.62, 0.7, 0.2, 32), '#8d6b43', [0, 0.1, 0]).add(cyl(0.52, 0.56, 0.14, 32), '#c9a063', [0, 0.26, 0]).geo(), WORLD, [X(MAP.bell[0]), 0, X(MAP.bell[1])], 1);
    bellTop = mesh(new T.LatheGeometry([[0, 0.86], [0.1, 0.85], [0.24, 0.74], [0.3, 0.45], [0.35, 0.2], [0.47, 0.02], [0.44, 0], [0.3, 0.12], [0, 0.2]].map(p => new T.Vector2(...p)).reverse(), 36), fogged(new T.MeshStandardMaterial({ color: '#ffc23d', roughness: 0.25, metalness: 0.35, side: T.DoubleSide })), [X(MAP.bell[0]), 0.38, X(MAP.bell[1])], 1); bellTop.add(new T.Mesh(sph(0.09), bellTop.material)); bellTop.children[0].position.y = 0.9;
    // terminais de tarefa e de conserto
    const cg = new Bag().add(box(0.8, 0.42, 0.44), '#57808f', [0, 0.21, 0]).add(box(0.92, 0.08, 0.54), '#8fb8c3', [0, 0.44, 0.02]).add(box(1.04, 0.74, 0.16), '#a9cdd5', [0, 0.84, -0.08], [-0.35, 0, 0]).add(cyl(0.035, 0.035, 0.06, 8), '#ff6b57', [-0.2, 0.5, 0.18]).add(cyl(0.035, 0.035, 0.06, 8), '#ffd58a', [0, 0.5, 0.18]).add(cyl(0.035, 0.035, 0.06, 8), '#7fe0c8', [0.2, 0.5, 0.18]).geo();
    const put = (s, col, ref) => {
      const c = canvas(128, 88), g = c.getContext('2d'); g.fillStyle = '#0e3346'; g.fillRect(0, 0, 128, 88); g.strokeStyle = col; g.lineWidth = 7; g.strokeRect(3, 3, 122, 82); g.font = '54px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; g.fillText(ICON[s.g], 64, 48);
      const q = mesh(cg, WORLD, [X(s.x), 0, X(s.y)], 1); q.receiveShadow = true; const m = fogged(new T.MeshBasicMaterial({ map: tex(c) })), sc = new T.Mesh(new T.PlaneGeometry(0.9, 0.62), m); sc.position.set(0, 0.87, 0.01); sc.rotation.x = -0.35; q.add(sc);
      const mk = mesh(new Bag().add(cone(0.24, 0.5, 20), col, [0, 0, 0], [Math.PI - 0.5, 0, 0]).geo(), new T.MeshBasicMaterial({ vertexColors: true }), [X(s.x), 1.8, X(s.y)]), gl = mesh(new T.PlaneGeometry(2.6, 2.6), glowMat(col, 0.5), [X(s.x), 0.04, X(s.y)]); gl.rotation.x = -Math.PI / 2; consoles.push(Object.assign({ m, mk, gl, on: false }, ref));
    };
    MAP.stations.forEach((s, i) => put(s, '#ffd58a', { task: i })); for (const k in MAP.fix) MAP.fix[k].forEach((s, i) => put(s, '#ff6b57', { sab: k, i }));
    // tubos
    const vb = new Bag().add(tor(0.62, 0.1), '#9dbfc8', [0, 0.05, 0], [Math.PI / 2, 0, 0]).add(cyl(0.6, 0.6, 0.02, 32), '#04131c', [0, 0.02, 0]).geo(), lid = new Bag(); lid.add(tor(0.52, 0.04), '#5f8794', [0, 0, 0], [Math.PI / 2, 0, 0]); for (let i = -3; i <= 3; i++) lid.add(box(Math.sqrt(1 - (i / 3.6) ** 2) * 1.04, 0.05, 0.07), '#5f8794', [0, 0, i * 0.145]); const lg = lid.geo();
    for (const v of MAP.vents) { mesh(vb, WORLD, [X(v.x), 0, X(v.y)]); const p = new T.Group(); p.position.set(X(v.x), 0.07, X(v.y) - 0.52); const l = new T.Mesh(lg, WORLD); l.position.z = 0.52; p.add(l); scene.add(p); const gl = mesh(new T.PlaneGeometry(2.4, 2.4), glowMat('#ff7a68', 0.5), [X(v.x), 0.03, X(v.y)]); gl.rotation.x = -Math.PI / 2; vents.push({ p, gl, o: 0 }); }
    // portas
    for (const d of DOORS) { const hor = d.w > d.h, L = X(hor ? d.w : d.h) / 2, pr = [0, 1].map(s => { const t = stripe.clone(); t.repeat.set(L / 0.5, 1.6); t.needsUpdate = true; const m = mesh(hor ? box(L, 0.95, 0.24) : box(0.24, 0.95, L), fogged(new T.MeshLambertMaterial({ map: t })), null, 1); m.visible = false; return m; }); doors.push({ d, hor, L, pr, k: 0 }); }
    // peixinhos (dentro do aquário e do lado de fora) e águas-vivas
    const fg = new Bag().add(sph(0.12, 12, 8), WHITE, [0, 0, 0], 0, [0.55, 0.8, 1.2]).add(cone(0.09, 0.14, 8), WHITE, [0, 0, -0.18], [Math.PI / 2, 0, 0], [0.35, 1, 1]).geo(); fishes = new T.InstancedMesh(fg, fogged(std()), 90); fishes.frustumCulled = false; const cc = new T.Color(); for (let i = 0; i < 90; i++) fishes.setColorAt(i, cc.set(['#ffb347', '#ff7f6b', '#ffe07a', '#8ff0e0', '#9fc4ff'][i % 5])); scene.add(fishes);
    poolA = mesh(new T.PlaneGeometry(3.8, 2.2).rotateX(-Math.PI / 2), waterMat(0.75), [X(380), 0.24, X(1270)]); mesh(new T.PlaneGeometry(3.8, 2.2).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: '#07344a' }), [X(380), 0.02, X(1270)]); poolB = mesh(box(3.9, 0.55, 1.9), waterMat(0.2), [X(2020), 0.78, X(1280)]);
    const tubeC = ['#4fe8c0', '#a87bff', '#ff7fa8', '#6fc0ff']; tubeC.forEach((c, i) => mesh(cyl(0.3, 0.3, 0.88, 24), new T.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.5, transparent: true, opacity: 0.75, roughness: 0.1 }), [X(1892 + i * 56), 0.6, X(112)]));
    const jm = new T.MeshStandardMaterial({ color: '#ff9fdc', emissive: '#b0409a', emissiveIntensity: 0.5, transparent: true, opacity: 0.72, roughness: 0.3 }), jg = (() => { const b = new Bag().add(new T.SphereGeometry(0.5, 24, 12, 0, TAU, 0, Math.PI * 0.55), WHITE); for (let i = 0; i < 7; i++) { const a = i / 7 * TAU; b.add(tube([[Math.cos(a) * 0.3, 0, Math.sin(a) * 0.3], [Math.cos(a) * 0.4, -0.4, Math.sin(a) * 0.32], [Math.cos(a) * 0.26, -0.9, Math.sin(a) * 0.3]], 0.04, 0.015, 8, 5), WHITE); } return b.geo(); })();
    [[690, 560], [1560, 540], [740, 1060], [1650, 1040], [2370, 540], [20, 1010], [670, 40], [1480, 420]].forEach(([x, y], i) => { const q = mesh(jg, jm, [X(x), -0.4, X(y)]); jelly.push({ q, i, y: X(y) }); });
    leakMesh = new T.Group(); for (const r of RECTS) { const m = new T.Mesh(new T.PlaneGeometry(X(r.w), X(r.h)).rotateX(-Math.PI / 2), null); m.position.set(X(r.x + r.w / 2), r.hall ? 0 : 0.004, X(r.y + r.h / 2)); leakMesh.add(m); } const lm = waterMat(0.42); leakMesh.children.forEach(m => { m.material = lm; }); leakMesh.visible = false; scene.add(leakMesh);
    const gl = { domo: '#7fe0c8', coral: '#ff8fb0', sonar: '#5fd8ff', lab: '#a48cff', gerador: '#ffb63d', cozinha: '#7fe08a', comporta: '#5fd8ff', deposito: '#ffd58a', aquario: '#4fc8ff' }; for (const r of MAP.rooms) { const m = mesh(new T.PlaneGeometry(X(r.w) * 1.05, X(r.h) * 1.1).rotateX(-Math.PI / 2), glowMat(gl[r.k], 0.2), [X(r.x + r.w / 2), 0.035, X(r.y + r.h / 2)]); live.push({ k: r.k, m }); }
  }
  // fundo do mar em volta da estação
  let kelpMat;
  function buildSea() {
    const g = new T.PlaneGeometry(90, 70, 90, 70); g.rotateX(-Math.PI / 2); const P = g.attributes.position; for (let i = 0; i < P.count; i++) { const x = P.getX(i), z = P.getZ(i); P.setY(i, Math.sin(x * 0.5) * 0.3 + Math.cos(z * 0.62 + x * 0.2) * 0.35 + rnd() * 0.12); } g.computeVertexNormals();
    const b = new Bag().add(g, (x, y) => tone('#1f6678', clamp(y * 0.3 - 0.2, -0.5, 0.2)), [24, -4, 15]);
    for (let i = 0; i < 110; i++) { const x = -16 + rnd() * 80, z = -14 + rnd() * 58, s = 0.4 + rnd() * 1.4; b.add(sph(s, 9, 6), tone('#2b5a6c', rnd() * 0.3 - 0.25), [x, -4 + s * 0.2, z], [rnd(), rnd() * 6, 0], [1, 0.65, 0.85]); if (i % 3 === 0) for (let k = 0; k < 4; k++) b.add(tube([[x + k * 0.2, -4, z + s * 0.6], [x + k * 0.3, -3.4, z + s * 0.6], [x + k * 0.42, -3 + rnd() * 0.5, z + s * 0.6]], 0.09, 0.05, 4, 6), ['#c65a86', '#d98a5a', '#8a6fd0'][i % 9 / 3 | 0]); }
    const sea = new T.Mesh(b.geo(), SEA); sea.renderOrder = 2; scene.add(sea);
    const k = new Bag(); for (let i = 0; i < 190; i++) { const x = -14 + rnd() * 76, z = -12 + rnd() * 54, h = 1 + rnd() * 1.6; k.add(tube([[x, -4.2, z], [x + 0.1, -4.2 + h * 0.5, z], [x, -4.2 + h, z]], 0.12, 0.02, 5, 5), tone('#2f9a6c', rnd() * 0.4 - 0.3)); }
    kelpMat = new T.MeshLambertMaterial({ vertexColors: true }); fogged(kelpMat, false, true); const base = kelpMat.onBeforeCompile; kelpMat.onBeforeCompile = s => { base(s); s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uT;').replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat hh=max(0.,position.y+4.2);transformed.x+=sin(uT*1.1+position.x*2.+position.z)*hh*hh*.09;'); }; kelpMat.customProgramCacheKey = () => 'kelp'; scene.add(new T.Mesh(k.geo(), kelpMat));
  }

  // ---------------------------------------------------------------- máquina de desenhar
  const cv = o.canvas, R = new T.WebGLRenderer({ canvas: cv, antialias: true, powerPreference: 'high-performance' });
  R.outputColorSpace = T.SRGBColorSpace; R.shadowMap.enabled = true; R.shadowMap.type = T.PCFShadowMap;
  const cam = new T.PerspectiveCamera(30, 1, 1, 90), PITCH = 0.98; let W = 1, H = 1, D = 22, ratio = Math.min(1.5, window.devicePixelRatio || 1);
  const visRT = new T.WebGLRenderTarget(512, 512, { depthBuffer: false }); uni.uVis.value = visRT.texture;
  const N = 480, fanG = new T.BufferGeometry(), fanP = new Float32Array((N + 2) * 3); fanG.setAttribute('position', new T.BufferAttribute(fanP, 3)); { const I = []; for (let i = 1; i <= N; i++) I.push(0, i, i + 1); fanG.setIndex(I); }
  const fanM = new T.ShaderMaterial({ side: T.DoubleSide, depthTest: false, uniforms: { uR: { value: 1 } }, vertexShader: 'varying vec2 v;void main(){v=position.xy;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader: 'varying vec2 v;uniform float uR;void main(){float a=smoothstep(uR,uR*.52,length(v));gl_FragColor=vec4(a,a,a,1.);}' }), fanS = new T.Scene(), fan = new T.Mesh(fanG, fanM), flat = new T.Camera(); fan.frustumCulled = false; fanS.add(fan); fanS.background = new T.Color(0);

  function resize() { W = window.innerWidth; H = window.innerHeight; R.setPixelRatio(ratio); R.setSize(W, H, false); const S = Math.max(W, H * 1.35) / 1200; D = H / S * U * 0.96 / (2 * Math.tan(15 * Math.PI / 180)); cam.aspect = W / H; cam.updateProjectionMatrix(); sCam.aspect = W / H; sCam.updateProjectionMatrix(); }
  // se o computador não acompanhar, baixa a nitidez e depois as sombras, sem travar o jogo
  // Trocar a resolução custa uns 50 ms: só com o jogador parado ou em cena, a não ser que já esteja bem lento.
  // As sombras são apagadas pela intensidade: desligar castShadow recompilaria todos os shaders no meio da partida.
  let slow = 0, avg = 16, shadows = true;
  function adapt(ms, calm) {
    if (ms > 200) return; avg += (ms - avg) * 0.05;
    if (avg > 19) slow++; else if (avg < 17.5) slow = 0;
    if (slow < 40 || (!calm && avg < 27 && ratio > 0.66)) return;
    slow = 0; avg = 16;
    if (ratio > 0.66) { ratio = ratio > 1 ? 1 : ratio > 0.8 ? 0.8 : 0.65; resize(); }
    else if (shadows) { shadows = false; sun.shadow.intensity = 0; sun.shadow.autoUpdate = false; }
  }

  function castRays(px, py, vis, shut) {
    const edges = SEG.slice(); for (const d of shut) if (!inDoor(d, px, py, MAP.r)) edges.push({ x1: d.x, x2: d.x + d.w, y1: d.y, y2: d.y }, { x1: d.x, x2: d.x + d.w, y1: d.y + d.h, y2: d.y + d.h }, { x1: d.x, x2: d.x, y1: d.y, y2: d.y + d.h }, { x1: d.x + d.w, x2: d.x + d.w, y1: d.y, y2: d.y + d.h });
    const K = U / RANGE; fanP[0] = fanP[1] = 0;
    for (let i = 0; i <= N; i++) {
      const a = i / N * TAU, c = Math.cos(a), s = Math.sin(a); let t = vis;
      for (const e of edges) { if (e.y1 === e.y2) { if (s > -1e-6 && s < 1e-6) continue; const q = (e.y1 - py) / s; if (q > 0 && q < t) { const x = px + c * q; if (x >= e.x1 - 0.5 && x <= e.x2 + 0.5) t = q; } } else { if (c > -1e-6 && c < 1e-6) continue; const q = (e.x1 - px) / c; if (q > 0 && q < t) { const y = py + s * q; if (y >= e.y1 - 0.5 && y <= e.y2 + 0.5) t = q; } } }
      t += 20; fanP[(i + 1) * 3] = c * t * K; fanP[(i + 1) * 3 + 1] = s * t * K;
    }
    fanG.attributes.position.needsUpdate = true; fanM.uniforms.uR.value = (vis + 6) * K; uni.uC.value.set(px * U, py * U); R.setRenderTarget(visRT); R.render(fanS, flat); R.setRenderTarget(null);
  }

  // nomes e reações ficam sempre virados para a câmera
  const labels = {};
  function label(text, col) { const k = text + col; if (labels[k]) return labels[k]; const c = canvas(320, 64), g = c.getContext('2d'); g.font = '700 38px "Trebuchet MS",Verdana,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 9; g.strokeStyle = 'rgba(4,18,27,.92)'; g.fillStyle = col; g.strokeText(text, 160, 33, 306); g.fillText(text, 160, 33, 306); return (labels[k] = new T.SpriteMaterial({ map: tex(c), transparent: true, depthTest: false, depthWrite: false })); }
  const emoM = EMO.map(e => { const c = canvas(128), g = c.getContext('2d'); g.fillStyle = '#f7fcfc'; g.strokeStyle = '#0a1b27'; g.lineWidth = 7; g.beginPath(); g.roundRect ? g.roundRect(8, 6, 112, 94, 36) : g.rect(8, 6, 112, 94); g.moveTo(34, 98); g.lineTo(22, 124); g.lineTo(64, 99); g.stroke(); g.fill(); g.font = '62px ' + FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#000'; g.fillText(e, 64, 57); return new T.SpriteMaterial({ map: tex(c), transparent: true, depthTest: false, depthWrite: false }); });

  const actors = new Map(); // chave -> boneco em jogo
  function actor(key, p) {
    let a = actors.get(key); if (a && (a.c.av !== p.av || a.c.hat !== p.hat)) { scene.remove(a.g); actors.delete(key); a = null; }
    if (!a) { a = { c: new Boneco(p.av, p.hat), g: new T.Group(), em: 0 }; a.name = new T.Sprite(); a.name.scale.set(2.35, 0.47, 1); a.name.position.y = 1.52; a.name.renderOrder = 8; a.emo = new T.Sprite(emoM[0]); a.emo.renderOrder = 9; a.emo.visible = false; a.g.add(a.c.root, a.name, a.emo); a.c.root.position.y = 0.66; a.c.root.scale.setScalar(1.08); a.c.root.rotation.x = -0.5; // inclina para a câmera ver o rosto
       scene.add(a.g); actors.set(key, a); }
    return a;
  }
  const shellM = new Map(), waves = [], inkG = sph(1, 16, 12), inkMat = new T.MeshLambertMaterial({ color: '#160c2c', transparent: true, opacity: 0.8, depthWrite: false }), inkI = new T.InstancedMesh(inkG, inkMat, 60); inkI.frustumCulled = false; inkI.renderOrder = 4; scene.add(inkI);
  const waveG = new T.RingGeometry(0.88, 1, 48).rotateX(-Math.PI / 2), O3 = new T.Object3D(), cT = new T.Vector3();
  let shake = 0, dark = 0;
  const pulseRing = new T.Mesh(waveG, new T.MeshBasicMaterial({ color: '#7fe8ff', transparent: true, depthTest: false })), pulseDots = Array.from({ length: 10 }, () => { const m = new T.Mesh(sph(0.2, 12, 8), new T.MeshBasicMaterial({ color: '#7fe8ff', transparent: true, depthTest: false })); m.renderOrder = 7; scene.add(m); return m; }); pulseRing.renderOrder = 7; scene.add(pulseRing);

  // v = { pos, me, list:[{key,p,x,y,mv,yaw,dead,em,shield,mate,name}], snap, tasks, shut, pipes, pulse, shells }
  function game(v, dt, t) {
    const s = v.snap, px = v.pos.x, py = v.pos.y, k = s.sab && s.sab.k; uni.uT.value = t;
    dark += ((k === 'dark' ? 1 : 0) - dark) * (1 - Math.exp(-dt * 5)); uni.uDark.value = dark; uni.uLit.value = 0.8 * (1 - dark * 0.8);
    const seen = new Set();
    for (const q of v.list) {
      const a = actor(q.key, q.p); seen.add(q.key); a.g.visible = true; a.g.position.set(X(q.x), 0, X(q.y)); a.c.pose({ t, dt, mv: q.mv, yaw: q.yaw, dead: q.dead, shield: q.shield });
      a.name.material = label(q.name, q.mate ? '#ff9a8c' : '#f3fbfb'); a.name.position.y = q.p.av === 4 || q.p.hat ? 1.95 : 1.6; a.em = q.em >= 0 ? Math.min(1, a.em + dt * 7) : 0; a.emo.visible = a.em > 0; if (a.em) { a.emo.material = emoM[q.em]; const z = a.em < 1 ? a.em * 1.15 : 1 + Math.sin(t * 6) * 0.04; a.emo.scale.set(z, z, 1); a.emo.position.set(0.75, a.name.position.y + 0.6, 0); }
      if (q.mv && !q.dead && Math.random() < dt * 9) dust.burst(0, X(q.x) - Math.sin(q.yaw) * 0.5, 0.5, X(q.y) - Math.cos(q.yaw) * 0.5, 1, { v: 0.25, up: 0.7, r: 0.07, m: 1 });
      if (q.boost) dust.burst(0, X(q.x), 0.4, X(q.y), 2, { v: 0.8, up: 0.3, r: 0.1, m: 0.6, s: 0.6 });
    }
    for (const [key, a] of actors) if (!seen.has(key)) { a.g.visible = false; if ((a.off = (a.off || 0) + dt) > 20) { scene.remove(a.g); actors.delete(key); } } else a.off = 0;
    const sh = new Set(); for (const q of s.sh) { sh.add(q[0]); if (!shellM.has(q[0])) { const m = new T.Mesh(shellGeo(v.av(q[0])), SHELL); m.castShadow = true; m.scale.setScalar(1.15); m.rotation.y = 0.3; m.position.set(X(q[1]), 0, X(q[2])); scene.add(m); shellM.set(q[0], m); } if (Math.random() < dt * 3) dust.burst(0, X(q[1]), 0.4, X(q[2]), 1, { v: 0.15, up: 0.8, r: 0.07, m: 1.2 }); } for (const [id, m] of shellM) if (!sh.has(id)) { scene.remove(m); shellM.delete(id); }

    for (const c of consoles) { const on = c.sab ? k === c.sab && !s.sab.fix[c.i] : v.tasks.has(c.task); c.mk.visible = c.gl.visible = on; c.m.color.setScalar(on ? 1.25 : 0.55); if (on) { c.mk.position.y = 1.75 + Math.abs(Math.sin(t * 3)) * 0.2; c.gl.material.opacity = c.sab ? 0.65 + Math.sin(t * 7) * 0.3 : 0.4 + Math.sin(t * 3) * 0.15; } }
    vents.forEach(q => { q.o = Math.max(0, q.o - dt * 1.7); q.p.rotation.x = -Math.sin(q.o * Math.PI) * 1.5; q.gl.visible = v.pipes; q.gl.material.opacity = 0.4 + Math.sin(t * 3) * 0.15; });
    for (const d of doors) { const on = s.lk.includes(d.d.r); d.k = clamp(d.k + (on ? dt : -dt) * 5, 0, 1); const q = d.d; d.pr.forEach((m, i) => { m.visible = d.k > 0.02; const z = d.L * (i ? 2 - d.k * 0.5 : d.k * 0.5); m.scale[d.hor ? 'x' : 'z'] = Math.max(0.02, d.k); if (d.hor) m.position.set(X(q.x) + z, 0.475, X(q.y + q.h / 2)); else m.position.set(X(q.x + q.w / 2), 0.475, X(q.y) + z); }); }
    gears[0].rotation.y += dt * (k === 'dark' ? 0 : 1); gears[1].rotation.y -= dt * (k === 'dark' ? 0 : 1.55); sweep.rotation.y = -t * 1.3; bellTop.rotation.z = s.bell === 0 ? Math.sin(t * 3) * 0.1 : 0;
    live.forEach((q, i) => { q.m.material.opacity = (0.2 + Math.sin(t * 1.3 + i) * 0.035) * (1 - dark * 0.75); });
    for (let i = 0; i < 90; i++) { let x, y, z, a; if (i < 14) { const f = i % 2 ? 1 : -1, w = t * (0.5 + i % 5 * 0.12) + i * 2.1; x = X(2020) + Math.cos(w) * (0.7 + i % 4 * 0.33); z = X(1280) + Math.sin(w) * (0.3 + i % 3 * 0.18); y = 0.62 + (i * 7 % 10) * 0.035; a = Math.atan2(-Math.sin(w) * (0.7 + i % 4 * 0.33), Math.cos(w) * 0.4); O3.scale.setScalar(0.9); void f; } else { const g = (i - 14) / 11 | 0, f = g % 2 ? 1 : -1, L = 66; x = 24 + f * (((t * (0.6 + g * 0.12) + g * 10.4 + (i * 0.9 % 2.4)) % L) - L / 2); z = [0.6, 10, 21, 29.6, 11, 20, 0.2][g] + (i * 0.61 % 1.5); y = -1.6 + Math.sin(t + i) * 0.15; a = f * Math.PI / 2; O3.scale.setScalar(1.5); } O3.position.set(x, y, z); O3.rotation.set(0, a + Math.sin(t * 9 + i) * 0.18, 0); O3.updateMatrix(); fishes.setMatrixAt(i, O3.matrix); } fishes.instanceMatrix.needsUpdate = true;
    for (const j of jelly) { j.q.position.y = -0.9 + Math.sin(t * 0.6 + j.i * 2) * 0.5; const q = 1 + Math.sin(t * 2 + j.i) * 0.1; j.q.scale.set(q, 2 - q, q); }
    leakMesh.visible = k === 'leak'; if (leakMesh.visible) { leakMesh.position.y = 0.06 + (RULES.leakSeconds - s.sab.left) / RULES.leakSeconds * 0.42; MAP.fix.leak.forEach((f, i) => { if (!s.sab.fix[i] && Math.hypot(f.x - px, f.y - py) < 800) dust.burst(1, X(f.x), 0.9, X(f.y), 2, { v: 3, up: 1.4, r: 0.09, m: 0.5, c: '#a8ecff' }); }); }
    if (Math.random() < dt * 12) dust.burst(0, X(px) + (Math.random() - 0.5) * 24, -2, X(py) + (Math.random() - 0.5) * 16, 1, { v: 0.1, up: 0.9, r: 0.1, m: 3 });
    let n = 0; inkMat.opacity = v.seeInk ? 0.3 : 0.88; for (const [x, y, left] of s.ink) { const a = Math.min(1, left / 1.2, (RULES.inkSeconds - left) * 3 + 0.05), z = RULES.inkRadius * U * a; for (let i = 0; i < 15 && n < 60; i++) { const b = i * 2.4 + t * 0.15, q = z * (i ? 0.25 + i / 15 * 0.58 : 0); O3.position.set(X(x) + Math.cos(b) * q, 0.5 + (i % 3) * 0.3, X(y) + Math.sin(b) * q); O3.rotation.set(0, 0, 0); O3.scale.setScalar(z * (0.36 + Math.sin(t * 1.3 + i) * 0.04)); O3.scale.y *= 0.6; O3.updateMatrix(); inkI.setMatrixAt(n++, O3.matrix); } } inkI.count = n; inkI.visible = n > 0; inkI.instanceMatrix.needsUpdate = true;
    for (let i = waves.length - 1; i >= 0; i--) { const w = waves[i]; w.t += dt * 1.7; if (w.t >= 1) { scene.remove(w.m); w.m.material.dispose(); waves.splice(i, 1); continue; } w.m.scale.setScalar(w.r * Math.sqrt(w.t)); w.m.material.opacity = 1 - w.t; }
    const pa = v.pulse ? t - v.pulse.t : 9; pulseRing.visible = pa < 1.6; if (pulseRing.visible) { pulseRing.position.set(X(px), 0.3, X(py)); pulseRing.scale.setScalar(pa * 22); pulseRing.material.opacity = 1 - pa / 1.6; } pulseDots.forEach((m, i) => { const q = v.pulse && v.pulse.at[i], l = q ? pa - Math.hypot(q[0] - px, q[1] - py) / 1100 : -1; m.visible = l > 0 && l < 3; if (m.visible) { m.position.set(X(q[0]), 0.6, X(q[1])); m.scale.setScalar(1 + (l * 2) % 1); m.material.opacity = 1 - l / 3; } });

    shake = Math.max(0, shake - dt * 22); const qx = Math.sin(t * 71) * shake * U, qz = Math.cos(t * 83) * shake * U; cT.set(X(px) + qx, 0.35, X(py) + qz); cam.position.set(cT.x, cT.y + Math.sin(PITCH) * D, cT.z + Math.cos(PITCH) * D); cam.lookAt(cT);
    sun.position.set(cT.x - 5, 15, cT.z + 6); sun.target.position.copy(cT); hemi.intensity = 1.6 - dark * 0.5; sun.intensity = 2.2 - dark * 0.8;
    uni.uOn.value = s.vis ? 1 : 0; if (s.vis) castRays(px, py, s.vis, v.shut);
    dust.step(dt, H * ratio / (2 * Math.tan(15 * Math.PI / 180))); R.render(scene, cam);
  }
  function project(x, y) { V1.set(X(x), 0.4, X(y)).project(cam); return [(V1.x + 1) / 2 * W, (1 - V1.y) / 2 * H, V1.z < 1]; }

  // ---------------------------------------------------------------- palco: menu, papel, mordida, expulsão e fim
  const stage = new T.Scene(), sCam = new T.PerspectiveCamera(32, 1, 0.1, 80), sHemi = new T.HemisphereLight('#d8fbff', '#24506a', 1.7), sKey = new T.DirectionalLight('#fff0d6', 2.6), sRim = new T.DirectionalLight('#59e0ff', 2.2), sDust = new Dust(260, stage); sCam.position.z = 11; sKey.position.set(-3, 5, 7); sRim.position.set(4, 3, -5); stage.add(sHemi, sKey, sRim);
  const SH = 2 * 11 * Math.tan(16 * Math.PI / 180), MOOD = { '': ['#2f9fb0', '#0b3a50', '#04161f'], good: ['#3cc6b4', '#0d5468', '#041f2c'], bad: ['#8a2545', '#38102b', '#0f0612'] };
  const back = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { a: { value: new T.Color() }, b: { value: new T.Color() }, c: { value: new T.Color() }, t: { value: 0 }, s: { value: 1 }, burst: { value: 0 } }, vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,.999,1.);}', fragmentShader: 'varying vec2 v;uniform vec3 a,b,c;uniform float t,s,burst;void main(){vec3 k=mix(c,b,smoothstep(0.,.5,v.y));k=mix(k,a,smoothstep(.45,1.05,v.y));vec2 p=vec2((v.x-.5)*s,v.y-1.25);float g=atan(p.x,-p.y);float r=(sin(g*19.+t*.25)+sin(g*31.-t*.4)+sin(g*11.+t*.13))*.5;k+=a*max(0.,r)*.16*smoothstep(-.1,1.,v.y);if(burst>0.){vec2 q=vec2((v.x-.5)*s,v.y-.66);float h=atan(q.y,q.x);k+=a*smoothstep(-.15,.15,sin(h*12.+t*.5))*.2*burst*smoothstep(1.1,.1,length(q));}gl_FragColor=vec4(k,1.);\n#include <colorspace_fragment>\n}' })); back.frustumCulled = false; back.renderOrder = -10; stage.add(back);
  const weedM = []; for (let d = 0; d < 3; d++) { const b = new Bag(); for (let i = 0; i < 16; i++) { const x = -11 + i * 1.45 + rnd() * 0.8, h = 1.1 + rnd() * 1.7; b.add(tube([[x, -4.3, 0], [x + 0.15, -4.3 + h * 0.5, 0], [x - 0.05, -4.3 + h * 1.1, 0]], 0.2 - d * 0.03, 0.03, 7, 6), tone(['#0d4a52', '#0f3f4a', '#08262f'][d], rnd() * 0.15)); } for (let i = 0; i < 9; i++) b.add(sph(1.2 + rnd(), 14, 9), ['#0f4350', '#0b3440', '#061d26'][d], [-11 + i * 2.8, -4.5, 0], 0, [1.4, 0.65, 0.6]); const m = new T.MeshLambertMaterial({ vertexColors: true }); m.onBeforeCompile = s => { s.uniforms.uT = uni.uT; s.vertexShader = 'uniform float uT;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat hh=max(0.,position.y+3.8);transformed.x+=sin(uT*.8+position.x)*hh*hh*.06;'); }; const q = new T.Mesh(b.geo(), m); q.position.z = -3 + d * 1.6; stage.add(q); weedM.push(q); }
  const jaw = [0, 1].map(s => { const b = new Bag(); for (let i = -4; i <= 4; i++) b.add(cone(0.42, 1.25, 10), '#fffdf3', [i * 0.72, 0, 0.6 - Math.abs(i) * 0.22], [s ? 0 : Math.PI, 0, 0]).add(sph(0.45, 14, 10), '#c22f4a', [i * 0.72, s ? -0.72 : 0.72, 0.5 - Math.abs(i) * 0.22], 0, [1, 0.7, 0.8]); const m = new T.Mesh(b.geo(), std()); m.visible = false; stage.add(m); return m; });
  let cast = [], castFor = null;
  function hero(p, f) { const c = new Boneco(p.av, p.hat); stage.add(c.root); cast.push({ c, f }); return c; }
  // sc = cena; w = { me, players, who, mates, out }
  function setStage(sc, w) {
    for (const q of cast) stage.remove(q.c.root); cast = []; castFor = sc; const vw = SH * W / H, small = Math.min(1, W / H / 1.1), top = SH * 0.17, fit = n => Math.min(1.35, (vw - 0.6) / n);
    const at = (c, x, y, z, k) => { c.root.position.set(x, y, z || 0); c.root.scale.setScalar(Math.max(0.001, k)); };
    if (sc.k === 'home') for (let i = 0; i < 10; i++) { const f = i % 2 ? 1 : -1, z = -2.5 + (i * 7 % 10) * 0.42, L = vw * 1.5 + 4, y0 = SH * (0.4 - (i * 0.17) % 0.68); hero({ av: i, hat: (i * 5) % 9 }, (c, a, t, dt) => { at(c, f * (((t * (0.45 + i % 4 * 0.14) + i * L * 0.37) % L) - L / 2), y0 + Math.sin(t * 0.7 + i) * 0.25, z, 0.85); c.pose({ t, dt, mv: true, yaw: f * 1.05 }); }); }
    if (sc.k === 'role') {
      hero(w.me, (c, a, t, dt) => { at(c, 0, top - 0.1 + Math.sin(t * 2) * 0.05, 1, 1.75 * small * ease(a * 1.8)); c.pose({ t, dt, evil: sc.pred, yaw: Math.sin(t * 0.8) * 0.35 + (1 - ease(a * 1.2)) * 7 }); });
      const o = sc.pred ? w.mates : w.players.filter(p => p.id !== w.me.id); o.forEach((p, i) => { const s = i % 2 ? 1 : -1, n = (i >> 1) + 1; hero(p, (c, a, t, dt) => { at(c, s * (1.05 + n * 0.98) * small, top - 0.2 - n * 0.12, -n * 0.35, (sc.pred ? 1.15 : 0.8) * small * ease(a * 2 - n * 0.25)); c.pose({ t: t + i, dt, evil: sc.pred, yaw: -s * 0.4 }); }); });
    }
    if (sc.k === 'bitten') hero(w.me, (c, a, t, dt) => { const up = ease((a - 0.9) * 0.9); at(c, 0, top + up * 0.12, 0, 1.45 * small); c.pose({ t, dt, dead: a > 0.5, yaw: a < 0.5 ? Math.sin(a * 40) * 0.3 : Math.sin(t * 0.7) * 0.4 }); if (Math.random() < dt * 12) sDust.burst(0, 0, top - 1, 0, 1, { v: 0.5, up: 1.4, r: 0.09, m: 2, s: 2 }); });
    if (sc.k === 'eject') hero(w.who(sc.id), (c, a, t, dt) => { const x = -vw / 2 - 1.5 + (vw + 3) * Math.min(1, a / 6.2), y = SH * 0.2 + Math.sin(a * 1.3) * 0.3; at(c, x, y, 1, 1.3 * small); c.root.rotation.set(a * 0.9, a * 0.7, a * 1.2); c.pose({ t, dt, yaw: 0 }); if (Math.random() < dt * 22) sDust.burst(0, x - 0.6, y, 1, 1, { v: 0.6, up: 0.7, r: 0.1, m: 1.4, s: 0.8 }); });
    if (sc.k === 'none' || sc.k === 'end') { const l = sc.k === 'end' ? sc.ids.map(w.who) : w.players.filter(p => !w.out(p)), g = fit(l.length); l.forEach((p, i) => hero(p, (c, a, t, dt) => { at(c, (i - (l.length - 1) / 2) * g, SH * (sc.k === 'end' ? 0.29 : 0.2) + (sc.k === 'end' ? Math.abs(Math.sin(t * 3 + i * 0.7)) * 0.3 - 0.15 : Math.sin(t * 2 + i) * 0.07), 0, g * 0.72 * ease(a * 2 - i * 0.12)); c.pose({ t: t + i, dt, evil: sc.evil, yaw: (i < l.length / 2 ? 0.35 : -0.35) + (sc.k === 'end' ? Math.sin(t * 2 + i) * 0.4 : 0) }); })); }
    if (sc.k === 'meet') { if (sc.found) { const m = new T.Mesh(shellGeo(w.who(sc.found).av), SHELL), root = new T.Group(); m.rotation.x = 0.7; m.position.y = -0.3; root.add(m); stage.add(root); cast.push({ c: { root }, f: (c, a, t) => { at(c, 0, SH * 0.12, 1, 2.4 * small * (1 + (1 - ease(a * 4)) * 1.4)); root.rotation.set(0, Math.sin(t * 1.5) * 0.4, Math.sin(t * 24) * 0.05 * Math.max(0, 1 - a)); } }); } else hero(w.who(sc.by), (c, a, t, dt) => { at(c, 0, SH * 0.12, 1, 1.7 * small * (1 + (1 - ease(a * 4)))); c.pose({ t, dt, yaw: Math.sin(t * 3) * 0.3 }); }); }
  }
  function drawStage(sc, w, a, dt, t) {
    if (castFor !== sc) setStage(sc, w); uni.uOn.value = 0; uni.uLit.value = 0; uni.uT.value = t; const m = MOOD[sc.mood] || MOOD[''], u = back.material.uniforms; u.a.value.set(m[0]); u.b.value.set(m[1]); u.c.value.set(m[2]); u.t.value = t; u.s.value = W / H; u.burst.value = ['role', 'end', 'meet'].includes(sc.k) ? 1 : 0;
    for (const q of cast) q.f(q.c, a, t, dt); jaw.forEach((j, i) => { j.visible = sc.k === 'bitten' && a < 1.5; if (j.visible) { const k = a < 0.42 ? Math.pow(a / 0.42, 3) : 1 - ease((a - 0.6) * 1.3); j.position.set(0, SH * 0.17 + (i ? -1 : 1) * (0.42 + (1 - k) * 2.6), 1.6); } });
    const vw = SH * W / H; if (Math.random() < dt * 9) sDust.burst(0, (Math.random() - 0.5) * vw, -SH / 2 - 0.2, Math.random() * 2, 1, { v: 0.1, up: 1 + Math.random(), r: 0.07 + Math.random() * 0.08, m: 6 }); if (sc.won && Math.random() < dt * 30) { const c = new T.Color(COLOR[Math.random() * 10 | 0]); sDust.add(1 + (Math.random() > 0.5), (Math.random() - 0.5) * vw, SH / 2 + 0.2, 0.5, 0, -1.1 - Math.random(), 0, 0.09, 5, c); for (const p of sDust.l) if (p.k && p.vy > -0.9) p.vy = -1; }
    sDust.step(dt, H * ratio / (2 * Math.tan(16 * Math.PI / 180))); R.render(stage, sCam);
  }

  // ---------------------------------------------------------------- retratos para a interface: tirados uma vez e reaproveitados
  const pR = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }), pS = new T.Scene(), pC = new T.PerspectiveCamera(20.5, 1, 0.1, 30), shots = {}; pR.setSize(192, 192, false); pR.setClearColor(0, 0); pC.position.set(0, 0.7, 5); pC.lookAt(0, 0.12, 0); { const k = new T.DirectionalLight('#fff0d6', 2.8); k.position.set(-2, 4, 5); const r = new T.DirectionalLight('#7fe8ff', 1.6); r.position.set(3, 2, -4); pS.add(new T.HemisphereLight('#e6fdff', '#3a6276', 1.9), k, r); }
  function portrait(av, hat, mood) {
    const key = av + '.' + hat + '.' + (mood || ''); if (shots[key]) return shots[key];
    const c = new Boneco(av, hat); c.pose({ t: 1, dt: 0, yaw: 0.45, evil: mood === 'evil', dead: mood === 'dead', still: true }); c.root.position.y = -0.06; c.root.scale.setScalar(mood === 'dead' ? 0.86 : hat || av === 4 ? 0.88 : 1); pS.add(c.root); const on = uni.uOn.value, li = uni.uLit.value; uni.uOn.value = uni.uLit.value = 0; pR.render(pS, pC); uni.uOn.value = on; uni.uLit.value = li; pS.remove(c.root);
    const k = canvas(192); k.getContext('2d').drawImage(pR.domElement, 0, 0); return (shots[key] = k);
  }

  // desenha num cantinho da própria tela (em textura à parte seriam outros shaders); o quadro seguinte cobre
  function tiny(sc, c) { const cull = []; sc.traverse(q => { if (q.frustumCulled) { cull.push(q); q.frustumCulled = false; } }); R.setViewport(0, 0, 8, 8); R.render(sc, c); R.setViewport(0, 0, W, H); for (const q of cull) q.frustumCulled = true; }
  // Em duas partes: pede à placa que prepare os efeitos em segundo plano e só desenha quando estiverem prontos, sem travar o menu.
  let extra = null, busy = false;
  function wait(sc, c) { busy = true; const ok = () => { busy = false; }; R.compileAsync(sc, c).then(ok, ok); }
  function warmAsk() {
    const a = ['w1', 'w2', 'w3'].map((k, i) => actor(k, { av: i, hat: 0 })); a[1].c.pose({ t: 1, dead: true }); a[2].c.pose({ t: 1, shield: true }); a.forEach(q => { q.name.material = label('Oi', '#f3fbfb'); q.emo.visible = true; }); emoM.forEach(m => R.initTexture(m.map));
    const sh = new T.Mesh(shellGeo(0), SHELL); sh.castShadow = true; scene.add(sh); extra = sh; wait(scene, cam);
  }
  function warmGame() {
    const sh = extra, hid = []; inkI.count = 1; dust.burst(0, 24, 1, 15, 3, {});
    scene.traverse(q => { if (!q.visible) { hid.push(q); q.visible = true; } }); cam.position.set(24, 20, 30); cam.lookAt(24, 0, 15); sun.position.set(20, 15, 20); uni.uOn.value = 1; castRays(1200, 700, 400, []); tiny(scene, cam);
    for (const q of hid) q.visible = false; scene.remove(sh); inkI.count = 0; dust.l.length = 0; for (const k of ['w1', 'w2', 'w3']) { const a = actors.get(k); if (a) scene.remove(a.g); actors.delete(k); }
  }

  // a estação é montada em etapas enquanto a pessoa está no menu; assim nada trava no começo da partida
  const steps = [buildStation, buildLive, buildSea, () => { for (let i = 0; i < 10; i++) kind(i); for (let i = 0; i < 10; i++) shellGeo(i); }, warmAsk, warmGame, () => {
    const h = [new Boneco(0, 1), new Boneco(3, 0), new Boneco(6, 2)], m = new T.Mesh(shellGeo(0), SHELL); h[0].pose({ t: 1, dead: true }); h[1].pose({ t: 1, evil: true }); h[2].pose({ t: 1, shield: true });
    for (const q of h) stage.add(q.root); stage.add(m); jaw.forEach(q => { q.visible = true; }); tiny(stage, sCam); jaw.forEach(q => { q.visible = false; }); for (const q of h) stage.remove(q.root); stage.remove(m);
  }, ...COLOR.map((_, i) => () => { const c = new Boneco(i, i % 9), e = new Boneco(i, 0); c.pose({ t: 1 }); e.pose({ t: 1, evil: true }); const d = new Boneco(i, 0); d.pose({ t: 1, dead: true }); stage.add(c.root, d.root, e.root); tiny(stage, sCam); stage.remove(c.root, d.root, e.root); })];
  function warm(all) { if (busy && !all) return steps.length; do { const f = steps.shift(); if (f) f(); } while (all && steps.length); return steps.length; }

  resize();
  return {
    resize, adapt, portrait, project, warm, info: () => ({ ms: avg, ratio, sombras: shadows, desenhos: R.info.render.calls, triangulos: R.info.render.triangles }),
    game(v, dt, t) { if (steps.length) warm(true); game(v, dt, t); }, stage: drawStage,
    reset() { dust.l.length = 0; for (const [k, a] of actors) { scene.remove(a.g); actors.delete(k); } for (const m of shellM.values()) scene.remove(m); shellM.clear(); },
    burst: (k, x, y, n, q) => dust.burst(DK[k], X(x), 0.6, X(y), n, q),
    wave(x, y, c, r) { const m = new T.Mesh(waveG, new T.MeshBasicMaterial({ color: c, transparent: true, depthWrite: false })); m.position.set(X(x), 0.12, X(y)); scene.add(m); waves.push({ m, t: 0, r: X(r) }); },
    vent(x, y) { const i = MAP.vents.findIndex(v => v.x === x && v.y === y); if (i >= 0) vents[i].o = 1; }, shake(v) { shake = Math.max(shake, v); },
  };
}
