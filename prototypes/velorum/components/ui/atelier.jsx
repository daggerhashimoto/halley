import { useState, useRef, useEffect } from 'react';
import {
  motion,
  useSpring,
  useMotionValue,
  useTransform,
  useReducedMotion,
  AnimatePresence,
  useAnimate,
  stagger,
} from 'motion/react';
import { Icon } from '../../marks.jsx';

export const ease = [0.2, 0.82, 0.18, 1];

// Aceternity Glowing Effect, scoped to the trading panel. The starfield never listens for input.
export function GlowingEffect() {
  const ref = useRef(null),
    reduce = useReducedMotion();
  useEffect(() => {
    if (reduce || !matchMedia('(any-hover: hover)').matches) return;
    const layer = ref.current,
      panel = layer.parentElement;
    let frame = 0;
    function follow(e) {
      if (e.pointerType === 'touch') return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const bounds = panel.getBoundingClientRect(),
          x = e.clientX - bounds.x,
          y = e.clientY - bounds.y;
        const angle = 90 + (Math.atan2(y - bounds.height / 2, x - bounds.width / 2) * 180) / Math.PI;
        layer.style.setProperty('--start', angle + 'deg');
        layer.style.setProperty('--gleam-x', x + 'px');
        layer.style.setProperty('--gleam-y', y + 'px');
        layer.style.opacity = '1';
      });
    }
    function leave() {
      cancelAnimationFrame(frame);
      layer.style.opacity = '0';
    }
    panel.addEventListener('pointermove', follow, { passive: true });
    panel.addEventListener('pointerleave', leave);
    return () => {
      leave();
      panel.removeEventListener('pointermove', follow);
      panel.removeEventListener('pointerleave', leave);
    };
  }, [reduce]);
  return <div className="glowing-effect" ref={ref} aria-hidden="true" />;
}

// Aceternity Magnetic Button, limited to a few pixels inside a stationary hit area.
export function Magnetic({ children, className = '', ...props }) {
  const reduce = useReducedMotion();
  const x = useSpring(0, { stiffness: 350, damping: 26 }),
    y = useSpring(0, { stiffness: 350, damping: 26 });
  function move(e) {
    if (reduce || e.pointerType !== 'mouse') return;
    const { width, height, left, top } = e.currentTarget.getBoundingClientRect();
    x.set(((e.clientX - left) / width - 0.5) * 7);
    y.set(((e.clientY - top) / height - 0.5) * 5);
  }
  return (
    <button
      {...props}
      className={'magnetic ' + className}
      onPointerMove={move}
      onPointerLeave={() => {
        x.set(0);
        y.set(0);
      }}
    >
      <motion.span className="magnet" style={{ x, y }}>
        {children}
      </motion.span>
    </button>
  );
}

// Aceternity Moving Border with normalized SVG path length.
export function MovingBorder() {
  return (
    <svg aria-hidden="true" className="moving-border" width="100%" height="100%">
      <rect
        x=".75"
        y=".75"
        width="100%"
        height="100%"
        pathLength="100"
        rx="13"
        ry="13"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="8 92"
      />
    </svg>
  );
}

// Aceternity Card Hover placed beneath the active asset or navigation item.
export function HoverEffect({ active, id }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence>
      {active && (
        <motion.span
          className="hover-effect"
          layoutId={reduce ? undefined : id}
          aria-hidden="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ opacity: { duration: 0.16 }, layout: { duration: 0.24, ease } }}
        />
      )}
    </AnimatePresence>
  );
}

// Aceternity Animated Tooltip with keyboard access.
export function AnimatedTooltip({ label, children, side = 'center', className = '' }) {
  const [show, set] = useState(false);
  const reduce = useReducedMotion(),
    x = useMotionValue(0);
  const rotate = useSpring(useTransform(x, [-1, 1], [-2, 2]), { stiffness: 240, damping: 18 });
  const translateX = useSpring(useTransform(x, [-1, 1], [-6, 6]), { stiffness: 240, damping: 18 });
  function move(e) {
    const r = e.currentTarget.getBoundingClientRect();
    x.set(((e.clientX - r.x) / r.width) * 2 - 1);
  }
  return (
    <span
      className={'tip-host ' + className}
      onMouseEnter={() => set(true)}
      onMouseLeave={() => set(false)}
      onMouseMove={move}
      onFocus={() => set(true)}
      onBlur={() => set(false)}
      onClick={() => set(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') set(false);
      }}
    >
      {children}
      <AnimatePresence>
        {show && (
          <span aria-hidden="true" className={'tip-placement ' + side}>
            <motion.span
              className="tip"
              style={reduce ? {} : { x: translateX, rotate }}
              initial={{ opacity: 0, y: reduce ? 0 : 7, scale: reduce ? 1 : 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 3 }}
              transition={reduce ? { duration: 0 } : { type: 'spring', bounce: 0.12, duration: 0.26 }}
            >
              {label}
            </motion.span>
          </span>
        )}
      </AnimatePresence>
    </span>
  );
}

// Aceternity Text Generate Effect is reserved for a completed action.
export function TextGenerateEffect({ text }) {
  const [scope, animate] = useAnimate(),
    reduce = useReducedMotion();
  useEffect(() => {
    if (!reduce)
      animate(
        'span',
        { opacity: [0.25, 1], filter: ['blur(5px)', 'blur(0px)'], y: [3, 0] },
        { duration: 0.32, ease, delay: stagger(0.045) },
      );
  }, [text, reduce]);
  const words = text.split(' ');
  return (
    <span ref={scope}>
      {words.map((w, i) => (
        <span key={i} style={{ display: 'inline-block' }}>
          {w}
          {i < words.length - 1 ? '\u00a0' : ''}
        </span>
      ))}
    </span>
  );
}

// Digit changes are keyed from the decimal point so the other columns never reseat.
export function NumberFlow({ value, className = '' }) {
  const reduce = useReducedMotion(),
    str = String(value);
  if (reduce) return <span className={'number ' + className}>{str}</span>;
  const anchor = str.includes('.') ? str.indexOf('.') : str.length;
  return (
    <span className={'number ' + className}>
      <span aria-label={str}>
        {str.split('').map((d, i) =>
          /\d/.test(d) ? (
            <span className="slot" key={i - anchor}>
              <motion.span
                key={d}
                initial={{ y: '32%', opacity: 0.36, filter: 'blur(1.2px)' }}
                animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
                transition={{ duration: 0.3, ease, delay: Math.min(0.09, i * 0.009) }}
              >
                {d}
              </motion.span>
            </span>
          ) : (
            <span key={i - anchor}>{d}</span>
          ),
        )}
      </span>
    </span>
  );
}

export function Primary({ children, action, className = '', ...props }) {
  return (
    <button className={'primary ' + className} data-do={action} {...props}>
      <MovingBorder />
      <span className="label-main">{children}</span>
      <Icon name="arrow" size={21} />
    </button>
  );
}

export function Scene({ children, mode = 'step', direction = 1 }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={mode}
      initial={reduce ? false : { opacity: 0.25, x: direction * 9 }}
      animate={{ x: 0, opacity: 1 }}
      transition={{ duration: 0.28, ease }}
    >
      {children}
    </motion.div>
  );
}
