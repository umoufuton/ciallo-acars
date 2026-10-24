import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import './FlightCompanionAvatar.css';

export type CompanionExpression =
  | 'idle'
  | 'blink'
  | 'sleepy'
  | 'asleep'
  | 'drowsy'
  | 'startled'
  | 'bubble-pop'
  | 'look-left'
  | 'look-right'
  | 'look-up'
  | 'look-down'
  | 'embarrassed'
  | 'downcast'
  | 'bored-left'
  | 'bored-right'
  | 'cheerful-sway'
  | 'happy'
  | 'coffee-sip'
  | 'settled';

type FlightCompanionAvatarProps = {
  expression?: CompanionExpression;
  idleBlink?: boolean;
  demoSequence?: 'nap-lookaround' | 'bored-cheerful';
  followPointer?: boolean;
  gazeOverride?: { x: number; y: number };
  clickReaction?: 'shy-startle';
  onReactionComplete?: () => void;
  onSequenceComplete?: () => void;
  label?: string;
  size?: 'sm' | 'md' | 'lg';
};

const NAP_SEQUENCE: Array<{ expression: CompanionExpression; duration: number }> = [
  { expression: 'idle', duration: 1600 },
  { expression: 'sleepy', duration: 2100 },
  { expression: 'drowsy', duration: 1900 },
  { expression: 'asleep', duration: 3400 },
  { expression: 'bubble-pop', duration: 260 },
  { expression: 'startled', duration: 780 },
  { expression: 'look-left', duration: 980 },
  { expression: 'look-right', duration: 980 },
  { expression: 'look-up', duration: 880 },
  { expression: 'look-down', duration: 880 },
  { expression: 'embarrassed', duration: 2300 },
  { expression: 'settled', duration: 1800 },
];

const BORED_CHEERFUL_SEQUENCE: Array<{ expression: CompanionExpression; duration: number }> = [
  { expression: 'idle', duration: 2600 },
  { expression: 'bored-left', duration: 2300 },
  { expression: 'idle', duration: 1400 },
  { expression: 'bored-right', duration: 2300 },
  { expression: 'idle', duration: 1400 },
  { expression: 'bored-left', duration: 1900 },
  { expression: 'bored-right', duration: 1900 },
  { expression: 'cheerful-sway', duration: 5600 },
  { expression: 'idle', duration: 1000 },
];

const SHY_STARTLE_SEQUENCE: Array<{ expression: CompanionExpression; duration: number }> = [
  { expression: 'cheerful-sway', duration: 350 },
  { expression: 'startled', duration: 800 },
  { expression: 'downcast', duration: 1800 },
  { expression: 'embarrassed', duration: 1500 },
  { expression: 'idle', duration: 900 },
];

