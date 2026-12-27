/**
 * Director: decides in code who speaks / acts / observes / stays away this turn.
 * Randomness is injectable so tests are deterministic and meter steps stay bounded.
 */

export const SPEAK_THRESHOLD = 3;
export const MAX_SPEAKERS = 2;
export const MAX_INSERTS = 4;
export const URGENT_EVENTS = ['flirting', 'rival', 'awkward_silence', 'awkward silence', 'missed_chance', 'missed chance'];

const EVENTS_NEEDING_ONE = new Set(URGENT_EVENTS.map(e => e.toLowerCase()));

export function eventBoost(events = []) {
    const list = (Array.isArray(events) ? events : []).map(e => String(e || '').toLowerCase());
    return list.some(e => EVENTS_NEEDING_ONE.has(e)) ? 2 : 0;
}

/**
 * One self's turn: urge +1 (+2 for flirting/rival/awkward silence/missed chance),
 * speak when urge + random(0..2) reaches the threshold, else act / observe / away.
 */
export function directSelf(name, self = {}, { random = Math.random, threshold = SPEAK_THRESHOLD, events = [] } = {}) {
    const rnd = () => {
        const value = Number(random());
        return Number.isFinite(value) ? Math.max(0, Math.min(0.999999, value)) : 0;
    };
    const urge = Math.max(0, Math.round(Number(self.urge) || 0)) + 1 + eventBoost(events);
    const score = urge + rnd() * 2;
    if (score >= threshold) {
        return { name, mode: 'speak', urge: 0, score };
    }
    const roll = rnd();
    const mode = roll < 0.4 ? 'act' : roll < 0.8 ? 'observe' : 'away';
    return { name, mode, urge, score };
}

/**
 * Runs the director for the whole roster: at most `maxSpeakers` speak,
 * everyone else gets act/observe/away. Returns a per-name plan (insertion order
 * follows the roster).
 */
export function runDirector(roster = [], snapshot = {}, { random = Math.random, threshold = SPEAK_THRESHOLD, maxSpeakers = MAX_SPEAKERS, events = [] } = {}) {
    const active = (roster || []).filter(r => r && r.enabled !== false && r.name);
    const selves = snapshot?.selves && typeof snapshot.selves === 'object' ? snapshot.selves : {};
    const results = active.map(entry => directSelf(entry.name, selves[entry.name] || {}, { random, threshold, events }));

    const speakers = results
        .filter(r => r.mode === 'speak')
        .sort((a, b) => b.score - a.score);
    const chosen = new Set(speakers.slice(0, Math.max(0, maxSpeakers)).map(r => r.name));

    // Silenced speakers fall back to a non-speaking mode (keep their held urge).
    return results.map(r => {
        if (r.mode === 'speak' && !chosen.has(r.name)) {
            const roll = random();
            const mode = Number.isFinite(Number(roll)) && roll < 0.5 ? 'act' : 'observe';
            return { ...r, mode };
        }
        return r;
    });
}

export function speakerNames(plan = []) {
    return plan.filter(p => p.mode === 'speak').map(p => p.name);
}
