//! End-to-end tests that run the compiled `markdown-tools` binary.

use std::process::{Command, Output};

/// Name of the binary under test.
const NAME: &str = "markdown-tools";

/// Path to the binary, which cargo builds before integration tests run.
const BIN: &str = env!("CARGO_BIN_EXE_markdown-tools");

fn cli(arguments: &[&str]) -> Output {
    Command::new(BIN).args(arguments).output().unwrap()
}

fn stdout(output: &Output) -> String {
    String::from_utf8(output.stdout.clone()).unwrap()
}

fn stderr(output: &Output) -> String {
    String::from_utf8(output.stderr.clone()).unwrap()
}

#[test]
fn render_javascript_prints_solid_jsx() {
    let output = cli(&["render", "javascript"]);
    assert!(output.status.success(), "{}", stderr(&output));
    let js = stdout(&output);
    assert!(js.contains("@jsxImportSource solid-js"), "{js}");
    assert!(js.contains("<div class=\"note\">"), "{js}");
    assert!(js.contains("export default MDXContent"), "{js}");
}

#[test]
fn render_javascript_compiled_prints_solid_ssr_javascript() {
    let output = cli(&["render", "javascript", "--compiled"]);
    assert!(output.status.success(), "{}", stderr(&output));
    let js = stdout(&output);
    assert!(js.contains("from \"@solidjs/web\""), "{js}");
    assert!(js.contains("export default MDXContent"), "{js}");
    assert!(!js.contains("<Counter"), "{js}");
}

#[test]
fn render_javascript_reads_the_given_file() {
    let path = std::env::temp_dir().join(format!("markdown-tools-{}.mdx", std::process::id()));
    std::fs::write(&path, "<span class=\"from-file\">x</span>\n").unwrap();
    let output = cli(&["render", "javascript", path.to_str().unwrap()]);
    std::fs::remove_file(&path).unwrap();
    assert!(output.status.success(), "{}", stderr(&output));
    let js = stdout(&output);
    assert!(js.contains("<span class=\"from-file\">"), "{js}");
    assert!(!js.contains("Counter"), "{js}");
}

/// The MDX page that the TypeScript CLI's end-to-end test renders to HTML from
/// both kinds of output, so both must keep compiling it.
#[test]
fn render_javascript_compiles_the_shared_fixture_both_ways() {
    let fixture = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../../markdown-tools/cli/tests/fixtures/render/page.mdx"
    );
    let jsx = cli(&["render", "javascript", fixture]);
    assert!(jsx.status.success(), "{}", stderr(&jsx));
    assert!(stdout(&jsx).contains("<Counter start={2} />"));
    let compiled = cli(&["render", "javascript", "--compiled", fixture]);
    assert!(compiled.status.success(), "{}", stderr(&compiled));
    assert!(stdout(&compiled).contains("Counter({ start: 2 })"));
}

#[test]
fn render_reports_a_missing_file() {
    let output = cli(&["render", "javascript", "does-not-exist.mdx"]);
    assert!(!output.status.success());
    assert!(
        stderr(&output).contains("unable to read does-not-exist.mdx"),
        "{}",
        stderr(&output)
    );
}

#[test]
fn render_rejects_an_unknown_target() {
    let output = cli(&["render", "pdf"]);
    assert_eq!(output.status.code(), Some(2));
    assert!(stderr(&output).contains("invalid value 'pdf'"));
}

#[test]
fn no_arguments_prints_help_and_fails() {
    let output = cli(&[]);
    assert_eq!(output.status.code(), Some(2));
    assert!(stderr(&output).contains(&format!("Usage: {NAME}")));
}

#[test]
fn completions_name_the_binary() {
    let output = cli(&["completions", "bash"]);
    assert!(output.status.success(), "{}", stderr(&output));
    assert!(stdout(&output).contains(NAME));
}
