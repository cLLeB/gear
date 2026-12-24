//! Text files that aren't UTF-8: which encoding they use, reading them, and
//! writing them back the way they were.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use encoding_rs::Encoding;

const SNIFF_BYTES: usize = 8 * 1024;
const BOM_UTF8: &[u8] = &[0xEF, 0xBB, 0xBF];
const BOM_16LE: &[u8] = &[0xFF, 0xFE];
const BOM_16BE: &[u8] = &[0xFE, 0xFF];

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Charset {
    Utf8 { bom: bool },
    Utf16 { big: bool, bom: bool },
    Legacy(&'static Encoding),
}

impl Charset {
    pub const UTF8: Charset = Charset::Utf8 { bom: false };

    pub fn label(self) -> &'static str {
        match self {
            Charset::Utf8 { bom: false } => "UTF-8",
            Charset::Utf8 { bom: true } => "UTF-8 with BOM",
            Charset::Utf16 { big: false, .. } => "UTF-16 LE",
            Charset::Utf16 { big: true, .. } => "UTF-16 BE",
            Charset::Legacy(e) => e.name(),
        }
    }

    pub fn from_label(label: &str) -> Option<Charset> {
        Some(match label {
            "UTF-8" => Charset::UTF8,
            "UTF-8 with BOM" => Charset::Utf8 { bom: true },
            "UTF-16 LE" => Charset::Utf16 {
                big: false,
                bom: true,
            },
            "UTF-16 BE" => Charset::Utf16 {
                big: true,
                bom: true,
            },
            other => {
                let e = Encoding::for_label(other.as_bytes())?;
                // These have their own variants, or can only be decoded.
                if e.output_encoding() != e || e == encoding_rs::UTF_8 {
                    return None;
                }
                Charset::Legacy(e)
            }
        })
    }

    /// None when the bytes aren't valid in this encoding.
    pub fn decode(self, bytes: &[u8]) -> Option<String> {
        match self {
            Charset::Utf8 { .. } => {
                let b = bytes.strip_prefix(BOM_UTF8).unwrap_or(bytes);
                std::str::from_utf8(b).ok().map(str::to_owned)
            }
            Charset::Utf16 { big, .. } => {
                let b = bytes
                    .strip_prefix(if big { BOM_16BE } else { BOM_16LE })
                    .unwrap_or(bytes);
                if b.len() % 2 != 0 {
                    return None;
                }
                let units = b.as_chunks::<2>().0.iter().map(|p| {
                    if big {
                        u16::from_be_bytes([p[0], p[1]])
                    } else {
                        u16::from_le_bytes([p[0], p[1]])
                    }
                });
                char::decode_utf16(units)
                    .collect::<Result<String, _>>()
                    .ok()
            }
            Charset::Legacy(e) => e
                .decode_without_bom_handling_and_without_replacement(bytes)
                .map(|t| t.into_owned()),
        }
    }

    /// Fails with the first character the encoding can't hold.
    pub fn encode(self, text: &str) -> Result<Vec<u8>, char> {
        // A BOM in the text itself would be doubled.
        let text = text.strip_prefix('\u{feff}').unwrap_or(text);
        match self {
            Charset::Utf8 { bom } => {
                let mut out = Vec::with_capacity(text.len() + 3);
                if bom {
                    out.extend_from_slice(BOM_UTF8);
                }
                out.extend_from_slice(text.as_bytes());
                Ok(out)
            }
            Charset::Utf16 { big, bom } => {
                let mut out = Vec::with_capacity(text.len() * 2 + 2);
                if bom {
                    out.extend_from_slice(if big { BOM_16BE } else { BOM_16LE });
                }
                for u in text.encode_utf16() {
                    out.extend_from_slice(&if big {
                        u.to_be_bytes()
                    } else {
                        u.to_le_bytes()
                    });
                }
                Ok(out)
            }
            Charset::Legacy(e) => {
                let (bytes, _, lost) = e.encode(text);
                if !lost {
                    return Ok(bytes.into_owned());
                }
                let bad = text.chars().find(|c| {
                    let mut buf = [0u8; 4];
                    e.encode(c.encode_utf8(&mut buf)).2
                });
                Err(bad.unwrap_or('?'))
            }
        }
    }
}

