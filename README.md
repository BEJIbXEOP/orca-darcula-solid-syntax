# Darcula Solid Syntax

TextMate highlighting and bracket pairs for Vue and PHP, including embedded TypeScript, JavaScript, HTML and CSS.

Requires Orca 1.4.246 or later. In **Settings → Plugins**, search the Community catalog for **Darcula Solid Syntax** by **bejibxeop**. Review the requested access before enabling it.

## Check syntax highlighting

Open a Vue component and a PHP file in Orca's code editor. The plugin
registers file associations, comment rules, bracket pairs and TextMate
grammars for both extensions.

| File | Try this | Check the result |
| --- | --- | --- |
| `.vue` | Put a TypeScript variable in `<script setup lang="ts">` and reference it in `{{ title }}`. | Script keywords, template expressions and CSS inside `<style>` receive syntax colors. |
| `.php` | Open a class with a typed method that returns a string. | Keywords, variable names and string literals are highlighted. |

![A Vue component with TypeScript, template expressions and scoped CSS beside a typed PHP class](images/languages.png)

This sample uses the included grammars with
[Darcula Solid Editor](https://github.com/BEJIbXEOP/orca-darcula-solid).
You can keep your current editor theme. It determines the actual colors.

## Troubleshooting

If a file opens as plain text, check its extension and look for another
enabled syntax plugin that claims it. Reopen the file after changing the
enabled plugins. Only `.vue` and `.php` have file associations here.
The extra grammars support embedded code. This plugin runs no language server
or worker.

## Development

Validate with `orca-ide plugin check .`. On systems where the Orca CLI is called `orca`, use that command instead.

## License

[MIT](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.txt)
