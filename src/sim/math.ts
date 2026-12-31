// Minimal vector/quaternion math for the sim. Kept free of Three.js so the
// same code can run on a server to verify replays.
//
// World frame: x = right of runway centreline, y = up, z = toward the approach
// (the aircraft lands travelling toward -z).
// Body frame:  x = right wing, y = up, z = tail (nose points along -z).

export class V3 {
  x: number
  y: number
  z: number
  constructor(x = 0, y = 0, z = 0) {
    this.x = x
    this.y = y
    this.z = z
  }
  set(x: number, y: number, z: number) {
    this.x = x
    this.y = y
    this.z = z
    return this
  }
  copy(v: V3) {
    return this.set(v.x, v.y, v.z)
  }
  clone() {
    return new V3(this.x, this.y, this.z)
  }
  add(v: V3) {
    this.x += v.x
    this.y += v.y
    this.z += v.z
    return this
  }
  sub(v: V3) {
    this.x -= v.x
    this.y -= v.y
    this.z -= v.z
    return this
  }
  scale(s: number) {
    this.x *= s
    this.y *= s
    this.z *= s
    return this
  }
  addScaled(v: V3, s: number) {
    this.x += v.x * s
    this.y += v.y * s
    this.z += v.z * s
    return this
  }
  dot(v: V3) {
    return this.x * v.x + this.y * v.y + this.z * v.z
  }
  len() {
    return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z)
  }
  normalize() {
    const l = this.len()
    if (l > 1e-12) this.scale(1 / l)
    return this
  }
}

export function cross(a: V3, b: V3, out = new V3()) {
  return out.set(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)
}

export class Quat {
  w: number
  x: number
  y: number
  z: number
  constructor(w = 1, x = 0, y = 0, z = 0) {
    this.w = w
    this.x = x
    this.y = y
    this.z = z
  }
  copy(q: Quat) {
    this.w = q.w
    this.x = q.x
    this.y = q.y
    this.z = q.z
    return this
  }
  clone() {
    return new Quat(this.w, this.x, this.y, this.z)
  }
  /** Body -> world. */
  rotate(v: V3, out = new V3()) {
    const { w, x, y, z } = this
    const tx = 2 * (y * v.z - z * v.y)
    const ty = 2 * (z * v.x - x * v.z)
    const tz = 2 * (x * v.y - y * v.x)
    return out.set(
      v.x + w * tx + (y * tz - z * ty),
      v.y + w * ty + (z * tx - x * tz),
      v.z + w * tz + (x * ty - y * tx),
    )
  }
  /** World -> body. */
  invRotate(v: V3, out = new V3()) {
    const w = this.w
    const x = -this.x
    const y = -this.y
    const z = -this.z
    const tx = 2 * (y * v.z - z * v.y)
    const ty = 2 * (z * v.x - x * v.z)
    const tz = 2 * (x * v.y - y * v.x)
    return out.set(
      v.x + w * tx + (y * tz - z * ty),
      v.y + w * ty + (z * tx - x * tz),
      v.z + w * tz + (x * ty - y * tx),
    )
  }
  multiply(b: Quat) {
    const a = this
    return new Quat(
      a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
      a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
      a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
      a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    )
  }
  normalize() {
    const l = Math.sqrt(this.w * this.w + this.x * this.x + this.y * this.y + this.z * this.z)
    this.w /= l
    this.x /= l
    this.y /= l
    this.z /= l
    return this
  }
  /** Integrate body angular velocity `om` (rad/s) over dt. */
  integrate(om: V3, dt: number) {
    const { w, x, y, z } = this
    const h = 0.5 * dt
    this.w = w + h * (-x * om.x - y * om.y - z * om.z)
    this.x = x + h * (w * om.x + y * om.z - z * om.y)
    this.y = y + h * (w * om.y + z * om.x - x * om.z)
    this.z = z + h * (w * om.z + x * om.y - y * om.x)
    return this.normalize()
  }
  static axisAngle(ax: number, ay: number, az: number, angle: number) {
    const s = Math.sin(angle / 2)
    return new Quat(Math.cos(angle / 2), ax * s, ay * s, az * s)
  }
  /** yaw: nose right +, pitch: nose up +, roll: right wing down +. Radians. */
  static fromYawPitchRoll(yaw: number, pitch: number, roll: number) {
    return Quat.axisAngle(0, 1, 0, -yaw)
      .multiply(Quat.axisAngle(1, 0, 0, pitch))
      .multiply(Quat.axisAngle(0, 0, 1, -roll))
  }
}

const FWD = new V3(0, 0, -1)
const UP = new V3(0, 1, 0)
const RIGHT = new V3(1, 0, 0)
const _f = new V3()
const _u = new V3()
const _r = new V3()

/** Euler angles (rad): yaw relative to the runway axis (right +), pitch (up +), roll (right wing down +). */
export function attitude(q: Quat) {
  q.rotate(FWD, _f)
  q.rotate(UP, _u)
  q.rotate(RIGHT, _r)
  return {
    yaw: Math.atan2(_f.x, -_f.z),
    pitch: Math.asin(Math.max(-1, Math.min(1, _f.y))),
    roll: Math.atan2(-_r.y, _u.y),
  }
}