/// Control characters no text file has. A binary file nearly always has some.
fn has_controls(text: &str) -> bool {
    text.chars()
        .any(|c| matches!(c, '\0'..='\u{8}' | '\u{e}'..='\u{1a}' | '\u{1c}'..='\u{1f}' | '\u{7f}'))
}

/// UTF-16 without a BOM: mostly Latin text has a zero in every other byte.
fn looks_utf16(sample: &[u8]) -> Option<Charset> {
    let pairs = sample.len() / 2;
    if pairs < 2 {
        return None;
    }
    let zeros = |offset: usize| {
        sample
            .as_chunks::<2>()
            .0
            .iter()
            .filter(|p| p[offset] == 0)
            .count()
    };
    let (first, second) = (zeros(0), zeros(1));
    let mostly = pairs * 7 / 10;
    if first == 0 && second > mostly {
        Some(Charset::Utf16 {
            big: false,
            bom: false,
        })
    } else if second == 0 && first > mostly {
        Some(Charset::Utf16 {
            big: true,
            bom: false,
        })
    } else {
        None
    }
}

/// The text and its encoding, or None for a file that isn't text. Only an
/// encoding that gives the same bytes back is accepted, so that saving never
/// changes what the user didn't.
pub fn decode_auto(bytes: &[u8]) -> Option<(String, Charset)> {
    let sample = &bytes[..bytes.len().min(SNIFF_BYTES)];
    let utf16 = if bytes.starts_with(BOM_16LE) {
        Some(Charset::Utf16 {
            big: false,
            bom: true,
        })
    } else if bytes.starts_with(BOM_16BE) {
        Some(Charset::Utf16 {
            big: true,
            bom: true,
        })
    } else if sample.contains(&0) {
        Some(looks_utf16(sample)?)
    } else {
        None
    };
    if let Some(cs) = utf16 {
        let text = cs.decode(bytes)?;
        return (!has_controls(&text)).then_some((text, cs));
    }
    let utf8 = Charset::Utf8 {
        bom: bytes.starts_with(BOM_UTF8),
    };
    if let Some(text) = utf8.decode(bytes) {
        return Some((text, utf8));
    }
    let mut detector = chardetng::EncodingDetector::new();
    detector.feed(bytes, true);
    let guess = Charset::Legacy(detector.guess(None, false));
    for cs in [guess, Charset::Legacy(encoding_rs::WINDOWS_1252)] {
        if let Some(text) = cs.decode(bytes) {
            if !has_controls(&text) && cs.encode(&text).is_ok_and(|b| b == bytes) {
                return Some((text, cs));
            }
        }
    }
    None
}

/// Encodings the user picked by hand, for this run of the app.
static CHOSEN: Mutex<Option<HashMap<PathBuf, Charset>>> = Mutex::new(None);

fn chosen(path: &Path) -> Option<Charset> {
    CHOSEN.lock().ok()?.as_ref()?.get(path).copied()
}

pub fn choose(path: PathBuf, charset: Option<Charset>) {
    if let Ok(mut all) = CHOSEN.lock() {
        let map = all.get_or_insert_with(HashMap::new);
        match charset {
            Some(c) => map.insert(path, c),
            None => map.remove(&path),
        };
    }
}

/// A file's text, in the encoding picked for it or the one it seems to have.
pub fn decode_file(path: &Path, bytes: &[u8]) -> Option<(String, Charset)> {
    if let Some(cs) = chosen(path) {
        if let Some(text) = cs.decode(bytes) {
            return Some((text, cs));
        }
    }
    decode_auto(bytes)
}

