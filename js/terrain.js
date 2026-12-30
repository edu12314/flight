import * as THREE from 'three';
import { createNoise2D } from 'simplex-noise';

function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}

const noiseA = createNoise2D(mulberry32(1337));
const noiseB = createNoise2D(mulberry32(90210));
const noiseC = createNoise2D(mulberry32(4242));

function fbm(n, x, z, oct, lac = 2.03, gain = 0.5){
  let a = 1, f = 1, s = 0, norm = 0;
  for (let i = 0; i < oct; i++){ s += a * n(x * f, z * f); norm += a; a *= gain; f *= lac; }
  return s / norm;
}
function ridged(n, x, z, oct){
  let a = 1, f = 1, s = 0, norm = 0;
  for (let i = 0; i < oct; i++){ const v = 1 - Math.abs(n(x * f, z * f)); s += a * v * v; norm += a; a *= 0.5; f *= 2.07; }
  return s / norm;
}

// ---------------------------------------------------------------- valley shape
export function valleyCenter(z){
  return 170 * Math.sin(z * 0.00115) + 80 * Math.sin(z * 0.00042 + 1.7);
}
export function valleyHalfWidth(z){
  return 300 + 95 * Math.sin(z * 0.0009 + 0.4) + 45 * Math.sin(z * 0.0023);
}

// height of the ground at a world position (also used for collision)
export function heightAt(x, z){
  const cx = valleyCenter(z);
  const hw = valleyHalfWidth(z);
  const d = Math.abs(x - cx);

  // domain warp: keeps the ridges from looking like a repeating grid
  const wx = x + fbm(noiseC, x * 0.0038, z * 0.0038, 3) * 110;
  const wz = z + fbm(noiseA, x * 0.0038, z * 0.0038, 3) * 110;

  // valley floor: sharp-crested transverse dunes over a slow swell
  const crest = ridged(noiseA, wx * 0.0015, wz * 0.0011, 5);
  const swell = fbm(noiseB, wx * 0.00065, wz * 0.00055, 3);
  let h = Math.pow(crest, 1.7) * 54 * (0.58 + 0.42 * swell) + swell * 24;
  // fine wind detail, cheap and only near the surface
  h += fbm(noiseC, x * 0.019, z * 0.019, 2) * 1.7;

  if (d > hw){
    const u = Math.min(1.7, (d - hw) / (hw * 1.25));

    // eroded cliff face: soft terraces instead of stair steps
    const base = Math.pow(u, 1.32) * 340;
    // bedding: a thick primary layer set with a thinner set riding on it,
    // both with their step height drifting slowly so the beds are not level
    const drift = 0.82 + 0.36 * fbm(noiseC, wx * 0.0009, wz * 0.0009, 2);
    const step = 27 * drift;
    const f = base / step;
    const soft = f + Math.sin(f * Math.PI * 2) * 0.13;      // crisp ledges
    let cliff = soft * step;
    const f2 = (base * 2.6) / step;
    cliff += (f2 + Math.sin(f2 * Math.PI * 2) * 0.10) * (step * 0.16);

    // gullies and dry channels cut down the face
    const gully = ridged(noiseB, wz * 0.0055, u * 2.4, 3);
    cliff *= 0.80 + 0.20 * gully;
    cliff += fbm(noiseA, wx * 0.012, wz * 0.012, 3) * 7 * Math.min(1, u);

    // mesa caps: broad flat tops above the cliff band
    const capN = fbm(noiseC, wx * 0.0008, wz * 0.0008, 2);
    const cap = THREE.MathUtils.smoothstep(capN, 0.12, 0.42) * 130 * Math.min(1, u * 1.7);

    // apron at the foot of the wall, then the debris fans riding on it
    const talus = Math.max(0, 1 - u * 3.0);
    h += cliff + cap + talus * 15 * (0.55 + 0.45 * fbm(noiseA, wx * 0.009, wz * 0.009, 2));
    const fan = fanAt(x, z);
    if (fan > 0){
      h += fan * 26;
      h += fan * fbm(noiseA, wx * 0.055, wz * 0.055, 2) * 4.2;   // rubble on the cone
    }
  }
  return h;
}

