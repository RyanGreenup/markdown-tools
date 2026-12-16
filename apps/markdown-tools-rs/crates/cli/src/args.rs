//! Command line definition.

use std::path::PathBuf;

use clap::{Parser, Subcommand, ValueEnum};
use clap_complete::Shell;

#[derive(Debug, Parser)]
#[command(version, about, arg_required_else_help = true)]
pub(crate) struct Cli {
    #[command(subcommand)]
    pub(crate) command: Command,
}

/// What `render` produces.
#[derive(Clone, Copy, Debug, ValueEnum)]
pub(crate) enum Target {
    /// JavaScript with JSX left in place for Solid's compiler
    Javascript,
    /// HTML (not implemented yet)
    Html,
}

#[derive(Debug, Subcommand)]
pub(crate) enum Command {
    /// Render an MDX file, or a built-in sample when no file is given
    Render {
        /// What to render the MDX to
        target: Target,
        /// Path to the MDX file to render; omit it to render a built-in sample
        file_path: Option<PathBuf>,
        /// Compile the JSX with Solid's compiler for server rendering, so the
        /// JavaScript comes back with no JSX left
        #[arg(long)]
        compiled: bool,
    },
    /// Print shell completions to stdout
    #[command(hide = true)]
    Completions {
        /// Shell to generate completions for
        shell: Shell,
    },
}

#[cfg(test)]
mod tests {
    use clap::CommandFactory;

    use super::Cli;

    #[test]
    fn verify_cli() {
        Cli::command().debug_assert();
    }
}
