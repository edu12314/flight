import * as THREE from 'three';

// ---------------------------------------------------------------------------
// A small aircraft workshop: lofted surfaces rather than stuck-together boxes.
// Everything here is plain geometry so it can be merged and drawn in a handful
// of draw calls on a phone.
// ---------------------------------------------------------------------------

export function superellipseRing(w, h, p, seg){
  const pts = [];
  for (let i = 0; i < seg; i++){
    const a = (i / seg) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    pts.push([
      Math.sign(c) * Math.pow(Math.abs(c), p) * w,
      Math.sign(s) * Math.pow(Math.abs(s), p) * h
    ]);
  }
  return pts;
}

// loft a series of cross-sections along +Z. sections: [{z, w, h, y, p}]
export function loft(sections, seg = 28, capStart = true, capEnd = true){
  const rings = sections.map(s => superellipseRing(s.w, s.h, s.p ?? 1, seg).map(([x, y]) => [x, y + (s.y || 0), s.z]));
  const pos = [], uv = [], idx = [];
  for (let i = 0; i < rings.length; i++){
    for (let j = 0; j < seg; j++){
      const [x, y, z] = rings[i][j];
      pos.push(x, y, z);
      uv.push(i / (rings.length - 1), j / seg);
    }
  }
  for (let i = 0; i < rings.length - 1; i++){
    for (let j = 0; j < seg; j++){
      const a = i * seg + j, b = i * seg + ((j + 1) % seg);
      const c = (i + 1) * seg + j, d = (i + 1) * seg + ((j + 1) % seg);
      idx.push(a, c, b, b, c, d);
    }
  }
  const addCap = (ringIndex, flip) => {
    const base = pos.length / 3;
    const r = rings[ringIndex];
    let cx = 0, cy = 0, cz = 0;
    for (const p of r){ cx += p[0]; cy += p[1]; cz += p[2]; }
    cx /= r.length; cy /= r.length; cz /= r.length;
    pos.push(cx, cy, cz); uv.push(0.5, 0.5);
    for (let j = 0; j < seg; j++){
      const [x, y, z] = r[j];
      pos.push(x, y, z); uv.push(0.5, 0.5);
    }
    for (let j = 0; j < seg; j++){
      const a = base, b = base + 1 + j, c = base + 1 + ((j + 1) % seg);
      if (flip) idx.push(a, c, b); else idx.push(a, b, c);
    }
  };
  if (capStart) addCap(0, false);
  if (capEnd) addCap(rings.length - 1, true);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// NACA 4-digit section: thickness plus a 2412-style mean camber line, so the
// wing has a real top and bottom instead of a symmetric plate.
export function airfoil(n, t = 0.12, camber = 0.02, camberPos = 0.4){
  const pts = [];
  const m = camber, p = camberPos;
  for (let i = 0; i <= n; i++){
    const x = 0.5 * (1 - Math.cos(Math.PI * i / n));         // cosine spacing
    const yt = 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4);
    const yc = x < p ? (m / (p * p)) * (2 * p * x - x * x) : (m / ((1 - p) ** 2)) * ((1 - 2 * p) + 2 * p * x - x * x);
    pts.push([x, yt, yc]);
  }
  return pts;
}

