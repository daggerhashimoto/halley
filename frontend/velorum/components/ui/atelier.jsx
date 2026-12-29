import { useState, useRef, useEffect } from 'react';
import {
  motion,
  useSpring,
  useReducedMotion,
  AnimatePresence,
} from 'motion/react';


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
export function AnimatedTooltip({ label, children, className = '' }) {
  const [show, setShow] = useState(false);
  const reduce = useReducedMotion();

  useEffect(() => {
    if (!show) return;
    // Hover can open the label while keyboard focus is elsewhere.
    function dismiss(event) {
      if (event.key === 'Escape') setShow(false);
    }
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [show]);

  return (
    <span
      className={'tip-host ' + className}
      onPointerEnter={event => {
        if (event.pointerType !== 'touch') setShow(true);
      }}
      onPointerLeave={event => {
        if (!event.currentTarget.querySelector(':focus-visible')) setShow(false);
      }}
      onFocus={event => setShow(event.target.matches(':focus-visible'))}
      onBlur={() => setShow(false)}
      onClick={() => setShow(false)}
    >
      {children}
      {show && (
        <motion.span
          aria-hidden="true"
          className="tip-placement"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: reduce ? 0 : 0.14 }}
        >
          <span className="tip">{label}</span>
        </motion.span>
      )}
    </span>
  );
}

// Digit changes are keyed from the decimal point so the other columns never reseat.
export function NumberFlow({ value, className = '' }) {
  const reduce = useReducedMotion(),
    str = String(value);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; }, []);
  const anchor = str.includes('.') ? str.indexOf('.') : str.length;
  return (
    <span className={'number ' + className}>
      <span aria-label={str}>
        {str.split('').map((d, i) =>
          /\d/.test(d) ? (
            <span className="slot" key={i - anchor}>
              <motion.span
                key={d}
                initial={mounted.current && !reduce ? { y: '25%', opacity: 0.4 } : false}
                animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
                transition={{ duration: reduce ? 0 : 0.3, ease }}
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
