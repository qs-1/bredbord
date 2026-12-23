// A microphone, or a guitar plugged in, for a signal generator to play. Only the app has it, and it opens an input only
// when somebody asks for that on a generator's card: never because a circuit does. What comes in stays on this computer,
// and isn't kept.

import { liveIn } from '../../engine/live-in';
import type { Playing } from '../../engine/sim/live/player';
import type { ToLive } from '../../engine/sim/live/messages';
import LiveThread from '../../engine/sim/live/worker?worker';
import { isMuted, onMuted } from '../pico/host';
import type { FromWorklet, ToWorklet } from './worklet';
import workletUrl from './worklet?worker&url';

/** An input to choose. */
export interface Input {
  id: string;
  name: string;
}

/** Everything that's open while it's on. */
interface Open {
  stream: MediaStream;
  ctx: AudioContext;
  node: AudioWorkletNode;
  thread: Worker;
  /** Seconds the input itself takes, as far as the browser says. */
  before: number;
}

/** Newer than what TypeScript knows: where a context plays, or that it plays nowhere. */
type Sinking = AudioContext & { setSinkId?: (id: string | { type: 'none' }) => Promise<void> };

/** Older than this, what it last said isn't so any more, ms. */
const STALE = 500;

export class LiveSound {
  inputs: readonly Input[] = [];
  /** The one that's open, or was last. */
  input = '';
  asking = false;
  private open: Open | null = null;
  private news: FromWorklet | null = null;
  private newsAt = 0;
  private level = 0;
  private run = 0;
  private key: readonly unknown[] = [];
  private readonly listeners = new Set<() => void>();

  constructor() {
    onMuted(() => this.sink());
    navigator.mediaDevices?.addEventListener?.('devicechange', () => void this.list());
  }

  /** Called when it goes on or off, or the inputs there are change. */
  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }
  private changed(): void {
    for (const fn of this.listeners) fn();
  }

  get on(): boolean {
    return !!this.open;
  }

  /** How loud what comes in is, 0 to 1: the loudest of the last moment. */
  get loudness(): number {
    return this.on ? this.level : 0;
  }

  /** Whether a circuit is being played as it's worked out, and how that goes. */
  get playing(): { delay: number; late: boolean } | null {
    if (!this.open || !this.run) return null;
    const { ctx, before } = this.open;
    const news = performance.now() - this.newsAt < STALE ? this.news : null;
    const out = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    return { delay: news?.delay ? before + news.delay / ctx.sampleRate + out : 0, late: !!news?.late };
  }

  /** Opens an input: the one asked for, or the computer's usual one. Says what's wrong, if it can't. */
  async start(input = this.input): Promise<string | null> {
    if (this.asking) return null;
    if (!navigator.mediaDevices?.getUserMedia || !('AudioWorkletNode' in window))
      return 'This browser can’t take in live sound';
    this.stop();
    this.asking = true;
    this.changed();
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        // As it is: what's meant for a voice on a call makes a mess of a guitar.
        audio: {
          ...(input ? { deviceId: { exact: input } } : {}),
          ...{ echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          ...{ channelCount: 1, sampleRate: 48_000, latency: 0 },
        } as MediaTrackConstraints,
      });
      ctx = new AudioContext({ latencyHint: 0, sampleRate: 48_000 });
      await ctx.audioWorklet.addModule(workletUrl);
      const node = new AudioWorkletNode(ctx, 'live', { numberOfInputs: 1, outputChannelCount: [1] });
      ctx.createMediaStreamSource(stream).connect(node);
      const thread = new LiveThread();
      const { port1, port2 } = new MessageChannel();
      thread.postMessage({ port: port1 } satisfies ToLive, [port1]);
      node.port.postMessage({ port: port2 } satisfies ToWorklet, [port2]);
      node.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => this.hear(data);
      const [track] = stream.getAudioTracks();
      const { deviceId, latency } = track.getSettings() as MediaTrackSettings & { latency?: number };
      this.input = deviceId ?? input;
      this.open = { stream, ctx, node, thread, before: latency ?? 0 };
      // Pulled out, or taken back in the browser's own settings.
      track.addEventListener('ended', () => this.open?.stream === stream && this.stop());
      this.sink();
      void ctx.resume();
      liveIn.start();
      void this.list();
      return null;
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close();
      const name = e instanceof Error ? e.name : '';
      if (name === 'NotAllowedError') return 'The browser wasn’t allowed to use the microphone';
      if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'There’s no microphone or input to use';
      return 'That input couldn’t be opened';
    } finally {
      this.asking = false;
      this.changed();
    }
  }

  stop(): void {
    const { open } = this;
    if (!open) return;
    this.open = null;
    this.run = this.level = 0;
    this.key = [];
    this.news = null;
    liveIn.stop();
    open.stream.getTracks().forEach((t) => t.stop());
    open.thread.terminate();
    void open.ctx.close();
    this.changed();
  }

  /**
   * The circuit to play straight away, or null for none. `key` is what it goes by: while all of that stays the same, so
   * does the circuit.
   */
  play(playing: (() => Playing) | null, key: readonly unknown[]): void {
    const { open } = this;
    if (!open) return;
    if (!playing) {
      if (this.run) open.node.port.postMessage({ run: 0 } satisfies ToWorklet);
      this.run = 0;
      this.key = [];
      return;
    }
    if (this.run && key.length === this.key.length && key.every((x, i) => x === this.key[i])) return;
    this.key = key;
    const starts = !this.run;
    if (starts) this.run = Date.now();
    open.thread.postMessage({ run: this.run, playing: playing() } satisfies ToLive);
    if (starts) open.node.port.postMessage({ run: this.run } satisfies ToWorklet);
  }

  private hear(news: FromWorklet): void {
    if (!this.open) return;
    this.news = news;
    this.newsAt = performance.now();
    liveIn.hear(news.samples);
    let most = 0;
    for (const v of news.samples) most = Math.max(most, Math.abs(v));
    this.level = Math.max(most, this.level * 0.9);
  }

  /** Muted, it lets go of the speakers, as everything else does; what comes in can still be looked at. */
  private sink(): void {
    const { open } = this;
    if (!open) return;
    const ctx = open.ctx as Sinking;
    open.node.disconnect();
    if (!isMuted()) open.node.connect(ctx.destination);
    void ctx.setSinkId?.(isMuted() ? { type: 'none' } : '').catch(() => {});
  }

  private async list(): Promise<void> {
    const all = await navigator.mediaDevices.enumerateDevices();
    this.inputs = all
      .filter((d) => d.kind === 'audioinput' && d.label && !['default', 'communications'].includes(d.deviceId))
      .map((d) => ({ id: d.deviceId, name: d.label.replace(/ \([\da-f]{4}:[\da-f]{4}\)$/, '') }));
    this.changed();
  }
}
