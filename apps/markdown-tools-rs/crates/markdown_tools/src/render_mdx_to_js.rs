use satteri_mdxjs::{ElementAttributeNameCase, Options};

use thiserror;

/// Render MDX to JS
///
/// # Usage
///
/// ```
///
/// let source = r#"import { Counter } from "./Counter";
///
/// # Hello from Sätteri
///
/// <Counter start={2} />
///
/// <div class="note">hi</div>
/// "#;
///
/// let js = mdx_source_text;
/// println!(js);
/// ```
///
/// ## Errors
///
/// When satteri is unable to render the MDX source text into JS.
fn main(mdx_source_text: &str) -> Result<(), Error> {
    let options = Options {
        jsx: true, // keep JSX so Solid's compiler handles it
        jsx_import_source: Some("solid-js".into()),
        provider_import_source: Some("solid-mdx".into()),
        element_attribute_name_case: ElementAttributeNameCase::Html, // class, not className
        ..Options::default()
    };

    let js = satteri::compile_mdx(source, &options)?;
    println!("{js}");
    Ok(())
}

#[derive(thiserror::Error, Debug)]
pub enum Error {
    #[error("unable to compile mdx to js")]
    Disconnect(#[from] String),
}
