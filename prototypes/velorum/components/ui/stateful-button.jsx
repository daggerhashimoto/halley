'use client';

// Adapted from Aceternity UI Stateful Button. Announce the result of the action
// and keep a failed action retryable. Only the pending state runs the spinner.
import { MovingBorder } from './atelier.jsx';
import { useContext, createContext, useRef, useState, useEffect } from 'react';
import { motion, useAnimate, useReducedMotion } from 'motion/react';

export const Processing = createContext(() => {});
export function StatefulButton({ children, onClick, onComplete, disabled, action }) {
  const processing = useContext(Processing);
  const [scope, animate] = useAnimate();
  const [phase, setPhase] = useState('idle');
  const [error, setError] = useState('');
  const locked = useRef(false);
  const alive = useRef(false);
  const reduce = useReducedMotion();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (locked.current) processing(false);
    };
  }, []);
  const animateLoading = () => animate('.loader', { scale: 1, opacity: 1 }, { duration: 0.15 });
  const animateSuccess = async () => {
    await animate('.loader', { scale: 0.4, opacity: 0 }, { duration: 0.09 });
    if (alive.current) await animate('.accepted', { scale: [0, 1.1, 1], opacity: 1 }, { duration: 0.32 });
  };
  async function handleClick() {
    if (disabled || locked.current) return;
    locked.current = true;
    processing(true);
    setError('');
    setPhase('working');
    if (!reduce) await animateLoading();
    if (!alive.current) return;
    let result;
    try {
      result = await onClick();
    } catch (error) {
      if (!alive.current) return;
      setError(error.message || 'This action could not be completed. Please try again.');
      if (!reduce) animate('.loader', { opacity: 0, scale: 0 }, { duration: 0.1 });
      setPhase('idle');
      locked.current = false;
      processing(false);
      return;
    }
    if (!alive.current) return;
    setPhase('done');
    if (!reduce) await animateSuccess();
    if (alive.current) {
      processing(false);
      onComplete(result);
    }
  }
  return (
    <>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <motion.button
        ref={scope}
        type="button"
        className={'primary stateful' + (phase !== 'idle' ? ' busy' : '')}
        data-do={action}
        aria-busy={phase === 'working'}
        disabled={disabled || phase !== 'idle'}
        onClick={handleClick}
      >
        <MovingBorder />
        <span className="label-main" aria-live="polite">
          {phase === 'working' ? 'Updating demo wallet' : phase === 'done' ? 'Demo updated' : children}
        </span>
        <span className="action-state" aria-hidden="true">
          {phase === 'idle' && (
            <svg viewBox="0 0 24 24">
              <path d="M4 12h15m-6-6 6 6-6 6" />
            </svg>
          )}
          <motion.svg
            className="loader"
            viewBox="0 0 24 24"
            initial={{ scale: 0, opacity: 0 }}
            animate={phase === 'working' && !reduce ? { rotate: [0, 360] } : { rotate: 0 }}
            transition={{ duration: 0.65, repeat: phase === 'working' ? Infinity : 0, ease: 'linear' }}
          >
            <path d="M12 3a9 9 0 1 0 9 9" />
          </motion.svg>
          <motion.svg className="accepted" viewBox="0 0 24 24" initial={{ scale: 0, opacity: 0 }}>
            <circle cx="12" cy="12" r="9" />
            <path d="M8 12l3 3 5-6" />
          </motion.svg>
        </span>
      </motion.button>
    </>
  );
}
