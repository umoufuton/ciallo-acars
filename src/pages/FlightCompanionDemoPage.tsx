import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { RotateCcw } from 'lucide-react';
import { FlightCompanionAvatar, type CompanionExpression } from '@/components/FlightCompanionAvatar';
import { useI18n } from '@/i18n';
import './FlightCompanionDemoPage.css';

const BUTTERFLY_DURATION = 9800;
const COFFEE_DURATION = 9600;
const IDEA_DURATION = 7600;

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(value: number) {
  const next = clamp(value, 0, 1);
  return next * next * (3 - 2 * next);
}

function getButterflyPoint(progress: number) {
  const p = clamp(progress, 0, 1);

  if (p < 0.82) {
    const t = p / 0.82;
    const x = -12 + 98 * t;
    const y =
      42 +
      Math.sin(t * Math.PI * 2.35) * 24 +
      Math.sin(t * Math.PI * 5.1 + 0.9) * 8 -
      t * 18;

    return {
      opacity: t < 0.08 ? smoothstep(t / 0.08) : 1,
      rotate: Math.sin(t * Math.PI * 4.2) * 16,
      scale: 0.92 + Math.sin(t * Math.PI * 3) * 0.08,
      x,
      y,
    };
  }

  const t = (p - 0.82) / 0.18;
  return {
    opacity: 1 - smoothstep(t),
    rotate: 18 + t * 24,
    scale: 0.92 - t * 0.32,
    x: 86 + t * 32,
    y: 25 - t * 16,
  };
}

