import { getContext, renderExtensionTemplateAsync } from '../../../extensions.js';
import { paragraphs, splice, strip } from './src/splice.js';
import { parsePass } from './src/parse.js';
import { render } from './src/render.js';
import { runDirector, speakerNames, MAX_INSERTS, SPEAK_THRESHOLD } from './src/director.js';
import { snapshotBefore, buildSnapshot, normalizeSnapshot, stateSummary, SNAPSHOT_VERSION } from './src/state.js';
import { buildInnerRequest, buildScanPrompt, INNER_PASS_SCHEMA, recentMessages } from './src/prompt.js';

const EXTENSION = (() => {
    try {
        const match = /\/scripts\/extensions\/(.+?)\/?$/.exec(new URL('.', import.meta.url).pathname);
        return match ? decodeURIComponent(match[1]) : 'third-party/Inner-Selves';
    } catch (error) {
        return 'third-party/Inner-Selves';
    }
})();
const MODULE = 'inner_selves';
const TAG_RE = /\[\[is:[^\]]*\]\]/;

const DEFAULTS = {
    enabled: true,
    veil: true,
    insertsPerReply: MAX_INSERTS,
    speakThreshold: SPEAK_THRESHOLD,
    takeover: false,
    timeoutSec: 45,
    rules: '',
};

const PALETTE = ['#e0aaff', '#ffb3c7', '#a8f0d4', '#ffd59a', '#9ad8ff', '#f7a8e0'];

let settings = null;
let defaultRules = '';
let passCounter = 0;
let veilTimer = null;
let veilDeadline = 0;
let activePass = null;
let loaderEl = null;
let settingsContainer = null;
let hooked = false;

/* ------------------------------------------------------------------ helpers */

function ctx() {
    return getContext();
}

