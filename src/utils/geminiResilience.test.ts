import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FAST_RELIABLE_MODEL,
  ModelHealthTracker,
  SECONDARY_MODEL,
  isModelOverloadOrTimeoutError,
  isRequestAbortedError,
  runWithModelResilience,
} from './geminiResilience';

test('ModelHealthTracker skips degraded secondary model during cooldown', () => {
  const tracker = new ModelHealthTracker();
  const t0 = 10_000;

  const initialPlan = tracker.selectAttemptPlan({ now: t0 });
  assert.equal(initialPlan[0].model, FAST_RELIABLE_MODEL);
  assert.equal(initialPlan[2].model, SECONDARY_MODEL);

  tracker.markDegraded(SECONDARY_MODEL, 60_000, t0);
  const cooledPlan = tracker.selectAttemptPlan({ now: t0 + 1000 });
  assert.equal(cooledPlan.every((p) => p.model === FAST_RELIABLE_MODEL), true);

  const recoveredPlan = tracker.selectAttemptPlan({ now: t0 + 61_000 });
  assert.equal(recoveredPlan[2].model, SECONDARY_MODEL);
});

test('runWithModelResilience retries transient 503 errors and succeeds cleanly', async () => {
  const tracker = new ModelHealthTracker();
  let calls = 0;

  const res = await runWithModelResilience(
    tracker,
    async (model) => {
      calls += 1;
      if (calls === 1) {
        throw new Error('503 UNAVAILABLE: This model is currently experiencing high demand.');
      }
      return `ok:${model}`;
    },
    { delaysMs: [5, 5] }
  );

  assert.equal(calls, 2);
  assert.equal(res, `ok:${FAST_RELIABLE_MODEL}`);
});

test('runWithModelResilience aborts immediately without retrying when user cancels', async () => {
  const tracker = new ModelHealthTracker();
  const controller = new AbortController();
  let calls = 0;

  controller.abort('user_stop');
  await assert.rejects(
    () =>
      runWithModelResilience(
        tracker,
        async () => {
          calls += 1;
          return 'should-not-run';
        },
        { signal: controller.signal, delaysMs: [5, 5] }
      ),
    (err) => isRequestAbortedError(err)
  );
  assert.equal(calls, 0);
});

test('error classifiers detect 503 spikes and timeout errors accurately', () => {
  assert.equal(
    isModelOverloadOrTimeoutError(new Error('503 UNAVAILABLE high demand')),
    true
  );
  assert.equal(
    isModelOverloadOrTimeoutError(new Error('MODEL_ATTEMPT_TIMEOUT_12000ms')),
    true
  );
  assert.equal(isModelOverloadOrTimeoutError(new Error('INVALID_ARGUMENT')), false);
});
