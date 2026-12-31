export const G = 9.80665
export const KT = 0.514444 // m/s per knot
export const FT = 0.3048 // m per foot
export const FPM = 0.00508 // m/s per ft/min
export const DEG = Math.PI / 180
export const RAD = 180 / Math.PI
export const SIM_HZ = 120
export const DT = 1 / SIM_HZ
export const RHO0 = 1.225

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** Move `v` toward `target` by at most `step`. */
export const approach = (v: number, target: number, step: number) =>
  v < target ? Math.min(v + step, target) : Math.max(v - step, target)
