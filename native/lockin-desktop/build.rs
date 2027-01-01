fn main() {
    println!("cargo:rerun-if-changed=lockin.rc");
    println!("cargo:rerun-if-changed=../../desktop/src-tauri/icons/icon.ico");
    #[cfg(windows)]
    {
        embed_resource::compile_for("lockin.rc", ["lockin-desktop"], embed_resource::NONE)
            .manifest_optional()
            .unwrap();
    }
}
