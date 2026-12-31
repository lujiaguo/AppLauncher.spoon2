// The settings window: a web view showing settings.html, with settings.css and settings.page.js.
//
// The page sends { action, ... } messages and gets plain objects back. Every change is checked
// here again before it is applied, whatever the page has shown.

const { genericMods, checkMods } = require("./config.js")
const menuIcon = require("./menuicon.js")

// The parts of the page. A web view that is given HTML loads no other files, so they are put
// into settings.html in place of the tags that name them.
const PAGE_PARTS = [
    { file: "settings.css", tag: '<link rel="stylesheet" href="settings.css">', element: "style" },
    { file: "settings.page.js", tag: '<script src="settings.page.js"></script>', element: "script" },
]

const TITLE = "AppLauncher"
const SIZE = { w: 560, h: 640 }
const MIN_SIZE = { w: 420, h: 440 }
const CAPTURE_SECONDS = 10
const ICON_SIZE = 64  // shown at 32 points, sharp on a Retina display
const ESCAPE = 53
const PREVIEW_HEIGHT = 40  // shown at 20 points

const SYMBOLS = ["command.square", "command", "square.grid.2x2", "keyboard", "bolt", "star", "paperplane", "macwindow"]
const IMAGE_TYPES = ["png", "jpg", "jpeg", "gif", "tif", "tiff", "heic", "webp", "svg", "pdf", "icns"]

// Spotlight does not list Finder under the application folders.
const FINDER = "/System/Library/CoreServices/Finder.app"
const APP_FOLDERS = ["/Applications", "/System/Applications", "/System/Library/CoreServices/Applications"]

let controller = null
let shown = null         // the open window
let capture = null       // the key recording in progress
let picker = null        // the open file dialog
let symbols = null       // the suggested menu bar icons: [{ icon, image }]
const icons = new Map()  // path → data URL, while the window is open

const same = (a, b) => a.toLowerCase() === b.toLowerCase()
const keyCode = (key) => hs.keycodes.map[key]
const baseName = (path) => path.slice(path.lastIndexOf("/") + 1)
const withoutApp = (name) => name.replace(/\.app$/, "")
// The name Finder shows for an app.
const appName = (path) => withoutApp(hs.fs.displayName(path) ?? baseName(path))

// The US-ANSI character on each key code from 0 to 50; a space where there is none.
const US_KEYS = "asdfhgzxcv bqweryt123465=97-80]ou[ip lj'k;\\,/nm.  `"

// A name for a key that is found in every layout. Chinese layouts call the ` key "·", which other
// layouts do not have, while a US character missing from a layout stands for its US position.
function keyName(code) {
    const name = hs.keycodes.names[code]
    if (name && /^[\x21-\x7e]+$/.test(name)) return name
    return US_KEYS[code]?.trim() || name
}

// Whether macOS or another part of this config uses the key with these modifiers. These are
// warnings: with a left or right modifier, the other side usually keeps the old shortcut.
function outsideConflicts(mods, key) {
    const names = genericMods(mods)
    const found = []
    // hs.hotkey knows no left or right.
    if (hs.hotkey.systemAssigned(names, key)?.enabled) found.push("Conflicts with a macOS shortcut")
    const taken = hs.hotkey.getHotkeys().some((hotkey) => {
        const others = genericMods(hotkey.mods.map((mod) =>
            ({ command: "cmd", "⌘": "cmd", option: "alt", "⌥": "alt", control: "ctrl", "⌃": "ctrl", "⇧": "shift" })[mod.toLowerCase()] ?? mod))
        return hotkey.keyCode === keyCode(key)
            && others.length === names.length && others.every((name) => names.includes(name))
    })
    if (taken) found.push("Conflicts with another Hammerspoon hotkey")
    return found
}

// { error } blocks the key; { warnings } only informs. `replacing` is the key of the
// entry being changed, which does not conflict with itself.
function checkKey(key, replacing = null) {
    const { mods, settingsKey, apps } = controller.get()
    const code = typeof key === "string" ? keyCode(key) : undefined
    if (code === undefined) return { error: "This key is not supported" }
    if (replacing !== null && code === keyCode(replacing)) return { error: null, warnings: outsideConflicts(mods, key) }
    if (code === keyCode(settingsKey)) return { error: "Already used by Open Settings" }
    const owner = apps.find((app) => keyCode(app.key) === code)
    if (owner) return { error: `Already used by ${describe(owner.bundleID).name}` }
    return { error: null, warnings: outsideConflicts(mods, key) }
}

function describe(bundleID) {
    const path = hs.application.pathForBundleID(bundleID)
    return { bundleID, path, name: (path && appName(path)) || bundleID }
}

const preview = (icon) => menuIcon.load(icon, PREVIEW_HEIGHT)?.toDataURL() ?? null

