'use client';

// Adapted from Aceternity UI Animated Tabs. Each trade shares one controlled form.
import { motion, useReducedMotion } from 'motion/react';
import { useRef } from 'react';
import { Icon } from '../../marks.jsx';

export function Tabs({ tabs, active, onChange, label, id, children }) {
  const buttons = useRef([]);
  const reduce = useReducedMotion();
  function navigate(event, index) {
    const next = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons.current[next].focus({ preventScroll: true });
    onChange(tabs[next].value);
  }
  return (
    <>
      <div className="modes" role="tablist" aria-label={label}>
        {tabs.map((tab, index) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            data-do={tab.value}
            aria-selected={tab.value === active}
            tabIndex={tab.value === active ? 0 : -1}
            id={id + '-' + tab.value}
            aria-controls={id + '-panel'}
            ref={(el) => {
              buttons.current[index] = el;
            }}
            onKeyDown={(event) => navigate(event, index)}
            onClick={() => onChange(tab.value)}
          >
            {tab.value === active && (
              <motion.div
                aria-hidden="true"
                layoutId={reduce ? undefined : id + '-active'}
                transition={{ type: 'spring', bounce: 0.16, duration: 0.36 }}
                className="selected-tab"
              />
            )}
            <span className="tab-label">
              <Icon name={tab.value.toLowerCase()} size={17} />
              {tab.title}
            </span>
          </button>
        ))}
      </div>
      <div role="tabpanel" id={id + '-panel'} aria-labelledby={id + '-' + active}>
        {children}
      </div>
    </>
  );
}
