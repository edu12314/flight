import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Terrain, heightAt } from './terrain.js';
import { Plane } from './plane.js';
import { FX } from './fx.js';
import { GateField } from './gates.js';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');
const LOW = params.has('low');
const CLEAN = params.has('clean');
const AUTO = params.has('auto');
const isMobile = matchMedia('(pointer: coarse)').matches || innerWidth < 820;
const MAX_DPR = Math.min(devicePixelRatio || 1, isMobile ? 1.6 : 2);

// ------------------------------------------------------------------ renderer
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
renderer.setPixelRatio(MAX_DPR);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = !LOW;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.72;
renderer.outputColorSpace = THREE.SRGBColorSpace;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.6, 9000);
camera.position.set(0, 180, 40);

// ---------------------------------------------------------------------- sky
// Hand-tuned golden-hour dome: amber horizon, dusty rose belt, deep blue zenith,
// with a bloomed sun disc. Used both as the backdrop and as the environment map,
// so the metal on the plane reflects the same sunset it is flying through.
const SUN_DIR = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 9.5), THREE.MathUtils.degToRad(146));
const sun = SUN_DIR.clone();

const SKY_VERT = `
  varying vec3 vDir;
  void main(){
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vDir = wp.xyz - cameraPosition;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const SKY_FRAG = `
  uniform vec3 uSun;
  varying vec3 vDir;
  void main(){
    vec3 dir = normalize(vDir);
    float h = clamp(dir.y, -0.15, 1.0);
    vec3 horizon = vec3(1.05, 0.44, 0.13);
    vec3 belt    = vec3(0.42, 0.26, 0.30);
    vec3 zenith  = vec3(0.055, 0.105, 0.26);
    vec3 col = mix(horizon, belt, smoothstep(-0.02, 0.22, h));
    col = mix(col, zenith, smoothstep(0.12, 0.72, h));
    // haze hugging the horizon
    col += vec3(0.20, 0.09, 0.03) * exp(-max(h, 0.0) * 16.0);
    float sd = max(dot(dir, normalize(uSun)), 0.0);
    col += vec3(1.0, 0.48, 0.18) * pow(sd, 5.0) * 0.55;
    col += vec3(1.0, 0.66, 0.34) * pow(sd, 90.0) * 1.6;
    col += vec3(9.0, 5.6, 2.9) * smoothstep(0.99955, 0.99985, sd);
    gl_FragColor = vec4(col, 1.0);
  }
