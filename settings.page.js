// The script of settings.html. settings.js answers its calls.
"use strict"
const $ = (id) => document.getElementById(id)
const MODS = [["Cmd", "command"], ["Alt", "option"], ["Ctrl", "control"], ["Shift", "shift"]]
const SIDES = [["left", "Left"], ["right", "Right"], ["", "Either"]]
const KEY_NAMES = { space: "Space", return: "↩", tab: "⇥", delete: "⌫", forwarddelete: "⌦", left: "←", right: "→", up: "↑", down: "↓" }

// Every answer is an object; one with `error` means nothing was changed.
async function call(action, args = {}) {
    try {
        return await webkit.messageHandlers.launcher.postMessage({ action, ...args })
    } catch (err) {
        return { error: String(err) }
    }
}

function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props)
    node.append(...children.filter((child) => child != null))
    return node
}

const keyLabel = (key) => KEY_NAMES[key] ?? key.toUpperCase()

// "rightCmd" ↔ { side: "right", name: "Cmd" }; "cmd" ↔ { side: "", name: "Cmd" }
function parseMod(mod) {
    const side = mod.match(/^(left|right)/)?.[0] ?? ""
    return { side, name: MODS.find(([name]) => name.toLowerCase() === mod.slice(side.length).toLowerCase())[0] }
}
const joinMod = ({ side, name }) => side ? side + name : name.toLowerCase()

// Icons are asked for as they scroll into view, a few at a time.
const icons = new Map()
let wanted = new Set()
const setIcon = (img) => { if (icons.get(img.dataset.path)) img.src = icons.get(img.dataset.path) }
const watcher = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue
        watcher.unobserve(target)
        if (icons.has(target.dataset.path)) { setIcon(target); continue }
        if (!wanted.size) setTimeout(loadIcons)
        wanted.add(target.dataset.path)
    }
})
async function loadIcons() {
    const paths = [...wanted]
    wanted = new Set()
    const found = await call("icons", { paths })
    if (found.error) return
    for (const path of paths) icons.set(path, found[path])
    for (const img of document.querySelectorAll("img[data-path]")) if (!img.getAttribute("src")) setIcon(img)
}
function iconOf(path) {
    const img = el("img", { className: "icon", alt: "" })
    if (path) { img.dataset.path = path; watcher.observe(img) }
    return img
}

let state = { mods: [], settings: null, apps: [] }

function select(className, label, options, value, onchange) {
    const node = el("select", { className, ariaLabel: label, onchange: () => onchange(node.value) },
        ...options.map(([value, text]) => el("option", { value, textContent: text })))
    node.value = value
    return node
}

const saveMods = async (mods) => settle(await call("setMods", { mods: mods.map(joinMod) }))
const unusedMods = (mods) => MODS.filter(([name]) => !mods.some((mod) => mod.name === name))

function renderMods() {
    const mods = state.mods.map(parseMod)
    const unused = unusedMods(mods)
    const change = (index, part) => saveMods(mods.map((mod, i) => i === index ? { ...mod, ...part } : mod))
    $("mods").replaceChildren(...mods.map((mod, index) => {
        const names = MODS.filter(([name]) => name === mod.name || unused.some(([other]) => other === name))
        return el("div", { className: "row" },
            el("div", { className: "pair" },
                select("side", "Side", SIDES, mod.side, (side) => change(index, { side })),
                select("name", "Modifier", names, mod.name, (name) => change(index, { name }))),
            el("button", {
                className: "plain delete", textContent: "Delete", disabled: mods.length === 1,
                title: mods.length === 1 ? "At least one modifier is needed" : "",
                onclick: () => saveMods(mods.filter((other) => other !== mod)),
            }))
    }))
    $("newMod").disabled = !unused.length
}

const warningLine = (warnings) => warnings.length ? el("div", { className: "warn", textContent: `⚠ ${warnings.join("; ")}` }) : null

// Makes a button record the next key pressed. A second click, or leaving the button, cancels.
// Returns an object whose `active` tells whether it is recording.
function recordOnClick(button, { prompt, args, onStart, onAnswer }) {
    const recorder = { active: false, cancel: () => { if (recorder.active) call("cancelCapture") } }
    // Keeps a second click from also ending the recording through blur.
    button.onmousedown = (event) => event.preventDefault()
    button.onblur = recorder.cancel
    button.onclick = async () => {
        if (recorder.active) { recorder.cancel(); return }
        const label = button.textContent
        recorder.active = true
        button.textContent = prompt
        button.classList.add("on")
        onStart?.()
        // WebKit does not focus a button that is clicked, and leaving it ends the recording.
        button.focus()
        const answer = await call("captureKey", args)
        recorder.active = false
        button.textContent = label
        button.classList.remove("on")
        onAnswer(answer)
    }
    return recorder
}

