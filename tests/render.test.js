import test from 'node:test';
import assert from 'node:assert/strict';
import { render } from '../src/render.js';

test('render turns a tag into action/line HTML with the roster color', () => {
    const html = render('Prose [[is:Machi|floats upside down|You are staring again.]] end', [{ name: 'Machi', color: '#e0aaff' }]);
    assert.ok(html.includes('class="is-beat" style="color:#e0aaff"'));
    assert.ok(html.includes('Inner Machi floats upside down'));
    assert.ok(html.includes('<b>Inner Machi:</b> “You are staring again.”'));
    assert.ok(html.startsWith('Prose '));
    assert.ok(html.endsWith(' end'));
});

test('render rejects a bad color and falls back to the default', () => {
    const html = render('[[is:Machi|acts|line]]', [{ name: 'Machi', color: 'red; background:url(x)' }]);
    assert.ok(html.includes('color:#e0aaff'));
    assert.ok(!html.includes('background'));
});

test('render allows silent action or line-only beats', () => {
    const act = render('[[is:Machi|sits on the desk|]]', []);
    assert.ok(act.includes('is-action') && !act.includes('is-line'));
    const line = render('[[is:Machi||hello]]', []);
    assert.ok(!line.includes('is-action') && line.includes('is-line'));
});

test('render leaves normal text untouched', () => {
    assert.equal(render('Plain *markdown* text.', []), 'Plain *markdown* text.');
});
