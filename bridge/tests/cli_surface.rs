// The `vicuna` CLI is the optional headless server only: the desktop
// launcher forms (`vicuna open [path]`, `vicuna [path]`) must fail clearly
// without opening an app or starting a server.
use std::process::Command;

fn run(args: &[&str]) -> (i32, String, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_vicuna")).args(args).output().unwrap();
    (
        out.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&out.stdout).into_owned(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

#[test]
fn open_and_bare_paths_are_rejected() {
    for args in [&["open"][..], &["open", "."], &["."], &["/tmp"], &["some-folder"]] {
        let (code, out, err) = run(args);
        assert_eq!(code, 2, "{args:?} must fail with usage status");
        assert!(out.is_empty(), "{args:?} must print nothing on stdout: {out}");
        assert!(err.contains("headless server"), "{args:?}: {err}");
        assert!(!err.contains("Opened"), "{args:?}: {err}");
    }
}

#[test]
fn help_and_version_still_work_and_drop_the_launcher() {
    for flag in ["--help", "-h", "help"] {
        let (code, out, _) = run(&[flag]);
        assert_eq!(code, 0);
        for cmd in ["vicuna serve", "vicuna web", "vicuna upgrade", "vicuna session", "vicuna bridge [port]", "vicuna --version"] {
            assert!(out.contains(cmd), "{flag}: missing {cmd}");
        }
        assert!(!out.contains("vicuna open") && !out.contains("vicuna [path]"), "{flag}: launcher still documented");
    }
    let (code, out, _) = run(&["--version"]);
    assert_eq!(code, 0);
    assert!(out.starts_with("vicuna "));
    let (code, out, _) = run(&["serve", "--help"]);
    assert_eq!(code, 0);
    assert!(out.contains("vicuna serve"));
}
