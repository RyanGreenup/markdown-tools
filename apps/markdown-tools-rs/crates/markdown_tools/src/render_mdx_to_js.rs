use satteri_mdxjs::{ElementAttributeNameCase, Options};
use solidjs_compiler::{CompileOptions, Generate, compile};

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
/// Which returns:
///
/// ```js
/// /*@jsxRuntime automatic*/
/// /*@jsxImportSource solid-js*/
/// import { useMDXComponents as _provideComponents } from "solid-mdx";
/// function _createMdxContent(props) {
///     const _components = Object.assign({ h1: "h1" }, _provideComponents(), props.components);
///     const { Counter } = _components;
///     if (!Counter) _missingMdxReference("Counter", true);
///     return <><_components.h1>{"Hello from Sätteri"}</_components.h1>{"\n"}<Counter start={2} />{"\n"}<div class="note">{"hi"}</div></>;
/// }
/// function MDXContent(props = {}) {
///     const { wrapper: MDXLayout } = Object.assign({}, _provideComponents(), props.components);
///     return MDXLayout ? <MDXLayout {...props}><_createMdxContent {...props} /></MDXLayout> : _createMdxContent(props);
/// }
/// export default MDXContent;
/// function _missingMdxReference(id, component) {
///     throw new Error("Expected " + (component ? "component" : "object") + " `" + id + "` to be defined: you likely forgot to import, pass, or provide it.");
/// }
///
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

/// Render MDX source text to JS that Solid's compiler has already compiled for
/// server rendering, so no JSX is left.
///
/// The output imports its runtime helpers from `@solidjs/web`. Components that
/// the MDX imports are separate modules and still need compiling on their own.
///
/// # Usage
///
/// ```
/// let js = markdown_tools::render_compiled("<div class=\"note\">hi</div>\n").unwrap();
/// assert!(js.contains("@solidjs/web"));
/// assert!(js.contains("_$ssr("));
/// ```
///
/// # Errors
///
/// Returns [`Error::Compile`] when satteri cannot compile the MDX source text,
/// and [`Error::CompileJsx`] when Solid's compiler rejects the resulting JSX.
pub fn render_compiled(mdx_source_text: &str) -> Result<String, Error> {
    let jsx = render(mdx_source_text)?;
    let options = CompileOptions {
        filename: Some("mdx-content.jsx".into()),
        generate: Generate::Ssr,
        hydratable: false,
        ..CompileOptions::default()
    };

    compile(&jsx, &options)
        .map(|output| output.code)
        .map_err(|error| Error::CompileJsx(error.to_string()))
}

/// Failure to render MDX to JS.
#[derive(thiserror::Error, Debug)]
pub enum Error {
    /// satteri rejected the MDX
    ///
    /// Contains the message from Satteri.
    #[error("unable to compile mdx to js: {0}")]
    Compile(String),
    /// Solid's compiler rejected the JSX that satteri produced
    ///
    /// Contains the message from Solid's compiler.
    #[error("unable to compile jsx for solid: {0}")]
    CompileJsx(String),
}

#[cfg(test)]
mod tests {
    use super::{render, render_compiled};

    #[test]
    fn keeps_jsx_and_html_attribute_names() {
        let js = render("<div class=\"note\">hi</div>\n").unwrap();
        assert!(js.contains("@jsxImportSource solid-js"), "{js}");
        assert!(js.contains("from \"solid-mdx\""), "{js}");
        assert!(js.contains("<div class=\"note\">"), "{js}");
    }

    #[test]
    fn compiled_output_has_no_jsx() {
        let js = render_compiled("<div class=\"note\">hi</div>\n").unwrap();
        assert!(js.contains("from \"@solidjs/web\""), "{js}");
        assert!(js.contains("from \"solid-mdx\""), "{js}");
        assert!(!js.contains("<div class=\"note\">hi</div>"), "{js}");
    }

    #[test]
    fn compiled_reports_invalid_mdx() {
        assert!(render_compiled("<div>\n").is_err());
    }

    #[test]
    fn reports_invalid_mdx() {
        assert!(render("<div>\n").is_err());
    }
}
