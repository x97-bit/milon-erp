/**
 * Scan Sound Effects
 * Custom audio feedback for barcode scanning operations
 * Uses Web Audio API for instant, reliable sound playback
 */

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext {
  if (!audioContext) {
    audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
  }
  // Resume if suspended (browser autoplay policy)
  if (audioContext.state === "suspended") {
    audioContext.resume();
  }
  return audioContext;
}

/**
 * Play a success sound - pleasant ascending two-tone beep
 * Used when barcode is scanned and item is found
 */
export function playSuccessSound(): void {
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    // First tone - lower
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.frequency.value = 880; // A5
    osc1.type = "sine";
    gain1.gain.setValueAtTime(0.4, now);
    gain1.gain.exponentialRampToValueAtTime(0.01, now + 0.12);
    osc1.start(now);
    osc1.stop(now + 0.12);

    // Second tone - higher (ascending = success)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.frequency.value = 1320; // E6
    osc2.type = "sine";
    gain2.gain.setValueAtTime(0.4, now + 0.1);
    gain2.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
    osc2.start(now + 0.1);
    osc2.stop(now + 0.25);
  } catch (e) {
    // Audio not supported, silently fail
  }
}

/**
 * Play an error sound - descending two-tone buzz
 * Used when barcode is scanned but item is NOT found
 */
export function playErrorSound(): void {
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    // First tone - higher
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.frequency.value = 440; // A4
    osc1.type = "square";
    gain1.gain.setValueAtTime(0.25, now);
    gain1.gain.exponentialRampToValueAtTime(0.01, now + 0.15);
    osc1.start(now);
    osc1.stop(now + 0.15);

    // Second tone - lower (descending = error)
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.frequency.value = 220; // A3
    osc2.type = "square";
    gain2.gain.setValueAtTime(0.25, now + 0.12);
    gain2.gain.exponentialRampToValueAtTime(0.01, now + 0.3);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.3);
  } catch (e) {
    // Audio not supported, silently fail
  }
}

/**
 * Play a scan detection beep - quick single tone
 * Used when scanner input is first detected (rapid keystrokes)
 */
export function playScanDetectedSound(): void {
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 1000;
    osc.type = "sine";
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.06);
    osc.start(now);
    osc.stop(now + 0.06);
  } catch (e) {
    // Audio not supported, silently fail
  }
}

/**
 * Play info/duplicate sound - single medium tone
 * Used when item is already selected
 */
export function playInfoSound(): void {
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 660; // E5
    osc.type = "triangle";
    gain.gain.setValueAtTime(0.3, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
    osc.start(now);
    osc.stop(now + 0.2);
  } catch (e) {
    // Audio not supported, silently fail
  }
}

/**
 * Play a pen scratch/writing sound - simulates writing in a notebook
 * Used for Death Note style name-writing animation
 * Creates a scratchy, textured sound using noise + filtered oscillators
 */
export function playPenScratchSound(): void {
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    // Create noise buffer for scratch texture
    const bufferSize = ctx.sampleRate * 1.2;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      output[i] = (Math.random() * 2 - 1) * 0.3;
    }

    // Noise source - filtered to sound like pen on paper
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;

    // Bandpass filter - makes it sound like scratching
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(3000, now);
    filter.frequency.linearRampToValueAtTime(1500, now + 1.2);
    filter.Q.value = 2;

    // Gain envelope - scratchy bursts
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    // Create scratchy bursts pattern
    for (let i = 0; i < 8; i++) {
      const t = now + i * 0.15;
      gain.gain.linearRampToValueAtTime(0.06 + Math.random() * 0.04, t);
      gain.gain.linearRampToValueAtTime(0.01, t + 0.08);
    }
    gain.gain.linearRampToValueAtTime(0, now + 1.2);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 1.2);

    // Subtle low-frequency pen pressure sound
    const pressOsc = ctx.createOscillator();
    const pressGain = ctx.createGain();
    pressOsc.type = "sine";
    pressOsc.frequency.setValueAtTime(120, now);
    pressOsc.frequency.linearRampToValueAtTime(80, now + 1.2);
    pressGain.gain.setValueAtTime(0.02, now);
    pressGain.gain.linearRampToValueAtTime(0.001, now + 1.2);
    pressOsc.connect(pressGain);
    pressGain.connect(ctx.destination);
    pressOsc.start(now);
    pressOsc.stop(now + 1.2);
  } catch (e) {
    // Audio not supported, silently fail
  }
}

