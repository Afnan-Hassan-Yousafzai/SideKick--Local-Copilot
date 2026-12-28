# Changelog

## Unreleased

- Added an example-driven setup guide, configuration reference and engineering notes.
- Included sidebar assets in the extension package and connected the start command to the chat view.
- Fixed inline suggestions losing identifiers and whitespace during Markdown cleanup.
- Consolidated chat and workspace review handling for streamed and plain JSON replies.
- Added confirmation for named file edits and feedback based on the editor result.
- Retired outdated diagnostic actions without undoing subsequent user input.
- Limited stored conversation history and removed automatically attached context from new stored user turns.
- Added automated tests and a CI workflow covering compile, lint, extension activation and packaging.
