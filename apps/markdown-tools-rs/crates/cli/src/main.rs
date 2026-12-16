//! Command line entry point for `markdown-tools`.
//!
//! This crate stays thin: it parses arguments, calls into the
//! `markdown_tools` library and prints the result.

mod args;

use std::{fs, io};

use anyhow::{Context, Result};
use clap::{CommandFactory, Parser};

use crate::args::{Cli, Command, Target};

/// MDX rendered when `render` is given no file.
const SAMPLE_MDX: &str = r#"import { Counter } from "./Counter";

# Hello from Sätteri

<Counter start={2} />

<div class="note">hi</div>
"#;

fn main() -> Result<()> {
    let cli = Cli::parse();
    let _ = (cli.git_dir, cli.verbose, cli.token);
    match cli.command {
        Command::Render {
            target,
            file_path,
            compiled,
        } => {
            let source = match file_path {
                Some(path) => fs::read_to_string(&path)
                    .with_context(|| format!("unable to read {}", path.display()))?,
                None => SAMPLE_MDX.to_owned(),
            };
            match target {
                Target::Javascript => {
                    let js = if compiled {
                        markdown_tools::render_compiled(&source)?
                    } else {
                        markdown_tools::render(&source)?
                    };
                    println!("{js}");
                }
                Target::Html => todo!(),
            }
        }
        Command::Completions { shell } => {
            clap_complete::generate(
                shell,
                &mut Cli::command(),
                env!("CARGO_BIN_NAME"),
                &mut io::stdout(),
            );
        }
    }
    Ok(())
}
