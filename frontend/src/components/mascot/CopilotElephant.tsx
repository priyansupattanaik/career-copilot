import { useEffect, useId, useRef } from "react";
import { SPRING_SNAP, SPRING_TRACK } from "@/components/ui/motion-system";

export type MascotEmotion =
  | "idle"
  | "happy"
  | "excited"
  | "celebrating"
  | "thinking"
  | "listening"
  | "focused"
  | "encouraging"
  | "surprised"
  | "confused"
  | "sad"
  | "sleeping"
  | "love";

export interface CopilotElephantProps {
  emotion?: MascotEmotion;
  size?: number;
  message?: string;
  trackCursor?: boolean;
  onPet?: () => void;
  onTrunkClick?: () => void;
  className?: string;
}

class Spring {
  value: number;
  target: number;
  velocity = 0;
  private stiffness: number;
  private damping: number;
  private mass: number;

  constructor(initial = 0, stiffness = 155, damping = 18, mass = 1) {
    this.value = initial;
    this.target = initial;
    this.stiffness = stiffness;
    this.damping = damping;
    this.mass = mass;
  }

  step(dt: number): number {
    const h = 0.008;
    const steps = Math.max(1, Math.ceil(dt / h));
    const stepDt = dt / steps;
    for (let i = 0; i < steps; i += 1) {
      const accel =
        ((this.target - this.value) * this.stiffness - this.velocity * this.damping) / this.mass;
      this.velocity += accel * stepDt;
      this.value += this.velocity * stepDt;
    }
    return this.value;
  }

  snap(): number {
    this.value = this.target;
    this.velocity = 0;
    return this.value;
  }
}

interface PoseTarget {
  headY: number;
  headRot: number;
  bounceAmp: number;
  bounceFreq: number;
  earL: number;
  earR: number;
  earFlapAmp: number;
  earFlapFreq: number;
  armL: number;
  armR: number;
  trunkLift: number;
  trunkCurl: number;
  trunkSway: number;
  lidTop: number;
  lidBot: number;
  starAlpha: number;
  heartAlpha: number;
  browLY: number;
  browLTilt: number;
  browRY: number;
  browRTilt: number;
  mouthCurve: number;
  mouthOpen: number;
  blush: number;
  glasses: number;
  fx: {
    sparkles?: number;
    confetti?: number;
    thinking?: number;
    listening?: number;
    confused?: number;
    surprised?: number;
    love?: number;
    sleeping?: number;
    sad?: number;
  };
}

