// Damped spring helper for the liquid landing header. No dependencies.
export interface Spring {
  x: number;
  v: number;
  t: number;
}

export const spring = (x = 0): Spring => ({ x, v: 0, t: x });

/** Semi-implicit Euler step. Returns true while still moving. */
export function stepSpring(s: Spring, dt: number, stiffness: number, damping: number): boolean {
  const a = -stiffness * (s.x - s.t) - damping * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
  if (Math.abs(s.t - s.x) < 0.05 && Math.abs(s.v) < 0.05) {
    s.x = s.t;
    s.v = 0;
    return false;
  }
  return true;
}

export const snap = (s: Spring, x = s.t) => {
  s.x = x;
  s.t = x;
  s.v = 0;
};
