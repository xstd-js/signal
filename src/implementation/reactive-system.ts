import { EQUAL_FUNCTION_STRICT_EQUAL, type EqualFunction } from '@xstd/equal-function';
import type { UndoFunction } from '@xstd/undo-function';
import { createReactiveSystem, type Link, type ReactiveNode } from 'alien-signals/system';
import type { Batch, RunBatch } from '../interfaces/batch/batch.ts';
import type { ComputedSignal } from '../interfaces/computed/computed-signal.ts';
import type { RunComputed } from '../interfaces/computed/constructor/computed-signal-constructor.ts';
import type { EffectScope, RunEffectScope } from '../interfaces/effect-scope/effect-scope.ts';
import type { Effect, RunEffect } from '../interfaces/effect/effect.ts';
import type { IsObserved } from '../interfaces/observed/is-observed.ts';
import type { ObservedCallback } from '../interfaces/observed/observed-callback.ts';
import type { OnBecomeObserved } from '../interfaces/observed/on-become-observed.ts';
import type { OnBecomeUnobserved } from '../interfaces/observed/on-become-unobserved.ts';
import type { SignalOptions } from '../interfaces/signal/constructor/signal-options.ts';
import { SIGNAL } from '../interfaces/signal/signal.symbol.ts';
import type { Signal } from '../interfaces/signal/signal.ts';
import type { Untracked } from '../interfaces/untracked/untracked.ts';
import type { OnUnwatched } from '../interfaces/watched/on-unwatched.ts';
import type { OnWatched } from '../interfaces/watched/on-watched.ts';
import type { Watched } from '../interfaces/watched/watched.ts';
import type { WritableSignal } from '../interfaces/writable-signal/writable-signal.ts';

// source: https://github.com/stackblitz/alien-signals/blob/master/src/index.ts
// based on 3.2.1 (Jun 10, 2026): https://github.com/stackblitz/alien-signals/blob/c00e63969bf261fc5dce31fae70cb9a90912b06e/src/index.ts

/* REACTIVE SYSTEM */

const ReactiveFlags = Object.freeze({
  None: 0,
  Mutable: 1,
  Watching: 2,
  RecursedCheck: 4,
  Recursed: 8,
  Dirty: 16,
  Pending: 32,
  HasChildEffect: 64,
});

type ReactiveFlags = (typeof ReactiveFlags)[keyof typeof ReactiveFlags];

interface ReactiveValueNode<GValue> extends ReactiveNode {
  readonly equal: EqualFunction<GValue>;

  observedCallbacks: ObservedCallback[] | undefined;
  unobservedCallbacks: ObservedCallback[] | undefined;
}

interface SignalNode<GValue> extends ReactiveValueNode<GValue> {
  currentValue: GValue;
  pendingValue: GValue;

  readonlyOutputSignal: Signal<GValue> | undefined;
}

function isSignalNode(node: ReactiveNode): node is SignalNode<unknown> {
  return 'currentValue' in node;
}

interface ComputedNode<GValue> extends ReactiveValueNode<GValue> {
  readonly getter: RunComputed<GValue>;

  value: GValue | undefined;
}

function isComputedNode(node: ReactiveNode): node is ComputedNode<unknown> {
  return 'getter' in node;
}

interface EffectNode extends ReactiveNode {
  readonly fn: RunEffect;
  cleanup: UndoFunction | undefined | void;
}

function isEffectNode(node: ReactiveNode): node is EffectNode {
  return 'fn' in node;
}

interface EffectScopeNode extends ReactiveNode {}

function isEffectScopeNode(node: ReactiveNode): node is EffectScopeNode {
  return !isSignalNode(node) && !isComputedNode(node) && !isEffectNode(node);
}

let cycle: number = 0;
let runDepth: number = 0;
let batchDepth: number = 0;
let notifyIndex: number = 0;
let queuedLength: number = 0;
let activeSub: ReactiveNode | undefined;
let watchedEvaluation: boolean = false;

const queued: (EffectNode | undefined)[] = [];

