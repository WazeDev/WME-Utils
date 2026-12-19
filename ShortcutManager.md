# WME Utils - ShortcutManager

`ShortcutManager` is a zero-dependency library for Waze Map Editor (WME) userscripts that use the WME SDK.

> **Library only:** Do not install this file as a standalone userscript. Load it from a userscript with `@require`.

## Why This Library Exists

WME does not save userscript shortcuts across page reloads, and `sdk.Shortcuts` has no event when a user edits a shortcut. After a user edits a shortcut in `#shortcuts-dialog`, `getAllShortcuts()` returns WME's internal `"<modifierMask>,<keyCode>"` string (such as `"7,89"`). If a script passes that raw string to `createShortcut()` on reload, the call succeeds, but the shortcut does not work. `createShortcut()` also throws on empty strings (`""`) or key collisions. Native `#shortcuts-dialog` has no Clear button to unbind a shortcut back to `None`. Without a shared library, each script must repeat the same validation, normalization, and dialog sync logic.

## Features

- **Normalize keys:** Convert WME's `"<modifierMask>,<keyCode>"` dialog format into WME SDK format (`"[CSA]+<key>"` or `"<key>"`). Map empty strings and invalid values to `null`.
- **Register safely:** Validate definitions, keep definition order, unset duplicate keys in a batch, and fall back to `null` on collision. When a saved key collides, warn the user and call `onChange`. Report all collisions in `collided` and isolate errors in `failed`.
- **Update and remove at runtime:** Use `update()` to change a tracked shortcut's description, callback, or keys without losing bindings on key collision. Use `unregister()` to remove a shortcut from the WME SDK and stop tracking it.
- **Clear in dialog:** Add an inline Clear (`×`) button on each bound row in this script's `#shortcuts-dialog` group. Click Clear to unbind the shortcut in WME and call `onChange`.
- **Detect edits:** Detect shortcut edits in `#shortcuts-dialog` and when the browser tab hides. When a tracked shortcut changes, `ShortcutManager` calls `onChange`.
- **Format labels:** Convert SDK or dialog key strings into readable labels (such as `"Alt+Control+Shift+[NumPad] 1"`, `"Control+3"`, or `"Del"`).

## Installation

Add `ShortcutManager.js` to your userscript metadata block with `@require`, and declare `ShortcutManager` for ESLint:

```javascript
// @require      https://update.greasyfork.org/scripts/<SCRIPT_ID>/WME%20Utils%20-%20ShortcutManager.js

/* global ShortcutManager */
```

## Usage

### Basic usage

```javascript
const SHORTCUT_DEFS = [
    {
        shortcutId: 'toggleCompactMode',
        description: 'Toggle compact mode',
        callback: toggleCompactMode
    },
    {
        shortcutId: 'toggleOverlay',
        description: 'Toggle overlay layer',
        callback: toggleOverlay,
        defaultKeys: 'S+T'
    }
];

const shortcutManager = new ShortcutManager(sdk, {
    onChange: shortcuts => {
        Object.assign(settings.shortcuts, shortcuts);
        saveSettings();
        updateShortcutLabels();
    },
    onError: (error, context) => {
        console.error('Shortcut error:', context, error);
    }
});

const { shortcuts, failed } = await shortcutManager.register(SHORTCUT_DEFS, settings.shortcuts);
Object.assign(settings.shortcuts, shortcuts);
if (failed.length > 0) {
    console.warn('Some shortcuts failed to register:', failed);
}
updateShortcutLabels();

function updateShortcutLabels() {
    const label = shortcutManager.format('toggleOverlay');
    document.getElementById('overlay-shortcut-label').textContent = label || 'None';
}
```

### Dynamic shortcuts

Most scripts register fixed shortcuts at startup and do not need these methods. If your script edits or removes shortcuts at runtime, use `update()` and `unregister()`.

```javascript
// Rename a shortcut and keep its bound key
await shortcutManager.update('createSlot1', {
    description: 'Create Gas Station'
});

// Change keys from a custom settings UI and check for collisions
const { collided } = await shortcutManager.update('createSlot1', {
    keys: 'CA+G'
});
if (collided) {
    console.warn('Requested key is already in use; previous key kept.');
}

// Clear a shortcut key and update its description
await shortcutManager.update('createSlot1', {
    description: 'Create Item 1',
    keys: null
});

// Remove a shortcut
await shortcutManager.unregister('createSlot1');
```

## API Reference

### Static methods

- **`ShortcutManager.normalizeKeys(keys)`** → `string | null`  
  Convert `"<modifierMask>,<keyCode>"` (`1=Ctrl`, `2=Shift`, `4=Alt`) and SDK strings to normalized `"[CSA]+<key>"` or `"<key>"` format. Dialog masks return numeric keyCodes. Single alphanumeric SDK keys (such as `"8"` or `"A"`) keep their character. Numeric keyCodes must be between `10` and `255`. Inputs such as `"08"`, `"0,8"`, `"0,9"`, and values above `255` return `null` to avoid WME SDK Issue 512709648. Return `null` for empty or invalid inputs.
