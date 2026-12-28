# Synapse

**A local-first AI coding assistant for VS Code**

Designed and built independently by [Afnan Hassan](https://github.com/Afnan-Hassan-Yousafzai) · Cybersecurity & AI/ML Engineering · [LinkedIn](https://pk.linkedin.com/in/afnan-hassan-9245bb378)

Ask a question about a selection, attach a related file with `@`, and watch the reply stream into the editor sidebar. Synapse also suggests inline completions and proposes fixes for diagnostics. By default it calls an Ollama-compatible server on localhost.

[Quick start](#quick-start) · [Data flow](#where-your-code-goes) · [Settings](#settings) · [Engineering notes](docs/engineering.md) · [Changes](CHANGELOG.md)

## Try it in one minute

With the extension and model running, open a **trusted test folder**. Create `prices.ts` with this example.

```ts
export function average(prices: number[]) {
  return prices.reduce((sum, price) => sum + price, 0) / prices.length;
}
```

Select the function, open **Synapse: Start Assistant** from the Command Palette and choose **Write Tests**. Ask *“Which input makes this return NaN? Write a test that demonstrates it before proposing a fix.”*

An empty array gives `0 / 0`. Check that the model catches this case. Decide whether your application should reject empty input or return a default value before accepting any change.

| In the editor | What happens |
| --- | --- |
| Type `@` in chat | Pick a workspace file to include alongside the active editor. |
| Select a mode | General, Refactor, Write Tests, Document and Review change the request sent to the model. |
| Click **Review Workspace** | Review a sample of up to eight matching files. For more control, attach specific files in chat. |
| Press **Alt+/** | Trigger inline suggestions. VS Code can also request them automatically. |
| Choose **Fix Error with AI** on a diagnostic | A proposed edit appears in the document. Use **Keep** or **Undo** before further edits. |
| Accept a chat suggestion | A named target prompts before file creation or full replacement. An unnamed snippet replaces the selection or inserts at the cursor. |

## Quick start

Use desktop VS Code compatible with `^1.125.0`. The source build uses Node.js 24 and npm. Install [Ollama](https://ollama.com/) separately or supply a compatible chat completions endpoint.

1. Start Ollama. If its desktop service is already running, skip `ollama serve`. Otherwise start it in a separate terminal.
2. Download the default model and confirm it is available.

   ```sh
   ollama pull qwen2.5-coder:1.5b
   ollama list
   ```

3. For a packaged build, choose **Extensions → … → Install from VSIX** in VS Code and select the local file. For a source build, run the commands below from the project root and press **F5** with **Run Extension** selected.

   ```sh
   npm ci
   npm run compile
   ```

4. In the new window, open a trusted folder and run **Synapse: Start Assistant**. Use a disposable file for the first test.

## Where your code goes

```mermaid
flowchart TD
    A[Editor and diagnostics] --> B[Extension host]
    C[Chat and file mentions] --> B
    B --> D[Context selection]
    D --> E[Configured model endpoint]
    E --> F[Streamed chat or editor suggestion]
    F --> G[Review in VS Code]
    G --> H[Keep, undo or reject]
```

- **Chat** can send the first 3,000 characters of the active file and of each attached file, plus the selected text. The selection is additional and can be longer.
- **Workspace review** uses up to 3,000 characters per sampled file and 8,000 characters of file content overall. It can miss relevant files. The first workspace root is used for relative paths.
- **Inline completion** uses the current line up to the cursor and up to 40 previous lines. Diagnostic fixes include the diagnostic message and affected lines.
- **History** retains up to 20 recent messages in VS Code workspace state. New user turns store the displayed prompt without automatically appended source. Prompts and replies can still contain code. Clear history before switching endpoints or sharing a workspace.

> A remote endpoint receives the supplied context and chat history. Use an endpoint you trust. The extension does not redact secrets or verify model output. Review the diff before saving or running generated code.

## Settings

The original `sidekick.*` IDs keep existing configurations working. Configure the endpoint in **User Settings** on the machine running the extension.

| Setting | Default | Purpose |
| --- | --- | --- |
| `sidekick.apiUrl` | `http://localhost:11434/v1/chat/completions` | Chat completions endpoint |
| `sidekick.modelName` | `qwen2.5-coder:1.5b` | Exact model tag |
| `sidekick.maxTokens` | `300` | Output limit for fixes and inline completions |
| `sidekick.autoLoadOnStartup` | `true` | Send a short warm-up request on startup |
| `sidekick.manualTriggerOnly` | `false` | Suppress automatic inline requests when enabled |

For on-demand use, set the following in user settings.

```json
{
  "sidekick.autoLoadOnStartup": false,
  "sidekick.manualTriggerOnly": true
}
```

## Troubleshooting

| Symptom | First check |
| --- | --- |
| Model cannot warm up | Compare `ollama list` with the configured tag. Verify that the local service is running on the configured port. |
| No inline text | Check VS Code inline suggestions, shortcut conflicts and manual trigger mode. Try **Alt+/** after typing a few characters. |
| A file is skipped | Check the first workspace folder, protected paths and symbolic links. Use a regular source file in the workspace. |
| The sidebar is empty | Reload the window, check Workspace Trust and inspect **Output → Log (Extension Host)**. |

## Development

```sh
npm run lint
npm run test:unit
npm test
```

Unit tests run without a model server. The integration suite downloads VS Code on first use and needs a display. Linux CI uses Xvfb. See the [engineering notes](docs/engineering.md) for packaging and a release checklist.
