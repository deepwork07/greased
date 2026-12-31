// Phone / tablet detection. `?touch` forces the touch layout (dev screenshots).
const forced = import.meta.env.DEV && new URLSearchParams(location.search).has('touch')
export const isTouch = forced || matchMedia('(pointer: coarse)').matches
/** Phones and small tablets get the lighter graphics settings. */
export const isMobile = isTouch && Math.min(screen.width, screen.height) < 900
export const isPortrait = () => innerHeight > innerWidth
