import type { UndoFunction } from '@xstd/undo-function';
import { describe, expect, it, test } from 'vitest';
import type { ComputedSignal } from '../interfaces/computed/computed-signal.ts';
import { SIGNAL } from '../interfaces/signal/signal.symbol.ts';
import type { Signal } from '../interfaces/signal/signal.ts';
import {
  batch,
  computed,
  effect,
  effectScope,
  expectBatch,
  expectUntracked,
  isObserved,
  onBecomeObserved,
  onBecomeUnobserved,
  signal,
  untracked,
  watched,
} from './reactive-system.ts';

describe('reactive-system', () => {
  describe('signal', () => {
    describe('initial value', () => {
      it('should have expected initial value', () => {
        const a = signal(1);
        expect(a()).toBe(1);
      });
    });

    describe('set', () => {
      it('should "set" properly a new value', () => {
        const a = signal(1);
        expect(a()).toBe(1);

        a.set(2);
        expect(a()).toBe(2);
      });

      it('should commit the new value immediately when the signal has no subscribers (no previous value retention)', () => {
        const previousValue: object = { padding: new Array(1000).fill(0) };
        const nextValue: object = { padding: new Array(1000).fill(1) };
        const a = signal(previousValue);

        a.set(nextValue);

        // without subscribers, the commit must not be deferred to the next read,
        // otherwise the previous value would be retained by the signal's node
        expect((a[SIGNAL] as { currentValue: object }).currentValue).toBe(nextValue);
        expect(a()).toBe(nextValue);
      });

      it('should expose the last set value to effects subscribed afterwards', () => {
        const a = signal(1);
        a.set(2);

        let _a!: number;
        effect(() => {
          _a = a();
        });

        expect(_a).toBe(2);
      });
    });

    describe('.asReadonly()', () => {
      it("should reflect origin signal's", () => {
        const a = signal(1);
        expect(a.asReadonly()()).toBe(1);

        a.set(a() + 1);
        expect(a.asReadonly()()).toBe(2);
      });
    });

    describe('effect', () => {
      it('should be observable', () => {
        const a = signal(2);
        let count: number = 0;
        let cleanUpCount: number = 0;
        let _a!: number;

        const stopEffect = effect(() => {
          count++;
          _a = a();

          return () => {
            cleanUpCount++;
          };
        });

        expect(count).toBe(1);
        expect(_a).toBe(2);
        expect(cleanUpCount).toBe(0);

        a.set(3);

        expect(count).toBe(2);
        expect(_a).toBe(3);
        expect(cleanUpCount).toBe(1);

        a.set(4);

        expect(count).toBe(3);
        expect(_a).toBe(4);
        expect(cleanUpCount).toBe(2);

        stopEffect();

        expect(count).toBe(3);
        expect(_a).toBe(4);
        expect(cleanUpCount).toBe(3);

        a.set(5);

        expect(count).toBe(3);
        expect(_a).toBe(4);
        expect(cleanUpCount).toBe(3);
      });

      it('should throw when the stop function is called from within its own function', () => {
        const a = signal(1);
        let stopEffect!: UndoFunction;
        let count: number = 0;
        let stopAttempted: boolean = false;
        stopEffect = effect(() => {
          count++;
          a();
          if (count > 1 && !stopAttempted) {
            stopAttempted = true;
            stopEffect();
          }
        });
        expect(count).toBe(1);

        expect(() => a.set(2)).toThrow(
          'An effect cannot be stopped from within its own function or from within the execution of an effect it transitively owns.',
        );
        expect(count).toBe(2);

        // the effect remains functional: it re-runs on the next change
        a.set(3);
        expect(count).toBe(3);
      });

      it('should throw when the stop function is called from within its own function even when untracked', () => {
        const a = signal(1);
        let stopEffect!: UndoFunction;
        let count: number = 0;
        stopEffect = effect(() => {
          count++;
          a();
          if (count > 1) {
            untracked(() => {
              stopEffect();
            });
          }
        });
        expect(count).toBe(1);

        expect(() => a.set(2)).toThrow(
          'An effect cannot be stopped from within its own function or from within the execution of an effect it transitively owns.',
        );
        expect(count).toBe(2);
      });

      it('should throw when an effect is stopped from within a child effect created during its own run', () => {
        const a = signal(1);
        let stopParentEffect!: UndoFunction;
        let count: number = 0;
        stopParentEffect = effect(() => {
          count++;
          a();
          effect(() => {
            if (count === 2) {
              stopParentEffect();
            }
          });
        });
        expect(count).toBe(1);

        expect(() => a.set(2)).toThrow(
          'An effect cannot be stopped from within its own function or from within the execution of an effect it transitively owns.',
        );
        expect(count).toBe(2);

        a.set(3);
        expect(count).toBe(3);
      });

      it('should throw when an effect is stopped from within a child effect re-run', () => {
        const a = signal(1);
        let stopParentEffect!: UndoFunction;
        let count: number = 0;
        stopParentEffect = effect(() => {
          // no signal read: the parent never re-runs, only the child does
          effect(() => {
            count++;
            a();
            if (count > 1) {
              stopParentEffect();
            }
          });
        });
        expect(count).toBe(1);

        expect(() => a.set(2)).toThrow(
          'An effect cannot be stopped from within its own function or from within the execution of an effect it transitively owns.',
        );
        expect(count).toBe(2);

        // retrying from outside the running child works
        stopParentEffect();
        a.set(3);
        expect(count).toBe(2);
      });

      it('should throw when the sole observer of a computed is stopped from within an effect owned by that computed', () => {
        const a = signal(1);
        let stopWatcher!: UndoFunction;
        let count: number = 0;
        const c = computed(() => {
          effect(() => {
            count++;
            a();
            if (count === 2 || count === 3) {
              stopWatcher();
            }
          });
          return a() * 2;
        });
        stopWatcher = effect(() => {
          c();
        });
        expect(count).toBe(1);

        // the disposal of the sole observer would cascade into the computed's owned effect: rejected before any mutation
        expect(() => a.set(2)).toThrow(
          'An effect cannot be stopped from within its own function or from within the execution of an effect it transitively owns.',
        );
        expect(count).toBe(2);
        expect(() => a.set(3)).toThrow(
          'An effect cannot be stopped from within its own function or from within the execution of an effect it transitively owns.',
        );
        expect(count).toBe(3);

        // retrying from outside the running effect works
        stopWatcher();
        a.set(4);
        expect(count).toBe(3);
      });

      it('should not throw when the observed computed keeps another subscriber', () => {
        const a = signal(1);
        let stopFirstObserver!: UndoFunction;
        let armed: boolean = false;
        let stopAttempted: boolean = false;
        const c = computed(() => {
          effect(() => {
            a();
            if (armed && !stopAttempted) {
              stopAttempted = true;
              stopFirstObserver();
            }
          });
          return a() * 2;
        });
        stopFirstObserver = effect(() => {
          c();
        });
        effect(() => {
          c();
        });
        armed = true;

        a.set(2); // the owned effect re-runs and stops the first observer: allowed since the computed keeps a subscriber
        expect(stopAttempted).toBe(true);

        a.set(3); // the computed re-evaluations keep creating owned effects, none of them stops anything
        expect(stopAttempted).toBe(true);
      });

      it('should not throw when the stop function is called from within the cleanup', () => {
        const a = signal(1);
        let stopEffect!: UndoFunction;
        const events: string[] = [];
        let count: number = 0;
        stopEffect = effect(() => {
          count++;
          a();
          return (): void => {
            events.push('cleanup');
            stopEffect(); // supported: aborts the pending re-run
          };
        });
        expect(count).toBe(1);
        expect(events).toEqual([]);

        a.set(2); // the cleanup runs first and stops the effect before the re-run
        expect(events).toEqual(['cleanup']);
        expect(count).toBe(1);

        a.set(3); // the effect is stopped: no re-run, no cleanup
        expect(events).toEqual(['cleanup']);
        expect(count).toBe(1);
      });
    });

    describe('effectScope', () => {
      it('should reject the stop of an effect scope from within a child effect run without mutating it', () => {
        const a = signal(1);
        let stopScope!: UndoFunction;
        let count: number = 0;
        stopScope = effectScope(() => {
          effect(() => {
            count++;
            a();
            if (count > 1) {
              stopScope();
            }
          });
        });
        expect(count).toBe(1);

        // rejected before any ownership mutation: the scope and its child remain intact
        expect(() => a.set(2)).toThrow(
          'An effect scope cannot be stopped from within the execution of an effect it transitively owns.',
        );
        expect(count).toBe(2);
        expect(() => a.set(3)).toThrow(
          'An effect scope cannot be stopped from within the execution of an effect it transitively owns.',
        );
        expect(count).toBe(3);

        // retrying from outside the running child works
        stopScope();
        a.set(4);
        expect(count).toBe(3);
      });

      it('should reject the stop of an effect scope when a computed observed by two of its effects owns a running effect', () => {
        const a = signal(1);
        let stopScope!: UndoFunction;
        let armed: boolean = false;
        let stopAttempted: boolean = false;
        const c = computed(() => {
          effect(() => {
            a();
            if (armed && !stopAttempted) {
              stopAttempted = true;
              stopScope();
            }
          });
          return a() * 2;
        });
        let unobservedCount: number = 0;
        onBecomeUnobserved(a, () => {
          unobservedCount++;
        });
        stopScope = effectScope(() => {
          effect(() => {
            c();
          });
          effect(() => {
            c();
          });
        });
        armed = true;

        // both observers are owned by the scope: the computed loses its last subscriber during the cascade, not before it
        expect(() => a.set(2)).toThrow(
          'An effect scope cannot be stopped from within the execution of an effect it transitively owns.',
        );
        expect(stopAttempted).toBe(true);
        expect(unobservedCount).toBe(0); // nothing was mutated by the rejected stop

        // retrying from outside the running effect works: the whole scope is disposed, cascading through the computed
        stopScope();
        expect(unobservedCount).toBe(1);
        a.set(3); // nothing observes `a` anymore
      });
    });

    test.skip('debug', () => {
      const a = signal(1);

      const b = computed(() => {
        // a.set(a() + 1);
        return a() + 1;
      });

      effect(() => {
        console.log('a', a(), b());
      });

      batch(() => {
        console.log('ok1');
        a.set(a() + 1);
        console.log('ok2');
        a.set(a() + 1);
        console.log('ok3');
      });
      // console.log('ok1');
      // a.set(a() + 1);
      // console.log('ok2');
      // a.set(a() + 1);
      // console.log('ok3');

      expect(true).toBe(true);
    });
  });

  describe('computed', () => {
    it('should be computed from other signals', () => {
      const a = signal(2);
      const b = signal(3);
      const c = computed(() => a() * b());
      expect(c()).toBe(6);

      a.set(5);
      expect(c()).toBe(15);
    });
  });

  describe('batch', () => {
    it('should apply changes in batch', () => {
      const a = signal(2);
      const b = signal(3);
      const c = computed(() => a() * b());

      let count: number = 0;
      let _c!: number;

      effect(() => {
        count++;
        _c = c();
      });

      expect(count).toBe(1);
      expect(_c).toBe(6);

      batch(() => {
        a.set(5);
        expect(count).toBe(1);
        b.set(4);
        expect(count).toBe(1);
      });

      expect(count).toBe(2);
      expect(_c).toBe(20);
    });

    describe('expectBatch', () => {
      it('should be expected in a batch', () => {
        batch(() => {
          expect(() => expectBatch()).not.toThrow();
        });
      });

      it('should throw outside of in a batch', () => {
        expect(() => expectBatch()).toThrow();
      });
    });
  });

  describe('untracked', () => {
    it('should not track untracked signals', () => {
      const a = signal(1);

      let count: number = 0;
      let _a!: number;

      effect(() => {
        count++;
        _a = untracked(a);
      });

      expect(count).toBe(1);
      expect(_a).toBe(1);

      a.set(5);
      expect(count).toBe(1);
      expect(_a).toBe(1);
      expect(a()).toBe(5);
    });

    describe('expectUntracked', () => {
      it('should be expected in a untracked context', () => {
        untracked(() => {
          expect(() => expectUntracked()).not.toThrow();
        });
      });

      it('should throw outside of in a untracked context', () => {
        effect(() => {
          expect(() => expectUntracked()).toThrow();
        });
      });
    });
  });

  describe('observed callbacks', () => {
    it('should invoke "unobserved" callback when the last watching effect stops', () => {
      const a = signal(1);
      let unobservedCount: number = 0;
      onBecomeUnobserved(a, () => {
        unobservedCount++;
      });

      const stop = effect(() => {
        a();
      });
      expect(unobservedCount).toBe(0);

      stop();
      expect(unobservedCount).toBe(1);
    });

    it('should not invoke any callback on registration or on eager reads', () => {
      const a = signal(1);
      let count: number = 0;
      onBecomeObserved(a, () => {
        count++;
      });
      onBecomeUnobserved(a, () => {
        count++;
      });

      a();
      expect(count).toBe(0);
    });

    it('should unregister the callback on undo', () => {
      const a = signal(1);
      let unobservedCount: number = 0;
      const undo = onBecomeUnobserved(a, () => {
        unobservedCount++;
      });

      const stop = effect(() => {
        a();
      });
      stop();
      expect(unobservedCount).toBe(1);

      undo();
      const stop2 = effect(() => {
        a();
      });
      stop2();
      expect(unobservedCount).toBe(1);
    });

    it('should support registering and unregistering callbacks from within a callback', () => {
      const a = signal(1);
      const calls: string[] = [];
      let undoB!: UndoFunction;
      const undoA = onBecomeUnobserved(a, () => {
        calls.push('a');
        undoA();
        undoB();
      });
      undoB = onBecomeUnobserved(a, () => {
        calls.push('b');
      });

      const stop = effect(() => {
        a();
      });
      stop();
      // live-array semantics: "b" is unregistered before being reached, it does not fire
      expect(calls).toEqual(['a']);

      const stop2 = effect(() => {
        a();
      });
      stop2();
      // both callbacks are now unregistered
      expect(calls).toEqual(['a']);
    });

    it('should stop invoking a callback which unregisters itself while firing', () => {
      const a = signal(1);
      let count: number = 0;
      const undo = onBecomeUnobserved(a, () => {
        count++;
        undo();
      });

      const stop = effect(() => {
        a();
      });
      stop();
      expect(count).toBe(1);

      const stop2 = effect(() => {
        a();
      });
      stop2();
      expect(count).toBe(1);
    });

    it('should undo the right callback after a firing compacted the array', () => {
      const a = signal(1);
      const calls: string[] = [];
      const undoA = onBecomeUnobserved(a, () => {
        calls.push('a');
      });
      const undoB = onBecomeUnobserved(a, () => {
        calls.push('b');
      });

      const stop = effect(() => {
        a();
      });
      stop();
      expect(calls).toEqual(['a', 'b']);

      undoA();
      const stop2 = effect(() => {
        a();
      });
      stop2();
      expect(calls).toEqual(['a', 'b', 'b']);

      undoB();
      const stop3 = effect(() => {
        a();
      });
      stop3();
      expect(calls).toEqual(['a', 'b', 'b']);
    });

    it('should throw when given an object which is not a signal', () => {
      expect(() =>
        onBecomeObserved({ [SIGNAL]: undefined } as unknown as Signal<number>, () => {}),
      ).toThrow();
    });

    it('should invoke "observed" callback on the first effect read only', () => {
      const a = signal(1);
      let observedCount: number = 0;
      onBecomeObserved(a, () => {
        observedCount++;
      });

      a();
      expect(observedCount).toBe(0);

      const stop = effect(() => {
        a();
      });
      expect(observedCount).toBe(1);

      a.set(2);
      expect(observedCount).toBe(1);

      stop();
    });

    it('should invoke "observed" only once for multiple observers', () => {
      const a = signal(1);
      let observedCount: number = 0;
      onBecomeObserved(a, () => {
        observedCount++;
      });

      const stop1 = effect(() => {
        a();
      });
      const stop2 = effect(() => {
        a();
      });
      expect(observedCount).toBe(1);

      stop1();
      stop2();
    });

    it('should invoke "observed" again after a full unobserve/observe cycle', () => {
      const a = signal(1);
      let observedCount: number = 0;
      onBecomeObserved(a, () => {
        observedCount++;
      });

      const stop = effect(() => {
        a();
      });
      stop();

      const stop2 = effect(() => {
        a();
      });
      expect(observedCount).toBe(2);

      stop2();
    });

    it('should detect observation through computeds', () => {
      const a = signal(1);
      const b = computed(() => a() * 2);
      let aObserved: number = 0;
      let bObserved: number = 0;
      onBecomeObserved(a, () => {
        aObserved++;
      });
      onBecomeObserved(b, () => {
        bObserved++;
      });

      const stop = effect(() => {
        b();
      });
      expect(aObserved).toBe(1);
      expect(bObserved).toBe(1);

      stop();
    });

    it('should invoke "unobserved" through the computed cascade', () => {
      const a = signal(1);
      const b = computed(() => a() * 2);
      let aUnobserved: number = 0;
      let bUnobserved: number = 0;
      onBecomeUnobserved(a, () => {
        aUnobserved++;
      });
      onBecomeUnobserved(b, () => {
        bUnobserved++;
      });

      const stop = effect(() => {
        b();
      });
      stop();
      expect(aUnobserved).toBe(1);
      expect(bUnobserved).toBe(1);
    });

    it('should treat effect scopes as watchers', () => {
      const a = signal(1);
      let observedCount: number = 0;
      let unobservedCount: number = 0;
      onBecomeObserved(a, () => {
        observedCount++;
      });
      onBecomeUnobserved(a, () => {
        unobservedCount++;
      });

      const stopScope = effectScope(() => {
        a();
      });
      expect(observedCount).toBe(1);

      stopScope();
      expect(unobservedCount).toBe(1);
    });

    it('should not observe signals read inside <untracked>', () => {
      const a = signal(1);
      let observedCount: number = 0;
      onBecomeObserved(a, () => {
        observedCount++;
      });

      effect(() => {
        untracked(() => a());
      });
      expect(observedCount).toBe(0);
    });

    it('should not let callback reads pollute the running effect dependencies', () => {
      const a = signal(1);
      const other = signal(100);
      let effectRuns: number = 0;
      onBecomeObserved(a, () => {
        other();
      });

      effect(() => {
        effectRuns++;
        a();
      });
      expect(effectRuns).toBe(1);

      other.set(200);
      expect(effectRuns).toBe(1);
    });

    it('should invoke "unobserved" when an effect re-runs without reading the signal', () => {
      const a = signal(1);
      const toggle = signal(true);
      let unobservedCount: number = 0;
      onBecomeUnobserved(a, () => {
        unobservedCount++;
      });

      effect(() => {
        if (toggle()) {
          a();
        }
      });
      expect(unobservedCount).toBe(0);

      toggle.set(false);
      expect(unobservedCount).toBe(1);
    });

    it('should invoke "unobserved" at the end of a batch flush', () => {
      const a = signal(1);
      const toggle = signal(true);
      let unobservedCount: number = 0;
      onBecomeUnobserved(a, () => {
        unobservedCount++;
      });

      effect(() => {
        if (toggle()) {
          a();
        }
      });

      batch(() => {
        toggle.set(false);
        expect(unobservedCount).toBe(0);
      });
      expect(unobservedCount).toBe(1);
    });

    it('should support registration through <asReadonly> views', () => {
      const a = signal(1);
      const view = a.asReadonly();
      let observedCount: number = 0;
      let unobservedCount: number = 0;
      onBecomeObserved(view, () => {
        observedCount++;
      });
      onBecomeObserved(a, () => {
        observedCount++;
      });
      onBecomeUnobserved(view, () => {
        unobservedCount++;
      });

      const stop = effect(() => {
        view();
      });
      expect(observedCount).toBe(2);

      stop();
      expect(unobservedCount).toBe(1);
    });

    it('should not track dependencies of unobserved computeds on eager reads', () => {
      const a = signal(1);
      const b = computed(() => a() * 2);
      let aObserved: number = 0;
      let bObserved: number = 0;
      onBecomeObserved(a, () => {
        aObserved++;
      });
      onBecomeObserved(b, () => {
        bObserved++;
      });

      b();
      expect(aObserved).toBe(0);
      expect(bObserved).toBe(0);
    });

    it('should re-evaluate unobserved computeds on each eager read', () => {
      const a = signal(1);
      let getterRuns: number = 0;
      const b = computed(() => {
        getterRuns++;
        return a() * 2;
      });

      b();
      b();
      b();
      expect(getterRuns).toBe(3);
    });

    it('should return up-to-date values on eager reads after signal changes', () => {
      const a = signal(2);
      const b = computed(() => a() * 10);

      expect(b()).toBe(20);
      a.set(3);
      expect(b()).toBe(30);
    });

    it('should not observe through <untracked> eager computed reads', () => {
      const a = signal(1);
      const b = computed(() => a() * 2);
      let observedCount: number = 0;
      onBecomeObserved(a, () => {
        observedCount++;
      });

      untracked(() => b());
      expect(observedCount).toBe(0);
    });

    it('should throw on recursive eager computed reads', () => {
      const b: ComputedSignal<number> = computed(() => {
        b();
        return 1;
      });

      expect(() => b()).toThrow('Computation loop detected.');
    });

    it('should not keep half-built dependencies when a computed getter throws on first tracked evaluation', () => {
      const a = signal(1);
      let aObserved: number = 0;
      let aUnobserved: number = 0;
      onBecomeObserved(a, () => {
        aObserved++;
      });
      onBecomeUnobserved(a, () => {
        aUnobserved++;
      });

      const b = computed(() => {
        a();
        throw new Error('boom');
      });

      expect(() =>
        effect(() => {
          b();
        }),
      ).toThrow('boom');
      expect(aObserved).toBe(1);
      expect(aUnobserved).toBe(1);
    });

    it('should re-evaluate after a failed eager evaluation', () => {
      let calls: number = 0;
      const b = computed(() => {
        calls++;
        if (calls < 2) {
          throw new Error('boom');
        }
        return 42;
      });

      expect(() => b()).toThrow('boom');
      expect(b()).toBe(42);
      expect(calls).toBe(2);
    });

    it('should re-evaluate after a failed tracked evaluation', () => {
      const a = signal(1);
      let calls: number = 0;
      const b = computed(() => {
        calls++;
        if (calls < 2) {
          throw new Error('boom');
        }
        return a();
      });

      expect(() =>
        effect(() => {
          b();
        }),
      ).toThrow('boom');
      expect(calls).toBe(1);

      let value: number | undefined;
      effect(() => {
        value = b();
      });
      expect(value).toBe(1);
      expect(calls).toBe(2);
    });

    it('should not keep half-built dependencies when a computed getter throws on re-evaluation', () => {
      const a = signal(1);
      let calls: number = 0;
      let aObserved: number = 0;
      let aUnobserved: number = 0;
      onBecomeObserved(a, () => {
        aObserved++;
      });
      onBecomeUnobserved(a, () => {
        aUnobserved++;
      });

      const b = computed(() => {
        calls++;
        a();
        if (calls > 1) {
          throw new Error('boom');
        }
        return a() * 2;
      });

      const stop = effect(() => {
        b();
      });
      expect(calls).toBe(1);
      expect(aObserved).toBe(1);

      stop();
      expect(aUnobserved).toBe(1);

      expect(() =>
        effect(() => {
          b();
        }),
      ).toThrow('boom');
      expect(aObserved).toBe(2);
      expect(aUnobserved).toBe(2);
    });

    it('should invoke callbacks registered during a firing pass in the same pass', () => {
      const a = signal(1);
      const calls: string[] = [];
      onBecomeObserved(a, () => {
        calls.push('a');
        onBecomeObserved(a, () => {
          calls.push('b');
        });
      });

      const stop = effect(() => {
        a();
      });
      expect(calls).toEqual(['a', 'b']);

      stop();
    });

    it('should throw when given an object which only mimics a signal node', () => {
      expect(() =>
        onBecomeObserved(
          { [SIGNAL]: { equal: (): boolean => true } } as unknown as Signal<number>,
          () => {},
        ),
      ).toThrow();
    });

    describe('watched', () => {
      it('should start and stop resources across observe/unobserve cycles', () => {
        const a = signal(1);
        const events: string[] = [];
        const stopWatching = watched(a, () => {
          events.push('watched');
          return () => {
            events.push('unwatched');
          };
        });

        expect(events).toEqual([]);

        const stop = effect(() => {
          a();
        });
        expect(events).toEqual(['watched']);

        stop();
        expect(events).toEqual(['watched', 'unwatched']);

        const stop2 = effect(() => {
          a();
        });
        stop2();
        expect(events).toEqual(['watched', 'unwatched', 'watched', 'unwatched']);

        stopWatching();
        expect(events).toEqual(['watched', 'unwatched', 'watched', 'unwatched']);
      });

      it('should re-arm even when onWatched returns no cleanup', () => {
        const a = signal(1);
        let watchedCount: number = 0;
        const stopWatching = watched(a, () => {
          watchedCount++;
        });

        const stop = effect(() => {
          a();
        });
        expect(watchedCount).toBe(1);

        stop();
        const stop2 = effect(() => {
          a();
        });
        expect(watchedCount).toBe(2);

        stop2();
        stopWatching();
        expect(watchedCount).toBe(2);
      });

      it('should detach cleanly on undo while actively watching', () => {
        const a = signal(1);
        const events: string[] = [];
        const stop = effect(() => {
          a();
        });

        const stopWatching = watched(a, () => {
          events.push('watched');
          return () => {
            events.push('unwatched');
          };
        });
        expect(events).toEqual(['watched']);

        stopWatching();
        expect(events).toEqual(['watched', 'unwatched']);

        stop();
        expect(events).toEqual(['watched', 'unwatched']);
      });

      it('should start immediately when the signal is already observed', () => {
        const a = signal(1);
        const events: string[] = [];
        const stop = effect(() => {
          a();
        });

        const stopWatching = watched(a, () => {
          events.push('watched');
          return () => {
            events.push('unwatched');
          };
        });
        expect(events).toEqual(['watched']);

        stop();
        expect(events).toEqual(['watched', 'unwatched']);

        const stop2 = effect(() => {
          a();
        });
        expect(events).toEqual(['watched', 'unwatched', 'watched']);

        stop2();
        expect(events).toEqual(['watched', 'unwatched', 'watched', 'unwatched']);

        stopWatching();
        expect(events).toEqual(['watched', 'unwatched', 'watched', 'unwatched']);
      });

      it('should detach fully when the undo function is called from within onWatched', () => {
        const a = signal(1);
        const events: string[] = [];
        let stopWatching!: UndoFunction;
        stopWatching = watched(a, () => {
          events.push('watched');
          stopWatching();
          return (): void => {
            events.push('unwatched');
          };
        });

        const stop = effect(() => {
          a();
        });
        // onWatched fired asynchronously while the effect observed the signal:
        // the self-detach must run the cleanup returned by this onWatched invocation immediately
        expect(events).toEqual(['watched', 'unwatched']);

        stop();
        // no "unobserved" hook was armed by the detached watcher
        expect(events).toEqual(['watched', 'unwatched']);

        const stop2 = effect(() => {
          a();
        });
        // the detached watcher must not re-arm
        expect(events).toEqual(['watched', 'unwatched']);

        stop2();
        stopWatching(); // idempotent
        expect(events).toEqual(['watched', 'unwatched']);
      });

      it('should run the cleanup once and stay detached when the undo function is called from within the cleanup on the unobserved path', () => {
        const a = signal(1);
        const events: string[] = [];
        let stopWatching!: UndoFunction;
        stopWatching = watched(a, () => {
          events.push('watched');
          return (): void => {
            events.push('unwatched');
            stopWatching();
          };
        });

        const stop = effect(() => {
          a();
        });
        expect(events).toEqual(['watched']);

        stop();
        // the cleanup invokes the undo function: it must not run twice and the watcher must not re-arm
        expect(events).toEqual(['watched', 'unwatched']);

        const stop2 = effect(() => {
          a();
        });
        expect(events).toEqual(['watched', 'unwatched']);

        stop2();
        stopWatching(); // idempotent
        expect(events).toEqual(['watched', 'unwatched']);
      });

      it('should run the cleanup once when the undo function is called from within the cleanup on the external undo path', () => {
        const a = signal(1);
        const events: string[] = [];
        effect(() => {
          a();
        });

        const stopWatching = watched(a, () => {
          events.push('watched');
          return (): void => {
            events.push('unwatched');
            stopWatching();
          };
        });
        expect(events).toEqual(['watched']);

        stopWatching();
        expect(events).toEqual(['watched', 'unwatched']);

        stopWatching(); // idempotent
        expect(events).toEqual(['watched', 'unwatched']);
      });
    });

    describe('isObserved', () => {
      it('should return false for unobserved signals, including after eager reads', () => {
        const a = signal(1);
        expect(isObserved(a)).toBe(false);

        a();
        expect(isObserved(a)).toBe(false);
      });

      it('should return true while watched and false again after unwatching', () => {
        const a = signal(1);
        const stop = effect(() => {
          a();
        });
        expect(isObserved(a)).toBe(true);

        stop();
        expect(isObserved(a)).toBe(false);
      });

      it('should return the transitive watched state through computeds', () => {
        const a = signal(1);
        const b = computed(() => a() * 2);
        expect(isObserved(b)).toBe(false);

        b();
        expect(isObserved(b)).toBe(false);

        const stop = effect(() => {
          b();
        });
        expect(isObserved(a)).toBe(true);
        expect(isObserved(b)).toBe(true);

        stop();
        expect(isObserved(a)).toBe(false);
        expect(isObserved(b)).toBe(false);
      });

      it('should work through <asReadonly> views', () => {
        const a = signal(1);
        const stop = effect(() => {
          a();
        });
        expect(isObserved(a.asReadonly())).toBe(true);

        stop();
        expect(isObserved(a.asReadonly())).toBe(false);
      });

      it('should return false for objects which are not signals', () => {
        expect(isObserved({ [SIGNAL]: undefined } as unknown as Signal<number>)).toBe(false);
      });
    });
  });
});
