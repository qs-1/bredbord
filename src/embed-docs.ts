// The desk's side of keeping the circuit in the app (embed.ts): the app saves what it's sent, a moment
// after each change. When a newer version comes down from the account the app sends it to be put on the
// desk, and the desk may have changed meanwhile: something not sent yet, or sent and not seen by the app
// when it decided. What's on the desk stays then, and the app keeps the other version as a copy.

import { Settle } from './app/settle';

export class DeskDocs {
  /** Counts the documents sent, so the app can say which was the last it saw. */
  private sent = 0;
  private readonly wait: Settle;

  constructor(private readonly send: (n: number) => void) {
    this.wait = new Settle(() => this.send(++this.sent), 400);
  }

  changed(): void {
    this.wait.soon();
  }

  /** Sends a change still waiting its turn, when there may not be a later. */
  sendNow(): void {
    this.wait.now();
  }

  /**
   * Whether there are changes here the app hasn't seen, when the last document it has saved is `after`.
   * One still waiting goes now, so it soon will have.
   */
  changedSince(after: number): boolean {
    this.sendNow();
    return after !== this.sent;
  }

  /** Another circuit is taking this one's place: what was waiting is no longer about what's here. */
  drop(): void {
    this.wait.stop();
  }
}