// The key of an entry. Click it to press another one.
function keyButton(name, key) {
    const cap = el("button", { className: "cap", textContent: keyLabel(key), title: "Click to change the key", ariaLabel: `${name}: key ${keyLabel(key)}, click to change` })
    recordOnClick(cap, {
        prompt: "Press a key…",
        args: { replacing: key },
        async onAnswer(answer) {
            if (answer.error) settle(answer)
            else if (!answer.cancelled && answer.key !== key) settle(await call("setKey", { from: key, to: answer.key }))
        },
    })
    return cap
}

// The entry that opens this window. Its key can be changed, but it cannot be deleted.
function settingsRow({ key, warnings }) {
    const image = document.createElement("template")
    image.innerHTML = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="3"/><circle cx="8" cy="17" r="3"/></svg>'
    return el("div", { className: "row" }, image.content,
        el("div", { className: "grow" },
            el("div", { className: "name", textContent: "Open Settings" }),
            el("div", { className: "id", textContent: "Built in, cannot be deleted" }),
            warningLine(warnings)),
        keyButton("Open Settings", key), el("span", { className: "noDelete" }))
}

function appRow(app) {
    const remove = el("button", { className: "plain delete", textContent: "Delete", ariaLabel: `Delete ${app.name}`, onclick: () => removeApp(app) })
    return el("div", { className: "row" }, iconOf(app.path),
        el("div", { className: "grow" },
            el("div", { className: "name", textContent: app.name }),
            el("div", { className: "id", textContent: app.bundleID }),
            warningLine([...(app.path ? [] : ["App not found, it may have been removed"]), ...app.warnings])),
        keyButton(app.name, app.key), remove)
}

// Shows an image, or its shape in the text color.
function drawGlyph(node, image, tinted) {
    const url = image ? `url("${image}")` : ""
    node.classList.toggle("tinted", !!image && tinted)
    node.style.backgroundImage = tinted ? "" : url
    node.style.maskImage = tinted ? url : ""
    return node
}

function renderMenuBar({ visible, icon, template, isFile, name, image, symbols }) {
    $("menuVisible").checked = visible
    drawGlyph($("menuGlyph"), image, template || !isFile)
    $("menuName").textContent = name
    $("menuName").title = icon
    $("menuMissing").hidden = !!image
    $("menuTemplateRow").hidden = !isFile
    $("menuTemplate").checked = template
    $("symbols").replaceChildren(...symbols.map((symbol) => {
        const button = el("button", { title: symbol.icon, ariaLabel: symbol.icon, ariaPressed: String(symbol.icon === icon), onclick: () => useSymbol(symbol.icon) },
            drawGlyph(el("span", { className: "glyph" }), symbol.image, true))
        button.classList.toggle("on", symbol.icon === icon)
        return button
    }))
    $("menuHidden").hidden = visible
    const mods = state.mods.map(parseMod).map(({ side, name }) => `${side} ${MODS.find(([id]) => id === name)[1]}`.trim())
    $("menuHidden").textContent = `To open this window without the icon, press ${[...mods, keyLabel(state.settings.key)].join(" + ")}.`
}

const useSymbol = async (name) => settle(await call("setMenuSymbol", { name }))

function render(next) {
    state = next
    if (!state.settings) return
    renderMods()
    $("modsWarning").hidden = !(state.mods.length === 1 && state.mods[0] === "cmd")
    const apps = [...state.apps].sort((a, b) => a.key.localeCompare(b.key))
    $("apps").replaceChildren(settingsRow(state.settings), ...apps.map(appRow))
    renderMenuBar(state.menuBar)
}

let toastTimer
function toast(text, undo) {
    clearTimeout(toastTimer)
    const [label, button] = $("toast").children
    label.textContent = text
    button.hidden = !undo
    button.onclick = () => { $("toast").hidden = true; undo() }
    $("toast").hidden = false
    toastTimer = setTimeout(() => { $("toast").hidden = true }, 6000)
}

// Shows the result of a change: the new state, or why there is none.
function settle(answer) {
    $("toast").hidden = true
    if (answer.error) { toast(answer.error); render(state) } else render(answer)
    return !answer.error
}

async function removeApp({ key, bundleID, name }) {
    if (settle(await call("remove", { key, bundleID }))) {
        toast(`Deleted ${name}`, async () => settle(await call("add", { key, bundleID })))
    }
}

// Scroll bars show while scrolling.
const scrollTimers = new Map()
document.addEventListener("scroll", ({ target }) => {
    if (!target.classList) return
    target.classList.add("scrolling")
    clearTimeout(scrollTimers.get(target))
    scrollTimers.set(target, setTimeout(() => target.classList.remove("scrolling"), 900))
}, true)

// The dialog for a new entry
let installed = []
let matches = []
let chosen = null    // the app picked in the list
let picked = null    // the key, once it is free
let session = 0      // tells a late answer that its dialog has gone

function status(text, kind = "") {
    $("status").textContent = text
    $("status").className = `hint ${kind}`
}

function updateForm() {
    if (!recorder.active) $("record").textContent = picked ? keyLabel(picked) : "Click to record a key"
    $("add").disabled = recorder.active || !picked || !chosen
}

