// Football Pitch Upload Game Controller
// Side-view pitch, player kinematics, skill moves, ball physics, dual goals (IMPORT left, UPLOAD right).
// Zero hardcoded colors or fonts; derives every pitch color dynamically from active theme CSS tokens.

export interface FootballGameOptions {
  dropzone: HTMLElement;
  canvas: HTMLCanvasElement;
  hud: HTMLElement | null;
  filePicker: HTMLInputElement | null;
  handleLoadedFile: (file: File) => void | Promise<void>;
  announceLive?: (msg: string) => void;
  goalsEl?: HTMLElement | null;
  kicksEl?: HTMLElement | null;
  stateEl?: HTMLElement | null;
  contBtn?: HTMLElement | null;
  padEl?: HTMLElement | null;
}

export interface FootballGoal {
  side: -1 | 1;
  back: number;
  mouth: number;
  t: number;
  y: number;
}

export interface FootballBall {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  inGoal: -1 | 0 | 1;
  timer: number;
  fade: number;
  carry: boolean;
}

export interface FootballGameInstance {
  destroy: () => void;
  resize: () => void;
  releaseKick: () => void;
  takeFiles: (list: FileList | File[] | null | undefined) => void;
  openPicker: () => void;
  getState: () => {
    goals: number;
    kicks: number;
    armed: boolean;
    ball: { x: number; y: number; vx: number; vy: number; inGoal: number; r: number; floor: number };
    player: {
      x: number;
      y: number;
      vx: number;
      face: number;
      sliding: boolean;
      skill: string | null;
      charging: boolean;
    };
  };
}

export interface ThemeTokens {
  ink: string;
  line: string;
  fill: string;
  deep: string;
  panel: string;
  font: string;
  textPrimary: string;
  bg?: string;
}

export interface PitchColors {
  turfA: string;
  turfB: string;
  mark: string;
  stand: string;
  crowd: string;
  crowdHi: string;
  ad: string;
  light: string;
  net: string;
  netHi: string;
  shadow: string;
  blade: string;
}

export type SkillType = 'rainbow' | 'bicycle' | 'flip' | 'stepover' | 'roulette' | 'cruyff';

export interface LimbAngles {
  a: number;
  b: number;
}

export interface PlayerPose {
  rot: number;
  hipH: number;
  lean: number;
  la: LimbAngles;
  lb: LimbAngles;
  aa: LimbAngles;
  ab: LimbAngles;
  fx?: number;
}

// ---- player rig (local units, S = 1). Origin of the figure is the hip, up is -y. ----
export const LEG = 13;
export const TORSO = 24;
export const HEAD = 7.5;
export const ARM = 17;
export const HIP0 = 2 * LEG; // 26
export const BODY_H = HIP0 + TORSO + 2 * HEAD + 2; // 67
export const REACH = HIP0 + TORSO + 2 * HEAD; // 65

// ---- movement & ball tuning (distances scale with S) ----
export const WALK = 70;
export const RUN = 104;
export const ACC = 1200;
export const DEC = 1500;
export const AIR_ACC = 520;
export const AIR_DRAG = 160;
export const JUMP_T = 0.62;
export const JUMP_FRAC = 0.78;
export const LAND_T = 0.14;
export const SLIDE_T = 0.6;
export const SLIDE_D = 1.9;
export const KICK_T = 0.22;
export const STRIKE_U = 0.42;
export const TAP_MAX = 0.18;
export const HOLD_FULL = 1.05;
export const HOLD_MAX = 1.3;
export const STEP = 1 / 120;

export const BALL_GRAV_MULT = 2.7;
export const BALL_ROLL_DECEL_MULT = 0.55;
export const BALL_BOUNCE_RESTITUTION = 0.52;
export const BALL_REST_VY = 70;
export const BALL_AIR_DRAG = 0.12;

export const SK: Record<SkillType, { dur: number; strike: number; ground?: boolean }> = {
  rainbow: { dur: 0.7, strike: 0.34 },
  bicycle: { dur: 1.1, strike: 0.44 },
  flip: { dur: 0.9, strike: 2 },
  stepover: { dur: 0.85, strike: 2, ground: true },
  roulette: { dur: 0.9, strike: 2, ground: true },
  cruyff: { dur: 0.8, strike: 2, ground: true },
};

export const SKILL_NAME: Record<SkillType, string> = {
  bicycle: 'bicycle kick',
  rainbow: 'rainbow flick',
  flip: 'trick flip',
  stepover: 'step-over',
  roulette: 'roulette spin',
  cruyff: 'Cruyff turn',
};

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const easeIO = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeO = (t: number) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const easeI = (t: number) => {
  const c = clamp(t, 0, 1);
  return c * c;
};

export const legPts = (a: number, b: number) => {
  const kx = Math.sin(a) * LEG;
  const ky = Math.cos(a) * LEG;
  const s = a - b;
  return {
    k: { x: kx, y: ky },
    f: { x: kx + Math.sin(s) * LEG, y: ky + Math.cos(s) * LEG },
    s,
  };
};

export const armPts = (sh: { x: number; y: number }, a: number, b: number) => {
  const l = ARM / 2;
  const ex = sh.x + Math.sin(a) * l;
  const ey = sh.y + Math.cos(a) * l;
  const h = a + b;
  return {
    e: { x: ex, y: ey },
    h: { x: ex + Math.sin(h) * l, y: ey + Math.cos(h) * l },
  };
};

const makePose = (o: Partial<PlayerPose>): PlayerPose => ({
  rot: 0,
  hipH: HIP0,
  lean: 0.04,
  la: { a: 0.05, b: 0.02 },
  lb: { a: -0.05, b: 0.02 },
  aa: { a: 0.2, b: 0.3 },
  ab: { a: -0.2, b: 0.3 },
  ...o,
});

export const yawOf = (type: SkillType, u: number) =>
  type === 'roulette'
    ? 2 * Math.PI * easeIO(clamp((u - 0.12) / 0.62, 0, 1))
    : type === 'cruyff'
      ? Math.PI * easeIO(clamp((u - 0.3) / 0.35, 0, 1))
      : 0;

export const skillArc = (type: SkillType, u: number, jumpH: number, S: number) => {
  const m = jumpH / S;
  if (SK[type].ground) return 0;
  if (type === 'rainbow') return 0.22 * m * Math.sin(Math.PI * clamp(u / 0.8, 0, 1));
  if (type === 'bicycle') return u < 0.74 ? 0.92 * m * Math.pow(Math.sin((Math.PI * u) / 0.74), 0.9) : 0;
  return u < 0.84 ? 0.95 * m * Math.sin((Math.PI * u) / 0.84) : 0;
};

// ---- Pure Pose Functions (state, u in 0..1) ----
export function poseKick(u: number, c: number): PlayerPose {
  const back = -0.35 - 0.75 * c;
  const ap = u < 0.45 ? easeI(u / 0.45) : 1;
  const a = u < 0.45 ? lerp(back, 1.25 + 0.3 * c, ap) : lerp(1.25 + 0.3 * c, 0.1, easeIO((u - 0.45) / 0.55));
  const b = u < 0.45 ? lerp(1.2 + 0.9 * c, 0.12, ap) : lerp(0.12, 0.05, (u - 0.45) / 0.55);
  return makePose({
    lean: lerp(-0.1 * c, 0.1, Math.sin(Math.PI * Math.min(1, u * 1.1))),
    la: { a, b },
    lb: { a: 0.04, b: 0.12 },
    aa: { a: lerp(0.5, -0.8, ap), b: 0.2 },
    ab: { a: lerp(-0.7, 0.9, ap), b: 0.2 },
  });
}

export const poseCharge = (c: number): PlayerPose =>
  makePose({
    lean: -0.04 - 0.1 * c,
    la: { a: -0.3 - 0.8 * c, b: 0.35 + 1.0 * c },
    lb: { a: 0.05, b: 0.14 },
    aa: { a: 0.8, b: 0.15 },
    ab: { a: -0.9, b: 0.15 },
  });

export function poseSlide(u: number): PlayerPose {
  const env = u < 0.14 ? easeO(u / 0.14) : u < 0.7 ? 1 : 1 - easeIO((u - 0.7) / 0.3);
  return makePose({
    rot: -1.25 * env,
    hipH: lerp(HIP0, 8, env),
    lean: 0,
    la: { a: lerp(0.05, 0.0, env), b: 0 },
    lb: { a: lerp(-0.05, 0.4, env), b: lerp(0.02, 1.3, env) },
    aa: { a: lerp(0.2, -1.2, env), b: 0.2 },
    ab: { a: lerp(-0.2, 1.2, env), b: 0.1 },
  });
}

export function poseRainbow(u: number): PlayerPose {
  const k = Math.sin(Math.PI * clamp(u / 0.8, 0, 1));
  const up = u < 0.34 ? easeO(u / 0.34) : 1 - easeIO((u - 0.34) / 0.66) * 0.9;
  return makePose({
    rot: -0.12 * k,
    lean: 0.08 * k,
    la: { a: -0.2 - 0.9 * up, b: 0.4 + 1.5 * up },
    lb: { a: 0.12 * k, b: 0.3 * k },
    aa: { a: 1.2 * k, b: 0.1 },
    ab: { a: -1.2 * k, b: 0.1 },
  });
}

