
@export("bn_save")
pub fn save(lo: u32, hi: u32, mut out: [u8]) -> u32 {
    let h = join(lo, hi)
    let .Some(b) = std.hot.try_box_take<Box>(h) else { return 0 }
    defer { std.hot.box_put<Box>(h, move b) }
    if b.app.dragging() { return 0xFFFFFFFF }
    let spots = std.json.encode(b.app.spots())
    let state = std.json.encode(b.app.state)
    let text = "$spots\n$state"
    if text.len() <= out.len {
        for i in 0..text.len() { out[i] = text.byte(i) }
    }
    text.len().to_u32()
}

@export("bn_load")
pub fn load(lo: u32, hi: u32, input: [u8]) -> u32 {
    let h = join(lo, hi)
    let .Some(b) = std.hot.try_box_take<Box>(h) else { return 0 }
    defer { std.hot.box_put<Box>(h, move b) }
    let text = std.bytes.to_str(input) catch { _ => return 2 }
    let end = text.find("\n") catch { _ => return 2 }
    let from = end + 1
    let state = std.json.decode<app.State>(text[from..text.len()]) catch { _ => return 2 }
    b.app.load(move state)
    b.app.return_to(std.json.decode<Vec<native.Spot>>(text[0..end]) catch { _ => [] })
    1
}
