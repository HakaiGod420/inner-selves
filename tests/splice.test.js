import test from 'node:test';
import assert from 'node:assert/strict';
import { paragraphs, splice, strip } from '../src/splice.js';

test('paragraphs keeps code fences whole', () => {
    const text = 'One.\n\n```\ncode\n\nmore code\n```\n\nTwo.';
    const p = paragraphs(text);
    assert.equal(p.length, 3);
    assert.ok(p[1].startsWith('```'));
    assert.ok(p[1].includes('more code'));
});

test('splice handles after 0, middle and too large', () => {
    const text = 'P1\n\nP2\n\nP3';
    const inserts = [
        { after: 0, name: 'A', action: 'floats', line: 'hi' },
        { after: 2, name: 'B', action: 'waves', line: '' },
        { after: 99, name: 'A', action: 'sits', line: 'end' },
    ];
    const out = splice(text, inserts);
    const parts = out.split('\n\n');
    assert.equal(parts[0], '[[is:A|floats|hi]]');
    assert.equal(parts[1], 'P1');
    assert.equal(parts[2], 'P2');
    assert.equal(parts[3], '[[is:B|waves|]]');
    assert.equal(parts[4], 'P3');
    assert.equal(parts[5], '[[is:A|sits|end]]');
});

test('strip(splice(text, x)) returns the original for normally spaced text', () => {
    const text = 'P1\n\nP2\n\nP3\n\nP4';
    const inserts = [
        { after: 0, name: 'A', action: 'acts', line: 'talks' },
        { after: 2, name: 'B', action: 'moves', line: '' },
        { after: 4, name: 'A', action: '', line: 'last' },
    ];
    assert.equal(strip(splice(text, inserts)), text);
});

test('strip removes tags and surrounding blank lines', () => {
    assert.equal(strip('A\n\n[[is:X|act|line]]\n\nB'), 'A\n\nB');
});
