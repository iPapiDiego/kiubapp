//! Cifrado autenticado por bloques de las copias de adjuntos fallidos.
//!
//! Formato: cabecera `KATT` + versión 1 + sal de 32 bytes; bloques de hasta
//! `BLOCK` bytes de claro con ChaCha20-Poly1305 y etiqueta de 16 bytes. El nonce
//! es el número de bloque y los datos autenticados ligan versión, `client_id`,
//! parte, bloque y si es el último. Cada archivo deriva su propia clave de la sal.
use ring::{
    aead::{Aad, LessSafeKey, Nonce, UnboundKey, CHACHA20_POLY1305},
    hkdf,
    rand::{SecureRandom, SystemRandom},
};
use std::io::{self, Read, Write};
use zeroize::{Zeroize, Zeroizing};

/// Tamaño de bloque de claro, en bytes.
pub const BLOCK: usize = 65536;
/// Cabecera: marca `KATT` (4), versión (1) y sal (32).
pub const HEADER: usize = 37;
/// Etiqueta de autenticación Poly1305, en bytes.
pub const TAG: usize = 16;
const SALT: usize = 32;
const MAGIC: &[u8; 5] = b"KATT\x01";
const KEY_INFO: &[u8] = b"kiubapp/1/attachments";
const FILE_INFO: &[u8] = b"kiubapp/1/attachments/file";

/// Clave de 32 bytes para las copias de adjuntos; se borra al soltarse y nunca se imprime.
#[derive(Clone)]
pub struct AttachmentsKey([u8; 32]);

impl Drop for AttachmentsKey {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

impl AttachmentsKey {
    /// Deriva la clave de adjuntos desde la clave maestra (HKDF-SHA256 sin sal).
    pub fn derive(master: &[u8; 32]) -> Self {
        let mut out = Self([0; 32]);
        if let Ok(bytes) = hkdf32(&[0; 32], master, KEY_INFO) {
            out.0 = bytes;
        }
        out
    }

    /// Envuelve 32 bytes ya derivados.
    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        Self(bytes)
    }

    /// Bytes de la clave; solo para derivaciones internas y pruebas.
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

/// Parte del registro que se cifra.
#[derive(Clone, Copy)]
pub enum Part {
    Data,
    Meta,
}

impl Part {
    fn code(self) -> u8 {
        match self {
            Self::Data => b'd',
            Self::Meta => b'm',
        }
    }
}

/// Tamaño cifrado de un contenido en claro de `plain` bytes.
pub fn sealed_len(plain: u64) -> u64 {
    let blocks = plain.div_ceil(BLOCK as u64);
    (HEADER as u64)
        .saturating_add(plain)
        .saturating_add(blocks.saturating_mul(TAG as u64))
}

fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "datos cifrados no válidos")
}

fn client_bytes(client_id: &str) -> io::Result<&[u8]> {
    if client_id.len() != 36 || !client_id.is_ascii() {
        return Err(invalid());
    }
    Ok(client_id.as_bytes())
}

fn hkdf32(salt: &[u8], ikm: &[u8], info: &[u8]) -> io::Result<[u8; 32]> {
    let salt = hkdf::Salt::new(hkdf::HKDF_SHA256, salt);
    let prk = salt.extract(ikm);
    let info = [info];
    let okm = prk
        .expand(&info, hkdf::HKDF_SHA256)
        .map_err(|_| invalid())?;
    let mut out = [0u8; 32];
    okm.fill(&mut out).map_err(|_| invalid())?;
    Ok(out)
}

fn file_key(key: &AttachmentsKey, salt: &[u8]) -> io::Result<LessSafeKey> {
    let bytes = Zeroizing::new(hkdf32(salt, key.as_bytes(), FILE_INFO)?);
    let unbound = UnboundKey::new(&CHACHA20_POLY1305, bytes.as_ref()).map_err(|_| invalid())?;
    Ok(LessSafeKey::new(unbound))
}

fn nonce(block: u64) -> Nonce {
    let mut bytes = [0u8; 12];
    bytes[4..].copy_from_slice(&block.to_be_bytes());
    Nonce::assume_unique_for_key(bytes)
}

fn aad(client_id: &str, part: Part, block: u64, last: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(5 + 36 + 1 + 8 + 1);
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(client_id.as_bytes());
    out.push(part.code());
    out.extend_from_slice(&block.to_be_bytes());
    out.push(u8::from(last));
    out
}

fn read_some(input: &mut dyn Read, buf: &mut [u8]) -> io::Result<usize> {
    loop {
        match input.read(buf) {
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            other => return other,
        }
    }
}

fn fill_to(input: &mut dyn Read, buf: &mut [u8]) -> io::Result<usize> {
    let mut filled = 0;
    while filled < buf.len() {
        let n = read_some(input, &mut buf[filled..])?;
        if n == 0 {
            break;
        }
        filled += n;
    }
    Ok(filled)
}

fn write_header(output: &mut dyn Write, salt: &[u8; SALT]) -> io::Result<()> {
    output.write_all(MAGIC)?;
    output.write_all(salt)
}

fn encrypt_block(
    aead: &LessSafeKey,
    client_id: &str,
    part: Part,
    block: u64,
    last: bool,
    plain: &[u8],
) -> io::Result<Vec<u8>> {
    let mut out = Vec::with_capacity(plain.len() + TAG);
    out.extend_from_slice(plain);
    aead.seal_in_place_append_tag(
        nonce(block),
        Aad::from(aad(client_id, part, block, last)),
        &mut out,
    )
    .map_err(|_| invalid())?;
    Ok(out)
}

