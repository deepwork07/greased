import * as THREE from 'three'
import type { DerivedAircraft } from '../sim/derive'

export type ViewMode = 'chase' | 'cockpit'

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera
  mode: ViewMode = 'chase'
  /** Dev only: orbit the chase camera around the aircraft (degrees from behind). */
  orbitDeg: number | null = null
  private pos = new THREE.Vector3()
  private yaw = 0
  private initialised = false
  private shakeAmp = 0
  private shakeT = 0
  private cockpitFrame: THREE.Group
  private tmp = new THREE.Vector3()
  private tmpQ = new THREE.Quaternion()
  readonly eyeWorld = new THREE.Vector3()

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(55, aspect, 0.5, 60000)
    this.cockpitFrame = this.buildCockpitFrame()
    this.camera.add(this.cockpitFrame)
    this.setAspect(aspect)
  }

  /** Minimal glare-shield and window posts so the cockpit view reads as one. */
  private buildCockpitFrame() {
    const g = new THREE.Group()
    const mat = new THREE.MeshBasicMaterial({ color: 0x15181c })
    const shield = new THREE.Mesh(new THREE.BoxGeometry(4, 0.5, 0.8), mat)
    shield.position.set(0, -0.78, -1.15)
    g.add(shield)
    const panel = new THREE.Mesh(new THREE.BoxGeometry(4, 1.2, 0.2), new THREE.MeshBasicMaterial({ color: 0x23272d }))
    panel.position.set(0, -1.32, -1.3)
    g.add(panel)
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.09, 2.2, 0.09), mat)
      post.position.set(s * 0.98, 0.15, -1.2)
      post.rotation.z = s * 0.22
      g.add(post)
    }
    const top = new THREE.Mesh(new THREE.BoxGeometry(4, 0.5, 0.6), mat)
    top.position.set(0, 0.86, -1.1)
    g.add(top)
    g.visible = false
    return g
  }

  setMode(m: ViewMode) {
    this.mode = m
    this.camera.near = m === 'cockpit' ? 0.3 : 0.5
    this.setAspect(this.camera.aspect)
  }

  /** Landscape uses a fixed vertical FOV; on a tall (portrait) screen the FOV widens so the
   *  aircraft and runway still fit across the narrow width. */
  setAspect(aspect: number) {
    const base = this.mode === 'cockpit' ? 62 : 55
    const minHFov = this.mode === 'cockpit' ? 64 : 58
    const vFromH = (2 * Math.atan(Math.tan((minHFov * Math.PI) / 360) / aspect) * 180) / Math.PI
    this.camera.aspect = aspect
    this.camera.fov = Math.min(100, Math.max(base, vFromH))
    // The cockpit frame would fill most of a tall screen, so portrait shows the clean view.
    this.cockpitFrame.visible = this.mode === 'cockpit' && aspect >= 0.9
    // Portrait chase view: lift the picture so the aircraft sits above the thumb controls.
    if (aspect < 0.9 && this.mode === 'chase') this.camera.setViewOffset(1000, 1000 / aspect, 0, (1000 / aspect) * 0.1, 1000, 1000 / aspect)
    else this.camera.clearViewOffset()
    this.camera.updateProjectionMatrix()
  }

  reset() {
    this.initialised = false
    this.shakeAmp = 0
  }

  shake(amount: number) {
    this.shakeAmp = Math.min(1.5, this.shakeAmp + amount)
  }

  update(dt: number, acPos: THREE.Vector3, acQuat: THREE.Quaternion, d: DerivedAircraft, rumble: number) {
    const cam = this.camera
    this.shakeT += dt
    this.shakeAmp *= Math.exp(-dt * 3.5)
    const amp = this.shakeAmp + rumble
    const sx = (Math.sin(this.shakeT * 37.1) + Math.sin(this.shakeT * 23.7)) * 0.5 * amp
    const sy = (Math.sin(this.shakeT * 41.3) + Math.sin(this.shakeT * 29.9)) * 0.5 * amp

    if (this.mode === 'cockpit') {
      this.tmp.set(d.eyePos.x, d.eyePos.y, d.eyePos.z).applyQuaternion(acQuat)
      cam.position.copy(acPos).add(this.tmp)
      this.tmpQ.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.07 + sy * 0.004)
      cam.quaternion.copy(acQuat).multiply(this.tmpQ)
      cam.position.y += sy * 0.03
      this.eyeWorld.copy(cam.position)
      return
    }

    // Chase: follows heading only (no roll), smoothed.
    const fwd = this.tmp.set(0, 0, -1).applyQuaternion(acQuat)
    const targetYaw = Math.atan2(fwd.x, -fwd.z)
    if (!this.initialised) {
      this.yaw = targetYaw
    } else {
      let dy = targetYaw - this.yaw
      dy = Math.atan2(Math.sin(dy), Math.cos(dy))
      this.yaw += dy * (1 - Math.exp(-dt * 2.2))
    }
    const L = d.cfg.length
    const dist = L * 1.0 + 16
    const height = L * 0.3 + 6
    const desired = new THREE.Vector3(Math.sin(this.yaw) * -dist, height, Math.cos(this.yaw) * dist).add(acPos)
    desired.y = Math.max(desired.y, 2)
    if (!this.initialised) {
      this.pos.copy(desired)
      this.initialised = true
    } else this.pos.lerp(desired, 1 - Math.exp(-dt * 6))
    cam.position.copy(this.pos)
    cam.position.x += sx * 0.25
    cam.position.y += sy * 0.25
    // Look well ahead so the aircraft sits low in the frame and the runway shows above it.
    const look = new THREE.Vector3(Math.sin(this.yaw) * L * 2.2, -L * 0.02, -Math.cos(this.yaw) * L * 2.2).add(acPos)
    if (this.orbitDeg !== null) {
      const a = this.yaw + (this.orbitDeg * Math.PI) / 180
      cam.position.set(Math.sin(a) * -L * 0.75, L * 0.06, Math.cos(a) * L * 0.75).add(acPos)
      look.copy(acPos)
    }
    cam.lookAt(look)
    this.eyeWorld.set(d.eyePos.x, d.eyePos.y, d.eyePos.z).applyQuaternion(acQuat).add(acPos)
  }
}
