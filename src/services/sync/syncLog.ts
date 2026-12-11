// Measuring the sync call (docs/data/sync.md section 8): one log line for a request, with how long each section took, **never stored in the database**. The line goes where the server's logs go (pino), so it is read there. Every request slower
// than `slowMs` is logged, and a share of the rest (`sample`: 0.05 is one in twenty). It carries section names and numbers only: no user, no address, no content.

/** What one section cost: applying what the phone sent, and the read that follows (when the section has one). */
export interface SectionTiming {
  applyMs: number;
  readMs?: number;
}

export interface SyncLogInput {
  /** The whole call, milliseconds. */
  ms: number;
  /** The size of the request on the wire (what `Content-Length` said), bytes. */
  bytesIn: number | undefined;
  /** The size of the answer, bytes. */
  bytesOut: number;
  sections: Record<string, SectionTiming>;
  /** Sections that failed (`ok: false`), by name. */
  failed: string[];
  more: boolean;
}

/** Whether this request is logged: every slow one, and a share of the rest. `random` is a number from 0 up to but not including 1 (a test passes its own). */
export function shouldLogSync(ms: number, config: { sample: number; slowMs: number }, random: number = Math.random()): boolean {
  return ms >= config.slowMs || random < config.sample;
}

/** The log line's fields. `slow` says why it is here. */
export function syncLogFields(input: SyncLogInput, slowMs: number): Record<string, unknown> {
  return {
    ms: input.ms,
    slow: input.ms >= slowMs,
    bytesIn: input.bytesIn,
    bytesOut: input.bytesOut,
    sections: input.sections,
    ...(input.failed.length ? { failed: input.failed } : {}),
    ...(input.more ? { more: true } : {}),
  };
}