/// Cifra `input` en formato de adjunto y devuelve los bytes de claro escritos.
pub fn seal(
    key: &AttachmentsKey,
    client_id: &str,
    part: Part,
    input: &mut dyn Read,
    output: &mut dyn Write,
) -> io::Result<u64> {
    client_bytes(client_id)?;
    let mut salt = [0u8; SALT];
    SystemRandom::new()
        .fill(&mut salt)
        .map_err(|_| io::Error::other("sin aleatoriedad"))?;
    let aead = file_key(key, &salt)?;
    write_header(output, &salt)?;
    let mut buf = vec![0u8; BLOCK];
    let mut total = 0u64;
    let mut block = 0u64;
    let mut carry = None;
    loop {
        let mut filled = 0;
        if let Some(byte) = carry.take() {
            buf[0] = byte;
            filled = 1;
        }
        filled += fill_to(input, &mut buf[filled..])?;
        if filled == 0 {
            break;
        }
        let last = if filled < BLOCK {
            true
        } else {
            let mut more = [0u8; 1];
            if read_some(input, &mut more)? == 0 {
                true
            } else {
                carry = Some(more[0]);
                false
            }
        };
        let sealed = encrypt_block(&aead, client_id, part, block, last, &buf[..filled])?;
        output.write_all(&sealed)?;
        total = total.saturating_add(filled as u64);
        block = block.saturating_add(1);
        if last {
            break;
        }
    }
    Ok(total)
}

fn decrypt_block(
    aead: &LessSafeKey,
    client_id: &str,
    part: Part,
    block: u64,
    last: bool,
    chunk: &mut [u8],
) -> io::Result<usize> {
    let plain_len = aead
        .open_in_place(
            nonce(block),
            Aad::from(aad(client_id, part, block, last)),
            chunk,
        )
        .map_err(|_| invalid())?
        .len();
    Ok(plain_len)
}

/// Descifra y autentica `input`; devuelve los bytes de claro escritos.
pub fn open(
    key: &AttachmentsKey,
    client_id: &str,
    part: Part,
    input: &mut dyn Read,
    output: &mut dyn Write,
) -> io::Result<u64> {
    client_bytes(client_id)?;
    let mut header = [0u8; HEADER];
    input.read_exact(&mut header).map_err(|_| invalid())?;
    if &header[..5] != MAGIC {
        return Err(invalid());
    }
    let salt = &header[5..HEADER];
    let aead = file_key(key, salt)?;
    let mut chunk = vec![0u8; BLOCK + TAG];
    let mut total = 0u64;
    let mut block = 0u64;
    let mut carry = None;
    loop {
        let mut filled = 0;
        if let Some(byte) = carry.take() {
            chunk[0] = byte;
            filled = 1;
        }
        filled += fill_to(input, &mut chunk[filled..])?;
        if filled <= TAG {
            return Err(invalid());
        }
        let last = if filled < BLOCK + TAG {
            true
        } else {
            let mut more = [0u8; 1];
            if read_some(input, &mut more)? == 0 {
                true
            } else {
                carry = Some(more[0]);
                false
            }
        };
        let plain_len = decrypt_block(&aead, client_id, part, block, last, &mut chunk[..filled])?;
        output.write_all(&chunk[..plain_len])?;
        total = total.saturating_add(plain_len as u64);
        block = block.saturating_add(1);
        if last {
            break;
        }
    }
    Ok(total)
}

/// Escritor que cifra al vuelo un archivo de datos sin cargarlo entero en memoria.
pub(crate) struct EncryptWriter<W: Write> {
    aead: LessSafeKey,
    client_id: String,
    part: Part,
    block: u64,
    buf: Vec<u8>,
    inner: W,
}

impl<W: Write> EncryptWriter<W> {
    pub(crate) fn new(
        key: &AttachmentsKey,
        client_id: &str,
        part: Part,
        mut inner: W,
    ) -> io::Result<Self> {
        client_bytes(client_id)?;
        let mut salt = [0u8; SALT];
        SystemRandom::new()
            .fill(&mut salt)
            .map_err(|_| io::Error::other("sin aleatoriedad"))?;
        let aead = file_key(key, &salt)?;
        write_header(&mut inner, &salt)?;
        Ok(Self {
            aead,
            client_id: client_id.into(),
            part,
            block: 0,
            buf: Vec::with_capacity(BLOCK),
            inner,
        })
    }

    fn flush_block(&mut self, last: bool) -> io::Result<()> {
        let sealed = encrypt_block(
            &self.aead,
            &self.client_id,
            self.part,
            self.block,
            last,
            &self.buf,
        )?;
        self.inner.write_all(&sealed)?;
        self.block = self.block.saturating_add(1);
        self.buf.zeroize();
        self.buf.clear();
        Ok(())
    }

    /// Cierra el último bloque pendiente y devuelve el destino.
    pub(crate) fn finish(mut self) -> io::Result<W> {
        if !self.buf.is_empty() {
            self.flush_block(true)?;
        }
        self.inner.flush()?;
        Ok(self.inner)
    }
}

impl<W: Write> Write for EncryptWriter<W> {
    fn write(&mut self, mut data: &[u8]) -> io::Result<usize> {
        let total = data.len();
        while !data.is_empty() {
            if self.buf.len() == BLOCK {
                self.flush_block(false)?;
            }
            let room = BLOCK - self.buf.len();
            let take = room.min(data.len());
            self.buf.extend_from_slice(&data[..take]);
            data = &data[take..];
        }
        Ok(total)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.inner.flush()
    }
}

#[cfg(test)]
#[path = "attachment_crypto_tests.rs"]
mod tests;