export function FlightCompanionDemoPage() {
  const { copy } = useI18n();
  const demoCopy = copy.flightCompanionDemo;
  const [demo01, demo02, demo03, demo04, demo05, demo06] = demoCopy.demos;
  const [sequenceKey, setSequenceKey] = useState(0);
  const [demo3Mode, setDemo3Mode] = useState<'idle' | 'bored'>('idle');
  const [butterflyProgress, setButterflyProgress] = useState<number | null>(null);
  const [coffeeProgress, setCoffeeProgress] = useState<number | null>(null);
  const [ideaProgress, setIdeaProgress] = useState<number | null>(null);
  const butterflyRunning = butterflyProgress !== null;
  const coffeeRunning = coffeeProgress !== null;
  const ideaRunning = ideaProgress !== null;

  useEffect(() => {
    if (!butterflyRunning) return;

    let frame = 0;
    const startedAt = performance.now();

    const tick = (now: number) => {
      const next = (now - startedAt) / BUTTERFLY_DURATION;
      if (next >= 1) {
        setButterflyProgress(null);
        return;
      }

      setButterflyProgress(next);
      frame = window.requestAnimationFrame(tick);
    };

    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [butterflyRunning]);

  useEffect(() => {
    if (!coffeeRunning) return;

    let frame = 0;
    const startedAt = performance.now();

    const tick = (now: number) => {
      const next = (now - startedAt) / COFFEE_DURATION;
      if (next >= 1) {
        setCoffeeProgress(1);
        window.setTimeout(() => setCoffeeProgress(null), 180);
        return;
      }

      setCoffeeProgress(next);
      frame = window.requestAnimationFrame(tick);
    };

    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [coffeeRunning]);

  useEffect(() => {
    if (!ideaRunning) return;

    let frame = 0;
    const startedAt = performance.now();

    const tick = (now: number) => {
      const next = (now - startedAt) / IDEA_DURATION;
      if (next >= 1) {
        setIdeaProgress(1);
        window.setTimeout(() => setIdeaProgress(null), 180);
        return;
      }

      setIdeaProgress(next);
      frame = window.requestAnimationFrame(tick);
    };

    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [ideaRunning]);

  const butterflyState = useMemo(() => {
    if (butterflyProgress === null) return null;

    const point = getButterflyPoint(butterflyProgress);
    const gazeReturn = butterflyProgress > 0.86 ? smoothstep((butterflyProgress - 0.86) / 0.08) : 0;
    const gaze = {
      x: (clamp((point.x - 50) / 34, -1, 1) * 14) * (1 - gazeReturn),
      y: (clamp((point.y - 50) / 30, -1, 1) * 9) * (1 - gazeReturn),
    };

    let expression: CompanionExpression = 'idle';
    if (butterflyProgress > 0.925 && butterflyProgress < 0.955) {
      expression = 'blink';
    } else if (butterflyProgress >= 0.52 && butterflyProgress < 0.925) {
      expression = 'happy';
    } else if (butterflyProgress < 0.84) {
      expression = 'idle';
    }

    return {
      butterflyStyle: {
        left: `${point.x.toFixed(2)}%`,
        opacity: point.opacity,
        top: `${point.y.toFixed(2)}%`,
        transform: `translate(-50%, -50%) rotate(${point.rotate.toFixed(2)}deg) scale(${point.scale.toFixed(3)})`,
      } as CSSProperties,
      expression,
      gaze,
      noteVisible: butterflyProgress >= 0.55 && butterflyProgress < 0.74,
      showButterfly: butterflyProgress < 0.94,
    };
  }, [butterflyProgress]);

  const coffeeState = useMemo(() => {
    if (coffeeProgress === null) return null;

    const p = coffeeProgress;
    const intro = smoothstep(clamp(p / 0.18, 0, 1));
    const enter = smoothstep(clamp((p - 0.1) / 0.22, 0, 1));
    const leanIn = smoothstep(clamp((p - 0.34) / 0.2, 0, 1));
    const sip = p >= 0.48 && p < 0.63;
    const savor = smoothstep(clamp((p - 0.6) / 0.15, 0, 1));
    const leave = p > 0.72 ? smoothstep((p - 0.72) / 0.18) : 0;
    const settle = p > 0.84 ? smoothstep((p - 0.84) / 0.12) : 0;
    const blink = p >= 0.91 && p < 0.935;
    const expression: CompanionExpression = blink ? 'blink' : sip ? 'coffee-sip' : p < 0.12 || settle > 0.55 ? 'idle' : 'happy';
    const cupVisible = enter * (1 - leave);
    const facePresence = intro * (1 - settle);
    const faceSip = leanIn * (1 - leave) * (1 - settle);
    const cupX = -8 + enter * 37 - leave * 34;
    const cupY = 68 - enter * 8 - faceSip * 2 + Math.sin(p * Math.PI * 4) * 0.7 * cupVisible;
    const cupRotate = -12 + enter * 7 + faceSip * 8 - leave * 18;
    const faceX = (18 * facePresence - 4 * faceSip) * (1 - settle);
    const faceY = (1.5 * facePresence + Math.sin(p * Math.PI * 2) * 0.8 * facePresence) * (1 - settle);
    const faceRotate = (-2.4 * faceSip + savor * 1.4 - leave * 1.2) * (1 - settle);

    return {
      avatarStyle: {
        transform: `translate(${faceX.toFixed(2)}px, ${faceY.toFixed(2)}px) rotate(${faceRotate.toFixed(2)}deg)`,
      } as CSSProperties,
      cupStyle: {
        left: `${cupX.toFixed(2)}%`,
        opacity: cupVisible,
        top: `${cupY.toFixed(2)}%`,
        transform: `translate(-50%, -50%) rotate(${cupRotate.toFixed(2)}deg)`,
      } as CSSProperties,
      expression,
      gaze: {
        x: p > 0.1 && p < 0.86 ? (-7 + faceSip * 2 + savor * 5) * (1 - leave) * (1 - settle) : 0,
        y: p > 0.1 && p < 0.86 ? (3 + faceSip * 2 - savor * 2) * (1 - leave) * (1 - settle) : 0,
      },
      showSteam: cupVisible > 0.08 && p < 0.82,
    };
  }, [coffeeProgress]);

  const ideaState = useMemo(() => {
    if (ideaProgress === null) return null;

    const p = ideaProgress;
    const enter = smoothstep(clamp(p / 0.2, 0, 1));
    const think = smoothstep(clamp((p - 0.16) / 0.28, 0, 1));
    const gotIt = smoothstep(clamp((p - 0.52) / 0.1, 0, 1));
    const settle = p > 0.78 ? smoothstep((p - 0.78) / 0.16) : 0;
    const blink = p >= 0.88 && p < 0.91;
    const expression: CompanionExpression = blink ? 'blink' : gotIt > 0.5 && settle < 0.55 ? 'happy' : 'idle';
    const active = enter * (1 - settle);
    const headTilt = (-8 * think + 10 * gotIt) * (1 - settle);
    const headX = (-4 * think + 2 * gotIt) * (1 - settle);
    const headY = (2 * think - 2 * gotIt) * (1 - settle);

    return {
      avatarStyle: {
        transform: `translate(${headX.toFixed(2)}px, ${headY.toFixed(2)}px) rotate(${headTilt.toFixed(2)}deg)`,
      } as CSSProperties,
      expression,
      gaze: {
        x: (-3.5 * think + 2 * gotIt) * (1 - settle),
        y: (4.5 * think - 4 * gotIt) * (1 - settle),
      },
      handStyle: {
        opacity: active * (1 - gotIt * 0.8),
        transform: `translate(-50%, -50%) translate(${(-13 + think * 2).toFixed(2)}px, ${(24 - think * 5).toFixed(2)}px) rotate(${(-10 - think * 5).toFixed(2)}deg)`,
      } as CSSProperties,
      markStyle: {
        opacity: gotIt * (1 - settle),
        transform: `translate(-50%, -50%) translateY(${(8 - gotIt * 14).toFixed(2)}px) scale(${(0.65 + gotIt * 0.42).toFixed(3)})`,
      } as CSSProperties,
    };
  }, [ideaProgress]);

  return (
    <div className="min-h-full bg-[var(--app-bg)] px-8 py-7">
      <div className="mx-auto flex max-w-6xl flex-col gap-6">
        <header className="flex items-end justify-between gap-4">
          <div>
            <div className="font-mono text-[10px] uppercase tracking-[0.24em] text-[#6b7280]">
              {demoCopy.title}
            </div>
            <h1 className="mt-2 text-[24px] font-semibold tracking-normal text-[#f3f4f6]">
              {demoCopy.subtitle}
            </h1>
          </div>
          <button
            className="inline-flex h-9 items-center gap-2 rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-3 text-[12px] text-[#d1d5db] hover:bg-white/[0.06]"
            onClick={() => setSequenceKey((value) => value + 1)}
            type="button"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {demoCopy.replay}
          </button>
        </header>

        <div className="grid gap-4 xl:grid-cols-2 2xl:grid-cols-4">
          <section className="rounded-[8px] border border-white/[0.06] bg-[#151515] p-5 shadow-[var(--shadow-inner)]">
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#6b7280]">{demo01.index}</div>
            <h2 className="mt-2 text-[16px] font-medium text-[#e5e7eb]">{demo01.title}</h2>
            <p className="mt-2 max-w-[420px] text-[12px] leading-5 text-[#9ca3af]">
              {demo01.description}
            </p>

            <div className="mt-8 flex h-[220px] items-center justify-center rounded-[8px] border border-white/[0.04] bg-white/[0.015]">
              <FlightCompanionAvatar followPointer idleBlink label={demoCopy.avatarLabels.idleBlink} size="lg" />
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 text-[11px]">
              <div className="rounded-[6px] border border-white/[0.06] bg-white/[0.025] px-3 py-2">
                <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#6b7280]">{demoCopy.metrics.motion}</div>
                <div className="mt-1 text-[#d1d5db]">{demoCopy.metrics.gazeBlink}</div>
              </div>
              <div className="rounded-[6px] border border-white/[0.06] bg-white/[0.025] px-3 py-2">
                <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#6b7280]">{demoCopy.metrics.interval}</div>
                <div className="mt-1 text-[#d1d5db]">{demoCopy.metrics.intervalValue}</div>
              </div>
              <div className="rounded-[6px] border border-white/[0.06] bg-white/[0.025] px-3 py-2">
                <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#6b7280]">{demoCopy.metrics.role}</div>
                <div className="mt-1 text-[#d1d5db]">{demoCopy.metrics.idleInteraction}</div>
              </div>
            </div>
          </section>

          <section className="rounded-[8px] border border-white/[0.06] bg-[#151515] p-5 shadow-[var(--shadow-inner)]">
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#6b7280]">{demo02.index}</div>
            <h2 className="mt-2 text-[16px] font-medium text-[#e5e7eb]">{demo02.title}</h2>
            <p className="mt-2 max-w-[560px] text-[12px] leading-5 text-[#9ca3af]">
              {demo02.description}
            </p>

            <div className="mt-8 flex h-[220px] items-center justify-center rounded-[8px] border border-white/[0.04] bg-white/[0.015]">
              <FlightCompanionAvatar
                key={sequenceKey}
                demoSequence="nap-lookaround"
                label={demoCopy.avatarLabels.napLookaround}
                size="lg"
              />
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              {demoCopy.sequenceSteps.map((step, index) => (
                <span
                  className="rounded-[999px] border border-white/[0.06] bg-white/[0.025] px-2.5 py-1 font-mono text-[10px] text-[#9ca3af]"
                  key={step}
                >
                  {String(index + 1).padStart(2, '0')} {step}
                </span>
              ))}
            </div>
          </section>

          <section className="rounded-[8px] border border-white/[0.06] bg-[#151515] p-5 shadow-[var(--shadow-inner)]">
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#6b7280]">{demo03.index}</div>
            <h2 className="mt-2 text-[16px] font-medium text-[#e5e7eb]">{demo03.title}</h2>
            <p className="mt-2 max-w-[560px] text-[12px] leading-5 text-[#9ca3af]">
              {demo03.description}
            </p>

            <div className="mt-8 flex h-[220px] items-center justify-center rounded-[8px] border border-white/[0.04] bg-white/[0.015]">
              {demo3Mode === 'idle' ? (
                <FlightCompanionAvatar followPointer idleBlink label={demoCopy.avatarLabels.mainIdle} size="lg" />
              ) : (
                <FlightCompanionAvatar
                  clickReaction="shy-startle"
                  demoSequence="bored-cheerful"
                  key={sequenceKey}
                  label={demoCopy.avatarLabels.boredCheerful}
                  onReactionComplete={() => setDemo3Mode('idle')}
                  onSequenceComplete={() => setDemo3Mode('idle')}
                  size="lg"
                />
              )}
            </div>

            <button
              className="mt-4 inline-flex h-9 items-center justify-center rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-3 text-[12px] text-[#d1d5db] hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
              disabled={demo3Mode === 'bored'}
              onClick={() => {
                setSequenceKey((value) => value + 1);
                setDemo3Mode('bored');
              }}
              type="button"
            >
              {demo03.action}
            </button>

            <div className="mt-4 flex flex-wrap gap-2">
              {demoCopy.boredSteps.map((step, index) => (
                <span
                  className="rounded-[999px] border border-white/[0.06] bg-white/[0.025] px-2.5 py-1 font-mono text-[10px] text-[#9ca3af]"
                  key={step}
                >
                  {String(index + 1).padStart(2, '0')} {step}
                </span>
              ))}
            </div>
          </section>

          <section className="rounded-[8px] border border-white/[0.06] bg-[#151515] p-5 shadow-[var(--shadow-inner)]">
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#6b7280]">{demo04.index}</div>
            <h2 className="mt-2 text-[16px] font-medium text-[#e5e7eb]">{demo04.title}</h2>
            <p className="mt-2 max-w-[560px] text-[12px] leading-5 text-[#9ca3af]">
              {demo04.description}
            </p>

            <div className="companion-demo-stage mt-8 flex h-[220px] items-center justify-center rounded-[8px] border border-white/[0.04] bg-white/[0.015]">
              {butterflyState ? (
                <>
                  {butterflyState.showButterfly ? (
                    <span className="companion-demo-butterfly is-continuous" style={butterflyState.butterflyStyle}>
                    <span className="companion-demo-butterfly-wing companion-demo-butterfly-wing-left" />
                    <span className="companion-demo-butterfly-body" />
                    <span className="companion-demo-butterfly-wing companion-demo-butterfly-wing-right" />
                    </span>
                  ) : null}
                  {butterflyState.noteVisible ? <span className="companion-demo-note">♪</span> : null}
                  <FlightCompanionAvatar
                    expression={butterflyState.expression}
                    gazeOverride={butterflyState.gaze}
                    label={demoCopy.avatarLabels.butterfly}
                    size="lg"
                  />
                </>
              ) : (
                <FlightCompanionAvatar followPointer idleBlink label={demoCopy.avatarLabels.mainIdle} size="lg" />
              )}
            </div>

            <button
              className="mt-4 inline-flex h-9 items-center justify-center rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-3 text-[12px] text-[#d1d5db] hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
              disabled={butterflyProgress !== null}
              onClick={() => setButterflyProgress(0)}
              type="button"
            >
              {demo04.action}
            </button>
          </section>

          <section className="rounded-[8px] border border-white/[0.06] bg-[#151515] p-5 shadow-[var(--shadow-inner)]">
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#6b7280]">{demo05.index}</div>
            <h2 className="mt-2 text-[16px] font-medium text-[#e5e7eb]">{demo05.title}</h2>
            <p className="mt-2 max-w-[560px] text-[12px] leading-5 text-[#9ca3af]">
              {demo05.description}
            </p>

            <div className="companion-demo-stage mt-8 flex h-[220px] items-center justify-center rounded-[8px] border border-white/[0.04] bg-white/[0.015]">
              {coffeeState ? (
                <>
                  <span className="companion-demo-coffee" style={coffeeState.cupStyle}>
                    {coffeeState.showSteam ? (
                      <span className="companion-demo-steam">
                        <span />
                        <span />
                        <span />
                      </span>
                    ) : null}
                    <span className="companion-demo-cup">
                      <span className="companion-demo-cup-handle" />
                    </span>
                  </span>
                  <span className="companion-demo-avatar-motion" style={coffeeState.avatarStyle}>
                    <FlightCompanionAvatar
                      expression={coffeeState.expression}
                      gazeOverride={coffeeState.gaze}
                      label={demoCopy.avatarLabels.coffee}
                      size="lg"
                    />
                  </span>
                </>
              ) : (
                <FlightCompanionAvatar followPointer idleBlink label={demoCopy.avatarLabels.mainIdle} size="lg" />
              )}
            </div>

            <button
              className="mt-4 inline-flex h-9 items-center justify-center rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-3 text-[12px] text-[#d1d5db] hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
              disabled={coffeeProgress !== null}
              onClick={() => setCoffeeProgress(0)}
              type="button"
            >
              {demo05.action}
            </button>
          </section>

          <section className="rounded-[8px] border border-white/[0.06] bg-[#151515] p-5 shadow-[var(--shadow-inner)]">
            <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#6b7280]">{demo06.index}</div>
            <h2 className="mt-2 text-[16px] font-medium text-[#e5e7eb]">{demo06.title}</h2>
            <p className="mt-2 max-w-[560px] text-[12px] leading-5 text-[#9ca3af]">
              {demo06.description}
            </p>

            <div className="companion-demo-stage mt-8 flex h-[220px] items-center justify-center rounded-[8px] border border-white/[0.04] bg-white/[0.015]">
              {ideaState ? (
                <>
                  <span className="companion-demo-thinking-hand" style={ideaState.handStyle}>
                    <span className="companion-demo-thinking-thumb" />
                  </span>
                  <span className="companion-demo-idea-mark" style={ideaState.markStyle}>!</span>
                  <span className="companion-demo-avatar-motion" style={ideaState.avatarStyle}>
                    <FlightCompanionAvatar
                      expression={ideaState.expression}
                      gazeOverride={ideaState.gaze}
                      label={demoCopy.avatarLabels.idea}
                      size="lg"
                    />
                  </span>
                </>
              ) : (
                <FlightCompanionAvatar followPointer idleBlink label={demoCopy.avatarLabels.mainIdle} size="lg" />
              )}
            </div>

            <button
              className="mt-4 inline-flex h-9 items-center justify-center rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-3 text-[12px] text-[#d1d5db] hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-50"
              disabled={ideaProgress !== null}
              onClick={() => setIdeaProgress(0)}
              type="button"
            >
              {demo06.action}
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
