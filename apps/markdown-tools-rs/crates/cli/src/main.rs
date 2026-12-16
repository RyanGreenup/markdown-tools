//! Command line entry point for `markdown-tools`.
//!
//! This crate stays thin: it parses arguments, calls into the
//! `markdown_tools` library and prints the result.

mod args;

use std::io;

use anyhow::Result;
use clap::{CommandFactory, Parser};

use markdown_tools::add;

use crate::args::{Cli, Command, Format};

use self::args::Target;

fn main() -> Result<()> {
    let cli = Cli::parse();
    let _ = (cli.git_dir, cli.verbose, cli.token);
    match cli.command {
        Command::Render { target } => match target {
            Target::Javascript => {
                todo!()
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
