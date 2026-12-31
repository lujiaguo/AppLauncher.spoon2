// The image of the menu bar icon.
//
// An icon is a string: the path of an image file if it starts with / or ~, otherwise the name of
// an SF Symbol.

const DEFAULT_ICON = "command.square"

const isFile = (icon) => /^[/~]/.test(icon)

// Returns the image at a height in points, or null if there is none.
function load(icon, height) {
    const path = isFile(icon) ? hs.fs.pathToAbsolute(icon) : null
    const image = isFile(icon) ? path && HSImage.fromPath(path) : HSImage.fromSymbol(icon)
    if (!image) return null
    const { w, h } = image.size
    if (!(w > 0 && h > 0)) return null
    image.size = new HSSize(w * height / h, height)
    return image
}

module.exports = { DEFAULT_ICON, isFile, load }
