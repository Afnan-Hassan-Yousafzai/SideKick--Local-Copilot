import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export class SidebarProvider implements vscode.WebviewViewProvider {
    private _view?: vscode.WebviewView;
    private _chatHistory: { role: string, content: string }[] = []; 

    constructor(private readonly _context: vscode.ExtensionContext) { 
        this._chatHistory = this._context.workspaceState.get<{ role: string, content: string }[]>('sidekickChatHistory') || [];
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

        // CSS aur JS ko read karo taake inline kar saken
        const cssPath = path.join(this._context.extensionUri.fsPath, 'src', 'webview', 'style.css');
        const jsPath = path.join(this._context.extensionUri.fsPath, 'src', 'webview', 'main.js');
        
        let cssContent = '';
        let jsContent = '';
        
        try {
            cssContent = fs.readFileSync(cssPath, 'utf8');
        } catch (err) {
            console.warn('CSS file not found:', cssPath);
        }
        
        try {
            jsContent = fs.readFileSync(jsPath, 'utf8');
        } catch (err) {
            console.warn('JS file not found:', jsPath);
        }

        const htmlPath = path.join(this._context.extensionUri.fsPath, 'src', 'webview', 'index.html');
        let htmlContent = fs.readFileSync(htmlPath, 'utf8');

        // CSS aur JS ko HTML mein directly inject kar do
        htmlContent = htmlContent.replace('    /* CSS PLACEHOLDER - WILL BE REPLACED BY EXTENSION */', cssContent);
        htmlContent = htmlContent.replace('    /* JS PLACEHOLDER - WILL BE REPLACED BY EXTENSION */', jsContent);

        webviewView.webview.html = htmlContent;

        webviewView.webview.onDidReceiveMessage(async (data) => {
            switch (data.command) {
                case 'sendMessage':
                    await this.handleUserMessage(data.text);
                    break;
                case 'webviewReady':
                    this._view?.webview.postMessage({ command: 'loadHistory', history: this._chatHistory });
                    break;
                case 'clearHistory':
                    this._chatHistory = [];
                    this._context.workspaceState.update('sidekickChatHistory', []);
                    this._view?.webview.postMessage({ command: 'historyCleared' });
                    break;
                case 'applyCode':
                    await this.applyCodeToFile(data.code);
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
            this._view.webview.postMessage({ command: 'updateActiveFile', fileName: fileName });
        }
    }

    private async handleUserMessage(prompt: string) {
        if (!this._view) return;

        try {
            let fileContext = "";
            let selectedText = "";
            const editor = vscode.window.activeTextEditor;
            
            if (editor) {
                const fileName = path.basename(editor.document.fileName);
                const code = editor.document.getText();
                const limitedCode = code.substring(0, 3000); 
                
                if (!editor.selection.isEmpty) {
                    selectedText = editor.document.getText(editor.selection);
                }

                fileContext = `\n\n[CONTEXT: CURRENT FILE IS ${fileName}]\n${limitedCode}`;
                
                if (selectedText) {
                    fileContext += `\n\n[IMPORTANT: THE USER HAS HIGHLIGHTED THE FOLLOWING CODE. FOCUS YOUR ANSWER ON THIS:]\n${selectedText}`;
                }
            }

            const config = vscode.workspace.getConfiguration('sidekick');
            const apiUrl = config.get<string>('apiUrl') || 'http://localhost:11434/v1/chat/completions';
            const model = config.get<string>('modelName') || 'qwen2.5-coder:1.5b';

            const fullPrompt = prompt + fileContext;
            this._chatHistory.push({ role: "user", content: fullPrompt });
            this._context.workspaceState.update('sidekickChatHistory', this._chatHistory);

            /* STRICT PROMPT: Prevent Output from being wrapped in code blocks */
            const messages = [
                { role: "system", content: "You are SideKick, an expert coding assistant.\n\nCRITICAL INSTRUCTIONS:\n1. NEVER use backticks (```) for regular text, explanations, or sample console outputs. \n2. ONLY use backticks (```) when you are providing ACTUAL CODE (like Java or Python functions) that the user needs to insert into their file.\n3. Maintain proper spacing and newlines in your response." },
                ...this._chatHistory
            ];

            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: model,
                    messages: messages,
                    temperature: 0.3
                })
            });

            if (!response.ok) throw new Error("API Error or Model offline.");
            
            const data: any = await response.json();
            const aiResponse = data.choices[0].message.content;

            this._chatHistory.push({ role: "assistant", content: aiResponse });
            this._context.workspaceState.update('sidekickChatHistory', this._chatHistory); 

            const codeBlockRegex = /```(?:[a-zA-Z]+)?\n([\s\S]*?)```/g;
            let match;
            const codeBlocks = [];
            
            while ((match = codeBlockRegex.exec(aiResponse)) !== null) {
                const codeContent = match[1].trim();
                // Filter out small random blocks that might just be console outputs
                if (codeContent && codeContent.length > 5) {
                    codeBlocks.push({
                        code: codeContent,
                        start: match.index,
                        end: match.index + match[0].length
                    });
                }
            }

            if (codeBlocks.length > 0) {
                let cleanResponse = aiResponse.replace(/```(?:[a-zA-Z]+)?\n([\s\S]*?)```/g, '\n[Code suggestion available to accept below]\n').trim();
                
                if (cleanResponse && cleanResponse !== '[Code suggestion available to accept below]') {
                    this._view.webview.postMessage({ command: 'receiveMessage', text: cleanResponse });
                }
                
                codeBlocks.forEach((block, index) => {
                    this._view?.webview.postMessage({ 
                        command: 'codeSuggestion', 
                        code: block.code,
                        index: index
                    });
                });
            } else {
                this._view.webview.postMessage({ command: 'receiveMessage', text: aiResponse });
            }

        } catch (error: any) {
            this._view.webview.postMessage({ command: 'error', text: error.message });
        }
    }

    private async applyCodeToFile(code: string) {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage('SideKick: No file open to apply code');
            return;
        }

        try {
            await editor.edit(editBuilder => {
                if (!editor.selection.isEmpty) {
                    editBuilder.replace(editor.selection, code);
                } else {
                    editBuilder.insert(editor.selection.active, code);
                }
            });
            vscode.window.showInformationMessage('✅ Code applied successfully!');
            this._view?.webview.postMessage({ command: 'codeApplied', success: true });
        } catch (error: any) {
            vscode.window.showErrorMessage(`Failed to apply code: ${error.message}`);
        }
    }
}