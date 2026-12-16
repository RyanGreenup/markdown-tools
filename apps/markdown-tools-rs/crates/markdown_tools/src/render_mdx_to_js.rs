use satteri_mdxjs::{ElementAttributeNameCase, Options};

/// Render MDX source text to JS that keeps its JSX for Solid's compiler.
///
/// # Usage
///
/// ```
/// let source = r#"import { Counter } from "./Counter";
///
/// # Hello from Sätteri
///
/// <Counter start={2} />
///
/// <div class="note">hi</div>
/// "#;
///
/// let js = markdown_tools::render(source).unwrap();
/// println!("{js}");
/// ```
///
/// # Errors
///
/// Returns [`Error::Compile`] when satteri cannot compile the MDX source text.
pub fn render(mdx_source_text: &str) -> Result<String, Error> {
    let options = Options {
        jsx: true, // keep JSX so Solid's compiler handles it
        jsx_import_source: Some("solid-js".into()),
        provider_import_source: Some("solid-mdx".into()),
        element_attribute_name_case: ElementAttributeNameCase::Html, // class, not className
        ..Options::default()
    };

    satteri::compile_mdx(mdx_source_text, &options).map_err(Error::Compile)
}

/// Failure to render MDX to JS.
#[derive(thiserror::Error, Debug)]
pub enum Error {
    /// satteri rejected the MDX
    ///
    /// Contains the message from Satteri.
    #[error("unable to compile mdx to js: {0}")]
    Compile(String),
}

#[cfg(test)]
mod tests {
    use super::render;

    #[test]
    fn keeps_jsx_and_html_attribute_names() {
        let js = render("<div class=\"note\">hi</div>\n").unwrap();
        assert!(js.contains("@jsxImportSource solid-js"), "{js}");
        assert!(js.contains("from \"solid-mdx\""), "{js}");
        assert!(js.contains("<div class=\"note\">"), "{js}");
    }

    #[test]
    fn reports_invalid_mdx() {
        assert!(render("<div>\n").is_err());
    }
}
