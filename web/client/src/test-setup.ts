import '@testing-library/jest-dom/vitest';
import { configure } from '@testing-library/react';
import { MotionGlobalConfig } from 'motion/react';

// animations jump straight to their end state in tests; jsdom has no IntersectionObserver, so scroll reveals fire immediately
MotionGlobalConfig.skipAnimations = true;
if (typeof IntersectionObserver === 'undefined') {
  class ImmediateObserver {
    constructor(private readonly cb: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.cb([{ isIntersecting: true, target, intersectionRatio: 1 } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = ImmediateObserver;
}

// lazy-loaded routes can take a while to import when the whole suite runs in parallel
configure({ asyncUtilTimeout: 4000 });
