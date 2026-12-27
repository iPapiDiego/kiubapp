use super::*;
use std::path::PathBuf;

/// Un fallido recuperado del disco se presenta con su nombre, no con data.enc,
/// y sin descifrar nada.
#[test]
fn a_stored_item_keeps_its_real_name_and_size_without_touching_disk() {
    let path = PathBuf::from("/synthetic/account/record/data.enc");
    let item = Item::stored("informe.pdf", "document", 14, path.clone());
    assert_eq!(item.name, "informe.pdf");
    assert_eq!(item.kind, "document");
    assert_eq!(item.size, 14);
    assert_eq!(item.path, path);
    assert!(item.preview.is_none());
}

#[test]
fn a_bridge_without_loaded_key_gives_none() {
    assert!(crate::services::wa_bridge::WaBridge::new()
        .attachments_key()
        .is_none());
}
