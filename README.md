# Blood for VS Code, with the language server

Highlighting and editing rules for `.blood` files, plus everything `blood lsp` offers:

- errors as you type
- hover text with signatures and docs
- go to definition
- document and workspace symbols, and folding

The server doesn't have completion, rename, find references or formatting yet. Go to definition also doesn't open the installed standard library, though hover works there.

## Install

You need [Blood](https://github.com/anomalyco/blood#get-started), Node.js 22+ and VS Code 1.91+. Then:

```sh
git clone https://github.com/devsoftx/vscode-blood && cd vscode-blood
npm install
npm run package
code --install-extension blood-language-server-0.1.0.vsix
```

This replaces the [extension in the Blood repository](https://github.com/anomalyco/blood/tree/dev/editors/textmate). If you have that one, uninstall it first: both define the `blood` language.

## How it works

The extension starts one `blood lsp` per project when you open a file from it. A project is the closest folder above the file with a `workspace.blood`, or else the closest with a `package.blood`. A file outside any project gets highlighting only, because `blood lsp` needs a `package.blood`. The server starts only in folders you trust.

| Setting | Default | What it does |
|---|---|---|
| `blood.server.enabled` | `true` | Starts the language server |
| `blood.server.path` | empty | Full path to `blood`. When empty, it's [found automatically](#finding-blood) |
| `blood.trace.server` | `off` | Logs the messages to and from the server |

Commands: **Blood: Restart Language Server** and **Blood: Show Language Server Output**.

### Blood file icon

To show a red drop beside `.blood` files in the Explorer, open **Preferences: File Icon Theme** in the Command Palette and select **Blood Drop**. VS Code allows one file icon theme at a time, so this theme includes simple icons for other files and folders. The language features work with any file icon theme.

### Finding Blood

When `blood.server.path` is empty, the extension uses the first `blood` it finds on `PATH`, then in:

- **Windows:** `%LOCALAPPDATA%\Programs\Blood\bin`
- **macOS and Linux:** `$BLOOD_HOME/bin`, `~/.blood/bin`, `~/.local/bin`, `~/.local/blood`

If you installed Blood somewhere else, set `blood.server.path`.

## Develop

Open this folder in VS Code and press F5. `npm test` type-checks, builds and runs the tests in a downloaded copy of VS Code. On Linux without a display, use `xvfb-run -a npm test`.

`npm run coverage` runs the same tests, writes a report to `coverage/index.html` and fails if any statement, branch, function or line in `src/` isn't covered.

`npm run e2e` installs the packaged `.vsix` in VS Code and uses it through the window: opening files, hovering, typing, clicking buttons. It needs Blood installed by its installer, and saves a screenshot to `test-results/` when a test fails. To run one file, add its name: `npm run e2e -- servers`. GitHub Actions runs these tests on Linux and Windows, and fails if together they don't cover all of `src/`. It runs them on macOS too, but a release doesn't wait for that.

## Project page

The project page is configured for [devsoftx.github.io/vscode-blood](https://devsoftx.github.io/vscode-blood/). Its static source, including copies of the image kit files needed by previews, is in `docs/`. GitHub Actions verifies the image copies and deploys `docs/` from `main` using `.github/workflows/pages.yml`. Enable **GitHub Pages → Build and deployment → GitHub Actions** in repository settings if Pages has not been enabled yet.

To preview locally, serve `docs/` with any static HTTP server. For example, run `python -m http.server 8765 --directory docs` from the repository root.

The extension and this page are covered by the [MIT License](LICENSE).

## Release

Every push is tested, and GitHub Actions keeps the `.vsix` with the run. To publish one as a [GitHub release](https://github.com/devsoftx/vscode-blood/releases), change the version and push its tag:

```sh
npm version patch
git push --follow-tags
```

## Credits

This is an unofficial extension. The files in `grammar/` come unchanged from [`editors/textmate/`](https://github.com/anomalyco/blood/tree/dev/editors/textmate) in the Blood repository (last changed there in `31eb1c44d`), under the MIT license in [`grammar/LICENSE`](grammar/LICENSE).