let recordingSession = 0  // the dialog the recording belongs to
const recorder = recordOnClick($("record"), {
    prompt: "Press a key (Esc to cancel)",
    onStart() {
        recordingSession = session
        status("Press just the key, without the modifiers")
        updateForm()
    },
    onAnswer(answer) {
        if (recordingSession === session) showRecorded(answer)
        updateForm()
    },
})

function showRecorded(answer) {
    if (answer.cancelled) {
        status("")
    } else if (answer.error) {
        picked = null
        status(answer.key ? `${keyLabel(answer.key)}: ${answer.error}` : answer.error, "bad")
    } else {
        picked = answer.key
        if (answer.warnings.length) status(`⚠ ${answer.warnings.join("; ")}. You can still add it, but one of the two may not work.`, "warn")
        else status("No conflicts")
        $("search").focus()
    }
}

function choose(app, scroll) {
    chosen = app
    for (const node of $("options").querySelectorAll(".option")) {
        const on = node.app === app
        node.setAttribute("aria-selected", on)
        if (on) {
            $("search").setAttribute("aria-activedescendant", node.id)
            if (scroll) node.scrollIntoView({ block: "nearest" })
        }
    }
    if (!app) $("search").removeAttribute("aria-activedescendant")
    updateForm()
}

function filter() {
    const words = $("search").value.toLowerCase().split(/\s+/).filter(Boolean)
    // Nearly every bundle ID has "com" in it, so short words are looked for in the names only.
    const text = (app, word) => `${app.name} ${app.file} ${word.length > 3 ? app.bundleID : ""}`.toLowerCase()
    matches = installed.filter((app) => words.every((word) => text(app, word).includes(word)))
    // Names that start with what was typed come first.
    const first = (app) => words.length && [app.name, app.file].some((name) => name.toLowerCase().startsWith(words[0])) ? 0 : 1
    matches.sort((a, b) => first(a) - first(b))
    $("options").replaceChildren(...matches.map((app, index) => {
        const bound = state.apps.filter((other) => other.bundleID.toLowerCase() === app.bundleID.toLowerCase())
        const node = el("div", { className: "option", id: `option-${index}`, role: "option", app, onclick: () => choose(app) },
            iconOf(app.path),
            el("div", { className: "grow" },
                el("div", { className: "name", textContent: app.name }),
                el("div", { className: "id", textContent: app.bundleID })),
            bound.length ? el("span", { className: "id", textContent: `Key: ${bound.map(({ key }) => keyLabel(key)).join(", ")}` }) : null)
        return node
    }))
    if (!matches.length) $("options").append(el("div", { className: "empty", textContent: installed.length ? "No matching apps" : "Loading apps…" }))
    $("options").scrollTop = 0
    choose(matches.includes(chosen) ? chosen : words.length ? matches[0] ?? null : null, true)
}

async function openDialog() {
    const mine = ++session
    picked = chosen = null
    $("search").value = $("addError").textContent = ""
    status("")
    filter()
    $("toast").hidden = true
    $("dialog").showModal()
    $("search").focus()
    // The last list is shown at once, and read again behind it.
    const answer = await call("listApps")
    if (mine !== session) return
    if (answer.error) { $("addError").textContent = answer.error; return }
    const before = chosen?.bundleID
    installed = answer.apps
    chosen = installed.find((app) => app.bundleID === before) ?? null
    filter()
}

$("newMod").onclick = () => {
    const mods = state.mods.map(parseMod)
    saveMods([...mods, { side: "", name: unusedMods(mods)[0][0] }])
}
$("menuVisible").onchange = async (event) => settle(await call("setMenuVisible", { visible: event.target.checked }))
$("menuTemplate").onchange = async (event) => settle(await call("setMenuTemplate", { template: event.target.checked }))
$("menuImage").onclick = async () => {
    const answer = await call("chooseMenuImage")
    if (!answer.cancelled) settle(answer)
}
$("symbolForm").onsubmit = async (event) => {
    event.preventDefault()
    if (await useSymbol($("symbolName").value)) $("symbolName").value = ""
}
$("new").onclick = openDialog
$("cancel").onclick = () => $("dialog").close()
$("search").oninput = filter
$("dialog").onclose = () => {
    session++
    recorder.cancel()
}
$("search").onkeydown = (event) => {
    if (event.isComposing || event.keyCode === 229) return
    if (event.key === "Enter") submit()
    if (!["ArrowDown", "ArrowUp"].includes(event.key) || !matches.length) return
    event.preventDefault()
    const at = matches.indexOf(chosen)
    const to = event.key === "ArrowDown" ? at + 1 : at < 0 ? matches.length - 1 : at - 1
    choose(matches[Math.max(0, Math.min(matches.length - 1, to))], true)
}
async function submit() {
    if ($("add").disabled) return
    $("add").disabled = true
    const { name, bundleID } = chosen
    const answer = await call("add", { key: picked, bundleID })
    if (answer.error) { $("addError").textContent = answer.error; updateForm(); return }
    render(answer)
    $("dialog").close()
    toast(`Added ${name}`)
}

$("add").onclick = submit
call("state").then(settle)
