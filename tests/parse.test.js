import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePass } from '../src/parse.js';

const names = ['Machi', 'Rei'];

test('parsePass reads fenced JSON', () => {
    const raw = 'Here you go:\n```json\n{"inserts":[{"after":1,"name":"Machi","action":"floats","line":"hi"}],"updates":{"Machi":{"mood":"amused"}},"events":["flirting"]}\n```';
    const out = parsePass(raw, names, 4);
    assert.equal(out.inserts.length, 1);
    assert.deepEqual(out.inserts[0], { after: 1, name: 'Machi', action: 'floats', line: 'hi' });
    assert.equal(out.updates.Machi.mood, 'amused');
    assert.deepEqual(out.events, ['flirting']);
});

test('parsePass drops unknown names and empty beats, caps maxInserts', () => {
    const raw = JSON.stringify({
        inserts: [
            { after: 0, name: 'Stranger', action: 'x', line: 'y' },
            { after: 0, name: 'Machi', action: '', line: '' },
            { after: 1, name: 'Machi', action: 'a1', line: 'l1' },
            { after: 2, name: 'Rei', action: 'a2', line: 'l2' },
            { after: 3, name: 'Machi', action: 'a3', line: 'l3' },
        ],
    });
    const out = parsePass(raw, names, 2);
    assert.equal(out.inserts.length, 2);
    assert.deepEqual(out.inserts.map(i => i.action), ['a1', 'a2']);
});

test('parsePass handles {} without throwing', () => {
    const out = parsePass('{}', names, 4);
    assert.deepEqual(out.inserts, []);
    assert.deepEqual(out.updates, {});
    assert.deepEqual(out.events, []);
});

test('parsePass cleans brackets, pipes and newlines out of text', () => {
    const raw = JSON.stringify({ inserts: [{ after: 0, name: 'Machi', action: 'waves [x]|y\nz', line: '"hello"' }] });
    const out = parsePass(raw, names, 4);
    assert.equal(out.inserts[0].action, 'waves x y z');
    assert.equal(out.inserts[0].line, 'hello');
});

test('parsePass throws on garbage so the caller can retry', () => {
    assert.throws(() => parsePass('not json at all', names, 4));
    assert.throws(() => parsePass('[1,2,3]', names, 4));
});
