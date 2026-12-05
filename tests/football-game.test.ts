import { describe, it, expect } from 'vitest';
import {
  LEG,
  TORSO,
  HEAD,
  ARM,
  HIP0,
  BODY_H,
  REACH,
  WALK,
  RUN,
  ACC,
  DEC,
  AIR_ACC,
  AIR_DRAG,
  JUMP_T,
  JUMP_FRAC,
  LAND_T,
  SLIDE_T,
  SLIDE_D,
  KICK_T,
  STRIKE_U,
  TAP_MAX,
  HOLD_FULL,
  HOLD_MAX,
  STEP,
  BALL_GRAV_MULT,
  BALL_ROLL_DECEL_MULT,
  BALL_BOUNCE_RESTITUTION,
  BALL_REST_VY,
  BALL_AIR_DRAG,
  SK,
  clamp,
  lerp,
  easeIO,
  easeO,
  easeI,
  legPts,
  armPts,
  yawOf,
  skillArc,
  poseKick,
  poseCharge,
  poseSlide,
  poseRainbow,
  poseBicycle,
  poseFlip,
  poseStepover,
  poseRoulette,
  poseCruyff,
  poseCheer,
  computeKickParams,
  computeLaunchVelocity,
  detectGoalCrossing,
  stepBallState,
  toRGB,
  mixRGB,
  resolvePitchColors,
  resolveThemeTokens,
  type FootballBall,
  type FootballGoal,
} from '../src/components/dashboard/football-game';

