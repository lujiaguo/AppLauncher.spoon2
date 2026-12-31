// AppLauncher: hold a modifier (the right ⌘ key at first) and press a key to toggle an app:
//   - not running, or running without a window → open it (`open -b`, which also
//     asks a windowless running app to reopen a window, like clicking its Dock icon)
//   - frontmost → hide it
//   - otherwise → bring its main window forward
//
// The modifiers and keys are edited in a settings window (settings.js), which the menu bar icon
// and a key of its own open. They are kept in a JSON file outside the Spoon, so an update of the
// Spoon leaves them alone.

const settings = require("./settings.js")

const DEFAULT_MODS = ["rightCmd"]
const DEFAULT_SETTINGS_KEY = "`"
const launching = new Set()

function alert(message, seconds = 2) {
    hs.ui.alert(message).duration(seconds).show()
}

function open(bundleID) {
    if (launching.has(bundleID)) return
    launching.add(bundleID)
    hs.task.runAsync("/usr/bin/open", ["-b", bundleID])
        // runAsync rejects when `open` exits with a non-zero status.
        .catch((err) => {
            console.error(`AppLauncher: cannot open ${bundleID}: ${err?.stderr?.trim() || err}`)
            alert(`Could not open ${bundleID}`)
        })
        .finally(() => launching.delete(bundleID))
}

function standardWindow(app) {
    const candidates = [app.focusedWindow, app.mainWindow, ...app.allWindows]
    return candidates.find((win) => win && win.isStandard) ?? null
}

function toggle(bundleID) {
    const app = hs.application.matchingBundleID(bundleID)
    if (!app) return open(bundleID)

    const win = standardWindow(app)
    if (!win) return open(bundleID)

    if (app.isActive) {
        app.hide()
        return
    }
    if (win.isMinimized) win.unminimize()
    if (!win.focus()) app.activate()
}

// mapping: { key: bundleID or function }. Returns the bound hotkeys.
function bind(mapping, mods) {
    return Object.entries(mapping).map(([key, target]) => {
        const action = typeof target === "function" ? target : () => toggle(target)
        // Fire on press only; ignore key repeats while the combination is held.
        let held = false
        const hotkey = hs.eventtap.bindHotkey(mods, key,
            () => { if (!held) { held = true; action() } },
            () => { held = false })
        if (!hotkey) console.error(`AppLauncher: cannot bind ${mods.join("+")}+${key}`)
        return hotkey
    }).filter(Boolean)
}

// The live configuration: { mods: [modifier], settingsKey, apps: [{ key, bundleID }] }
let config = null
let hotkeys = []
let menu = null      // the menu bar icon, while the launcher runs
let path = ""        // the file the configuration was read from

function unbindAll() {
    for (const hotkey of hotkeys) hs.eventtap.removeHotkey(hotkey)
    hotkeys = []
}

// Replaces the bound hotkeys. Returns false if any of them could not be bound.
function rebind({ mods, settingsKey, apps }) {
    unbindAll()
    const mapping = Object.fromEntries(apps.map(({ key, bundleID }) => [key, bundleID]))
    hotkeys = bind({ ...mapping, [settingsKey]: showSettings }, mods)
    return hotkeys.length === apps.length + 1 // + settingsKey
}

function readConfig() {
    if (!hs.fs.isFile(path)) return { mods: DEFAULT_MODS, settingsKey: DEFAULT_SETTINGS_KEY, apps: [] }
    const { mods, settingsKey = DEFAULT_SETTINGS_KEY, apps } = JSON.parse(hs.fs.read(path))
    if (!Array.isArray(mods) || !mods.length || typeof settingsKey !== "string" || !Array.isArray(apps)
        || !apps.every((app) => app && typeof app.key === "string" && typeof app.bundleID === "string")) {
        throw new Error("expected { mods: [string], settingsKey: string, apps: [{ key, bundleID }] }")
    }
    if (new Set([settingsKey, ...apps.map((app) => app.key)]).size !== apps.length + 1) throw new Error("a key is used twice")
    return { mods, settingsKey, apps }
}

// What the settings window uses to read and change the launcher.
const controller = {
    get: () => config,
    // Binds and saves a new configuration. On failure the old one stays, and the reason is returned.
    update(next) {
        let error = null
        if (!rebind(next)) error = "Some keys could not be bound, so nothing was saved. Check the Accessibility permission and the key names in the configuration file."
        else if (!hs.fs.write(path, JSON.stringify(next, null, 2) + "\n")) error = `Could not write ${path}`
        if (error) rebind(config)
        else config = next
        return error
    },
    // While a key is being recorded, the launcher must not react to it.
    suspend: unbindAll,
    resume: () => rebind(config),
}

const spoon = module.exports = {
    // Where the modifiers and keys are kept. Set it before start(); null means app-launcher.json
    // in the Hammerspoon 2 config directory.
    configPath: null,
    start, stop, showSettings, toggle,
}

// Opens the settings window. Does nothing unless the launcher runs.
function showSettings() {
    if (menu) settings.show(controller)
    return spoon
}

// Reads the configuration, binds the keys and adds the menu bar icon.
function start() {
    if (menu) return spoon
    path = spoon.configPath ?? `${hs.appinfo.configDir}/app-launcher.json`
    // Follow a symlink, so that saving does not replace it.
    path = hs.fs.pathToAbsolute(path) ?? path
    try {
        config = readConfig()
    } catch (err) {
        // Stop here: the settings window would overwrite the file.
        console.error(`AppLauncher: ${path}: ${err}`)
        alert("The AppLauncher configuration file is not valid. No keys are active.", 5)
        return spoon
    }
    rebind(config)
    menu = hs.menubar.create(false, "AppLauncher")
    menu.setIcon(HSImage.fromSymbol("command.square"))
    menu.setTooltip("AppLauncher Settings")
    menu.setClickCallback(showSettings)
    return spoon
}

// Closes the settings window, unbinds the keys and removes the menu bar icon.
function stop() {
    if (!menu) return spoon
    settings.close()
    unbindAll()
    menu.destroy()
    menu = null
    return spoon
}
