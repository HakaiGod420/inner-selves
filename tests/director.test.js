import test from 'node:test';
import assert from 'node:assert/strict';
import { directSelf, runDirector, speakerNames, eventBoost } from '../src/director.js';

const seq = values => {
    let i = 0;
    return () => values[Math.min(i++, values.length - 1)];
};

test('urge gains 1 per turn and 2 more for flirting', () => {
    const plain = directSelf('A', { urge: 0 }, { random: () => 0, threshold: 3 });
    assert.equal(plain.urge, 1);
    assert.equal(plain.mode, 'act');
    const boosted = directSelf('A', { urge: 0 }, { random: () => 0, threshold: 3, events: ['flirting'] });
    assert.equal(boosted.urge, 0);
    assert.equal(boosted.mode, 'speak');
    assert.equal(eventBoost(['rival']), 2);
    assert.equal(eventBoost(['missed_chance']), 2);
    assert.equal(eventBoost(['awkward_silence']), 2);
    assert.equal(eventBoost(['something_else']), 0);
});

test('speak triggers when urge + random(0..2) reaches the threshold and resets urge', () => {
    const notYet = directSelf('A', { urge: 1 }, { random: () => 0.4, threshold: 3 });
    // urge 2 + 0.8 = 2.8 < 3
    assert.notEqual(notYet.mode, 'speak');
    assert.equal(notYet.urge, 2);
    const speaks = directSelf('A', { urge: 1 }, { random: () => 0.6, threshold: 3 });
    // urge 2 + 1.2 = 3.2 >= 3
    assert.equal(speaks.mode, 'speak');
    assert.equal(speaks.urge, 0);
});

test('director respects the speaker limit', () => {
    const roster = [{ name: 'A' }, { name: 'B' }, { name: 'C' }];
    const snapshot = { selves: { A: { urge: 5 }, B: { urge: 5 }, C: { urge: 5 } } };
    const plan = runDirector(roster, snapshot, { random: seq([0.1, 0.5, 0.1, 0.5, 0.1, 0.5]), maxSpeakers: 2, threshold: 3 });
    assert.equal(speakerNames(plan).length, 2);
    assert.equal(plan.length, 3);
    assert.ok(plan.every(p => ['speak', 'act', 'observe', 'away'].includes(p.mode)));
});

test('director disables roster entries and keeps roster order', () => {
    const roster = [{ name: 'A' }, { name: 'B', enabled: false }, { name: 'C' }];
    const plan = runDirector(roster, { selves: { A: { urge: 0 }, C: { urge: 0 } } }, { random: () => 0.5, threshold: 99 });
    assert.deepEqual(plan.map(p => p.name), ['A', 'C']);
});

test('meter steps never exceed 1 per turn', async () => {
    const { stepMeter, stepTakeover } = await import('../src/state.js');
    assert.equal(stepMeter(0, 5), 1);
    assert.equal(stepMeter(2, 0), 1);
    assert.equal(stepMeter(5, 5), 5);
    assert.equal(stepMeter(2, 2), 2);
    assert.equal(stepMeter(-3, 1), 1);
    assert.equal(stepTakeover(0, false), 0);
    assert.equal(stepTakeover(0, true), 1);
    assert.equal(stepTakeover(3, true), 3);
    assert.equal(stepTakeover(2, false), 1);
});