/**
 * Play a single keystroke sound - like writing on a notebook with a pen
 * Very short, subtle scratch for each keypress
 * Randomized slightly for natural feel
 */
export function playKeystrokeSound(): void {
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    // Short noise burst - pen touching paper
    const bufferSize = Math.floor(ctx.sampleRate * 0.04);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      output[i] = (Math.random() * 2 - 1);
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;

    // High-pass filter for scratchy texture
    const filter = ctx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 2000 + Math.random() * 2000;
    filter.Q.value = 1 + Math.random();

    // Very short gain envelope
    const gain = ctx.createGain();
    const volume = 0.03 + Math.random() * 0.02;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.04);

    // Tiny tap sound - pen nib hitting paper
    const tap = ctx.createOscillator();
    const tapGain = ctx.createGain();
    tap.type = "sine";
    tap.frequency.value = 800 + Math.random() * 400;
    tapGain.gain.setValueAtTime(0.015, now);
    tapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.02);
    tap.connect(tapGain);
    tapGain.connect(ctx.destination);
    tap.start(now);
    tap.stop(now + 0.025);
  } catch (e) {
    // Audio not supported, silently fail
  }
}

/**
 * Play a premium luxury login sound
 * Soft, warm bell tone with gentle harmonic overtones
 * Inspired by high-end hotel lobbies and luxury brand experiences
 * Short, subtle, and sophisticated - not intrusive
 */
export function playLoginSuccessSound(): void {
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    // Warm fundamental - A4 (440Hz) with soft attack
    const fundamental = ctx.createOscillator();
    const fundGain = ctx.createGain();
    fundamental.type = "sine";
    fundamental.frequency.value = 440;
    fundGain.gain.setValueAtTime(0, now);
    fundGain.gain.linearRampToValueAtTime(0.18, now + 0.05); // Soft attack
    fundGain.gain.exponentialRampToValueAtTime(0.001, now + 1.8); // Long decay
    fundamental.connect(fundGain);
    fundGain.connect(ctx.destination);
    fundamental.start(now);
    fundamental.stop(now + 1.8);

    // Second harmonic - E5 (perfect fifth above) - adds warmth
    const harmonic2 = ctx.createOscillator();
    const harm2Gain = ctx.createGain();
    harmonic2.type = "sine";
    harmonic2.frequency.value = 659.25;
    harm2Gain.gain.setValueAtTime(0, now + 0.03);
    harm2Gain.gain.linearRampToValueAtTime(0.09, now + 0.08);
    harm2Gain.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
    harmonic2.connect(harm2Gain);
    harm2Gain.connect(ctx.destination);
    harmonic2.start(now + 0.03);
    harmonic2.stop(now + 1.5);

    // Third harmonic - A5 (octave) - crystal clarity
    const harmonic3 = ctx.createOscillator();
    const harm3Gain = ctx.createGain();
    harmonic3.type = "sine";
    harmonic3.frequency.value = 880;
    harm3Gain.gain.setValueAtTime(0, now + 0.05);
    harm3Gain.gain.linearRampToValueAtTime(0.05, now + 0.1);
    harm3Gain.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
    harmonic3.connect(harm3Gain);
    harm3Gain.connect(ctx.destination);
    harmonic3.start(now + 0.05);
    harmonic3.stop(now + 1.2);

    // Subtle high shimmer - C#6 (adds luxury sparkle)
    const shimmer = ctx.createOscillator();
    const shimmerGain = ctx.createGain();
    shimmer.type = "sine";
    shimmer.frequency.value = 1108.73;
    shimmerGain.gain.setValueAtTime(0, now + 0.08);
    shimmerGain.gain.linearRampToValueAtTime(0.025, now + 0.12);
    shimmerGain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
    shimmer.connect(shimmerGain);
    shimmerGain.connect(ctx.destination);
    shimmer.start(now + 0.08);
    shimmer.stop(now + 0.9);

    // Sub-bass warmth - A3 (gives body and depth)
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = "sine";
    sub.frequency.value = 220;
    subGain.gain.setValueAtTime(0, now);
    subGain.gain.linearRampToValueAtTime(0.06, now + 0.04);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
    sub.connect(subGain);
    subGain.connect(ctx.destination);
    sub.start(now);
    sub.stop(now + 0.8);
  } catch (e) {
    // Audio not supported, silently fail
  }
}

