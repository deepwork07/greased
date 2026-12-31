/** Small deterministic PRNG (mulberry32) so a seed + input replay reproduces a flight exactly. */
export class Rng {
  private s: number
  private spare: number | null = null
  constructor(seed: number) {
    this.s = seed >>> 0
  }
  next() {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  range(a: number, b: number) {
    return a + (b - a) * this.next()
  }
  /** Standard normal via Box-Muller. */
  gauss() {
    if (this.spare !== null) {
      const v = this.spare
      this.spare = null
      return v
    }
    const u = Math.max(1e-12, this.next())
    const v = this.next()
    const m = Math.sqrt(-2 * Math.log(u))
    this.spare = m * Math.sin(2 * Math.PI * v)
    return m * Math.cos(2 * Math.PI * v)
  }
}
