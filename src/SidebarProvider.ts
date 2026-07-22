import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export class SidebarProvider implements vscode.WebviewViewProvider {
    private _view?: vscode.WebviewView;
    private _chatHistory: { role: string, content: string, displayContent?: string }[] = []; 

    constructor(private readonly _context: vscode.ExtensionContext) { 
        this._chatHistory = this._context.workspaceState.get<{ role: string, content: string, displayContent?: string }[]>('sidekickChatHistory') || [];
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

        htmlContent = htmlContent.replace('    /* CSS PLACEHOLDER - WILL BE REPLACED BY EXTENSION */', cssContent);
        htmlContent = htmlContent.replace('    /* JS PLACEHOLDER - WILL BE REPLACED BY EXTENSION */', jsContent);

        webviewView.webview.html = htmlContent;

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
                    await this.applyCodeToFile(data.code, data.filepath);
                    break;
            }
        });

        vscode.window.onDidChangeActiveTextEditor(editor => {
            if (editor && this._view) {
                const fileName = path.basename(editor.document.fileName);
                this._view.webview.postMessage({ command: 'updateActiveFile', fileName: fileName });
            }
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
        if (!this._view) return;

        try {
            const filesToInclude: { path: string, content: string }[] = [];
            const workspaceRoot = (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0]) ? vscode.workspace.workspaceFolders[0].uri.fsPath : this._context.extensionUri.fsPath;

            if (files && files.length > 0) {
                for (const relPath of files) {
                    try {
                        const abs = path.isAbsolute(relPath) ? relPath : path.join(workspaceRoot, relPath);
                        const content = fs.readFileSync(abs, 'utf8');
                        const trimmed = content.substring(0, 3000);
                        filesToInclude.push({ path: relPath, content: trimmed });
                    } catch {}
                }
            } else {
                const uris = await vscode.workspace.findFiles('**/*.{js,ts,py,java,go,rs,cpp,c,cs,php,html,css,json,md}', '**/node_modules/**', 8);
                for (const uri of uris) {
                    try {
                        const content = fs.readFileSync(uri.fsPath, 'utf8');
                        const trimmed = content.substring(0, 3000); 
                        const rel = path.relative(workspaceRoot, uri.fsPath);
                        filesToInclude.push({ path: rel || uri.fsPath, content: trimmed });
                    } catch {}
                }
            }

            const MAX_COMBINED = 8000;
            let filesContext = '';
            let accumulated = 0;
            for (const f of filesToInclude) {
                const remainingBudget = MAX_COMBINED - accumulated;
                if (remainingBudget <= 0) break;
                const take = Math.min(f.content.length, remainingBudget);
                filesContext += `\n[FILE: ${f.path}]\n${f.content.substring(0, take)}\n`;
                accumulated += take;
            }

            const prompt = `Review the following project files and provide an overall review, list issues, and give actionable fixes. Include code examples inside triple backticks when suggesting changes.\n\n${filesContext}`;
            const displayPrompt = 'Please review the workspace and provide an overall review and actionable fixes.';

            this._chatHistory.push({ role: 'user', content: prompt, displayContent: displayPrompt });
            this._context.workspaceState.update('sidekickChatHistory', this._chatHistory);

            const config = vscode.workspace.getConfiguration('sidekick');
            const apiUrl = config.get<string>('apiUrl') || 'http://localhost:11434/v1/chat/completions';
            const model = config.get<string>('modelName') || 'qwen2.5-coder:1.5b';

            const apiMessages = this._chatHistory.map(msg => ({ role: msg.role, content: msg.content }));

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

            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model: model, messages: messages, temperature: 0.3, stream: true })
            });

            if (!response.ok) throw new Error('API Error or Model offline.');
            if (!response.body) throw new Error('Streaming not supported by the model endpoint.');

            const reader = response.body.getReader();
            const decoder = new TextDecoder('utf-8');
            let buffer = '';
            let assistantText = '';
            let started = false;

            const sendChunk = (chunk: string) => {
                assistantText += chunk;
                if (!started) {
                    started = true;
                    this._view?.webview.postMessage({ command: 'receiveStream', text: assistantText });
                } else {
                    this._view?.webview.postMessage({ command: 'streamChunk', text: assistantText });
                }
            };

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() || '';
                for (const line of lines) {
                    const trimmed = line.trim();
                    if (!trimmed) continue;
                    let payload = trimmed;
                    if (payload.startsWith('data:')) payload = payload.slice(5).trim();
                    if (payload === '[DONE]') break;
                    try {
                        const parsed = JSON.parse(payload);
                        const delta = parsed.choices?.[0]?.delta?.content;
                        const fullContent = parsed.choices?.[0]?.message?.content;
                        if (delta) sendChunk(delta);
                        else if (fullContent && !started) sendChunk(fullContent);
                    } catch {}
                }
            }

            if (!started) {
                const textResponse = await response.text();
                const data: any = JSON.parse(textResponse);
                assistantText = data.choices?.[0]?.message?.content || '';
                this._view?.webview.postMessage({ command: 'receiveMessage', text: assistantText });
            }

            this._chatHistory.push({ role: 'assistant', content: assistantText, displayContent: assistantText });
            this._context.workspaceState.update('sidekickChatHistory', this._chatHistory);

            const codeBlockRegex = /```(?:[a-zA-Z0-9+#]+)?(?:[:|\|]([a-zA-Z0-9_./-\\]+))?[ \t]*\r?\n([\s\S]*?)```/g;
            let match;
            const codeBlocks: Array<{ code: string, filepath: string | null, start: number, end: number }> = [];

            while ((match = codeBlockRegex.exec(assistantText)) !== null) {
                const filePath = match[1] ? match[1].trim() : null;
                const codeContent = match[2].trim();
                
                if (codeContent && codeContent.length > 5) {
                    codeBlocks.push({
                        code: codeContent,
                        filepath: filePath,
                        start: match.index,
                        end: match.index + match[0].length
                    });
                }
            }

            if (codeBlocks.length > 0) {
                this._view?.webview.postMessage({ command: 'receiveMessage', text: assistantText });
                codeBlocks.forEach((block, index) => {
                    this._view?.webview.postMessage({ 
                        command: 'codeSuggestion', 
                        code: block.code,
                        filepath: block.filepath,
                        index: index 
                    });
                });
            } else {
                this._view?.webview.postMessage({ command: 'receiveMessage', text: assistantText });
            }

        } catch (error: any) {
            this._view?.webview.postMessage({ command: 'error', text: error.message });
        }
    }

    private async handleUserMessage(prompt: string, mode?: string, mentions?: string[], displayText?: string) {
        if (!this._view) return;

        try {
            let fileContext = "";
            let selectedText = "";
            const editor = vscode.window.activeTextEditor;
            const workspaceRoot = (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0]) ? vscode.workspace.workspaceFolders[0].uri.fsPath : '';

            if (mentions && mentions.length > 0 && workspaceRoot) {
                fileContext += `\n\n--- ATTACHED FILES CONTEXT ---\n`;
                for (const mention of mentions) {
                    try {
                        const filePath = path.join(workspaceRoot, mention);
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

            const config = vscode.workspace.getConfiguration('sidekick');
            const apiUrl = config.get<string>('apiUrl') || 'http://localhost:11434/v1/chat/completions';
            const model = config.get<string>('modelName') || 'qwen2.5-coder:1.5b';

            const fullPrompt = prompt + fileContext;
            const finalDisplayText = displayText || prompt; 
            
            this._chatHistory.push({ role: "user", content: fullPrompt, displayContent: finalDisplayText });
            this._context.workspaceState.update('sidekickChatHistory', this._chatHistory);

            const apiMessages = this._chatHistory.map(msg => ({ role: msg.role, content: msg.content }));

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

            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: model,
                    messages: messages,
                    temperature: 0.3,
                    stream: true
                })
            });

            if (!response.ok) throw new Error("API Error or Model offline.");
            if (!response.body) throw new Error("Streaming not supported by the model endpoint.");

            const reader = response.body.getReader();
            const decoder = new TextDecoder('utf-8');
            let buffer = '';
            let assistantText = '';
            let started = false;

            const sendChunk = (chunk: string) => {
                assistantText += chunk;
                if (!started) {
                    started = true;
                    this._view?.webview.postMessage({ command: 'receiveStream', text: assistantText });
                } else {
                    this._view?.webview.postMessage({ command: 'streamChunk', text: assistantText });
                }
            };

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() || '';

                for (const line of lines) {
                    const trimmed = line.trim();
                    if (!trimmed) continue;

                    let payload = trimmed;
                    if (payload.startsWith('data:')) {
                        payload = payload.slice(5).trim();
                    }

                    if (payload === '[DONE]') {
                        break;
                    }

                    try {
                        const parsed = JSON.parse(payload);
                        const delta = parsed.choices?.[0]?.delta?.content;
                        const fullContent = parsed.choices?.[0]?.message?.content;

                        if (delta) {
                            sendChunk(delta);
                        } else if (fullContent && !started) {
                            sendChunk(fullContent);
                        }
                    } catch {
                        // ignore invalid chunks or non-JSON text
                    }
                }
            }

            if (!started) {
                const textResponse = await response.text();
                const data: any = JSON.parse(textResponse);
                assistantText = data.choices?.[0]?.message?.content || '';
                this._view?.webview.postMessage({ command: 'receiveMessage', text: assistantText });
            }

            this._chatHistory.push({ role: "assistant", content: assistantText, displayContent: assistantText });
            this._context.workspaceState.update('sidekickChatHistory', this._chatHistory);

            const codeBlockRegex = /```(?:[a-zA-Z0-9+#]+)?(?:[:|\|]([a-zA-Z0-9_./-\\]+))?[ \t]*\r?\n([\s\S]*?)```/g;
            let match;
            const codeBlocks: Array<{ code: string, filepath: string | null, start: number, end: number }> = [];

            while ((match = codeBlockRegex.exec(assistantText)) !== null) {
                const filePath = match[1] ? match[1].trim() : null;
                const codeContent = match[2].trim();
                
                if (codeContent && codeContent.length > 5) {
                    codeBlocks.push({
                        code: codeContent,
                        filepath: filePath,
                        start: match.index,
                        end: match.index + match[0].length
                    });
                }
            }

            if (codeBlocks.length > 0) {
                this._view?.webview.postMessage({ command: 'receiveMessage', text: assistantText });

                codeBlocks.forEach((block, index) => {
                    this._view?.webview.postMessage({ 
                        command: 'codeSuggestion', 
                        code: block.code,
                        filepath: block.filepath,
                        index: index
                    });
                });
            } else {
                this._view?.webview.postMessage({ command: 'receiveMessage', text: assistantText });
            }

        } catch (error: any) {
            this._view?.webview.postMessage({ command: 'error', text: error.message });
        }
    }

    private async applyCodeToFile(code: string, targetFilepath?: string) {
        try {
            let editor = vscode.window.activeTextEditor;
            const workspaceRoot = (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0]) ? vscode.workspace.workspaceFolders[0].uri.fsPath : '';

            if (targetFilepath) {
                if (!workspaceRoot) {
                    vscode.window.showErrorMessage('Synapse: Please open a folder/workspace first to create or edit files.');
                    return;
                }

                const fullPath = path.isAbsolute(targetFilepath) ? targetFilepath : path.join(workspaceRoot, targetFilepath);
                const uri = vscode.Uri.file(fullPath);

                // ==========================================
                // ✨ THE CREATOR AGENT: Auto Create Folders & Files
                // ==========================================
                if (!fs.existsSync(fullPath)) {
                    // Agar folder nahi hai tou khud recursive folder banayega
                    const dirPath = path.dirname(fullPath);
                    if (!fs.existsSync(dirPath)) {
                        fs.mkdirSync(dirPath, { recursive: true });
                    }
                    
                    // Nayi file banayega aur code write kar dega
                    fs.writeFileSync(fullPath, code, 'utf8');
                    
                    // Nayi file ko background mein open karega
                    const doc = await vscode.workspace.openTextDocument(uri);
                    await vscode.window.showTextDocument(doc, { preview: false });
                    
                    vscode.window.showInformationMessage(`✨ Synapse Created: ${targetFilepath}`);
                    this._view?.webview.postMessage({ command: 'codeApplied', success: true });
                    return; // Stop here, since file is created and populated!
                }

                // Agar file pehle se hai, tou just usay open karo
                const doc = await vscode.workspace.openTextDocument(uri);
                editor = await vscode.window.showTextDocument(doc, { preview: false });
            }

            if (!editor) {
                vscode.window.showErrorMessage('Synapse: No file open to apply code');
                return;
            }

            await editor.edit(editBuilder => {
                if (targetFilepath) {
                    const fullRange = new vscode.Range(
                        editor!.document.positionAt(0),
                        editor!.document.positionAt(editor!.document.getText().length)
                    );
                    editBuilder.replace(fullRange, code);
                } else {
                    if (!editor!.selection.isEmpty) {
                        editBuilder.replace(editor!.selection, code);
                    } else {
                        editBuilder.insert(editor!.selection.active, code);
                    }
                }
            });
            vscode.window.showInformationMessage(`✅ Code applied successfully ${targetFilepath ? `to ${targetFilepath}` : ''}!`);
            this._view?.webview.postMessage({ command: 'codeApplied', success: true });
        } catch (error: any) {
            vscode.window.showErrorMessage(`Failed to apply code: ${error.message}`);
        }
    }
}