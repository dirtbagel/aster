use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

fn main() {
    // Which commit this copy of Aster was built from, and when, so the update
    // check can tell whether GitHub's latest release is a newer build of the
    // same version (main builds are published as "build-N", not as versions).
    let commit = std::env::var("GITHUB_SHA")
        .ok()
        .filter(|s| !s.is_empty())
        .or_else(|| {
            Command::new("git")
                .args(["rev-parse", "HEAD"])
                .output()
                .ok()
                .filter(|o| o.status.success())
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        });
    let built = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    println!(
        "cargo:rustc-env=ASTER_COMMIT={}",
        commit.unwrap_or_default()
    );
    println!("cargo:rustc-env=ASTER_BUILT={built}");
    println!("cargo:rerun-if-env-changed=GITHUB_SHA");
    println!("cargo:rerun-if-changed=../.git/HEAD");
    println!("cargo:rerun-if-changed=../.git/refs/heads");
    tauri_build::build()
}