function menuBarState({ visible, icon, template }) {
    symbols ??= SYMBOLS.map((name) => ({ icon: name, image: preview(name) })).filter(({ image }) => image)
    const isFile = menuIcon.isFile(icon)
    return { visible, icon, template, isFile, name: isFile ? baseName(icon) : icon, image: preview(icon), symbols }
}

// What is wrong with a shortcut that is saved.
function problems(mods, key) {
    const inactive = controller.isBound(key) ? [] : ["Not active, the key could not be bound"]
    return [...inactive, ...outsideConflicts(mods, key)]
}

function state() {
    const { mods, settingsKey, apps, menuBar } = controller.get()
    return {
        mods,
        settings: { key: settingsKey, warnings: problems(mods, settingsKey) },
        apps: apps.map(({ key, bundleID }) => ({ key, ...describe(bundleID), warnings: problems(mods, key) })),
        menuBar: menuBarState(menuBar),
    }
}

const apply = (next) => {
    const error = controller.update(next)
    return error ? { error } : state()
}

const applyMenuBar = (changes) => {
    const error = controller.updateMenuBar(changes)
    return error ? { error } : state()
}

// Resolves with the path of an image, or null if the dialog is cancelled.
function pickImage() {
    return new Promise((resolve) => {
        picker = hs.ui.filePicker()
            .message("Choose an image for the menu bar icon")
            .allowedFileTypes(IMAGE_TYPES)
            .onSelection((path) => { picker = null; resolve(path) })
        picker.show()
    })
}

// Reads the lines `mdfind -attr` prints: a path, then `name = value` fields, three spaces apart.
function parseApps(stdout) {
    return stdout.split("\n").flatMap((line) => {
        const [path, ...fields] = line.split("   ")
        const field = fields.find((text) => text.startsWith("kMDItemCFBundleIdentifier = "))
        const bundleID = field?.slice(field.indexOf(" = ") + 3).trim()
        return path.endsWith(".app") && bundleID && bundleID !== "(null)" ? [{ path, bundleID }] : []
    })
}

async function listApps() {
    const folders = [...APP_FOLDERS, `${hs.fs.homeDirectory()}/Applications`]
    let found = []
    try {
        const { stdout } = await hs.task.runAsync("/usr/bin/mdfind", [
            ...folders.flatMap((folder) => ["-onlyin", folder]),
            "-attr", "kMDItemCFBundleIdentifier",
            'kMDItemContentType == "com.apple.application-bundle"',
        ])
        found = parseApps(stdout)
    } catch (err) {
        console.error(`AppLauncher: cannot list applications: ${err}`)
    }
    // Apps that run from elsewhere, or that Spotlight has not indexed.
    for (const app of hs.application.runningApplications()) {
        if (app.kind === "standard" && app.bundleID && app.bundlePath?.endsWith(".app")) {
            found.push({ path: app.bundlePath, bundleID: app.bundleID })
        }
    }
    found.push({ path: FINDER, bundleID: "com.apple.finder" })

    const apps = new Map()
    for (const { path, bundleID } of found) {
        const id = bundleID.toLowerCase()
        if (apps.has(id)) continue
        // `file` lets a localized app also be found by its English name.
        apps.set(id, { path, bundleID, name: appName(path), file: withoutApp(baseName(path)) })
    }
    return { apps: [...apps.values()].sort((a, b) => a.name.localeCompare(b.name)) }
}

function icon(path) {
    if (!icons.has(path)) {
        const image = HSImage.iconForFile(path)
        if (image) image.size = new HSSize(ICON_SIZE, ICON_SIZE)
        icons.set(path, image?.toDataURL() ?? null)
    }
    return icons.get(path)
}

function endCapture(result) {
    if (!capture) return
    const { tap, timer, resolve } = capture
    capture = null
    timer.stop()
    hs.eventtap.removeWatcher(tap)
    controller.resume()
    resolve(result)
}

// Resolves with the next key pressed. It is read here and not in the page, so that combinations
// such as ⌘Q are recorded and not carried out, and the name is right in every keyboard layout.
function captureKey({ replacing }) {
    endCapture({ cancelled: true })
    return new Promise((resolve) => {
        const tap = hs.eventtap.addWatcher([hs.eventtap.eventTypes.keyDown], (event) => {
            const code = event.keyCode
            const key = keyName(code)
            // Remove the tap once its callback has returned.
            hs.timer.doAfter(0.01, () => endCapture(
                code === ESCAPE ? { cancelled: true } : key ? { key, ...checkKey(key, replacing) } : { error: "This key is not supported" }))
            return hs.eventtap.consume
        })
        if (!tap) return resolve({ error: "Could not record a key. Check the Accessibility permission." })
        controller.suspend()
        const timer = hs.timer.doAfter(CAPTURE_SECONDS, () => endCapture({ cancelled: true }))
        capture = { tap, timer, resolve }
        tap.start()
    })
}