/**
 * Play a page flip sound - like turning a page in Death Note
 * Used when opening modals (page turning forward)
 * Creates a whooshy, papery sound with a subtle thud
 */
export function playPageFlipOpenSound(): void {
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    // Paper whoosh - filtered noise sweeping up
    const bufferSize = Math.floor(ctx.sampleRate * 0.25);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      output[i] = (Math.random() * 2 - 1);
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;

    // Bandpass filter sweeping up - paper sliding
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(800, now);
    filter.frequency.exponentialRampToValueAtTime(4000, now + 0.12);
    filter.frequency.exponentialRampToValueAtTime(1500, now + 0.2);
    filter.Q.value = 1.5;

    // Gain envelope - quick whoosh
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.03);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.25);

    // Subtle page landing thud
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = "sine";
    thud.frequency.setValueAtTime(150, now + 0.1);
    thud.frequency.exponentialRampToValueAtTime(60, now + 0.2);
    thudGain.gain.setValueAtTime(0.04, now + 0.1);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    thud.connect(thudGain);
    thudGain.connect(ctx.destination);
    thud.start(now + 0.1);
    thud.stop(now + 0.22);

    // High-frequency paper crinkle
    const crinkle = ctx.createOscillator();
    const crinkleGain = ctx.createGain();
    crinkle.type = "sawtooth";
    crinkle.frequency.setValueAtTime(3500, now);
    crinkle.frequency.linearRampToValueAtTime(2000, now + 0.15);
    crinkleGain.gain.setValueAtTime(0.008, now);
    crinkleGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    crinkle.connect(crinkleGain);
    crinkleGain.connect(ctx.destination);
    crinkle.start(now);
    crinkle.stop(now + 0.15);
  } catch (e) {
    // Audio not supported, silently fail
  }
}

/**
 * Play a page flip close sound - like closing a page in Death Note
 * Used when closing modals (page turning back/closing)
 * Slightly lower and more muted than the open sound
 */
export function playPageFlipCloseSound(): void {
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;

    // Paper whoosh - filtered noise sweeping down (reverse of open)
    const bufferSize = Math.floor(ctx.sampleRate * 0.2);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      output[i] = (Math.random() * 2 - 1);
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;

    // Bandpass filter sweeping down - page settling
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(3000, now);
    filter.frequency.exponentialRampToValueAtTime(600, now + 0.15);
    filter.Q.value = 1.2;

    // Gain envelope - softer, quicker
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.06, now + 0.02);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.2);

    // Soft closing thud - lower and quieter
    const thud = ctx.createOscillator();
    const thudGain = ctx.createGain();
    thud.type = "sine";
    thud.frequency.setValueAtTime(100, now + 0.08);
    thud.frequency.exponentialRampToValueAtTime(40, now + 0.16);
    thudGain.gain.setValueAtTime(0.03, now + 0.08);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    thud.connect(thudGain);
    thudGain.connect(ctx.destination);
    thud.start(now + 0.08);
    thud.stop(now + 0.18);
  } catch (e) {
    // Audio not supported, silently fail
  }
}
