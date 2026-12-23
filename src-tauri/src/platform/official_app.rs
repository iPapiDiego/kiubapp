//! Si una app está instalada en macOS, por identificador y sin abrirla.
use objc2_app_kit::NSWorkspace;
use objc2_foundation::NSString;

pub(crate) fn app_installed(bundle_id: &str) -> bool {
    NSWorkspace::sharedWorkspace()
        .URLForApplicationWithBundleIdentifier(&NSString::from_str(bundle_id))
        .is_some()
}

#[cfg(test)]
mod tests {
    use super::app_installed;

    #[test]
    fn distingue_una_app_instalada_de_una_que_no_existe() {
        assert!(app_installed("com.apple.finder"));
        assert!(!app_installed("test.invalid.no-existe"));
    }
}
