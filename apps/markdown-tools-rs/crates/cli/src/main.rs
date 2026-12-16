//! Command line entry point for `markdown-tools`.
//!
//! This crate stays thin: it parses arguments, calls into the
//! `markdown_tools` library and prints the result.

mod args;
use anyhow::Result;

use std::io;

use clap::{CommandFactory, Parser};

use crate::args::{Cli, Command};

use self::args::Target;

fn main() -> Result<()> {
    let cli = Cli::parse();
    let _ = (cli.git_dir, cli.verbose, cli.token);
    match cli.command {
        Command::Render { target } => match target {
            Target::Javascript => {
                let source = r#"import { Counter } from "./Counter";

# Hello from Sätteri

<Counter start={2} />

<div class="note">hi</div>
"#;

                let js = markdown_tools::render(source)?;
                println!("{js}");
            }
            Target::Html => todo!(),
        },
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
