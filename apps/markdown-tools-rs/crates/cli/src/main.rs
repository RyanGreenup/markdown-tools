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

fn main() -> Result<()> {
    let cli = Cli::parse();
    let _ = (cli.git_dir, cli.verbose, cli.token);
    match cli.command {
        Command::Add { a, b } => {
            let sum = add(a, b);
            match cli.format {
                Format::Text => println!("{}", sum.total),
                Format::Json => println!("{}", serde_json::to_string(&sum)?),
            }
        }
        Command::Push { dir: _, quiet: _ } => todo!(),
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
