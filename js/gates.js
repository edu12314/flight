import * as THREE from 'three';
import { heightAt, valleyCenter } from './terrain.js';

const RING_R = 26;

export class GateField {
  constructor(scene, count = 9){
    this.scene = scene;
    this.gates = [];
    this.group = new THREE.Group();
    scene.add(this.group);

    const ringGeo = new THREE.TorusGeometry(RING_R, 0.85, 8, 44);
    const glowGeo = new THREE.TorusGeometry(RING_R, 2.6, 6, 44);
    for (let i = 0; i < count; i++){
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffb35c, emissive: 0xff8a2e, emissiveIntensity: 2.4,
        metalness: 0.6, roughness: 0.35
      });
      const glowMat = new THREE.MeshBasicMaterial({
        color: 0xffa244, transparent: true, opacity: 0.16,
        blending: THREE.AdditiveBlending, depthWrite: false
      });
      const g = new THREE.Group();
      const ring = new THREE.Mesh(ringGeo, mat);
      const glow = new THREE.Mesh(glowGeo, glowMat);
      g.add(ring, glow);
      this.group.add(g);
      this.gates.push({ group: g, mat, glowMat, ring, passed: false, missed: false, prevSide: 0, index: i });
    }
    this.passed = 0;
    this.nextIndex = 0;
  }

  place(gate, z){
    const cx = valleyCenter(z);
    const floor = heightAt(cx, z);
    const y = floor + 58 + Math.sin(z * 0.003) * 26 + Math.random() * 16;
    gate.group.position.set(cx + Math.sin(z * 0.004) * 60, y, z);
    gate.group.rotation.set(0, Math.sin(z * 0.002) * 0.25, 0);
    gate.passed = false;
    gate.missed = false;
    gate.prevSide = 0;
    gate.mat.emissiveIntensity = 2.4;
    gate.glowMat.opacity = 0.16;
  }

  reset(planeZ){
    this.passed = 0;
    this.nextIndex = 0;
    const start = planeZ - 420;
    this.gates.forEach((g, i) => this.place(g, start - i * 460));
  }

  // returns number of gates newly passed this frame
  update(planePos, planeZ){
    let gained = 0;
    for (const g of this.gates){
      const gp = g.group.position;
      const side = planePos.z - gp.z;      // >0 means gate is ahead (plane flies -Z)
      const radial = Math.hypot(planePos.x - gp.x, planePos.y - gp.y);
      if (!g.passed && !g.missed && g.prevSide < 0 && side >= 0){
        if (radial < RING_R + 4){
          g.passed = true; this.passed++; gained++;
          g.mat.emissiveIntensity = 6;
          g.glowMat.opacity = 0.5;
        } else {
          g.missed = true;
          g.mat.emissiveIntensity = 0.4;
          g.glowMat.opacity = 0.05;
        }
      }
      g.prevSide = side;

      // recycle far behind
      if (gp.z - planeZ > 900){
        let minZ = Infinity;
        for (const o of this.gates) minZ = Math.min(minZ, o.group.position.z);
        this.place(g, minZ - 460);
      }
      // gentle pulse on the next gate
      if (!g.passed && !g.missed){
        const pulse = 2.2 + Math.sin(performance.now() * 0.003 + g.index) * 0.8;
        g.mat.emissiveIntensity = pulse;
      }
    }
    return gained;
  }

  // nearest gate ahead, for the HUD indicator
  nearest(planePos){
    let best = null, bestD = Infinity;
    for (const g of this.gates){
      if (g.passed || g.missed) continue;
      const d = g.group.position.distanceTo(planePos);
      if (d < bestD){ bestD = d; best = g; }
    }
    return best ? { gate: best, dist: bestD } : null;
  }
}