export function poseBicycle(u: number): PlayerPose {
  let rot: number;
  let kl: number;
  if (u < 0.44) {
    rot = -1.6 * easeO(u / 0.44);
    kl = easeI(u / 0.44);
  } else if (u < 0.74) {
    rot = lerp(-1.6, -1.57, (u - 0.44) / 0.3);
    kl = 1 - easeIO((u - 0.44) / 0.3) * 0.5;
  } else {
    rot = -1.57 * (1 - easeIO((u - 0.74) / 0.26));
    kl = 0.5 * (1 - (u - 0.74) / 0.26);
  }
  const c2 = Math.cos(rot);
  const hip = 7 + 19 * c2 * c2;
  const lift = u >= 0.74 ? Math.min(1, (u - 0.74) / 0.26) : 0;
  return makePose({
    rot,
    hipH: lerp(hip, HIP0, lift * lift),
    lean: 0.05,
    la: { a: lerp(-0.4, 1.65, kl), b: lerp(0.9, 0.1, kl) },
    lb: { a: lerp(0.1, -0.5, kl), b: lerp(0.5, 1.0, kl) },
    aa: { a: lerp(0.3, -1.4, kl), b: 0.2 },
    ab: { a: lerp(-0.3, 1.1, kl), b: 0.3 },
  });
}

export function poseFlip(u: number): PlayerPose {
  const e = easeIO(clamp(u / 0.84, 0, 1));
  const rot = -Math.PI * 2 * e;
  const tk = Math.sin(Math.PI * clamp((u - 0.08) / 0.6, 0, 1));
  const land = u > 0.84 ? 1 - (u - 0.84) / 0.16 : 0;
  return makePose({
    rot,
    hipH: lerp(HIP0, HIP0 - 4, land),
    lean: 0.2 * tk,
    la: { a: 0.05 + 1.0 * tk, b: 0.05 + 1.9 * tk },
    lb: { a: -0.05 + 1.0 * tk, b: 0.05 + 1.9 * tk },
    aa: { a: 0.6 * tk + 0.2, b: 0.6 * tk },
    ab: { a: 0.6 * tk - 0.2, b: 0.6 * tk },
  });
}

const stridePose = (t: number, k: number) => ({
  la: { a: 0.6 * Math.sin(t), b: 0.1 + 0.9 * Math.max(0, Math.cos(t)) * k },
  lb: { a: -0.6 * Math.sin(t), b: 0.1 + 0.9 * Math.max(0, -Math.cos(t)) * k },
  aa: { a: -0.6 * Math.sin(t), b: 0.6 },
  ab: { a: 0.6 * Math.sin(t), b: 0.6 },
});

const thinScale = (v: number) => (Math.abs(v) < 0.2 ? (v < 0 ? -0.2 : 0.2) : v);

export function poseStepover(u: number, f0: number): PlayerPose {
  const s1 = u > 0.08 && u < 0.42 ? Math.sin((Math.PI * (u - 0.08)) / 0.34) : 0;
  const s2 = u > 0.38 && u < 0.72 ? Math.sin((Math.PI * (u - 0.38)) / 0.34) : 0;
  const feint = 0.13 * Math.sin(2 * Math.PI * clamp(u / 0.72, 0, 1));
  if (u >= 0.72) {
    const r = stridePose((u - 0.72) * 2 * Math.PI * 2.2, 1);
    return makePose({ lean: 0.14, la: r.la, lb: r.lb, aa: r.aa, ab: r.ab, fx: f0 });
  }
  return makePose({
    lean: 0.06 + feint,
    hipH: HIP0 - 3 * Math.max(s1, s2),
    la: { a: 0.05 + 1.25 * s1, b: 0.12 + 1.1 * s1 },
    lb: { a: -0.05 + 1.25 * s2, b: 0.12 + 1.1 * s2 },
    aa: { a: -0.8 * feint * 5 + 0.2, b: 0.5 },
    ab: { a: 0.8 * feint * 5 - 0.2, b: 0.5 },
    fx: f0,
  });
}

export function poseRoulette(u: number, f0: number): PlayerPose {
  const env = u < 0.12 ? easeO(u / 0.12) : u < 0.76 ? 1 : 1 - easeIO((u - 0.76) / 0.24);
  const yaw = yawOf('roulette', u);
  return makePose({
    lean: 0.1 * env,
    hipH: HIP0 - 4 * env,
    la: { a: lerp(0.05, 0.5, env), b: lerp(0.02, 0.2, env) },
    lb: { a: lerp(-0.05, -0.12, env), b: lerp(0.02, 0.45, env) },
    aa: { a: 1.35 * env, b: 0.1 },
    ab: { a: -1.35 * env, b: 0.1 },
    fx: thinScale(f0 * Math.cos(yaw)),
  });
}

export function poseCruyff(u: number, f0: number): PlayerPose {
  let a: number;
  let b: number;
  let lean = 0.06;
  if (u < 0.3) {
    const k = u / 0.3;
    const sw = k < 0.55 ? easeO(k / 0.55) : 1 - (0.15 * (k - 0.55)) / 0.45;
    a = lerp(-0.45, 1.2, sw);
    b = lerp(1.0, 0.15, sw);
    lean = lerp(0.04, 0.16, sw);
  } else if (u < 0.65) {
    const k = easeIO((u - 0.3) / 0.35);
    a = lerp(1.15, -0.7, k);
    b = lerp(0.2, 1.1, k);
    lean = lerp(0.16, 0.0, k);
  } else {
    const r = stridePose((u - 0.65) * 2 * Math.PI * 2, 1);
    return makePose({ lean: 0.12, la: r.la, lb: r.lb, aa: r.aa, ab: r.ab, fx: thinScale(-f0) });
  }
  return makePose({
    lean,
    hipH: HIP0 - 3 * Math.sin(Math.PI * clamp((u - 0.25) / 0.45, 0, 1)),
    la: { a, b },
    lb: { a: 0.05, b: 0.22 },
    aa: { a: lerp(0.5, -0.8, clamp(u / 0.3, 0, 1)), b: 0.2 },
    ab: { a: lerp(-0.6, 0.9, clamp(u / 0.3, 0, 1)), b: 0.2 },
    fx: thinScale(f0 * Math.cos(yawOf('cruyff', u))),
  });
}

export function poseCheer(t: number): PlayerPose {
  const k = Math.abs(Math.sin(t * 9));
  return makePose({
    lean: 0.0,
    la: { a: 0.05, b: 0.02 },
    lb: { a: -0.05, b: 0.02 },
    aa: { a: 2.5 + 0.2 * k, b: 0.1 },
    ab: { a: -2.5 - 0.2 * k, b: 0.1 },
  });
}

// ---- Pure Physics & Goal Helpers (exported for unit tests) ----
export function computeKickParams(c: number, tap: boolean, W: number) {
  const clampedC = clamp(c, 0, 1);
  if (tap) {
    return { sp: 0.9 * W, th: 0 };
  }
  return {
    th: lerp(0.24, 1.0, clampedC),
    sp: W * lerp(0.92, 1.22, clampedC),
  };
}

export function computeLaunchVelocity(vx: number, vy: number, ballY: number, rr: number, S: number, GB: number) {
  const top = 8 * S + rr;
  const room = Math.max(0, ballY - top);
  const cap = Math.sqrt(2 * GB * room);
  return { vx, vy: Math.max(vy, -cap) };
}

export function detectGoalCrossing(
  prevX: number,
  ballX: number,
  ballY: number,
  rr: number,
  groundY: number,
  gh: number,
  g: Pick<FootballGoal, 'side' | 'mouth'>
): 'goal' | 'crossbar' | 'none' {
  const roofY = groundY - gh;
  const inside = g.side < 0 ? ballX < g.mouth : ballX > g.mouth;
  const wasIn = g.side < 0 ? prevX < g.mouth : prevX > g.mouth;
  if (!inside || wasIn) return 'none';
  if (ballY > roofY + rr * 0.2) return 'goal';
  if (ballY > roofY - rr) return 'crossbar';
  return 'none';
}

export function stepBallState(
  b: FootballBall,
  dt: number,
  world: {
    W: number;
    S: number;
    groundY: number;
    GB: number;
    gh: number;
    rr: number;
    goalL: FootballGoal;
    goalR: FootballGoal;
  }
): { scored: FootballGoal | null; bounced: boolean; crossbar: boolean } {
  const { W, S, groundY, GB, gh, rr, goalL, goalR } = world;
  let scoredGoal: FootballGoal | null = null;
  let bounced = false;
  let crossbar = false;

  const prevX = b.x;
  if (b.fade < 1) b.fade = Math.min(1, b.fade + dt * 4);
  b.vy += GB * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.vx -= b.vx * BALL_AIR_DRAG * dt;

  const floor = groundY - rr;
  if (b.y >= floor) {
    b.y = floor;
    if (b.vy > 0) {
      b.vy = -b.vy * BALL_BOUNCE_RESTITUTION;
      if (Math.abs(b.vy) < BALL_REST_VY * S) {
        b.vy = 0;
      } else if (b.vy < 0) {
        b.vx *= 0.93;
        bounced = true;
      }
    }
    if (b.vy === 0) {
      const a = BALL_ROLL_DECEL_MULT * W * dt;
      b.vx = Math.abs(b.vx) <= a ? 0 : b.vx - Math.sign(b.vx) * a;
    }
  }
  if (b.y < rr) {
    b.y = rr;
    b.vy = Math.abs(b.vy) * 0.4;
  }

  for (const g of [goalL, goalR]) {
    const roofY = groundY - gh;
    const inside = g.side < 0 ? b.x < g.mouth : b.x > g.mouth;
    const wasIn = g.side < 0 ? prevX < g.mouth : prevX > g.mouth;
    if (!inside) continue;
    if (b.inGoal === g.side) {
      const lim = g.side < 0 ? g.back + rr : g.back - rr;
      if ((g.side < 0 && b.x < lim) || (g.side > 0 && b.x > lim)) {
        b.x = lim;
        b.vx *= -0.12;
        g.t = Math.min(g.t, 0.05);
      }
      if (b.y < roofY + rr) {
        b.y = roofY + rr;
        b.vy = Math.abs(b.vy) * 0.2;
      }
      continue;
    }
    if (!wasIn) {
      if (b.y > roofY + rr * 0.2) {
        b.inGoal = g.side;
        b.timer = 0;
        g.t = 0;
        g.y = b.y;
        scoredGoal = g;
      } else if (b.y > roofY - rr) {
        b.x = g.mouth - g.side * rr;
        b.vx = -b.vx * 0.5;
        b.vy = Math.abs(b.vy) * 0.3 * -1;
        crossbar = true;
      }
    } else if (b.y + rr > roofY && b.vy > 0) {
      b.y = roofY - rr;
      b.vy = -b.vy * 0.3;
      b.vx = -g.side * Math.max(60 * S, Math.abs(b.vx) * 0.6);
    }
  }

  if (!b.inGoal) {
    if (b.x < rr) {
      b.x = rr;
      b.vx = Math.abs(b.vx) * 0.4;
    } else if (b.x > W - rr) {
      b.x = W - rr;
      b.vx = -Math.abs(b.vx) * 0.4;
    }
  } else {
    b.timer += dt;
  }

  b.rot += (b.vx / rr) * dt;
  return { scored: scoredGoal, bounced, crossbar };
}

