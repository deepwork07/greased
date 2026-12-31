// ─────────────────────────────────────────────────────────────────────────────
// GREASED aircraft data. ALL per-aircraft numbers live in this file.
//
// Geometry, mass, thrust and speeds use published manufacturer / type-
// certificate figures (rounded). Aerodynamic derivatives and handling values
// are typical transport-category numbers tuned so that each type trims at its
// published approach speed and rotates near its published VR.
// No liveries, no logos: these are generic, unbranded models.
// ─────────────────────────────────────────────────────────────────────────────

export type AircraftId = 'b777' // phase 4 adds: b748, a388, a20n, b738

export interface FlapDetent {
  label: string
  /** Lift coefficient added at zero body angle of attack. */
  dCL0: number
  /** Fraction of landing-flap CLmax available in this setting. */
  clmaxRatio: number
  /** Profile drag added. */
  dCD: number
  /** Placard (max extended) speed, kt. */
  maxSpeedKt: number
}

export interface AircraftConfig {
  id: AircraftId
  name: string
  description: string

  // ── Geometry (m, m², deg) ──
  length: number
  span: number
  height: number
  fuselageDiameter: number
  wingArea: number
  /** Mean aerodynamic chord used for pitch coefficients. */
  mac: number
  /** Quarter-chord sweep. */
  sweepDeg: number
  dihedralDeg: number
  /** Wing chord at the fuselage centreline and at the tip. */
  rootChord: number
  tipChord: number
  /** Distance from the nose to the centre of gravity. */
  cgFromNose: number
  /** Centre-of-gravity height above the ground, on the gear at rest. */
  cgHeight: number
  wheelbase: number
  mainGearTrack: number
  /** How far the main gear sits behind the CG. */
  cgToMainGear: number
  /** Pitch angle (main gear on the ground) at which the tail touches. */
  tailStrikePitchDeg: number
  /** Distance from CG back to the lowest aft-fuselage point. */
  tailStrikeArm: number

  // ── Mass (kg) ──
  oew: number
  mtow: number
  mlw: number
  defaultLandingMass: number
  defaultTakeoffMass: number

  // ── Engines ──
  engineName: string
  engineCount: number
  /** Static sea-level thrust per engine, N. */
  thrustPerEngine: number
  /** Lateral position of each engine (m, right +). */
  engineX: number[]
  nacelleDiameter: number
  nacelleLength: number
  engineGroundClearance: number
  /** Seconds from flight idle to ~95% thrust. */
  spoolUpTime: number
  spoolDownTime: number
  idleThrustFrac: number
  /** Max reverse thrust as a fraction of forward max. */
  reverseThrustFrac: number

  // ── Speeds (kt) ──
  /** 1-g stall, landing flaps, at MLW. Sets CLmax. */
  stallSpeedLandingKt: number
  /** Final approach speed (Vref + 5) at MLW. */
  approachSpeedKt: number
  /** Typical V-speeds at MTOW with takeoff flaps. */
  v1Kt: number
  vrKt: number
  v2Kt: number

  flaps: FlapDetent[]
  landingFlapIndex: number
  takeoffFlapIndex: number
  /** Seconds for the flaps to travel one detent. */
  flapTimePerDetent: number

  aero: {
    CL0: number
    CLa: number
    CD0: number
    oswald: number
    CDgear: number
    CDspoiler: number
    dCLspoiler: number
    groundEffectLift: number
    Cm0: number
    Cma: number
    Cmq: number
    Cmde: number
    CmFlap: number
    Clb: number
    Clp: number
    Clr: number
    Clda: number
    Cldr: number
    Cnb: number
    Cnr: number
    Cndr: number
    Cnp: number
    CYb: number
    CYdr: number
  }

  handling: {
    /** Pitch rate at full stick, deg/s. */
    maxPitchRateDeg: number
    /** Time constant of the pitch response, s. Larger = heavier feel. */
    pitchTau: number
    maxRollRateDeg: number
    rollTau: number
    /** Non-dimensional radii of gyration (roll, pitch, yaw). */
    radiusRoll: number
    radiusPitch: number
    radiusYaw: number
  }

  gear: {
    transitTime: number
    mainStaticCompression: number
    noseStaticCompression: number
    mainStroke: number
    noseStroke: number
    dampingRatio: number
    /** Rebound damping multiplier (oleo metering). */
    reboundFactor: number
    /** Best brake friction coefficient with anti-skid. */
    maxBrakeMu: number
    /** Nose-wheel steering from the rudder pedals at speed / at taxi speed. */
    pedalSteerDeg: number
    lowSpeedSteerDeg: number
    /** Sink rate at which the landing is logged as hard / gear fails. */
    hardLandingFpm: number
    crashSinkFpm: number
  }

