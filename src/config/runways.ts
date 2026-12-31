export type SurfaceCondition = 'dry' | 'wet' | 'icy'

export interface SurfaceFriction {
  /** Best braking friction the surface allows. */
  brakeMu: number
  /** Tyre side-force friction. */
  latMu: number
  rollMu: number
}

export const SURFACES: Record<SurfaceCondition, SurfaceFriction> = {
  dry: { brakeMu: 0.55, latMu: 0.7, rollMu: 0.015 },
  wet: { brakeMu: 0.3, latMu: 0.45, rollMu: 0.018 },
  icy: { brakeMu: 0.08, latMu: 0.12, rollMu: 0.015 },
}

export const GRASS: SurfaceFriction = { brakeMu: 0.25, latMu: 0.4, rollMu: 0.09 }

export interface RunwayDef {
  id: string
  /** Magnetic heading flown when landing on it. */
  headingDeg: number
  designator: string
  oppositeDesignator: string
  length: number
  width: number
  /** Paved shoulder each side. */
  shoulder: number
  elevationM: number
  surface: SurfaceCondition
  glideslopeDeg: number
  /** Glideslope origin / PAPI distance past the threshold. */
  glideslopeOriginM: number
  aimPointM: number
  /** Touchdown zone (scoring), metres past the threshold. */
  tdzStartM: number
  tdzEndM: number
}

/**
 * Runway geometry in world space: the landing threshold is at z = 0, the
 * runway runs toward -z to z = -length, centreline at x = 0.
 */
export const MAIN_RUNWAY: RunwayDef = {
  id: 'rwy27',
  headingDeg: 270,
  designator: '27',
  oppositeDesignator: '09',
  length: 3200,
  width: 45,
  shoulder: 7.5,
  elevationM: 0,
  surface: 'dry',
  glideslopeDeg: 3,
  glideslopeOriginM: 300,
  aimPointM: 400,
  tdzStartM: 150,
  tdzEndM: 900,
}

export function isPaved(rwy: RunwayDef, x: number, z: number) {
  return Math.abs(x) <= rwy.width / 2 + rwy.shoulder && z <= 60 && z >= -rwy.length - 60
}
