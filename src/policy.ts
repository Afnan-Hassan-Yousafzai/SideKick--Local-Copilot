import * as fs from 'node:fs';
import * as path from 'node:path';

/** Only local workspaces are supported. Reject links, including dangling links. */
export function workspacePath(root: string, relative: string): string {
    if (!root || !relative || path.isAbsolute(relative) || /[:\x00-\x1f]/.test(relative)) {
        throw new Error('Choose a relative path inside the open folder.');
    }
    let current = fs.realpathSync(root);
    for (const segment of relative.split(/[\\/]/)) {
        if (!segment || segment === '.' || segment === '..' || /[. ]$/.test(segment)
            || /^(?:\.git|\.vscode|\.env(?:\..*)?|\.ssh|\.github|\.npmrc)$/i.test(segment)) {
            throw new Error('Protected or invalid workspace path.');
        }
        current = path.join(current, segment);
        if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
            throw new Error('Synapse skips symbolic links.');
        }
    }
    return current;
}

export function extractFix(answer: string): string {
    const block = answer.match(/^```[^\r\n]*\r?\n([\s\S]*?)\r?\n```\s*$/m);
    if (block) { return block[1]; }
    return answer.includes('```') ? '' : answer;
}

export function modelUrl(value: string): string {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Choose an HTTP(S) model endpoint without embedded credentials.');
    }
    return url.href;
}

export function inlineText(context: string, answer: string): string {
    const text = extractFix(answer);
    const prefix = context.match(/[a-zA-Z0-9_]+$/)?.[0];
    return prefix && text.startsWith(prefix) ? text.slice(prefix.length) : text;
}
