import * as THREE from 'three';
import { heightAt } from './terrain.js';
import { buildAircraft } from './aircraft.js';

function panelNormal(){
  const S = 512, c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#8080ff';
  ctx.fillRect(0, 0, S, S);
  // panel lines: grooves rendered as gentle normal perturbation
  ctx.strokeStyle = 'rgba(96,96,255,1)';
  for (let i = 0; i <= 8; i++){
    const y = (i / 8) * S;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, y + 1); ctx.lineTo(S, y + 1); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, y - 1); ctx.lineTo(S, y - 1); ctx.stroke();
  }
  for (let i = 0; i <= 5; i++){
    const x = (i / 5) * S;
    ctx.beginPath(); ctx.moveTo(x + 1, 0); ctx.lineTo(x + 1, S); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - 1, 0); ctx.lineTo(x - 1, S); ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

export class Plane {
  constructor(scene){
    this.root = new THREE.Group();
    scene.add(this.root);

    const parts = buildAircraft();
    this.parts = parts;
    this.root = parts.root;
    scene.add(this.root);
    this.flame = parts.flame;
    this.flameMat = parts.flameMat;
    this.skin = parts.materials.skin;

    // ------------------------------------------------------------ flight state
    this.pos = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.speed = 70;
    this.throttle = 0.6;
    this.alive = true;
    this.pitchRate = 0;
    this.rollRate = 0;
    this.upSmoothed = new THREE.Vector3(0, 1, 0);
    this.forward = new THREE.Vector3(0, 0, -1);
    this.tmpQ = new THREE.Quaternion();
    this.tmpV = new THREE.Vector3();
    this.rollAngle = 0;
    this.distance = 0;
  }

  reset(z = 0){
    this.pos.set(0, 150, z);
    this.quat.identity();
    this.speed = 78;
    this.throttle = 0.65;
    this.alive = true;
    this.pitchRate = 0;
    this.rollRate = 0;
    this.rollAngle = 0;
    this.distance = 0;
    this.upSmoothed.set(0, 1, 0);
    this.sync();
  }

  sync(){
    this.root.position.copy(this.pos);
    this.root.quaternion.copy(this.quat);
    this.forward.set(0, 0, -1).applyQuaternion(this.quat);
  }

  // input: pitch (+1 pull up / climb), roll (+1 roll right), throttle 0..1
  update(dt, input){
    if (!this.alive) return;

    this.throttle += (input.throttle - this.throttle) * Math.min(1, dt * 6);
    const targetPitch = input.pitch * 1.15;
    const targetRoll = -input.roll * 2.35;
    const k = Math.min(1, dt * 5.5);
    this.pitchRate += (targetPitch - this.pitchRate) * k;
    this.rollRate += (targetRoll - this.rollRate) * k;

    // local pitch / roll
    this.tmpQ.setFromAxisAngle(new THREE.Vector3(1, 0, 0), this.pitchRate * dt);
    this.quat.multiply(this.tmpQ);
    this.tmpQ.setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.rollRate * dt);
    this.quat.multiply(this.tmpQ);

    // coordinated turn: bank drives yaw
    const up = this.tmpV.set(0, 1, 0).applyQuaternion(this.quat);
    this.upSmoothed.lerp(up, Math.min(1, dt * 4)).normalize();
    this.rollAngle = Math.asin(THREE.MathUtils.clamp(up.x, -1, 1));
    const turn = -up.x * 0.95;
    this.tmpQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn * dt);
    this.quat.premultiply(this.tmpQ);

    // speed follows throttle with a little gravity trading
    const targetSpeed = 46 + this.throttle * 96;
    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * 0.9);
    const forwardY = this.forward.y;
    this.speed -= forwardY * 26 * dt;      // diving gains speed, climbing bleeds it
    this.speed = THREE.MathUtils.clamp(this.speed, 32, 190);

    // slight stall nose drop at low speed
    if (this.speed < 44){
      this.tmpQ.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.9 * dt);
      this.quat.multiply(this.tmpQ);
    }

    this.quat.normalize();
    this.forward.set(0, 0, -1).applyQuaternion(this.quat);
    this.pos.addScaledVector(this.forward, this.speed * dt);
    this.distance += this.speed * dt;

    // soft ceiling
    if (this.pos.y > 1400){
      this.pos.y = 1400;
      this.tmpQ.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -1.2 * dt);
      this.quat.multiply(this.tmpQ);
    }

    // afterburner visual
    const thr = this.throttle;
    this.flame.scale.set(1, 1, 0.5 + thr * 1.0);
    this.flameMat.opacity = 0.22 + thr * 0.5;

    // control surfaces follow the stick: ailerons opposite, elevators together, rudder with the bank
    const p = this.parts;
    if (p){
      const rollIn = THREE.MathUtils.clamp(this.rollRate / 2.35, -1, 1);
      const pitchIn = THREE.MathUtils.clamp(this.pitchRate / 1.15, -1, 1);
      const yawIn = THREE.MathUtils.clamp(-this.upSmoothed.x, -1, 1);
      p.aileronR.rotation.x = -rollIn * 0.38;
      p.aileronL.rotation.x = rollIn * 0.38;
      p.elevatorR.rotation.x = pitchIn * 0.30;
      p.elevatorL.rotation.x = pitchIn * 0.30;
      p.rudder.rotation.y = -yawIn * 0.34;
    }

    this.sync();
  }

  // returns true if it hit the ground this frame
  checkGround(){
    if (!this.alive) return false;
    const h = heightAt(this.pos.x, this.pos.z);
    if (this.pos.y - 1.1 < h){
      this.alive = false;
      this.pos.y = h + 1.1;
      this.sync();
      return true;
    }
    return false;
  }

  altitude(){
    return this.pos.y - heightAt(this.pos.x, this.pos.z);
  }

  speedKt(){
    return this.speed * 1.944;
  }
}