function num(value, min, max, fallback) {
    const n = Math.round(Number(value));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function loadSettings() {
    const context = ctx();
    const store = context.extensionSettings || {};
    if (!store[MODULE] || typeof store[MODULE] !== 'object') {
        store[MODULE] = {};
    }
    const raw = store[MODULE];
    settings = {
        enabled: raw.enabled !== false,
        veil: raw.veil !== false,
        insertsPerReply: num(raw.insertsPerReply, 1, 8, DEFAULTS.insertsPerReply),
        speakThreshold: num(raw.speakThreshold, 1, 10, DEFAULTS.speakThreshold),
        takeover: Boolean(raw.takeover),
        timeoutSec: num(raw.timeoutSec, 5, 180, DEFAULTS.timeoutSec),
        rules: typeof raw.rules === 'string' && raw.rules.trim() ? raw.rules : '',
    };
    store[MODULE] = { ...settings };
    return settings;
}

function saveSettings() {
    const context = ctx();
    context.extensionSettings[MODULE] = { ...settings };
    context.saveSettingsDebounced?.();
}

function rulesText() {
    return settings?.rules?.trim() ? settings.rules : defaultRules;
}

/* ------------------------------------------------------------------ roster */

function chatMeta(create = false) {
    const context = ctx();
    const meta = context.chatMetadata;
    if (!meta || typeof meta !== 'object') {
        return null;
    }
    if (!meta[MODULE] || typeof meta[MODULE] !== 'object') {
        if (!create) {
            return null;
        }
        meta[MODULE] = { roster: [] };
    }
    if (!Array.isArray(meta[MODULE].roster)) {
        meta[MODULE].roster = [];
    }
    return meta[MODULE];
}

function defaultRoster() {
    const context = ctx();
    const name = String(context.name2 || context.characters?.[context.characterId]?.name || '').trim();
    if (!name) {
        return [];
    }
    return [{ name, card: context.characters?.[context.characterId]?.avatar || '', voice: '', traits: '', color: PALETTE[0], enabled: true }];
}

function getRoster() {
    if (!settings?.enabled) {
        return [];
    }
    const meta = chatMeta(false);
    const roster = meta && Array.isArray(meta.roster) && meta.roster.length ? meta.roster : defaultRoster();
    const persona = String(ctx().name1 || '').trim().toLowerCase();
    return roster.filter(r => r && r.name && r.enabled !== false && String(r.name).trim().toLowerCase() !== persona);
}

function saveRoster(roster) {
    const meta = chatMeta(true);
    if (meta) {
        meta.roster = roster;
        ctx().saveMetadataDebounced?.();
    }
}

/* ---------------------------------------------------------------- the veil */

function ensureLoader() {
    if (loaderEl) {
        return loaderEl;
    }
    const host = document.getElementById('send_form') || document.getElementById('chat');
    if (!host || !host.parentElement) {
        return null;
    }
    loaderEl = document.createElement('div');
    loaderEl.id = 'is-loader';
    loaderEl.setAttribute('role', 'status');
    loaderEl.innerHTML = '<span class="is-orbs" aria-hidden="true"><i></i><i></i></span>'
        + '<span class="is-status">Writing the scene</span>'
        + '<button type="button" class="menu_button">Show now</button>';
    loaderEl.querySelector('button')?.addEventListener('click', () => veilDown());
    host.parentElement.insertBefore(loaderEl, host);
    return loaderEl;
}

function setStatus(text) {
    ensureLoader()?.querySelector('.is-status')?.replaceChildren(document.createTextNode(text));
}

function veilUp(text = 'Writing the scene') {
    if (!settings?.veil) {
        return;
    }
    ensureLoader();
    setStatus(text);
    document.body.classList.add('is-veiled');
    clearTimeout(veilTimer);
    veilDeadline = Date.now() + settings.timeoutSec * 1000;
    veilTimer = setTimeout(() => {
        if (activePass) {
            activePass.cancelled = true;
            activePass = null;
        }
        veilDown();
    }, settings.timeoutSec * 1000);
}

function veilDown() {
    clearTimeout(veilTimer);
    veilTimer = null;
    veilDeadline = 0;
    document.body.classList.remove('is-veiled');
}

function veiled() {
    return document.body.classList.contains('is-veiled');
}

/* ------------------------------------------------------------- interceptor */

function escapeText(text) {
    return String(text ?? '').replace(TAG_RE, '').replace(/\n{3,}/g, '\n\n').trim();
}

window.innerSelvesInterceptor = async function innerSelvesInterceptor(chat, _contextSize, _abort, type) {
    try {
        loadSettings();
        if (!settings.enabled || !Array.isArray(chat) || !chat.length) {
            return;
        }
        if (type && !['normal', ''].includes(String(type))) {
            return;
        }
        const roster = getRoster();
        if (!roster.length) {
            return;
        }
        const context = ctx();
        const meta = chatMeta(false);
        const last = chat[chat.length - 1];
        const snapshot = meta && meta.lastSnapshot ? normalizeSnapshot(meta.lastSnapshot) : null;
        const summary = snapshot ? stateSummary(snapshot, roster) : '';
        for (const message of chat) {
            if (typeof message?.content === 'string') {
                message.content = escapeText(message.content);
            }
        }
        if (summary) {
            const note = { role: 'system', content: '[Inner Selves · private continuity — not visible to the user]\n' + summary };
            const firstNonSystem = chat.findIndex(m => m.role !== 'system');
            chat.splice(Math.max(0, firstNonSystem), 0, note);
        }
    } catch (error) {
        console.error('[Inner Selves] Interceptor failed', error);
    }
};

function rememberSnapshotForPrompt(snapshot) {
    const meta = chatMeta(true);
    if (meta) {
        meta.lastSnapshot = snapshot ? normalizeSnapshot(snapshot) : null;
    }
}

/* ----------------------------------------------------------------- renderer */

function installRenderer() {
    if (hooked) {
        return;
    }
    if (typeof ctx().messageFormatter?.addHook !== 'function') {
        console.warn('[Inner Selves] messageFormatter.addHook is missing in this SillyTavern build.');
        return;
    }
    ctx().messageFormatter.addHook((mes, ...rest) => {
        try {
            return render(mes, getRoster());
        } catch (error) {
            console.error('[Inner Selves] inner-beat render failed; showing plain text', error);
            return Array.isArray(mes) ? mes : String(mes ?? '');
        }
    }, { stage: 'afterRegex', order: 60 });
    hooked = true;
}

/* --------------------------------------------------------------- inner pass */

function isEligibleMessage(message, index) {
    if (!message || message.is_user || message.is_system) {
        return false;
    }
    if (typeof message.mes !== 'string' || !message.mes.trim()) {
        return false;
    }
    if (TAG_RE.test(message.mes)) {
        return false;
    }
    if (index === 0 || message.is_greeting) {
        return false;
    }
    return true;
}

function splitTags(text) {
    return String(text ?? '').split(TAG_RE).join('').trim();
}

async function runInnerPass(messageId, { manual = false } = {}) {
    const context = ctx();
    loadSettings();
    if (!settings.enabled) {
        veilDown();
        return;
    }
    const chat = context.chat || [];
    const message = chat[messageId];
    if (!isEligibleMessage(message, messageId)) {
        veilDown();
        return;
    }
    const roster = getRoster();
    if (!roster.length) {
        veilDown();
        return;
    }

    const token = ++passCounter;
    const chatId = context.getCurrentChatId?.() ?? context.chatId;
    const swipeId = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;
    const originalText = message.mes;
    const pass = { token, chatId, message, swipeId, cancelled: false };
    activePass = pass;
    if (settings.veil) {
        veilUp('Inner selves are reacting');
    }

    try {
        const snapshot = snapshotBefore(chat, messageId);
        rememberSnapshotForPrompt(snapshot);
        const plan = runDirector(roster, snapshot, { threshold: settings.speakThreshold });
        const speakers = new Set(speakerNames(plan));
        const paras = paragraphs(originalText);
        const cardFields = context.getCharacterCardFields?.() || {};
        const userName = context.name1 || 'User';
        const persona = { name: userName, description: cardFields.persona || context.powerUserSettings?.persona_description || '' };
        const request = buildInnerRequest({
            rules: rulesText(),
            roster,
            cardFields,
            persona,
            snapshot,
            plan,
            insertsPerReply: settings.insertsPerReply,
            paragraphs: paras,
            history: recentMessages(chat, messageId, 6),
            userName,
            cardNames: roster.map(r => r.name),
        });

        let raw = await context.generateRaw({
            systemPrompt: request.systemPrompt,
            prompt: request.prompt,
            jsonSchema: INNER_PASS_SCHEMA,
        });
        let parsed;
        try {
            parsed = parsePass(raw, roster.map(r => r.name), settings.insertsPerReply);
        } catch (error) {
            parsed = null;
        }
        if (!parsed) {
            const retry = await context.generateRaw({
                systemPrompt: request.systemPrompt,
                prompt: `${request.prompt}\n\nYour previous answer was not valid JSON. Reply with ONLY the JSON object, no prose, no code fences.`,
                jsonSchema: INNER_PASS_SCHEMA,
            });
            parsed = parsePass(retry, roster.map(r => r.name), settings.insertsPerReply);
        }

        // Guards: chat, message, swipe must be unchanged and the pass not timed out.
        const stillThere = (ctx().getCurrentChatId?.() ?? ctx().chatId) === chatId
            && (ctx().chat || [])[messageId] === message
            && message.mes === originalText
            && (Number.isInteger(message.swipe_id) ? message.swipe_id : 0) === swipeId;
        if (pass.cancelled || token !== passCounter || !stillThere) {
            veilDown();
            return;
        }

        // Only planned speakers may carry a line; others keep actions only.
        const inserts = parsed.inserts
            .map(i => (speakers.has(i.name) ? i : { ...i, line: '' }))
            .filter(i => i.action || i.line);

        let nextText = originalText;
        if (inserts.length) {
            nextText = splice(originalText, inserts);
        }
        const nextSnapshot = buildSnapshot(snapshot, {
            updates: parsed.updates,
            beats: inserts,
            roster,
            takeoverAllowed: settings.takeover && parsed.events.some(e => /takeover/i.test(e)),
        });

        message.mes = nextText;
        if (Array.isArray(message.swipes) && message.swipes[swipeId] !== undefined) {
            message.swipes[swipeId] = nextText;
        }
        if (!message.extra || typeof message.extra !== 'object') {
            message.extra = {};
        }
        message.extra[MODULE] = nextSnapshot;
        if (message.swipe_info?.[swipeId]) {
            if (!message.swipe_info[swipeId].extra || typeof message.swipe_info[swipeId].extra !== 'object') {
                message.swipe_info[swipeId].extra = {};
            }
            message.swipe_info[swipeId].extra[MODULE] = nextSnapshot;
        }
        rememberSnapshotForPrompt(nextSnapshot);
        context.updateMessageBlock?.(messageId, message);
        await context.saveChat?.();
        if (manual) {
            toastr?.success?.('Inner beats rewritten.', 'Inner Selves');
        }
    } catch (error) {
        console.error('[Inner Selves] Inner pass failed', error);
        if (manual) {
            toastr?.error?.(String(error?.message || error), 'Inner Selves');
        }
    } finally {
        if (token === passCounter) {
            activePass = null;
        }
        veilDown();
    }
}

/* ------------------------------------------------------------------ events */

function isNormalType(type) {
    return !type || String(type) === 'normal';
}

function onGenerationStarted(type, _params, dryRun) {
    loadSettings();
    if (!settings.enabled || dryRun || !isNormalType(type)) {
        return;
    }
    if (!getRoster().length) {
        return;
    }
    const chat = ctx().chat || [];
    const last = chat[chat.length - 1];
    if (last && (last.is_user || last.is_system)) {
        const messageId = chat.length;
        veilUp('Writing the scene');
        pendingMessageId = messageId;
    }
}

let pendingMessageId = null;

function onMessageRendered(messageId, type) {
    loadSettings();
    if (!settings.enabled || !isNormalType(type)) {
        veilDown();
        return;
    }
    if (pendingMessageId !== null && Number(messageId) !== Number(pendingMessageId)) {
        return;
    }
    pendingMessageId = null;
    const chat = ctx().chat || [];
    if (Number(messageId) !== chat.length - 1) {
        veilDown();
        return;
    }
    runInnerPass(Number(messageId));
}

function onGenerationStopped() {
    pendingMessageId = null;
    if (activePass) {
        activePass.cancelled = true;
    }
    veilDown();
}

function onChatChanged() {
    passCounter += 1;
    pendingMessageId = null;
    if (activePass) {
        activePass.cancelled = true;
        activePass = null;
    }
    veilDown();
    renderRosterEditor();
    refreshSettingsUi();
}

/* -------------------------------------------------------------- settings ui */

function refreshSettingsUi() {
    if (!settingsContainer) {
        return;
    }
    loadSettings();
    const set = (id, value) => {
        const el = settingsContainer.querySelector(id);
        if (el) el.checked = Boolean(value);
    };
    const val = (id, v) => {
        const el = settingsContainer.querySelector(id);
        if (el) el.value = String(v);
    };
    set('#is-enabled', settings.enabled);
    set('#is-veil', settings.veil);
    val('#is-inserts', settings.insertsPerReply);
    val('#is-threshold', settings.speakThreshold);
    set('#is-takeover', settings.takeover);
    val('#is-timeout', settings.timeoutSec);
    const rules = settingsContainer.querySelector('#is-rules');
    if (rules && document.activeElement !== rules) {
        rules.value = rulesText();
    }
    renderRosterEditor();
}

function rosterDraft() {
    const meta = chatMeta(true);
    if (!meta.roster.length) {
        meta.roster = defaultRoster();
    }
    return meta.roster;
}

function renderRosterEditor() {
    if (!settingsContainer) {
        return;
    }
    const host = settingsContainer.querySelector('#is-roster');
    if (!host) {
        return;
    }
    const roster = rosterDraft();
    host.replaceChildren();
    roster.forEach((entry, index) => {
        const row = document.createElement('div');
        row.className = 'is-roster-row';
        row.innerHTML = '<input type="text" class="text_pole is-r-name" placeholder="Name" maxlength="40">'
            + '<input type="color" class="is-r-color">'
            + '<input type="text" class="text_pole is-r-voice" placeholder="Voice" maxlength="60">'
            + '<input type="text" class="text_pole is-r-traits" placeholder="Traits" maxlength="80">'
            + '<label class="is-r-en"><input type="checkbox"> on</label>'
            + '<button type="button" class="menu_button is-remove">Remove</button>';
        row.querySelector('.is-r-name').value = entry.name || '';
        row.querySelector('.is-r-color').value = /^#[0-9a-f]{6}$/i.test(entry.color || '') ? entry.color : PALETTE[index % PALETTE.length];
        row.querySelector('.is-r-voice').value = entry.voice || '';
        row.querySelector('.is-r-traits').value = entry.traits || '';
        row.querySelector('.is-r-en input').checked = entry.enabled !== false;
        const write = () => {
            const draft = rosterDraft();
            draft[index] = {
                ...draft[index],
                name: row.querySelector('.is-r-name').value.trim(),
                color: row.querySelector('.is-r-color').value,
                voice: row.querySelector('.is-r-voice').value.trim(),
                traits: row.querySelector('.is-r-traits').value.trim(),
                enabled: row.querySelector('.is-r-en input').checked,
            };
            saveRoster(draft);
        };
        row.querySelectorAll('input').forEach(input => input.addEventListener('change', write));
        row.querySelector('.is-remove').addEventListener('click', () => {
            const draft = rosterDraft();
            draft.splice(index, 1);
            saveRoster(draft);
            renderRosterEditor();
        });
        host.append(row);
    });
}

async function scanCard() {
    const context = ctx();
    const cardFields = context.getCharacterCardFields?.() || {};
    const cardNames = (context.characters?.[context.characterId]?.name ? [context.characters[context.characterId].name] : []);
    const { systemPrompt, prompt } = buildScanPrompt({ cardFields, cardNames, userName: context.name1 || 'User' });
    try {
        toastr?.info?.('Scanning the character card…', 'Inner Selves');
        const raw = await context.generateRaw({ systemPrompt, prompt });
        const text = String(raw ?? '');
        const data = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
        const list = Array.isArray(data?.characters) ? data.characters : [];
        const persona = String(context.name1 || '').trim().toLowerCase();
        const old = rosterDraft();
        const seen = new Set();
        const next = [];
        for (const item of list) {
            const name = String(item?.name || '').trim().slice(0, 40);
            if (!name || name.toLowerCase() === persona || seen.has(name.toLowerCase())) {
                continue;
            }
            seen.add(name.toLowerCase());
            const prev = old.find(o => String(o.name).toLowerCase() === name.toLowerCase());
            next.push({
                name,
                card: context.characters?.[context.characterId]?.avatar || '',
                voice: String(item?.voice || prev?.voice || '').slice(0, 60),
                traits: String(item?.traits || prev?.traits || '').slice(0, 80),
                color: prev?.color || PALETTE[next.length % PALETTE.length],
                enabled: true,
            });
        }
        if (!next.length) {
            next.push(...defaultRoster());
        }
        saveRoster(next);
        renderRosterEditor();
        toastr?.success?.(`Roster: ${next.map(n => n.name).join(', ')}`, 'Inner Selves');
    } catch (error) {
        console.error('[Inner Selves] Scan card failed', error);
        toastr?.error?.('Could not read characters from the card.', 'Inner Selves');
    }
}

async function rewriteLast() {
    const chat = ctx().chat || [];
    for (let index = chat.length - 1; index >= 0; index -= 1) {
        const message = chat[index];
        if (message && !message.is_user && !message.is_system && TAG_RE.test(String(message.mes || ''))) {
            loadSettings();
            if (settings.veil) veilUp('Inner selves are reacting');
            const cleanText = strip(message.mes);
            message.mes = cleanText;
            const swipeId = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;
            if (Array.isArray(message.swipes) && message.swipes[swipeId] !== undefined) {
                message.swipes[swipeId] = cleanText;
            }
            if (message.extra && typeof message.extra === 'object') {
                delete message.extra[MODULE];
            }
            if (message.swipe_info?.[swipeId]?.extra) {
                delete message.swipe_info[swipeId].extra[MODULE];
            }
            ctx().updateMessageBlock?.(index, message);
            await ctx().saveChat?.();
            // Re-run from the snapshot that came before this message.
            const prev = snapshotBefore(chat, index);
            rememberSnapshotForPrompt(prev);
            await runInnerPass(index, { manual: true });
            return;
        }
    }
    toastr?.info?.('No woven reply to rewrite.', 'Inner Selves');
}

function bindSettingsUi() {
    const host = document.getElementById('extensions_settings') || document.getElementById('extensions_settings2');
    if (!host) {
        return;
    }
    settingsContainer = host;
    const bindCheck = (id, key) => settingsContainer.querySelector(id)?.addEventListener('change', event => {
        settings[key] = event.target.checked;
        saveSettings();
    });
    const bindNumber = (id, key, min, max, fallback) => settingsContainer.querySelector(id)?.addEventListener('change', event => {
        settings[key] = num(event.target.value, min, max, fallback);
        event.target.value = String(settings[key]);
        saveSettings();
    });
    settingsContainer.querySelector('#is-enabled')?.addEventListener('change', () => {
        loadSettings();
        refreshSettingsUi();
    });
    bindCheck('#is-enabled', 'enabled');
    bindCheck('#is-veil', 'veil');
    bindCheck('#is-takeover', 'takeover');
    bindNumber('#is-inserts', 'insertsPerReply', 1, 8, DEFAULTS.insertsPerReply);
    bindNumber('#is-threshold', 'speakThreshold', 1, 10, DEFAULTS.speakThreshold);
    bindNumber('#is-timeout', 'timeoutSec', 5, 180, DEFAULTS.timeoutSec);
    settingsContainer.querySelector('#is-add')?.addEventListener('click', () => {
        const draft = rosterDraft();
        draft.push({ name: '', card: '', voice: '', traits: '', color: PALETTE[draft.length % PALETTE.length], enabled: true });
        saveRoster(draft);
        renderRosterEditor();
    });
    settingsContainer.querySelector('#is-scan')?.addEventListener('click', scanCard);
    settingsContainer.querySelector('#is-rewrite')?.addEventListener('click', rewriteLast);
    settingsContainer.querySelector('#is-rules')?.addEventListener('change', event => {
        settings.rules = event.target.value.trim();
        saveSettings();
    });
    settingsContainer.querySelector('#is-rules-reset')?.addEventListener('click', () => {
        settings.rules = '';
        saveSettings();
        refreshSettingsUi();
    });
    refreshSettingsUi();
}

/* -------------------------------------------------------------------- boot */

async function loadDefaultRules() {
    try {
        const response = await fetch(`/scripts/extensions/${EXTENSION}/rules.md`);
        defaultRules = response.ok ? (await response.text()).trim() : '';
    } catch (error) {
        console.warn('[Inner Selves] rules.md not loaded', error);
    }
}

jQuery(async () => {
    try {
        loadSettings();
        await loadDefaultRules();
        try {
            const html = await renderExtensionTemplateAsync(EXTENSION, 'settings');
            const wrapper = document.createElement('div');
            wrapper.innerHTML = html.trim();
            const drawer = wrapper.firstElementChild;
            if (drawer) {
                document.getElementById('extensions_settings')?.append(drawer);
            }
            bindSettingsUi();
        } catch (error) {
            console.error('[Inner Selves] settings drawer failed to render', error);
            toastr?.error?.('Inner Selves: settings drawer failed to render — see the browser console.', 'Inner Selves');
        }
        installRenderer();
        ensureLoader();
        const context = ctx();
        const events = context.eventSource;
        const types = context.event_types;
        events.on(types.GENERATION_STARTED, onGenerationStarted);
        events.on(types.GENERATION_STOPPED, onGenerationStopped);
        events.on(types.CHARACTER_MESSAGE_RENDERED, onMessageRendered);
        events.on(types.CHAT_CHANGED, onChatChanged);
        events.on(types.CHAT_LOADED, onChatChanged);
        console.log('[Inner Selves] ready');
    } catch (error) {
        console.error('[Inner Selves] boot failed', error);
    }
});
