import AppKit

// Match the app's paper, ink and blue palette. Finder supplies the actual app
// and Applications icons at the positions configured in package.json.
let width = 660
// Reserve space below the artwork for Finder's optional path and status bars.
let height = 500
let paper = NSColor(srgbRed: 246 / 255, green: 247 / 255, blue: 249 / 255, alpha: 1)
let ink = NSColor(srgbRed: 32 / 255, green: 42 / 255, blue: 53 / 255, alpha: 1)
let muted = NSColor(srgbRed: 101 / 255, green: 113 / 255, blue: 128 / 255, alpha: 1)
let blue = NSColor(srgbRed: 40 / 255, green: 121 / 255, blue: 181 / 255, alpha: 1)
let rule = NSColor(srgbRed: 226 / 255, green: 230 / 255, blue: 235 / 255, alpha: 1)

for scale in [1, 2] {
    guard let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: width * scale, pixelsHigh: height * scale,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
    ), let context = NSGraphicsContext(bitmapImageRep: bitmap) else {
        fatalError("Cannot create DMG background bitmap")
    }
    bitmap.size = NSSize(width: width, height: height)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    context.cgContext.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
    paper.setFill()
    NSRect(x: 0, y: 0, width: width, height: height).fill()

    func text(_ value: String, top: CGFloat, size: CGFloat, weight: NSFont.Weight,
              color: NSColor, alignment: NSTextAlignment = .left) {
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = alignment
        let attributes: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: size, weight: weight),
            .foregroundColor: color,
            .paragraphStyle: paragraph,
        ]
        (value as NSString).draw(
            in: NSRect(x: 44, y: CGFloat(height) - top - size * 1.5,
                       width: CGFloat(width) - 88, height: size * 1.5),
            withAttributes: attributes
        )
    }

    text("Margin", top: 32, size: 36, weight: .bold, color: ink)
    text("A little space for better reviews.", top: 85, size: 15, weight: .regular, color: muted)
    rule.setFill()
    NSRect(x: 44, y: height - 132, width: width - 88, height: 1).fill()

    // Directional arrow between the two native Finder icons.
    blue.setStroke()
    let arrow = NSBezierPath()
    arrow.lineWidth = 2.5
    arrow.lineCapStyle = .round
    arrow.lineJoinStyle = .round
    arrow.move(to: NSPoint(x: 304, y: height - 236))
    arrow.line(to: NSPoint(x: 356, y: height - 236))
    arrow.move(to: NSPoint(x: 345, y: height - 225))
    arrow.line(to: NSPoint(x: 356, y: height - 236))
    arrow.line(to: NSPoint(x: 345, y: height - 247))
    arrow.stroke()

    text("Drag Margin to Applications", top: 339, size: 19, weight: .semibold,
         color: ink, alignment: .center)
    text("Then open Margin from your Applications folder.", top: 376, size: 13,
         weight: .regular, color: muted, alignment: .center)
    NSGraphicsContext.restoreGraphicsState()

    guard let png = bitmap.representation(using: .png, properties: [:]) else {
        fatalError("Cannot encode DMG background")
    }
    let suffix = scale == 2 ? "@2x" : ""
    let destination = URL(fileURLWithPath: "build/dmg-background\(suffix).png")
    try png.write(to: destination)
    print("Generated \(destination.lastPathComponent) (\(width * scale) × \(height * scale))")
}