const { link, unlink, propagate, checkDirty, shallowPropagate } = createReactiveSystem({
  update(node: SignalNode<unknown> | ComputedNode<unknown> | EffectScopeNode): boolean {
    if (isComputedNode(node)) {
      return updateComputedNode(node);
    }
    if (isSignalNode(node)) {
      return updateSignalNode(node);
    }
    node.flags = ReactiveFlags.Mutable;
    return true;
  },
  notify(node: EffectNode): void {
    let insertIndex: number = queuedLength;
    let firstInsertedIndex: number = insertIndex;

    do {
      queued[insertIndex++] = node;
      node.flags &= ~ReactiveFlags.Watching;
      node = node.subs?.sub as EffectNode;
      if (node === undefined || !(node.flags & ReactiveFlags.Watching)) {
        break;
      }
    } while (true);

    queuedLength = insertIndex;

    while (firstInsertedIndex < --insertIndex) {
      const left: EffectNode | undefined = queued[firstInsertedIndex];
      queued[firstInsertedIndex++] = queued[insertIndex];
      queued[insertIndex] = left;
    }
  },
  unwatched(
    node: SignalNode<unknown> | ComputedNode<unknown> | EffectNode | EffectScopeNode,
  ): void {
    if (isComputedNode(node)) {
      if (node.depsTail !== undefined) {
        node.flags = ReactiveFlags.Mutable | ReactiveFlags.Dirty;
        disposeAllDepsInReverse(node);
      }
      fireUnobservedCallbacks(node);
    } else if (isSignalNode(node)) {
      fireUnobservedCallbacks(node);
    } else if (isEffectNode(node)) {
      stopEffect(node);
    } else {
      stopEffectScopeNode(node);
    }
  },
});

function setActiveSub(sub: ReactiveNode | undefined): ReactiveNode | undefined {
  const prevSub: ReactiveNode | undefined = activeSub;
  activeSub = sub;
  return prevSub;
}

/**
 * @alias updateSignal
 */
function updateSignalNode(node: SignalNode<any>): boolean {
  node.flags = ReactiveFlags.Mutable;
  const currentValue: unknown = node.currentValue;
  return !node.equal(currentValue, (node.currentValue = node.pendingValue));
}

/**
 * @alias updateComputed
 */
function updateComputedNode(node: ComputedNode<any>): boolean {
  if (node.flags & ReactiveFlags.HasChildEffect) {
    let link: Link | undefined = node.depsTail;
    while (link !== undefined) {
      const prev: Link | undefined = link.prevDep;
      const dep: ReactiveNode = link.dep;
      if (!isComputedNode(dep) && !isSignalNode(dep)) {
        unlink(link, node);
      }
      link = prev;
    }
  }
  node.depsTail = undefined;
  node.flags = ReactiveFlags.Mutable | ReactiveFlags.RecursedCheck;
  const prevSub: ReactiveNode | undefined = setActiveSub(node);
  const prevWatchedEvaluation: boolean = watchedEvaluation;
  watchedEvaluation = true;
  let failed: boolean = false;
  try {
    ++cycle;
    const oldValue: unknown = node.value;
    return !node.equal(oldValue, (node.value = node.getter()));
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    activeSub = prevSub;
    watchedEvaluation = prevWatchedEvaluation;
    node.flags &= ~ReactiveFlags.RecursedCheck;
    if (failed && node.subs === undefined) {
      node.flags = ReactiveFlags.None;
      disposeAllDepsInReverse(node);
    } else {
      purgeDeps(node);
    }
  }
}

/**
 * @alias run
 */
function runEffectNode(node: EffectNode): void {
  const flags: ReactiveFlags = node.flags;
  if (
    flags & ReactiveFlags.Dirty ||
    (flags & ReactiveFlags.Pending && checkDirty(node.deps!, node))
  ) {
    if (flags & ReactiveFlags.HasChildEffect) {
      let link: Link | undefined = node.depsTail;
      while (link !== undefined) {
        const prev: Link | undefined = link.prevDep;
        const dep: ReactiveNode = link.dep;
        if (!isComputedNode(dep) && !isSignalNode(dep)) {
          unlink(link, node);
        }
        link = prev;
      }
    }
    if (node.cleanup) {
      runCleanup(node);
      if (!node.flags) {
        return;
      }
    }
    node.depsTail = undefined;
    node.flags = ReactiveFlags.Watching | ReactiveFlags.RecursedCheck;
    const prevSub: ReactiveNode | undefined = setActiveSub(node);
    try {
      ++cycle;
      ++runDepth;
      node.cleanup = node.fn();
    } finally {
      --runDepth;
      activeSub = prevSub;
      node.flags &= ~ReactiveFlags.RecursedCheck;
      purgeDeps(node);
    }
  } else if (node.deps !== undefined) {
    node.flags = ReactiveFlags.Watching | (flags & ReactiveFlags.HasChildEffect);
  }
}