`;
function makeSky(){
  const mat = new THREE.ShaderMaterial({
    uniforms: { uSun: { value: sun.clone() } },
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
    side: THREE.BackSide, depthWrite: false, fog: false
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(6000, 32, 20), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}
const skyDome = makeSky();
scene.add(skyDome);

// environment map for the metal: the sky itself
const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();
const skyScene = new THREE.Scene();
const skyClone = makeSky();
skyClone.scale.setScalar(1);
skyScene.add(skyClone);
const envRT = pmrem.fromScene(skyScene);
scene.environment = envRT.texture;

// -------------------------------------------------------------------- lights
const sunLight = new THREE.DirectionalLight(0xffab6b, 8.4);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
const sc = sunLight.shadow.camera;
sc.left = -340; sc.right = 340; sc.top = 340; sc.bottom = -340; sc.near = 60; sc.far = 2400;
sc.updateProjectionMatrix();
sunLight.shadow.bias = -0.0004;
sunLight.shadow.normalBias = 0.9;
scene.add(sunLight, sunLight.target);

const hemi = new THREE.HemisphereLight(0xffc79a, 0x6b4630, 1.25);
scene.add(hemi);

const rim = new THREE.DirectionalLight(0xffd6a0, 2.6);

const fill = new THREE.DirectionalLight(0xa9c0dc, 1.9);
fill.position.set(0.4, 0.6, 1);
scene.add(fill, fill.target);
rim.position.set(-1, 0.25, 1);
scene.add(rim);

// ---------------------------------------------------------------- the world
const terrain = new Terrain(scene, renderer.capabilities.getMaxAnisotropy());
const plane = new Plane(scene);
const fx = new FX(scene);
const gates = new GateField(scene, 9);

// ------------------------------------------------------------- post process
const composer = new EffectComposer(renderer);
composer.setPixelRatio(MAX_DPR);
composer.setSize(innerWidth, innerHeight);
composer.addPass(new RenderPass(scene, camera));

const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.38, 0.6, 0.95);
if (LOW) bloom.enabled = false;
composer.addPass(bloom);

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(innerWidth, innerHeight) },
    uVignette: { value: 0.85 },
    uGrain: { value: 0.035 },
    uWarm: { value: 0.55 }
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime, uVignette, uGrain, uWarm;
    uniform vec2 uResolution;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float r2 = dot(c, c);
      // subtle lens fringing toward the edges
      float ca = 0.0012 * r2;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * ca).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c * ca).b;

      // filmic contrast
      col = (col - 0.5) * 1.06 + 0.5;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      // split tone: warm highlights, cool shadows
      col += vec3(0.045, 0.018, -0.028) * smoothstep(0.45, 1.0, l) * uWarm;
      col += vec3(-0.016, 0.004, 0.030) * (1.0 - smoothstep(0.0, 0.45, l)) * uWarm;
      // saturation
      col = mix(vec3(l), col, 1.10);
      // vignette
      float v = smoothstep(0.95, 0.25, r2 * 1.55);
      col *= mix(1.0, v, uVignette);
      // grain
      float g = hash(uv * uResolution + fract(uTime) * 91.7) - 0.5;
      col += g * uGrain * (0.6 + 0.4 * (1.0 - l));
      gl_FragColor = vec4(col, 1.0);
    }
  `
};
const grade = new ShaderPass(GradeShader);
composer.addPass(grade);
composer.addPass(new SMAAPass(innerWidth * MAX_DPR, innerHeight * MAX_DPR));
composer.addPass(new OutputPass());

// ---------------------------------------------------------------- controls
const state = {
  running: false, crashed: false, firing: false,
  pitch: 0, roll: 0, throttle: 0.65,
  keys: new Set(), steerId: null, steerOrigin: { x: 0, y: 0 }, steerNow: { x: 0, y: 0 },
  thrId: null, fireId: null, paused: false
};

const el = {
  hud: document.getElementById('hud'),
  spd: document.getElementById('spd'),
  alt: document.getElementById('alt'),
  dist: document.getElementById('dist'),
  dist2: document.getElementById('dist2'),
  gates: document.getElementById('gates'),
  thrv: document.getElementById('thrv'),
  knobBase: document.getElementById('knobBase'),
  knobDot: document.getElementById('knobDot'),
  tgt: document.getElementById('tgt'),
  tgtRing: document.querySelector('#tgt .ring'),
  tgtLbl: document.querySelector('#tgt .lbl'),
  thr: document.getElementById('thr'),
  thrFill: document.getElementById('thrFill'),
  thrKnob: document.getElementById('thrKnob'),
  fire: document.getElementById('fire'),
  reset: document.getElementById('reset'),
  start: document.getElementById('start'),
  crash: document.getElementById('crash'),
  go: document.getElementById('go'),
  again: document.getElementById('again'),
  loading: document.getElementById('loading'),
  crashDist: document.getElementById('crashDist'),
  crashGates: document.getElementById('crashGates')
};

function setThrottle(v){
  state.throttle = THREE.MathUtils.clamp(v, 0, 1);
  el.thrFill.style.height = (state.throttle * 100).toFixed(1) + '%';
  const h = el.thr.clientHeight;
  el.thrKnob.style.bottom = (state.throttle * (h - 6)).toFixed(0) + 'px';
}

const stick = document.getElementById('stick');
stick.addEventListener('pointerdown', e => {
  if (state.steerId !== null) return;
  state.steerId = e.pointerId;
  state.steerOrigin = { x: e.clientX, y: e.clientY };
  state.steerNow = { x: e.clientX, y: e.clientY };
  stick.setPointerCapture(e.pointerId);
});
stick.addEventListener('pointermove', e => {
  if (e.pointerId !== state.steerId) return;
  state.steerNow = { x: e.clientX, y: e.clientY };
});
function endSteer(e){
  if (e.pointerId !== state.steerId) return;
  state.steerId = null;
  state.steerNow = { x: e.clientX, y: e.clientY };
}
stick.addEventListener('pointerup', endSteer);
stick.addEventListener('pointercancel', endSteer);

