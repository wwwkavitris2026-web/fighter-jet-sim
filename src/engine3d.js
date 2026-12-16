// Custom zero-dependency 3D WebGL renderer for terrain, obstacles, fighter jets, missiles, clouds, and FX.
import { WORLD_HALF_SIZE } from './maps.js';
import { dot, cross, norm } from './physics.js';

function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, (2 * far * near) * nf, 0,
  ]);
}

function mat4Multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

function mat4ViewFromBasis(pos, forward, up, right) {
  const bx = -forward.x, by = -forward.y, bz = -forward.z;
  return new Float32Array([
    right.x, up.x, bx, 0,
    right.y, up.y, by, 0,
    right.z, up.z, bz, 0,
    -dot(right, pos), -dot(up, pos), -(bx * pos.x + by * pos.y + bz * pos.z), 1,
  ]);
}

function mat4ModelFromBasis(pos, forward, up, right, scale = 1) {
  // Model local -Z is forward, +X is right, +Y is up (or +Z forward? Let's define jet mesh with nose at -Z)
  return new Float32Array([
    right.x * scale, right.y * scale, right.z * scale, 0,
    up.x * scale, up.y * scale, up.z * scale, 0,
    -forward.x * scale, -forward.y * scale, -forward.z * scale, 0,
    pos.x, pos.y, pos.z, 1,
  ]);
}

function mat4TRS(x, y, z, sx, sy, sz) {
  return new Float32Array([
    sx, 0, 0, 0,
    0, sy, 0, 0,
    0, 0, sz, 0,
    x, y, z, 1,
  ]);
}

const VERT_SRC = `
  attribute vec3 aPos;
  attribute vec3 aNormal;
  attribute vec3 aColor;

  uniform mat4 uViewProj;
  uniform mat4 uModel;
  uniform mat3 uNormalMat;

  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vWorldPos;

  void main() {
    vec4 wp = uModel * vec4(aPos, 1.0);
    vWorldPos = wp.xyz;
    vNormal = normalize(uNormalMat * aNormal);
    vColor = aColor;
    gl_Position = uViewProj * wp;
  }
`;

const FRAG_SRC = `
  precision mediump float;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying vec3 vWorldPos;

  uniform vec3 uSunDir;
  uniform vec3 uCamPos;
  uniform vec3 uFogColor;
  uniform float uFogDist;
  uniform float uEmissive;

  void main() {
    vec3 n = normalize(vNormal);
    float diff = max(dot(n, normalize(uSunDir)), 0.0);
    float skyFill = max(n.y * 0.5 + 0.5, 0.0);
    vec3 lit = vColor * (0.38 + diff * 0.68 + skyFill * 0.14) + vColor * uEmissive;

    float dist = length(vWorldPos - uCamPos);
    float fog = clamp((dist - uFogDist * 0.28) / (uFogDist * 0.72), 0.0, 1.0);
    fog = fog * fog;
    vec3 finalCol = mix(lit, uFogColor, fog * (1.0 - min(uEmissive, 0.85)));
    gl_FragColor = vec4(finalCol, 1.0);
  }
`;

// Sky backdrop shader
const SKY_VERT = `
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = aPos * 0.5 + 0.5;
    gl_Position = vec4(aPos, 0.9999, 1.0);
  }
`;

