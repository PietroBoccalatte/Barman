// Renders an SF Symbol as a big centred white-on-transparent PNG, used by make_icon.py so the app icon
// shows the same symbol as the rest of the app.   swift Tools/render_symbol.swift sparkle out.png
import AppKit

let args = CommandLine.arguments
guard args.count >= 3 else { FileHandle.standardError.write(Data("usage: render_symbol <name> <out.png>\n".utf8)); exit(2) }
guard let base = NSImage(systemSymbolName: args[1], accessibilityDescription: nil),
      let img = base.withSymbolConfiguration(NSImage.SymbolConfiguration(pointSize: 600, weight: .bold)) else { exit(1) }
let px = 1024
guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8,
                                 samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                 colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
      let ctx = NSGraphicsContext(bitmapImageRep: rep) else { exit(1) }
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = ctx
let s = img.size
let box = Double(px) * 0.50                      // the glyph fills about half the icon
let sc = min(box / Double(s.width), box / Double(s.height))
let w = CGFloat(Double(s.width) * sc), h = CGFloat(Double(s.height) * sc)
img.draw(in: NSRect(x: (CGFloat(px) - w) / 2, y: (CGFloat(px) - h) / 2, width: w, height: h))
NSGraphicsContext.restoreGraphicsState()
guard let png = rep.representation(using: .png, properties: [:]) else { exit(1) }
try png.write(to: URL(fileURLWithPath: args[2]))
