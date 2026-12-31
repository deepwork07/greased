// The traffic circuit flown after a go-around: a left-hand lap around the airport back onto final.
// World frame: runway from z = 0 (threshold) to z = -length along x = 0, landing toward -z; left of
// the landing direction is -x.

export interface Waypoint {
  name: string
  x: number
  z: number
  /** Target height above the runway (m). */
  altM: number
  /** Short instruction shown with the waypoint. */
  hint: string
}

const gp = (z: number) => (z + 300) * Math.tan((3 * Math.PI) / 180)

export const CIRCUIT: Waypoint[] = [
  { name: 'CROSSWIND', x: -1200, z: -1500, altM: 400, hint: 'Climb, gear up, turn left' },
  { name: 'DOWNWIND', x: -1800, z: 800, altM: 400, hint: 'Level off at 1300 ft' },
  { name: 'BASE', x: -1400, z: 3900, altM: 300, hint: 'Gear down, start down, turn left' },
  { name: 'FINAL', x: 0, z: 3000, altM: gp(3000), hint: 'Line up with the runway' },
]

/** Horizontal distance (m) at which a waypoint counts as passed. */
export const WAYPOINT_RADIUS = 330

/** The aircraft blocking the runway in the go-around challenge (world metres). */
export const BLOCKER = { x: -6, z: -470, yaw: 0.95, radius: 36, height: 18 }
