# Zotero 11 compatibility

PaperMiner now declares `strict_max_version: "11.*"` in its manifest.
The plugin was tested against Zotero 11.0's runtime with the full automated
test suite (187 tests).

## Changes for Zotero 11

- **Lazy item data**: Zotero 11 loads item data types such as `childItems`,
  `tags`, `creators` and `itemData` on demand. AI summary lookup, PDF
  attachment lookup, paper context metadata and rating writes now call
  `loadDataType()` (via a version-safe helper) before synchronous accessors.
- **Multiple windows and library tabs**: rating click handling and the item
  context menu are installed per main window and re-checked when each library
  view loads. Rating handlers are removed when a window unloads.
- **XUL boolean attributes**: the chat dock now checks for presence of the
  `collapsed` attribute instead of comparing it with `"true"`, and removes
  the attribute (or sets splitter state to `open`) to expand the context pane.
- **Script loading**: `bootstrap.js` uses
  `loadSubScriptWithOptions({ target, allowUnsafeURL: true })` when available,
  falling back to `loadSubScript()` on older Zotero versions.

## Compatibility strategy

- Zotero 7–10 remain supported: new APIs are feature-detected before use.
- Zotero 11's `onLibraryViewLoad` / `onLibraryViewUnload` hooks are forwarded
  from `bootstrap.js` and handled safely when absent.
- The developer guide is at
  https://www.zotero.org/support/dev/zotero_11_for_developers/