const SKY_FRAG = `
  precision mediump float;
  varying vec2 vUv;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  uniform vec3 uForward;
  uniform vec3 uUp;
  uniform vec3 uRight;
  uniform float uTanHalfFov;
  uniform float uAspect;

  void main() {
    vec2 ndc = vUv * 2.0 - 1.0;
    vec3 dir = normalize(
      uForward +
      uRight * (ndc.x * uAspect * uTanHalfFov) +
      uUp * (ndc.y * uTanHalfFov)
    );
    float h = clamp(dir.y, -0.25, 1.0);
    float t = pow(clamp(h, 0.0, 1.0), 0.55);
    vec3 col = mix(uSkyHorizon, uSkyTop, t);
    if (h < 0.0) {
      col = mix(uSkyHorizon, uSkyHorizon * 0.55, clamp(-h * 4.0, 0.0, 1.0));
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s));
  }
  return s;
}

function createProgram(gl, vSrc, fSrc) {
  const p = gl.createProgram();
  gl.attachShader(p, compileShader(gl, gl.VERTEX_SHADER, vSrc));
  gl.attachShader(p, compileShader(gl, gl.FRAGMENT_SHADER, fSrc));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(p));
  }
  return p;
}

class MeshBuilder {
  constructor() {
    this.pos = [];
    this.norm = [];
    this.col = [];
  }

  addTri(a, b, c, color) {
    const ab = { x: b[0] - a[0], y: b[1] - a[1], z: b[2] - a[2] };
    const ac = { x: c[0] - a[0], y: c[1] - a[1], z: c[2] - a[2] };
    const n = norm(cross(ab, ac));
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2]);
      this.norm.push(n.x, n.y, n.z);
      this.col.push(color[0], color[1], color[2]);
    }
  }

  addQuad(a, b, c, d, color) {
    this.addTri(a, b, c, color);
    this.addTri(a, c, d, color);
  }

  addBox(cx, cy, cz, hx, hy, hz, color) {
    const p = [
      [cx - hx, cy - hy, cz + hz],
      [cx + hx, cy - hy, cz + hz],
      [cx + hx, cy + hy, cz + hz],
      [cx - hx, cy + hy, cz + hz],
      [cx - hx, cy - hy, cz - hz],
      [cx + hx, cy - hy, cz - hz],
      [cx + hx, cy + hy, cz - hz],
      [cx - hx, cy + hy, cz - hz],
    ];
    this.addQuad(p[0], p[1], p[2], p[3], color); // front
    this.addQuad(p[5], p[4], p[7], p[6], color); // back
    this.addQuad(p[4], p[0], p[3], p[7], color); // left
    this.addQuad(p[1], p[5], p[6], p[2], color); // right
    this.addQuad(p[3], p[2], p[6], p[7], color); // top
    this.addQuad(p[4], p[5], p[1], p[0], color); // bottom
  }

  upload(gl) {
    const vao = {
      posBuf: gl.createBuffer(),
      normBuf: gl.createBuffer(),
      colBuf: gl.createBuffer(),
      count: this.pos.length / 3,
    };
    gl.bindBuffer(gl.ARRAY_BUFFER, vao.posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.pos), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, vao.normBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.norm), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, vao.colBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.col), gl.STATIC_DRAW);
    return vao;
  }
}

function buildJetMesh(gl) {
  const m = new MeshBuilder();
  const body = [0.42, 0.46, 0.50];
  const dark = [0.22, 0.25, 0.29];
  const wing = [0.36, 0.40, 0.44];
  const redMark = [0.85, 0.22, 0.18];
  const canopy = [0.18, 0.45, 0.65];

  // Nose at -Z (z = -11), tail at +Z (z = +9)
  const nose = [0, 0, -11.5];
  const fTopL = [-0.85, 0.85, -3.5], fTopR = [0.85, 0.85, -3.5];
  const fBotL = [-0.85, -0.75, -3.5], fBotR = [0.85, -0.75, -3.5];
  const rTopL = [-0.95, 0.85, 8.0], rTopR = [0.95, 0.85, 8.0];
  const rBotL = [-0.95, -0.75, 8.0], rBotR = [0.95, -0.75, 8.0];

  // Nose cone
  m.addTri(nose, fTopR, fTopL, dark);
  m.addTri(nose, fBotR, fTopR, body);
  m.addTri(nose, fBotL, fBotR, body);
  m.addTri(nose, fTopL, fBotL, body);

  // Main fuselage
  m.addQuad(fTopL, fTopR, rTopR, rTopL, body);
  m.addQuad(fBotR, fBotL, rBotL, rBotR, dark);
  m.addQuad(fTopR, fBotR, rBotR, rTopR, body);
  m.addQuad(fBotL, fTopL, rTopL, rBotL, body);
  m.addQuad(rBotL, rTopL, rTopR, rBotR, [0.95, 0.45, 0.12]); // glowing exhaust face

  // Canopy bubble
  m.addBox(0, 1.15, -2.5, 0.55, 0.55, 2.4, canopy);

  // Swept delta wings (top & bottom faces for visibility from every angle)
  const wL_rootF = [-0.9, 0.1, -2.0], wL_rootB = [-0.9, 0.1, 5.2], wL_tip = [-8.6, -0.1, 4.8];
  const wR_rootF = [0.9, 0.1, -2.0], wR_rootB = [0.9, 0.1, 5.2], wR_tip = [8.6, -0.1, 4.8];
  m.addTri(wL_rootF, wL_rootB, wL_tip, wing);
  m.addTri(wL_rootF, wL_tip, wL_rootB, dark);
  m.addTri(wR_rootF, wR_tip, wR_rootB, wing);
  m.addTri(wR_rootF, wR_rootB, wR_tip, dark);

  // Wingtip red stripes
  m.addBox(-8.5, 0.05, 4.6, 0.25, 0.18, 1.1, redMark);
  m.addBox(8.5, 0.05, 4.6, 0.25, 0.18, 1.1, redMark);

  // Tail stabilizers
  m.addTri([-0.8, 0.15, 5.5], [-0.8, 0.15, 8.2], [-3.8, 0.05, 8.5], wing);
  m.addTri([-0.8, 0.15, 5.5], [-3.8, 0.05, 8.5], [-0.8, 0.15, 8.2], dark);
  m.addTri([0.8, 0.15, 5.5], [3.8, 0.05, 8.5], [0.8, 0.15, 8.2], wing);
  m.addTri([0.8, 0.15, 5.5], [0.8, 0.15, 8.2], [3.8, 0.05, 8.5], dark);

  // Vertical tail fin
  m.addTri([0, 0.85, 4.0], [0, 0.85, 8.3], [0, 4.2, 8.1], redMark);
  m.addTri([0, 0.85, 4.0], [0, 4.2, 8.1], [0, 0.85, 8.3], redMark);

  return m.upload(gl);
}

function buildConeMesh(gl, sides = 7, color = [0.5, 0.35, 0.25]) {
  const m = new MeshBuilder();
  const apex = [0, 1, 0];
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const p0 = [Math.cos(a0), 0, Math.sin(a0)];
    const p1 = [Math.cos(a1), 0, Math.sin(a1)];
    const shade = 0.88 + 0.16 * Math.sin(a0);
    m.addTri(p1, p0, apex, [color[0] * shade, color[1] * shade, color[2] * shade]);
  }
  return m.upload(gl);
}

function buildTowerMesh(gl) {
  const m = new MeshBuilder();
  m.addBox(0, 0.45, 0, 0.32, 0.45, 0.32, [0.42, 0.46, 0.50]);
  m.addBox(0, 0.92, 0, 0.55, 0.08, 0.55, [0.85, 0.25, 0.20]);
  m.addBox(0, 1.05, 0, 0.22, 0.10, 0.22, [0.95, 0.70, 0.20]);
  return m.upload(gl);
}

function buildBoxMesh(gl, color) {
  const m = new MeshBuilder();
  m.addBox(0, 0, 0, 1, 1, 1, color);
  return m.upload(gl);
}

function buildTerrainMesh(gl, map) {
  const N = 96;
  const span = WORLD_HALF_SIZE * 2;
  const step = span / N;

  const heights = new Float32Array((N + 1) * (N + 1));
  for (let iz = 0; iz <= N; iz++) {
    const z = -WORLD_HALF_SIZE + iz * step;
    for (let ix = 0; ix <= N; ix++) {
      const x = -WORLD_HALF_SIZE + ix * step;
      heights[iz * (N + 1) + ix] = map.getHeight(x, z);
    }
  }

  const pos = [];
  const normArr = [];
  const col = [];

  const getH = (ix, iz) => heights[Math.max(0, Math.min(N, iz)) * (N + 1) + Math.max(0, Math.min(N, ix))];
  const getN = (ix, iz) => {
    const hL = getH(ix - 1, iz);
    const hR = getH(ix + 1, iz);
    const hD = getH(ix, iz - 1);
    const hU = getH(ix, iz + 1);
    return norm({ x: hL - hR, y: step * 2, z: hD - hU });
  };

  for (let iz = 0; iz < N; iz++) {
    for (let ix = 0; ix < N; ix++) {
      const x0 = -WORLD_HALF_SIZE + ix * step;
      const x1 = x0 + step;
      const z0 = -WORLD_HALF_SIZE + iz * step;
      const z1 = z0 + step;

      const h00 = getH(ix, iz);
      const h10 = getH(ix + 1, iz);
      const h01 = getH(ix, iz + 1);
      const h11 = getH(ix + 1, iz + 1);

      const n00 = getN(ix, iz);
      const n10 = getN(ix + 1, iz);
      const n01 = getN(ix, iz + 1);
      const n11 = getN(ix + 1, iz + 1);

      const c00 = map.colorAt(h00, 1 - n00.y);
      const c10 = map.colorAt(h10, 1 - n10.y);
      const c01 = map.colorAt(h01, 1 - n01.y);
      const c11 = map.colorAt(h11, 1 - n11.y);

      const pushV = (x, y, z, n, c) => {
        pos.push(x, y, z);
        normArr.push(n.x, n.y, n.z);
        col.push(c[0], c[1], c[2]);
      };

      // Two triangles per grid cell
      pushV(x0, h00, z0, n00, c00);
      pushV(x0, h01, z1, n01, c01);
      pushV(x1, h10, z0, n10, c10);

      pushV(x1, h10, z0, n10, c10);
      pushV(x0, h01, z1, n01, c01);
      pushV(x1, h11, z1, n11, c11);
    }
  }

  const vao = {
    posBuf: gl.createBuffer(),
    normBuf: gl.createBuffer(),
    colBuf: gl.createBuffer(),
    count: pos.length / 3,
  };
  gl.bindBuffer(gl.ARRAY_BUFFER, vao.posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, vao.normBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(normArr), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, vao.colBuf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(col), gl.STATIC_DRAW);
  return vao;
}

export class Renderer3D {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl', { antialias: true, alpha: false });
    if (!this.gl) throw new Error('WebGL not supported');

    const gl = this.gl;
    this.prog = createProgram(gl, VERT_SRC, FRAG_SRC);
    this.skyProg = createProgram(gl, SKY_VERT, SKY_FRAG);

    this.locs = {
      aPos: gl.getAttribLocation(this.prog, 'aPos'),
      aNormal: gl.getAttribLocation(this.prog, 'aNormal'),
      aColor: gl.getAttribLocation(this.prog, 'aColor'),
      uViewProj: gl.getUniformLocation(this.prog, 'uViewProj'),
      uModel: gl.getUniformLocation(this.prog, 'uModel'),
      uNormalMat: gl.getUniformLocation(this.prog, 'uNormalMat'),
      uSunDir: gl.getUniformLocation(this.prog, 'uSunDir'),
      uCamPos: gl.getUniformLocation(this.prog, 'uCamPos'),
      uFogColor: gl.getUniformLocation(this.prog, 'uFogColor'),
      uFogDist: gl.getUniformLocation(this.prog, 'uFogDist'),
      uEmissive: gl.getUniformLocation(this.prog, 'uEmissive'),
    };

    this.skyLocs = {
      aPos: gl.getAttribLocation(this.skyProg, 'aPos'),
      uSkyTop: gl.getUniformLocation(this.skyProg, 'uSkyTop'),
      uSkyHorizon: gl.getUniformLocation(this.skyProg, 'uSkyHorizon'),
      uForward: gl.getUniformLocation(this.skyProg, 'uForward'),
      uUp: gl.getUniformLocation(this.skyProg, 'uUp'),
      uRight: gl.getUniformLocation(this.skyProg, 'uRight'),
      uTanHalfFov: gl.getUniformLocation(this.skyProg, 'uTanHalfFov'),
      uAspect: gl.getUniformLocation(this.skyProg, 'uAspect'),
    };

    this.skyBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    // Reusable meshes
    this.jetMesh = buildJetMesh(gl);
    this.towerMesh = buildTowerMesh(gl);
    this.missileMesh = buildBoxMesh(gl, [0.95, 0.95, 0.98]);
    this.tracerMesh = buildBoxMesh(gl, [1.0, 0.85, 0.25]);
    this.flareMesh = buildBoxMesh(gl, [1.0, 0.92, 0.45]);
    this.explosionMesh = buildBoxMesh(gl, [1.0, 0.48, 0.12]);
    this.cloudMesh = buildBoxMesh(gl, [0.96, 0.98, 1.0]);

    this.terrainMesh = null;
    this.rockMesh = null;
    this.currentMap = null;
    this.clouds = [];
    for (let i = 0; i < 42; i++) {
      this.clouds.push({
        x: (Math.random() - 0.5) * 13000,
        y: 1650 + Math.random() * 1400,
        z: (Math.random() - 0.5) * 13000,
        sx: 180 + Math.random() * 280,
        sy: 32 + Math.random() * 45,
        sz: 140 + Math.random() * 240,
      });
    }

    this.fovRad = (62 * Math.PI) / 180;
    this.lastViewProj = new Float32Array(16);
  }

  loadMap(map) {
    const gl = this.gl;
    this.currentMap = map;
    this.terrainMesh = buildTerrainMesh(gl, map);
    const rockColor = map.id === 'canyon' ? [0.58, 0.27, 0.17] : map.id === 'alpine' ? [0.75, 0.82, 0.88] : [0.34, 0.32, 0.30];
    this.rockMesh = buildConeMesh(gl, 7, rockColor);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.floor(this.canvas.clientWidth * dpr);
    const h = Math.floor(this.canvas.clientHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
  }

  drawMesh(vao, modelMat, emissive = 0) {
    const gl = this.gl;
    gl.uniformMatrix4fv(this.locs.uModel, false, modelMat);
    // Normal matrix = top-left 3x3 of modelMat (valid for uniform or positive axis scaling on simple shapes)
    const nm = new Float32Array([
      modelMat[0], modelMat[1], modelMat[2],
      modelMat[4], modelMat[5], modelMat[6],
      modelMat[8], modelMat[9], modelMat[10],
    ]);
    gl.uniformMatrix3fv(this.locs.uNormalMat, false, nm);
    gl.uniform1f(this.locs.uEmissive, emissive);

    gl.bindBuffer(gl.ARRAY_BUFFER, vao.posBuf);
    gl.enableVertexAttribArray(this.locs.aPos);
    gl.vertexAttribPointer(this.locs.aPos, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, vao.normBuf);
    gl.enableVertexAttribArray(this.locs.aNormal);
    gl.vertexAttribPointer(this.locs.aNormal, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, vao.colBuf);
    gl.enableVertexAttribArray(this.locs.aColor);
    gl.vertexAttribPointer(this.locs.aColor, 3, gl.FLOAT, false, 0, 0);

    gl.drawArrays(gl.TRIANGLES, 0, vao.count);
  }

  render(player, state) {
    this.resize();
    const gl = this.gl;
    const map = this.currentMap;
    if (!map) return;

    const aspect = this.canvas.width / Math.max(1, this.canvas.height);
    const proj = mat4Perspective(this.fovRad, aspect, 2.0, 14500);
    // Cockpit eye offset slightly above nose
    const camPos = {
      x: player.pos.x + player.up.x * 1.6 + player.forward.x * 2.0,
      y: player.pos.y + player.up.y * 1.6 + player.forward.y * 2.0,
      z: player.pos.z + player.up.z * 1.6 + player.forward.z * 2.0,
    };
    const view = mat4ViewFromBasis(camPos, player.forward, player.up, player.right);
    const viewProj = mat4Multiply(proj, view);
    this.lastViewProj = viewProj;

    gl.clearColor(map.fogColor[0], map.fogColor[1], map.fogColor[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 1. Draw Sky Backdrop
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.skyProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skyBuf);
    gl.enableVertexAttribArray(this.skyLocs.aPos);
    gl.vertexAttribPointer(this.skyLocs.aPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform3fv(this.skyLocs.uSkyTop, map.skyTop);
    gl.uniform3fv(this.skyLocs.uSkyHorizon, map.skyHorizon);
    gl.uniform3f(this.skyLocs.uForward, player.forward.x, player.forward.y, player.forward.z);
    gl.uniform3f(this.skyLocs.uUp, player.up.x, player.up.y, player.up.z);
    gl.uniform3f(this.skyLocs.uRight, player.right.x, player.right.y, player.right.z);
    gl.uniform1f(this.skyLocs.uTanHalfFov, Math.tan(this.fovRad / 2));
    gl.uniform1f(this.skyLocs.uAspect, aspect);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2. Draw 3D World
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(this.locs.uViewProj, false, viewProj);
    gl.uniform3fv(this.locs.uSunDir, map.sunDir);
    gl.uniform3f(this.locs.uCamPos, camPos.x, camPos.y, camPos.z);
    gl.uniform3fv(this.locs.uFogColor, map.fogColor);
    gl.uniform1f(this.locs.uFogDist, 9200);

    // Terrain
    const identity = mat4TRS(0, 0, 0, 1, 1, 1);
    this.drawMesh(this.terrainMesh, identity, 0);

    // Obstacles (spires & radar towers)
    for (const obs of state.obstacles) {
      if (obs.type === 'tower' && obs.alive === false) continue;
      if (obs.type === 'rock') {
        this.drawMesh(this.rockMesh, mat4TRS(obs.x, obs.y - 12, obs.z, obs.radius, obs.height, obs.radius), 0);
      } else {
        this.drawMesh(this.towerMesh, mat4TRS(obs.x, obs.y - 5, obs.z, obs.radius, obs.height, obs.radius), 0.12);
      }
    }

    // Clouds
    for (const cl of this.clouds) {
      this.drawMesh(this.cloudMesh, mat4TRS(cl.x, cl.y, cl.z, cl.sx, cl.sy, cl.sz), 0.35);
    }

    // Enemy Fighter Jets
    gl.disable(gl.CULL_FACE);
    for (const enemy of state.enemies) {
      if (!enemy.alive) continue;
      const m = mat4ModelFromBasis(enemy.pos, enemy.forward, enemy.up, enemy.right, 1.55);
      this.drawMesh(this.jetMesh, m, 0.05);
    }
    gl.enable(gl.CULL_FACE);

    // Missiles
    for (const mis of state.missiles) {
      const m = mat4ModelFromBasis(mis.pos, mis.forward, mis.up, mis.right, 1.0);
      m[0] *= 0.85; m[1] *= 0.85; m[2] *= 0.85;
      m[4] *= 0.85; m[5] *= 0.85; m[6] *= 0.85;
      m[8] *= 5.2;  m[9] *= 5.2;  m[10] *= 5.2;
      this.drawMesh(this.missileMesh, m, 0.95);
    }

    // Cannon Tracers
    for (const b of state.bullets) {
      this.drawMesh(this.tracerMesh, mat4TRS(b.pos.x, b.pos.y, b.pos.z, 1.1, 1.1, 1.1), 1.0);
    }

    // Flares
    for (const f of state.flares) {
      this.drawMesh(this.flareMesh, mat4TRS(f.pos.x, f.pos.y, f.pos.z, 2.5, 2.5, 2.5), 1.1);
    }

    // Explosions
    for (const ex of state.explosions) {
      const s = ex.radius * (0.4 + 0.8 * (1 - ex.life / ex.maxLife));
      this.drawMesh(this.explosionMesh, mat4TRS(ex.pos.x, ex.pos.y, ex.pos.z, s, s, s), 1.0);
    }
  }

  projectToScreen(worldPos, width, height) {
    const m = this.lastViewProj;
    const x = worldPos.x, y = worldPos.y, z = worldPos.z;
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 0.1) return null; // Behind camera
    const ndcX = cx / cw;
    const ndcY = cy / cw;
    return {
      x: (ndcX * 0.5 + 0.5) * width,
      y: (0.5 - ndcY * 0.5) * height,
      inView: Math.abs(ndcX) <= 1 && Math.abs(ndcY) <= 1,
      ndcX,
      ndcY,
    };
  }
}
