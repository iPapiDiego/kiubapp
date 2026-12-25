fn main() {
    let target = std::env::var("TARGET").unwrap_or_default();
    println!("cargo:rustc-env=WA_TARGET={target}");
    // «Fluidez alta»: WebKit debe encontrar nuestro `drmWaitVBlank` (platform/linux_vblank.rs).
    if target.contains("linux") {
        println!("cargo:rustc-link-arg-bins=-Wl,--export-dynamic-symbol=drmWaitVBlank");
    }
    let binary = format!("binaries/wa-sidecar-{target}");
    println!("cargo:rerun-if-changed={binary}");
    if std::env::var("PROFILE").as_deref() == Ok("debug") && !std::path::Path::new(&binary).exists()
    {
        let mut config = std::env::var("TAURI_CONFIG")
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .unwrap_or_else(|| serde_json::json!({}));
        if let Some(object) = config.as_object_mut() {
            let bundle = object
                .entry("bundle")
                .or_insert_with(|| serde_json::json!({}));
            if let Some(bundle) = bundle.as_object_mut() {
                bundle.insert("externalBin".into(), serde_json::json!([]));
            }
        }
        std::env::set_var("TAURI_CONFIG", config.to_string());
    }
    tauri_build::build()
}
