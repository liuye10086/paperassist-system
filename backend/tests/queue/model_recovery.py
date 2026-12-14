"""Observe real provider-side crash windows under the one-worker scheduling policy."""
import time

from app.adapters.task_execution_store import LEASE_SECONDS


def wait_for_model_recovery(client, cases, unknown, word_id, release, *, seconds):
    # Paid requests execute serially. Keep the original processing budget,
    # excluding one non-overlapping lease for each observed worker crash.
    # No exit marker means no allowance; retries cannot renew the same clock.
    deadline = time.monotonic() + seconds
    expected = {mode: 'waiting_confirmation' if mode in unknown else 'succeeded' for mode in cases}
    remaining = dict(cases)
    states = {}
    crashed = {}
    released = False
    while remaining:
        assert time.monotonic() < deadline, ('Queue recovery exceeded its execution budget', list(remaining))
        for mode, (task_id, _) in list(remaining.items()):
            state = client.get('/api/v1/tasks/' + task_id).json()
            assert state['status'] != 'failed', (mode, state['error_code'])
            states[mode] = state
            now = time.monotonic()
            marker = release.parent / ('.crash-' + task_id)
            if mode not in crashed and marker.exists():
                assert mode != 'normal'
                deadline += LEASE_SECONDS
                crashed[mode] = now
            if mode in crashed:
                assert now - crashed[mode] < LEASE_SECONDS + 45, ('Recovery stalled', mode, state['status'])
            if state['status'] == expected[mode]:
                if mode != 'normal':
                    assert marker.read_text(encoding='ascii') == mode
                del remaining[mode]
        if not released:
            word = client.get('/api/v1/tasks/' + word_id).json()
            assert word['status'] != 'failed', word.get('error_code')
            if word['status'] == 'succeeded':
                assert states['normal']['status'] == 'running'
                release.write_text('release', encoding='ascii')
                released = True
        if remaining:
            time.sleep(0.5)
    assert released and set(crashed) == set(cases) - {'normal'}
    return states
