// A sound file of your own, made into what a signal generator can play: one channel, the start of it. Reading one
// makes no sound, and has nothing to do with the computer's speakers.

import { OWN_HZ, OWN_LENGTH, OWN_SECONDS, packSound } from '../engine/sounds';

const MOST_BYTES = 60e6;
/** Quieter than this at its start isn't its start yet, as a share of its loudest. */
const FAINT = 0.01;

/** The channels as one, from where there's something to hear. */
export function startOf(channels: readonly Float32Array[]): Float32Array {
  const all = Float32Array.from(channels[0] ?? [], (_, i) => channels.reduce((sum, c) => sum + c[i], 0));
  const most = all.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const from = Math.max(0, all.findIndex((v) => Math.abs(v) > most * FAINT) - Math.round(OWN_HZ / 100));
  return most ? all.subarray(from) : new Float32Array(0);
}

/** What's in `file`, and what to say about it. */
export async function readSound(file: File): Promise<{ sound: string; soundName: string; says: string } | string> {
  if (file.size > MOST_BYTES) return 'That file is too big';
  let audio: AudioBuffer;
  try {
    audio = await new OfflineAudioContext(1, 1, OWN_HZ).decodeAudioData(await file.arrayBuffer());
  } catch {
    return 'This browser can’t read that as a sound';
  }
  const samples = startOf(Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)));
  if (samples.length < OWN_HZ / 20) return 'There’s no sound in that file';
  const cut = samples.length > OWN_LENGTH;
  return {
    sound: packSound(samples),
    soundName: file.name.slice(0, 200),
    says: `Loaded ${cut ? `the first ${OWN_SECONDS} seconds of ` : ''}${file.name}`,
  };
}