const POSES: Record<MascotEmotion, PoseTarget> = {
  idle: {
    headY: 0, headRot: 0, bounceAmp: 1.5, bounceFreq: 0.85,
    earL: 0, earR: 0, earFlapAmp: 0, earFlapFreq: 0,
    armL: 0, armR: 0,
    trunkLift: 0.15, trunkCurl: 0.45, trunkSway: 0,
    lidTop: 0, lidBot: 0, starAlpha: 0, heartAlpha: 0,
    browLY: 0, browLTilt: 0, browRY: 0, browRTilt: 0,
    mouthCurve: 9, mouthOpen: 0, blush: 0.45, glasses: 0,
    fx: {},
  },
  happy: {
    headY: -4, headRot: 2, bounceAmp: 8.5, bounceFreq: 4.5,
    earL: -10, earR: 10, earFlapAmp: 10, earFlapFreq: 5.5,
    armL: -24, armR: 24,
    trunkLift: 0.52, trunkCurl: 0.72, trunkSway: 7,
    lidTop: 0, lidBot: 0.72, starAlpha: 0, heartAlpha: 0,
    browLY: -4, browLTilt: -2, browRY: -4, browRTilt: 2,
    mouthCurve: 15, mouthOpen: 0.65, blush: 0.82, glasses: 0,
    fx: { sparkles: 1 },
  },
  excited: {
    headY: -7, headRot: -3, bounceAmp: 13, bounceFreq: 6.2,
    earL: -16, earR: 16, earFlapAmp: 15, earFlapFreq: 8.2,
    armL: -46, armR: 46,
    trunkLift: 0.92, trunkCurl: 0.85, trunkSway: 10,
    lidTop: 0, lidBot: 0, starAlpha: 1, heartAlpha: 0,
    browLY: -7, browLTilt: -4, browRY: -7, browRTilt: 4,
    mouthCurve: 17, mouthOpen: 1, blush: 0.9, glasses: 0,
    fx: { sparkles: 1 },
  },
  celebrating: {
    headY: -8, headRot: 0, bounceAmp: 15, bounceFreq: 6.8,
    earL: -18, earR: 18, earFlapAmp: 17, earFlapFreq: 9.2,
    armL: -54, armR: 54,
    trunkLift: 1, trunkCurl: 0.9, trunkSway: 12,
    lidTop: 0, lidBot: 0, starAlpha: 1, heartAlpha: 0,
    browLY: -8, browLTilt: -5, browRY: -8, browRTilt: 5,
    mouthCurve: 18, mouthOpen: 1, blush: 0.95, glasses: 0,
    fx: { sparkles: 1, confetti: 1 },
  },
  thinking: {
    headY: -1, headRot: -7, bounceAmp: 2.2, bounceFreq: 1.8,
    earL: -4, earR: 8, earFlapAmp: 2, earFlapFreq: 1.4,
    armL: -28, armR: 6,
    trunkLift: 0.36, trunkCurl: 0.88, trunkSway: 2,
    lidTop: 0.22, lidBot: 0.05, starAlpha: 0, heartAlpha: 0,
    browLY: -5, browLTilt: -3, browRY: 3, browRTilt: -2,
    mouthCurve: 1, mouthOpen: 0, blush: 0.3, glasses: 0,
    fx: { thinking: 1 },
  },
  listening: {
    headY: -2, headRot: 4.5, bounceAmp: 3, bounceFreq: 2.6,
    earL: -22, earR: 22, earFlapAmp: 5, earFlapFreq: 3.4,
    armL: -10, armR: 10,
    trunkLift: 0.28, trunkCurl: 0.55, trunkSway: 3,
    lidTop: 0, lidBot: 0, starAlpha: 0, heartAlpha: 0,
    browLY: -5, browLTilt: -2, browRY: -5, browRTilt: 2,
    mouthCurve: 8, mouthOpen: 0, blush: 0.48, glasses: 0,
    fx: { listening: 1 },
  },
  focused: {
    headY: 3, headRot: 0, bounceAmp: 1.8, bounceFreq: 1.6,
    earL: 4, earR: -4, earFlapAmp: 1.2, earFlapFreq: 1.2,
    armL: 8, armR: -8,
    trunkLift: 0.1, trunkCurl: 0.52, trunkSway: 1.5,
    lidTop: 0.26, lidBot: 0.14, starAlpha: 0, heartAlpha: 0,
    browLY: 4, browLTilt: 5, browRY: 4, browRTilt: -5,
    mouthCurve: 3, mouthOpen: 0, blush: 0.28, glasses: 1,
    fx: {},
  },
  encouraging: {
    headY: -3, headRot: 3.5, bounceAmp: 6.5, bounceFreq: 3.6,
    earL: -9, earR: 9, earFlapAmp: 8, earFlapFreq: 4,
    armL: -34, armR: 20,
    trunkLift: 0.45, trunkCurl: 0.65, trunkSway: 5.5,
    lidTop: 0, lidBot: 0.65, starAlpha: 0, heartAlpha: 0,
    browLY: -4, browLTilt: -3, browRY: -4, browRTilt: 3,
    mouthCurve: 14, mouthOpen: 0.45, blush: 0.72, glasses: 0,
    fx: { sparkles: 1 },
  },
  surprised: {
    headY: -9, headRot: 0, bounceAmp: 4, bounceFreq: 5.5,
    earL: -25, earR: 25, earFlapAmp: 6, earFlapFreq: 7,
    armL: -35, armR: 35,
    trunkLift: 0.72, trunkCurl: 0.35, trunkSway: 5,
    lidTop: -0.05, lidBot: 0, starAlpha: 0, heartAlpha: 0,
    browLY: -10, browLTilt: -3, browRY: -10, browRTilt: 3,
    mouthCurve: 0, mouthOpen: 0.9, blush: 0.55, glasses: 0,
    fx: { surprised: 1 },
  },
  confused: {
    headY: 1, headRot: 9.5, bounceAmp: 2.2, bounceFreq: 1.9,
    earL: -12, earR: 12, earFlapAmp: 2.5, earFlapFreq: 1.5,
    armL: -18, armR: 12,
    trunkLift: 0.22, trunkCurl: 0.78, trunkSway: 2,
    lidTop: 0.14, lidBot: 0, starAlpha: 0, heartAlpha: 0,
    browLY: -7, browLTilt: -4, browRY: 5, browRTilt: 4,
    mouthCurve: -4, mouthOpen: 0, blush: 0.25, glasses: 0,
    fx: { confused: 1 },
  },
  sad: {
    headY: 9, headRot: -4, bounceAmp: 2, bounceFreq: 1.3,
    earL: 22, earR: -22, earFlapAmp: 1.5, earFlapFreq: 1,
    armL: 16, armR: -16,
    trunkLift: -0.55, trunkCurl: 0.12, trunkSway: 1.5,
    lidTop: 0.36, lidBot: 0.1, starAlpha: 0, heartAlpha: 0,
    browLY: 4, browLTilt: -7, browRY: 4, browRTilt: 7,
    mouthCurve: -11, mouthOpen: 0, blush: 0.15, glasses: 0,
    fx: { sad: 1 },
  },
  sleeping: {
    headY: 10, headRot: -3, bounceAmp: 3, bounceFreq: 1.15,
    earL: 18, earR: -18, earFlapAmp: 2, earFlapFreq: 1.15,
    armL: 14, armR: -14,
    trunkLift: -0.35, trunkCurl: 0.4, trunkSway: 2,
    lidTop: 0.96, lidBot: 0, starAlpha: 0, heartAlpha: 0,
    browLY: 4, browLTilt: 0, browRY: 4, browRTilt: 0,
    mouthCurve: 3, mouthOpen: 0, blush: 0.55, glasses: 0,
    fx: { sleeping: 1 },
  },
  love: {
    headY: -4, headRot: 4, bounceAmp: 9.5, bounceFreq: 4.8,
    earL: -13, earR: 13, earFlapAmp: 12, earFlapFreq: 6,
    armL: -32, armR: 32,
    trunkLift: 0.65, trunkCurl: 0.82, trunkSway: 9,
    lidTop: 0, lidBot: 0, starAlpha: 0, heartAlpha: 1,
    browLY: -5, browLTilt: -2, browRY: -5, browRTilt: 2,
    mouthCurve: 16, mouthOpen: 0.72, blush: 1, glasses: 0,
    fx: { love: 1 },
  },
};

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function CopilotElephant({
  emotion = "idle",
  size = 118,
  message,
  trackCursor = true,
  onPet,
  onTrunkClick,
  className = "",
}: CopilotElephantProps) {
  const uid = useId().replace(/:/g, "");
  const wrapRef = useRef<HTMLDivElement>(null);
  const prevEmotionRef = useRef<MascotEmotion>(emotion);

  const shadowRef = useRef<SVGEllipseElement>(null);
  const bodyRef = useRef<SVGGElement>(null);
  const tailRef = useRef<SVGGElement>(null);
  const armLRef = useRef<SVGGElement>(null);
  const armRRef = useRef<SVGGElement>(null);
  const headRef = useRef<SVGGElement>(null);
  const earLRef = useRef<SVGGElement>(null);
  const earRRef = useRef<SVGGElement>(null);
  const blushRef = useRef<SVGGElement>(null);
  const pupilLRef = useRef<SVGGElement>(null);
  const pupilRRef = useRef<SVGGElement>(null);
  const starLRef = useRef<SVGGElement>(null);
  const starRRef = useRef<SVGGElement>(null);
  const heartLRef = useRef<SVGGElement>(null);
  const heartRRef = useRef<SVGGElement>(null);
  const lidTopLRef = useRef<SVGRectElement>(null);
  const lidTopRRef = useRef<SVGRectElement>(null);
  const lidBotLRef = useRef<SVGEllipseElement>(null);
  const lidBotRRef = useRef<SVGEllipseElement>(null);
  const browLRef = useRef<SVGPathElement>(null);
  const browRRef = useRef<SVGPathElement>(null);
  const glassesRef = useRef<SVGGElement>(null);
  const mouthFillRef = useRef<SVGPathElement>(null);
  const mouthTongueRef = useRef<SVGEllipseElement>(null);
  const mouthStrokeRef = useRef<SVGPathElement>(null);
  const trunkOutRef = useRef<SVGPathElement>(null);
  const trunkFillRef = useRef<SVGPathElement>(null);
  const trunkRidge1Ref = useRef<SVGPathElement>(null);
  const trunkRidge2Ref = useRef<SVGPathElement>(null);
  const trunkTipDotRef = useRef<SVGCircleElement>(null);

  const fxSparklesRef = useRef<SVGGElement>(null);
  const fxConfettiRef = useRef<SVGGElement>(null);
  const fxThinkingRef = useRef<SVGGElement>(null);
  const fxListeningRef = useRef<SVGGElement>(null);
  const fxConfusedRef = useRef<SVGGElement>(null);
  const fxSurprisedRef = useRef<SVGGElement>(null);
  const fxLoveRef = useRef<SVGGElement>(null);
  const fxSleepingRef = useRef<SVGGElement>(null);
  const fxSadRef = useRef<SVGGElement>(null);
  const wave1Ref = useRef<SVGRectElement>(null);
  const wave2Ref = useRef<SVGRectElement>(null);
  const wave3Ref = useRef<SVGRectElement>(null);
  const wave4Ref = useRef<SVGRectElement>(null);

  const rigRef = useRef({
    headY: new Spring(0, 155, 18),
    headRot: new Spring(0, 140, 18),
    squash: new Spring(1, 240, 14),
    bounceAmp: new Spring(3.5, 125, 18),
    bounceFreq: new Spring(2.1, 125, 18),
    earL: new Spring(0, 165, 16),
    earR: new Spring(0, 165, 16),
    earFlapAmp: new Spring(4, 140, 18),
    earFlapFreq: new Spring(1.6, 140, 18),
    armL: new Spring(0, 170, 17),
    armR: new Spring(0, 170, 17),
    trunkLift: new Spring(0.15, SPRING_SNAP.stiffness, SPRING_SNAP.damping, SPRING_SNAP.mass),
    trunkCurl: new Spring(0.45, SPRING_SNAP.stiffness, SPRING_SNAP.damping, SPRING_SNAP.mass),
    trunkSway: new Spring(0, SPRING_SNAP.stiffness, SPRING_SNAP.damping, SPRING_SNAP.mass),
    lidTop: new Spring(0, SPRING_SNAP.stiffness, SPRING_SNAP.damping, SPRING_SNAP.mass),
    lidBot: new Spring(0, SPRING_SNAP.stiffness, SPRING_SNAP.damping, SPRING_SNAP.mass),
    blink: new Spring(0, SPRING_SNAP.stiffness, SPRING_SNAP.damping, SPRING_SNAP.mass),
    starAlpha: new Spring(0, 195, 20),
    heartAlpha: new Spring(0, 195, 20),
    browLY: new Spring(0, 185, 18),
    browLTilt: new Spring(0, 185, 18),
    browRY: new Spring(0, 185, 18),
    browRTilt: new Spring(0, 185, 18),
    mouthCurve: new Spring(9, 185, 18),
    mouthOpen: new Spring(0, 200, 18),
    blush: new Spring(0.45, 140, 18),
    glasses: new Spring(0, 195, 15),
    lookX: new Spring(0, SPRING_TRACK.stiffness, SPRING_TRACK.damping, SPRING_TRACK.mass),
    lookY: new Spring(0, SPRING_TRACK.stiffness, SPRING_TRACK.damping, SPRING_TRACK.mass),
    fx: {
      sparkles: new Spring(0, 170, 20),
      confetti: new Spring(0, 170, 20),
      thinking: new Spring(0, 170, 20),
      listening: new Spring(0, 185, 20),
      confused: new Spring(0, 185, 18),
      surprised: new Spring(0, 215, 16),
      love: new Spring(0, 185, 18),
      sleeping: new Spring(0, 140, 20),
      sad: new Spring(0, 155, 20),
    },
  });

  // Update spring targets with logical transition impulses
  useEffect(() => {
    const prev = prevEmotionRef.current;
    prevEmotionRef.current = emotion;
    const pose = POSES[emotion] ?? POSES.idle;
    const r = rigRef.current;

    if (prev === "sleeping" && emotion !== "sleeping") {
      r.headY.velocity -= 85;
      r.squash.velocity += 1.6;
      r.blink.value = 1;
      r.blink.target = 0;
    } else if (emotion === "celebrating" || emotion === "excited") {
      r.squash.velocity += 2.4;
      r.headY.velocity -= 95;
      r.trunkLift.velocity += 3.0;
    } else if (emotion === "surprised") {
      r.squash.velocity += 2.0;
      r.earL.velocity -= 110;
      r.earR.velocity += 110;
    } else if (emotion === "love") {
      r.squash.velocity -= 1.6;
      r.headRot.velocity += 32;
    } else if (emotion === "sad" || emotion === "sleeping") {
      r.headY.velocity += 40;
    } else if (prev !== emotion) {
      r.squash.velocity += 0.65;
    }

    r.headY.target = pose.headY;
    r.headRot.target = pose.headRot;
    r.bounceAmp.target = pose.bounceAmp;
    r.bounceFreq.target = pose.bounceFreq;
    r.earL.target = pose.earL;
    r.earR.target = pose.earR;
    r.earFlapAmp.target = pose.earFlapAmp;
    r.earFlapFreq.target = pose.earFlapFreq;
    r.armL.target = pose.armL;
    r.armR.target = pose.armR;
    r.trunkLift.target = pose.trunkLift;
    r.trunkCurl.target = pose.trunkCurl;
    r.trunkSway.target = pose.trunkSway;
    r.lidTop.target = pose.lidTop;
    r.lidBot.target = pose.lidBot;
    r.starAlpha.target = pose.starAlpha;
    r.heartAlpha.target = pose.heartAlpha;
    r.browLY.target = pose.browLY;
    r.browLTilt.target = pose.browLTilt;
    r.browRY.target = pose.browRY;
    r.browRTilt.target = pose.browRTilt;
    r.mouthCurve.target = pose.mouthCurve;
    r.mouthOpen.target = pose.mouthOpen;
    r.blush.target = pose.blush;
    r.glasses.target = pose.glasses;

    r.fx.sparkles.target = pose.fx.sparkles ? 1 : 0;
    r.fx.confetti.target = pose.fx.confetti ? 1 : 0;
    r.fx.thinking.target = pose.fx.thinking ? 1 : 0;
    r.fx.listening.target = pose.fx.listening ? 1 : 0;
    r.fx.confused.target = pose.fx.confused ? 1 : 0;
    r.fx.surprised.target = pose.fx.surprised ? 1 : 0;
    r.fx.love.target = pose.fx.love ? 1 : 0;
    r.fx.sleeping.target = pose.fx.sleeping ? 1 : 0;
    r.fx.sad.target = pose.fx.sad ? 1 : 0;
  }, [emotion]);

  // 60fps continuous spring loop + cursor tracking + natural blinking
  useEffect(() => {
    const r = rigRef.current;
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let raf = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let bouncePhase = 0;
    let earPhase = 0;

    const handleMove = (e: PointerEvent) => {
      if (!trackCursor || reducedMotion || prevEmotionRef.current === "sleeping") {
        r.lookX.target = 0;
        r.lookY.target = 0;
        return;
      }
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect || !rect.width) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height * 0.45;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const factor = Math.min(dist / 170, 1) * 5.0;
      r.lookX.target = (dx / dist) * factor;
      r.lookY.target = (dy / dist) * factor;
    };

    window.addEventListener("pointermove", handleMove, { passive: true });

    const stepVal = (sp: Spring, dt: number) => (reducedMotion ? sp.snap() : sp.step(dt));

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.04);
      lastTime = now;
      elapsed += dt;

      const emotionNow = prevEmotionRef.current;
      const idleNow = emotionNow === "idle";
      const blinkPhase = elapsed % 3.7;
      const canBlink =
        !reducedMotion && emotionNow !== "sleeping" && emotionNow !== "happy" && emotionNow !== "love";
      r.blink.target = canBlink && blinkPhase < 0.16 ? 1 : 0;

      const headY = stepVal(r.headY, dt);
      const headRot = stepVal(r.headRot, dt);
      const squash = stepVal(r.squash, dt);
      const bounceAmp = stepVal(r.bounceAmp, dt);
      const bounceFreq = stepVal(r.bounceFreq, dt);
      const earLBase = stepVal(r.earL, dt);
      const earRBase = stepVal(r.earR, dt);
      const earFlapAmp = stepVal(r.earFlapAmp, dt);
      const earFlapFreq = stepVal(r.earFlapFreq, dt);
      const armLRot = stepVal(r.armL, dt);
      const armRRot = stepVal(r.armR, dt);
      const trunkLift = stepVal(r.trunkLift, dt);
      const trunkCurl = stepVal(r.trunkCurl, dt);
      const trunkSwayAmp = stepVal(r.trunkSway, dt);
      const lidTopBase = stepVal(r.lidTop, dt);
      const lidBotBase = stepVal(r.lidBot, dt);
      const blinkVal = stepVal(r.blink, dt);
      const starA = clamp01(stepVal(r.starAlpha, dt));
      const heartA = clamp01(stepVal(r.heartAlpha, dt));
      const browLY = stepVal(r.browLY, dt);
      const browLTilt = stepVal(r.browLTilt, dt);
      const browRY = stepVal(r.browRY, dt);
      const browRTilt = stepVal(r.browRTilt, dt);
      const mouthCurve = stepVal(r.mouthCurve, dt);
      const mouthOpen = clamp01(stepVal(r.mouthOpen, dt));
      const blushA = clamp01(stepVal(r.blush, dt));
      const glassesV = stepVal(r.glasses, dt);
      const lookX = stepVal(r.lookX, dt);
      const lookY = stepVal(r.lookY, dt);

      bouncePhase += dt * bounceFreq;
      earPhase += dt * earFlapFreq;

      const bounceY = reducedMotion
        ? 0
        : idleNow
          ? Math.sin(bouncePhase) * bounceAmp
          : -Math.abs(Math.sin(bouncePhase)) * bounceAmp;
      const sx = 2 - squash;
      const sy = squash;

      bodyRef.current?.setAttribute(
        "transform",
        `translate(180, ${(280 + bounceY).toFixed(2)}) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) translate(-180, -280)`,
      );
      const shadowScale = Math.max(0.75, 1 + bounceY * 0.012);
      shadowRef.current?.setAttribute(
        "transform",
        `translate(180, 316) scale(${shadowScale.toFixed(3)}, 1) translate(-180, -316)`,
      );
      shadowRef.current?.setAttribute("opacity", (0.18 * shadowScale).toFixed(3));

      const tailRot = reducedMotion || idleNow ? 0 : Math.sin(elapsed * 3.2) * (6 + bounceAmp * 0.55);
      tailRef.current?.setAttribute("transform", `rotate(${tailRot.toFixed(2)} 238 256)`);

      const armSwing = reducedMotion || idleNow ? 0 : Math.sin(bouncePhase) * (bounceAmp * 0.65);
      armLRef.current?.setAttribute("transform", `rotate(${(armLRot - armSwing).toFixed(2)} 132 232)`);
      armRRef.current?.setAttribute("transform", `rotate(${(armRRot + armSwing).toFixed(2)} 228 232)`);

      const totalHeadRot = headRot + lookX * 0.42;
      const totalHeadY = headY + lookY * 0.22;
      headRef.current?.setAttribute(
        "transform",
        `translate(${(lookX * 0.35).toFixed(2)}, ${totalHeadY.toFixed(2)}) rotate(${totalHeadRot.toFixed(2)} 180 165)`,
      );

      const earWave = reducedMotion || idleNow ? 0 : Math.sin(earPhase) * earFlapAmp;
      earLRef.current?.setAttribute("transform", `rotate(${(earLBase - earWave).toFixed(2)} 124 148)`);
      earRRef.current?.setAttribute("transform", `rotate(${(earRBase + earWave).toFixed(2)} 236 148)`);

      pupilLRef.current?.setAttribute("transform", `translate(${lookX.toFixed(2)}, ${lookY.toFixed(2)})`);
      pupilRRef.current?.setAttribute("transform", `translate(${lookX.toFixed(2)}, ${lookY.toFixed(2)})`);
      starLRef.current?.setAttribute("opacity", starA.toFixed(3));
      starRRef.current?.setAttribute("opacity", starA.toFixed(3));
      heartLRef.current?.setAttribute("opacity", heartA.toFixed(3));
      heartRRef.current?.setAttribute("opacity", heartA.toFixed(3));

      const effectiveTopLid = clamp01(Math.max(lidTopBase, blinkVal * (1 - lidBotBase * 0.5)));
      const topLidY = -42 + effectiveTopLid * 40;
      lidTopLRef.current?.setAttribute("transform", `translate(0, ${topLidY.toFixed(2)})`);
      lidTopRRef.current?.setAttribute("transform", `translate(0, ${topLidY.toFixed(2)})`);

      const botLidY = -clamp01(lidBotBase) * 26;
      lidBotLRef.current?.setAttribute("transform", `translate(0, ${botLidY.toFixed(2)})`);
      lidBotRRef.current?.setAttribute("transform", `translate(0, ${botLidY.toFixed(2)})`);

      const bLY = 132 + browLY;
      browLRef.current?.setAttribute(
        "d",
        `M133 ${(bLY - browLTilt).toFixed(1)} Q147 ${(bLY - 6).toFixed(1)} 161 ${(bLY + browLTilt).toFixed(1)}`,
      );
      const bRY = 132 + browRY;
      browRRef.current?.setAttribute(
        "d",
        `M199 ${(bRY + browRTilt).toFixed(1)} Q213 ${(bRY - 6).toFixed(1)} 227 ${(bRY - browRTilt).toFixed(1)}`,
      );

      blushRef.current?.setAttribute("opacity", blushA.toFixed(3));

      glassesRef.current?.setAttribute("opacity", clamp01(glassesV).toFixed(3));
      glassesRef.current?.setAttribute("transform", `translate(0, ${((1 - glassesV) * -28).toFixed(2)})`);

      const mY = 200;
      const mCtrlY = mY + mouthCurve + mouthOpen * 10;
      const mPath = `M165 ${mY} Q180 ${mCtrlY.toFixed(1)} 195 ${mY}`;
      mouthStrokeRef.current?.setAttribute("d", mPath);
      mouthFillRef.current?.setAttribute("d", `${mPath} Q180 ${(mY + 2).toFixed(1)} 165 ${mY} Z`);
      mouthFillRef.current?.setAttribute("opacity", (mouthOpen * 0.92).toFixed(3));
      mouthTongueRef.current?.setAttribute("opacity", (Math.max(0, mouthOpen - 0.25) * 1.3).toFixed(3));
      mouthTongueRef.current?.setAttribute("cy", (mY + 6 + mouthOpen * 5).toFixed(1));

      // Procedurally morphed cubic Bezier trunk + adaptive wrinkle ridges
      const sway = reducedMotion || idleNow ? 0 : Math.sin(elapsed * 2.6) * trunkSwayAmp;
      const startX = 180;
      const startY = 178;
      const tipX = 180 + 26 * trunkCurl + sway + Math.max(0, trunkLift) * 10;
      const tipY = 232 - trunkLift * 46 - trunkCurl * 10;
      const cp1X = 180 + sway * 0.35;
      const cp1Y = 212 - trunkLift * 14;
      const cp2X = tipX - 8 + trunkCurl * 12;
      const cp2Y = tipY + 26 - trunkLift * 14;
      const trunkD = `M${startX} ${startY} C${cp1X.toFixed(1)} ${cp1Y.toFixed(1)}, ${cp2X.toFixed(1)} ${cp2Y.toFixed(1)}, ${tipX.toFixed(1)} ${tipY.toFixed(1)}`;
      trunkOutRef.current?.setAttribute("d", trunkD);
      trunkFillRef.current?.setAttribute("d", trunkD);

      const ptAt = (t: number) => {
        const u = 1 - t;
        return {
          x: u * u * u * startX + 3 * u * u * t * cp1X + 3 * u * t * t * cp2X + t * t * t * tipX,
          y: u * u * u * startY + 3 * u * u * t * cp1Y + 3 * u * t * t * cp2Y + t * t * t * tipY,
        };
      };
      const r1 = ptAt(0.32);
      const r2 = ptAt(0.56);
      trunkRidge1Ref.current?.setAttribute(
        "d",
        `M${(r1.x - 5.5).toFixed(1)} ${r1.y.toFixed(1)} Q${r1.x.toFixed(1)} ${(r1.y + 2.5).toFixed(1)} ${(r1.x + 5.5).toFixed(1)} ${r1.y.toFixed(1)}`,
      );
      trunkRidge2Ref.current?.setAttribute(
        "d",
        `M${(r2.x - 5).toFixed(1)} ${r2.y.toFixed(1)} Q${r2.x.toFixed(1)} ${(r2.y + 2.2).toFixed(1)} ${(r2.x + 5).toFixed(1)} ${r2.y.toFixed(1)}`,
      );
      trunkTipDotRef.current?.setAttribute("cx", tipX.toFixed(1));
      trunkTipDotRef.current?.setAttribute("cy", tipY.toFixed(1));

      const fxEntries: Array<[Spring, SVGGElement | null, number]> = [
        [r.fx.sparkles, fxSparklesRef.current, 1],
        [r.fx.confetti, fxConfettiRef.current, 2],
        [r.fx.thinking, fxThinkingRef.current, 3],
        [r.fx.listening, fxListeningRef.current, 4],
        [r.fx.confused, fxConfusedRef.current, 5],
        [r.fx.surprised, fxSurprisedRef.current, 6],
        [r.fx.love, fxLoveRef.current, 7],
        [r.fx.sleeping, fxSleepingRef.current, 8],
        [r.fx.sad, fxSadRef.current, 9],
      ];

      for (const [sp, node, seed] of fxEntries) {
        const v = clamp01(stepVal(sp, dt));
        node?.setAttribute("opacity", v.toFixed(3));
        if (node && v > 0.01 && !reducedMotion) {
          const floatOffset = Math.sin(elapsed * 3.1 + seed) * 4.5;
          const scale = 0.74 + v * 0.26;
          node.setAttribute("transform", `translate(0, ${floatOffset.toFixed(2)}) scale(${scale.toFixed(3)})`);
        }
      }

      if (r.fx.listening.value > 0.02 && !reducedMotion) {
        const waves = [wave1Ref.current, wave2Ref.current, wave3Ref.current, wave4Ref.current];
        waves.forEach((bar, i) => {
          if (!bar) return;
          const h = 18 + Math.abs(Math.sin(elapsed * 7.5 + i * 1.2)) * 34;
          bar.setAttribute("height", h.toFixed(1));
          bar.setAttribute("y", (153 - h / 2).toFixed(1));
        });
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", handleMove);
    };
  }, [trackCursor]);

  return (
    <div ref={wrapRef} className={`cc-mascot-wrap ${className}`.trim()}>
      {message ? (
        <div className="dash-mascot-bubble" role="status" aria-live="polite">
          {message}
        </div>
      ) : null}

      <svg
        width={size}
        height={size}
        viewBox="0 0 360 350"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label={`Career Copilot elephant mascot feeling ${emotion}`}
        className="dash-mascot-svg"
      >
        <defs>
          <radialGradient id={`${uid}-head`} cx="42%" cy="30%" r="68%">
            <stop offset="0%" stopColor="#72C0FF" />
            <stop offset="38%" stopColor="#3B82F6" />
            <stop offset="82%" stopColor="#3157FF" />
            <stop offset="100%" stopColor="#1D38B8" />
          </radialGradient>
          <radialGradient id={`${uid}-body`} cx="45%" cy="28%" r="72%">
            <stop offset="0%" stopColor="#60A5FA" />
            <stop offset="55%" stopColor="#3157FF" />
            <stop offset="100%" stopColor="#1E3A8A" />
          </radialGradient>
          <linearGradient id={`${uid}-ear-out`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#1E3A8A" />
          </linearGradient>
          <linearGradient id={`${uid}-ear-in`} x1="20%" y1="10%" x2="85%" y2="95%">
            <stop offset="0%" stopColor="#E0F2FE" />
            <stop offset="55%" stopColor="#BDF2FF" />
            <stop offset="100%" stopColor="#72C0FF" />
          </linearGradient>
          <radialGradient id={`${uid}-belly`} cx="50%" cy="35%" r="65%">
            <stop offset="0%" stopColor="#F0F7FF" />
            <stop offset="65%" stopColor="#DBEAFE" />
            <stop offset="100%" stopColor="#BFDBFE" />
          </radialGradient>
          <linearGradient id={`${uid}-trunk`} x1="35%" y1="0%" x2="75%" y2="100%">
            <stop offset="0%" stopColor="#60A5FA" />
            <stop offset="55%" stopColor="#3157FF" />
            <stop offset="100%" stopColor="#1D38B8" />
          </linearGradient>
          <radialGradient id={`${uid}-blush`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FB7185" stopOpacity="0.95" />
            <stop offset="65%" stopColor="#F472B6" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#F472B6" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={`${uid}-iris`} x1="30%" y1="20%" x2="70%" y2="90%">
            <stop offset="0%" stopColor="#1B2436" />
            <stop offset="65%" stopColor="#0D1017" />
            <stop offset="100%" stopColor="#0D1017" />
          </linearGradient>
          <clipPath id={`${uid}-clip-l`}>
            <ellipse cx="147" cy="158" rx="17" ry="18.5" />
          </clipPath>
          <clipPath id={`${uid}-clip-r`}>
            <ellipse cx="213" cy="158" rx="17" ry="18.5" />
          </clipPath>
        </defs>

        <ellipse ref={shadowRef} cx="180" cy="316" rx="76" ry="13" fill="#0D1017" opacity="0.18" />

        {/* Smoothly Cross-Faded Contextual Effects */}
        <g ref={fxSparklesRef} opacity="0">
          <path d="M68 78 L72 65 L76 78 L89 82 L76 86 L72 99 L68 86 L55 82 Z" fill="#72C0FF" stroke="#0D1017" strokeWidth="2" strokeLinejoin="round" />
          <path d="M286 68 L289 58 L292 68 L302 71 L292 74 L289 84 L286 74 L276 71 Z" fill="#BDF2FF" stroke="#0D1017" strokeWidth="2" strokeLinejoin="round" />
          <circle cx="302" cy="112" r="5.5" fill="#72C0FF" stroke="#0D1017" strokeWidth="2" />
        </g>

        <g ref={fxConfettiRef} opacity="0">
          <rect x="80" y="42" width="11" height="11" rx="3" fill="#72C0FF" stroke="#0D1017" strokeWidth="1.8" />
          <circle cx="180" cy="30" r="6.5" fill="#3DE0FF" stroke="#0D1017" strokeWidth="1.8" />
          <rect x="266" y="40" width="12" height="8" rx="2.5" fill="#B07CFF" stroke="#0D1017" strokeWidth="1.8" />
          <circle cx="122" cy="54" r="5" fill="#EC4899" stroke="#0D1017" strokeWidth="1.8" />
          <rect x="230" y="48" width="9" height="9" rx="2.5" fill="#BDF2FF" stroke="#0D1017" strokeWidth="1.8" />
        </g>

        <g ref={fxThinkingRef} opacity="0">
          <circle cx="256" cy="96" r="6.5" fill="#FFFFFF" stroke="#0D1017" strokeWidth="2.5" />
          <circle cx="275" cy="76" r="10" fill="#FFFFFF" stroke="#0D1017" strokeWidth="2.5" />
          <rect x="278" y="34" width="50" height="34" rx="17" fill="#72C0FF" stroke="#0D1017" strokeWidth="2.5" />
          <circle cx="292" cy="51" r="3" fill="#0D1017" />
          <circle cx="303" cy="51" r="3" fill="#0D1017" />
          <circle cx="314" cy="51" r="3" fill="#0D1017" />
        </g>

        <g ref={fxListeningRef} opacity="0">
          <rect ref={wave1Ref} x="26" y="138" width="6.5" height="30" rx="3.2" fill="#3DE0FF" stroke="#0D1017" strokeWidth="1.8" />
          <rect ref={wave2Ref} x="38" y="128" width="6.5" height="50" rx="3.2" fill="#72C0FF" stroke="#0D1017" strokeWidth="1.8" />
          <rect ref={wave3Ref} x="315" y="128" width="6.5" height="50" rx="3.2" fill="#72C0FF" stroke="#0D1017" strokeWidth="1.8" />
          <rect ref={wave4Ref} x="327" y="138" width="6.5" height="30" rx="3.2" fill="#3DE0FF" stroke="#0D1017" strokeWidth="1.8" />
        </g>

        <g ref={fxConfusedRef} opacity="0">
          <circle cx="274" cy="74" r="21" fill="#B07CFF" stroke="#0D1017" strokeWidth="3" />
          <text x="274" y="83" textAnchor="middle" fontSize="25" fontWeight="800" fill="#0D1017">?</text>
        </g>

        <g ref={fxSurprisedRef} opacity="0">
          <rect x="262" y="50" width="28" height="38" rx="14" fill="#F59E0B" stroke="#0D1017" strokeWidth="3" />
          <text x="276" y="77" textAnchor="middle" fontSize="25" fontWeight="900" fill="#0D1017">!</text>
        </g>

        <g ref={fxLoveRef} opacity="0">
          <path d="M92 86 C92 79 82 77 82 84 C82 91 92 98 92 98 C92 98 102 91 102 84 C102 77 92 79 92 86 Z" fill="#EC4899" stroke="#0D1017" strokeWidth="2.2" />
          <path d="M268 78 C268 70 256 68 256 76 C256 84 268 92 268 92 C268 92 280 84 280 76 C280 68 268 70 268 78 Z" fill="#EC4899" stroke="#0D1017" strokeWidth="2.2" />
        </g>

        <g ref={fxSleepingRef} opacity="0">
          <text x="248" y="96" fontSize="18" fontWeight="800" fill="#BDF2FF" stroke="#0D1017" strokeWidth="1.1">Z</text>
          <text x="270" y="74" fontSize="24" fontWeight="800" fill="#72C0FF" stroke="#0D1017" strokeWidth="1.2">Z</text>
          <text x="294" y="54" fontSize="16" fontWeight="800" fill="#3DE0FF" stroke="#0D1017" strokeWidth="1">z</text>
        </g>

        <g ref={fxSadRef} opacity="0">
          <path d="M254 122 C254 122 263 135 263 141 C263 146 259 150 254 150 C249 150 245 146 245 141 C245 135 254 122 254 122 Z" fill="#3DE0FF" stroke="#0D1017" strokeWidth="2.3" />
        </g>

        {/* Rigged Body & Limbs */}
        <g ref={bodyRef}>
          <g ref={tailRef}>
            <path d="M236 258 C262 256 270 240 266 226" stroke="#0D1017" strokeWidth="4.2" strokeLinecap="round" fill="none" />
            <path d="M266 226 C272 216 284 221 277 231 C272 237 264 234 266 226 Z" fill="#BDF2FF" stroke="#0D1017" strokeWidth="2.6" strokeLinejoin="round" />
          </g>

          <path d="M118 228 C118 196 142 184 180 184 C218 184 242 196 242 228 C242 268 224 294 180 294 C136 294 118 268 118 228 Z" fill={`url(#${uid}-body)`} stroke="#0D1017" strokeWidth="3.8" />
          <ellipse cx="180" cy="248" rx="38" ry="33" fill={`url(#${uid}-belly)`} />
          <ellipse cx="180" cy="212" rx="44" ry="11" fill="#1D38B8" opacity="0.22" />

          <circle cx="180" cy="249" r="13.5" fill="#72C0FF" stroke="#0D1017" strokeWidth="2.5" />
          <path d="M174.2 249.4 L178.4 253.6 L186.2 244.6" stroke="#0D1017" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />

          <rect x="122" y="274" width="44" height="32" rx="16" fill="#1E3A8A" stroke="#0D1017" strokeWidth="3.6" />
          <path d="M130 304 A4.5 4.5 0 0 1 138 304 M140 304 A4.5 4.5 0 0 1 148 304 M150 304 A4.5 4.5 0 0 1 158 304" fill="#DBEAFE" stroke="#0D1017" strokeWidth="2" strokeLinecap="round" />
          <rect x="194" y="274" width="44" height="32" rx="16" fill="#1E3A8A" stroke="#0D1017" strokeWidth="3.6" />
          <path d="M202 304 A4.5 4.5 0 0 1 210 304 M212 304 A4.5 4.5 0 0 1 220 304 M222 304 A4.5 4.5 0 0 1 230 304" fill="#DBEAFE" stroke="#0D1017" strokeWidth="2" strokeLinecap="round" />

          <g ref={armLRef}>
            <path d="M126 226 C106 234 102 254 114 262 C125 269 138 258 140 242" fill="#3157FF" stroke="#0D1017" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
            <ellipse cx="115" cy="254" rx="5" ry="3.5" fill="#72C0FF" opacity="0.7" />
          </g>
          <g ref={armRRef}>
            <path d="M234 226 C254 234 258 254 246 262 C235 269 222 258 220 242" fill="#3157FF" stroke="#0D1017" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
            <ellipse cx="245" cy="254" rx="5" ry="3.5" fill="#72C0FF" opacity="0.7" />
          </g>

          {/* Rigged Head */}
          <g ref={headRef}>
            <g ref={earLRef}>
              <path d="M128 124 C74 100 42 134 52 184 C61 226 104 226 126 190 Z" fill={`url(#${uid}-ear-out)`} stroke="#0D1017" strokeWidth="3.8" strokeLinejoin="round" />
              <path d="M118 136 C82 120 62 146 69 180 C75 208 102 208 118 182 Z" fill={`url(#${uid}-ear-in)`} stroke="#0D1017" strokeWidth="2.3" strokeLinejoin="round" />
              <path d="M98 152 C85 156 80 170 86 184" stroke="#1E3A8A" strokeWidth="2.2" strokeLinecap="round" opacity="0.38" />
            </g>
            <g ref={earRRef}>
              <path d="M232 124 C286 100 318 134 308 184 C299 226 256 226 234 190 Z" fill={`url(#${uid}-ear-out)`} stroke="#0D1017" strokeWidth="3.8" strokeLinejoin="round" />
              <path d="M242 136 C278 120 298 146 291 180 C285 208 258 208 242 182 Z" fill={`url(#${uid}-ear-in)`} stroke="#0D1017" strokeWidth="2.3" strokeLinejoin="round" />
              <path d="M262 152 C275 156 280 170 274 184" stroke="#1E3A8A" strokeWidth="2.2" strokeLinecap="round" opacity="0.38" />
            </g>

            <g onClick={onPet} style={{ cursor: onPet ? "pointer" : "default" }}>
              <path d="M110 156 C110 108 138 88 180 88 C222 88 250 108 250 156 C250 198 226 220 180 220 C134 220 110 198 110 156 Z" fill={`url(#${uid}-head)`} stroke="#0D1017" strokeWidth="3.8" />
              <ellipse cx="160" cy="108" rx="28" ry="10" fill="#BDF2FF" opacity="0.52" transform="rotate(-8 160 108)" />
              <circle cx="204" cy="112" r="5" fill="#BDF2FF" opacity="0.45" />
              <path d="M172 88 C166 71 180 63 183 80 C190 66 202 74 191 89" fill="#72C0FF" stroke="#0D1017" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
            </g>

            <g ref={blushRef} opacity="0.45">
              <ellipse cx="127" cy="180" rx="16" ry="10" fill={`url(#${uid}-blush)`} />
              <ellipse cx="233" cy="180" rx="16" ry="10" fill={`url(#${uid}-blush)`} />
            </g>

            {/* Left Eye */}
            <ellipse cx="147" cy="158" rx="16.5" ry="18" fill="#FFFFFF" stroke="#0D1017" strokeWidth="3.2" />
            <g clipPath={`url(#${uid}-clip-l)`}>
              <g ref={pupilLRef}>
                <circle cx="147" cy="158" r="10.2" fill={`url(#${uid}-iris)`} />
                <circle cx="143" cy="153.5" r="3.6" fill="#BDF2FF" />
                <circle cx="151.5" cy="162.5" r="1.8" fill="#72C0FF" />
              </g>
              <g ref={starLRef} opacity="0">
                <circle cx="147" cy="158" r="17" fill="#0D1017" />
                <path d="M147 145 L150.5 154.5 L160 158 L150.5 161.5 L147 171 L143.5 161.5 L134 158 L143.5 154.5 Z" fill="#BDF2FF" />
              </g>
              <g ref={heartLRef} opacity="0">
                <rect x="128" y="138" width="38" height="40" fill="#FFF1F2" />
                <path d="M147 169 C147 169 134 161 134 153 C134 148 139 145.5 143 149 C145 150.6 146.3 152.5 147 154 C147.7 152.5 149 150.6 151 149 C155 145.5 160 148 160 153 C160 161 147 169 147 169 Z" fill="#EC4899" stroke="#0D1017" strokeWidth="2" />
              </g>
              <rect ref={lidTopLRef} x="128" y="136" width="38" height="42" fill="#3B82F6" stroke="#0D1017" strokeWidth="3" />
              <ellipse ref={lidBotLRef} cx="147" cy="196" rx="22" ry="18" fill="#3B82F6" stroke="#0D1017" strokeWidth="3.2" />
            </g>
            <ellipse cx="147" cy="158" rx="16.5" ry="18" fill="none" stroke="#0D1017" strokeWidth="3.2" />

            {/* Right Eye */}
            <ellipse cx="213" cy="158" rx="16.5" ry="18" fill="#FFFFFF" stroke="#0D1017" strokeWidth="3.2" />
            <g clipPath={`url(#${uid}-clip-r)`}>
              <g ref={pupilRRef}>
                <circle cx="213" cy="158" r="10.2" fill={`url(#${uid}-iris)`} />
                <circle cx="209" cy="153.5" r="3.6" fill="#BDF2FF" />
                <circle cx="217.5" cy="162.5" r="1.8" fill="#72C0FF" />
              </g>
              <g ref={starRRef} opacity="0">
                <circle cx="213" cy="158" r="17" fill="#0D1017" />
                <path d="M213 145 L216.5 154.5 L226 158 L216.5 161.5 L213 171 L209.5 161.5 L200 158 L209.5 154.5 Z" fill="#BDF2FF" />
              </g>
              <g ref={heartRRef} opacity="0">
                <rect x="194" y="138" width="38" height="40" fill="#FFF1F2" />
                <path d="M213 169 C213 169 200 161 200 153 C200 148 205 145.5 209 149 C211 150.6 212.3 152.5 213 154 C213.7 152.5 215 150.6 217 149 C221 145.5 226 148 226 153 C226 161 213 169 213 169 Z" fill="#EC4899" stroke="#0D1017" strokeWidth="2" />
              </g>
              <rect ref={lidTopRRef} x="194" y="136" width="38" height="42" fill="#3B82F6" stroke="#0D1017" strokeWidth="3" />
              <ellipse ref={lidBotRRef} cx="213" cy="196" rx="22" ry="18" fill="#3B82F6" stroke="#0D1017" strokeWidth="3.2" />
            </g>
            <ellipse cx="213" cy="158" rx="16.5" ry="18" fill="none" stroke="#0D1017" strokeWidth="3.2" />

            <path ref={browLRef} d="M133 132 Q147 126 161 132" stroke="#0D1017" strokeWidth="3.6" strokeLinecap="round" fill="none" />
            <path ref={browRRef} d="M199 132 Q213 126 227 132" stroke="#0D1017" strokeWidth="3.6" strokeLinecap="round" fill="none" />

            <g ref={glassesRef} opacity="0">
              <rect x="125" y="139" width="44" height="36" rx="12" fill="rgba(114, 192, 255, 0.16)" stroke="#0D1017" strokeWidth="3.2" />
              <rect x="191" y="139" width="44" height="36" rx="12" fill="rgba(114, 192, 255, 0.16)" stroke="#0D1017" strokeWidth="3.2" />
              <path d="M169 154 Q180 149 191 154" stroke="#0D1017" strokeWidth="3.2" fill="none" />
              <line x1="125" y1="152" x2="114" y2="148" stroke="#0D1017" strokeWidth="3" strokeLinecap="round" />
              <line x1="235" y1="152" x2="246" y2="148" stroke="#0D1017" strokeWidth="3" strokeLinecap="round" />
            </g>

            <path d="M153 190 C143 199 140 210 148 212 C155 213 160 204 161 193 Z" fill="#FFFFFF" stroke="#0D1017" strokeWidth="2.8" strokeLinejoin="round" />
            <path d="M207 190 C217 199 220 210 212 212 C205 213 200 204 199 193 Z" fill="#FFFFFF" stroke="#0D1017" strokeWidth="2.8" strokeLinejoin="round" />

            <path ref={mouthFillRef} d="M165 200 Q180 209 195 200 Z" fill="#991B1B" opacity="0" />
            <ellipse ref={mouthTongueRef} cx="180" cy="208" rx="7" ry="4.5" fill="#FB7185" opacity="0" />
            <path ref={mouthStrokeRef} d="M165 200 Q180 209 195 200" stroke="#0D1017" strokeWidth="3.3" strokeLinecap="round" fill="none" />

            <g onClick={onTrunkClick} style={{ cursor: onTrunkClick ? "pointer" : "default" }}>
              <path ref={trunkOutRef} d="M180 178 C180 210, 195 240, 192 222" fill="none" stroke="#0D1017" strokeWidth="25" strokeLinecap="round" strokeLinejoin="round" />
              <path ref={trunkFillRef} d="M180 178 C180 210, 195 240, 192 222" fill="none" stroke={`url(#${uid}-trunk)`} strokeWidth="17.5" strokeLinecap="round" strokeLinejoin="round" />
              <path ref={trunkRidge1Ref} d="" stroke="#1D38B8" strokeWidth="2.1" strokeLinecap="round" opacity="0.45" fill="none" />
              <path ref={trunkRidge2Ref} d="" stroke="#1D38B8" strokeWidth="2.1" strokeLinecap="round" opacity="0.45" fill="none" />
              <circle ref={trunkTipDotRef} cx="192" cy="222" r="3.5" fill="#1D38B8" opacity="0.55" />
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
}