  sound: {
    /** Fan blade-pass base frequency at idle, Hz. */
    fanHz: number
    /** Compressor whine, Hz at idle. */
    whineHz: number
    /** Low-frequency roar loudness, 0..1. */
    roar: number
  }
}

export const B777_300ER: AircraftConfig = {
  id: 'b777',
  name: 'D777',
  description: 'Long-range twin. Big GE90 fans, long body: watch the tail on the flare.',

  length: 73.86,
  span: 64.8,
  height: 18.5,
  fuselageDiameter: 6.19,
  wingArea: 436.8,
  mac: 7.4,
  sweepDeg: 31.6,
  dihedralDeg: 6,
  rootChord: 11.5,
  tipChord: 2.0,
  cgFromNose: 34,
  cgHeight: 5.3,
  wheelbase: 31.22,
  mainGearTrack: 10.97,
  cgToMainGear: 1.9,
  tailStrikePitchDeg: 8.6,
  tailStrikeArm: 28,

  oew: 167_829,
  mtow: 351_534,
  mlw: 251_290,
  defaultLandingMass: 235_000,
  defaultTakeoffMass: 320_000,

  engineName: 'GE90-115B',
  engineCount: 2,
  thrustPerEngine: 513_000,
  engineX: [-9.6, 9.6],
  nacelleDiameter: 3.9,
  nacelleLength: 7.3,
  engineGroundClearance: 0.8,
  spoolUpTime: 7.5,
  spoolDownTime: 5,
  idleThrustFrac: 0.035,
  reverseThrustFrac: 0.32,

  stallSpeedLandingKt: 117,
  approachSpeedKt: 149,
  v1Kt: 158,
  vrKt: 167,
  v2Kt: 174,

  flaps: [
    { label: 'UP', dCL0: 0, clmaxRatio: 0.57, dCD: 0, maxSpeedKt: 999 },
    { label: '1', dCL0: 0.22, clmaxRatio: 0.72, dCD: 0.004, maxSpeedKt: 255 },
    { label: '5', dCL0: 0.38, clmaxRatio: 0.78, dCD: 0.009, maxSpeedKt: 235 },
    { label: '15', dCL0: 0.52, clmaxRatio: 0.83, dCD: 0.018, maxSpeedKt: 215 },
    { label: '20', dCL0: 0.6, clmaxRatio: 0.87, dCD: 0.026, maxSpeedKt: 195 },
    { label: '25', dCL0: 0.66, clmaxRatio: 0.93, dCD: 0.04, maxSpeedKt: 185 },
    { label: '30', dCL0: 0.72, clmaxRatio: 1.0, dCD: 0.055, maxSpeedKt: 170 },
  ],
  landingFlapIndex: 6,
  takeoffFlapIndex: 3,
  flapTimePerDetent: 4,

  aero: {
    CL0: 0.4,
    CLa: 5.3,
    CD0: 0.018,
    oswald: 0.75,
    CDgear: 0.018,
    CDspoiler: 0.06,
    dCLspoiler: 0.75,
    groundEffectLift: 0.12,
    Cm0: 0.03,
    Cma: -1.0,
    Cmq: -22,
    Cmde: 0.75,
    CmFlap: -0.1,
    Clb: -0.09,
    Clp: -0.45,
    Clr: 0.1,
    Clda: 0.075,
    Cldr: 0.008,
    Cnb: 0.2,
    Cnr: -0.25,
    Cndr: 0.05,
    Cnp: -0.02,
    CYb: -0.9,
    CYdr: -0.12,
  },

  handling: {
    maxPitchRateDeg: 3.5,
    pitchTau: 0.9,
    maxRollRateDeg: 12,
    rollTau: 0.7,
    radiusRoll: 0.25,
    radiusPitch: 0.38,
    radiusYaw: 0.46,
  },

  gear: {
    transitTime: 9,
    mainStaticCompression: 0.42,
    noseStaticCompression: 0.25,
    mainStroke: 0.65,
    noseStroke: 0.45,
    dampingRatio: 0.65,
    reboundFactor: 1.6,
    maxBrakeMu: 0.45,
    pedalSteerDeg: 7,
    lowSpeedSteerDeg: 35,
    hardLandingFpm: 600,
    crashSinkFpm: 1300,
  },

  sound: { fanHz: 70, whineHz: 1900, roar: 1.0 },
}

export const AIRCRAFT: Record<AircraftId, AircraftConfig> = {
  b777: B777_300ER,
}
