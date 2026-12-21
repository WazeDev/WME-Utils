// ==UserScript==
// @name         WME Utils - ShortcutManager
// @namespace    WazeDev
// @version      2026.12.17.001
// @description  Library to register, normalize, format, and sync WME SDK shortcuts.
// @author       WazeDev group
// @license      GNU GPLv3
// ==/UserScript==

/* global WazeWrap */

// eslint-disable-next-line no-unused-vars
const ShortcutManager = (() => {
    'use strict';

    const SHORTCUTS_DIALOG_ID = 'shortcuts-dialog';
    const DIALOG_CONTAINER_ID = 'wz-dialog-container';
    const SHORTCUT_GROUP_SELECTOR = 'section.shortcut-action-group';
    const SHORTCUT_ROW_SELECTOR = 'p.shortcut-action';
    const SHORTCUT_NAME_SELECTOR = '.shortcut-action-name';
    const UNBOUND_KBD_SELECTOR = 'kbd.no-shotcut, kbd.no-shortcut';
    const CLEAR_STYLE_ID = 'wme-utils-shortcuts-clear-style';
    const CLEAR_BUTTON_CLASS = 'wme-utils-shortcut-clear';
    const DEFAULT_ALERT_TITLE = 'WME Shortcuts';
    const COLLISION_ALERT_TIMEOUT_MS = 15000;
    const DEFAULT_LABELS = {
        clearButton: 'Clear shortcut',
        collisionMessage: 'Shortcut "{description}" ({keys}) is already in use and is now unset. Rebind it in Keyboard shortcuts.'
    };
    const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' };
    const CLEAR_BUTTON_CSS = `
${SHORTCUT_ROW_SELECTOR}:has(> .${CLEAR_BUTTON_CLASS}) {
    display: flex;
    align-items: center;
}
${SHORTCUT_ROW_SELECTOR}:has(> .${CLEAR_BUTTON_CLASS}) > :first-child {
    flex-shrink: 0;
}
${SHORTCUT_ROW_SELECTOR}:has(> .${CLEAR_BUTTON_CLASS}) > ${SHORTCUT_NAME_SELECTOR} {
    padding-inline-end: 8px;
}
.${CLEAR_BUTTON_CLASS} {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 22px;
    height: 22px;
    margin-inline-start: auto;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: inherit;
    cursor: pointer;
    opacity: 0.8;
    transition: opacity 120ms ease, background-color 120ms ease, color 120ms ease;
}
.${CLEAR_BUTTON_CLASS} .w-icon {
    font-size: 16px;
    line-height: 1;
    pointer-events: none;
}
:where(${SHORTCUT_ROW_SELECTOR}:hover, ${SHORTCUT_ROW_SELECTOR}.selected) > .${CLEAR_BUTTON_CLASS}:not(:disabled) {
    opacity: 1;
}
.${CLEAR_BUTTON_CLASS}:hover:not(:disabled) {
    opacity: 1;
    color: var(--wz-danger-color, #d93025);
    background: rgba(217, 48, 37, 0.14);
}
.${CLEAR_BUTTON_CLASS}:focus-visible {
    opacity: 1;
    outline: 2px solid currentColor;
    outline-offset: 1px;
}
.${CLEAR_BUTTON_CLASS}:disabled {
    cursor: default;
    opacity: 0.35;
    background: transparent;
}`;
    // Exclude keyCodes below 10 (such as Backspace 8 and Tab 9). WME SDK Issue 512709648 reads single digits as literal '8' or '9'.
    const MIN_NUMERIC_KEYCODE = 10;
    const MAX_KEYCODE = 255;
    const MAX_MODIFIER_MASK = 7;
    const DIALOG_KEYS_PATTERN = /^(\d+),(\d+)$/;
    const KEY_COMBO_PATTERN = /^(?:([CSA]+)\s*\+\s*)?([A-Z0-9]|\d{2,3})$/i;
    const SINGLE_ALPHANUMERIC_PATTERN = /^[A-Z0-9]$/;
    const COLLISION_PLACEHOLDER_PATTERN = /{(description|shortcutId|keys)}/g;
    const MODIFIER_CTRL = { code: 'C', mask: 1, label: 'Control' };
    const MODIFIER_SHIFT = { code: 'S', mask: 2, label: 'Shift' };
    const MODIFIER_ALT = { code: 'A', mask: 4, label: 'Alt' };
    const MODIFIERS = [MODIFIER_CTRL, MODIFIER_SHIFT, MODIFIER_ALT];
    // Match WME #shortcuts-dialog display order (Alt + Control + Shift).
    const DISPLAY_MODIFIERS = [MODIFIER_ALT, MODIFIER_CTRL, MODIFIER_SHIFT];
    const KEY_NAMES = {
        12: 'Clear',
        13: 'Enter',
        19: 'Pause',
        20: 'CapsLock',
        27: 'Esc',
        32: 'Space',
        33: 'Page Up',
        34: 'Page Down',
        35: 'End',
        36: 'Home',
        37: '←',
        38: '↑',
        39: '→',
        40: '↓',
        44: 'PrintScreen',
        45: 'Insert',
        46: 'Del',
        59: ';',
        61: '=',
        106: 'Numpad *',
        107: 'Numpad +',
        109: 'Numpad -',
        110: 'Numpad .',
        111: 'Numpad /',
        144: 'NumLock',
        145: 'ScrollLock',
        173: '-',
        186: ';',
        187: '=',
        188: ',',
        189: '-',
        190: '.',
        191: '/',
        192: '`',
        219: '[',
        220: '\\',
        221: ']',
        222: '\''
    };

    function splitNormalizedKeys(normalizedKeys) {
        const plusIndex = normalizedKeys.indexOf('+');
        if (plusIndex === -1) {
            return { modifierCodes: '', keyPart: normalizedKeys };
        }
        return {
            modifierCodes: normalizedKeys.slice(0, plusIndex),
            keyPart: normalizedKeys.slice(plusIndex + 1)
        };
    }

    function toCanonicalKey(normalizedKeys) {
        const { modifierCodes, keyPart } = splitNormalizedKeys(normalizedKeys);
        let canonicalKey = keyPart;
        if (SINGLE_ALPHANUMERIC_PATTERN.test(keyPart)) {
            canonicalKey = String(keyPart.codePointAt(0));
        }
        return modifierCodes ? `${modifierCodes}+${canonicalKey}` : canonicalKey;
    }

    function areKeysEquivalent(first, second) {
        if (first === second) {
            return true;
        }
        if (!first || !second) {
            return false;
        }
        return toCanonicalKey(first) === toCanonicalKey(second);
    }

    function normalizeDialogKeys(match) {
        const mask = Number.parseInt(match[1], 10);
        const keyCode = Number.parseInt(match[2], 10);
        if (mask > MAX_MODIFIER_MASK || keyCode < MIN_NUMERIC_KEYCODE || keyCode > MAX_KEYCODE) {
            return null;
        }
        const modifiers = MODIFIERS
            .filter(modifier => (mask & modifier.mask) !== 0)
            .map(modifier => modifier.code)
            .join('');
        return modifiers ? `${modifiers}+${keyCode}` : String(keyCode);
    }

    function formatKeyCode(keyCode) {
        if (Object.hasOwn(KEY_NAMES, keyCode)) {
            return KEY_NAMES[keyCode];
        }
        if ((keyCode >= 48 && keyCode <= 57) || (keyCode >= 65 && keyCode <= 90)) {
            return String.fromCodePoint(keyCode);
        }
        if (keyCode >= 96 && keyCode <= 105) {
            return `[NumPad] ${keyCode - 96}`;
        }
        if (keyCode >= 112 && keyCode <= 135) {
            return `F${keyCode - 111}`;
        }
        return `Key ${keyCode}`;
    }

    function normalizeKeys(keys) {
        if (typeof keys !== 'string') {
            return null;
        }
        const trimmed = keys.trim();
        if (!trimmed) {
            return null;
        }

        const dialogMatch = DIALOG_KEYS_PATTERN.exec(trimmed);
        if (dialogMatch) {
            return normalizeDialogKeys(dialogMatch);
        }

        const keyComboMatch = KEY_COMBO_PATTERN.exec(trimmed);
        if (!keyComboMatch) {
            return null;
        }

        const upperModifiers = keyComboMatch[1]?.toUpperCase() ?? '';
        const modifiers = MODIFIERS
            .filter(modifier => upperModifiers.includes(modifier.code))
            .map(modifier => modifier.code)
            .join('');

        let keyPart = keyComboMatch[2].toUpperCase();
        if (!SINGLE_ALPHANUMERIC_PATTERN.test(keyPart)) {
            const keyCode = Number.parseInt(keyPart, 10);
            if (keyCode < MIN_NUMERIC_KEYCODE || keyCode > MAX_KEYCODE) {
                return null;
            }
            keyPart = String(keyCode);
        }
        return modifiers ? `${modifiers}+${keyPart}` : keyPart;
    }

    function formatKeys(keys) {
        const normalized = normalizeKeys(keys);
        if (!normalized) {
            return '';
        }
        const { modifierCodes, keyPart } = splitNormalizedKeys(normalized);
        const parts = DISPLAY_MODIFIERS
            .filter(modifier => modifierCodes.includes(modifier.code))
            .map(modifier => modifier.label);
        if (SINGLE_ALPHANUMERIC_PATTERN.test(keyPart)) {
            parts.push(keyPart);
        } else {
            parts.push(formatKeyCode(Number.parseInt(keyPart, 10)));
        }
        return parts.join('+');
    }

    function getDefinitionError(definition) {
        if (!definition || typeof definition !== 'object') {
            return new TypeError('Shortcut definition must be an object.');
        }
        if (typeof definition.shortcutId !== 'string' || !definition.shortcutId.trim()) {
            return new TypeError('Shortcut definition requires a non-empty string shortcutId.');
        }
        if (definition.description !== undefined && definition.description !== null && typeof definition.description !== 'string') {
            return new TypeError('Shortcut definition description must be a string.');
        }
        if (typeof definition.callback !== 'function') {
            return new TypeError('Shortcut definition requires a callback function.');
        }
        return null;
    }

    function validateShortcutId(shortcutId, methodName) {
        if (typeof shortcutId !== 'string' || !shortcutId.trim()) {
            throw new TypeError(`ShortcutManager.${methodName} requires a non-empty string shortcutId.`);
        }
    }

    function parseUpdateChanges(changes) {
        if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
            throw new TypeError('ShortcutManager.update requires a changes object.');
        }
        const hasDescription = Object.hasOwn(changes, 'description') && changes.description !== undefined;
        if (hasDescription && changes.description !== null && typeof changes.description !== 'string') {
            throw new TypeError('Shortcut description must be a string.');
        }
        const hasCallback = Object.hasOwn(changes, 'callback') && changes.callback !== undefined;
        if (hasCallback && typeof changes.callback !== 'function') {
            throw new TypeError('Shortcut callback must be a function.');
        }
        const hasKeys = Object.hasOwn(changes, 'keys') && changes.keys !== undefined;
        return {
            hasDescription,
            description: hasDescription ? (changes.description ?? '') : '',
            hasCallback,
            rawCallback: hasCallback ? changes.callback : null,
            hasKeys,
            keys: hasKeys ? normalizeKeys(changes.keys) : null
        };
    }

    function escapeHtml(text) {
        return String(text).replaceAll(/[&<>"']/g, character => HTML_ESCAPES[character]);
    }

    function resolveLabelOption(value, fallback) {
        if (typeof value === 'function') {
            return value;
        }
        if (typeof value === 'string' && value.trim()) {
            return value;
        }
        return fallback;
    }

    function formatCollisionTemplate(template, entry) {
        const values = {
            description: entry.description || entry.shortcutId,
            shortcutId: entry.shortcutId,
            keys: entry.formattedKeys
        };
        return template.replaceAll(COLLISION_PLACEHOLDER_PATTERN, (_, token) => values[token]);
    }

    function isClearButtonNode(node) {
        return Boolean(node?.classList?.contains(CLEAR_BUTTON_CLASS));
    }

    function isOwnClearMutation(mutation) {
        const changed = [...mutation.addedNodes, ...mutation.removedNodes];
        return changed.length > 0 && changed.every(isClearButtonNode);
    }

    function stopClearButtonEvent(event) {
        event.preventDefault();
        event.stopPropagation();
    }

    function stopClearButtonKey(event) {
        if (event.key === 'Enter' || event.key === ' ') {
            event.stopPropagation();
        }
    }

    function resolveSavedKeys(savedKeys) {
        if (savedKeys && typeof savedKeys === 'object' && !Array.isArray(savedKeys)) {
            return savedKeys;
        }
        return {};
    }

    /**
     * Register, normalize, format, and sync WME SDK shortcuts.
     * Detect edits in #shortcuts-dialog and when the tab hides.
     */
    // eslint-disable-next-line no-shadow
    class ShortcutManager {
        #sdk;
        #onChange;
        #onError;
        #clearButton;
        #warnOnCollision;
        #labels;
        #scriptName = null;
        #shortcuts = new Map();
        #pendingOperations = new Map();
        #operationQueue = Promise.resolve();
        #watching = false;
        #destroyed = false;
        #mutationVersion = 0;
        #syncTimer = null;
        #syncInFlight = null;
        #syncQueued = false;
        #containerObserver = null;
        #observedDialog = null;
        #dialogObserver = null;
        #handleDialogInteraction;
        #handleVisibilityChange;

        /**
         * Normalize a shortcut key string to WME SDK format.
         * Convert WME's "<modifierMask>,<keyCode>" dialog format to "[CSA]+<keyCode>" or "<keyCode>".
         *
         * @param {string | null | undefined} keys
         * @returns {string | null}
         */
        static normalizeKeys(keys) {
            return normalizeKeys(keys);
        }

        /**
         * Format an SDK or dialog key string as a readable label.
         *
         * @param {string | null | undefined} keys
         * @returns {string}
         */
        static formatKeys(keys) {
            return formatKeys(keys);
        }

        /**
         * @param {{ Shortcuts: { createShortcut: Function, deleteShortcut: Function, getAllShortcuts: Function, isShortcutRegistered: Function, areShortcutKeysInUse: Function }, getScriptName?: () => (string | Promise<string>) }} sdk - WME SDK instance.
         * @param {Object} [options]
         * @param {((shortcuts: Record<string, string | null>, changedIds: string[]) => (void | Promise<void>)) | null} [options.onChange]
         * @param {((error: unknown, context: { action: 'register' | 'update' | 'unregister' | 'clear' | 'callback' | 'sync' | 'onChange', shortcutId?: string, changedIds?: string[] }) => void) | null} [options.onError]
         * @param {boolean} [options.clearButton=true] - Show inline Clear buttons for this script's bound rows in #shortcuts-dialog.
         * @param {boolean} [options.warnOnCollision=true] - Warn when a saved shortcut collides during register().
         * @param {{ clearButton?: string | (() => string), collisionMessage?: string | ((entry: { shortcutId: string, description: string, requestedKeys: string, formattedKeys: string }) => string) } | null} [options.labels] - Optional translated UI labels.
         */
        constructor(sdk, { onChange, onError, clearButton = true, warnOnCollision = true, labels } = {}) {
            if (!sdk?.Shortcuts) {
                throw new TypeError('ShortcutManager requires an sdk instance with a Shortcuts namespace.');
            }
            this.#sdk = sdk;
            this.#onChange = typeof onChange === 'function' ? onChange : null;
            this.#onError = typeof onError === 'function' ? onError : null;
            this.#clearButton = Boolean(clearButton);
            this.#warnOnCollision = Boolean(warnOnCollision);
            this.#labels = {
                clearButton: resolveLabelOption(labels?.clearButton, DEFAULT_LABELS.clearButton),
                collisionMessage: resolveLabelOption(labels?.collisionMessage, DEFAULT_LABELS.collisionMessage)
            };
            this.#handleDialogInteraction = event => {
                if (!event.target?.closest?.(`.${CLEAR_BUTTON_CLASS}`)) {
                    this.#scheduleSync();
                }
            };
            this.#handleVisibilityChange = () => {
                if (document.visibilityState === 'hidden') {
                    void this.sync();
                }
            };
        }

        async #ensureScriptName() {
            if ((!this.#clearButton && !this.#warnOnCollision) || this.#scriptName || typeof this.#sdk.getScriptName !== 'function') {
                return;
            }
            try {
                const name = await this.#sdk.getScriptName();
                if (!this.#destroyed && typeof name === 'string' && name.trim()) {
                    this.#scriptName = name.trim();
                }
            } catch {
                // Skip script name features when metadata is unavailable.
            }
        }

        #formatCollisionEntry(entry) {
            const template = this.#labels.collisionMessage;
            if (typeof template === 'function') {
                try {
                    const result = template(entry);
                    if (typeof result === 'string' && result.trim()) {
                        return result;
                    }
                } catch (error) {
                    console.warn('ShortcutManager: collisionMessage label failed:', error);
                }
                return formatCollisionTemplate(DEFAULT_LABELS.collisionMessage, entry);
            }
            return formatCollisionTemplate(template, entry);
        }

        #warnSavedCollisions(savedCollisions) {
            const messages = Array.from(new Set(savedCollisions.map(entry => this.#formatCollisionEntry(entry))));
            console.warn(`ShortcutManager: ${messages.join(' ')}`);
            if (typeof WazeWrap !== 'undefined' && WazeWrap?.Ready && typeof WazeWrap.Alerts?.info === 'function') {
                try {
                    WazeWrap.Alerts.info(
                        escapeHtml(this.#scriptName || DEFAULT_ALERT_TITLE),
                        messages.map(escapeHtml).join('<br>'),
                        false,
                        false,
                        COLLISION_ALERT_TIMEOUT_MS
                    );
                } catch (error) {
                    console.warn('ShortcutManager: WazeWrap alert failed:', error);
                }
            }
        }

        #reportError(error, context) {
            if (this.#destroyed) {
                return;
            }
            if (!this.#onError) {
                console.error('ShortcutManager:', context, error);
                return;
            }
            try {
                this.#onError(error, context);
            } catch (callbackError) {
                console.error('ShortcutManager: onError callback failed:', callbackError);
            }
        }

        #wrapCallback(definition) {
            const { shortcutId, callback } = definition;
            return () => {
                void Promise.resolve()
                    .then(() => callback())
                    .catch(error => {
                        this.#reportError(error, { action: 'callback', shortcutId });
                    });
            };
        }

        #recordRegisterFailure(failed, shortcutId, error) {
            if (this.#destroyed) {
                return;
            }
            failed.push({ shortcutId, error });
            this.#reportError(error, { action: 'register', shortcutId });
        }

        async #checkKeyAvailability(item, failed) {
            if (!item.shortcutKeys) {
                return;
            }
            try {
                if (await this.#sdk.Shortcuts.areShortcutKeysInUse({ shortcutKeys: item.shortcutKeys })) {
                    item.collidedKeys = item.shortcutKeys;
                    item.shortcutKeys = null;
                }
            } catch (error) {
                item.skipCreate = true;
                this.#recordRegisterFailure(failed, item.shortcutId, error);
            }
        }

        async #isCrossScriptCollision(shortcutId, shortcutKeys) {
            try {
                const [registered, inUse] = await Promise.all([
                    this.#sdk.Shortcuts.isShortcutRegistered({ shortcutId }),
                    this.#sdk.Shortcuts.areShortcutKeysInUse({ shortcutKeys })
                ]);
                return !registered && inUse;
            } catch {
                return false;
            }
        }

        #createSdkShortcut(shortcutId, description, callback, shortcutKeys) {
            return this.#sdk.Shortcuts.createShortcut({
                shortcutId,
                description,
                callback,
                shortcutKeys
            });
        }

        async #retryUnboundCreate(item, failed) {
            if (this.#destroyed) {
                return;
            }
            try {
                await this.#createSdkShortcut(item.shortcutId, item.description, item.callback, null);
                item.collidedKeys = item.shortcutKeys;
                item.shortcutKeys = null;
                item.created = true;
            } catch (retryError) {
                this.#recordRegisterFailure(failed, item.shortcutId, retryError);
            }
        }

        async #createPlannedShortcut(item, failed) {
            if (item.skipCreate) {
                return;
            }
            try {
                await this.#createSdkShortcut(item.shortcutId, item.description, item.callback, item.shortcutKeys);
                item.created = true;
            } catch (error) {
                if (this.#destroyed) {
                    return;
                }
                if (item.shortcutKeys && (await this.#isCrossScriptCollision(item.shortcutId, item.shortcutKeys))) {
                    await this.#retryUnboundCreate(item, failed);
                    return;
                }
                this.#recordRegisterFailure(failed, item.shortcutId, error);
            }
        }

        #planSingleDefinition(definition, saved, seenIds, claimedKeys, planned, failed) {
            const error = getDefinitionError(definition);
            if (error) {
                const invalidShortcutId = typeof definition?.shortcutId === 'string' ? definition.shortcutId : '';
                this.#recordRegisterFailure(failed, invalidShortcutId, error);
                return;
            }
            const { shortcutId } = definition;
            if (this.#shortcuts.has(shortcutId) || seenIds.has(shortcutId)) {
                this.#recordRegisterFailure(failed, shortcutId, new Error(`Shortcut ${shortcutId} is already registered.`));
                return;
            }
            seenIds.add(shortcutId);

            const fromSaved = Object.hasOwn(saved, shortcutId) && saved[shortcutId] !== undefined;
            let shortcutKeys = normalizeKeys(fromSaved ? saved[shortcutId] : definition.defaultKeys);
            let collidedKeys = null;
            if (shortcutKeys) {
                const canonical = toCanonicalKey(shortcutKeys);
                if (claimedKeys.has(canonical)) {
                    collidedKeys = shortcutKeys;
                    shortcutKeys = null;
                } else {
                    claimedKeys.add(canonical);
                }
            }
            planned.push({
                shortcutId,
                description: definition.description ?? '',
                rawCallback: definition.callback,
                callback: this.#wrapCallback(definition),
                shortcutKeys,
                collidedKeys,
                fromSaved,
                skipCreate: false,
                created: false
            });
        }

        #commitCreatedShortcuts(planned, collided, savedCollisions) {
            for (const item of planned) {
                if (!item.created) {
                    continue;
                }
                this.#shortcuts.set(item.shortcutId, {
                    keys: item.shortcutKeys,
                    description: item.description,
                    rawCallback: item.rawCallback,
                    callback: item.callback
                });
                if (!item.collidedKeys) {
                    continue;
                }
                collided.push({
                    shortcutId: item.shortcutId,
                    requestedKeys: item.collidedKeys
                });
                if (item.fromSaved) {
                    savedCollisions.push({
                        shortcutId: item.shortcutId,
                        description: item.description,
                        requestedKeys: item.collidedKeys,
                        formattedKeys: formatKeys(item.collidedKeys)
                    });
                }
            }
        }

        async #handleSavedCollisions(savedCollisions) {
            if (savedCollisions.length === 0) {
                return;
            }
            if (this.#warnOnCollision) {
                this.#warnSavedCollisions(savedCollisions);
            }
            if (this.#onChange) {
                await this.#notifyOnChange(savedCollisions.map(entry => entry.shortcutId));
            }
        }

        /**
         * Register shortcuts with normalized keys, collision fallback, and isolated errors.
         *
         * @param {Array<{ shortcutId: string, description?: string, callback: () => (void | Promise<void>), defaultKeys?: string | null }>} definitions
         * @param {Record<string, string | null | undefined>} [savedKeys={}]
         * @returns {Promise<{ shortcuts: Record<string, string | null>, collided: Array<{ shortcutId: string, requestedKeys: string }>, failed: Array<{ shortcutId: string, error: unknown }> }>}
         */
        async register(definitions, savedKeys = {}) {
            if (!Array.isArray(definitions)) {
                throw new TypeError('ShortcutManager.register requires an array of shortcut definitions.');
            }
            if (this.#destroyed) {
                return { shortcuts: {}, collided: [], failed: [] };
            }

            const saved = resolveSavedKeys(savedKeys);
            const collided = [];
            const savedCollisions = [];
            const failed = [];
            const seenIds = new Set();
            const claimedKeys = new Set();
            const planned = [];

            for (const definition of definitions) {
                this.#planSingleDefinition(definition, saved, seenIds, claimedKeys, planned, failed);
            }

            if (planned.length > 0) {
                // Phase 1: check key availability and load scriptName in parallel so bound shortcuts keep definition order.
                await Promise.all([
                    this.#ensureScriptName(),
                    ...planned.map(item => this.#checkKeyAvailability(item, failed))
                ]);
                if (this.#destroyed) {
                    return { shortcuts: {}, collided: [], failed };
                }

                // Phase 2: invoke createShortcut in original definition order.
                await Promise.all(planned.map(item => this.#createPlannedShortcut(item, failed)));
                if (this.#destroyed) {
                    return { shortcuts: {}, collided: [], failed };
                }

                this.#commitCreatedShortcuts(planned, collided, savedCollisions);
            }

            if (this.#shortcuts.size > 0) {
                this.#startWatching();
                this.#syncDialogPresence();
            }

            await this.#handleSavedCollisions(savedCollisions);

            return {
                shortcuts: this.getKeys(),
                collided,
                failed
            };
        }

        #runShortcutOperation(shortcutId, operation) {
            let current;
            current = this.#operationQueue.then(async () => {
                try {
                    if (this.#destroyed) {
                        return null;
                    }
                    return await operation();
                } finally {
                    if (this.#pendingOperations.get(shortcutId) === current) {
                        this.#pendingOperations.delete(shortcutId);
                    }
                }
            });
            this.#pendingOperations.set(shortcutId, current);
            this.#operationQueue = current.then(() => {}, () => {});
            return current;
        }

        #removeTrackedShortcut(shortcutId) {
            this.#shortcuts.delete(shortcutId);
            this.#mutationVersion += 1;
            if (this.#shortcuts.size === 0) {
                this.#stopWatching();
            }
        }

        async #replaceShortcut(shortcutId, entry, nextState, action) {
            this.#mutationVersion += 1;
            try {
                await this.#sdk.Shortcuts.deleteShortcut({ shortcutId });
            } catch (error) {
                this.#reportError(error, { action, shortcutId });
                return false;
            }
            if (this.#destroyed) {
                return false;
            }
            // Match WME's #shortcuts-dialog order as soon as deleteShortcut succeeds.
            this.#shortcuts.delete(shortcutId);
            this.#shortcuts.set(shortcutId, entry);

            try {
                await this.#createSdkShortcut(shortcutId, nextState.description, nextState.callback, nextState.keys);
                if (this.#destroyed) {
                    return false;
                }
                entry.description = nextState.description;
                entry.rawCallback = nextState.rawCallback;
                entry.callback = nextState.callback;
                entry.keys = nextState.keys;
                this.#shortcuts.delete(shortcutId);
                this.#shortcuts.set(shortcutId, entry);
                this.#mutationVersion += 1;
                return true;
            } catch (error) {
                if (this.#destroyed) {
                    return false;
                }
                this.#removeTrackedShortcut(shortcutId);
                this.#reportError(error, { action, shortcutId });
                return false;
            }
        }

        async #checkUpdateCollision(shortcutId, nextKeys) {
            try {
                if (await this.#sdk.Shortcuts.areShortcutKeysInUse({ shortcutKeys: nextKeys })) {
                    return 'collided';
                }
                return 'ok';
            } catch (error) {
                this.#reportError(error, { action: 'update', shortcutId });
                return 'error';
            }
        }

        async #executeUpdate(shortcutId, patch) {
            const entry = this.#shortcuts.get(shortcutId);
            if (!entry) {
                return { updated: false, collided: false, keys: null, keysChanged: false };
            }

            const nextDescription = patch.hasDescription ? patch.description : entry.description;
            const callbackChanged = patch.hasCallback && patch.rawCallback !== entry.rawCallback;
            const keysChanged = patch.hasKeys && !areKeysEquivalent(entry.keys, patch.keys);
            const nextKeys = keysChanged ? patch.keys : entry.keys;

            if (nextDescription === entry.description && !callbackChanged && !keysChanged) {
                return { updated: false, collided: false, keys: entry.keys, keysChanged: false };
            }

            if (nextKeys && keysChanged) {
                const check = await this.#checkUpdateCollision(shortcutId, nextKeys);
                if (this.#destroyed) {
                    return null;
                }
                if (check !== 'ok') {
                    return { updated: false, collided: check === 'collided', keys: entry.keys, keysChanged: false };
                }
            }

            const nextRawCallback = callbackChanged ? patch.rawCallback : entry.rawCallback;
            let nextCallback = entry.callback;
            if (callbackChanged) {
                nextCallback = this.#wrapCallback({ shortcutId, callback: nextRawCallback });
            }
            const updated = await this.#replaceShortcut(
                shortcutId,
                entry,
                { description: nextDescription, rawCallback: nextRawCallback, callback: nextCallback, keys: nextKeys },
                'update'
            );
            return {
                updated,
                collided: false,
                keys: this.#shortcuts.get(shortcutId)?.keys ?? null,
                keysChanged: updated && keysChanged
            };
        }

        /**
         * Update a tracked shortcut's description, callback, or keys in the WME SDK.
         * If the requested keys are already in use by another shortcut, keep the current binding unchanged.
         *
         * @param {string} shortcutId
         * @param {{ description?: string | null, callback?: () => (void | Promise<void>), keys?: string | null }} changes
         * @returns {Promise<{ updated: boolean, collided: boolean, keys: string | null }>}
         */
        async update(shortcutId, changes) {
            validateShortcutId(shortcutId, 'update');
            const patch = parseUpdateChanges(changes);
            if (this.#destroyed) {
                return { updated: false, collided: false, keys: null };
            }

            const result = await this.#runShortcutOperation(shortcutId, () => this.#executeUpdate(shortcutId, patch));
            if (this.#destroyed || !result) {
                return { updated: false, collided: false, keys: null };
            }
            if (result.keysChanged && this.#onChange) {
                await this.#notifyOnChange([shortcutId]);
            }
            this.#refreshClearButtons();
            return {
                updated: result.updated,
                collided: result.collided,
                keys: result.keys
            };
        }

        /**
         * Remove a tracked shortcut from the WME SDK and stop tracking it.
         *
         * @param {string} shortcutId
         * @returns {Promise<boolean>}
         */
        async unregister(shortcutId) {
            validateShortcutId(shortcutId, 'unregister');
            if (this.#destroyed) {
                return false;
            }

            const removed = await this.#runShortcutOperation(shortcutId, async () => {
                if (!this.#shortcuts.has(shortcutId)) {
                    return false;
                }
                this.#mutationVersion += 1;
                try {
                    await this.#sdk.Shortcuts.deleteShortcut({ shortcutId });
                } catch (error) {
                    this.#reportError(error, { action: 'unregister', shortcutId });
                    return false;
                }
                if (this.#destroyed) {
                    return false;
                }
                this.#removeTrackedShortcut(shortcutId);
                return true;
            });

            if (this.#destroyed) {
                return false;
            }
            this.#refreshClearButtons();
            return Boolean(removed);
        }

        async #clearShortcut(shortcutId) {
            if (!this.#shortcuts.has(shortcutId) || this.#pendingOperations.has(shortcutId)) {
                return;
            }
            const cleared = await this.#runShortcutOperation(shortcutId, () => {
                const entry = this.#shortcuts.get(shortcutId);
                if (!entry) {
                    return false;
                }
                return this.#replaceShortcut(
                    shortcutId,
                    entry,
                    { description: entry.description, rawCallback: entry.rawCallback, callback: entry.callback, keys: null },
                    'clear'
                );
            });

            if (this.#destroyed) {
                return;
            }
            if (cleared && this.#onChange) {
                await this.#notifyOnChange([shortcutId]);
            }
            this.#refreshClearButtons();
        }

        /**
         * Read current shortcuts from the WME SDK and normalize them.
         * If a tracked shortcut changed, ShortcutManager calls onChange.
         *
         * @returns {Promise<Record<string, string | null>>}
         */
        async sync() {
            clearTimeout(this.#syncTimer);
            this.#syncTimer = null;
            if (this.#shortcuts.size === 0) {
                return {};
            }
            if (this.#syncInFlight) {
                this.#syncQueued = true;
                return this.#syncInFlight;
            }
            this.#syncInFlight = this.#executeSync();
            return this.#syncInFlight;
        }

        async #executeSync() {
            const changedIds = new Set();
            await this.#runSyncLoop(changedIds);
            if (this.#destroyed) {
                return {};
            }
            if (changedIds.size > 0 && this.#onChange) {
                await this.#notifyOnChange(Array.from(changedIds));
            }
            if (this.#destroyed) {
                return {};
            }
            this.#refreshClearButtons();
            return this.getKeys();
        }

        async #notifyOnChange(changedIds) {
            try {
                await this.#onChange(this.getKeys(), changedIds);
            } catch (error) {
                this.#reportError(error, { action: 'onChange', changedIds });
            }
        }

        #applySyncedShortcuts(allShortcuts, changedIds) {
            for (const shortcut of allShortcuts) {
                const entry = this.#shortcuts.get(shortcut.shortcutId);
                if (!entry || this.#pendingOperations.has(shortcut.shortcutId)) {
                    continue;
                }
                const nextKeys = normalizeKeys(shortcut.shortcutKeys);
                if (!areKeysEquivalent(entry.keys, nextKeys)) {
                    entry.keys = nextKeys;
                    changedIds.add(shortcut.shortcutId);
                }
            }
        }

        async #runSyncPass(changedIds) {
            const versionBefore = this.#mutationVersion;
            try {
                const allShortcuts = await this.#sdk.Shortcuts.getAllShortcuts();
                if (this.#destroyed) {
                    return;
                }
                if (this.#mutationVersion !== versionBefore) {
                    this.#syncQueued = true;
                    return;
                }
                this.#applySyncedShortcuts(allShortcuts, changedIds);
            } catch (error) {
                this.#reportError(error, { action: 'sync' });
            }
        }

        async #runSyncLoop(changedIds) {
            this.#syncQueued = false;
            if (this.#shortcuts.size > 0) {
                await this.#runSyncPass(changedIds);
            }
            if (!this.#destroyed && this.#syncQueued) {
                await this.#runSyncLoop(changedIds);
            } else {
                this.#syncInFlight = null;
            }
        }

        /**
         * Return a shallow copy of the current normalized shortcuts.
         *
         * @returns {Record<string, string | null>}
         */
        getKeys() {
            return Object.fromEntries(Array.from(this.#shortcuts, ([shortcutId, entry]) => [shortcutId, entry.keys]));
        }

        /**
         * Return the formatted label for a tracked shortcut ID.
         * If the shortcut is unset or unknown, return "".
         *
         * @param {string} shortcutId
         * @returns {string}
         */
        format(shortcutId) {
            return formatKeys(this.#shortcuts.get(shortcutId)?.keys);
        }

        #scheduleSync() {
            if (this.#syncTimer !== null) {
                return;
            }
            this.#syncTimer = setTimeout(() => {
                this.#syncTimer = null;
                void this.sync();
            }, 0);
        }

        #canRenderClearButtons() {
            return Boolean(this.#clearButton && this.#scriptName && this.#shortcuts.size > 0);
        }

        #ensureClearButtonStyle() {
            if (document.getElementById(CLEAR_STYLE_ID)) {
                return;
            }
            const style = document.createElement('style');
            style.id = CLEAR_STYLE_ID;
            style.textContent = CLEAR_BUTTON_CSS;
            (document.head || document.documentElement)?.appendChild(style);
        }

        #detachDialog() {
            if (this.#dialogObserver) {
                this.#dialogObserver.disconnect();
                this.#dialogObserver = null;
            }
            if (this.#observedDialog) {
                document.removeEventListener('keyup', this.#handleDialogInteraction, true);
                document.removeEventListener('click', this.#handleDialogInteraction, true);
                if (this.#clearButton) {
                    const section = this.#findScriptSection(this.#observedDialog);
                    if (section) {
                        for (const button of section.querySelectorAll(`.${CLEAR_BUTTON_CLASS}`)) {
                            button.remove();
                        }
                    }
                }
                this.#observedDialog = null;
            }
        }

        #findScriptSection(dialog) {
            if (!this.#scriptName) {
                return null;
            }
            const sections = dialog.querySelectorAll(SHORTCUT_GROUP_SELECTOR);
            for (const section of sections) {
                if (section.querySelector('h2')?.textContent.trim() === this.#scriptName) {
                    return section;
                }
            }
            return null;
        }

        #createClearButton() {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = CLEAR_BUTTON_CLASS;
            const icon = document.createElement('i');
            icon.className = 'w-icon w-icon-x';
            icon.setAttribute('aria-hidden', 'true');
            button.appendChild(icon);

            button.addEventListener('pointerdown', stopClearButtonEvent);
            button.addEventListener('mousedown', stopClearButtonEvent);
            button.addEventListener('keydown', stopClearButtonKey);
            button.addEventListener('keyup', stopClearButtonKey);
            button.addEventListener('click', event => {
                stopClearButtonEvent(event);
                const { shortcutId } = button.dataset;
                if (!shortcutId || button.disabled) {
                    return;
                }
                button.disabled = true;
                void this.#clearShortcut(shortcutId);
            });

            return button;
        }

        #buildDescriptionQueues() {
            const idsByDescription = new Map();
            for (const [shortcutId, entry] of this.#shortcuts) {
                const description = entry.description.trim();
                let queue = idsByDescription.get(description);
                if (!queue) {
                    queue = [];
                    idsByDescription.set(description, queue);
                }
                queue.push(shortcutId);
            }
            return idsByDescription;
        }

        #syncRowClearButton(row, idsByDescription, label) {
            const existingButton = row.querySelector(`.${CLEAR_BUTTON_CLASS}`);
            const nameElement = row.querySelector(SHORTCUT_NAME_SELECTOR);
            const queue = nameElement ? idsByDescription.get(nameElement.textContent.trim()) : null;
            const shortcutId = queue?.shift() ?? null;
            if (!shortcutId || row.querySelector(UNBOUND_KBD_SELECTOR) || !row.querySelector('kbd')) {
                existingButton?.remove();
                return;
            }

            const button = existingButton || this.#createClearButton();
            button.dataset.shortcutId = shortcutId;
            button.disabled = this.#pendingOperations.has(shortcutId);
            button.title = label;
            button.setAttribute('aria-label', label);
            if (!existingButton) {
                this.#ensureClearButtonStyle();
                row.appendChild(button);
            }
        }

        #getClearButtonLabel() {
            const label = this.#labels.clearButton;
            if (typeof label !== 'function') {
                return label;
            }
            try {
                const value = label();
                if (typeof value === 'string' && value.trim()) {
                    return value;
                }
            } catch (error) {
                console.warn('ShortcutManager: clearButton label failed:', error);
            }
            return DEFAULT_LABELS.clearButton;
        }

        #refreshClearButtons(dialog = null) {
            if (this.#destroyed || !this.#canRenderClearButtons()) {
                return;
            }
            const activeDialog = dialog || document.getElementById(SHORTCUTS_DIALOG_ID);
            if (!activeDialog) {
                this.#syncDialogPresence();
                return;
            }

            const section = this.#findScriptSection(activeDialog);
            if (!section) {
                return;
            }

            const idsByDescription = this.#buildDescriptionQueues();
            const label = this.#getClearButtonLabel();
            for (const row of section.querySelectorAll(SHORTCUT_ROW_SELECTOR)) {
                this.#syncRowClearButton(row, idsByDescription, label);
            }
        }

        #attachDialog(dialog) {
            this.#detachDialog();
            this.#observedDialog = dialog;
            document.addEventListener('keyup', this.#handleDialogInteraction, true);
            document.addEventListener('click', this.#handleDialogInteraction, true);

            if (!this.#canRenderClearButtons()) {
                return;
            }
            this.#dialogObserver = new MutationObserver(mutations => {
                if (!mutations.every(isOwnClearMutation)) {
                    this.#refreshClearButtons();
                }
            });
            this.#dialogObserver.observe(dialog, { childList: true, subtree: true });
            this.#refreshClearButtons(dialog);
        }

        #syncDialogPresence() {
            const dialog = document.getElementById(SHORTCUTS_DIALOG_ID);
            if (dialog) {
                if (this.#observedDialog !== dialog || (this.#canRenderClearButtons() && !this.#dialogObserver)) {
                    this.#attachDialog(dialog);
                } else {
                    this.#refreshClearButtons(dialog);
                }
                return;
            }
            if (this.#observedDialog) {
                this.#detachDialog();
                this.#scheduleSync();
            }
        }

        #startWatching() {
            if (this.#watching) {
                return;
            }
            this.#watching = true;
            const container = document.getElementById(DIALOG_CONTAINER_ID);
            if (container) {
                this.#containerObserver = new MutationObserver(() => {
                    this.#syncDialogPresence();
                });
                this.#containerObserver.observe(container, { childList: true });
            }
            document.addEventListener('visibilitychange', this.#handleVisibilityChange);
        }

        #stopWatching() {
            clearTimeout(this.#syncTimer);
            this.#syncTimer = null;
            if (this.#containerObserver) {
                this.#containerObserver.disconnect();
                this.#containerObserver = null;
            }
            this.#detachDialog();
            if (this.#watching) {
                document.removeEventListener('visibilitychange', this.#handleVisibilityChange);
                this.#watching = false;
            }
        }

        /**
         * Remove DOM listeners, disconnect observers, remove Clear buttons, clear timers, and clear tracked shortcuts.
         */
        destroy() {
            this.#destroyed = true;
            this.#stopWatching();
            this.#scriptName = null;
            this.#syncInFlight = null;
            this.#syncQueued = false;
            this.#pendingOperations.clear();
            this.#operationQueue = Promise.resolve();
            this.#shortcuts.clear();
        }
    }

    return ShortcutManager;
})();
