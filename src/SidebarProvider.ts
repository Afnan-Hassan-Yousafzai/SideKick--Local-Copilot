import { randomBytes } from 'node:crypto';
import { workspacePath, modelUrl } from './policy';
import { readChat } from './chat';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export class SidebarProvider implements vscode.WebviewViewProvider {
    private _view?: vscode.WebviewView;
    private _chatHistory: { role: string, content: string, displayContent?: string }[] = [];

    constructor(private readonly _context: vscode.ExtensionContext) {
        this._chatHistory = (this._context.workspaceState.get<{ role: string, content: string, displayContent?: string }[]>('sidekickChatHistory') || []).slice(-20).map(item => ({
            role: item.role, content: item.displayContent ?? item.content
        }));
    }

    public resolveWebviewView(
        webviewView: vscode.WebviewView,
        context: vscode.WebviewViewResolveContext,
        _token: vscode.CancellationToken,
    ) {
        this._view = webviewView;

        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [this._context.extensionUri]
        };

        const cssPath = path.join(this._context.extensionUri.fsPath, 'src', 'webview', 'style.css');
        const jsPath = path.join(this._context.extensionUri.fsPath, 'src', 'webview', 'main.js');

        let cssContent = '';
        let jsContent = '';

        try { cssContent = fs.readFileSync(cssPath, 'utf8'); } catch (err) { console.warn('CSS file not found:', cssPath); }
        try { jsContent = fs.readFileSync(jsPath, 'utf8'); } catch (err) { console.warn('JS file not found:', jsPath); }

        const htmlPath = path.join(this._context.extensionUri.fsPath, 'src', 'webview', 'index.html');
        let htmlContent = fs.readFileSync(htmlPath, 'utf8');

        htmlContent = htmlContent.replace('    /* CSS PLACEHOLDER - WILL BE REPLACED BY EXTENSION */', () => cssContent);
        htmlContent = htmlContent.replace('    /* JS PLACEHOLDER - WILL BE REPLACED BY EXTENSION */', () => jsContent);

        webviewView.webview.html = htmlContent.replaceAll('__NONCE__', randomBytes(18).toString('base64'));

        webviewView.webview.onDidReceiveMessage(async (data) => {
            switch (data.command) {
                case 'sendMessage':
                    await this.handleUserMessage(data.text, data.mode, data.mentions, data.displayText);
                    break;
                case 'reviewWorkspace':
                    await this.handleWorkspaceReview(data.mode, data.files);
                    break;
                case 'webviewReady':
                    this._view?.webview.postMessage({ command: 'loadHistory', history: this._chatHistory });

                    if (vscode.window.activeTextEditor) {
                        const fileName = path.basename(vscode.window.activeTextEditor.document.fileName);
                        this._view?.webview.postMessage({ command: 'updateActiveFile', fileName: fileName });
                    }

                    try {
                        const workspaceRoot = (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0]) ? vscode.workspace.workspaceFolders[0].uri.fsPath : this._context.extensionUri.fsPath;
                        const uris = await vscode.workspace.findFiles('**/*.{js,ts,py,java,go,rs,cpp,c,cs,php,html,css,json,md}', '**/node_modules/**', 200);
                        const fileList = uris.map(u => path.relative(workspaceRoot, u.fsPath));
                        this._view?.webview.postMessage({ command: 'workspaceFiles', files: fileList });
                    } catch (e) {}
                    break;
                case 'clearHistory':
                    this._chatHistory = [];
                    this._context.workspaceState.update('sidekickChatHistory', []);
                    this._view?.webview.postMessage({ command: 'historyCleared' });
                    break;
                case 'applyCode':
                    try {
                        const success = await this.applyCodeToFile(data.code, data.filepath);
                        await webviewView.webview.postMessage({command: 'codeApplied', id: data.id, success});
                    } catch (error) {
                        vscode.window.showErrorMessage(String(error));
                        await webviewView.webview.postMessage({command: 'codeApplied', id: data.id, success: false});
                    }
                    break;
            }
        });

        const activeEditor = vscode.window.onDidChangeActiveTextEditor(editor => {
            if (editor && this._view) {
                const fileName = path.basename(editor.document.fileName);
                this._view.webview.postMessage({ command: 'updateActiveFile', fileName: fileName });
            }
        });

        webviewView.onDidDispose(() => {
            activeEditor.dispose();
            if (this._view === webviewView) { this._view = undefined; }
        });

        if (vscode.window.activeTextEditor) {
            const fileName = path.basename(vscode.window.activeTextEditor.document.fileName);
            this._view?.webview.postMessage({ command: 'updateActiveFile', fileName: fileName });
        }
    }

    public sendMessageToWebview(message: any) {
        if (this._view) {
            this._view.webview.postMessage(message);
        }
    }

    private async handleWorkspaceReview(mode?: string, files?: string[]) {
        if (!this._view) {return;}

        try {
            if (!vscode.workspace.workspaceFolders?.length) { throw new Error('Open a workspace folder first.'); }
            const filesToInclude: { path: string, content: string }[] = [];
            const workspaceRoot = (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0]) ? vscode.workspace.workspaceFolders[0].uri.fsPath : this._context.extensionUri.fsPath;

            if (files && files.length > 0) {
                for (const relPath of files) {
                    try {
                        const abs = workspacePath(workspaceRoot, relPath);
                        const content = fs.readFileSync(abs, 'utf8');
                        const trimmed = content.substring(0, 3000);
                        filesToInclude.push({ path: relPath, content: trimmed });
                    } catch {}
                }
            } else {
                const uris = await vscode.workspace.findFiles('**/*.{js,ts,py,java,go,rs,cpp,c,cs,php,html,css,json,md}', '**/node_modules/**', 8);
                for (const uri of uris) {
                    try {
                        const content = fs.readFileSync(workspacePath(workspaceRoot, path.relative(workspaceRoot, uri.fsPath)), 'utf8');
                        const trimmed = content.substring(0, 3000);
                        const rel = path.relative(workspaceRoot, uri.fsPath);
                        filesToInclude.push({ path: rel || uri.fsPath, content: trimmed });
                    } catch {}
                }
            }

            if (!filesToInclude.length) { throw new Error('No supported files found in the first workspace folder.'); }
            const MAX_COMBINED = 8000;
            let filesContext = '';
            let accumulated = 0;
            for (const f of filesToInclude) {
                const remainingBudget = MAX_COMBINED - accumulated;
                if (remainingBudget <= 0) {break;}
                const take = Math.min(f.content.length, remainingBudget);
                filesContext += `\n[FILE: ${f.path}]\n${f.content.substring(0, take)}\n`;
                accumulated += take;
            }

            const prompt = `Review the following project files and provide an overall review, list issues, and give actionable fixes. Include code examples inside triple backticks when suggesting changes.\n\n${filesContext}`;
            const displayPrompt = 'Please review the workspace and provide an overall review and actionable fixes.';

            await this.requestChat(prompt, displayPrompt, mode);
        } catch (error: any) {
            this._view?.webview.postMessage({ command: 'error', text: error.message });
        }
    }

    private async handleUserMessage(prompt: string, mode?: string, mentions?: string[], displayText?: string) {
        if (!this._view) {return;}

        try {
            let fileContext = "";
            let selectedText = "";
            const editor = vscode.window.activeTextEditor;
            const workspaceRoot = (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0]) ? vscode.workspace.workspaceFolders[0].uri.fsPath : '';

            if (mentions && mentions.length > 0 && workspaceRoot) {
                fileContext += `\n\n--- ATTACHED FILES CONTEXT ---\n`;
                for (const mention of mentions) {
                    try {
                        const filePath = workspacePath(workspaceRoot, mention);
                        const content = fs.readFileSync(filePath, 'utf8');
                        const limitedContent = content.substring(0, 3000);
                        fileContext += `\n[FILE: ${mention}]\n\`\`\`\n${limitedContent}\n\`\`\`\n`;
                    } catch (error) {
                        console.error(`Synapse couldn't read file: ${mention}`);
                    }
                }
            }

            if (editor) {
                const fileName = path.basename(editor.document.fileName);
                const code = editor.document.getText();
                const limitedCode = code.substring(0, 3000);

                if (!editor.selection.isEmpty) {
                    selectedText = editor.document.getText(editor.selection);
                }

                fileContext += `\n\n[CONTEXT: CURRENT FILE IS ${fileName}]\n${limitedCode}`;

                if (selectedText) {
                    fileContext += `\n\n[IMPORTANT: THE USER HAS HIGHLIGHTED THE FOLLOWING CODE. FOCUS YOUR ANSWER ON THIS:]\n${selectedText}`;
                }
            }

            await this.requestChat(prompt + fileContext, displayText || prompt, mode);
        } catch (error) {
            this._view?.webview.postMessage({ command: 'error', text: String(error) });
        }
    }

    private busy = false;

    private async requestChat(prompt: string, display: string, mode?: string) {
        if (this.busy) { throw new Error('Wait for the current response before sending another request.'); }
        this.busy = true;
        const history = this._chatHistory;
        try {
            const config = vscode.workspace.getConfiguration('sidekick');
            const apiUrl = config.get<string>('apiUrl') || 'http://localhost:11434/v1/chat/completions';
            const model = config.get<string>('modelName') || 'qwen2.5-coder:1.5b';
            const apiMessages = this._chatHistory.map(msg => ({ role: msg.role, content: msg.content }));

            apiMessages.push({role: 'user', content: prompt});
            const systemPrompt = `You are Synapse, an expert coding assistant.
CRITICAL INSTRUCTIONS:
1. ONLY use markdown code blocks when you are providing ACTUAL CODE.
2. WHEN PROVIDING CODE FOR A SPECIFIC FILE (new or existing), you MUST include the file path exactly like this:
\`\`\`language:path/to/file.ext
[COMPLETE CODE HERE]
\`\`\`
3. If you are creating a NEW file, always use the above format.`;

            const messages = [
                { role: "system", content: systemPrompt },
                ...(mode ? [{ role: 'system', content: `Task mode: ${mode}.` }] : []),
                { role: "system", content: "If the user asks you to modify code across multiple files, provide the complete modified code blocks clearly with their file paths." },
                ...apiMessages
            ];

            const response = await fetch(modelUrl(apiUrl), {
                redirect: 'error',
                signal: AbortSignal.timeout(180000),
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: model,
                    messages: messages,
                    temperature: 0.3,
                    stream: true
                })
            });

            let first = true;
            const assistantText = await readChat(response, text => {
                if (history !== this._chatHistory) { return; }
                this._view?.webview.postMessage({command: first ? 'receiveStream' : 'streamChunk', text});
                first = false;
            });

            if (history !== this._chatHistory) { return; }
            // Do not persist attached source or automatic file context in the user turn.
            history.push({role: 'user', content: display}, {role: 'assistant', content: assistantText});
            if (history.length > 20) { history.splice(0, history.length - 20); }
            await this._context.workspaceState.update('sidekickChatHistory', history);
            this._view?.webview.postMessage({ command: 'receiveMessage', text: assistantText });
            const fences = /```[a-zA-Z0-9+#-]*(?:[:|]([^\r\n]+))?[ \t]*\r?\n([\s\S]*?)```/g;
            let index = 0;
            for (const match of assistantText.matchAll(fences)) {
                if (!match[2].trim()) { continue; }
                this._view?.webview.postMessage({
                    command: 'codeSuggestion', code: match[2], filepath: match[1]?.trim(), index: index++
                });
            }
        } finally {
            this.busy = false;
        }
    }

    private async applyCodeToFile(code: string, target?: string): Promise<boolean> {
        if (!vscode.workspace.isTrusted || typeof code !== 'string' || !code.trim()) { return false; }
        if (target) {
            const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
            if (!root) { throw new Error('Open a local workspace folder first.'); }
            const file = workspacePath(root, target);
            const exists = fs.existsSync(file);
            const action = exists ? 'Replace contents' : 'Create file';
            const uri = vscode.Uri.file(file);
            const doc = exists ? await vscode.workspace.openTextDocument(uri) : undefined;
            const version = doc?.version;
            const answer = await vscode.window.showWarningMessage(
                `Synapse: ${action} at ${file}?`, {modal: true}, action);
            if (answer !== action) { return false; }
            if (workspacePath(root, target) !== file) { return false; }
            if (!doc) {
                fs.mkdirSync(path.dirname(file), {recursive: true});
                fs.writeFileSync(file, code, {encoding: 'utf8', flag: 'wx'});
                await vscode.window.showTextDocument(uri, {preview: false});
                return true;
            }
            const editor = await vscode.window.showTextDocument(doc, {preview: false});
            if (doc.version !== version || doc.isClosed) { throw new Error('File changed. Review it again.'); }
            return editor.edit(edit => edit.replace(new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), code));
        }
        const editor = vscode.window.activeTextEditor;
        if (!editor) { throw new Error('Open a file before applying a snippet.'); }
        return editor.edit(edit => edit.replace(editor.selection, code));
    }
}
