/**
 * Snapshot state: current inner-self state is the newest snapshot in chat
 * before the message being processed, so delete/swipe/regenerate roll back.
 */

export const SNAPSHOT_VERSION = 1;
export const MEMORY_CAP = 20;
export const TOPIC_CAP = 5;
export const METER_MAX = 5;
export const TAKEOVER_MAX = 3;

export const METERS = ['jealousy', 'frustration'];

const clampInt = (value, min, max, fallback = 0) => {
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
};

const shortText = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);

export function emptySelf() {
    return { location: '', outfit: '', activity: '', mood: '', urge: 0, jealousy: 0, frustration: 0, takeover: 0, memories: [], recentTopics: [] };
}

export function emptySnapshot() {
    return { version: SNAPSHOT_VERSION, selves: {}, relations: {}, pending: [] };
}

export function normalizeSelf(raw) {
    const base = emptySelf();
    if (!raw || typeof raw !== 'object') {
        return base;
    }
    return {
        location: shortText(raw.location, 60),
        outfit: shortText(raw.outfit, 80),
        activity: shortText(raw.activity, 80),
        mood: shortText(raw.mood, 40),
        urge: clampInt(raw.urge, 0, 99),
        jealousy: clampInt(raw.jealousy, 0, METER_MAX),
        frustration: clampInt(raw.frustration, 0, METER_MAX),
        takeover: clampInt(raw.takeover, 0, TAKEOVER_MAX),
        memories: (Array.isArray(raw.memories) ? raw.memories : []).map(m => shortText(m, 240)).filter(Boolean).slice(-MEMORY_CAP),
        recentTopics: (Array.isArray(raw.recentTopics) ? raw.recentTopics : []).map(t => shortText(t, 80)).filter(Boolean).slice(-TOPIC_CAP),
    };
}

export function normalizeSnapshot(raw) {
    const base = emptySnapshot();
    if (!raw || typeof raw !== 'object' || raw.version !== SNAPSHOT_VERSION) {
        return base;
    }
    const selves = {};
    for (const [name, value] of Object.entries(raw.selves && typeof raw.selves === 'object' ? raw.selves : {})) {
        selves[name] = normalizeSelf(value);
    }
    return {
        version: SNAPSHOT_VERSION,
        selves,
        relations: raw.relations && typeof raw.relations === 'object' ? raw.relations : {},
        pending: (Array.isArray(raw.pending) ? raw.pending : []).map(p => shortText(p, 240)).filter(Boolean).slice(-8),
    };
}

export function cloneSnapshot(snapshot) {
    return JSON.parse(JSON.stringify(normalizeSnapshot(snapshot)));
}

/**
 * Newest snapshot in chat at an index strictly before `beforeIndex`,
 * or an empty snapshot when there is none.
 */
export function snapshotBefore(chat, beforeIndex) {
    const list = Array.isArray(chat) ? chat : [];
    for (let index = Math.min(beforeIndex, list.length) - 1; index >= 0; index -= 1) {
        const snap = list[index]?.extra?.inner_selves;
        if (snap && typeof snap === 'object' && snap.version === SNAPSHOT_VERSION) {
            return normalizeSnapshot(snap);
        }
    }
    return emptySnapshot();
}

/** Meters move at most 1 per turn and stay within their range. */
export function stepMeter(current, target, max = METER_MAX) {
    const now = clampInt(current, 0, max);
    const want = clampInt(target, 0, max);
    return Math.max(0, Math.min(max, now + Math.sign(want - now) * Math.min(1, Math.abs(want - now))));
}

export function stepTakeover(current, allowed) {
    const now = clampInt(current, 0, TAKEOVER_MAX);
    if (!allowed) {
        return Math.max(0, now - 1);
    }
    return Math.min(TAKEOVER_MAX, now + 1);
}

const PICK_FIELDS = ['location', 'outfit', 'activity', 'mood'];

/**
 * Applies validated per-self updates (location/outfit/activity/mood/memory/topic)
 * onto a copy of `snapshot`, respecting roster + meter/takeover limits.
 */
export function applyUpdates(snapshot, updates, roster = [], { takeoverAllowed = false } = {}) {
    const next = cloneSnapshot(snapshot);
    const known = new Set((roster || []).filter(r => r && r.enabled !== false).map(r => r.name));
    for (const [name, update] of Object.entries(updates && typeof updates === 'object' ? updates : {})) {
        if (!known.has(name) || !update || typeof update !== 'object') {
            continue;
        }
        const self = next.selves[name] ? normalizeSelf(next.selves[name]) : emptySelf();
        for (const field of PICK_FIELDS) {
            if (typeof update[field] === 'string' && update[field].trim()) {
                self[field] = shortText(update[field], field === 'mood' ? 40 : field === 'location' ? 60 : 80);
            }
        }
        if (update.jealousy !== undefined) self.jealousy = stepMeter(self.jealousy, update.jealousy);
        if (update.frustration !== undefined) self.frustration = stepMeter(self.frustration, update.frustration);
        if (update.takeover !== undefined) self.takeover = stepTakeover(self.takeover, takeoverAllowed && Number(update.takeover) > 0);
        const memory = shortText(update.memory, 240);
        if (memory) {
            self.memories = [...self.memories, memory].slice(-MEMORY_CAP);
        }
        const topic = shortText(update.topic, 80);
        if (topic) {
            self.recentTopics = [...self.recentTopics.filter(t => t !== topic), topic].slice(-TOPIC_CAP);
        }
        next.selves[name] = self;
    }
    return next;
}

/** Builds the snapshot saved on a message: validated updates + pending beats for the next turn. */
export function buildSnapshot(previous, { updates = {}, beats = [], roster = [], takeoverAllowed = false } = {}) {
    const next = applyUpdates(previous, updates, roster, { takeoverAllowed });
    next.pending = (beats || []).map(b => shortText(typeof b === 'string' ? b : `${b.name}: ${b.action || ''} ${b.line || ''}`.trim(), 240)).filter(Boolean).slice(-8);
    return next;
}

/** Compact private state summary for the main model (never shown in chat). */
export function stateSummary(snapshot, roster = []) {
    const snap = normalizeSnapshot(snapshot);
    const lines = [];
    for (const entry of roster || []) {
        if (!entry || entry.enabled === false) continue;
        const s = snap.selves[entry.name] || emptySelf();
        const bits = [
            s.location && `at ${s.location}`,
            s.activity && `doing ${s.activity}`,
            s.outfit && `wearing ${s.outfit}`,
            s.mood && `mood ${s.mood}`,
            `urge ${s.urge}`, `jealousy ${s.jealousy}`, `frustration ${s.frustration}`, `takeover ${s.takeover}`,
        ].filter(Boolean);
        lines.push(`- ${entry.name}'s inner self: ${bits.join(', ')}.`);
    }
    if (snap.pending.length) {
        lines.push('Just before now (inner-self beats the character still feels):', ...snap.pending.map(p => `- ${p}`));
    }
    return lines.join('\n');
}
