import * as vscode from 'vscode';
import { SidebarProvider } from './SidebarProvider';

export function activate(context: vscode.ExtensionContext) {
    console.log('SideKick is now active!');

    // ==========================================
    // PREMIUM FEATURE: Status Bar Indicator
    // ==========================================
    const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    context.subscriptions.push(statusBarItem);

    // ==========================================
    // 1. Helper function for preloading model
    // ==========================================
    async function preloadModel(context: vscode.ExtensionContext) {
        const config = vscode.workspace.getConfiguration('sidekick');
        const apiUrl = config.get<string>('apiUrl') || 'http://localhost:11434/v1/chat/completions';
        const model = config.get<string>('modelName') || 'qwen2.5-coder:1.5b';

        try {
            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: model,
                    messages: [{ role: "user", content: "Wake up" }],
                    max_tokens: 1
                })
            });

            if (!response.ok) throw new Error("Model not found");
            context.workspaceState.update('sidekickModelError', undefined);
        } catch (error) {
            context.workspaceState.update('sidekickModelError', true);
            vscode.window.showErrorMessage(`SideKick: Model '${model}' not found. Check settings.`);
        }
    }

    // ==========================================
    // 2. Helper function for Inline Ghost Text 
    // ==========================================
    async function callLocalAI(prompt: string): Promise<string> {
        const config = vscode.workspace.getConfiguration('sidekick');
        const apiUrl = config.get<string>('apiUrl') || 'http://localhost:11434/v1/chat/completions';
        const model = config.get<string>('modelName') || 'qwen2.5-coder:1.5b';
        const maxTokens = config.get<number>('maxTokens') || 300;

        try {
            const response = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: model,
                    messages: [
                        { role: "system", content: "You are a strict code completion engine. ONLY output raw code. No markdown, no explanations." },
                        { role: "user", content: prompt }
                    ],
                    max_tokens: maxTokens,
                    temperature: 0.1
                })
            });

            if (!response.ok) return '';
            const data: any = await response.json();
            return data.choices[0].message.content;
        } catch (error) {
            return '';
        }
    }

    // ==========================================
    // 3. Auto Load Logic Check
    // ==========================================
    const config = vscode.workspace.getConfiguration('sidekick');
    const autoLoad = config.get<boolean>('autoLoadOnStartup');

    if (autoLoad) {
        preloadModel(context);
    }

    // ==========================================
    // 4. Start Command
    // ==========================================
    let disposable = vscode.commands.registerCommand('sidekick.start', () => {
        vscode.window.showInformationMessage('SideKick is active!');
    });
    context.subscriptions.push(disposable);

    // ==========================================
    // 5. Register Webview Sidebar
    // ==========================================
    const sidebarProvider = new SidebarProvider(context);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            "sidekick.chatView",
            sidebarProvider
        )
    );

    // ==========================================
    // 6. Advanced Inline Ghost Text Provider
    // ==========================================
    const inlineProvider = vscode.languages.registerInlineCompletionItemProvider(
        [
            { scheme: 'file', language: 'javascript' },
            { scheme: 'file', language: 'typescript' },
            { scheme: 'file', language: 'java' },
            { scheme: 'file', language: 'python' },
            { scheme: 'file', language: 'cpp' },
            { scheme: 'file', language: 'csharp' },
            { scheme: 'file', language: 'go' },
            { scheme: 'file', language: 'rust' },
            { scheme: 'file', language: 'php' },
            { scheme: 'file', language: 'sql' }
        ], 
        {
            async provideInlineCompletionItems(document, position, contextItem, token) {
                if (token.isCancellationRequested) return;

                try {
                    const config = vscode.workspace.getConfiguration('sidekick');
                    const manualOnly = config.get<boolean>('manualTriggerOnly') || false;
                    const isAutomatic = contextItem.triggerKind === vscode.InlineCompletionTriggerKind.Automatic;

                    if (manualOnly && isAutomatic) {
                        return;
                    }

                    const currentLine = position.line;
                    const startLine = Math.max(0, currentLine - 40); 
                    const range = new vscode.Range(new vscode.Position(startLine, 0), position);
                    const codeContext = document.getText(range);

                    if (!codeContext.trim()) return;

                    // Wait slightly before triggering automatic completion
                    if (isAutomatic) {
                        await new Promise(resolve => setTimeout(resolve, 400));
                        if (token.isCancellationRequested) return;
                    }

                    // Prepare prompt
                    const prompt = `Continue the following code strictly from the cursor position. ONLY output the exact code to be appended. DO NOT use backticks or markdown. DO NOT repeat code that's already there.\n\nCode:\n${codeContext}`;

                    // Show Loading Indicator
                    statusBarItem.text = '$(sync~spin) SideKick: generating...';
                    statusBarItem.show();

                    let completion = '';
                    try {
                        completion = await callLocalAI(prompt);
                    } catch (error) {
                        console.error('SideKick: AI call error:', error);
                        return;
                    } finally {
                        statusBarItem.hide();
                    }

                    if (!completion || !completion.trim()) return;

                    // Cleanup markdown
                    completion = completion.replace(/```[a-zA-Z]*\n?/g, '').replace(/```/g, '').trim();

                    // Prevent repeating last word
                    const lastWordMatch = codeContext.match(/([a-zA-Z0-9_]+)\s*$/);
                    if (lastWordMatch) {
                        const lastWord = lastWordMatch[1];
                        if (completion.startsWith(lastWord)) {
                            completion = completion.substring(lastWord.length).trim();
                        }
                    }
                    
                    if (!completion) return;

                    const inlineItem = new vscode.InlineCompletionItem(completion);
                    return [inlineItem];
                } catch (error) {
                    console.error('SideKick inline provider error:', error);
                    return;
                }
            }
        }
    );
    context.subscriptions.push(inlineProvider);
}

export function deactivate() {}