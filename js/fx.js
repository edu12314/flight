import * as THREE from 'three';
import { heightAt } from './terrain.js';

function softSprite(inner = 0.0){
  const S = 64, c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, S * inner, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const VERT = /* glsl */`
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  void main(){
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (320.0 / max(1.0, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;
const FRAG = /* glsl */`
  uniform sampler2D map;
  varying float vAlpha;
  varying vec3 vColor;
  void main(){
    vec4 t = texture2D(map, gl_PointCoord);
    if (t.a < 0.01) discard;
    gl_FragColor = vec4(vColor, t.a * vAlpha);
  }
`;

export class ParticleField {
  constructor(scene, max, { additive = true, opacity = 1 } = {}){
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.cursor = 0;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: softSprite() } },
      vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending
    });
    this.mat.uniforms.map.value.needsUpdate = true;

    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 4 : 3;
    scene.add(this.points);
    this.geo = geo;
    this.opacity = opacity;
  }

  emit(x, y, z, vx, vy, vz, { size = 4, life = 1, color = [1, 0.6, 0.3], grow = 0, drag = 0.6, grav = 0 } = {}){
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.col[i3] = color[0]; this.col[i3 + 1] = color[1]; this.col[i3 + 2] = color[2];
    this.size[i] = size;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.alpha[i] = 1;
    this.grow[i] = grow;
    this.drag[i] = drag;
    this.grav[i] = grav;
  }

  update(dt){
    for (let i = 0; i < this.max; i++){
      if (this.life[i] <= 0){ if (this.alpha[i] !== 0) this.alpha[i] = 0; continue; }
      this.life[i] -= dt;
      const i3 = i * 3;
      const t = Math.max(0, this.life[i] / this.maxLife[i]);
      const d = 1 - Math.min(0.95, this.drag[i] * dt);
      this.vel[i3] *= d; this.vel[i3 + 1] = this.vel[i3 + 1] * d - this.grav[i] * dt; this.vel[i3 + 2] *= d;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      this.size[i] += this.grow[i] * dt;
      // ease out
      this.alpha[i] = t * t * (3 - 2 * t) * this.opacity;
      if (this.life[i] <= 0) this.alpha[i] = 0;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
  }
}

export class FX {
  constructor(scene){
    this.fire = new ParticleField(scene, 900, { additive: true });
    this.smoke = new ParticleField(scene, 700, { additive: false });
    this.sparks = new ParticleField(scene, 300, { additive: true });
    this.smoke.mat.uniforms.map.value = softSprite(0.2);
    this.scene = scene;
    this.bullets = [];
    const bGeo = new THREE.SphereGeometry(0.35, 8, 6);
    const bMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
    for (let i = 0; i < 24; i++){
      const m = new THREE.Mesh(bGeo, bMat);
      m.visible = false;
      scene.add(m);
      this.bullets.push({ mesh: m, alive: false, vel: new THREE.Vector3(), life: 0 });
    }
    this.bulletCursor = 0;
    // time-based emission: accumulators carry the fractional remainder between frames,
    // and the spawn point is interpolated along the plane's path so spacing is even at any fps
    this.fireAcc = 0;
    this.smokeAcc = 0;
    this.gunAcc = 0;
    this.lastAnchor = new THREE.Vector3();
    this.hasAnchor = false;
  }

  resetTrail(){
    this.fireAcc = this.smokeAcc = this.gunAcc = 0;
    this.hasAnchor = false;
  }

  // engine trail behind the plane: rate per second, not per frame
  trail(pos, forward, throttle, dt){
    const back = 6.4;
    const ax = pos.x - forward.x * back;
    const ay = pos.y - forward.y * back;
    const az = pos.z - forward.z * back;
    if (!this.hasAnchor){ this.lastAnchor.set(ax, ay, az); this.hasAnchor = true; }

    const FIRE_RATE = 55, SMOKE_RATE = 20;
    this.fireAcc += dt * FIRE_RATE;
    this.smokeAcc += dt * SMOKE_RATE;
    let nf = Math.floor(this.fireAcc); this.fireAcc -= nf;
    let ns = Math.floor(this.smokeAcc); this.smokeAcc -= ns;
    if (nf > 14) nf = 14;
    if (ns > 10) ns = 10;

    const jitter = () => (Math.random() - 0.5) * 0.35;
    for (let i = 0; i < nf; i++){
      const t = (i + 1) / nf;
      const px = this.lastAnchor.x + (ax - this.lastAnchor.x) * t;
      const py = this.lastAnchor.y + (ay - this.lastAnchor.y) * t;
      const pz = this.lastAnchor.z + (az - this.lastAnchor.z) * t;
      this.fire.emit(px + jitter(), py + jitter(), pz + jitter(),
        -forward.x * 12 + jitter() * 6, -forward.y * 12 + 2 + jitter() * 6, -forward.z * 12 + jitter() * 6,
        { size: 1.5 + throttle * 1.1, life: 0.16, color: [1, 0.6 - throttle * 0.12, 0.28], grow: 2.5, drag: 2.4, grav: -2 });
    }
    for (let i = 0; i < ns; i++){
      const t = (i + 1) / ns;
      const px = this.lastAnchor.x + (ax - this.lastAnchor.x) * t;
      const py = this.lastAnchor.y + (ay - this.lastAnchor.y) * t;
      const pz = this.lastAnchor.z + (az - this.lastAnchor.z) * t;
      this.smoke.emit(px + jitter() * 2, py + jitter() * 2, pz + jitter() * 2,
        -forward.x * 8 + jitter() * 4, -forward.y * 8 + 3 + jitter() * 3, -forward.z * 8 + jitter() * 4,
        { size: 1.2, life: 0.7, color: [0.34, 0.31, 0.29], grow: 2.6, drag: 1.2, grav: -1.5 });
    }
    this.lastAnchor.set(ax, ay, az);
  }

  // gun rounds at a fixed rate per second
  guns(pos, forward, firing, dt){
    if (!firing){ this.gunAcc = 0; return; }
    this.gunAcc += dt * 9;
    let n = Math.floor(this.gunAcc);
    this.gunAcc -= n;
    if (n > 3) n = 3;
    for (let i = 0; i < n; i++) this.muzzle(pos, forward);
  }

  explosion(pos, scale = 1){
    for (let i = 0; i < 150; i++){
      const a = Math.random() * Math.PI * 2, b = Math.acos(2 * Math.random() - 1);
      const sp = (8 + Math.random() * 42) * scale;
      const vx = Math.sin(b) * Math.cos(a) * sp;
      const vy = Math.cos(b) * sp * 0.7 + 10;
      const vz = Math.sin(b) * Math.sin(a) * sp;
      const warm = Math.random();
      this.fire.emit(pos.x, pos.y, pos.z, vx, vy, vz, {
        size: (6 + Math.random() * 16) * scale,
        life: 0.5 + Math.random() * 0.9,
        color: [1, 0.35 + warm * 0.5, 0.08 + warm * 0.28],
        grow: 16 * scale, drag: 1.3, grav: -6
      });
    }
    for (let i = 0; i < 110; i++){
      const a = Math.random() * Math.PI * 2, b = Math.acos(2 * Math.random() - 1);
      const sp = (3 + Math.random() * 20) * scale;
      const g = 0.13 + Math.random() * 0.14;
      this.smoke.emit(pos.x, pos.y + 2, pos.z,
        Math.sin(b) * Math.cos(a) * sp, Math.cos(b) * sp * 0.6 + 8, Math.sin(b) * Math.sin(a) * sp,
        { size: (10 + Math.random() * 20) * scale, life: 1.8 + Math.random() * 2.2,
          color: [g, g * 0.92, g * 0.86], grow: 22 * scale, drag: 0.85, grav: -3 });
    }
    for (let i = 0; i < 90; i++){
      const a = Math.random() * Math.PI * 2, b = Math.acos(2 * Math.random() - 1);
      const sp = (30 + Math.random() * 70) * scale;
      this.sparks.emit(pos.x, pos.y, pos.z,
        Math.sin(b) * Math.cos(a) * sp, Math.cos(b) * sp * 0.8 + 14, Math.sin(b) * Math.sin(a) * sp,
        { size: 1.8, life: 0.7 + Math.random() * 0.7, color: [1, 0.85, 0.5], grow: 0, drag: 0.5, grav: 22 });
    }
  }

  muzzle(pos, forward){
    const b = this.bullets[this.bulletCursor];
    this.bulletCursor = (this.bulletCursor + 1) % this.bullets.length;
    b.mesh.position.copy(pos).addScaledVector(forward, 6);
    b.mesh.visible = true;
    b.alive = true;
    b.life = 2.2;
    b.vel.copy(forward).multiplyScalar(520);
    this.fire.emit(b.mesh.position.x, b.mesh.position.y, b.mesh.position.z, 0, 0, 0,
      { size: 7, life: 0.12, color: [1, 0.9, 0.6], grow: 20, drag: 2, grav: 0 });
  }

  updateBullets(dt){
    for (const b of this.bullets){
      if (!b.alive) continue;
      b.life -= dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      const h = heightAt(b.mesh.position.x, b.mesh.position.z);
      if (b.life <= 0 || b.mesh.position.y < h){
        if (b.mesh.position.y < h){
          this.explosion(b.mesh.position, 0.35);
        }
        b.alive = false;
        b.mesh.visible = false;
      }
    }
  }

  update(dt){
    this.fire.update(dt);
    this.smoke.update(dt);
    this.sparks.update(dt);
    this.updateBullets(dt);
  }

  clearBullets(){
    for (const b of this.bullets){ b.alive = false; b.mesh.visible = false; }
  }
}
