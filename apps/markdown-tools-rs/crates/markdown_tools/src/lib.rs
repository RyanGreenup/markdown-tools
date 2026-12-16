//! Core library for `markdown-tools`.
//!
//! All logic lives here so that it can be tested without a process boundary.
//! The `cli` crate only parses arguments and prints results.
//!
//! The modules are layers: `domain` holds the data types and `service` holds
//! the operations on them. `tests/architecture.rs` fails if `domain` imports
//! `service`.

mod domain;
mod render_mdx_to_js;
mod service;

pub use crate::domain::Sum;
pub use crate::service::add;
pub use render_mdx_to_js::render;