// ---- Theme Token & Pitch Color Derivation ----
export function toRGB(c: string, pctx?: CanvasRenderingContext2D | null): [number, number, number] {
  if (pctx) {
    try {
      pctx.clearRect(0, 0, 1, 1);
      pctx.fillStyle = 'rgb(0,0,0)';
      pctx.fillStyle = c;
      pctx.fillRect(0, 0, 1, 1);
      const d = pctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2]];
    } catch {}
  }
  const trimmed = c.trim();
  if (trimmed.startsWith('#')) {
    let hex = trimmed.slice(1);
    if (hex.length === 3) hex = hex.split('').map((x) => x + x).join('');
    if (hex.length === 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
      ];
    }
  }
  const rgbMatch = trimmed.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
  if (rgbMatch) {
    return [
      Math.round(Number(rgbMatch[1])),
      Math.round(Number(rgbMatch[2])),
      Math.round(Number(rgbMatch[3])),
    ];
  }
  return [128, 128, 128];
}

export const mixRGB = (
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

export const rgba = (c: [number, number, number], a: number) =>
  `rgba(${c[0]},${c[1]},${c[2]},${a})`;

export function resolvePitchColors(
  tokens: ThemeTokens,
  pctx?: CanvasRenderingContext2D | null
): PitchColors {
  const ink = toRGB(tokens.ink, pctx);
  const line = toRGB(tokens.line, pctx);
  const fill = toRGB(tokens.fill, pctx);
  const panel = toRGB(tokens.panel, pctx);

  return {
    turfA: rgba(mixRGB(panel, line, 0.22), 1),
    turfB: rgba(mixRGB(panel, line, 0.36), 1),
    mark: rgba(mixRGB(line, ink, 0.55), 0.85),
    stand: rgba(mixRGB(panel, line, 0.1), 1),
    crowd: rgba(mixRGB(line, ink, 0.25), 0.32),
    crowdHi: rgba(mixRGB(fill, ink, 0.4), 0.55),
    ad: rgba(mixRGB(panel, fill, 0.3), 1),
    light: rgba(mixRGB(line, ink, 0.3), 0.6),
    net: rgba(mixRGB(ink, line, 0.45), 0.55),
    netHi: rgba(mixRGB(ink, line, 0.15), 0.9),
    shadow: 'rgba(0,0,0,.25)',
    blade: rgba(mixRGB(line, ink, 0.25), 0.55),
  };
}

export function resolveThemeTokens(): ThemeTokens {
  if (typeof window === 'undefined') {
    return {
      ink: 'rgb(181, 157, 159)',
      line: 'rgb(130, 84, 93)',
      fill: 'rgb(153, 30, 52)',
      deep: 'rgb(33, 15, 19)',
      panel: 'rgb(50, 11, 33)',
      font: 'Consolas, "Courier New", Courier, monospace',
      textPrimary: 'rgb(255, 255, 255)',
      bg: 'rgb(33, 15, 19)',
    };
  }
  const root = document.documentElement;
  const rootStyle = getComputedStyle(root);
  const bodyStyle = document.body ? getComputedStyle(document.body) : rootStyle;

  const getVal = (prop: string, fallback: string) => {
    return rootStyle.getPropertyValue(prop).trim() || bodyStyle.getPropertyValue(prop).trim() || fallback;
  };

  return {
    ink: getVal('--read-text-secondary', 'rgb(181, 157, 159)'),
    line: getVal('--read-border-strong', getVal('--read-border', 'rgb(130, 84, 93)')),
    fill: getVal('--read-accent-fill', getVal('--read-accent', 'rgb(153, 30, 52)')),
    deep: getVal('--read-bg-base', 'rgb(33, 15, 19)'),
    panel: getVal('--read-bg-surface', 'rgb(50, 11, 33)'),
    font: getVal('--font-theme', getVal('--font-mono', 'Consolas, "Courier New", Courier, monospace')),
    textPrimary: getVal('--read-text-primary', 'rgb(255, 255, 255)'),
    bg: getVal('--read-bg-base', 'rgb(33, 15, 19)'),
  };
}

// Deterministic crowd & grass blade pattern
const CROWD = (() => {
  let a = 20261126;
  const r = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: 420 }, () => ({
    u: r(),
    v: r(),
    hi: r() < 0.16,
    ph: r() * 6.28,
  }));
})();

