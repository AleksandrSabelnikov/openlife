//! Each committed block is individually authenticated so a torn last block can be dropped on recovery.
use chacha20poly1305::{
    aead::{Aead, AeadCore, KeyInit, OsRng},
    XChaCha20Poly1305, XNonce,
};
use std::fs::{File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::Path;
use zeroize::Zeroizing;

const BLOCK: usize = 32000;
pub fn key_from_file(path: &Path) -> io::Result<Zeroizing<[u8; 32]>> {
    let mut f = File::open(path)?;
    let m = f.metadata()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if m.permissions().mode() & 0o077 != 0 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    if !m.is_file() || m.len() != 32 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut key = Zeroizing::new([0; 32]);
    f.read_exact(&mut *key)?;
    Ok(key)
}
fn nonce(prefix: &[u8; 16], sequence: u64) -> XNonce {
    let mut n = XNonce::default();
    n[..16].copy_from_slice(prefix);
    n[16..].copy_from_slice(&sequence.to_le_bytes());
    n
}
pub fn seal(mut source: impl Read, mut file: File, key: &[u8; 32]) -> io::Result<u64> {
    fs2::FileExt::try_lock_exclusive(&file)?;
    let cipher = XChaCha20Poly1305::new(key.into());
    let mut prefix = [0; 16];
    prefix.copy_from_slice(&XChaCha20Poly1305::generate_nonce(&mut OsRng)[..16]);
    file.write_all(b"OLC1")?;
    file.write_all(&prefix)?;
    let mut total = 0;
    for seq in 0..3900 {
        let mut buf = Zeroizing::new(Vec::with_capacity(BLOCK));
        (&mut source).take(BLOCK as u64).read_to_end(&mut buf)?;
        if buf.is_empty() {
            break;
        }
        let encrypted = cipher
            .encrypt(&nonce(&prefix, seq), buf.as_slice())
            .map_err(|_| io::ErrorKind::InvalidData)?;
        file.write_all(&(encrypted.len() as u32).to_le_bytes())?;
        file.write_all(&encrypted)?;
        file.sync_data()?;
        total += buf.len() as u64;
    }
    file.sync_all()?;
    Ok(total)
}

pub fn create(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

pub fn finalize(raw: &Path, out: &Path, key: &[u8; 32]) -> io::Result<()> {
    let mut input = File::open(raw)?;
    fs2::FileExt::try_lock_shared(&input)?;
    let cipher = XChaCha20Poly1305::new(key.into());
    let mut magic = [0; 4];
    let mut prefix = [0; 16];
    input.read_exact(&mut magic)?;
    input.read_exact(&mut prefix)?;
    if &magic != b"OLC1" {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut file = create(out)?;
    let result = (|| {
        file.write_all(&[0; 44])?;
        let mut size = 0u32;
        for seq in 0..3900 {
            let mut field = [0; 4];
            if let Err(e) = input.read_exact(&mut field) {
                if e.kind() == io::ErrorKind::UnexpectedEof {
                    break;
                }
                return Err(e);
            }
            let len = u32::from_le_bytes(field) as usize;
            if !(17..=BLOCK + 16).contains(&len) {
                return Err(io::ErrorKind::InvalidData.into());
            }
            let mut buf = vec![0; len];
            if let Err(e) = input.read_exact(&mut buf) {
                if e.kind() == io::ErrorKind::UnexpectedEof {
                    break;
                }
                return Err(e);
            }
            let plain = Zeroizing::new(
                cipher
                    .decrypt(&nonce(&prefix, seq), buf.as_slice())
                    .map_err(|_| io::ErrorKind::InvalidData)?,
            );
            let n = plain.len() & !1;
            file.write_all(&plain[..n])?;
            size += n as u32;
        }
        if size == 0 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        file.seek(SeekFrom::Start(0))?;
        file.write_all(b"RIFF")?;
        file.write_all(&(36 + size).to_le_bytes())?;
        file.write_all(b"WAVEfmt ")?;
        file.write_all(&16u32.to_le_bytes())?;
        file.write_all(&[1, 0, 1, 0])?;
        file.write_all(&16_000u32.to_le_bytes())?;
        file.write_all(&32_000u32.to_le_bytes())?;
        file.write_all(&[2, 0, 16, 0])?;
        file.write_all(b"data")?;
        file.write_all(&size.to_le_bytes())?;
        file.sync_all()
    })();
    drop(file);
    if result.is_err() {
        let _ = std::fs::remove_file(out);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn interrupted_sample_and_existing_output() {
        let dir = std::env::temp_dir().join(format!("openlife-wav-test-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let raw = dir.join("recover.pcm");
        let wav = dir.join("result.wav");
        let key = [42; 32];
        seal(&[1, 2, 3, 4, 5][..], create(&raw).unwrap(), &key).unwrap();
        assert!(finalize(&raw, &wav, &[0; 32]).is_err());
        assert!(!wav.exists());
        OpenOptions::new()
            .append(true)
            .open(&raw)
            .unwrap()
            .write_all(&[22, 0])
            .unwrap();
        finalize(&raw, &wav, &key).unwrap();
        let data = std::fs::read(&wav).unwrap();
        assert_eq!(&data[40..], &[4, 0, 0, 0, 1, 2, 3, 4]);
        assert!(finalize(&raw, &wav, &key).is_err());
        assert_ne!(std::fs::read(raw).unwrap(), [1, 2, 3, 4, 5]);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
