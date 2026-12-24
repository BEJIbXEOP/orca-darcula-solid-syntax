# Solid Syntax

Navigate PHP classes, Laravel routes, Vue components and JavaScript or TypeScript imports. Includes Vue and PHP syntax highlighting.

Requires Orca 1.4.311 or later. In **Settings → Plugins**, search the Community catalog for **Solid Syntax** by **bejibxeop**. Review the requested access before enabling it.

## Navigate a project

Solid Syntax was previously called Darcula Solid Syntax. It keeps the original
plugin ID. Version 0.2.0 adds a **trusted worker with your user account's
permissions**. Approval is required when upgrading. The worker reads local
project files and uses the local Orca CLI to open a file at a line and column.
It does not run PHP, Composer, npm scripts or application code.

1. Open a saved PHP, Vue, JS or TS file in a local Orca desktop workspace.
   Choose **Solid** next to **Source** for a read-only navigation view.
2. **Ctrl+click** a symbol to open its definition in an Orca tab. Use **⚙** to
   change the modifier. Choose a result if several definitions match.
3. **F12** previews the definition in Solid. **Alt+Left** and **Alt+Right** move
   through Solid's history. Click **Открыть в Source** to edit the target. The **Solid Syntax**
   sidebar also opens symbols and files directly. Search for a name or
   `ClassName::method`. The plugin interface is in Russian.

![A jump from a PHP method call to the hex method in Palette.php](images/navigation.png)

PHP navigation uses namespaces, imports, inheritance, traits, typed parameters
and properties. Laravel support includes controller actions, named routes,
Blade views and some facade and Eloquent calls when Illuminate is installed.
Vue supports local components, Options API methods and script setup bindings.
Import resolution covers relative paths and common `@/` and `~/` layouts.
Computed names, runtime bindings and complex type inference may require a search.

The index stays in memory. Click **↻** to rescan after external changes.
Orca provides the document text without its path. Save changes in Source
before using Solid. If multiple files match, select the correct path.
The worker skips symlinks, hidden paths, node_modules, generated directories
and vendor packages except Laravel's Illuminate sources. It reads UTF-8 files
up to 384 KiB and limits a scan to 20,000 files or approximately 128 MiB.
The footer reports skipped files and incomplete scans.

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
enabled plugins. Only `.vue` and `.php` have file associations here. The Solid view also supports JS, TS, JSX, TSX and MJS files.

## Development

The compiled editor is included. To rebuild from the repository root with Node.js 24 and npm, run `npm ci` and `npm run build`. Validate with `orca-ide plugin check .`. On systems where the Orca CLI is called `orca`, use that command instead.

## License

[MIT](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.txt)