// talus fans: debris cones spilling from the wall foot, lobed along the wall
export function fanAt(x, z){
  const cx = valleyCenter(z), hw = valleyHalfWidth(z);
  const d = Math.abs(x - cx);
  if (d <= hw * 0.88) return 0;
  const u = Math.min(1.7, (d - hw) / (hw * 1.25));
  const w = Math.max(0, 1 - u * 2.5);
  if (w <= 0) return 0;
  const lobes = ridged(noiseC, z * 0.014, x * 0.0035, 2);
  return w * w * (0.18 + 1.05 * lobes);
}

// ------------------------------------------------------------------ textures
function makeCanvas(size){
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function sandTexture(){
  const S = 512, c = makeCanvas(S), ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++){
    for (let x = 0; x < S; x++){
      const i = (y * S + x) * 4;
      // warm sand grain with wind ripples
      const ripple = Math.sin((x * 0.22 + y * 0.06) + Math.sin(y * 0.03) * 3) * 0.5 + 0.5;
      const grain = noiseC(x * 0.35, y * 0.35) * 0.5 + 0.5;
      const v = 0.72 + ripple * 0.16 + grain * 0.12;
      img.data[i]     = Math.min(255, 222 * v);
      img.data[i + 1] = Math.min(255, 186 * v);
      img.data[i + 2] = Math.min(255, 140 * v);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function normalTexture(){
  const S = 256, c = makeCanvas(S), ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  const h = (x, y) => noiseA(x * 0.08, y * 0.08) * 0.6 + noiseC(x * 0.22, y * 0.22) * 0.4;
  for (let y = 0; y < S; y++){
    for (let x = 0; x < S; x++){
      const i = (y * S + x) * 4;
      const dx = (h(x + 1, y) - h(x - 1, y)) * 2.2;
      const dy = (h(x, y + 1) - h(x, y - 1)) * 2.2;
      const nx = -dx, ny = -dy, nz = 1;
      const l = Math.hypot(nx, ny, nz);
      img.data[i]     = (nx / l * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny / l * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz / l * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function roughnessTexture(){
  const S = 256, c = makeCanvas(S), ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++){
    for (let x = 0; x < S; x++){
      const i = (y * S + x) * 4;
      const v = 0.72 + (noiseB(x * 0.06, y * 0.06) * 0.5 + 0.5) * 0.26;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// ------------------------------------------------------------------- terrain
const CHUNK = 500;
const SEG_NEAR = 80;   // near ring: 500/80 = 6.25 units per vertex
const SEG_FAR = 40;    // outer ring: 500/40 = 12.5 units per vertex
const RADIUS = 3;      // chunks out from the plane
const ROCK = new THREE.Color(0x3b342c);
const ROCK_DARK = new THREE.Color(0x1e1a17);
const SAND = new THREE.Color(0xe8b877);
const SAND_LIGHT = new THREE.Color(0xfce3b4);

export class Terrain {
  constructor(scene, maxAnisotropy = 4){
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    const sand = sandTexture();
    const nrm = normalTexture();
    const rgh = roughnessTexture();
    sand.repeat.set(24, 24);
    nrm.repeat.set(40, 40);
    rgh.repeat.set(18, 18);
    sand.anisotropy = maxAnisotropy;
    nrm.anisotropy = maxAnisotropy;

    this.material = new THREE.MeshStandardMaterial({
      map: sand,
      normalMap: nrm,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: rgh,
      roughness: 0.92,
      metalness: 0.0,
      vertexColors: true,
      envMapIntensity: 0.3,
      dithering: true
    });

    // ---- boulders: instanced rock chunks scattered along the foot of the walls
    const rockGeo = new THREE.IcosahedronGeometry(1, 1);
    {
      const pa = rockGeo.attributes.position;
      for (let i = 0; i < pa.count; i++){
        const vx = pa.getX(i), vy = pa.getY(i), vz = pa.getZ(i);
        const j = 0.72 + 0.5 * noiseB(vx * 1.7 + 4.1, vz * 1.7 + vy * 1.3);
        pa.setXYZ(i, vx * j, vy * j * 0.78, vz * j);
      }
      rockGeo.computeVertexNormals();
    }
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x6b5c4b, roughness: 0.95, metalness: 0.0, flatShading: true, envMapIntensity: 0.25
    });
    this.ROCK_COUNT = 220;
    this.rocks = new THREE.InstancedMesh(rockGeo, rockMat, this.ROCK_COUNT);
    this.rocks.castShadow = true;
    this.rocks.receiveShadow = true;
    this.rocks.frustumCulled = false;
    this.rocks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.rockAt = new THREE.Vector3(1e9, 0, 1e9);
    this.rockRng = mulberry32(0x5eed1234);
    this.group.add(this.rocks);
    this.scatterRocks(new THREE.Vector3(0, 0, 0));

    this.chunks = [];
    for (let i = -RADIUS; i <= RADIUS; i++){
      for (let j = -RADIUS; j <= RADIUS; j++){
        const near = Math.abs(i) <= 1 && Math.abs(j) <= 1;
        const seg = near ? SEG_NEAR : SEG_FAR;
        const geo = new THREE.PlaneGeometry(CHUNK, CHUNK, seg, seg);
        geo.rotateX(-Math.PI / 2);
        const colors = new Float32Array(geo.attributes.position.count * 3);
        geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        const mesh = new THREE.Mesh(geo, this.material);
        mesh.receiveShadow = true;
        mesh.castShadow = true;
        mesh.matrixAutoUpdate = true;
        this.group.add(mesh);
        this.chunks.push({ mesh, ci: i, cj: j, seg });
      }
    }
  }

  build(cx, cz){
    for (const c of this.chunks){
      c.ci = cx + (c.ci % 0);
    }
  }

  // fill one chunk with heights for the grid cell (gx, gz)
  fillChunk(c, gx, gz){
    const ox = gx * CHUNK, oz = gz * CHUNK;
    c.mesh.position.set(ox, 0, oz);
    const pos = c.mesh.geometry.attributes.position;
    const col = c.mesh.geometry.attributes.color;
    const n = pos.count;
    for (let i = 0; i < n; i++){
      const lx = pos.getX(i), lz = pos.getZ(i);
      const wx = lx + ox, wz = lz + oz;
      const y = heightAt(wx, wz);
      pos.setY(i, y);

      // slope from finite differences, drives sand vs rock
      const e = 7;
      const hx = heightAt(wx + e, wz) - heightAt(wx - e, wz);
      const hz = heightAt(wx, wz + e) - heightAt(wx, wz - e);
      const slope = Math.min(1, Math.hypot(hx, hz) / (2 * e) * 0.9);

      // strata: bands warped along the rock so they follow the bedding
      const warp = noiseA(wx * 0.0035, wz * 0.0035) * 9 + noiseC(wx * 0.011, wz * 0.011) * 2.5;
      const band = 0.5 + 0.5 * Math.sin((y + warp) * 0.16);
      const band2 = 0.5 + 0.5 * Math.sin((y + warp) * 0.045 + 1.3);
      // rock on steep faces, sand on the flats, and sand drifting up the foot of the wall
      const fan = fanAt(wx, wz);
      const rockMix = Math.max(THREE.MathUtils.smoothstep(slope, 0.05, 0.17), Math.min(0.92, fan * 1.05));
      const drift = THREE.MathUtils.smoothstep(slope, 0.30, 0.06) * THREE.MathUtils.clamp(1 - (y - heightAt(wx, wz + 40)) / 40, 0, 1);
      const c1 = SAND.clone().lerp(SAND_LIGHT, 0.45 + 0.55 * noiseB(wx * 0.012, wz * 0.012));
      const c2 = ROCK.clone().lerp(ROCK_DARK, 0.15 + band * 0.8 + band2 * 0.25);
      const out = c1.lerp(c2, rockMix).lerp(SAND_LIGHT, drift * 0.25 * (1 - Math.min(1, fan)));
      // strata darkening high on the cliffs
      const strata = (1 - 0.12 * Math.max(0, Math.sin(y * 0.09))) * (0.88 + 0.26 * band2);
      col.setXYZ(i, out.r * strata, out.g * strata, out.b * strata);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    c.mesh.geometry.computeVertexNormals();
    c.mesh.geometry.computeBoundingSphere();
    c.gx = gx; c.gz = gz;
  }

  // keep the ring of chunks centred on the plane
  // place boulder instances along the cliff foot around a point
  scatterRocks(centre){
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const rng = this.rockRng;
    let placed = 0, tries = 0;
    while (placed < this.ROCK_COUNT && tries < this.ROCK_COUNT * 26){
      tries++;
      const ang = rng() * Math.PI * 2;
      const rad = 40 + Math.pow(rng(), 0.75) * 300;
      const wx = centre.x + Math.cos(ang) * rad;
      const wz = centre.z + Math.sin(ang) * rad;
      const y = heightAt(wx, wz);
      const d = Math.abs(wx - valleyCenter(wz));
      const hw = valleyHalfWidth(wz);
      // keep them at the foot of the wall and on the wall face, not out in the dunes
      if (d < hw * 0.80) continue;
      const e2 = 6;
      const hx = heightAt(wx + e2, wz) - heightAt(wx - e2, wz);
      const hz = heightAt(wx, wz + e2) - heightAt(wx, wz - e2);
      const slope = Math.hypot(hx, hz) / (2 * e2);
      if (slope < 0.13 || slope > 1.6) continue;
      const u = Math.min(1.7, (d - hw) / (hw * 1.25));
      if (u > 0.85) continue;                    // only the lower part of the face
      const big = rng();
      const size = (1.8 + big * big * 11) * (0.7 + 0.6 * rng());
      p.set(wx, y - size * 0.14, wz);
      e.set(rng() * 3.14, rng() * 6.28, rng() * 3.14);
      q.setFromEuler(e);
      sc.set(size * (0.8 + 0.5 * rng()), size * (0.55 + 0.4 * rng()), size * (0.8 + 0.5 * rng()));
      m.compose(p, q, sc);
      this.rocks.setMatrixAt(placed++, m);
    }
    this.rocks.count = placed;
    this.rocks.instanceMatrix.needsUpdate = true;
    this.rockAt.copy(centre);
  }

  update(planePos, budget = 1){
    if (Math.hypot(planePos.x - this.rockAt.x, planePos.z - this.rockAt.z) > 110) this.scatterRocks(planePos);
    const pgx = Math.round(planePos.x / CHUNK);
    const pgz = Math.round(planePos.z / CHUNK);
    let done = 0;
    // first pass: chunks far outside the ring, or never built
    for (const c of this.chunks){
      if (done >= budget) break;
      const gx = pgx + c.ci, gz = pgz + c.cj;
      if (c.gx === gx && c.gz === gz) continue;
      const far = c.gx === undefined || Math.abs(c.gx - pgx) > RADIUS + 1 || Math.abs(c.gz - pgz) > RADIUS + 1;
      if (far){
        this.fillChunk(c, gx, gz);
        done++;
      }
    }
    if (done < budget){
      for (const c of this.chunks){
        if (done >= budget) break;
        const gx = pgx + c.ci, gz = pgz + c.gz;
        if (c.gx === gx && c.gz === gz) continue;
        this.fillChunk(c, gx, gz);
        done++;
      }
    }
    return done;
  }

  // fill everything at once (used on start / reset)
  buildAll(planePos){
    const pgx = Math.round(planePos.x / CHUNK);
    const pgz = Math.round(planePos.z / CHUNK);
    for (const c of this.chunks) this.fillChunk(c, pgx + c.ci, pgz + c.cj);
    this.scatterRocks(planePos);
  }
}