/// What to write so the file keeps its encoding. `before` is what it holds now.
pub fn encode_file(path: &Path, before: Option<&[u8]>, text: &str) -> Result<Vec<u8>, String> {
    let cs = chosen(path)
        .or_else(|| {
            before
                .filter(|b| !b.is_empty())
                .and_then(decode_auto)
                .map(|d| d.1)
        })
        .unwrap_or(Charset::Utf8 {
            bom: text.starts_with('\u{feff}'),
        });
    cs.encode(text).map_err(|c| {
        format!(
            "“{c}” can't be written in {}, the encoding this file uses. Save it as UTF-8 first (click the encoding in the status bar).",
            cs.label()
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn round(bytes: &[u8], label: &str, text: &str) {
        let (t, cs) = decode_auto(bytes).expect(label);
        assert_eq!((t.as_str(), cs.label()), (text, label));
        assert_eq!(cs.encode(&t).unwrap(), bytes, "{label} back");
    }

    #[test]
    fn tells_encodings_apart_and_writes_them_back() {
        round("héllo\n".as_bytes(), "UTF-8", "héllo\n");
        round(b"\xEF\xBB\xBFhi", "UTF-8 with BOM", "hi");
        round(b"\xFF\xFEh\0i\0", "UTF-16 LE", "hi");
        round(b"\xFE\xFF\0h\0i", "UTF-16 BE", "hi");
        round(b"h\0i\0 \0a\0l\0l\0", "UTF-16 LE", "hi all");
        round(
            b"Le caf\xe9 est tr\xe8s bon, voil\xe0. D\xe9j\xe0 vu.\r\n",
            "windows-1252",
            "Le café est très bon, voilà. Déjà vu.\r\n",
        );
        let ja = "これは日本語のテキストです。ファイルを開く。";
        let (sjis, _, _) = encoding_rs::SHIFT_JIS.encode(ja);
        round(&sjis, "Shift_JIS", ja);
        assert_eq!(decode_auto(b"").unwrap().0, "");
    }

    #[test]
    fn leaves_binary_files_alone() {
        assert!(decode_auto(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR").is_none());
        assert!(decode_auto(b"\x1f\x8b\x08\xff\xfe\x01").is_none());
        assert!(decode_auto(&[0, 1, 2, 3, 0, 0, 0, 9]).is_none());
        // UTF-16 cut in the middle of a character.
        assert!(decode_auto(b"\xFF\xFEh\0i").is_none());
    }

    #[test]
    fn a_write_keeps_what_the_file_had() {
        let p = Path::new("/enc/a.txt");
        assert_eq!(
            encode_file(p, Some(b"caf\xe9 cr\xe8me br\xfbl\xe9e"), "thé").unwrap(),
            b"th\xe9"
        );
        assert_eq!(
            encode_file(p, Some(b"\xFF\xFEa\0"), "b").unwrap(),
            b"\xFF\xFEb\0"
        );
        assert_eq!(encode_file(p, None, "é").unwrap(), "é".as_bytes());
        assert_eq!(encode_file(p, Some(b""), "é").unwrap(), "é".as_bytes());
        let err = encode_file(p, Some(b"caf\xe9 cr\xe8me br\xfbl\xe9e"), "ok 😀").unwrap_err();
        assert!(err.contains('😀') && err.contains("windows-1252"), "{err}");
    }

    #[test]
    fn a_picked_encoding_wins() {
        let p = Path::new("/enc/picked.txt");
        let cs = Charset::from_label("ISO-8859-2").unwrap();
        choose(p.into(), Some(cs));
        let bytes = cs.encode("žluťoučký").unwrap();
        assert_eq!(decode_file(p, &bytes).unwrap().0, "žluťoučký");
        assert_eq!(encode_file(p, Some(b"plain"), "ž").unwrap(), b"\xbe");
        choose(p.into(), None);
        assert_eq!(encode_file(p, Some(b"plain"), "ž").unwrap(), "ž".as_bytes());
        assert!(Charset::from_label("nonsense").is_none());
        assert!(Charset::from_label("UTF-16 LE").is_some());
    }
}