function runCleanup(node: EffectNode): void {
  const cleanup: UndoFunction = node.cleanup!;
  node.cleanup = undefined;
  const prevSub: ReactiveNode | undefined = activeSub;
  activeSub = undefined;
  try {
    cleanup();
  } finally {
    activeSub = prevSub;
  }
}

/**
 * @alias effectOper
 */
function stopEffect(node: EffectNode): void {
  stopEffectScopeNode(node);
  if (node.cleanup) {
    runCleanup(node);
  }
}

/**
 * Returns whether the node itself or one of the effects it owns (transitively) is currently running.
 *
 * The planned disposal covers the owned effects and scopes (through ownership links) and, cascading, the computeds whose subscribers are all disposed by the same stop: upstream `unlink` unwatches a computed once its last subscriber link is removed, disposing its own dependencies in turn.
 *
 * Upstream `unlink` removes the ownership links before notifying `unwatched`: rejecting a disposal from within the cascade would leave the running effect detached but still subscribed, unreachable for a subsequent disposal.
 * The rejection must therefore happen before any mutation, at the undo-function level.
 */
function hasRunningEffectNode(node: EffectNode | EffectScopeNode): boolean {
  const disposed: Set<ReactiveNode> = new Set([node]);
  let changed: boolean = true;
  while (changed) {
    changed = false;
    for (const current of disposed) {
      let link: Link | undefined = current.depsTail;
      while (link !== undefined) {
        const dep: ReactiveNode = link.dep;
        if (
          (isEffectNode(dep) ||
            isEffectScopeNode(dep) ||
            (isComputedNode(dep) && areAllSubscribersDisposed(dep, disposed))) &&
          !disposed.has(dep)
        ) {
          disposed.add(dep);
          changed = true;
        }
        link = link.prevDep;
      }
    }
  }
  for (const current of disposed) {
    if (current.flags & ReactiveFlags.RecursedCheck) {
      return true;
    }
  }
  return false;
}

/**
 * Returns whether every subscriber of the computed is part of the planned disposal, in which case the computed loses its last subscriber link during the cascade.
 */
function areAllSubscribersDisposed(
  dep: ComputedNode<unknown>,
  disposed: Set<ReactiveNode>,
): boolean {
  let subLink: Link | undefined = dep.subs;
  while (subLink !== undefined) {
    if (!disposed.has(subLink.sub)) {
      return false;
    }
    subLink = subLink.nextSub;
  }
  return true;
}

/**
 * @alias effectScopeOper
 */
function stopEffectScopeNode(node: EffectScopeNode): void {
  node.flags = ReactiveFlags.None;
  disposeAllDepsInReverse(node);
  const sub: Link | undefined = node.subs;
  if (sub !== undefined) {
    unlink(sub);
  }
}

function disposeAllDepsInReverse(sub: ReactiveNode): void {
  let link: Link | undefined = sub.depsTail;
  while (link !== undefined) {
    const prev: Link | undefined = link.prevDep;
    unlink(link, sub);
    link = prev;
  }
}

function purgeDeps(sub: ReactiveNode): void {
  const depsTail: Link | undefined = sub.depsTail;
  let dep: Link | undefined = depsTail !== undefined ? depsTail.nextDep : sub.deps;
  while (dep !== undefined) {
    dep = unlink(dep, sub);
  }
}

function runCallbacksIsolated(callbacks: ObservedCallback[]): void {
  const prevSub: ReactiveNode | undefined = setActiveSub(undefined);
  try {
    let length: number = 0;
    for (let i: number = 0; i < callbacks.length; i++) {
      const callback: ObservedCallback = callbacks[i];
      if (callback !== NOOP) {
        callbacks[length++] = callback;
        callback();
      }
    }
    callbacks.length = length;
  } finally {
    activeSub = prevSub;
  }
}

function fireUnobservedCallbacks(node: SignalNode<any> | ComputedNode<any>): void {
  if (node.unobservedCallbacks !== undefined) {
    runCallbacksIsolated(node.unobservedCallbacks);
  }
}

function fireObservedCallbacks(node: SignalNode<any> | ComputedNode<any>): void {
  if (node.observedCallbacks !== undefined) {
    runCallbacksIsolated(node.observedCallbacks);
  }
}

