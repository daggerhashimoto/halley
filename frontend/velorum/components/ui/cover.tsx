import { useId, type ReactNode } from "react";
import { motion } from "motion/react";

// Aceternity Cover, adapted for inline text. The parent triggers one pass on selection.
// https://ui.aceternity.com/components/container-cover
function Beam({ delay }: { delay: number }) {
  const id = useId();
  return (
    <svg viewBox="0 0 100 1" preserveAspectRatio="none" width="100%" height="1">
      <defs>
        <motion.linearGradient id={id} gradientUnits="userSpaceOnUse" y1="0" y2="0"
          variants={{
            idle: { x1: 0, x2: -35, transition: { duration: 0 } },
            sweep: { x1: 135, x2: 100, transition: { delay, duration: .55, ease: "linear" } },
          }}>
          <stop stopColor="currentColor" stopOpacity="0" />
          <stop offset=".12" stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </motion.linearGradient>
      </defs>
      <path d="M0 .5H100" stroke={`url(#${id})`} />
    </svg>
  );
}

export function Cover({ children }: { children: ReactNode }) {
  return (
    <em className="word-cover">
      <span className="cover-frame" aria-hidden="true">
        <Beam delay={0} />
        <Beam delay={.09} />
      </span>
      {children}
    </em>
  );
}
