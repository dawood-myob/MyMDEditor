import { useLayoutEffect, useRef, type ElementType, type ReactNode } from 'react';
import { AnimatePresence, LazyMotion, MotionConfig, MotionGlobalConfig, animate, m, useReducedMotion, type Transition, type Variants } from 'motion/react';

/**
 * Cortexa animation layer, built on Motion (https://motion.dev).
 * - One place for the springs / easings so the whole app moves with the same feel.
 * - MotionConfig reducedMotion="user" makes every component here respect the OS "reduce motion" setting.
 * - The engine is loaded lazily (LazyMotion) and components use the small `m` primitive.
 */
export { AnimatePresence, m };

export const spring: Transition = { type: 'spring', stiffness: 460, damping: 34, mass: 0.7 };
export const soft: Transition = { type: 'spring', stiffness: 220, damping: 26, mass: 0.9 };
export const ease = [0.2, 0.8, 0.2, 1] as const;

const loadFeatures = () => import('./features').then((mod) => mod.default);

export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={loadFeatures} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}

/** Page / panel entrance: fades in while settling upwards. */
export function PageEnter({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <m.div className={className} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={soft}>
      {children}
    </m.div>
  );
}

/** Scroll reveal: rises into place once, the first time it enters the viewport. */
export function Reveal({ children, className, delay = 0, y = 24, as = 'div' }: { children: ReactNode; className?: string; delay?: number; y?: number; as?: 'div' | 'section' | 'li' | 'article' }) {
  const Tag = m[as] as ElementType;
  return (
    <Tag className={className} initial={{ opacity: 0, y }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '0px 0px -8% 0px' }} transition={{ ...soft, delay }}>
      {children}
    </Tag>
  );
}

export const staggerContainer = (stagger = 0.06, delayChildren = 0.04): Variants => ({
  hidden: {},
  show: { transition: { staggerChildren: stagger, delayChildren } },
});

export const staggerItem: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: soft },
};

/** A number that counts up to its value (and between values) instead of snapping. */
export function CountUp({ value, format = (n: number) => n.toLocaleString() }: { value: number; format?: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef(0);
  const reduced = useReducedMotion();

  useLayoutEffect(() => {
    const node = ref.current;
    const from = previous.current;
    previous.current = value;
    if (!node || reduced || MotionGlobalConfig.skipAnimations || from === value) return;
    node.textContent = format(from);
    const controls = animate(from, value, {
      duration: Math.min(1.2, 0.5 + Math.abs(value - from) / 400),
      ease,
      onUpdate: (v) => {
        node.textContent = format(Math.round(v));
      },
      onComplete: () => {
        node.textContent = format(value);
      },
    });
    return () => controls.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, reduced]);

  return <span ref={ref}>{format(value)}</span>;
}
