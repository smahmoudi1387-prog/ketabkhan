fn main() {
    println!("cargo:rerun-if-changed=assets/icon.ico");
    #[cfg(windows)]
    {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("assets/icon.ico");
        res.set("ProductName", "Ketabkhan Pro");
        res.set("FileDescription", "Ketabkhan Pro - کتابخانه هوشمند مطالعه و زبان");
        res.set("LegalCopyright", "Ketabkhan Pro");
        if let Err(e) = res.compile() {
            println!("cargo:warning=winresource compile skipped: {e}");
        }
    }
}