function isWatchedSub(sub: ReactiveNode): boolean {
  return isEffectNode(sub) || isEffectScopeNode(sub) || (isComputedNode(sub) && watchedEvaluation);
}

function flush(): void {
  try {
    while (notifyIndex < queuedLength) {
      const effect: EffectNode = queued[notifyIndex]!;
      queued[notifyIndex++] = undefined;
      runEffectNode(effect);
    }
  } finally {
    while (notifyIndex < queuedLength) {
      const effect: EffectNode = queued[notifyIndex]!;
      queued[notifyIndex++] = undefined;
      effect.flags |= ReactiveFlags.Watching | ReactiveFlags.Recursed;
    }
    notifyIndex = 0;
    queuedLength = 0;
  }
}

/* IMPLEMENTATIONS */

// SIGNAL => alias `signalOper`

/** Creates a new writable {@link WritableSignal}. */
export function signal<GValue>(
  initialValue: GValue,
  { equal = EQUAL_FUNCTION_STRICT_EQUAL }: SignalOptions<GValue> = {},
): WritableSignal<GValue> {
  const node: SignalNode<GValue> = {
    equal,
    readonlyOutputSignal: undefined,
    observedCallbacks: undefined,
    unobservedCallbacks: undefined,

    currentValue: initialValue,
    pendingValue: initialValue,
    subs: undefined,
    subsTail: undefined,
    flags: ReactiveFlags.Mutable,
  };

  const get = (): GValue => {
    if (node.flags & ReactiveFlags.Dirty) {
      if (updateSignalNode(node)) {
        const subs: Link | undefined = node.subs;
        if (subs !== undefined) {
          shallowPropagate(subs);
        }
      }
    }
    const sub: ReactiveNode | undefined = activeSub;
    if (sub !== undefined) {
      const wasUnobserved: boolean = node.subs === undefined;
      link(node, sub, cycle);
      if (wasUnobserved && isWatchedSub(sub)) {
        fireObservedCallbacks(node);
      }
    }
    return node.currentValue;
  };

  return Object.assign(get, {
    [SIGNAL]: node,
    set: (value: GValue): void => {
      // if (activeSub !== undefined) {
      //   throw new Error('Signal value cannot be set while a computation/effect is running.');
      // }

      const pendingValue: GValue = node.pendingValue;
      if (!node.equal(pendingValue, (node.pendingValue = value))) {
        node.flags = ReactiveFlags.Mutable | ReactiveFlags.Dirty;
        const subs: Link | undefined = node.subs;
        if (subs !== undefined) {
          propagate(subs, !!runDepth);
          if (!batchDepth) {
            flush();
          }
        } else {
          // no subscribers: commit immediately, otherwise the previous value would be retained until the next read
          node.currentValue = value;
          node.flags = ReactiveFlags.Mutable;
        }
      }
    },
    asReadonly: (): Signal<GValue> => {
      if (node.readonlyOutputSignal === undefined) {
        node.readonlyOutputSignal = Object.assign(
          (): GValue => {
            return get();
          },
          {
            [SIGNAL]: node,
          },
        );
      }

      return node.readonlyOutputSignal!;
    },
  } satisfies Omit<WritableSignal<GValue>, ''>);
}

// COMPUTED => alias `computedOper`

