import type { UndoFunction } from '@xstd/undo-function';

/**
 * Describes an effect:
 *
 * A function creating a context where signals can be observed.
 *
 * Runs `fn` immediately, then again each time one of the signals read during the previous run changes.
 *
 * `fn` may return a _cleanup_: invoked before each re-run and when the effect is stopped.
 *
 * Returns a function stopping the effect: it runs the pending _cleanup_ and detaches it from the reactive graph.
 *
 * Stopping from within the _cleanup_ is supported: the pending re-run is aborted.
 *
 * Stopping from within `fn` itself, or from within the execution of an effect it transitively owns (through child effects or solely-observed computeds), throws: stop from the _cleanup_ or from outside instead. A rejected stop leaves everything intact and can be retried.
 */
export interface Effect {
  (fn: RunEffect): UndoFunction;
}

/**
 * The _context_ function of an effect where signals are observed.
 *
 * May return a _cleanup_ invoked before each re-run and when the effect is stopped.
 */
export interface RunEffect {
  (): UndoFunction | undefined | void;
}
