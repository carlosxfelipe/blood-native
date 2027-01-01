import Foundation
import UniformTypeIdentifiers

func rejects(_ line: Int = #line, _ body: () throws -> Void) {
    do { try body(); fatalError("Expected rejection on line \(line)") } catch {}
}

let one = try PickOptions([], images: false)
precondition(one.limit == 1 && one.types == [.data])
let many = try PickOptions([["multiple": true, "type": ["image/*", "application/pdf"]]], images: false)
precondition(many.limit == 10 && many.types == [.image, .pdf])
let selection = try PickOptions([["allowsMultipleSelection": true, "selectionLimit": 3]], images: true)
precondition(selection.limit == 3 && selection.types == [.image])
for args: [Any] in [["bad"], [["type": []]], [["selectionLimit": 11]], [["type": "../foo"]], [["multiple": "yes"]], [["copyToCacheDirectory": false]]] {
    rejects { _ = try PickOptions(args, images: false) }
}

let fm = FileManager.default
let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try fm.createDirectory(at: root, withIntermediateDirectories: false)
defer { try? fm.removeItem(at: root) }
let text = root.appendingPathComponent("demo.txt")
let content = Data("Hi".utf8)
try content.write(to: text)
let link = root.appendingPathComponent("link.txt")
try fm.createSymbolicLink(at: link, withDestinationURL: text)
let batch = PickBatch(root: root, bytes: 4)
rejects { try batch.add(link, images: false) }
rejects { try batch.add(root, images: false) }
try batch.add(text, images: false)
try batch.add(text, images: false)
rejects { try batch.add(text, images: false) }
precondition(batch.assets.count == 2)
let urls = batch.assets.map { URL(string: $0["uri"] as! String)! }
precondition(urls[0] != urls[1])
for url in urls {
    let data = try Data(contentsOf: url)
    precondition(data == content && url != text && url.path.hasPrefix(root.path))
}
batch.remove()
precondition(!fm.fileExists(atPath: urls[0].path) && fm.fileExists(atPath: text.path))

let images = PickBatch(root: root)
rejects { try images.add(text, images: true) }
let png = root.appendingPathComponent("pixel.png")
let pixel = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")!
try pixel.write(to: png)
try images.add(png, images: true)
precondition(images.assets[0]["width"] as? Int == 1 && images.assets[0]["height"] as? Int == 1)
precondition(images.assets[0]["mimeType"] as? String == "image/png")
images.remove()
print("Passed picker options, file copies, duplicate names, limits, cleanup and image metadata")

precondition(CaptureAccess.status(granted: false, available: true) == 403)
precondition(CaptureAccess.status(granted: true, available: false) == 503)
precondition(CaptureAccess.status(granted: true, available: true) == 200)
#if WITH_Scanner
import AppKit
let cancelled = try JSONSerialization.jsonObject(with: Data(try ScanText.result(nil).utf8)) as! [String: Any]
precondition(cancelled["canceled"] as? Bool == true && cancelled["pages"] is NSNull)
let expected = ["FIRST SAMPLE PAGE", "SECOND SAMPLE PAGE"]
let pages = try ScanText.read(count: 2) { index in
    let image = NSImage(size: NSSize(width: 900, height: 360))
    image.lockFocus()
    NSColor.white.setFill()
    NSRect(x: 0, y: 0, width: 900, height: 360).fill()
    (expected[index] as NSString).draw(at: NSPoint(x: 50, y: 160), withAttributes: [.font: NSFont.systemFont(ofSize: 54), .foregroundColor: NSColor.black])
    image.unlockFocus()
    return image.cgImage(forProposedRect: nil, context: nil, hints: nil)!
}
let scanned = try JSONSerialization.jsonObject(with: Data(try ScanText.result(pages).utf8)) as! [String: Any]
precondition(scanned["pages"] as? [String] == expected)
print("Passed local two-page OCR, order and cancellation")
#endif
