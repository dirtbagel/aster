// The loopback check (loopback_check.rs): Aster's own code never listens
// beyond this PC. A build that breaks that rule stops here.
include!("loopback_check.rs");

fn check_loopback() {
    println!("cargo:rerun-if-changed=src");
    println!("cargo:rerun-if-changed=loopback_check.rs");
    let mut found = Vec::new();
    for entry in std::fs::read_dir("src").expect("src folder") {
        let path = entry.expect("src entry").path();
        if path.extension().is_some_and(|e| e == "rs") {
            let text = std::fs::read_to_string(&path).expect("source file");
            for p in problems(&text).into_iter().chain(bad_constants(&text)) {
                found.push(format!("{}: {p}", path.display()));
            }
        }
    }
    if !found.is_empty() {
        panic!(
            "Aster itself must only listen on 127.0.0.1 (the phone link's listening belongs in link/):\n{}",
            found.join("\n")
        );
    }
}

fn main() {
    check_loopback();
    tauri_build::build()
}
