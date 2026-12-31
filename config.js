// The configuration file: its defaults, what is valid in it, reading and saving.
//
// A configuration is { mods: [modifier], settingsKey, apps: [{ key, bundleID }],
// menuBar: { visible, icon, template } }.

const menuIcon = require("./menuicon.js")

const DEFAULT_MODS = ["rightCmd"]
const DEFAULT_SETTINGS_KEY = "="
// template: draw an image file in the color of the menu bar. SF Symbols always are.
const DEFAULT_MENU_BAR = { visible: true, icon: menuIcon.DEFAULT_ICON, template: false }

const SIDED = ["Cmd", "Alt", "Ctrl", "Shift"]
const MODIFIERS = new Set(SIDED.flatMap((name) => [name.toLowerCase(), `left${name}`, `right${name}`]))

// ["rightCmd", "alt"] → ["cmd", "alt"]
const genericMods = (mods) => [...new Set(mods.map((mod) => mod.replace(/^(left|right)/, "").toLowerCase()))]

// Returns what is wrong with the modifiers, or null.
function checkMods(mods) {
    if (!Array.isArray(mods) || !mods.every((mod) => MODIFIERS.has(mod))) return "Unknown modifier"
    const names = genericMods(mods)
    if (names.length !== mods.length) return "Each modifier can be used only once"
    if (!names.some((name) => name !== "shift")) return "Shift needs command, option or control with it"
    return null
}

// Returns what is wrong with a configuration, or null. Whether a key exists is not checked, since
// that depends on the keyboard layout.
function check({ mods, settingsKey, apps, menuBar }) {
    const modsError = checkMods(mods)
    if (modsError) return `mods: ${modsError}`
    if (typeof settingsKey !== "string") return "expected settingsKey: string"
    if (!Array.isArray(apps) || !apps.every((app) => app && typeof app.key === "string" && typeof app.bundleID === "string")) {
        return "expected apps: [{ key: string, bundleID: string }]"
    }
    if (typeof menuBar.visible !== "boolean" || typeof menuBar.icon !== "string" || typeof menuBar.template !== "boolean") {
        return "expected menuBar: { visible: boolean, icon: string, template: boolean }"
    }
    const keys = [settingsKey, ...apps.map((app) => app.key)].map((key) => key.toLowerCase())
    if (new Set(keys).size !== keys.length) return "a key is used twice"
    return null
}

// Returns the configuration in a file, or the default one if there is no file. Throws if it is not valid.
function read(file) {
    const saved = hs.fs.isFile(file) ? JSON.parse(hs.fs.read(file)) : { mods: DEFAULT_MODS, apps: [] }
    const { mods, settingsKey = DEFAULT_SETTINGS_KEY, apps, menuBar } = saved
    const config = { mods, settingsKey, apps, menuBar: { ...DEFAULT_MENU_BAR, ...menuBar } }
    const error = check(config)
    if (error) throw new Error(error)
    return config
}

// Returns the reason if the file could not be written, or null.
function save(file, config) {
    return hs.fs.write(file, JSON.stringify(config, null, 2) + "\n") ? null : `Could not write ${file}`
}

module.exports = { genericMods, checkMods, read, save }
