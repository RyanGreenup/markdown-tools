//! Core library for `markdown-tools`.
//!
//! All logic lives here so that it can be tested without a process boundary.
//! The `cli` crate only parses arguments and prints results.
//!
//! When the crate grows layers, name them `domain` and `service`:
//! `tests/architecture.rs` fails if a lower layer imports a higher one.

mod render_mdx_to_js;

pub use render_mdx_to_js::{Error, render, render_compiled};
