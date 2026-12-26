/*
 * What one question of a visitor may cost: requests to the chain, and time. It is made once, at the outside, and handed down. Every HTTP
 * attempt takes from it, repetitions and other nodes included, and no attempt gets more time than is left.
 */
/** The purse is empty. This is neither a failed read nor a "no". */
export class Spent extends Error {
  constructor() {
    super("The check used up its requests or its time.");
  }
}
type Limit = { requests: number; until: number };
export class Purse {
  /** Something could not be asked any more. */
  empty = false;
  private limit: Limit;
  private aside: Limit | null = null;
  constructor(requests: number, ms: number, aside?: { requests: number; ms: number }) {
    const until = Date.now() + ms;
    this.limit = aside ? { requests: requests - aside.requests, until: until - aside.ms } : { requests, until };
    if (aside) this.aside = { requests: aside.requests, until };
  }
  /** Before each attempt. Returns the milliseconds it may take. */
  take(): number {
    const ms = this.limit.until - Date.now();
    if (this.limit.requests < 1 || ms <= 0) return this.stop();
    this.limit.requests--;
    return ms;
  }
  stop(): never {
    this.empty = true;
    throw new Spent();
  }
  over = () => Date.now() >= this.limit.until;
  /** From here on, what was set aside may be used too. */
  open() {
    if (!this.aside) return;
    this.limit = { requests: this.limit.requests + this.aside.requests, until: this.aside.until };
    this.aside = null;
  }
}
/** Goes on with `rest` when the purse is empty. Any other error stays an error. */
export const unlessSpent = <T,>(rest: T) => (e: unknown): T => {
  if (e instanceof Spent) return rest;
  throw e;
};
