//! Validación de documentos OOXML: ZIP con [Content_Types].xml y sin macros.
use super::{open_extension, DOCX_MIME, PPTX_MIME, XLSX_MIME};
use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    path::Path,
};

/// Tope de lectura de la carpeta central del ZIP OOXML (lectura acotada).
pub(super) const MAX_OOXML_CENTRAL_DIRECTORY: u64 = 4 * 1024 * 1024;
const MAX_OOXML_ENTRIES: usize = 4096;

fn le16(bytes: &[u8], offset: usize) -> Option<u16> {
    let pair = bytes.get(offset..offset + 2)?;
    Some(u16::from_le_bytes([pair[0], pair[1]]))
}

fn le32(bytes: &[u8], offset: usize) -> Option<u32> {
    let quad = bytes.get(offset..offset + 4)?;
    Some(u32::from_le_bytes([quad[0], quad[1], quad[2], quad[3]]))
}

fn find_eocd(tail: &[u8]) -> Option<usize> {
    if tail.len() < 22 {
        return None;
    }
    for i in (0..=tail.len() - 22).rev() {
        if tail[i..].starts_with(b"PK\x05\x06") {
            let comment = le16(tail, i + 20)? as usize;
            if i + 22 + comment == tail.len() {
                return Some(i);
            }
        }
    }
    None
}

/// Comprueba con lectura acotada que es un ZIP con `[Content_Types].xml`, que
/// cada entrada tiene su cabecera local y que no contiene `vbaProject.bin`.
fn valid_ooxml_zip(path: &Path) -> bool {
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let Ok(metadata) = file.metadata() else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    let size = metadata.len();
    if size < 22 {
        return false;
    }
    let tail_len = size.min(22 + 65_535) as usize;
    let mut tail = vec![0u8; tail_len];
    if file.seek(SeekFrom::Start(size - tail_len as u64)).is_err()
        || file.read_exact(&mut tail).is_err()
    {
        return false;
    }
    let Some(pos) = find_eocd(&tail) else {
        return false;
    };
    let eocd = &tail[pos..];
    let Some(disk) = le16(eocd, 4) else {
        return false;
    };
    let Some(cd_disk) = le16(eocd, 6) else {
        return false;
    };
    let Some(entries_disk) = le16(eocd, 8) else {
        return false;
    };
    let Some(entries) = le16(eocd, 10) else {
        return false;
    };
    let Some(cd_size) = le32(eocd, 12).map(u64::from) else {
        return false;
    };
    let Some(cd_offset) = le32(eocd, 16).map(u64::from) else {
        return false;
    };
    if disk != 0
        || cd_disk != 0
        || entries_disk != entries
        || entries == 0
        || entries as usize > MAX_OOXML_ENTRIES
        || cd_size == 0
        || cd_size > MAX_OOXML_CENTRAL_DIRECTORY
    {
        return false;
    }
    let eocd_abs = size - tail_len as u64 + pos as u64;
    let Some(cd_end) = cd_offset.checked_add(cd_size) else {
        return false;
    };
    if cd_end > eocd_abs || cd_end > size {
        return false;
    }
    let mut signature = [0u8; 4];
    if file.seek(SeekFrom::Start(0)).is_err()
        || file.read_exact(&mut signature).is_err()
        || signature != *b"PK\x03\x04"
    {
        return false;
    }
    let mut directory = vec![0u8; cd_size as usize];
    if file.seek(SeekFrom::Start(cd_offset)).is_err()
        || file.read_exact(&mut directory).is_err()
    {
        return false;
    }
    let mut index = 0usize;
    let mut has_content_types = false;
    let mut has_macro = false;
    for _ in 0..entries {
        if le32(&directory, index) != Some(0x0201_4b50) {
            return false;
        }
        let flags = le16(&directory, index + 8).unwrap_or(1);
        if flags & 1 != 0 {
            return false;
        }
        let name_len = le16(&directory, index + 28).unwrap_or(0) as usize;
        let extra_len = le16(&directory, index + 30).unwrap_or(0) as usize;
        let comment_len = le16(&directory, index + 32).unwrap_or(0) as usize;
        let local_offset = le32(&directory, index + 42).unwrap_or(u32::MAX) as u64;
        if name_len == 0 || name_len > 1024 {
            return false;
        }
        let name_start = index + 46;
        let Some(name_end) = name_start.checked_add(name_len) else {
            return false;
        };
        let Some(next) = name_end
            .checked_add(extra_len)
            .and_then(|value| value.checked_add(comment_len))
        else {
            return false;
        };
        let Some(name_bytes) = directory.get(name_start..name_end) else {
            return false;
        };
        if next > directory.len() {
            return false;
        }
        let Ok(name) = std::str::from_utf8(name_bytes) else {
            return false;
        };
        let lower = name.to_ascii_lowercase();
        if lower == "[content_types].xml" {
            has_content_types = true;
        }
        if lower.rsplit('/').next() == Some("vbaproject.bin") {
            has_macro = true;
        }
        if local_offset
            .checked_add(30)
            .is_none_or(|end| end > eocd_abs)
        {
            return false;
        }
        let mut local_header = [0u8; 30];
        if file.seek(SeekFrom::Start(local_offset)).is_err()
            || file.read_exact(&mut local_header).is_err()
            || local_header[..4] != *b"PK\x03\x04"
        {
            return false;
        }
        let local_name_len = le16(&local_header, 26).unwrap_or(0) as usize;
        if local_name_len != name_len
            || local_offset
                .checked_add(30 + name_len as u64)
                .is_none_or(|end| end > eocd_abs)
        {
            return false;
        }
        let mut local_name = vec![0u8; name_len];
        if file
            .seek(SeekFrom::Start(local_offset + 30))
            .is_err()
            || file.read_exact(&mut local_name).is_err()
            || local_name != name_bytes
        {
            return false;
        }
        index = next;
    }
    index == directory.len() && has_content_types && !has_macro
}

pub(super) fn safe_document(path: &Path, mime: &str) -> bool {
    let Some(extension) = open_extension(mime) else {
        return false;
    };
    if matches!(extension, "docx" | "xlsx" | "pptx") {
        return valid_ooxml_zip(path);
    }
    let mut buf = [0u8; 512];
    let Ok(mut f) = fs::File::open(path) else {
        return false;
    };
    let Ok(n) = f.read(&mut buf) else {
        return false;
    };
    if extension == "pdf" {
        return buf[..n].starts_with(b"%PDF-");
    }
    !buf[..n].contains(&0)
        && !buf[..n].starts_with(b"#!")
        && !String::from_utf8_lossy(&buf[..n])
            .to_ascii_lowercase()
            .contains("<html")
}
