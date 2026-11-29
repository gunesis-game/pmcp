/** Cooperative deadline. Never abandons work or releases its admission slot early. */
export class ExecutionDeadline {
  readonly #milliseconds: number;

  constructor(milliseconds = 10000) {
    if (!Number.isSafeInteger(milliseconds) || milliseconds < 1 || milliseconds > 120000) {
      throw new Error("Invalid execution deadline.");
    }
    this.#milliseconds = milliseconds;
  }

  async run<T>(work: (signal: AbortSignal) => T | Promise<T>, parent?: AbortSignal): Promise<T> {
    const controller = new AbortController();
    const expires = performance.now() + this.#milliseconds;
    const cancel = () => controller.abort(new DOMException("Execution cancelled.", "AbortError"));
    const timeout = () => controller.abort(new DOMException("Execution deadline exceeded.", "TimeoutError"));
    if (parent?.aborted) cancel();
    else parent?.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(timeout, this.#milliseconds);
    try {
      controller.signal.throwIfAborted();
      const result = await work(controller.signal);
      // A synchronous handler can delay timer delivery. Check elapsed time as well.
      if (performance.now() >= expires) timeout();
      controller.signal.throwIfAborted();
      return result;
    } catch (error) {
      if (performance.now() >= expires) timeout();
      controller.signal.throwIfAborted();
      throw error;
    } finally {
      clearTimeout(timer);
      parent?.removeEventListener("abort", cancel);
    }
  }
}