function throttleFromEvent(e){
  const r = el.thr.getBoundingClientRect();
  setThrottle(1 - (e.clientY - r.top) / r.height);
}
el.thr.addEventListener('pointerdown', e => {
  state.thrId = e.pointerId;
  el.thr.setPointerCapture(e.pointerId);
  throttleFromEvent(e);
  e.stopPropagation();
});
el.thr.addEventListener('pointermove', e => {
  if (state.thrId !== e.pointerId) return;
  throttleFromEvent(e);
  e.stopPropagation();
});
el.thr.addEventListener('pointerup', e => { if (state.thrId === e.pointerId) state.thrId = null; });

el.fire.addEventListener('pointerdown', e => {
  state.fireId = e.pointerId;
  state.firing = true;
  el.fire.classList.add('act');
  el.fire.setPointerCapture(e.pointerId);
  e.stopPropagation();
});
function endFire(e){
  if (state.fireId !== e.pointerId) return;
  state.fireId = null; state.firing = false;
  el.fire.classList.remove('act');
}
el.fire.addEventListener('pointerup', endFire);
el.fire.addEventListener('pointercancel', endFire);

el.reset.addEventListener('pointerdown', e => { e.stopPropagation(); resetFlight(); });

addEventListener('keydown', e => {
  state.keys.add(e.code);
  if (e.code === 'Space') { state.firing = true; e.preventDefault(); }
  if (e.code === 'KeyR') resetFlight();
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => {
  state.keys.delete(e.code);
  if (e.code === 'Space') state.firing = false;
});

function readInput(dt){
  let pitch = 0, roll = 0;
  const k = state.keys;
  if (k.has('KeyW') || k.has('ArrowUp')) pitch -= 1;
  if (k.has('KeyS') || k.has('ArrowDown')) pitch += 1;
  if (k.has('KeyA') || k.has('ArrowLeft')) roll -= 1;
  if (k.has('KeyD') || k.has('ArrowRight')) roll += 1;
  if (k.has('ShiftLeft') || k.has('ShiftRight')) setThrottle(state.throttle + dt * 0.55);
  if (k.has('ControlLeft') || k.has('ControlRight')) setThrottle(state.throttle - dt * 0.55);

  if (state.steerId !== null){
    const rx = state.steerNow.x - state.steerOrigin.x;
    const ry = state.steerNow.y - state.steerOrigin.y;
    roll = THREE.MathUtils.clamp(rx / (innerWidth * 0.16), -1, 1);
    pitch = THREE.MathUtils.clamp(ry / (innerHeight * 0.14), -1, 1);
    // stick feedback under the thumb
    const kx = THREE.MathUtils.clamp(rx, -44, 44), ky = THREE.MathUtils.clamp(ry, -44, 44);
    el.knobBase.style.left = state.steerOrigin.x + 'px';
    el.knobBase.style.top = state.steerOrigin.y + 'px';
    el.knobBase.style.opacity = 1;
    el.knobDot.style.left = (state.steerOrigin.x + kx) + 'px';
    el.knobDot.style.top = (state.steerOrigin.y + ky) + 'px';
    el.knobDot.style.opacity = 1;
  } else if (el.knobBase.style.opacity !== '0'){
    el.knobBase.style.opacity = 0;
    el.knobDot.style.opacity = 0;
  }
  // gentle self-levelling when the thumb is off the stick
  if (state.steerId === null && roll === 0){
    roll = THREE.MathUtils.clamp(-plane.upSmoothed.x * 0.55, -0.35, 0.35);
  }
  state.pitch = pitch;
  state.roll = roll;
  return { pitch, roll, throttle: state.throttle };
}

// ------------------------------------------------------------------- camera
const camTarget = new THREE.Vector3();
const camDesired = new THREE.Vector3();
const camUp = new THREE.Vector3(0, 1, 0);
const camOffset = new THREE.Vector3(0, 5.2, 20);
const camPreset = params.get('cam');
const heroOffset = camPreset === 'wall' ? new THREE.Vector3(12, -3.4, 30)
                 : camPreset === 'side' ? new THREE.Vector3(10.5, 0.9, 0.3)
                 : camPreset === 'front' ? new THREE.Vector3(12, 2.6, -18)
                 : camPreset === 'rear' ? new THREE.Vector3(0, 4.5, 20)
                 : new THREE.Vector3(17, 5.5, 22);

function updateCamera(dt, snap = false){
  const q = plane.quat;
  camDesired.copy(CLEAN ? heroOffset : camOffset).applyQuaternion(q).add(plane.pos);
  const groundY = heightAt(camDesired.x, camDesired.z) + 4;
  if (camDesired.y < groundY) camDesired.y = groundY;
  const t = snap ? 1 : 1 - Math.exp(-dt * 10);
  camera.position.lerp(camDesired, t);
  camTarget.copy(plane.pos).addScaledVector(plane.forward, CLEAN ? 6 : 26).add(new THREE.Vector3(0, 1.2, 0));
  const upTarget = plane.upSmoothed.clone().lerp(new THREE.Vector3(0, 1, 0), 0.35);
  camUp.lerp(upTarget, snap ? 1 : 1 - Math.exp(-dt * 5)).normalize();
  camera.up.copy(camUp);
  camera.lookAt(camTarget);
  // slight speed-driven fov for a sense of pace
  const targetFov = 54 + (plane.speed - 60) * 0.05;
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 2);
  camera.updateProjectionMatrix();
}

