//! Command line definition.
//!
//! Boilerplate example: use the shape, keep the completions, overhaul for
//! correctness in the application.

use std::path::PathBuf;

use clap::{ArgAction, Parser, Subcommand, ValueEnum};
use clap_complete::Shell;

/// Environment variable that supplies `--token` when the flag is absent.
const TOKEN_ENV: &str = "APP_TOKEN";

#[derive(Debug, Parser)]
#[command(version, about, arg_required_else_help = true)]
pub(crate) struct Cli {
    /// Example boolean flag shared by all subcommands
    #[arg(short = 'C', long = "git-dir", global = true)]
    pub(crate) git_dir: bool,

    /// Increase verbosity (-v, -vv, -vvv)
    #[arg(short, long, action = ArgAction::Count, global = true)]
    pub(crate) verbose: u8,

    /// API token, falls back to the environment when the flag is absent
    #[arg(long, env = TOKEN_ENV, hide_env_values = true, global = true)]
    pub(crate) token: Option<String>,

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
