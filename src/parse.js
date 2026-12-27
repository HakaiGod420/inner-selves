/**
 * Defensive reading of the inner-pass JSON reply.
 */

const clean = s => String(s ?? '').replace(/[\[\]|<>\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^["“]+|["”]+$/g, '');

export function parsePass(raw, names, maxInserts = 4) {
    const text = String(raw ?? '');
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    const data = JSON.parse(text.slice(start, end + 1));
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('Inner pass did not return an object');
    }
    const inserts = (Array.isArray(data.inserts) ? data.inserts : [])
        .filter(i => i && names.includes(i.name))
        .map(i => ({ after: Math.max(0, Math.round(Number(i.after) || 0)), name: i.name, action: clean(i.action), line: clean(i.line) }))
        .filter(i => i.action || i.line)
        .slice(0, Math.max(0, maxInserts));
    return { inserts, updates: data.updates && typeof data.updates === 'object' ? data.updates : {}, events: Array.isArray(data.events) ? data.events.map(String) : [] };
}

export function extractJsonObject(raw) {
    const text = String(raw ?? '');
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) {
        return null;
    }
    try {
        const data = JSON.parse(text.slice(start, end + 1));
        return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
    } catch (error) {
        return null;
    }
}
