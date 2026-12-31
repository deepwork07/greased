// Airport layout shared by the renderer and the parked-jet placement. Runway centre line is x = 0,
// threshold at z = 0, runway runs toward −z. The terminal side is +x.

export const TWY_X = 190 // parallel taxiway centre line
export const TWY_W = 23
export const APRON_X0 = TWY_X + TWY_W / 2 // apron starts at the taxiway edge
export const TERMINAL_FRONT_X = 326 // glass front of the terminal
export const TERMINAL_DEPTH = 64
export const GATES = 6
/** Gates with a jet parked on them. */
export const PARKED_GATES = [0, 2, 5]
/** Phones draw fewer parked jets (each one is a full aircraft model). */
export const PHONE_PARKED_GATES = [2]
/** Where a parked jet's nose stops (x). */
export const STAND_NOSE_X = 292

export const terminalLen = (L: number) => Math.min(560, L * 0.32)
export const terminalZ = (L: number) => -L * 0.45
export const gateZ = (L: number, i: number) => terminalZ(L) - terminalLen(L) * 0.4 + (i * terminalLen(L) * 0.8) / (GATES - 1)
