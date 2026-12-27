/**
 * Paragraph-aware insertion of inner-self beats. Pure text in, pure text out.
 */

export function paragraphs(text) {
    const out = [];
    let fenced = false;
    for (const part of String(text ?? '').split(/\n{2,}/)) {
        if (fenced) out[out.length - 1] += '\n\n' + part;
        else out.push(part);
        if ((part.match(/```/g) || []).length % 2) fenced = !fenced;
    }
    return out;
}

export function splice(text, inserts) {
    const p = paragraphs(text);
    const tag = i => `[[is:${i.name}|${i.action}|${i.line}]]`;
    const at = n => inserts.filter(i => Math.min(Math.max(0, Number(i.after) || 0), p.length) === n).map(tag);
    return [...at(0), ...p.flatMap((para, n) => [para, ...at(n + 1)])].join('\n\n');
}

export const strip = text => String(text ?? '').replace(/\n*\[\[is:[^\]]*\]\]/g, '').trim();
