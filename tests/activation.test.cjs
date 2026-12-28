const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const manifest = require('../package.json');

test('activate and open the packaged sidebar with a simulated VS Code API',async t=>{
    const commands = new Map();
    const disposable = { dispose(){} };
    const config = {get:()=>false};
    const vscode = {
        workspace:{getConfiguration:()=>config,onDidChangeTextDocument:()=>disposable},
        commands:{
            registerCommand:(id,fn)=>{commands.set(id,fn);return disposable;},
            executeCommand:id=>id
        },
        window:{
            createStatusBarItem:()=>disposable,
            registerWebviewViewProvider:(id,provider)=>{vscode.provider=provider;return disposable;},
            onDidChangeActiveTextEditor:()=>disposable
        },
        languages:new Proxy({},{get:()=>()=>disposable}),
        EventEmitter:class {fire(){} dispose(){}},
        StatusBarAlignment:{Right:1},CodeActionKind:{QuickFix:'quickfix'}
    };
    const original = Module._load;
    t.after(()=>{Module._load=original;});
    Module._load=function(name,...args){return name==='vscode'?vscode:original.call(this,name,...args);};
    const ext=require('../out/extension');
    const context={subscriptions:[],workspaceState:{get:()=>[]},extensionUri:{fsPath:process.cwd()}};
    ext.activate(context);
    for(const item of manifest.contributes.commands)assert.ok(commands.has(item.command));
    assert.equal(await commands.get('sidekick.start')(),'sidekick.chatView.focus');
    const view={webview:{onDidReceiveMessage:()=>disposable},onDidDispose:()=>disposable};
    vscode.provider.resolveWebviewView(view,{},{});
    assert.match(view.webview.html,/acquireVsCodeApi/);
    assert.match(view.webview.html,/prefers-reduced-motion/);
    assert.doesNotMatch(view.webview.html,/PLACEHOLDER|__NONCE__/);
    const nonce=view.webview.html.match(/script nonce="([^"]+)"/)[1];
    assert.ok(view.webview.html.includes("script-src 'nonce-"+nonce+"'"));
});
