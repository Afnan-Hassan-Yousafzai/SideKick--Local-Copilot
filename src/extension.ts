import { extractFix, inlineText, modelUrl } from './policy';
import * as vscode from 'vscode';
import { SidebarProvider } from './SidebarProvider';

// ==========================================
// GLOBAL STATE: Active Error Fixes (For Keep/Undo)
// ==========================================
let activeFixes: {
    [uri: string]: {
        originalRange: vscode.Range,
        newRange: vscode.Range,
        originalText: string,
        newText: string,
        decoration: vscode.TextEditorDecorationType,
        isResolving: boolean
    }
} = {};

export function activate(context: vscode.ExtensionContext) {
    console.log('Synapse is now active!');

    const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    context.subscriptions.push(statusBarItem);

    // 1. Helper function for preloading model
    async function preloadModel(context: vscode.ExtensionContext) {
        const config = vscode.workspace.getConfiguration('sidekick');
        const apiUrl = config.get<string>('apiUrl') || 'http://localhost:11434/v1/chat/completions';
        const model = config.get<string>('modelName') || 'qwen2.5-coder:1.5b';

        try {
            const response = await fetch(modelUrl(apiUrl), {
                redirect: 'error',
                signal: AbortSignal.timeout(90000),
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: model,
                    messages: [{ role: "user", content: "Wake up" }],
                    max_tokens: 1
                })
            });

            if (!response.ok) {throw new Error("Model not found");}
            context.workspaceState.update('sidekickModelError', undefined);
        } catch (error) {
            context.workspaceState.update('sidekickModelError', true);
            vscode.window.showErrorMessage(`Synapse: Could not warm up '${model}'. Check the endpoint and model name.`);
        }
    }

    // 2. Helper function for AI calls (Ghost Text & Fixes)
    async function callLocalAI(prompt: string, systemPrompt?: string): Promise<string> {
        const config = vscode.workspace.getConfiguration('sidekick');
        const apiUrl = config.get<string>('apiUrl') || 'http://localhost:11434/v1/chat/completions';
        const model = config.get<string>('modelName') || 'qwen2.5-coder:1.5b';
        const maxTokens = config.get<number>('maxTokens') || 300;

        try {
            const response = await fetch(modelUrl(apiUrl), {
                redirect: 'error',
                signal: AbortSignal.timeout(90000),
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: model,
                    messages: [
                        { role: "system", content: systemPrompt || "You are a strict code completion engine. ONLY output raw code. No markdown, no explanations." },
                        { role: "user", content: prompt }
                    ],
                    max_tokens: maxTokens,
                    temperature: 0.1
                })
            });

            if (!response.ok) {return '';}
            const data: any = await response.json();
            return data.choices[0].message.content;
        } catch (error) {
            console.error('Synapse AI call error:', error);
            return '';
        }
    }

    // 3. Auto Load Logic Check
    const config = vscode.workspace.getConfiguration('sidekick');
    const autoLoad = config.get<boolean>('autoLoadOnStartup');

    if (autoLoad) {
        preloadModel(context);
    }

    // 4. Start Command
    let disposable = vscode.commands.registerCommand('sidekick.start', () => {
        return vscode.commands.executeCommand('sidekick.chatView.focus');
    });
    context.subscriptions.push(disposable);

    // 5. Register Webview Sidebar
    const sidebarProvider = new SidebarProvider(context);
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            "sidekick.chatView",
            sidebarProvider
        )
    );


    const codeLensEventEmitter = new vscode.EventEmitter<void>();

    // 1. Code Action Provider (The Lightbulb 💡)
    const fixProvider = vscode.languages.registerCodeActionsProvider({ pattern: '**' }, {
        provideCodeActions(document, range, contextItem) {
            const diagnostics = contextItem.diagnostics;
            if (diagnostics.length === 0) {return [];}

            const action = new vscode.CodeAction('✨ Fix with Synapse', vscode.CodeActionKind.QuickFix);
            action.command = {
                command: 'sidekick.fixError',
                title: 'Fix Error with AI',
                arguments: [document, range, diagnostics[0]]
            };
            action.isPreferred = true;
            return [action];
        }
    });
    context.subscriptions.push(fixProvider);

    // 2. CodeLens Provider (Keep / Undo Buttons)
    const codeLensProvider = vscode.languages.registerCodeLensProvider({ pattern: '**' }, {
        onDidChangeCodeLenses: codeLensEventEmitter.event,
        provideCodeLenses(document) {
            const uri = document.uri.toString();
            const fix = activeFixes[uri];
            if (fix) {
                const keepLens = new vscode.CodeLens(fix.newRange, {
                    title: '✅ Keep',
                    command: 'sidekick.keepChange',
                    arguments: [uri]
                });
                const undoLens = new vscode.CodeLens(fix.newRange, {
                    title: '❌ Undo',
                    command: 'sidekick.undoChange',
                    arguments: [uri]
                });
                return [keepLens, undoLens];
            }
            return [];
        }
    });
    context.subscriptions.push(codeLensProvider);

    // 3. Fix Error Command Logic (AI Calling & Applying Green Text)
    const fixCommand = vscode.commands.registerCommand('sidekick.fixError', async (document: vscode.TextDocument, range: vscode.Range, diagnostic: vscode.Diagnostic) => {
        const version = document.version;
        const errorText = diagnostic.message;
        const lineRange = new vscode.Range(range.start.line, 0, range.end.line, document.lineAt(range.end.line).text.length);
        const codeToFix = document.getText(lineRange);

        statusBarItem.text = '$(sync~spin) Synapse: fixing error...';
        statusBarItem.show();

        const fixSystemPrompt = "You are an expert code debugger. Fix the following code error. Return ONLY the fixed code block. Do NOT add explanations or write anything outside the markdown code block.";
        const prompt = `Error Message: ${errorText}\nCode:\n${codeToFix}`;

        try {
            const fixedCode = extractFix(await callLocalAI(prompt, fixSystemPrompt));
            if (document.version !== version || vscode.window.activeTextEditor?.document !== document) {
                vscode.window.showWarningMessage('Synapse skipped the fix because the editor changed.');
                return;
            }

            if (!fixedCode || fixedCode === codeToFix) {
                vscode.window.showInformationMessage("Synapse couldn't find a better fix for this.");
                return;
            }

            const editor = vscode.window.activeTextEditor;
            if (editor) {
                const uri = document.uri.toString();

                if (activeFixes[uri]) {
                    activeFixes[uri].decoration.dispose();
                }

                const decorationType = vscode.window.createTextEditorDecorationType({
                    backgroundColor: 'rgba(78, 201, 176, 0.25)',
                    isWholeLine: true
                });

                activeFixes[uri] = {
                    originalRange: lineRange,
                    newRange: lineRange,
                    originalText: codeToFix,
                    newText: fixedCode,
                    decoration: decorationType,
                    isResolving: true
                };

                const applied = await editor.edit(editBuilder => {
                    editBuilder.replace(lineRange, fixedCode);
                });
                if (!applied) {
                    decorationType.dispose();
                    delete activeFixes[uri];
                    return;
                }

                const linesAdded = fixedCode.split('\n').length - codeToFix.split('\n').length;
                const newEndLine = lineRange.end.line + linesAdded;
                const newRange = new vscode.Range(lineRange.start.line, 0, newEndLine, fixedCode.split('\n').pop()?.length || 0);

                activeFixes[uri].newRange = newRange;
                editor.setDecorations(decorationType, [newRange]);

                codeLensEventEmitter.fire();

                activeFixes[uri].isResolving = false;

                sidebarProvider.sendMessageToWebview({
                    command: 'receiveMessage',
                    text: `✨ **Auto-Fix Applied in Editor!**\n\n\`\`\`diff\n- ${codeToFix}\n+ ${fixedCode}\n\`\`\`\n\n👉 *Click **✅ Keep** or **❌ Undo** directly in your code editor above the green line!*`
                });
            }
        } catch (error) {
            console.error(error);
        } finally {
            statusBarItem.hide();
        }
    });
    context.subscriptions.push(fixCommand);

    // 4. Keep Command
    const keepCommand = vscode.commands.registerCommand('sidekick.keepChange', (uri: string) => {
        const fix = activeFixes[uri];
        if (fix) {
            fix.decoration.dispose();
            delete activeFixes[uri];

            codeLensEventEmitter.fire();

            vscode.window.showInformationMessage('Synapse: Fix Applied!');
        }
    });
    context.subscriptions.push(keepCommand);

    // 5. Undo Command
    const undoCommand = vscode.commands.registerCommand('sidekick.undoChange', async (uri: string) => {
        const fix = activeFixes[uri];
        if (fix) {
            fix.isResolving = true;
            const editor = vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === uri);
            if (editor) {
                await editor.edit(editBuilder => {
                    editBuilder.replace(fix.newRange, fix.originalText);
                });
            }
            fix.decoration.dispose();
            delete activeFixes[uri];

            codeLensEventEmitter.fire();
        }
    });
    context.subscriptions.push(undoCommand);

    // Retire stale actions without ever overwriting edits made after a fix.
    context.subscriptions.push(codeLensEventEmitter, vscode.workspace.onDidChangeTextDocument(e => {
        const uri = e.document.uri.toString();
        const fix = activeFixes[uri];
        if (e.contentChanges.length && fix && !fix.isResolving) {
            fix.decoration.dispose();
            delete activeFixes[uri];
            codeLensEventEmitter.fire();
        }
    }));

    const inlineProvider = vscode.languages.registerInlineCompletionItemProvider(
        { pattern: '**' },
        {
            async provideInlineCompletionItems(document, position, contextItem, token) {
                if (token.isCancellationRequested) {return;}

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

                    if (!codeContext.trim()) {return;}

                    if (isAutomatic) {
                        await new Promise(resolve => setTimeout(resolve, 400));
                        if (token.isCancellationRequested) {return;}
                    }

                    const prompt = `Continue the following code strictly from the cursor position. ONLY output the exact code to be appended. DO NOT use backticks or markdown. DO NOT repeat code that's already there.\n\nCode:\n${codeContext}`;

                    statusBarItem.text = '$(sync~spin) Synapse: generating...';
                    statusBarItem.show();

                    let completion = '';
                    try {
                        completion = await callLocalAI(prompt);
                    } catch (error) {
                        return;
                    } finally {
                        statusBarItem.hide();
                    }

                    if (token.isCancellationRequested || !completion || !completion.trim()) {return;}

                    completion = inlineText(codeContext, completion);
                    if (!completion) {return;}

                    const inlineItem = new vscode.InlineCompletionItem(completion);
                    return [inlineItem];
                } catch (error) {
                    return;
                }
            }
        }
    );
    context.subscriptions.push(inlineProvider);
}

export function deactivate() {}