/** Creates a new {@link ComputedSignal} from a getter function. */
export function computed<GValue>(
  getter: RunComputed<GValue>,
  { equal = EQUAL_FUNCTION_STRICT_EQUAL }: SignalOptions<GValue> = {},
): ComputedSignal<GValue> {
  const node: ComputedNode<GValue> = {
    equal,
    getter,
    observedCallbacks: undefined,
    unobservedCallbacks: undefined,

    value: undefined,
    subs: undefined,
    subsTail: undefined,
    deps: undefined,
    depsTail: undefined,
    flags: ReactiveFlags.None,
  };

  return Object.assign(
    (): GValue => {
      if (activeSub === undefined && node.subs === undefined) {
        if (node.flags & ReactiveFlags.RecursedCheck) {
          throw new Error('Computation loop detected.');
        }
        const prevWatchedEvaluation: boolean = watchedEvaluation;
        watchedEvaluation = false;
        node.flags = ReactiveFlags.RecursedCheck;
        const prevSub: ReactiveNode | undefined = setActiveSub(undefined);
        try {
          node.value = node.getter();
        } finally {
          activeSub = prevSub;
          watchedEvaluation = prevWatchedEvaluation;
          node.flags = ReactiveFlags.None;
        }
        return node.value!;
      }
      const flags: ReactiveFlags = node.flags;
      if (
        flags & ReactiveFlags.Dirty ||
        (flags & ReactiveFlags.Pending &&
          (checkDirty(node.deps!, node) || ((node.flags = flags & ~ReactiveFlags.Pending), false)))
      ) {
        if (updateComputedNode(node)) {
          const subs: Link | undefined = node.subs;
          if (subs !== undefined) {
            shallowPropagate(subs);
          }
        }
      } else if (!flags) {
        node.flags = ReactiveFlags.Mutable | ReactiveFlags.RecursedCheck;
        const prevSub: ReactiveNode | undefined = setActiveSub(node);
        const prevWatchedEvaluation: boolean = watchedEvaluation;
        watchedEvaluation =
          prevSub !== undefined &&
          (isEffectNode(prevSub) || isEffectScopeNode(prevSub) || watchedEvaluation);
        let failed: boolean = false;
        try {
          node.value = node.getter();
        } catch (error) {
          failed = true;
          throw error;
        } finally {
          activeSub = prevSub;
          watchedEvaluation = prevWatchedEvaluation;
          if (failed && node.subs === undefined) {
            node.flags = ReactiveFlags.None;
            disposeAllDepsInReverse(node);
          } else {
            node.flags &= ~ReactiveFlags.RecursedCheck;
          }
        }
      } else if (flags === (ReactiveFlags.Mutable | ReactiveFlags.RecursedCheck)) {
        throw new Error('Computation loop detected.');
      }
      const sub: ReactiveNode | undefined = activeSub;
      if (sub !== undefined) {
        const wasUnobserved: boolean = node.subs === undefined;
        link(node, sub, cycle);
        if (wasUnobserved && isWatchedSub(sub)) {
          fireObservedCallbacks(node);
        }
      }
      return node.value!;
    },
    {
      [SIGNAL]: node,
    },
  );
}

// EFFECT

/** Creates a new {@link Effect}: a context where signals are observed. */
export function effect(fn: RunEffect): UndoFunction {
  const node: EffectNode = {
    fn,
    cleanup: undefined,
    subs: undefined,
    subsTail: undefined,
    deps: undefined,
    depsTail: undefined,
    flags: ReactiveFlags.Watching | ReactiveFlags.RecursedCheck,
  };

  const prevSub: ReactiveNode | undefined = setActiveSub(node);

  if (prevSub !== undefined) {
    link(node, prevSub, 0);
    prevSub.flags |= ReactiveFlags.HasChildEffect;
  }

  try {
    ++runDepth;
    node.cleanup = node.fn();
  } finally {
    --runDepth;
    activeSub = prevSub;
    node.flags &= ~ReactiveFlags.RecursedCheck;
  }

  return (): void => {
    if (hasRunningEffectNode(node)) {
      throw new Error(
        'An effect cannot be stopped from within its own function or from within the execution of an effect it transitively owns.',
      );
    }
    stopEffect(node);
  };
}

// EFFECT SCOPE

/** Creates a new {@link EffectScope}: a context where effects are scoped. */
export function effectScope(fn: RunEffectScope): UndoFunction {
  const node: EffectScopeNode = {
    deps: undefined,
    depsTail: undefined,
    subs: undefined,
    subsTail: undefined,
    flags: ReactiveFlags.Mutable,
  };

  const prevSub: ReactiveNode | undefined = setActiveSub(node);

  if (prevSub !== undefined) {
    link(node, prevSub, 0);
    prevSub.flags |= ReactiveFlags.HasChildEffect;
  }

  try {
    fn();
  } finally {
    activeSub = prevSub;
  }

  return (): void => {
    if (hasRunningEffectNode(node)) {
      throw new Error(
        'An effect scope cannot be stopped from within the execution of an effect it transitively owns.',
      );
    }
    stopEffectScopeNode(node);
  };
}

export function expectEffectScoped(): void {
  if (activeSub === undefined || !isEffectScopeNode(activeSub)) {
    throw new Error('Expected to be in an <effectScope> context.');
  }
}

// trigger => not implemented

// BATCH