const actions = {
    state,
    listApps,
    icons: ({ paths }) => Object.fromEntries(paths.map((path) => [path, icon(path)])),
    captureKey,
    cancelCapture: () => { endCapture({ cancelled: true }); return {} },
    setMods({ mods }) {
        const error = checkMods(mods)
        return error ? { error } : apply({ ...controller.get(), mods })
    },
    add({ key, bundleID }) {
        const { error } = checkKey(key)
        if (error) return { error }
        if (typeof bundleID !== "string" || !hs.application.pathForBundleID(bundleID)) return { error: "App not found" }
        const config = controller.get()
        return apply({ ...config, apps: [...config.apps, { key, bundleID }] })
    },
    remove({ key, bundleID }) {
        const config = controller.get()
        return apply({ ...config, apps: config.apps.filter((app) => !(app.key === key && same(app.bundleID, bundleID))) })
    },
    setMenuVisible: ({ visible }) => applyMenuBar({ visible: visible === true }),
    setMenuTemplate: ({ template }) => applyMenuBar({ template: template === true }),
    setMenuSymbol({ name }) {
        const icon = typeof name === "string" ? name.trim() : ""
        if (!icon || menuIcon.isFile(icon) || !preview(icon)) return { error: `There is no SF Symbol named “${icon}”` }
        return applyMenuBar({ icon })
    },
    async chooseMenuImage() {
        if (picker) return { cancelled: true }
        const icon = await pickImage()
        if (!icon) return { cancelled: true }
        if (!preview(icon)) return { error: "This file is not an image that can be shown" }
        return applyMenuBar({ icon })
    },
    // Moves the entry on one key, an app or the settings, to another.
    setKey({ from, to }) {
        const { error } = checkKey(to, from)
        if (error) return { error }
        const config = controller.get()
        if (from === config.settingsKey) return apply({ ...config, settingsKey: to })
        if (!config.apps.some((app) => app.key === from)) return { error: "Shortcut not found" }
        return apply({ ...config, apps: config.apps.map((app) => app.key === from ? { ...app, key: to } : app) })
    },
}

async function answer(message) {
    try {
        if (!Object.hasOwn(actions, message?.action)) return { error: "Unknown action" }
        return await actions[message.action](message)
    } catch (err) {
        console.error(`AppLauncher: ${message?.action}: ${err}`)
        return { error: `Something went wrong: ${err}` }
    }
}

function focus() {
    const app = hs.application.fromPID(hs.appinfo.pid)
    const win = app?.getWindow(TITLE)
    if (win) win.focus()
    else app?.activate()
}

// Returns the HTML of the page, or null if a file cannot be read.
function readPage() {
    let html = hs.fs.read(`${__dirname}/settings.html`)
    for (const { file, tag, element } of PAGE_PARTS) {
        const content = hs.fs.read(`${__dirname}/${file}`)
        if (!html || !content) return null
        // A function, because "$" has a meaning in a replacement string.
        html = html.replace(tag, () => `<${element}>\n${content}</${element}>`)
    }
    return html
}

function show(launcher) {
    controller = launcher
    if (!shown) {
        const html = readPage()
        const screen = hs.screen.main()?.frame
        if (!html || !screen || typeof hs.ui.webview !== "function") {
            console.error("AppLauncher: cannot open the settings window (the files of the page, the screen or hs.ui.webview is not available)")
            controller.showAlert("Could not open the settings window")
            return
        }
        const view = hs.ui.webview()
            // The page may change the config, so nothing else may load in its place.
            .onNavigationDecision((url) => url === "about:blank")
            .onMessage("launcher", answer)
            .loadHTML(html)
        const w = Math.min(SIZE.w, screen.w)
        const h = Math.min(SIZE.h, screen.h)
        const window = hs.ui.window({ x: screen.x + (screen.w - w) / 2, y: screen.y + (screen.h - h) / 2, w, h })
            .windowTitle(TITLE).allowResize(true)
            // A window cannot be made smaller than its fixed-size content: the rectangle behind
            // the page sets the smallest size.
            .zstack()
                .rectangle().fill("#00000000").frame(MIN_SIZE)
                .webview(view)
            .end()
        shown = window
        // The close button only hides a window.
        window.onHide(() => {
            if (shown !== window) return
            shown = null
            endCapture({ cancelled: true })
            icons.clear()
            window.destroy()
        })
    }
    shown.show()
    hs.timer.doAfter(0.1, focus)
}

// Also ends a recording.
function close() {
    shown?.hide()
}

module.exports = { show, close }