export function initFootballGame(options: FootballGameOptions): FootballGameInstance {
  const {
    dropzone,
    canvas,
    hud,
    filePicker,
    handleLoadedFile,
    announceLive,
    goalsEl,
    kicksEl,
    stateEl,
    contBtn,
    padEl,
  } = options;

  const ctx = canvas.getContext('2d');

  let pctx: CanvasRenderingContext2D | null = null;
  if (typeof document !== 'undefined') {
    try {
      const probe = document.createElement('canvas');
      probe.width = 1;
      probe.height = 1;
      pctx = probe.getContext('2d', { willReadFrequently: true });
    } catch {}
  }

  let C = resolveThemeTokens();
  let R = resolvePitchColors(C, pctx);
  const motionMq = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  let reduce = motionMq ? motionMq.matches : false;

  let W = 1;
  let H = 1;
  let S = 1;
  let dpr = 1;
  let groundY = 0;
  let horizonY = 0;
  let GB = 1;
  let minX = 0;
  let maxX = 0;
  let jumpH = 40;
  let GJ = 1;
  let V0 = 1;
  let gh = 70;
  let gdp = 32;
  let rr = 6;

  const goalL: FootballGoal = { side: -1, back: 0, mouth: 0, t: 9, y: 0 };
  const goalR: FootballGoal = { side: 1, back: 0, mouth: 0, t: 9, y: 0 };

  const ball: FootballBall = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    rot: 0,
    inGoal: 0,
    timer: 0,
    fade: 1,
    carry: false,
  };

  const pl = {
    init: false,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    face: 1,
    phase: 0,
    w: 0,
    airW: 0,
    land: 0,
    run: 0,
    slideT: 0,
    slideDir: 1,
    cut: false,
    charging: false,
    chargeT: 0,
    kickT: 0,
    kick: null as { c: number; tap: boolean; done: boolean } | null,
    sk: null as {
      type: SkillType;
      t: number;
      done: boolean;
      dir: number;
      face0: number;
      carry: boolean;
      off0: number;
    } | null,
    cheer: 0,
    dbg: null as { kind: string; u: number; c?: number } | null,
  };

  const keys = new Set<string>();
  const ctl = { jumpBuf: 0, slideBuf: 0, jumpHeld: false };

  let parts: Array<{ x: number; y: number; vx: number; vy: number; life: number; max: number; r: number; c: string }> = [];
  let rings: Array<{ x: number; y: number; t: number }> = [];
  let goals = 0;
  let kicks = 0;
  let pickerBusy = false;
  let armed = false;
  let pAcc = 0;
  let clock = 0;
  let frozen = false;
  let pinned = false;
  let slideHit = false;
  let hudText = '';

  let animId: number | null = null;
  let isVisible = typeof document !== 'undefined' ? !document.hidden : true;
  let isIntersecting = true;
  let lastTime = typeof performance !== 'undefined' ? performance.now() : 0;
  const timers: number[] = [];

  function trackTimeout(fn: () => void, ms: number) {
    const id = window.setTimeout(() => {
      const idx = timers.indexOf(id);
      if (idx >= 0) timers.splice(idx, 1);
      fn();
    }, ms);
    timers.push(id);
    return id;
  }

  function say(msg: string) {
    if (stateEl) stateEl.textContent = msg;
  }

  function announce(msg: string) {
    if (announceLive) announceLive(msg);
  }

  function readTokens() {
    C = resolveThemeTokens();
    R = resolvePitchColors(C, pctx);
    reduce = motionMq ? motionMq.matches : false;
  }

  function placeBall(x?: number) {
    ball.x = x == null ? W / 2 + 22 * S : x;
    ball.y = groundY - rr;
    ball.vx = 0;
    ball.vy = 0;
    ball.inGoal = 0;
    ball.timer = 0;
    ball.fade = reduce ? 1 : 0;
    ball.carry = false;
  }

  function resize() {
    if (!dropzone || !canvas) return;
    const r = dropzone.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    W = Math.max(240, Math.round(r.width));
    H = Math.max(130, Math.round(r.height));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    S = clamp(H / 145, 0.8, 1.4);
    groundY = H - 20 * S;
    horizonY = groundY - 40 * S;
    GB = W * BALL_GRAV_MULT;
    rr = 6.2 * S;
    gdp = 32 * S;
    gh = Math.min(74 * S, groundY - 22 * S);
    goalL.back = 6 * S;
    goalL.mouth = goalL.back + gdp;
    goalR.back = W - 6 * S;
    goalR.mouth = goalR.back - gdp;
    minX = goalL.mouth + 16 * S;
    maxX = goalR.mouth - 16 * S;
    jumpH = Math.min(JUMP_FRAC * BODY_H * S, Math.max(16, groundY - (REACH + 6) * S));
    GJ = (8 * jumpH) / (JUMP_T * JUMP_T);
    V0 = (4 * jumpH) / JUMP_T;
    if (!pl.init) {
      pl.init = true;
      pl.x = W / 2;
      placeBall();
    } else {
      pl.x = clamp(pl.x, minX, maxX);
      if (ball.y > groundY - rr) {
        ball.y = groundY - rr;
      }
    }
    draw();
  }

  function launch(vx: number, vy: number) {
    const v = computeLaunchVelocity(vx, vy, ball.y, rr, S, GB);
    ball.vx = v.vx;
    ball.vy = v.vy;
  }

  function puff(x: number, y: number, n: number, c?: string) {
    if (reduce) return;
    for (let i = 0; i < n; i++) {
      parts.push({
        x: x + rand(-5, 5) * S,
        y,
        vx: rand(-60, 60) * S,
        vy: rand(-80, -20) * S,
        life: 0,
        max: rand(0.25, 0.5),
        r: rand(1.2, 2.4) * S,
        c: c || C.line,
      });
    }
  }

  function confetti(x: number, y: number) {
    if (reduce) return;
    for (let i = 0; i < 26; i++) {
      const a = rand(-3, 0.1);
      const sp = rand(80, 300) * S;
      parts.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0,
        max: rand(0.6, 1.1),
        r: rand(1.6, 3.2) * S,
        c: Math.random() < 0.5 ? C.fill : C.ink,
      });
    }
  }

  function askToContinue() {
    armed = true;
    say('goal! Click anywhere in the box to open the picker');
    announce('Goal. Click anywhere in the box or choose file to open the picker.');
    contBtn?.classList.add('on');
  }

  function openPicker() {
    contBtn?.classList.remove('on');
    armed = false;
    let opened = false;
    const mark = () => {
      opened = true;
    };
    window.addEventListener('blur', mark, { once: true });
    try {
      filePicker?.click();
    } catch {
      window.removeEventListener('blur', mark);
      askToContinue();
      return;
    }
    trackTimeout(() => {
      window.removeEventListener('blur', mark);
      if (!opened && document.hasFocus() && pickerBusy) {
        askToContinue();
      }
    }, 600);
    trackTimeout(() => {
      if (pickerBusy && !armed) {
        pickerBusy = false;
        if (stateEl?.textContent?.startsWith('goal')) {
          say('ready');
        }
      }
    }, 8000);
  }

  function scored(g: FootballGoal) {
    ball.inGoal = g.side;
    ball.timer = 0;
    g.t = 0;
    g.y = ball.y;
    goals++;
    if (goalsEl) goalsEl.textContent = String(goals);
    pl.cheer = 1.1;
    confetti(g.mouth, groundY - gh * 0.5);
    if (!reduce) {
      rings.push({ x: g.mouth, y: groundY - gh * 0.5, t: 0 });
    }
    if (g.side > 0) {
      say('goal! opening the file picker');
      announce('Goal. Opening the file picker.');
      if (!pickerBusy || armed) {
        pickerBusy = true;
        openPicker();
      }
    } else {
      const hasImportUi = typeof document !== 'undefined' && !!document.getElementById('import-url-input');
      if (hasImportUi) {
        say('goal! bulk import');
        announce('Goal. Bulk import: paste your blog link.');
        document.dispatchEvent(new CustomEvent('football:import-goal'));
      } else {
        say('bulk import is not available yet');
        announce('Goal scored. Bulk import is not available yet.');
      }
    }
  }

  function takeFiles(list: FileList | File[] | null | undefined) {
    pickerBusy = false;
    armed = false;
    contBtn?.classList.remove('on');
    const f = list && list[0];
    if (!f) {
      say('ready');
      announce('ready');
      return;
    }
    say(`queued ${f.name} (${(f.size / 1024).toFixed(1)} KB)`);
    announce(`queued ${f.name}`);
    confetti(goalR.mouth, groundY - gh * 0.5);
  }

  // ---- player: contact with the ball while moving, kicking and skills ----
  const grounded = () => pl.y === 0;

  function footReach(extra = 0) {
    const dx = (ball.x - pl.x) * pl.face;
    const top = groundY + pl.y - (BODY_H - 6) * S;
    const bot = groundY + pl.y + 2 * S;
    return dx >= -8 * S && dx <= (30 + extra) * S && ball.y >= top && ball.y <= bot && !ball.inGoal;
  }

  function contact() {
    if (ball.inGoal || ball.carry) return;
    const low = ball.y > groundY - 26 * S;
    const dx = (ball.x - pl.x) * pl.face;
    if (pl.slideT > 0 && pl.slideT < SLIDE_T * 0.8 && low && dx > 0 && dx < 40 * S && !slideHit) {
      const v = Math.max(Math.abs(ball.vx), 0.7 * W);
      ball.vx = pl.face * v;
      ball.vy = 0;
      slideHit = true;
      return;
    }
    if (!grounded() || pl.sk || pl.kickT > 0) return;
    const mv = pl.vx;
    if (low && Math.abs(ball.x - pl.x) < 22 * S && Math.abs(mv) > 8 * S) {
      const ahead = (ball.x - pl.x) * Math.sign(mv) > 4 * S;
      if (ahead) ball.vx = Math.sign(mv) * Math.max(Math.abs(ball.vx), Math.abs(mv) * 1.35);
    } else if (low && Math.abs(ball.x - pl.x) < 9 * S && Math.abs(ball.vx) > 30) {
      ball.vx *= -0.2;
      ball.x = pl.x + Math.sign(ball.x - pl.x || 1) * 9 * S;
    }
  }

  function doStrike(c: number, tap: boolean) {
    if (!footReach(14)) {
      say('missed the ball');
      return false;
    }
    const { sp, th } = computeKickParams(c, tap, W);
    ball.y = Math.min(ball.y, groundY - rr);
    launch(pl.face * sp * Math.cos(th), -sp * Math.sin(th));
    kicks++;
    if (kicksEl) kicksEl.textContent = String(kicks);
    puff(ball.x, groundY, 4);
    say(tap ? 'ground pass' : `lofted kick ${Math.round(c * 100)}%`);
    return true;
  }

  function releaseKick() {
    if (!pl.charging) return;
    const t = pl.chargeT;
    const tap = t < TAP_MAX;
    const c = clamp((t - TAP_MAX) / (HOLD_FULL - TAP_MAX), 0, 1);
    pl.charging = false;
    pl.kick = { c: tap ? 0 : c, tap, done: false };
    pl.kickT = 1e-4;
  }

  function startSkill(kind: 'up' | 'down' | 'ArrowLeft' | 'ArrowRight') {
    if (pl.sk || pl.slideT > 0 || !grounded() || pl.charging) return;
    const dx = (ball.x - pl.x) * pl.face;
    const air = ball.y < groundY - 22 * S;
    const low = ball.y > groundY - 24 * S;
    let type: SkillType = 'flip';
    let dir = pl.face;
    if (kind === 'ArrowRight') {
      type = 'stepover';
      dir = 1;
    } else if (kind === 'ArrowLeft') {
      type = 'roulette';
      dir = -1;
    } else if (kind === 'down') {
      type = 'cruyff';
      dir = pl.face;
    } else if (!ball.inGoal && air && dx >= -14 * S && dx <= 66 * S) {
      type = 'bicycle';
    } else if (!ball.inGoal && low && dx >= 0 && dx <= 34 * S) {
      type = 'rainbow';
    }

    const isGroundSkill = !!SK[type].ground;
    const carry = isGroundSkill && !ball.inGoal && ball.y > groundY - 24 * S && Math.abs(ball.x - pl.x) <= 44 * S;
    if (isGroundSkill && kind !== 'down') pl.face = dir;
    pl.sk = {
      type,
      t: 0,
      done: false,
      dir,
      face0: pl.face,
      carry,
      off0: (ball.x - pl.x) * dir,
    };
    pl.vx *= 0.3;
    ctl.jumpBuf = 0;
    if (carry) {
      ball.carry = true;
      ball.vx = 0;
      ball.vy = 0;
    }
    say(`skill: ${SKILL_NAME[type]}`);
    announce(`Skill ${SKILL_NAME[type]}`);
  }

  function skillStrike(sk: NonNullable<typeof pl.sk>) {
    if (sk.type === 'rainbow') {
      const dx = (ball.x - pl.x) * pl.face;
      if (!(dx >= -10 * S && dx <= 40 * S && ball.y > groundY - 30 * S) || ball.inGoal) return;
      ball.x = pl.x - pl.face * 6 * S;
      ball.y = groundY - 14 * S;
      launch(pl.face * 0.3 * W, -Math.sqrt(2 * GB * (BODY_H + 26) * S));
      kicks++;
      if (kicksEl) kicksEl.textContent = String(kicks);
      puff(ball.x, groundY, 5);
    } else if (sk.type === 'bicycle') {
      const hipY = groundY + pl.y - poseOf().hipH * S;
      const dx = (ball.x - pl.x) * pl.face;
      if (ball.inGoal || dx < -24 * S || dx > 80 * S || ball.y < hipY - 70 * S || ball.y > hipY + 40 * S) {
        say('bicycle kick missed the ball');
        return;
      }
      launch(pl.face * 0.98 * W, -0.5 * W);
      kicks++;
      if (kicksEl) kicksEl.textContent = String(kicks);
      puff(ball.x, ball.y, 6, C.ink);
    }
  }

  function groundSkillVx(sk: NonNullable<typeof pl.sk>, u: number) {
    const d = sk.dir * S;
    if (sk.type === 'stepover') return d * lerp(40, 105, easeO(u / 0.4));
    if (sk.type === 'roulette') return d * 80 * Math.sin(Math.PI * clamp(u, 0, 1));
    return u < 0.55 ? 0 : -d * 46 * easeO((u - 0.55) / 0.3);
  }

  function carryBall(sk: NonNullable<typeof pl.sk>, u: number) {
    let off: number;
    if (sk.type === 'stepover') {
      off = 22 * S + 2 * S * Math.sin(Math.PI * 4 * u);
    } else if (sk.type === 'roulette') {
      off = 18 * S * Math.cos(yawOf('roulette', u));
    } else {
      off = u < 0.3 ? 22 * S : u < 0.65 ? lerp(22 * S, -22 * S, easeIO((u - 0.3) / 0.35)) : -22 * S;
    }
    ball.x = pl.x + sk.dir * off;
    ball.y = groundY - rr;
    ball.vy = 0;
    ball.vx = pl.vx;
    const lim0 = goalL.mouth + rr + 2;
    const lim1 = goalR.mouth - rr - 2;
    ball.x = clamp(ball.x, lim0, lim1);
  }

  function endSkill(sk: NonNullable<typeof pl.sk>) {
    pl.sk = null;
    pl.y = 0;
    pl.land = LAND_T;
    if (sk.type === 'cruyff') {
      pl.face = -sk.face0;
      pl.vx = pl.face * 46 * S;
    } else if (SK[sk.type].ground) {
      pl.vx = sk.dir * (sk.type === 'stepover' ? 100 : 20) * S;
    } else {
      pl.vx = 0;
    }
    if (sk.carry) {
      ball.carry = false;
      ball.vx = (sk.type === 'cruyff' ? pl.face : sk.dir) * Math.max(Math.abs(pl.vx) * 1.1, 60 * S);
      if (sk.type === 'roulette') ball.vx = sk.dir * 90 * S;
    }
  }

  function stepPlayer(dt: number) {
    const locked = !!pl.sk;
    const dirIn = locked || pl.slideT > 0 ? 0 : (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
    if (!locked && pl.slideT === 0) {
      if (keys.has('ArrowRight') && !keys.has('ArrowLeft')) pl.face = 1;
      else if (keys.has('ArrowLeft') && !keys.has('ArrowRight')) pl.face = -1;
    }
    ctl.jumpBuf = Math.max(0, ctl.jumpBuf - dt);
    ctl.slideBuf = Math.max(0, ctl.slideBuf - dt);
    if (pl.cheer > 0) pl.cheer = Math.max(0, pl.cheer - dt);
    if (pl.charging) {
      pl.chargeT += dt;
      if (pl.chargeT >= HOLD_MAX) releaseKick();
    }
    if (pl.kickT > 0 && pl.kick) {
      pl.kickT += dt;
      const u = pl.kickT / KICK_T;
      if (!pl.kick.done && u >= STRIKE_U) {
        pl.kick.done = true;
        doStrike(pl.kick.c, pl.kick.tap);
      }
      if (u >= 1) {
        pl.kickT = 0;
        pl.kick = null;
      }
    }
    if (pl.sk) {
      const sk = pl.sk;
      sk.t += dt;
      const u = sk.t / SK[sk.type].dur;
      if (!sk.done && u >= SK[sk.type].strike) {
        sk.done = true;
        skillStrike(sk);
      }
      if (u >= 1) {
        endSkill(sk);
      } else {
        pl.y = -skillArc(sk.type, u, jumpH, S) * S;
      }
    } else {
      if (pl.slideT === 0 && grounded() && ctl.slideBuf > 0 && !pl.charging && pl.kickT === 0) {
        pl.slideT = 1e-4;
        pl.slideDir = pl.face;
        slideHit = false;
        ctl.slideBuf = 0;
        puff(pl.x, groundY, 4);
      } else if (pl.slideT === 0 && grounded() && ctl.jumpBuf > 0) {
        pl.vy = -V0;
        pl.y = -1e-3;
        pl.cut = false;
        ctl.jumpBuf = 0;
        pl.land = 0;
        puff(pl.x, groundY, 3);
      }
      if (pl.y < 0 || pl.vy < 0) {
        pl.vy += GJ * dt;
        pl.y += pl.vy * dt;
        if (!ctl.jumpHeld && pl.vy < 0 && !pl.cut) {
          pl.vy *= 0.55;
          pl.cut = true;
        }
        if (pl.y >= 0) {
          pl.y = 0;
          pl.vy = 0;
          pl.cut = false;
          pl.land = LAND_T;
          puff(pl.x, groundY, 4);
        }
      }
    }
    if (pl.slideT > 0) {
      pl.slideT += dt;
      const u = pl.slideT / SLIDE_T;
      if (u >= 1) {
        pl.slideT = 0;
        pl.vx = 0;
      } else {
        pl.vx = pl.slideDir * ((3 * SLIDE_D * BODY_H * S) / SLIDE_T) * (1 - u) * (1 - u);
      }
    } else if (!pl.sk) {
      const sp = (pl.charging ? 0.6 : 1) * 0.9;
      const target = dirIn * RUN * S * sp;
      const a = (grounded() ? (target ? ACC : DEC) : target ? AIR_ACC : AIR_DRAG) * S * dt;
      pl.vx += clamp(target - pl.vx, -a, a);
    } else if (pl.sk && SK[pl.sk.type].ground) {
      pl.vx = groundSkillVx(pl.sk, pl.sk.t / SK[pl.sk.type].dur);
    } else {
      const a = DEC * S * dt;
      pl.vx += clamp(0 - pl.vx, -a, a);
    }
    pl.x += pl.vx * dt;
    if (pl.x < minX) {
      pl.x = minX;
      if (pl.vx < 0) pl.vx = 0;
    } else if (pl.x > maxX) {
      pl.x = maxX;
      if (pl.vx > 0) pl.vx = 0;
    }
    if (pl.sk && pl.sk.carry) {
      carryBall(pl.sk, pl.sk.t / SK[pl.sk.type].dur);
    }
  }

  function stepBall(dt: number) {
    if (pinned) {
      ball.vx = 0;
      ball.vy = 0;
      return;
    }
    if (ball.carry) {
      ball.rot += (pl.vx / rr) * dt;
      return;
    }
    const res = stepBallState(ball, dt, {
      W,
      S,
      groundY,
      GB,
      gh,
      rr,
      goalL,
      goalR,
    });
    if (res.bounced) {
      puff(ball.x, groundY, 2);
    }
    if (res.crossbar && !reduce) {
      rings.push({ x: res.crossbar ? (ball.x < W / 2 ? goalL.mouth : goalR.mouth) : ball.x, y: groundY - gh, t: 0 });
    }
    if (res.scored) {
      scored(res.scored);
    }
    if (ball.inGoal && ball.timer > 1.5) {
      placeBall();
    }
  }

  function poseWalk(): PlayerPose {
    const sw = Math.sin(pl.phase);
    const cw = Math.cos(pl.phase);
    const w = pl.w;
    const amp = 0.5 + 0.14 * pl.run;
    const a = pl.airW;
    const base = makePose({
      lean: 0.05 + 0.08 * pl.run,
      la: { a: 0.07 + amp * sw * w, b: 0.02 + 0.9 * Math.max(0, cw) * w },
      lb: { a: -0.07 - amp * sw * w, b: 0.02 + 0.9 * Math.max(0, -cw) * w },
      aa: { a: -amp * sw * w + 0.15, b: 0.5 * w + 0.2 },
      ab: { a: amp * sw * w - 0.15, b: 0.5 * w + 0.2 },
    });
    if (a > 0.01) {
      const fall = clamp(pl.vy / (V0 || 1), 0, 1);
      const j = makePose({
        lean: 0.1,
        la: { a: 0.62, b: 1.0 - 0.55 * fall },
        lb: { a: -0.3, b: 0.3 },
        aa: { a: 1.0, b: 0.3 },
        ab: { a: -1.0, b: 0.3 },
      });
      const m = (x: LimbAngles, y: LimbAngles): LimbAngles => ({
        a: lerp(x.a, y.a, a),
        b: lerp(x.b, y.b, a),
      });
      return {
        ...base,
        lean: lerp(base.lean, j.lean, a),
        la: m(base.la, j.la),
        lb: m(base.lb, j.lb),
        aa: m(base.aa, j.aa),
        ab: m(base.ab, j.ab),
      };
    }
    return base;
  }

  function poseOf(): PlayerPose {
    if (pl.dbg) {
      const d = pl.dbg;
      return d.kind === 'stepover'
        ? poseStepover(d.u, pl.face)
        : d.kind === 'roulette'
          ? poseRoulette(d.u, pl.face)
          : d.kind === 'cruyff'
            ? poseCruyff(d.u, pl.face)
            : d.kind === 'slide'
              ? poseSlide(d.u)
              : d.kind === 'rainbow'
                ? poseRainbow(d.u)
                : d.kind === 'bicycle'
                  ? poseBicycle(d.u)
                  : d.kind === 'flip'
                    ? poseFlip(d.u)
                    : d.kind === 'kick'
                      ? poseKick(d.u, d.c ?? 0.6)
                      : d.kind === 'charge'
                        ? poseCharge(d.c ?? 0.7)
                        : d.kind === 'cheer'
                          ? poseCheer(d.u)
                          : poseWalk();
    }
    if (pl.sk) {
      const u = pl.sk.t / SK[pl.sk.type].dur;
      const t = pl.sk.type;
      return t === 'rainbow'
        ? poseRainbow(u)
        : t === 'bicycle'
          ? poseBicycle(u)
          : t === 'stepover'
            ? poseStepover(u, pl.sk.face0)
            : t === 'roulette'
              ? poseRoulette(u, pl.sk.face0)
              : t === 'cruyff'
                ? poseCruyff(u, pl.sk.face0)
                : poseFlip(u);
    }
    if (pl.slideT > 0) return poseSlide(pl.slideT / SLIDE_T);
    if (pl.kickT > 0 && pl.kick) return poseKick(pl.kickT / KICK_T, pl.kick.c);
    if (pl.charging) return poseCharge(clamp((pl.chargeT - TAP_MAX) / (HOLD_FULL - TAP_MAX), 0, 1));
    if (pl.cheer > 0 && grounded()) return poseCheer(1.1 - pl.cheer);
    const p = poseWalk();
    if (pl.land > 0) p.hipH = HIP0 - 3 * (pl.land / LAND_T);
    return p;
  }

  function update(dt: number) {
    clock += dt;
    pAcc += dt;
    while (pAcc >= STEP) {
      stepPlayer(STEP);
      contact();
      stepBall(STEP);
      pAcc -= STEP;
    }
    const sp = Math.abs(pl.vx) / S;
    const onG = grounded() && !pl.slideT && !pl.sk;
    pl.w += ((onG ? clamp(sp / 40, 0, 1) : 0) - pl.w) * Math.min(1, dt * 10);
    pl.run = clamp((sp - WALK) / (RUN - WALK), 0, 1);
    pl.airW += ((pl.y < 0 && !pl.sk ? 1 : 0) - pl.airW) * Math.min(1, dt * 14);
    if (onG) pl.phase += dt * sp * 0.15;
    if (pl.land > 0) pl.land = Math.max(0, pl.land - dt);
    goalL.t += dt;
    goalR.t += dt;
    for (const p of parts) {
      p.life += dt;
      p.vy += W * 0.8 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    parts = parts.filter((p) => p.life < p.max);
    for (const r of rings) r.t += dt;
    rings = rings.filter((r) => r.t < 0.5);
  }

  // ---- drawing ----
  function line(x1: number, y1: number, x2: number, y2: number) {
    if (!ctx) return;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  function drawPitch() {
    if (!ctx) return;
    const standTop = 4 * S;
    const adH = 7 * S;
    const standBot = horizonY - adH;
    ctx.fillStyle = R.stand;
    ctx.fillRect(0, standTop, W, standBot - standTop);
    ctx.strokeStyle = R.light;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.5;
    for (let i = 1; i < 4; i++) {
      const y = lerp(standTop, standBot, i / 4);
      line(0, y + 0.5, W, y + 0.5);
    }
    ctx.globalAlpha = 1;

    const n = Math.round(clamp(W / 5, 90, 260));
    const cheer = pl.cheer > 0 || goalL.t < 1.2 || goalR.t < 1.2;
    for (let i = 0; i < n; i++) {
      const c = CROWD[i];
      const x = c.u * W;
      const y =
        lerp(standTop + 3 * S, standBot - 2 * S, c.v) +
        (cheer && !reduce ? Math.sin(clock * 14 + c.ph) * 1.6 : 0);
      ctx.fillStyle = c.hi ? R.crowdHi : R.crowd;
      ctx.fillRect(x, y, 2.2 * S, 2.6 * S);
    }

    // floodlight pylons
    ctx.strokeStyle = R.light;
    ctx.lineWidth = 1.4 * S;
    for (const lx of [W * 0.22, W * 0.78]) {
      line(lx, standBot, lx, standTop - 2 * S);
      ctx.fillStyle = R.light;
      ctx.fillRect(lx - 7 * S, standTop - 5 * S, 14 * S, 4 * S);
    }

    // advertising-board strip
    ctx.fillStyle = R.ad;
    ctx.fillRect(0, standBot, W, adH);
    ctx.fillStyle = C.line;
    ctx.globalAlpha = 0.6;
    for (let x = 6 * S; x < W; x += 34 * S) {
      ctx.fillRect(x, standBot + 2.2 * S, 18 * S, 2.4 * S);
    }
    ctx.globalAlpha = 1;

    // mown-stripe turf band
    const stripe = W / 12;
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = i % 2 ? R.turfA : R.turfB;
      ctx.fillRect(Math.floor(i * stripe), horizonY, Math.ceil(stripe) + 1, H - horizonY);
    }
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = R.blade;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 90; i++) {
      const c = CROWD[i + 100];
      const x = c.u * W;
      const y = horizonY + 4 * S + c.v * (H - horizonY - 6 * S);
      ctx.moveTo(x, y);
      ctx.lineTo(x + (c.hi ? 1.4 : -1.2) * S, y - 3.2 * S);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;

    // pitch markings
    ctx.strokeStyle = R.mark;
    ctx.lineWidth = 1.6 * S;
    const cx = W / 2;
    const top = horizonY + 3 * S;
    const bot = H - 3 * S;
    line(cx, top, cx, bot);
    ctx.beginPath();
    ctx.ellipse(cx, groundY - 2 * S, 50 * S, 13 * S, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = R.mark;
    ctx.beginPath();
    ctx.ellipse(cx, groundY - 2 * S, 2.2 * S, 1.2 * S, 0, 0, Math.PI * 2);
    ctx.fill();

    for (const g of [goalL, goalR]) {
      const bx = g.side < 0 ? g.back + 96 * S : g.back - 96 * S;
      ctx.beginPath();
      ctx.moveTo(g.back, top);
      ctx.lineTo(bx, top);
      ctx.lineTo(bx, bot);
      ctx.lineTo(g.back, bot);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(
        g.side < 0 ? g.back + 64 * S : g.back - 64 * S,
        groundY - 2 * S,
        1.8 * S,
        1 * S,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    // corner flags
    for (const fx of [4 * S, W - 4 * S]) {
      ctx.strokeStyle = R.mark;
      ctx.lineWidth = 1.4 * S;
      line(fx, horizonY + 1, fx, horizonY - 10 * S);
      ctx.fillStyle = C.fill;
      ctx.beginPath();
      ctx.moveTo(fx, horizonY - 10 * S);
      ctx.lineTo(fx + (fx < W / 2 ? 6 : -6) * S, horizonY - 7.5 * S);
      ctx.lineTo(fx, horizonY - 5 * S);
      ctx.fill();
    }
  }

  function drawGoal(g: FootballGoal) {
    if (!ctx) return;
    const gy = groundY;
    const back = g.back;
    const mouth = g.mouth;
    const topF = gy - gh;
    const topB = gy - gh + 10 * S;
    const s = g.side;
    const amp = !reduce && g.t < 1.2 ? 5 * S * Math.exp(-g.t * 3.2) : 0;
    const ph = g.t * 30;

    ctx.save();
    ctx.fillStyle = R.shadow;
    ctx.fillRect(Math.min(back, mouth) - 2 * S, gy, Math.abs(mouth - back) + 4 * S, 3 * S);
    ctx.lineCap = 'round';
    ctx.strokeStyle = R.net;
    ctx.lineWidth = 1;
    const nv = 8;
    const nh = 8;
    for (let i = 1; i < nv; i++) {
      const k = i / nv;
      const x = lerp(mouth, back, k);
      const y0 = lerp(topF, topB, k);
      const off = amp * Math.sin(ph - i * 0.9) * (ball.inGoal === s ? 1 : 0.4);
      line(x + off, y0, x + off, gy);
    }
    for (let j = 1; j < nh; j++) {
      const y = gy - (gh * j) / nh;
      ctx.beginPath();
      for (let i = 0; i <= nv; i++) {
        const k = i / nv;
        const x = lerp(mouth, back, k);
        const top = lerp(topF, topB, k);
        if (y < top) break;
        const off = amp * Math.sin(ph - i * 0.9 + j) * (ball.inGoal === s ? 1 : 0.4);
        if (i === 0) ctx.moveTo(x + off, y);
        else ctx.lineTo(x + off, y);
      }
      ctx.stroke();
    }
    ctx.strokeStyle = R.netHi;
    ctx.lineWidth = 2.2 * S;
    line(mouth, topF, back, topB);
    line(back, topB, back, gy);
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 3.2 * S;
    line(mouth, gy, mouth, topF);
    ctx.beginPath();
    ctx.arc(mouth, topF, 1.8 * S, 0, Math.PI * 2);
    ctx.fillStyle = C.ink;
    ctx.fill();

    // sign above the goal
    const sx = lerp(mouth, back, 0.5);
    const sy = topF - 16 * S;
    const sw = 50 * S;
    const sh = 11 * S;
    ctx.fillStyle = R.ad;
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1.2;
    ctx.fillRect(sx - sw / 2, sy, sw, sh);
    ctx.strokeRect(sx - sw / 2, sy, sw, sh);
    ctx.fillStyle = C.ink;
    ctx.font = `700 ${Math.round(8 * S)}px ${C.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s > 0 ? 'UPLOAD' : 'IMPORT', sx, sy + sh / 2 + 0.5);
    ctx.restore();
  }

  function drawGoalNetFront(g: FootballGoal) {
    if (!ctx || ball.inGoal !== g.side) return;
    ctx.strokeStyle = R.net;
    ctx.lineWidth = 1;
    const x0 = Math.min(g.back, g.mouth);
    const x1 = Math.max(g.back, g.mouth);
    for (let i = 0; i < 6; i++) {
      line(x0, groundY - gh + (i * gh) / 6, x1, groundY - gh + 10 * S + (i * (gh - 10 * S)) / 6);
    }
  }

  function drawBall() {
    if (!ctx) return;
    const r = rr;
    const a = ball.fade;
    const hgt = clamp((groundY - ball.y - r) / (60 * S), 0, 1);
    ctx.fillStyle = `rgba(0,0,0,${(0.28 * (1 - 0.6 * hgt)).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(ball.x, groundY + 1.5 * S, r * (1 - 0.25 * hgt), r * 0.32, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(ball.x, ball.y);
    ctx.rotate(ball.rot);
    ctx.fillStyle = C.ink;
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1.3 * S;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = C.deep;
    ctx.strokeStyle = C.deep;
    ctx.lineWidth = 1 * S;
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const t = (i / 5) * Math.PI * 2 - Math.PI / 2;
      const x = Math.cos(t) * r * 0.36;
      const y = Math.sin(t) * r * 0.36;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    for (let i = 0; i < 5; i++) {
      const t = (i / 5) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(t) * r * 0.36, Math.sin(t) * r * 0.36);
      ctx.lineTo(Math.cos(t) * r * 0.86, Math.sin(t) * r * 0.86);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPlayer() {
    if (!ctx) return;
    const p = poseOf();
    const hgt = clamp(-pl.y / Math.max(1, jumpH), 0, 1);
    ctx.fillStyle = `rgba(0,0,0,${(0.24 * (1 - 0.6 * hgt)).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(pl.x, groundY + 1.5 * S, (p.rot ? 22 : 14) * S * (1 - 0.3 * hgt), 2.6 * S * (1 - 0.3 * hgt), 0, 0, Math.PI * 2);
    ctx.fill();

    const bob = reduce || pl.w > 0.05 || pl.y < 0 || p.rot ? 0 : Math.sin(performance.now() / 700) * 0.5;
    ctx.save();
    ctx.translate(pl.x, groundY + pl.y - p.hipH * S + bob);
    ctx.scale((p.fx !== undefined ? p.fx : pl.face) * S, S);
    ctx.rotate(p.rot);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const sh = { x: Math.sin(p.lean) * TORSO, y: -Math.cos(p.lean) * TORSO };
    const LB = legPts(p.lb.a, p.lb.b);
    const LA = legPts(p.la.a, p.la.b);
    const AB = armPts(sh, p.ab.a, p.ab.b);
    const AA = armPts(sh, p.aa.a, p.aa.b);

    const limb = (o: { x: number; y: number }, p1: { x: number; y: number }, p2: { x: number; y: number }) => {
      ctx.beginPath();
      ctx.moveTo(o.x, o.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    };
    const boot = (L: ReturnType<typeof legPts>) => {
      ctx.fillStyle = C.fill;
      ctx.beginPath();
      ctx.arc(L.f.x, L.f.y, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2.5;
      line(L.f.x, L.f.y, L.f.x + Math.cos(L.s) * 4.5, L.f.y - Math.sin(L.s) * 4.5);
    };

    // far limbs at 72% opacity
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 2.5;
    ctx.globalAlpha = 0.72;
    limb({ x: 0, y: 0 }, LB.k, LB.f);
    boot(LB);
    limb(sh, AB.e, AB.h);

    // torso & shirt
    ctx.globalAlpha = 1;
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 2.5;
    line(0, 0, sh.x, sh.y);
    ctx.strokeStyle = C.fill;
    ctx.lineWidth = 6;
    line(sh.x * 0.1, -TORSO * 0.1, sh.x * 0.96, sh.y * 0.96 + 1);

    // near leg & shorts
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 2.5;
    limb({ x: 0, y: 0 }, LA.k, LA.f);
    boot(LA);
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 5.5;
    line(0, 0, LA.k.x * 0.55, LA.k.y * 0.55);
    line(0, 0, LB.k.x * 0.55, LB.k.y * 0.55);

    // head & near arm
    ctx.strokeStyle = C.ink;
    ctx.lineWidth = 2.5;
    const hc = { x: sh.x + Math.sin(p.lean) * (HEAD + 2), y: sh.y - Math.cos(p.lean) * (HEAD + 2) };
    ctx.fillStyle = C.panel;
    ctx.beginPath();
    ctx.arc(hc.x, hc.y, HEAD, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    limb(sh, AA.e, AA.h);
    ctx.restore();

    if (pl.charging && !pl.dbg) {
      const c = clamp(pl.chargeT / HOLD_FULL, 0, 1);
      const w = 34 * S;
      const x = pl.x - w / 2;
      const y = groundY + pl.y - (BODY_H + 10) * S;
      ctx.fillStyle = C.deep;
      ctx.fillRect(x, y, w, 4 * S);
      ctx.fillStyle = C.fill;
      ctx.fillRect(x, y, w * c, 4 * S);
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, w, 4 * S);
      ctx.fillStyle = C.line;
      ctx.fillRect(x + w * (TAP_MAX / HOLD_FULL), y - 1.5 * S, 1, 7 * S);
    }
  }

  function draw() {
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawPitch();
    drawGoal(goalL);
    drawGoal(goalR);
    drawPlayer();
    drawBall();
    ctx.globalAlpha = 0.9;
    drawGoalNetFront(goalL);
    drawGoalNetFront(goalR);
    ctx.globalAlpha = 1;

    for (const p of parts) {
      ctx.globalAlpha = 1 - p.life / p.max;
      ctx.fillStyle = p.c;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const r of rings) {
      ctx.globalAlpha = 1 - r.t / 0.5;
      ctx.strokeStyle = C.fill;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(r.x, r.y, 6 + r.t * 90 * S, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    const t = `GOALS ${goals}${pl.charging ? `   POWER ${Math.round(clamp(pl.chargeT / HOLD_FULL, 0, 1) * 100)}%` : ''}`;
    if (t !== hudText && hud) {
      hudText = t;
      hud.textContent = t;
    }
  }

  function frame(now: number) {
    if (!isVisible || !isIntersecting) {
      animId = null;
      return;
    }
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    if (!frozen) update(dt);
    draw();
    animId = requestAnimationFrame(frame);
  }

  function startLoop() {
    if (animId !== null) return;
    lastTime = performance.now();
    animId = requestAnimationFrame(frame);
  }

  function stopLoop() {
    if (animId !== null) {
      cancelAnimationFrame(animId);
      animId = null;
    }
  }

  // ---- Input handlers (active directly whenever upload pitch is visible; yields to inputs, modals, and focused controls) ----
  const DIRECTION_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

  function isElementHidden(el: HTMLElement | null): boolean {
    if (!el) return true;
    if (el.classList.contains('hidden')) return true;
    if (el.getAttribute('aria-hidden') === 'true') return true;
    return window.getComputedStyle(el).display === 'none';
  }

  function isPitchActive(): boolean {
    if (typeof document === 'undefined') return false;
    if (!dropzone.isConnected) return false;
    if (dropzone.closest('.hidden')) return false;
    const style = window.getComputedStyle(dropzone);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = dropzone.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;

    const modalIds = [
      'live-preview-modal',
      'git-push-modal',
      'onboarding-wizard-overlay',
      'command-palette-backdrop',
    ];
    for (const id of modalIds) {
      const modal = document.getElementById(id);
      if (modal && !isElementHidden(modal)) return false;
    }

    const openDialog = document.querySelector(
      '[role="dialog"]:not(.hidden):not([aria-hidden="true"]), dialog[open]'
    ) as HTMLElement | null;
    if (openDialog && !isElementHidden(openDialog)) return false;

    return true;
  }

  function isEditableElement(el: HTMLElement | null): boolean {
    if (!el) return false;
    if (
      el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable
    ) {
      return true;
    }
    return Boolean(el.closest('[contenteditable="true"]'));
  }

  function shouldHandleKeyDown(e: KeyboardEvent): boolean {
    if (e.altKey || e.ctrlKey || e.metaKey) return false;
    if (!isPitchActive()) return false;

    const active = document.activeElement as HTMLElement | null;
    const target = e.target as HTMLElement | null;
    if (isEditableElement(active) || isEditableElement(target)) return false;

    const focused =
      active && active !== document.body && active !== document.documentElement ? active : target;

    if (e.key === 'Shift') return true;

    if (DIRECTION_KEYS.includes(e.key)) {
      if (
        focused &&
        focused !== dropzone &&
        focused.closest('[role="tablist"], [role="menu"], [role="listbox"], [role="radiogroup"], [role="slider"]')
      ) {
        return false;
      }
      return true;
    }

    if (e.key === ' ' || e.key === 'Enter') {
      if (focused && focused !== dropzone && !dropzone.contains(focused)) {
        const interactive = focused.closest(
          'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"]'
        );
        if (interactive && interactive !== dropzone) {
          return false;
        }
      }
      return true;
    }

    return false;
  }

  function press(k: string, shift: boolean) {
    if (k === 'ArrowUp') {
      if (shift) startSkill('up');
      else {
        ctl.jumpBuf = 0.14;
        ctl.jumpHeld = true;
      }
    } else if (k === 'ArrowDown') {
      if (shift) startSkill('down');
      else ctl.slideBuf = 0.14;
    } else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      if (shift) startSkill(k);
    } else if (k === 'Space') {
      if (!pl.charging && !pl.slideT && pl.kickT === 0 && !pl.sk) {
        pl.charging = true;
        pl.chargeT = 0;
        say('charging the kick');
      }
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!shouldHandleKeyDown(e)) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      filePicker?.click();
      return;
    }
    if (e.key === 'Shift') {
      keys.add('Shift');
      return;
    }
    if (DIRECTION_KEYS.includes(e.key)) {
      e.preventDefault();
      if (!e.repeat) {
        keys.add(e.key);
        press(e.key, e.shiftKey);
      }
      return;
    }
    if (e.key === ' ') {
      e.preventDefault();
      if (!e.repeat) press('Space', e.shiftKey);
    }
  }

  function onKeyUp(e: KeyboardEvent) {
    if (e.key === 'Shift') keys.delete('Shift');
    if (DIRECTION_KEYS.includes(e.key)) {
      keys.delete(e.key);
      if (e.key === 'ArrowUp') ctl.jumpHeld = false;
    }
    if (e.key === ' ' && pl.charging) {
      releaseKick();
    }
  }

  const dropKeys = () => {
    keys.clear();
    ctl.jumpHeld = false;
    ctl.jumpBuf = 0;
    ctl.slideBuf = 0;
    pl.charging = false;
  };

  function onDropzonePointerDown(e: PointerEvent) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try {
      dropzone.focus({ preventScroll: true });
    } catch {}
    if (armed) {
      e.preventDefault();
      armed = false;
      contBtn?.classList.remove('on');
      filePicker?.click();
    }
  }

  function onContClick() {
    armed = false;
    contBtn?.classList.remove('on');
    filePicker?.click();
  }

  // ---- Drag & Drop real files (strictly on #file-dropzone box) ----
  function onDragOver(e: DragEvent) {
    e.preventDefault();
    dropzone.classList.add('border-read-accent', 'bg-read-accent/5');
  }

  function onDragLeave() {
    dropzone.classList.remove('border-read-accent', 'bg-read-accent/5');
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    dropzone.classList.remove('border-read-accent', 'bg-read-accent/5');
    if (e.dataTransfer?.files && e.dataTransfer.files[0]) {
      handleLoadedFile(e.dataTransfer.files[0]);
      takeFiles(e.dataTransfer.files);
    }
  }

  function onGlobalKeyDown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      filePicker?.click();
    }
  }

  function onPickerChange() {
    armed = false;
    if (filePicker?.files && filePicker.files[0]) {
      handleLoadedFile(filePicker.files[0]);
      takeFiles(filePicker.files);
    }
  }

  function onPickerCancel() {
    armed = false;
    pickerBusy = false;
    contBtn?.classList.remove('on');
    say('ready');
    announce('ready');
  }

  // ---- Touch pad wiring ----
  const padCleanup: Array<() => void> = [];
  if (padEl) {
    padEl.querySelectorAll<HTMLElement>('[data-pad]').forEach((b) => {
      const k = b.dataset.pad;
      if (!k) return;
      const key = k === 'kick' ? 'Space' : k;
      const down = (e: PointerEvent) => {
        e.preventDefault();
        try {
          b.setPointerCapture(e.pointerId);
        } catch {}
        if (key === 'Space') {
          press('Space', false);
        } else {
          keys.add(key);
          press(key, false);
        }
        b.classList.add('on');
      };
      const up = () => {
        b.classList.remove('on');
        if (key === 'Space') {
          releaseKick();
        } else {
          keys.delete(key);
          if (key === 'ArrowUp') ctl.jumpHeld = false;
        }
      };
      b.addEventListener('pointerdown', down);
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
      padCleanup.push(() => {
        b.removeEventListener('pointerdown', down);
        b.removeEventListener('pointerup', up);
        b.removeEventListener('pointercancel', up);
        b.removeEventListener('lostpointercapture', up);
      });
    });
  }

  // ---- Observers & Lifecycle ----
  const resizeObserver = new ResizeObserver(() => resize());
  resizeObserver.observe(dropzone);

  const intersectionObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      isIntersecting = entry.isIntersecting;
      if (isIntersecting && isVisible) {
        resize();
        startLoop();
        draw();
      } else {
        stopLoop();
      }
    }
  });
  intersectionObserver.observe(dropzone);

  function onVisibilityChange() {
    isVisible = !document.hidden;
    if (document.hidden) dropKeys();
    if (isVisible && isIntersecting) {
      resize();
      startLoop();
      draw();
    } else {
      stopLoop();
    }
  }
  document.addEventListener('visibilitychange', onVisibilityChange);

  const onWindowResize = () => resize();
  window.addEventListener('resize', onWindowResize);

  const onTabChange = () => {
    dropKeys();
    isVisible = !document.hidden;
    isIntersecting = true;
    resize();
    startLoop();
    draw();
  };
  window.addEventListener('pomegranate:switch-tab', onTabChange);
  window.addEventListener('pomegranate:tab-switched', onTabChange);
  document.addEventListener('astro:page-load', onTabChange);

  const onWakeUp = () => {
    if (animId === null) startLoop();
  };
  dropzone.addEventListener('pointerenter', onWakeUp);
  dropzone.addEventListener('focus', onWakeUp);

  const themeMutationObserver = new MutationObserver(() => {
    readTokens();
    draw();
  });
  themeMutationObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-mode', 'class'],
  });

  const onThemeCustomEvent = () => {
    readTokens();
    draw();
  };
  window.addEventListener('theme-change', onThemeCustomEvent);
  window.addEventListener('pomegranate:theme-change', onThemeCustomEvent);
  window.addEventListener('theme-pack-change', onThemeCustomEvent);

  const onMotionChange = () => {
    reduce = motionMq ? motionMq.matches : false;
  };
  motionMq?.addEventListener?.('change', onMotionChange);

  const onWindowBlur = () => dropKeys();
  window.addEventListener('blur', onWindowBlur);

  dropzone.addEventListener('pointerdown', onDropzonePointerDown);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  dropzone.addEventListener('dragenter', onDragOver);
  dropzone.addEventListener('dragover', onDragOver);
  dropzone.addEventListener('dragleave', onDragLeave);
  dropzone.addEventListener('drop', onDrop);
  contBtn?.addEventListener('click', onContClick);

  window.addEventListener('keydown', onGlobalKeyDown);
  filePicker?.addEventListener('change', onPickerChange);
  filePicker?.addEventListener('cancel', onPickerCancel);

  resize();
  draw();
  startLoop();
  trackTimeout(() => {
    resize();
    draw();
  }, 50);
  trackTimeout(() => {
    resize();
    draw();
  }, 200);

  const devHook = {
    state: () => {
      const p = poseOf();
      return {
        x: pl.x,
        y: pl.y,
        vx: pl.vx,
        face: pl.face,
        sliding: pl.slideT > 0,
        skill: pl.sk ? pl.sk.type : null,
        charging: pl.charging,
        hipY: groundY + pl.y - p.hipH * S,
        reachPx: REACH * S,
        minX,
        maxX,
        W,
        H,
        S,
        groundY,
        jumpH,
        bodyH: BODY_H * S,
        rot: p.rot,
        fx: p.fx,
        armed,
        goalL: { ...goalL },
        goalR: { ...goalR },
      };
    },
    ball: () => ({
      x: ball.x,
      y: ball.y,
      vx: ball.vx,
      vy: ball.vy,
      inGoal: ball.inGoal,
      r: rr,
      floor: groundY - rr,
    }),
    stats: () => ({ goals, kicks }),
    setBall: (x: number, y: number, vx = 0, vy = 0) => {
      ball.x = x;
      ball.y = y;
      ball.vx = vx;
      ball.vy = vy;
      ball.inGoal = 0;
      ball.fade = 1;
    },
    setPlayer: (x: number, face?: number) => {
      pl.x = clamp(x, minX, maxX);
      if (face) pl.face = face;
    },
    resetBall: () => placeBall(),
    setTheme: (tName: string, mode?: 'dark' | 'light') => {
      document.documentElement.setAttribute('data-theme', tName);
      if (mode) {
        document.documentElement.setAttribute('data-mode', mode);
        document.documentElement.classList.toggle('dark', mode === 'dark');
        document.documentElement.classList.toggle('light', mode === 'light');
      }
      readTokens();
      draw();
    },
    readTokens,
    freeze: (on: boolean) => {
      frozen = !!on;
    },
    pin: (on: boolean) => {
      pinned = !!on;
    },
    pose: (kind: string | null, u = 0, c?: number) => {
      pl.dbg = kind ? { kind, u, c } : null;
      draw();
    },
    takeFiles,
  };

  const exposeHook =
    typeof window !== 'undefined' &&
    (import.meta.env?.DEV || import.meta.env?.MODE === 'test');
  if (exposeHook) {
    (window as any).__football = devHook;
  }

  return {
    destroy: () => {
      stopLoop();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      themeMutationObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('pomegranate:switch-tab', onTabChange);
      window.removeEventListener('pomegranate:tab-switched', onTabChange);
      document.removeEventListener('astro:page-load', onTabChange);
      dropzone.removeEventListener('pointerenter', onWakeUp);
      dropzone.removeEventListener('focus', onWakeUp);
      window.removeEventListener('theme-change', onThemeCustomEvent);
      window.removeEventListener('pomegranate:theme-change', onThemeCustomEvent);
      window.removeEventListener('theme-pack-change', onThemeCustomEvent);
      motionMq?.removeEventListener?.('change', onMotionChange);
      window.removeEventListener('blur', onWindowBlur);
      dropzone.removeEventListener('pointerdown', onDropzonePointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      dropzone.removeEventListener('dragenter', onDragOver);
      dropzone.removeEventListener('dragover', onDragOver);
      dropzone.removeEventListener('dragleave', onDragLeave);
      dropzone.removeEventListener('drop', onDrop);
      contBtn?.removeEventListener('click', onContClick);
      window.removeEventListener('keydown', onGlobalKeyDown);
      filePicker?.removeEventListener('change', onPickerChange);
      filePicker?.removeEventListener('cancel', onPickerCancel);
      padCleanup.forEach((fn) => fn());
      timers.forEach((id) => clearTimeout(id));
      timers.length = 0;
      dropKeys();
      if (exposeHook && (window as any).__football === devHook) {
        delete (window as any).__football;
      }
    },
    resize,
    releaseKick,
    takeFiles,
    openPicker,
    getState: () => ({
      goals,
      kicks,
      armed,
      ball: devHook.ball(),
      player: {
        x: pl.x,
        y: pl.y,
        vx: pl.vx,
        face: pl.face,
        sliding: pl.slideT > 0,
        skill: pl.sk ? pl.sk.type : null,
        charging: pl.charging,
      },
    }),
  };
}