export function FlightCompanionAvatar({
  expression = 'idle',
  idleBlink = false,
  demoSequence,
  followPointer = false,
  gazeOverride,
  clickReaction,
  onReactionComplete,
  onSequenceComplete,
  label = 'Flight companion avatar',
  size = 'md',
}: FlightCompanionAvatarProps) {
  const avatarRef = useRef<HTMLDivElement | null>(null);
  const [blinkExpression, setBlinkExpression] = useState<CompanionExpression | null>(null);
  const [sequenceIndex, setSequenceIndex] = useState(0);
  const [reactionIndex, setReactionIndex] = useState<number | null>(null);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });

  useEffect(() => {
    if (!demoSequence) {
      setSequenceIndex(0);
      return;
    }

    const sequence = demoSequence === 'nap-lookaround' ? NAP_SEQUENCE : BORED_CHEERFUL_SEQUENCE;
    const current = sequence[sequenceIndex];
    if (!Number.isFinite(current.duration)) return;

    const timer = window.setTimeout(() => {
      setSequenceIndex((value) => {
        const next = value + 1;
        if (next >= sequence.length) {
          onSequenceComplete?.();
          return 0;
        }

        return next;
      });
    }, current.duration);

    return () => window.clearTimeout(timer);
  }, [demoSequence, onSequenceComplete, sequenceIndex]);

  useEffect(() => {
    if (reactionIndex === null) return;

    const current = SHY_STARTLE_SEQUENCE[reactionIndex];
    const timer = window.setTimeout(() => {
      setReactionIndex((value) => {
        if (value === null) return null;
        const next = value + 1;
        if (next >= SHY_STARTLE_SEQUENCE.length) {
          onReactionComplete?.();
          return null;
        }
        return next;
      });
    }, current.duration);

    return () => window.clearTimeout(timer);
  }, [onReactionComplete, reactionIndex]);

  useEffect(() => {
    if (!idleBlink || demoSequence) return;

    let blinkTimer: number;
    let restoreTimer: number;

    const scheduleBlink = () => {
      const delay = 2200 + Math.random() * 2800;
      blinkTimer = window.setTimeout(() => {
        setBlinkExpression('blink');
        restoreTimer = window.setTimeout(() => {
          setBlinkExpression(null);
          scheduleBlink();
        }, 130);
      }, delay);
    };

    scheduleBlink();

    return () => {
      window.clearTimeout(blinkTimer);
      window.clearTimeout(restoreTimer);
    };
  }, [demoSequence, idleBlink]);

  useEffect(() => {
    if (!followPointer) {
      setGaze({ x: 0, y: 0 });
      return;
    }

    const handlePointerMove = (event: PointerEvent) => {
      const rect = avatarRef.current?.getBoundingClientRect();
      if (!rect) return;

      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const dx = event.clientX - centerX;
      const dy = event.clientY - centerY;
      const distance = Math.hypot(dx, dy);
      const activationRadius = Math.max(rect.width, rect.height) * 1.55;

      if (distance > activationRadius) {
        setGaze({ x: 0, y: 0 });
        return;
      }

      const nextX = Math.max(-1, Math.min(1, dx / activationRadius)) * 7;
      const nextY = Math.max(-1, Math.min(1, dy / activationRadius)) * 5;

      setGaze({ x: nextX, y: nextY });
    };

    const handlePointerLeaveWindow = () => {
      setGaze({ x: 0, y: 0 });
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerleave', handlePointerLeaveWindow);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerleave', handlePointerLeaveWindow);
    };
  }, [followPointer]);

  const baseExpression = useMemo(() => {
    if (demoSequence === 'nap-lookaround') {
      return NAP_SEQUENCE[sequenceIndex].expression;
    }

    if (demoSequence === 'bored-cheerful') {
      return BORED_CHEERFUL_SEQUENCE[sequenceIndex].expression;
    }

    return blinkExpression ?? expression;
  }, [blinkExpression, demoSequence, expression, sequenceIndex]);

  const activeExpression = reactionIndex === null ? baseExpression : SHY_STARTLE_SEQUENCE[reactionIndex].expression;
  const canClickReact = clickReaction === 'shy-startle' && baseExpression === 'cheerful-sway' && reactionIndex === null;
  const resolvedGaze = gazeOverride ?? gaze;
  const avatarStyle = followPointer || gazeOverride
    ? ({
        '--eye-x': `${resolvedGaze.x.toFixed(2)}px`,
        '--eye-y': `${resolvedGaze.y.toFixed(2)}px`,
      } as CSSProperties)
    : undefined;

  const handleClick = () => {
    if (!canClickReact) return;
    setReactionIndex(0);
  };

  return (
    <div
      aria-label={label}
      className="flight-companion-avatar"
      data-expression={activeExpression}
      data-clickable={canClickReact}
      data-tracking={Boolean(gazeOverride)}
      data-size={size}
      onClick={handleClick}
      ref={avatarRef}
      role="img"
      style={avatarStyle}
    >
      <div className="flight-companion-screen">
        <div className="flight-companion-scanline" />
        <span className="flight-companion-cheek flight-companion-cheek-left" />
        <span className="flight-companion-cheek flight-companion-cheek-right" />
        <span className="flight-companion-eye flight-companion-eye-left" />
        <span className="flight-companion-eye flight-companion-eye-right" />
        <span className="flight-companion-mouth" />
        <span className="flight-companion-sweat" />
        <span className="flight-companion-sleep-bubble" />
      </div>
    </div>
  );
}
