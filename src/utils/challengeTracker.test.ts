import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addChallenge,
  buildDefaultChallengeState,
  completeChallenge,
  deleteChallenge,
  formatChallengeContextForModel,
  formatDurationHms,
  getCurrentTimerSeconds,
  markChallengeMissed,
  pauseCommitmentTimer,
  recordMediaShare,
  recordNawaInteraction,
  resetCommitmentTimer,
  startCommitmentTimer,
} from './challengeTracker.ts';

test('commitment timer starts, tracks elapsed time, pauses, and resets accurately', () => {
  const base = buildDefaultChallengeState();
  const t0 = 1_000_000;
  let state = startCommitmentTimer(base, t0);
  assert.equal(getCurrentTimerSeconds(state, t0 + 65_000), 65);
  assert.equal(formatDurationHms(getCurrentTimerSeconds(state, t0 + 3661_000)), '01:01:01');

  state = pauseCommitmentTimer(state, t0 + 30_000);
  assert.equal(state.timerRunning, false);
  assert.equal(getCurrentTimerSeconds(state, t0 + 90_000), 30);

  state = resetCommitmentTimer(state, t0 + 100_000);
  assert.equal(state.timerElapsedSec, 0);
});

test('challenge lifecycle awards points on complete, clamps penalty on miss, and tracks counts', () => {
  let state = buildDefaultChallengeState();
  state = addChallenge(state, {
    title: 'تركيز 30 دقيقة',
    category: 'focus',
    targetMinutes: 30,
    pointsReward: 60,
    rewardText: 'استراحة قهوة',
    makeupTaskText: 'جلسة 10 دقائق إضافية',
  });
  const addedId = state.records[0].id;
  assert.equal(state.records[0].title, 'تركيز 30 دقيقة');

  state = completeChallenge(state, addedId);
  assert.equal(state.totalPoints, 60);
  // Double completion must not award duplicate points
  state = completeChallenge(state, addedId);
  assert.equal(state.totalPoints, 60);

  const welcomeId = state.records[1].id;
  state = markChallengeMissed(state, welcomeId, 100);
  assert.equal(state.totalPoints, 0);
  assert.equal(state.records[1].status, 'missed');

  state = recordNawaInteraction(state, 2);
  state = recordMediaShare(state, 5);
  assert.equal(state.interactionCount, 1);
  assert.equal(state.mediaCount, 1);
  assert.equal(state.totalPoints, 7);

  const ctx = formatChallengeContextForModel(state);
  assert.ok(ctx.includes('7'));
  assert.ok(ctx.includes('مكتمل: 1/2'));

  state = deleteChallenge(state, addedId);
  assert.equal(state.records.length, 1);
});