/** Runs a function inside a {@link Batch} context. */
export function batch<GReturn>(fn: RunBatch<GReturn>): GReturn {
  ++batchDepth;
  try {
    return fn();
  } finally {
    if (!--batchDepth) {
      flush();
    }
  }
}

export function expectBatch(): void {
  if (!batchDepth) {
    throw new Error('Expected to be in a <batch> context.');
  }
}

// UNTRACKED

/** Runs a function inside an {@link Untracked} context. */
export function untracked<GReturn>(fn: RunBatch<GReturn>): GReturn {
  const prevSub: ReactiveNode | undefined = setActiveSub(undefined);
  try {
    return fn();
  } finally {
    activeSub = prevSub;
  }
}

export function expectUntracked(): void {
  if (activeSub !== undefined) {
    throw new Error('Expected to be in an <untracked> context.');
  }
}

// OBSERVED CALLBACKS

function registerObservedCallback(
  signal: Signal<unknown>,
  callback: ObservedCallback,
  key: 'observedCallbacks' | 'unobservedCallbacks',
): UndoFunction {
  const node: ReactiveValueNode<unknown> | undefined = signal[SIGNAL] as
    ReactiveValueNode<unknown> | undefined;
  if (node === undefined || !('equal' in node) || !('subs' in node)) {
    throw new Error('Expected a signal created by <signal> or <computed>.');
  }
  const callbacks: ObservedCallback[] = node[key] ?? (node[key] = []);
  callbacks.push(callback);
  return (): void => {
    const index: number = callbacks.indexOf(callback);
    if (index !== -1) {
      callbacks[index] = NOOP;
    }
  };
}

const NOOP = (): void => {};

/** Registers a callback invoked when the signal becomes observed: see {@link OnBecomeObserved}. */
export function onBecomeObserved(
  signal: Signal<unknown>,
  callback: ObservedCallback,
): UndoFunction {
  return registerObservedCallback(signal, callback, 'observedCallbacks');
}

/** Registers a callback invoked when the signal stops being observed: see {@link OnBecomeUnobserved}. */
export function onBecomeUnobserved(
  signal: Signal<unknown>,
  callback: ObservedCallback,
): UndoFunction {
  return registerObservedCallback(signal, callback, 'unobservedCallbacks');
}

/** Returns whether the signal is currently observed: see {@link IsObserved}. */
export function isObserved(signal: Signal<unknown>): boolean {
  const node: ReactiveValueNode<unknown> | undefined = signal[SIGNAL] as
    ReactiveValueNode<unknown> | undefined;
  return node !== undefined && 'equal' in node && 'subs' in node && node.subs !== undefined;
}

/** Watches a signal and manages its lifecycle: see {@link Watched}. */
export function watched(signal: Signal<unknown>, onWatched: OnWatched): UndoFunction {
  let stopped: boolean = false;
  let unwatched: OnUnwatched | void | undefined;
  let stopOnBecomeObserved: UndoFunction | undefined;
  let stopOnBecomeUnobserved: UndoFunction | undefined;

  const runUnwatchedCleanup = (): void => {
    const cleanup: OnUnwatched | void | undefined = unwatched;
    unwatched = undefined; // cleared before the invocation: a cleanup calling the undo function must not run twice
    cleanup?.();
  };

  const onObserved = (): void => {
    stopOnBecomeObserved?.();
    stopOnBecomeObserved = undefined;
    unwatched = onWatched();
    if (stopped) {
      // onWatched detached this watcher synchronously: run its cleanup immediately instead of arming the "unobserved" hook
      runUnwatchedCleanup();
      return;
    }
    stopOnBecomeUnobserved = onBecomeUnobserved(signal, onUnobserved);
  };

  const onUnobserved = (): void => {
    stopOnBecomeUnobserved!();
    stopOnBecomeUnobserved = undefined;
    runUnwatchedCleanup();
    loop(); // no-op if the cleanup detached this watcher
  };

  const loop = (): void => {
    if (stopped) {
      return;
    }
    if (isObserved(signal)) {
      onObserved();
    } else {
      stopOnBecomeObserved = onBecomeObserved(signal, onObserved);
    }
  };

  loop();

  return (): void => {
    stopped = true;
    stopOnBecomeObserved?.();
    stopOnBecomeObserved = undefined;
    stopOnBecomeUnobserved?.();
    stopOnBecomeUnobserved = undefined;
    runUnwatchedCleanup();
  };
}
