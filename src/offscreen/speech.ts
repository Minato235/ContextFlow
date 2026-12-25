/** A conservative energy gate, not a speech classifier. Quiet speech can fall below it. */
export function hasAudibleSpeech(samples: Float32Array): boolean {
  const frameSize = 320; // 20 ms at 16 kHz
  let activeFrames = 0;
  for (let start = 0; start < samples.length; start += frameSize) {
    const end = Math.min(start + frameSize, samples.length);
    let energy = 0;
    for (let i = start; i < end; i++) energy += samples[i] * samples[i];
    if (Math.sqrt(energy / (end - start)) >= 0.005) activeFrames++;
    if (activeFrames >= 3) return true;
  }
  return false;
}