// loft a wing panel: stations along the span, each with its own chord, sweep,
// dihedral, thickness and washout. Returns a closed aerofoil skin.
export function wingPanel(stations, chordSeg = 14){
  const foil = airfoil(chordSeg, 0.12);   // normalised: divide by 0.12 to retarget thickness
  const rings = stations.map(st => {
    const c = st.chord, t = st.thick ?? 0.12;
    const ring = [];
    // upper surface, leading edge -> trailing edge
    for (let i = 0; i <= chordSeg; i++){
      const [x, yt, yc] = foil[i];
      ring.push([st.x, st.y + (yt * t / 0.12 + yc) * c, st.z + x * c]);
    }
    // lower surface back to the leading edge
    for (let i = chordSeg - 1; i > 0; i--){
      const [x, yt, yc] = foil[i];
      ring.push([st.x, st.y + (-yt * t / 0.12 + yc) * c, st.z + x * c]);
    }
    return ring;
  });
  const seg = rings[0].length;
  const pos = [], uv = [], idx = [];
  rings.forEach((ring, i) => ring.forEach((p, j) => {
    pos.push(p[0], p[1], p[2]);
    uv.push(j / seg, i / (rings.length - 1));
  }));
  for (let i = 0; i < rings.length - 1; i++){
    for (let j = 0; j < seg; j++){
      const a = i * seg + j, b = i * seg + ((j + 1) % seg);
      const c = (i + 1) * seg + j, d = (i + 1) * seg + ((j + 1) % seg);
      idx.push(a, b, c, b, d, c);
    }
  }
  // tip cap
  const last = rings.length - 1;
  const base = pos.length / 3;
  let cx = 0, cy = 0, cz = 0;
  rings[last].forEach(p => { cx += p[0]; cy += p[1]; cz += p[2]; });
  cx /= seg; cy /= seg; cz /= seg;
  pos.push(cx, cy, cz); uv.push(0.5, 0.5);
  rings[last].forEach(p => { pos.push(p[0], p[1], p[2]); uv.push(0.5, 0.5); });
  for (let j = 0; j < seg; j++){
    const a = base, b = base + 1 + j, c = base + 1 + ((j + 1) % seg);
    idx.push(a, b, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ textures
function canvas(size){
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

// panel lines and rivet rows baked into a tangent-space normal map
export function panelNormalMap(){
  const S = 1024, c = canvas(S), ctx = c.getContext('2d');
  ctx.fillStyle = '#8080ff';
  ctx.fillRect(0, 0, S, S);
  const line = (x1, y1, x2, y2, w = 2) => {
    ctx.lineWidth = w;
    ctx.strokeStyle = 'rgba(112,112,255,0.95)';
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.strokeStyle = 'rgba(150,150,255,0.9)';
    ctx.beginPath(); ctx.moveTo(x1 + 1, y1 + 1); ctx.lineTo(x2 + 1, y2 + 1); ctx.stroke();
  };
  for (let i = 0; i <= 10; i++) line(0, (i / 10) * S, S, (i / 10) * S);
  for (let i = 0; i <= 6; i++) line((i / 6) * S, 0, (i / 6) * S, S);
  // rivets along the panel lines
  for (let i = 0; i <= 10; i++){
    for (let x = 8; x < S; x += 22){
      const y = (i / 10) * S + 5;
      ctx.fillStyle = 'rgba(96,96,246,1)';
      ctx.beginPath(); ctx.arc(x, y, 1.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(158,158,255,1)';
      ctx.beginPath(); ctx.arc(x, y - 1.4, 1.2, 0, Math.PI * 2); ctx.fill();
    }
  }
  // access hatches
  for (let i = 0; i < 14; i++){
    const x = 40 + (i * 137) % (S - 80), y = 60 + (i * 211) % (S - 120);
    ctx.strokeStyle = 'rgba(120,120,252,0.8)';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, 46, 30);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// livery: warm sand-grey airframe with a burnt-orange spine stripe, tail flash,
// serial and stencils. Drawn once, used as the fuselage albedo.
export function liveryTexture(){
  const c = canvas(1024), ctx = c.getContext('2d');
  const W = c.width, H = c.height;
  // base airframe
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#d5dce1');
  g.addColorStop(0.45, '#c6ced4');
  g.addColorStop(1, '#b2bcc3');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // Canvas x runs along the fuselage, y runs around it; y near H is the top.
  // belly shading, gentle
  ctx.fillStyle = 'rgba(96,108,120,0.16)';
  ctx.fillRect(0, 0, W, H * 0.34);
  // spine stripe along the top of the fuselage
  ctx.fillStyle = '#c2552a';
  ctx.fillRect(0, H * 0.905, W, H * 0.055);
  ctx.fillStyle = '#8f3a1c';
  ctx.fillRect(0, H * 0.965, W, H * 0.014);
  // radome: dark tip only, short
  const nose = ctx.createLinearGradient(0, 0, W * 0.075, 0);
  nose.addColorStop(0, 'rgba(44,50,56,0.8)');
  nose.addColorStop(1, 'rgba(44,50,56,0)');
  ctx.fillStyle = nose;
  ctx.fillRect(0, 0, W * 0.075, H);
  // serial and stencils
  ctx.fillStyle = 'rgba(38,44,50,0.9)';
  ctx.font = 'bold 46px ui-monospace, monospace';
  ctx.fillText('GH-01', W * 0.52, H * 0.52);
  ctx.font = 'bold 22px ui-monospace, monospace';
  ctx.fillStyle = 'rgba(38,44,50,0.65)';
  ctx.fillText('DUNE VALLEY', W * 0.52, H * 0.52);
  ctx.fillText('NO STEP', W * 0.2, H * 0.62);
  ctx.fillText('RESCUE', W * 0.78, H * 0.62);
  // hazard chevrons near the intake
  ctx.fillStyle = '#c2552a';
  for (let i = 0; i < 6; i++){
    ctx.save();
    ctx.translate(W * 0.3 + i * 16, H * 0.3);
    ctx.rotate(-0.5);
    ctx.fillRect(0, 0, 6, 26);
    ctx.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------------------
// The airframe itself. Forward is -Z, the same convention the flight model uses.
// ---------------------------------------------------------------------------
export function buildAircraft(){
  const root = new THREE.Group();
  const parts = { root };

  const panel = panelNormalMap();
  panel.repeat.set(2, 1);
  const livery = liveryTexture();

  const skin = new THREE.MeshStandardMaterial({
    color: 0xb9c2c8, metalness: 0.4, roughness: 0.38, side: THREE.DoubleSide,
    normalMap: panel, normalScale: new THREE.Vector2(0.5, 0.5), envMapIntensity: 1.25
  });
  const fuselageSkin = new THREE.MeshStandardMaterial({
    map: livery, metalness: 0.4, roughness: 0.36, side: THREE.DoubleSide,
    normalMap: panel, normalScale: new THREE.Vector2(0.45, 0.45), envMapIntensity: 1.3
  });
  const accent = new THREE.MeshStandardMaterial({ color: 0xc2552a, metalness: 0.25, roughness: 0.5, envMapIntensity: 1.0 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x24292f, metalness: 0.5, roughness: 0.55, envMapIntensity: 0.9 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x2b4257, metalness: 0.15, roughness: 0.06, emissive: 0x0d1a24, emissiveIntensity: 1 });

  // ---- fuselage: tapered body, real nose cone, flat-ish belly -------------
  const fusSections = [
    { z: -6.70, w: 0.02, h: 0.02, p: 1 },
    { z: -6.25, w: 0.26, h: 0.24, p: 1 },
    { z: -5.60, w: 0.52, h: 0.46, p: 1 },
    { z: -4.70, w: 0.78, h: 0.70, p: 0.95 },
    { z: -3.30, w: 0.98, h: 0.88, p: 0.9 },
    { z: -1.50, w: 1.08, h: 0.96, p: 0.88 },
    { z: 0.60, w: 1.06, h: 0.94, p: 0.88 },
    { z: 2.50, w: 0.90, h: 0.82, p: 0.9 },
    { z: 4.30, w: 0.66, h: 0.62, p: 0.95 },
    { z: 5.70, w: 0.42, h: 0.40, p: 1 },
    { z: 6.40, w: 0.20, h: 0.22, p: 1 },
    { z: 6.60, w: 0.12, h: 0.14, p: 1 }
  ];
  const fuselage = new THREE.Mesh(loft(fusSections, 30), fuselageSkin);
  fuselage.castShadow = true; fuselage.receiveShadow = true;
  root.add(fuselage);

  // ---- canopy: lofted teardrop with a frame -------------------------------
  const canopy = new THREE.Mesh(loft([
    { z: -3.60, w: 0.10, h: 0.06, y: 0.52, p: 1.2 },
    { z: -3.20, w: 0.30, h: 0.22, y: 0.60, p: 1.15 },
    { z: -2.55, w: 0.40, h: 0.34, y: 0.66, p: 1.1 },
    { z: -1.85, w: 0.38, h: 0.32, y: 0.64, p: 1.1 },
    { z: -1.25, w: 0.26, h: 0.20, y: 0.56, p: 1.15 },
    { z: -0.95, w: 0.07, h: 0.05, y: 0.50, p: 1.2 }
  ], 22), glass);
  canopy.castShadow = true;
  root.add(canopy);
  const frame = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.035, 6, 24, Math.PI), dark);
  frame.rotation.y = Math.PI / 2; frame.rotation.z = Math.PI / 2;
  frame.scale.set(1.05, 1, 0.7);
  frame.position.set(0, 0.62, -2.35);
  root.add(frame);

  // ---- wings: aerofoil sections, sweep, dihedral, upturned tips -----------
  const wingStations = [
    { x: 0.55, y: -0.10, z: -0.55, chord: 3.70, thick: 0.115 },
    { x: 1.80, y: -0.02, z: -0.30, chord: 3.30, thick: 0.11 },
    { x: 3.40, y: 0.10, z: 0.15, chord: 2.60, thick: 0.12 },
    { x: 5.10, y: 0.26, z: 0.75, chord: 1.85, thick: 0.105 },
    { x: 6.00, y: 0.46, z: 1.15, chord: 1.35, thick: 0.10 },
    { x: 6.35, y: 1.00, z: 1.35, chord: 1.00, thick: 0.095 },
    { x: 6.45, y: 1.55, z: 1.45, chord: 0.62, thick: 0.09 }
  ];
  const wingR = new THREE.Mesh(wingPanel(wingStations), skin);
  wingR.castShadow = true; wingR.receiveShadow = true;
  root.add(wingR);
  const wingL = wingR.clone();
  wingL.scale.x = -1;
  root.add(wingL);

  // ailerons: hinged panels on the outer trailing edge, they move with roll
  const aileronGeo = new THREE.BoxGeometry(2.30, 0.07, 0.40);
  const aileronRRoot = new THREE.Group();
  aileronRRoot.position.set(4.35, 0.18, 3.02);          // hinge line
  const aileronR = new THREE.Mesh(aileronGeo, skin);
  aileronR.position.set(0, 0, 0.20);
  aileronR.castShadow = true;
  aileronRRoot.add(aileronR);
  root.add(aileronRRoot);
  const aileronLRoot = aileronRRoot.clone();
  aileronLRoot.scale.x = -1;
  root.add(aileronLRoot);

  // flaps: inboard trailing edge, fixed in flight
  const flapGeo = new THREE.BoxGeometry(1.95, 0.065, 0.46);
  for (const s of [1, -1]){
    const flap = new THREE.Mesh(flapGeo, skin);
    flap.position.set(s * 2.10, 0.02, 3.30);
    flap.castShadow = true;
    root.add(flap);
  }

  // ---- horizontal stabilisers + elevators ---------------------------------
  const stabStations = [
    { x: 0.20, y: 0.02, z: 4.55, chord: 1.65, thick: 0.16 },
    { x: 1.20, y: 0.08, z: 4.80, chord: 1.25, thick: 0.14 },
    { x: 2.20, y: 0.13, z: 5.10, chord: 0.80, thick: 0.12 }
  ];
  const stabR = new THREE.Mesh(wingPanel(stabStations, 10), skin);
  stabR.castShadow = true;
  root.add(stabR);
  const stabL = stabR.clone(); stabL.scale.x = -1; root.add(stabL);

  const elevatorRRoot = new THREE.Group();
  elevatorRRoot.position.set(1.15, 0.11, 5.95);
  const elevatorR = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.055, 0.30), skin);
  elevatorR.position.set(0, 0, 0.15);
  elevatorR.castShadow = true;
  elevatorRRoot.add(elevatorR);
  root.add(elevatorRRoot);
  const elevatorLRoot = elevatorRRoot.clone();
  elevatorLRoot.scale.x = -1;
  root.add(elevatorLRoot);

  // ---- fin + rudder: same aerofoil loft, stood up on its edge -------------
  const finStations = [
    { x: 0.00, y: 0, z: 4.20, chord: 2.30, thick: 0.17 },
    { x: 0.85, y: 0, z: 4.50, chord: 1.60, thick: 0.15 },
    { x: 1.55, y: 0, z: 4.80, chord: 0.95, thick: 0.13 },
    { x: 1.80, y: 0, z: 5.00, chord: 0.55, thick: 0.11 }
  ];
  const finGeo = wingPanel(finStations, 10);
  finGeo.rotateZ(Math.PI / 2);                          // span becomes vertical
  const fin = new THREE.Mesh(finGeo, skin);
  fin.position.set(0.0, 0.34, 0);
  fin.castShadow = true;
  root.add(fin);

  const rudderRoot = new THREE.Group();
  rudderRoot.position.set(0, 0.34, 6.60);
  const rudderGeo = wingPanel([
    { x: 0.00, y: 0, z: 0, chord: 0.55, thick: 0.10 },
    { x: 1.15, y: 0, z: 0, chord: 0.45, thick: 0.09 },
    { x: 1.95, y: 0, z: 0, chord: 0.30, thick: 0.08 }
  ], 8);
  rudderGeo.rotateZ(Math.PI / 2);
  const rudder = new THREE.Mesh(rudderGeo, skin);
  rudder.castShadow = true;
  rudderRoot.add(rudder);
  root.add(rudderRoot);

  // fin leading-edge stripe instead of a slab
  const finStripe = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.09, 1.9), accent);
  finStripe.position.set(0, 1.05, 4.62);
  finStripe.rotation.x = -0.42;
  root.add(finStripe);

  // ---- wing root fairing: the wing blends into the body instead of meeting it
  for (const s of [1, -1]){
    const fairing = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), skin);
    fairing.scale.set(1.55, 0.46, 3.05);
    fairing.position.set(s * 0.72, -0.10, 0.85);
    fairing.castShadow = true;
    root.add(fairing);
  }

  // ---- dorsal fillet from the spine into the fin --------------------------
  const fillet = new THREE.Mesh(loft([
    { z: 2.40, w: 0.30, h: 0.02, y: 0.72, p: 1.4 },
    { z: 3.40, w: 0.28, h: 0.16, y: 0.86, p: 1.3 },
    { z: 4.30, w: 0.24, h: 0.34, y: 0.96, p: 1.2 },
    { z: 5.10, w: 0.18, h: 0.46, y: 1.00, p: 1.1 },
    { z: 5.60, w: 0.12, h: 0.40, y: 1.00, p: 1.1 }
  ], 16), skin);
  fillet.castShadow = true;
  root.add(fillet);

  // ---- panel gaps at every hinge line ------------------------------------
  const gapMat = new THREE.MeshStandardMaterial({ color: 0x2a2f34, metalness: 0.3, roughness: 0.7 });
  const gapAil = new THREE.Mesh(new THREE.BoxGeometry(2.32, 0.055, 0.05), gapMat);
  gapAil.position.set(4.35, 0.17, 2.99);
  const gapAilL = gapAil.clone(); gapAilL.position.x = -4.35;
  const gapEl = new THREE.Mesh(new THREE.BoxGeometry(1.97, 0.05, 0.045), gapMat);
  gapEl.position.set(1.15, 0.10, 5.93);
  const gapElL = gapEl.clone(); gapElL.position.x = -1.15;
  const gapRud = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.9, 0.045), gapMat);
  gapRud.position.set(0, 1.25, 6.58);
  const gapFlap = new THREE.Mesh(new THREE.BoxGeometry(1.97, 0.05, 0.045), gapMat);
  gapFlap.position.set(2.10, 0.01, 3.06);
  const gapFlapL = gapFlap.clone(); gapFlapL.position.x = -2.10;
  root.add(gapAil, gapAilL, gapEl, gapElL, gapRud, gapFlap, gapFlapL);

  // ---- canopy: glass with a bright highlight along the top edge -----------
  const glint = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.02, 1.15),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 })
  );
  glint.position.set(0.30, 0.95, -2.15);
  glint.rotation.z = -0.10;
  root.add(glint);

  // ---- engine nacelles: intake lip, cowl, exhaust -------------------------
  const nacelles = [];
  for (const s of [1, -1]){
    const nac = new THREE.Mesh(loft([
      { z: -1.95, w: 0.34, h: 0.34, p: 1 },
      { z: -1.70, w: 0.47, h: 0.47, p: 1 },
      { z: -1.20, w: 0.53, h: 0.53, p: 1 },
      { z: 0.10, w: 0.52, h: 0.52, p: 1 },
      { z: 0.85, w: 0.44, h: 0.44, p: 1 },
      { z: 1.25, w: 0.36, h: 0.36, p: 1 }
    ], 20), skin);
    nac.position.set(s * 2.05, -0.44, 0.55);
    nac.castShadow = true;
    root.add(nac);
    nacelles.push(nac);

    const lip = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.055, 8, 22), dark);
    lip.position.set(s * 2.05, -0.44, -1.40);
    root.add(lip);

    const intake = new THREE.Mesh(new THREE.CircleGeometry(0.31, 20), dark);
    intake.position.set(s * 2.05, -0.44, -1.37);
    intake.rotation.y = Math.PI;
    root.add(intake);

    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.34, 0.34, 20, 1, true), dark);
    nozzle.rotation.x = Math.PI / 2;
    nozzle.position.set(s * 2.05, -0.44, 1.80);
    root.add(nozzle);

    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.30, 1.5), skin);
    pylon.position.set(s * 2.05, -0.20, 0.55);
    pylon.castShadow = true;
    root.add(pylon);
  }

  // ---- gear doors (closed in flight) --------------------------------------
  for (const s of [1, -1]){
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 1.15), dark);
    door.position.set(s * 0.34, -0.80, 0.55);
    root.add(door);
  }
  const noseDoor = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.05, 0.9), dark);
  noseDoor.position.set(0, -0.52, -3.5);
  root.add(noseDoor);

  // ---- lights -------------------------------------------------------------
  const redMat = new THREE.MeshBasicMaterial({ color: 0xff3b2f });
  const greenMat = new THREE.MeshBasicMaterial({ color: 0x35ff7a });
  const whiteMat = new THREE.MeshBasicMaterial({ color: 0xfff3d8 });
  const lRed = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6), redMat);
  lRed.position.set(-6.45, 0.5, 1.42);
  const lGreen = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6), greenMat);
  lGreen.position.set(6.45, 0.5, 1.42);
  const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), whiteMat);
  strobe.position.set(0, 0.95, 6.35);
  root.add(lRed, lGreen, strobe);

  // ---- afterburner --------------------------------------------------------
  const flameMat = new THREE.MeshBasicMaterial({ color: 0xffb066, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });
  const flame = new THREE.Group();
  for (const s of [1, -1]){
    const f = new THREE.Mesh(new THREE.ConeGeometry(0.3, 2.1, 12, 1, true), flameMat);
    f.rotation.x = -Math.PI / 2;
    f.position.set(s * 2.05, -0.44, 2.60);
    flame.add(f);
    const core = new THREE.Mesh(new THREE.CircleGeometry(0.27, 14), new THREE.MeshBasicMaterial({ color: 0xfff0c0 }));
    core.position.set(s * 2.05, -0.44, 1.86);
    flame.add(core);
  }
  root.add(flame);

  parts.flame = flame;
  parts.flameMat = flameMat;
  parts.aileronR = aileronRRoot;
  parts.aileronL = aileronLRoot;
  parts.elevatorR = elevatorRRoot;
  parts.elevatorL = elevatorLRoot;
  parts.rudder = rudderRoot;
  parts.materials = { skin, fuselageSkin, accent, dark, glass };
  return parts;
}
