import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';

suite('Synapse extension host', () => {
    test('declared commands are registered after activation', async () => {
        const extension = vscode.extensions.all.find(item => item.packageJSON.name === 'synapse' && item.packageJSON.publisher === 'afnan-hassan-yousafzai');
        assert.ok(extension);
        await extension.activate();
        const commands = await vscode.commands.getCommands(true);
        for (const item of extension.packageJSON.contributes.commands) {
            assert.ok(commands.includes(item.command), item.command);
        }
    });
});