// ------------------------------------------------------------------- flight
function resetFlight(){
  plane.reset(0);
  gates.reset(0);
  fx.clearBullets();
  fx.resetTrail();
  terrain.buildAll(plane.pos);
  updateCamera(1, true);
  state.crashed = false;
  el.crash.classList.add('hide');
  el.hud.classList.add('on');
  state.running = true;
  setThrottle(0.65);
}

async function enterImmersive(){
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen){
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    }
  } catch (e) { /* iOS refuses, portrait fallback stays */ }
  try {
    if (screen.orientation && screen.orientation.lock){
      await screen.orientation.lock('landscape');
    }
  } catch (e) { /* lock refused: landscape is still the design target */ }
}

el.go.addEventListener('click', () => {
  enterImmersive();
  el.start.classList.add('hide');
  resetFlight();
});
el.again.addEventListener('click', () => resetFlight());

function crash(){
  state.crashed = true;
  state.running = false;
  fx.explosion(plane.pos.clone().add(new THREE.Vector3(0, 1, 0)), 1.5);
  el.crashDist.textContent = (plane.distance / 1000).toFixed(2);
  el.crashGates.textContent = gates.passed;
  setTimeout(() => el.crash.classList.remove('hide'), 900);
}

// ---------------------------------------------------------------------- HUD
const projV = new THREE.Vector3();
let hudTick = 0;
function updateHud(dt){
  hudTick += dt;
  if (hudTick < 0.08) return;
  hudTick = 0;
  window.__hudTicks = (window.__hudTicks || 0) + 1;
  window.__hudLast = [plane.speedKt().toFixed(0), plane.altitude().toFixed(0), (plane.distance/1000).toFixed(1), state.running];
  el.spd.textContent = Math.round(plane.speedKt());
  el.alt.textContent = Math.max(0, Math.round(plane.altitude()));
  el.dist.textContent = (plane.distance / 1000).toFixed(1) + ' KM';
  if (el.gates) el.gates.textContent = gates.passed;
  if (el.thrv) el.thrv.textContent = 'THR ' + Math.round(plane.throttle * 100) + '%';

  const near = gates.nearest(plane.pos);
  if (near){
    projV.copy(near.gate.group.position).project(camera);
    const onScreen = projV.z < 1 && Math.abs(projV.x) < 1.1 && Math.abs(projV.y) < 1.1;
    el.tgtRing.classList.toggle('vis', onScreen);
    if (onScreen){
      el.tgt.style.transform = `translate(${(projV.x * 0.5 + 0.5) * innerWidth}px, ${(-projV.y * 0.5 + 0.5) * innerHeight}px) translate(-50%,-50%)`;
      el.tgtLbl.textContent = Math.round(near.dist) + ' M';
      el.tgtLbl.style.opacity = onScreen ? 1 : 0;
      if (el.dist2) el.dist2.textContent = Math.round(near.dist) + ' M TO GATE';
    }
  } else {
    el.tgtRing.classList.remove('vis');
    if (el.dist2) el.dist2.textContent = 'DUNE VALLEY';
  }
}

