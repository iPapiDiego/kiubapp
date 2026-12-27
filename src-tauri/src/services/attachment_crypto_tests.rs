use super::*;
use std::io::{self, Read, Write};

const ID: &str = "a4d278af-4338-4c13-9861-8902f7d0f40e";
const OTHER: &str = "b1f0c3d2-1111-4222-8333-944445555666";
const KEY_HEX: &str = "91fa2c5d712470a6988367252e58385bb057327bf07bb498b61f387813bb1021";
const VECTOR_HEX: &str = "4b41545401a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5c878570fe35a21680bea94e8a43abd80f626139df240dc133d72eaa725eb";

fn hex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}
fn master() -> [u8; 32] {
    std::array::from_fn(|i| i as u8 + 1)
}
fn key() -> AttachmentsKey {
    AttachmentsKey::derive(&master())
}
fn plain(len: usize) -> Vec<u8> {
    (0..len).map(|i| (i % 251) as u8).collect()
}
fn sealed(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let n = seal(&key(), ID, Part::Data, &mut &bytes[..], &mut out).unwrap();
    assert_eq!(n, bytes.len() as u64);
    out
}
fn opens(k: &AttachmentsKey, id: &str, part: Part, bytes: &[u8]) -> io::Result<Vec<u8>> {
    let mut out = Vec::new();
    open(k, id, part, &mut &bytes[..], &mut out)?;
    Ok(out)
}
fn rejected(bytes: &[u8]) -> bool {
    opens(&key(), ID, Part::Data, bytes).is_err()
}

/// El mismo valor que sidecar/internal/securedb/attachments_key_test.go.
#[test]
fn derived_key_matches_go() {
    assert_eq!(key().as_bytes().as_slice(), hex(KEY_HEX));
}

#[test]
fn reads_the_vector_produced_outside_rust() {
    let got = opens(&key(), ID, Part::Data, &hex(VECTOR_HEX)).unwrap();
    assert_eq!(got, b"%PDF-synthetic");
}

#[test]
fn round_trips_at_every_block_boundary_with_exact_size() {
    for len in [1, BLOCK - 1, BLOCK, BLOCK + 1, 2 * BLOCK, 3 * BLOCK + 17] {
        let bytes = plain(len);
        let out = sealed(&bytes);
        let blocks = len.div_ceil(BLOCK);
        assert_eq!(out.len(), HEADER + len + blocks * TAG, "{len}");
        assert_eq!(out.len() as u64, sealed_len(len as u64), "{len}");
        assert_eq!(&out[..5], b"KATT\x01");
        assert_eq!(opens(&key(), ID, Part::Data, &out).unwrap(), bytes, "{len}");
    }
}

#[test]
fn every_file_has_its_own_salt_and_no_cleartext() {
    let bytes = b"texto-secreto-sintetico".repeat(100);
    let (a, b) = (sealed(&bytes), sealed(&bytes));
    assert_ne!(a[5..HEADER], b[5..HEADER]);
    assert_ne!(a[HEADER..], b[HEADER..]);
    assert!(!a.windows(16).any(|w| w == &bytes[..16]));
}

#[test]
fn rejects_any_changed_byte() {
    let out = sealed(&plain(BLOCK + 9));
    let last = out.len() - 1;
    // Marca, versión, sal, primer bloque, su etiqueta, segundo bloque y etiqueta final.
    for at in [0, 4, 5, HEADER, HEADER + BLOCK, HEADER + BLOCK + TAG, last] {
        let mut bad = out.clone();
        bad[at] ^= 1;
        assert!(rejected(&bad), "byte {at}");
    }
}

#[test]
fn rejects_truncation_and_extension() {
    let out = sealed(&plain(2 * BLOCK + 5));
    let block = BLOCK + TAG;
    for len in [
        0,
        4,
        HEADER - 1,
        HEADER,
        HEADER + 7,
        HEADER + block,
        HEADER + 2 * block,
        out.len() - 1,
    ] {
        assert!(rejected(&out[..len]), "cortado a {len}");
    }
    for extra in [vec![0], out[HEADER..HEADER + block].to_vec()] {
        let mut bad = out.clone();
        bad.extend(extra);
        assert!(rejected(&bad));
    }
    // Bloques exactos: tampoco se admite repetir el último.
    let exact = sealed(&plain(BLOCK));
    let mut bad = exact.clone();
    bad.extend_from_slice(&exact[HEADER..]);
    assert!(rejected(&bad));
}

#[test]
fn rejects_reordered_and_mixed_blocks() {
    let bytes = plain(2 * BLOCK + 5);
    let (out, twin) = (sealed(&bytes), sealed(&bytes));
    let block = BLOCK + TAG;
    let mut swapped = out.clone();
    swapped[HEADER..HEADER + block].copy_from_slice(&out[HEADER + block..HEADER + 2 * block]);
    swapped[HEADER + block..HEADER + 2 * block].copy_from_slice(&out[HEADER..HEADER + block]);
    assert!(rejected(&swapped));
    let mut mixed = out.clone();
    mixed[HEADER..HEADER + block].copy_from_slice(&twin[HEADER..HEADER + block]);
    assert!(rejected(&mixed));
}

#[test]
fn is_bound_to_record_part_and_key() {
    let out = sealed(b"synthetic");
    assert!(opens(&key(), OTHER, Part::Data, &out).is_err());
    assert!(opens(&key(), ID, Part::Meta, &out).is_err());
    let other = AttachmentsKey::from_bytes([9; 32]);
    assert!(opens(&other, ID, Part::Data, &out).is_err());
}

/// Falla si alguien intenta leer o escribir más de un bloque y medio de golpe.
struct Bounded<T>(T);
impl<T: Read> Read for Bounded<T> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        assert!(
            buf.len() <= BLOCK * 3 / 2,
            "lectura sin límite: {}",
            buf.len()
        );
        let n = buf.len().min(4093); // lecturas cortas
        self.0.read(&mut buf[..n])
    }
}
impl<T: Write> Write for Bounded<T> {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        assert!(
            buf.len() <= BLOCK * 3 / 2,
            "escritura sin límite: {}",
            buf.len()
        );
        self.0.write(buf)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}

#[test]
fn works_in_bounded_memory_with_short_reads() {
    let bytes = plain(5 * BLOCK + 3);
    let mut out = Bounded(Vec::new());
    seal(&key(), ID, Part::Data, &mut Bounded(&bytes[..]), &mut out).unwrap();
    let mut back = Bounded(Vec::new());
    open(&key(), ID, Part::Data, &mut Bounded(&out.0[..]), &mut back).unwrap();
    assert_eq!(back.0, bytes);
}
