import test from 'node:test';
import assert from 'node:assert/strict';
import {
    emptySnapshot, snapshotBefore, applyUpdates, buildSnapshot, stateSummary,
    normalizeSnapshot, MEMORY_CAP, TOPIC_CAP, SNAPSHOT_VERSION,
} from '../src/state.js';

const roster = [{ name: 'Machi' }, { name: 'Rei' }];

test('snapshotBefore takes the newest snapshot strictly before the message', () => {
    const chat = [
        { mes: 'greeting' },
        { mes: 'reply 1', extra: { inner_selves: { version: 1, selves: { Machi: { mood: 'calm' } }, relations: {}, pending: [] } } },
        { mes: 'user msg', is_user: true, extra: {} },
        { mes: 'reply 2', extra: { inner_selves: { version: 1, selves: { Machi: { mood: 'later' } }, relations: {}, pending: [] } } },
    ];
    assert.equal(snapshotBefore(chat, 2).selves.Machi.mood, 'calm');
    assert.equal(snapshotBefore(chat, 1).selves.Machi, undefined);
    assert.equal(snapshotBefore(chat, 0).version, SNAPSHOT_VERSION);
});

test('swap/delete style history changes roll back to an earlier snapshot', () => {
    const chat = [
        { extra: { inner_selves: { version: 1, selves: { Machi: { mood: 'one' } }, relations: {}, pending: [] } } },
        { extra: { inner_selves: { version: 1, selves: { Machi: { mood: 'two' } }, relations: {}, pending: [] } } },
    ];
    chat.pop();
    chat.push({ mes: 'regenerated reply' });
    assert.equal(snapshotBefore(chat, 2).selves.Machi.mood, 'one');
});

test('applyUpdates validates names and limits', () => {
    const prev = emptySnapshot();
    const next = applyUpdates(prev, {
        Stranger: { mood: 'evil' },
        Machi: { mood: 'amused', location: 'ceiling', jealousy: 5, frustration: 4, takeover: 3, memory: 'saw user stare', topic: 'staring' },
    }, roster, { takeoverAllowed: false });
    assert.equal(next.selves.Stranger, undefined);
    assert.equal(next.selves.Machi.mood, 'amused');
    assert.equal(next.selves.Machi.jealousy, 1); // steps by one
    assert.equal(next.selves.Machi.frustration, 1);
    assert.equal(next.selves.Machi.takeover, 0); // takeover off
    assert.deepEqual(next.selves.Machi.memories, ['saw user stare']);
    assert.deepEqual(next.selves.Machi.recentTopics, ['staring']);
    assert.equal(prev.selves.Machi, undefined, 'input snapshot is not mutated');
});

test('memories and topics are capped', () => {
    let snap = emptySnapshot();
    for (let i = 0; i < 30; i += 1) {
        snap = applyUpdates(snap, { Machi: { memory: `m${i}`, topic: `t${i}` } }, roster);
    }
    assert.equal(snap.selves.Machi.memories.length, MEMORY_CAP);
    assert.equal(snap.selves.Machi.memories.at(-1), 'm29');
    assert.equal(snap.selves.Machi.recentTopics.length, TOPIC_CAP);
    assert.equal(snap.selves.Machi.recentTopics.at(-1), 't29');
});

test('buildSnapshot keeps beats as pending and summary lists them', () => {
    const snap = buildSnapshot(emptySnapshot(), { updates: { Machi: { mood: 'amused' } }, beats: [{ name: 'Machi', action: 'floats', line: 'hi' }], roster });
    assert.equal(snap.pending.length, 1);
    assert.ok(snap.pending[0].includes('Machi'));
    const summary = stateSummary(snap, roster);
    assert.ok(summary.includes("- Machi's inner self"));
    assert.ok(summary.includes('Just before now'));
});

test('normalizeSnapshot rejects wrong versions and cleans mess', () => {
    assert.deepEqual(normalizeSnapshot({ version: 99, selves: { A: { mood: 'x' } } }).selves, {});
    const n = normalizeSnapshot({ version: 1, selves: { A: { jealousy: 99, urge: -5, memories: 'nope' } } });
    assert.equal(n.selves.A.jealousy, 5);
    assert.equal(n.selves.A.urge, 0);
    assert.deepEqual(n.selves.A.memories, []);
});
