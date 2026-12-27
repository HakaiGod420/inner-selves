/**
 * Renders stored inner-self beats ([[is:Name|action|line]]) into HTML.
 */

const DEFAULT_COLOR = '#e0aaff';
const EXTRA_COLORS = ['#ffb3c7', '#a8f0d4', '#ffd59a'];

export function colorFor(name, roster = []) {
    const found = roster.find(r => r.name === name)?.color;
    if (/^#[0-9a-f]{6}$/i.test(found || '')) {
        return found;
    }
    const index = Math.max(0, roster.findIndex(r => r.name === name));
    return EXTRA_COLORS[(index + 2) % EXTRA_COLORS.length] || DEFAULT_COLOR;
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function render(text, roster) {
    const list = Array.isArray(roster) ? roster : [];
    return String(text ?? '').replace(/\[\[is:([^|\]]+)\|([^|\]]*)\|([^\]]*)\]\]/g, (_, name, action, line) => {
        const color = list.find(r => r && r.name === name)?.color;
        const safe = /^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_COLOR;
        return `<span class="is-beat" style="color:${safe}">`
            + (action ? `<span class="is-action">Inner ${esc(name)} ${esc(action)}</span>` : '')
            + (line ? `<span class="is-line"><b>Inner ${esc(name)}:</b> “${esc(line)}”</span>` : '')
            + `</span>`;
    });
}