describe('Football Pitch Upload Game Physics & Contracts', () => {
  it('preserves exact prototype rig and movement constants', () => {
    expect(LEG).toBe(13);
    expect(TORSO).toBe(24);
    expect(HEAD).toBe(7.5);
    expect(ARM).toBe(17);
    expect(HIP0).toBe(26);
    expect(BODY_H).toBe(67);
    expect(REACH).toBe(65);
    expect(WALK).toBe(70);
    expect(RUN).toBe(104);
    expect(ACC).toBe(1200);
    expect(DEC).toBe(1500);
    expect(AIR_ACC).toBe(520);
    expect(AIR_DRAG).toBe(160);
    expect(JUMP_T).toBe(0.62);
    expect(JUMP_FRAC).toBe(0.78);
    expect(LAND_T).toBe(0.14);
    expect(SLIDE_T).toBe(0.6);
    expect(SLIDE_D).toBe(1.9);
    expect(KICK_T).toBe(0.22);
    expect(STRIKE_U).toBe(0.42);
    expect(TAP_MAX).toBe(0.18);
    expect(HOLD_FULL).toBe(1.05);
    expect(HOLD_MAX).toBe(1.3);
    expect(STEP).toBe(1 / 120);
    expect(BALL_GRAV_MULT).toBe(2.7);
    expect(BALL_ROLL_DECEL_MULT).toBe(0.55);
    expect(BALL_BOUNCE_RESTITUTION).toBe(0.52);
    expect(BALL_REST_VY).toBe(70);
    expect(BALL_AIR_DRAG).toBe(0.12);
    expect(SK.rainbow.dur).toBe(0.7);
    expect(SK.bicycle.dur).toBe(1.1);
    expect(SK.flip.dur).toBe(0.9);
    expect(SK.stepover.dur).toBe(0.85);
    expect(SK.roulette.dur).toBe(0.9);
    expect(SK.cruyff.dur).toBe(0.8);
  });

  it('computes kick angle and speed monotonically with hold charge', () => {
    const W = 900;
    const tap = computeKickParams(0.5, true, W);
    expect(tap.th).toBe(0);
    expect(tap.sp).toBeCloseTo(0.9 * W);

    const charges = [0, 0.25, 0.5, 0.75, 1.0];
    const results = charges.map((c) => computeKickParams(c, false, W));
    for (let i = 1; i < results.length; i++) {
      expect(results[i].th).toBeGreaterThan(results[i - 1].th);
      expect(results[i].sp).toBeGreaterThan(results[i - 1].sp);
    }
    expect(results[0].th).toBeCloseTo(0.24);
    expect(results[results.length - 1].th).toBeCloseTo(1.0);
    expect(results[0].sp).toBeCloseTo(0.92 * W);
    expect(results[results.length - 1].sp).toBeCloseTo(1.22 * W);
  });

  it('caps launch vertical velocity so the ball apex stays inside the box', () => {
    const W = 800;
    const H = 175;
    const S = clamp(H / 145, 0.8, 1.4);
    const groundY = H - 20 * S;
    const rr = 6.2 * S;
    const GB = W * BALL_GRAV_MULT;
    const ballY = groundY - rr;

    const launched = computeLaunchVelocity(300, -5000, ballY, rr, S, GB);
    const apexRise = (launched.vy * launched.vy) / (2 * GB);
    const minY = ballY - apexRise;
    expect(minY).toBeGreaterThanOrEqual(8 * S + rr - 0.01);
  });

  it('simulates ball gravity, bounce restitution, resting threshold, roll friction, and wall bounds', () => {
    const W = 800;
    const H = 175;
    const S = clamp(H / 145, 0.8, 1.4);
    const groundY = H - 20 * S;
    const rr = 6.2 * S;
    const gh = Math.min(74 * S, groundY - 22 * S);
    const GB = W * BALL_GRAV_MULT;
    const goalL: FootballGoal = { side: -1, back: 6 * S, mouth: 38 * S, t: 9, y: 0 };
    const goalR: FootballGoal = { side: 1, back: W - 6 * S, mouth: W - 38 * S, t: 9, y: 0 };
    const world = { W, S, groundY, GB, gh, rr, goalL, goalR };

    // 1. Bounce restitution & eventual rest
    const b: FootballBall = {
      x: W / 2,
      y: groundY - rr - 40,
      vx: 0,
      vy: 0,
      rot: 0,
      inGoal: 0,
      timer: 0,
      fade: 1,
      carry: false,
    };
    let sawBounce = false;
    for (let i = 0; i < 360; i++) {
      const r = stepBallState(b, STEP, world);
      if (r.bounced) sawBounce = true;
      expect(b.y).toBeGreaterThanOrEqual(rr);
      expect(b.y).toBeLessThanOrEqual(groundY - rr + 0.01);
      expect(b.x).toBeGreaterThanOrEqual(rr);
      expect(b.x).toBeLessThanOrEqual(W - rr);
    }
    expect(sawBounce).toBe(true);
    expect(b.vy).toBe(0);
    expect(b.y).toBeCloseTo(groundY - rr);

    // 2. Ground roll deceleration stops the ball
    const rollBall: FootballBall = {
      x: W / 2,
      y: groundY - rr,
      vx: 200,
      vy: 0,
      rot: 0,
      inGoal: 0,
      timer: 0,
      fade: 1,
      carry: false,
    };
    for (let i = 0; i < 240; i++) {
      stepBallState(rollBall, STEP, world);
    }
    expect(rollBall.vx).toBe(0);
    expect(rollBall.rot).toBeGreaterThan(0);

    // 3. Ceiling clamp & bounce
    const highBall: FootballBall = {
      x: W / 2,
      y: rr + 1,
      vx: 0,
      vy: -500,
      rot: 0,
      inGoal: 0,
      timer: 0,
      fade: 1,
      carry: false,
    };
    stepBallState(highBall, STEP, world);
    expect(highBall.y).toBe(rr);
    expect(highBall.vy).toBeGreaterThan(0);
  });

  it('detects left and right goals below the crossbar and deflects off the crossbar', () => {
    const W = 800;
    const S = 1.2;
    const groundY = 150;
    const rr = 6.2 * S;
    const gh = 70 * S;
    const goalL: FootballGoal = { side: -1, back: 6 * S, mouth: 38 * S, t: 9, y: 0 };
    const goalR: FootballGoal = { side: 1, back: W - 6 * S, mouth: W - 38 * S, t: 9, y: 0 };

    // Right goal below crossbar
    expect(
      detectGoalCrossing(goalR.mouth - 4, goalR.mouth + 4, groundY - 20, rr, groundY, gh, goalR)
    ).toBe('goal');
    // Left goal below crossbar
    expect(
      detectGoalCrossing(goalL.mouth + 4, goalL.mouth - 4, groundY - 20, rr, groundY, gh, goalL)
    ).toBe('goal');
    // Crossbar hit at roofY
    const roofY = groundY - gh;
    expect(
      detectGoalCrossing(goalR.mouth - 4, goalR.mouth + 4, roofY, rr, groundY, gh, goalR)
    ).toBe('crossbar');
    // High over crossbar (above roofY - rr)
    expect(
      detectGoalCrossing(goalR.mouth - 4, goalR.mouth + 4, roofY - rr - 4, rr, groundY, gh, goalR)
    ).toBe('none');
  });

  it('computes leg/arm rig joints and skill poses across u in 0..1', () => {
    const lp = legPts(0, 0);
    expect(lp.k.x).toBeCloseTo(0);
    expect(lp.k.y).toBeCloseTo(LEG);
    expect(lp.f.y).toBeCloseTo(2 * LEG);

    const ap = armPts({ x: 0, y: -TORSO }, 0, 0);
    expect(ap.h.y).toBeCloseTo(-TORSO + ARM);

    // Roulette narrows figure edge-on mid-spin via cos(yaw) (pi/2 occurs around u ~ 0.366)
    const rStart = poseRoulette(0, -1);
    const rEdge = poseRoulette(0.366, -1);
    const rEnd = poseRoulette(1, -1);
    expect(Math.abs(rStart.fx!)).toBeCloseTo(1);
    expect(Math.abs(rEdge.fx!)).toBeLessThan(0.3);
    expect(Math.abs(rEnd.fx!)).toBeCloseTo(1);

    // Cruyff flips facing from +1 to -1
    const cStart = poseCruyff(0, 1);
    const cEnd = poseCruyff(0.9, 1);
    expect(cStart.fx).toBeGreaterThan(0);
    expect(cEnd.fx).toBeLessThan(0);

    // Other poses remain finite
    for (const u of [0, 0.35, 0.7, 1]) {
      for (const pose of [
        poseKick(u, 0.7),
        poseCharge(u),
        poseSlide(u),
        poseRainbow(u),
        poseBicycle(u),
        poseFlip(u),
        poseStepover(u, 1),
        poseCheer(u),
      ]) {
        expect(Number.isFinite(pose.rot)).toBe(true);
        expect(Number.isFinite(pose.hipH)).toBe(true);
        expect(Number.isFinite(pose.lean)).toBe(true);
      }
    }

    expect(yawOf('roulette', 0.12)).toBeCloseTo(0);
    expect(yawOf('roulette', 0.74)).toBeCloseTo(Math.PI * 2);
    expect(skillArc('stepover', 0.5, 40, 1)).toBe(0);
    expect(skillArc('bicycle', 0.37, 40, 1)).toBeGreaterThan(30);
    expect(easeIO(0.5)).toBe(0.5);
    expect(easeO(1)).toBe(1);
    expect(easeI(0.5)).toBe(0.25);
    expect(lerp(10, 20, 0.5)).toBe(15);
  });

  it('derives all pitch colors by mixing active theme tokens without hex literals', () => {
    expect(toRGB('#991E34')).toEqual([153, 30, 52]);
    expect(toRGB('rgb(10, 20, 30)')).toEqual([10, 20, 30]);
    expect(mixRGB([0, 0, 0], [100, 200, 50], 0.2)).toEqual([20, 40, 10]);

    const tokens = resolveThemeTokens();
    const pitch = resolvePitchColors(tokens);
    expect(pitch.turfA).toMatch(/^rgba\(/);
    expect(pitch.turfB).toMatch(/^rgba\(/);
    expect(pitch.mark).toMatch(/^rgba\(/);
    expect(pitch.stand).toMatch(/^rgba\(/);
    expect(pitch.crowd).toMatch(/^rgba\(/);
    expect(pitch.ad).toMatch(/^rgba\(/);
    expect(pitch.net).toMatch(/^rgba\(/);
  });
});
