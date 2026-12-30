//! Limpieza posterior al cierre, con fallos sintéticos de copia.
use super::*;
use std::cell::Cell;

#[test]
fn limpiar_cuenta_y_avisos_aunque_falle_borrado_de_copia() {
    let cleanups = Cell::new(0);
    let result = finish_local_cleanup(
        Err(crate::services::chat_backup::BackupError::Failed),
        || {
            cleanups.set(cleanups.get() + 1);
        },
    );
    assert_eq!(cleanups.get(), 1);
    assert!(matches!(result, Err(AppError::LogoutLocalDelete)));
}
