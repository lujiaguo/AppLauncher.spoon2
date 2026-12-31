# AppLauncher

A [Hammerspoon 2](https://github.com/cmsj/Hammerspoon2) Spoon that opens, switches to and hides apps: hold a modifier and press a key.

- The app is not running, or has no window: it opens
- The app is in front: it hides
- Otherwise: its window comes to the front

The modifier is the right ⌘ key at first. Modifiers and shortcuts are edited in a settings window, and changes apply at once.

## Requirements

- macOS 26 or later (the settings window uses `hs.ui.webview`)
- Hammerspoon 2 2.0.1 or later, with the Accessibility permission

## Installation

Add this to your Hammerspoon 2 `init.js`:

```js
hs.spoons.use("AppLauncher", {
    source: "lujiaguo/AppLauncher.spoon2",
    start: true,
}).catch((err) => console.error(`AppLauncher: ${err}`))
```

## Usage

Press right ⌘ + `` ` ``, or click the menu bar icon, to open the settings. When the icon is hidden, use the key, or run `showSettings()`. The icon still shows if that key cannot be bound.

- **Modifiers**: combine command, option, control and shift, each on the left, the right or either side. Shift cannot be used alone.
- **Shortcuts**: click Add for a new one, or click a key to change it.
- **Menu Bar Icon**: pick a suggested icon, enter the name of any [SF Symbol](https://developer.apple.com/sf-symbols/), choose an image file, or hide the icon. An image is read from where it is, so keep the file there.
- **Conflicts**: a key that another shortcut uses is refused. A conflict with macOS or an `hs.hotkey` hotkey gives a warning. Shortcuts of other apps are not detected.

## Configuration

Settings are saved in `app-launcher.json` in the Hammerspoon 2 config directory. Use `config` to keep them elsewhere:

```js
hs.spoons.use("AppLauncher", {
    config: { configPath: "~/Documents/app-launcher.json" },
    start: true,
})
```

## Methods

| Method | What it does |
| --- | --- |
| `start()` | Reads the settings, binds the keys and shows the menu bar icon, unless it is hidden in the settings |
| `stop()` | Unbinds the keys, removes the menu bar icon and closes the settings window |
| `showSettings()` | Opens the settings window |
| `toggle(bundleID)` | Opens, switches to or hides an app |

## License

[MIT](LICENSE)
