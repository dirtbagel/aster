//! The pairing QR code, drawn on this PC (no online service): the phone page's
//! address with the one-time code, as a small SVG for Settings to show.

use qrcodegen::{QrCode, QrCodeEcc};

/// An SVG of `text` as a QR code, dark squares on a light background with the
/// usual quiet margin. None if the text is too long for a QR code.
pub fn svg(text: &str) -> Option<String> {
    let qr = QrCode::encode_text(text, QrCodeEcc::Medium).ok()?;
    let n = qr.size();
    let border = 3;
    let mut path = String::new();
    for y in 0..n {
        for x in 0..n {
            if qr.get_module(x, y) {
                path.push_str(&format!("M{},{}h1v1h-1z", x + border, y + border));
            }
        }
    }
    let full = n + border * 2;
    Some(format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {full} {full}\" shape-rendering=\"crispEdges\"><rect width=\"100%\" height=\"100%\" fill=\"#fff\"/><path d=\"{path}\" fill=\"#111\"/></svg>"
    ))
}
