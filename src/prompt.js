/**
 * Prompt building for the inner pass (generateRaw has no chat context, so
 * everything it needs — rules, roster, card fields, persona, state, modes,
 * recent messages, numbered paragraphs — is assembled here).
 */

import { stateSummary } from './state.js';

export const INNER_PASS_SCHEMA = {
    type: 'object',
    properties: {
        inserts: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    after: { type: 'integer', minimum: 0 },
                    name: { type: 'string' },
                    action: { type: 'string' },
                    line: { type: 'string' },
                },
                required: ['after', 'name', 'action', 'line'],
            },
        },
        updates: { type: 'object' },
        events: { type: 'array', items: { type: 'string' } },
    },
    required: ['inserts', 'updates', 'events'],
};

export function numberedParagraphs(paragraphs = []) {
    return paragraphs.map((para, index) => `[${index + 1}] ${para}`).join('\n\n');
}

export function recentMessages(chat = [], beforeIndex = Number.MAX_SAFE_INTEGER, count = 6) {
    return (chat || [])
        .slice(0, beforeIndex)
        .filter(m => m && !m.is_system && typeof m.mes === 'string' && m.mes.trim())
        .slice(-Math.max(0, count))
        .map(m => `${m.is_user ? (m.name || 'User') : (m.name || 'Character')}: ${String(m.mes).replace(/\[\[is:[^\]]*\]\]/g, '').trim().slice(0, 500)}`);
}

/**
 * @returns {{systemPrompt: string, prompt: string}}
 */
export function buildInnerRequest({
    rules = '', roster = [], cardFields = {}, persona = {}, snapshot = {},
    plan = [], insertsPerReply = 4, paragraphs = [], history = [], userName = 'User', cardNames = [],
} = {}) {
    const enabledRoster = (roster || []).filter(r => r && r.enabled !== false && r.name);
    const planLines = (plan || []).map(p => `- ${p.name}: ${p.mode}`).join('\n') || '- (no inner selves active)';
    const systemPrompt = [
        '[Inner Selves · inner pass]',
        rules,
        '',
        'You are the director of the inner selves. You receive the finished physical reply split into numbered paragraphs.',
        'Insert short inner-self beats BETWEEN paragraphs (or before the first with after 0, or after the last with after = paragraph count).',
        `At most ${insertsPerReply} inserts total. Only the characters below may appear, and only those told to speak may have a "line" (others get action-only inserts or none).`,
        'Inner selves only speak telepathically to their counterpart, can float/fly/pass through objects/change outfits, never touch the physical world, and {{user}} never sees or hears them.',
        'Never write dialogue, actions or feelings for {{user}}, and never rewrite the reply paragraph — only add inserts.',
        '',
        `Characters in play: ${cardNames.join(', ') || '(none)'}`,
        'Roster (JSON):',
        JSON.stringify(enabledRoster.map(r => ({ name: r.name, voice: r.voice || '', traits: r.traits || '', color: r.color || '' }))),
        '',
        'Character card fields:',
        `Name: ${cardFields.name || ''}`,
        `Description: ${String(cardFields.description || '').slice(0, 1200)}`,
        `Personality: ${String(cardFields.personality || '').slice(0, 500)}`,
        `Scenario: ${String(cardFields.scenario || '').slice(0, 500)}`,
        '',
        `User: ${userName} (has no inner self; never perceives inner selves)`,
        `Persona description: ${String(persona.description || '').slice(0, 400)}`,
        '',
        'Current inner-self state:',
        stateSummary(snapshot, enabledRoster),
        '',
        'Director modes for this turn:',
        planLines,
        '',
        'Recent chat:',
        ...(history.length ? history.map(line => `- ${line}`) : ['- (none)']),
        '',
        'New reply, numbered paragraphs:',
        numberedParagraphs(paragraphs),
    ].join('\n');

    const prompt = [
        'Return ONLY a JSON object, no markdown fence, no commentary:',
        '{"inserts":[{"after":<paragraph number 0..' + paragraphs.length + '>,"name":"<roster name>","action":"<what the inner self is doing>","line":"<telepathic line, may be empty>"}],'
        + '"updates":{"<roster name>":{"location":"","outfit":"","activity":"","mood":"","jealousy":0,"frustration":0,"takeover":0,"memory":"","topic":""}},"events":["flirting"|"rival"|"awkward_silence"|"missed_chance"]}',
        'Rules for the JSON: use names exactly as in the roster; "after" is a paragraph index (0 = before the first paragraph); keep action and line short; update mood/outfit/location/activity and one optional memory/topic per self; meters jealousy/frustration move by at most 1 (0..5); takeover stays 0 unless the story allowed a step; events lists any of flirting, rival, awkward_silence, missed_chance.',
    ].join('\n');

    return { systemPrompt, prompt };
}

/** Prompt for "Scan card": ask the model where the roster characters are. */
export function buildScanPrompt({ cardFields = {}, cardNames = [], userName = 'User' } = {}) {
    const systemPrompt = [
        'You list the characters that appear in this SillyTavern character card.',
        'Return ONLY JSON: {"characters":[{"name":"...","voice":"...","traits":"..."}]}',
        'Only named characters that can speak and act. Never include {{user}} or the persona. If the card has no other named characters, return the main character only.',
        'voice: 2-5 words on how they talk. traits: 2-4 words on personality.',
    ].join('\n');
    const prompt = [
        `Card name field: ${cardFields.name || ''}`,
        `Also shown in SillyTavern: ${(cardNames || []).join(', ')}`,
        `Persona/user name (never include): ${userName}`,
        `Description:\n${String(cardFields.description || '').slice(0, 1800)}`,
        `Personality:\n${String(cardFields.personality || '').slice(0, 600)}`,
        `Scenario:\n${String(cardFields.scenario || '').slice(0, 400)}`,
        `First message:\n${String(cardFields.firstMes || '').slice(0, 400)}`,
        'Return the JSON now.',
    ].join('\n');
    return { systemPrompt, prompt };
}
