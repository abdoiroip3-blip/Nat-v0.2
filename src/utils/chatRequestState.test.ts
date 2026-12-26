import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExternalSessionIdForConv,
  clearConvMapKey,
  isRequestTimeoutAbort,
  isUserStopAbort,
  REQUEST_TIMEOUT_REASON,
  resolveClientTimeoutMs,
  setConvMapValue,
  USER_STOP_REASON,
} from './chatRequestState.ts';

describe('chatRequestState', () => {
  it('isolates loading and error states per conversation ID', () => {
    let loading: Record<string, 'thinking' | 'web' | 'media' | 'local'> = {};
    loading = setConvMapValue(loading, 'conv-a', 'thinking');
    loading = setConvMapValue(loading, 'conv-b', 'web');

    assert.equal(loading['conv-a'], 'thinking');
    assert.equal(loading['conv-b'], 'web');
    assert.equal(loading['conv-c'], undefined);

    loading = clearConvMapKey(loading, 'conv-a');
    assert.equal(loading['conv-a'], undefined);
    assert.equal(loading['conv-b'], 'web');
  });

  it('distinguishes user-initiated stop aborts from timeout aborts', () => {
    const userCtrl = new AbortController();
    userCtrl.abort(USER_STOP_REASON);
    assert.equal(isUserStopAbort(new DOMException('Aborted', 'AbortError'), userCtrl.signal), true);
    assert.equal(isRequestTimeoutAbort(new DOMException('Aborted', 'AbortError'), userCtrl.signal), false);

    const timeoutCtrl = new AbortController();
    timeoutCtrl.abort(REQUEST_TIMEOUT_REASON);
    assert.equal(isUserStopAbort(new DOMException('Aborted', 'AbortError'), timeoutCtrl.signal), false);
    assert.equal(isRequestTimeoutAbort(new DOMException('Aborted', 'AbortError'), timeoutCtrl.signal), true);
  });

  it('builds isolated external session IDs and proper timeouts', () => {
    assert.equal(
      buildExternalSessionIdForConv('conv_123', 'agent-1'),
      'ext-conv_123'
    );
    assert.equal(buildExternalSessionIdForConv(undefined, 'agent-1'), 'ext-agent-1');
    assert.ok(resolveClientTimeoutMs(true) > resolveClientTimeoutMs(false));
  });
});
