// AppLauncher: hold a modifier (the right ⌘ key at first) and press a key to toggle an app:
//   - not running, or running without a window → open it (`open -b`, which also
//     asks a windowless running app to reopen a window, like clicking its Dock icon)
//   - frontmost → hide it
//   - otherwise → bring its main window forward
//
// The modifiers and keys are edited in a settings window (settings.js), which the menu bar icon
// and a key of its own open. They are kept in a JSON file outside the Spoon, so an update of the
// Spoon leaves them alone.

const configFile = require("./config.js")
const settings = require("./settings.js")
const menuIcon = require("./menuicon.js")

const MENU_ICON_HEIGHT = 18
const NOT_RUNNING = "AppLauncher is not running"
const launching = new Set()

function showAlert(message, seconds = 2) {
    hs.ui.alert(message).duration(seconds).show()
}

function openApp(bundleID) {
    if (launching.has(bundleID)) return
    launching.add(bundleID)
    hs.task.runAsync("/usr/bin/open", ["-b", bundleID])
        // runAsync rejects when `open` exits with a non-zero status.
        .catch((err) => {
            console.error(`AppLauncher: cannot open ${bundleID}: ${err?.stderr?.trim() || err}`)
            showAlert(`Could not open ${bundleID}`)
        })
        .finally(() => launching.delete(bundleID))
}

function standardWindow(app) {
    // Each of these asks the app, so ask for the next one only when it is needed.
    const focused = app.focusedWindow
    if (focused?.isStandard) return focused
    const main = app.mainWindow
    if (main?.isStandard) return main
    return app.allWindows.find((win) => win?.isStandard) ?? null
}

function toggle(bundleID) {
    const app = hs.application.matchingBundleID(bundleID)
    if (!app) return openApp(bundleID)

    const win = standardWindow(app)
    if (!win) return openApp(bundleID)

    if (app.isActive) {
        app.hide()
        return
    }
    if (win.isMinimized) win.unminimize()
    if (!win.focus()) app.activate()
}

// Returns the hotkey, or null if it could not be bound.
function bind(mods, key, action) {
    // Fire on press only; ignore key repeats while the combination is held.
    let held = false
    const hotkey = hs.eventtap.bindHotkey(mods, key,
        () => { if (!held) { held = true; action() } },
        () => { held = false })
    if (!hotkey) console.error(`AppLauncher: cannot bind ${mods.join("+")}+${key}`)
    return hotkey
}

let config = null         // the live configuration, as config.js describes it
let configPath = ""       // the file it was read from
let hotkeys = []
let unbound = new Set()   // the keys that could not be bound
let menu = null           // the menu bar icon, shown or hidden, while the launcher runs

function unbindAll() {
    for (const hotkey of hotkeys) hs.eventtap.removeHotkey(hotkey)
    hotkeys = []
}

// Replaces the bound hotkeys, and shows or hides the menu bar icon to match.
function rebind(next) {
    const { mods, settingsKey, apps } = next
    unbindAll()
    unbound = new Set()
    const add = (key, action) => {
        const hotkey = bind(mods, key, action)
        if (hotkey) hotkeys.push(hotkey)
        else unbound.add(key)
    }
    for (const { key, bundleID } of apps) add(key, () => toggle(bundleID))
    add(settingsKey, showSettings)
    showOrHideMenu(next)
}

// Without its key, the icon is the only way to the settings.
function showOrHideMenu({ settingsKey, menuBar }) {
    if (menuBar.visible || unbound.has(settingsKey)) menu.show()
    else menu.hide()
}

function drawMenuIcon({ icon, template }) {
    let image = menuIcon.load(icon, MENU_ICON_HEIGHT)
    if (image) {
        image.template = template || !menuIcon.isFile(icon)
    } else {
        console.error(`AppLauncher: cannot load the menu bar icon ${icon}`)
        image = HSImage.fromSymbol(menuIcon.DEFAULT_ICON)
    }
    menu.setIcon(image)
}

// What the settings window uses to read and change the launcher. The changes return the reason
// if they fail, and the old configuration stays.
const controller = {
    get: () => config,
    isBound: (key) => !unbound.has(key),
    // Binds and saves a new configuration. Keys that did not work before may still not work, so
    // that one of them cannot block the changes that would repair the others.
    update(next) {
        if (!menu) return NOT_RUNNING
        const before = unbound
        rebind(next)
        const error = [...unbound].every((key) => before.has(key))
            ? configFile.save(configPath, next)
            : "Some keys could not be bound, so nothing was saved. Check the Accessibility permission and the key names in the configuration file."
        if (error) rebind(config)
        else config = next
        return error
    },
    // Saves and shows changes to the menu bar icon.
    updateMenuBar(changes) {
        if (!menu) return NOT_RUNNING
        if (changes.visible === false && unbound.has(config.settingsKey)) return "The Open Settings shortcut is not active, so the icon has to stay"
        const next = { ...config, menuBar: { ...config.menuBar, ...changes } }
        const error = configFile.save(configPath, next)
        if (error) return error
        config = next
        drawMenuIcon(config.menuBar)
        showOrHideMenu(config)
        return null
    },
    // While a key is being recorded, the launcher must not react to it.
    suspend: unbindAll,
    // A recording may end because the launcher stops, and then the keys stay unbound.
    resume() { if (menu) rebind(config) },
    showAlert,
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

// Reads the configuration, binds the keys and adds the menu bar icon, unless it is set to be hidden.
function start() {
    if (menu) return spoon
    configPath = spoon.configPath ?? `${hs.appinfo.configDir}/app-launcher.json`
    // Follow a symlink, so that saving does not replace it.
    configPath = hs.fs.pathToAbsolute(configPath) ?? configPath
    try {
        config = configFile.read(configPath)
    } catch (err) {
        // Stop here: the settings window would overwrite the file.
        console.error(`AppLauncher: ${configPath}: ${err}`)
        showAlert("The AppLauncher configuration file is not valid. No keys are active.", 5)
        return spoon
    }
    menu = hs.menubar.create(true, "AppLauncher")
    menu.setTooltip("AppLauncher Settings")
    menu.setClickCallback(showSettings)
    drawMenuIcon(config.menuBar)
    rebind(config)
    return spoon
}

// Closes the settings window, unbinds the keys and removes the menu bar icon.
function stop() {
    if (!menu) return spoon
    menu.destroy()
    menu = null
    unbindAll()
    settings.close()
    return spoon
}
