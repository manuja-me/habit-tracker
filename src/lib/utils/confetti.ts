import type confetti from 'canvas-confetti';

let celebrationInstance: confetti.CreateTypes | null = null;
let confettiPromise: Promise<confetti.CreateTypes> | null = null;

async function getConfetti(): Promise<confetti.CreateTypes> {
  if (celebrationInstance) {
    return celebrationInstance;
  }

  if (!confettiPromise) {
    confettiPromise = import('canvas-confetti')
      .then((mod) => {
        const confettiModule = mod.default;
        celebrationInstance = confettiModule.create(undefined, {
          resize: true,
          useWorker: false,
        });
        return celebrationInstance;
      })
      .catch((error) => {
        confettiPromise = null;
        throw error;
      });
  }

  return confettiPromise;
}

export function triggerDailyCelebration() {
  if (typeof window === 'undefined') return;

  void getConfetti()
    .then((fireConfetti) => {
      const count = 200;
      const defaults: confetti.Options = {
        origin: { y: 0.7 },
        zIndex: 9999,
        disableForReducedMotion: true,
      };

      function fire(particleRatio: number, opts: confetti.Options) {
        fireConfetti({
          ...defaults,
          ...opts,
          particleCount: Math.floor(count * particleRatio),
        });
      }

      fire(0.25, {
        spread: 26,
        startVelocity: 55,
        colors: ['#FF3B30', '#E02D24', '#FF6961'],
      });

      fire(0.2, {
        spread: 60,
        colors: ['#6366F1', '#818CF8', '#A5B4FC'],
      });

      fire(0.35, {
        spread: 100,
        decay: 0.91,
        scalar: 0.8,
        colors: ['#F59E0B', '#FBBF24', '#FCD34D'],
      });

      fire(0.1, {
        spread: 120,
        startVelocity: 25,
        decay: 0.92,
        scalar: 1.2,
        colors: ['#EC4899', '#F472B6'],
      });

      fire(0.1, {
        spread: 120,
        startVelocity: 45,
        colors: ['#06B6D4', '#22D3EE'],
      });
    })
    .catch(() => {
      // Ignore dynamic chunk load failures for non-essential celebration effects.
    });
}
