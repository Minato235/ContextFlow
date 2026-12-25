import { animate } from "motion/mini";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const transient = new Map<HTMLElement, ReturnType<typeof animate>>();
let liveAnimations: ReturnType<typeof animate>[] = [];

function playOnce(element: HTMLElement, keyframes: Parameters<typeof animate>[1], duration: number): void {
  if (reducedMotion.matches || document.hidden) return;
  transient.get(element)?.cancel();
  const animation = animate(element, keyframes, { duration, ease: "easeOut" });
  transient.set(element, animation);
  void animation.then(() => {
    if (transient.get(element) === animation) transient.delete(element);
  });
}

export function animateButton(button: HTMLButtonElement): void {
  playOnce(button, { transform: ["scale(1)", "scale(0.965)", "scale(1)"] }, 0.21);
}

export function animateTranscriptEntry(entry: HTMLElement): void {
  playOnce(entry, { opacity: [0, 1], transform: ["translateY(5px)", "translateY(0)"] }, 0.22);
}

export function bindLiveMotion(status: HTMLElement, orb: HTMLElement): () => void {
  const orbit = orb.querySelector<HTMLElement>(".orb-orbit")!;
  const glint = orb.querySelector<HTMLElement>(".orb-glint")!;
  const bars = orb.querySelectorAll<HTMLElement>(".orb-wave i");

  function sync(): void {
    for (const animation of liveAnimations) animation.cancel();
    liveAnimations = [];

    if (reducedMotion.matches || document.hidden) {
      for (const animation of transient.values()) animation.cancel();
      transient.clear();
      return;
    }
    if (!status.classList.contains("status-running")) {
      transient.get(glint)?.cancel();
      transient.delete(glint);
      return;
    }

    liveAnimations.push(animate(status, {
      opacity: [1, 0.62, 1],
      transform: ["scale(1)", "scale(1.25)", "scale(1)"],
    }, { duration: 1.8, repeat: Infinity, ease: "easeInOut" }));

    if (orb.dataset.live === "true") return;

    liveAnimations.push(animate(orbit, {
      opacity: [0.46, 0.8, 0.46],
      transform: ["scale(1)", "scale(1.065)", "scale(1)"],
    }, { duration: 2.7, repeat: Infinity, ease: "easeInOut" }));

    playOnce(glint, {
      opacity: [0, 0.75, 0],
      transform: ["translateX(-35%)", "translateX(35%)"],
    }, 0.85);

    bars.forEach((bar, index) => {
      liveAnimations.push(animate(bar, {
        transform: ["scaleY(0.55)", "scaleY(1)", "scaleY(0.55)"],
      }, { duration: 0.78 + index * 0.06, delay: index * 0.09, repeat: Infinity, ease: "easeInOut" }));
    });
  }

  reducedMotion.addEventListener("change", sync);
  document.addEventListener("visibilitychange", sync);
  return sync;
}