- **`ShortcutManager.formatKeys(keys)`** → `string`  
  Convert an SDK or dialog key string into a readable label. If the shortcut is unset or invalid, return `""`.

### `new ShortcutManager(sdk, options?)`

- `sdk`: WME SDK instance from `bootstrap(...)` or `getWmeSdk(...)`.
- `options.onChange(shortcuts, changedIds)`: Optional callback. If `sync()`, `update()`, the `#shortcuts-dialog` Clear button, or a saved-key collision in `register()` changes a tracked shortcut's keys, `ShortcutManager` calls `onChange`.
- `options.onError(error, context)`: Optional error callback. If you omit `onError`, `ShortcutManager` logs `context` and `error` to `console.error`. `context` uses one of these shapes:
  - `{ action: 'register' | 'update' | 'unregister' | 'clear' | 'callback', shortcutId }`
  - `{ action: 'sync' }`
  - `{ action: 'onChange', changedIds }`
- `options.clearButton`: Optional boolean (default `true`). When `true`, `ShortcutManager` adds an inline Clear (`×`) button on each bound row in this script's `#shortcuts-dialog` group (matched with `sdk.getScriptName()`). If `sdk.getScriptName()` or dialog markup is absent, `ShortcutManager` skips Clear buttons without error.
- `options.warnOnCollision`: Optional boolean (default `true`). When `true` and a saved key collides in `register()`, `ShortcutManager` logs to `console.warn`. If `WazeWrap` is ready, `ShortcutManager` also shows one `WazeWrap.Alerts.info` toast for 15 seconds (titled with `sdk.getScriptName()`, or `"WME Shortcuts"` if unavailable).
- `options.labels`: Optional object for translated UI text:
  - `labels.clearButton`: String or `() => string` for the Clear button tooltip and `aria-label` (default `"Clear shortcut"`).
  - `labels.collisionMessage`: Template string (with optional `{description}`, `{shortcutId}`, and `{keys}` placeholders) or `({ shortcutId, description, requestedKeys, formattedKeys }) => string` for saved-key collision warnings.

### Instance methods

- **`await register(definitions, savedKeys?)`** → `{ shortcuts, collided, failed }`  
  Register `{ shortcutId, description?, callback, defaultKeys? }` items in definition order. If `savedKeys[shortcutId]` exists and is not `undefined`, use it; otherwise use `defaultKeys`. If a key collides, register that shortcut as `null` and add `{ shortcutId, requestedKeys }` to `collided`. When a saved key collides, `ShortcutManager` calls `onChange`, and if `warnOnCollision` is `true`, warns the user. The returned `shortcuts` object contains all currently tracked shortcuts. `register()` does not add failed or invalid items to `shortcuts` and returns them in `failed`.
- **`await update(shortcutId, changes)`** → `{ updated, collided, keys }`  
  Update a tracked shortcut's `description`, `callback`, or `keys` in the WME SDK. Omit fields you want to keep unchanged, or pass `keys: null` to unbind. Normalize `keys` with `ShortcutManager.normalizeKeys()`. If the ID is not tracked, return `{ updated: false, collided: false, keys: null }`. If nothing changes, return `{ updated: false, collided: false, keys }` without calling the SDK. If the new `keys` are already in use by another shortcut, keep the current shortcut unchanged and return `{ updated: false, collided: true, keys }`. If the keys change, `ShortcutManager` calls `onChange`.
- **`await unregister(shortcutId)`** → `boolean`  
  Delete a tracked shortcut from the WME SDK and stop tracking it. Return `true` if deleted, or `false` if the ID is not tracked or deletion fails. If no tracked shortcuts remain, `ShortcutManager` stops its DOM watchers. You can register the same `shortcutId` again later.
- **`await sync()`** → `Record<string, string | null>`  
  Read `sdk.Shortcuts.getAllShortcuts()` and normalize tracked shortcuts. If any tracked shortcut changed, `ShortcutManager` calls `onChange`.
- **`getKeys()`** → `Record<string, string | null>`  
  Return a shallow copy of the current normalized shortcuts. This method is synchronous and safe in `beforeunload`.
- **`format(shortcutId)`** → `string`  
  Return the formatted label for a tracked shortcut ID. If the shortcut is unset or unknown, return `""`.
- **`destroy()`**  
  Remove DOM listeners, disconnect observers, remove injected Clear buttons, clear scheduled timers, and clear tracked shortcuts. This method does not remove shortcuts from the WME SDK. Do not reuse a destroyed instance.