// ---------------------------------------------------------------------- loop
let last = performance.now();
let acc = 0;
function frame(now){
  requestAnimationFrame(frame);
  try {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  acc += dt;

  if (state.running && !state.paused){
    const input = readInput(dt);
    plane.update(dt, input);
    if (plane.checkGround()) crash();

    // streaming terrain, one chunk per frame keeps the frame time flat
    terrain.update(plane.pos, 1);
    gates.update(plane.pos, plane.pos.z);
    fx.trail(plane.pos, plane.forward, plane.throttle, dt);
    fx.guns(plane.pos, plane.forward, state.firing, dt);
    if (state.crashed === false && gates.passed > 0) { /* score handled in HUD */ }
  }
  if (state.running && !state.paused) updateCamera(dt, CLEAN);
  fx.update(dt);

  // sun + shadow frustum ride with the plane
  sunLight.position.copy(plane.pos).addScaledVector(sun, 900);
  sunLight.target.position.copy(plane.pos);
  sunLight.target.updateMatrixWorld();
  rim.position.copy(plane.pos).addScaledVector(sun, -500).add(new THREE.Vector3(0, 240, 0));
  fill.position.copy(camera.position).add(new THREE.Vector3(0, 30, 0));
  fill.target.position.copy(plane.pos);
  fill.target.updateMatrixWorld();
  rim.target.position.copy(plane.pos);
  rim.target.updateMatrixWorld();

  if (window.__countFrame) window.__countFrame();
  skyDome.position.copy(camera.position);
  grade.uniforms.uTime.value = acc;
  composer.render();
  updateHud(dt);
  } catch (e) {
    window.__frameErrors = window.__frameErrors || [];
    window.__frameErrors.push(String((e && e.stack) || e));
    if (window.__frameErrors.length < 4) console.error('frame error', e);
  }
}

// ------------------------------------------------------------------- resize
const portraitMQ = matchMedia('(orientation: portrait)');
function syncOrientation(){
  state.paused = portraitMQ.matches;
  if (state.paused && state.running) state.running = true; // sim halts in the loop, HUD stays put
}
portraitMQ.addEventListener('change', () => { syncOrientation(); setTimeout(resize, 220); });

function resize(){
  const w = innerWidth, h = innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  composer.setPixelRatio(MAX_DPR);
  bloom.setSize(w, h);
  grade.uniforms.uResolution.value.set(w, h);
  setThrottle(state.throttle);
}
addEventListener('resize', resize);
addEventListener('orientationchange', () => setTimeout(resize, 250));

// -------------------------------------------------------------------- start
plane.reset(0);
terrain.buildAll(plane.pos);
gates.reset(0);
setThrottle(0.65);
updateCamera(1, true);
el.loading.classList.add('hide');
if (CLEAN) document.getElementById('hud').style.display = 'none';
syncOrientation();
if (AUTO){
  el.start.classList.add('hide');
  resetFlight();
  setThrottle(0.7);
}
requestAnimationFrame(frame);

window.__game = { plane, terrain, gates, fx, scene, camera, renderer, state, resetFlight, frames: 0 };
if (DEBUG){
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:8px;top:8px;z-index:99;font:11px ui-monospace,monospace;color:#fff;background:rgba(0,0,0,.5);padding:4px 7px;border-radius:5px';
  document.body.appendChild(box);
  let n = 0, t0 = performance.now();
  setInterval(() => {
    const now = performance.now();
    box.textContent = Math.round(n / ((now - t0) / 1000)) + ' fps';
    n = 0; t0 = now;
  }, 1000);
  const origFrame = frame;
  window.__countFrame = () => { n++; window.__game.frames++; };
}
