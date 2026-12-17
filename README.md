# Darcula Solid Syntax

TextMate highlighting and bracket pairs for Vue and PHP, including embedded TypeScript, JavaScript, HTML and CSS.

Requires Orca 1.4.246 or later. In **Settings → Plugins**, search the Community catalog for **Darcula Solid Syntax** by **bejibxeop**. Review the requested access before enabling it.

## Try it

Open a .vue file containing a template, a TypeScript script and a style block.
Then open a .php file. The plugin registers file associations, comment rules,
bracket pairs and TextMate grammars for both languages. It includes the
embedded grammars those rules reference.

![Vue and PHP grammar preview](images/languages.png)

The preview renders the packaged grammars with the companion Darcula Solid
palette. Your active editor theme controls the colors. The grammar package
works on its own and runs no worker.

## Troubleshooting

If another plugin already handles the same extension, check its syntax
associations. Reload the file after changing the enabled syntax plugins.
For custom rules, edit the files under `syntaxes/` and validate the manifest.

## Development

Validate with `orca-ide plugin check .`. On systems where the Orca CLI is called `orca`, use that command instead.

## License

[MIT](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.txt)
