// Whether the player asked their system for less motion. Animations then show their end state at once.
export const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
