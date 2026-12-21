use super::read_protocol_line;
use crate::services::wa_protocol::MAX_LINE;
use std::io::BufReader;

#[test]
fn oversize_line_is_discarded_and_following_line_is_read() {
    let mut bytes = vec![b'x'; MAX_LINE + 30];
    bytes.extend_from_slice(b"\nvalid\n");
    let mut reader = BufReader::new(bytes.as_slice());
    assert_eq!(
        read_protocol_line(&mut reader).unwrap(),
        Some(b"valid".to_vec())
    );
    assert_eq!(read_protocol_line(&mut reader).unwrap(), None);
}
