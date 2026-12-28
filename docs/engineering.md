# Synapse engineering notes

## Design decisions

The extension puts inference behind a configurable chat completions endpoint. A small model can run locally without hosting a separate application backend. Response quality, latency and memory use depend on the model and hardware. Synapse integrates an existing model. It does not train or fine-tune one.

| Component | Responsibility |
| --- | --- |
| `src/extension.ts` | Activation, warm-up, inline suggestions, diagnostics and edit tracking |
| `src/SidebarProvider.ts` | Webview messages, file sampling, prompt assembly, history and file confirmation |
| `src/webview/` | Chat interface, mentions, mode selection and suggestion controls |
| `src/chat.ts` | Chunk decoding, SSE events and JSON replies |
| `src/policy.ts` | Endpoint validation, workspace paths and completion formatting |

### Why sample files?

Reviewing every file adds latency and may exceed the model context window. The current sampler takes the first matching results. It performs no semantic ranking. A useful next experiment is to compare this approach with explicit file mentions on the same tasks, recording correctness, time to first token and memory use.

### Why separate chat from editor suggestions?

Chat uses streaming output. A UTF-8 character or event may span multiple reads. The decoder buffers partial lines, detects the terminal event and handles plain JSON. Editor suggestions instead wait for a complete response. An outdated diagnostic response is discarded if the active document or version changes.

### What needs human review?

Named chat suggestions can replace an entire document. Review the proposed code and the absolute target shown by VS Code. A new file is written immediately after confirmation. Existing document edits use the editor and may be saved by Auto Save. A diagnostic fix edits the buffer before Keep or Undo. Later typing retires those controls, so use normal editor undo if needed.

The path guard skips absolute and parent paths, symbolic links and selected protected folders. It does not isolate the extension from other processes. Work in a trusted local folder and inspect generated changes. Clear existing history when upgrading from a build that stored attached context.

## Build a local VSIX

From a clean checkout with dependencies installed, run the following command. The package uses a local publisher identifier for development. Check publisher ownership and licensing before any public release.

```sh
npx --yes @vscode/vsce@4.1.1 package --no-dependencies --skip-license
```

## Release checklist

- Run lint, unit tests and the VS Code host suite. Check the compiled webview assets inside the VSIX.
- Install into a clean VS Code profile. Test with a local model online, then offline.
- Exercise a file mention, workspace review and clear history during a reply.
- Check inline completions with manual mode enabled and disabled.
- Check Keep, Undo, changing editors during a fix, and typing after a fix.
- Decline a named edit and check the original file. Confirm another edit in a disposable folder.
- Record the model tag, operating system, VS Code version and observed results before publishing.
