const vscode = acquireVsCodeApi();
const chatContainer = document.getElementById('chat-container');
const messageInput = document.getElementById('message-input');
const sendBtn = document.getElementById('send-btn');
const clearBtn = document.getElementById('clear-chat-btn');
const quickActionBtn = document.getElementById('quick-action-btn');
const taskModeSelect = document.getElementById('task-mode-select');
const taskModeOptions = document.getElementById('task-mode-options');
const workspaceBtn = document.getElementById('workspace-review-btn');
let selectedTaskMode = 'general';

function getSelectedTaskMode() {
    return selectedTaskMode;
}

function closeTaskModeMenu() {
    if (!taskModeOptions || !taskModeSelect) {return;}
    taskModeOptions.hidden = true;
    taskModeSelect.setAttribute('aria-expanded', 'false');
}

if (taskModeSelect && taskModeOptions) {
    taskModeSelect.addEventListener('click', () => {
        const willOpen = taskModeOptions.hidden;
        taskModeOptions.hidden = !willOpen;
        taskModeSelect.setAttribute('aria-expanded', String(willOpen));
    });

    taskModeOptions.addEventListener('click', (event) => {
        const option = event.target.closest('[data-mode]');
        if (!option) {return;}

        selectedTaskMode = option.dataset.mode || 'general';
        taskModeSelect.textContent = option.textContent || 'General';
        closeTaskModeMenu();
    });

    document.addEventListener('click', (event) => {
        if (!event.target.closest('.mode-menu')) {closeTaskModeMenu();}
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {closeTaskModeMenu();}
    });
}

// MENTIONS VARIABLES
const mentionsContainer = document.getElementById('mentions-container');
const mentionPopup = document.getElementById('mention-popup');
let workspaceFiles = [];
let selectedMentions = [];
let popupSelectedIndex = 0;
let currentActiveFileName = '';

const premiumWelcomeHTML = `
    <div class="welcome-section" id="welcome-message">
        <svg class="welcome-logo" xmlns="http://www.w3.org/2000/svg" width="60" height="60" viewBox="0 0 64 64" fill="none" stroke="#00ffe0" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M18 28c-4.4 0-8 3.6-8 8s3.6 8 8 8h28c4.4 0 8-3.6 8-8s-3.6-8-8-8c-0.8 0-1.6 0.1-2.4 0.3C39.7 23.3 36 20 32 20s-7.7 3.3-9.6 8.3C19.6 28.1 18.8 28 18 28z" />
            <circle cx="18" cy="22" r="3" />
            <circle cx="46" cy="22" r="3" />
            <circle cx="18" cy="38" r="3" />
            <circle cx="46" cy="38" r="3" />
            <circle cx="32" cy="30" r="2.5" />
            <path d="M21 22h9" />
            <path d="M34 22h9" />
            <path d="M21 38h9" />
            <path d="M34 38h9" />
            <path d="M32 28v-5" />
            <path d="M32 32v5" />
            <path d="M22 25l-3-3" />
            <path d="M42 25l3-3" />
            <path d="M22 35l-3 3" />
            <path d="M42 35l3 3" />
        </svg>
        <h2 class="welcome-title">Hi! I'm Synapse</h2>
        <p class="welcome-subtitle">Ask about the active file or type @ to include another file.</p>

        <div class="suggestion-chips">
            <button class="chip" data-prompt="Explain the current file code in simple terms">💡 Explain Code</button>
            <button class="chip" data-prompt="Find bugs or errors in this code">🐛 Find Bugs</button>
            <button class="chip" data-prompt="Optimize this code for better performance">⚡ Optimize</button>
            <button class="chip" data-prompt="Write unit tests for this code">📝 Write Tests</button>
        </div>
    </div>
`;

window.addEventListener('load', () => {
    vscode.postMessage({ command: 'webviewReady' });
});

function renderMentions() {
    mentionsContainer.innerHTML = '';

    if (currentActiveFileName) {
        const autoPill = document.createElement('div');
        autoPill.className = 'mention-pill auto-active';
        autoPill.innerHTML = `
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>
            ${escapeHtml(currentActiveFileName)} <span style="opacity: 0.5; font-size: 10px; margin-left: 4px;">(Auto)</span>
        `;
        mentionsContainer.appendChild(autoPill);
    }

    selectedMentions.forEach((file, index) => {
        const pill = document.createElement('div');
        pill.className = 'mention-pill';
        pill.innerHTML = `
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>
            ${escapeHtml(file.split('/').pop())}
            <span class="remove-mention" data-index="${index}">×</span>
        `;
        mentionsContainer.appendChild(pill);
    });

    document.querySelectorAll('.remove-mention').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const idx = parseInt(e.target.getAttribute('data-index'));
            selectedMentions.splice(idx, 1);
            renderMentions();
        });
    });
}

function renderMentionPopup(filterText) {
    mentionPopup.innerHTML = '';
    const filteredFiles = workspaceFiles.filter(f => f.toLowerCase().includes(filterText.toLowerCase())).slice(0, 10);

    if (filteredFiles.length === 0) {
        mentionPopup.style.display = 'none';
        return;
    }

    filteredFiles.forEach((file, index) => {
        const item = document.createElement('div');
        item.className = 'mention-item' + (index === popupSelectedIndex ? ' selected' : '');
        item.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path></svg> ${escapeHtml(file)}`;
        item.onclick = () => { selectMention(file); };
        mentionPopup.appendChild(item);
    });

    mentionPopup.style.display = 'block';
}

function selectMention(file) {
    if (!selectedMentions.includes(file)) {
        selectedMentions.push(file);
        renderMentions();
    }
    mentionPopup.style.display = 'none';
    const text = messageInput.value;
    const lastAt = text.lastIndexOf('@');
    if (lastAt !== -1) {messageInput.value = text.substring(0, lastAt);}
    messageInput.focus();
}

messageInput.addEventListener('input', function(e) {
    this.style.height = 'auto';
    this.style.height = (this.scrollHeight) + 'px';
    const text = this.value;
    const lastAt = text.lastIndexOf('@');
    if (lastAt !== -1) {
        const textAfterAt = text.substring(lastAt + 1);
        if (!textAfterAt.includes(' ')) {
            renderMentionPopup(textAfterAt);
            return;
        }
    }
    mentionPopup.style.display = 'none';
});

messageInput.addEventListener('keydown', function(e) {
    if (mentionPopup.style.display === 'block') {
        const items = mentionPopup.querySelectorAll('.mention-item');
        if (e.key === 'ArrowDown') { e.preventDefault(); popupSelectedIndex = (popupSelectedIndex + 1) % items.length; renderMentionPopup(messageInput.value.substring(messageInput.value.lastIndexOf('@') + 1)); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); popupSelectedIndex = (popupSelectedIndex - 1 + items.length) % items.length; renderMentionPopup(messageInput.value.substring(messageInput.value.lastIndexOf('@') + 1)); }
        else if (e.key === 'Enter') {
            e.preventDefault();
            const textAfterAt = messageInput.value.substring(messageInput.value.lastIndexOf('@') + 1);
            const filteredFiles = workspaceFiles.filter(f => f.toLowerCase().includes(textAfterAt.toLowerCase())).slice(0, 10);
            if (filteredFiles[popupSelectedIndex]) {selectMention(filteredFiles[popupSelectedIndex]);}
        }
        else if (e.key === 'Escape') {mentionPopup.style.display = 'none';}
    } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
    }
});

clearBtn.addEventListener('click', () => { vscode.postMessage({ command: 'clearHistory' }); });

if (quickActionBtn) {
    quickActionBtn.addEventListener('click', () => {
        const prompt = 'Review the current file for any bugs, improvements, or potential issues and provide a concise fix suggestion.';
        document.getElementById('welcome-message')?.style.setProperty('display', 'none');
        appendMessage(prompt, 'user-message');
        showTypingIndicator(); // Replaced spinner with typing indicator
        vscode.postMessage({ command: 'sendMessage', text: prompt, mode: getSelectedTaskMode() });
    });
}

if (workspaceBtn) {
    workspaceBtn.addEventListener('click', () => {
        document.getElementById('welcome-message')?.style.setProperty('display', 'none');
        const prompt = 'Please review the workspace and provide an overall review and actionable fixes.';
        appendMessage(prompt, 'user-message');
        showTypingIndicator(); // Replaced spinner with typing indicator
        vscode.postMessage({ command: 'reviewWorkspace', mode: getSelectedTaskMode(), files: [] });
    });
}

document.addEventListener('click', (e) => {
    if (e.target.classList.contains('chip')) {
        const prompt = e.target.getAttribute('data-prompt');
        if (prompt) {
            document.getElementById('welcome-message')?.style.setProperty('display', 'none');
            appendMessage(prompt, 'user-message');
            removeStreamingMessage();
            showTypingIndicator(); // Replaced spinner with typing indicator
            vscode.postMessage({ command: 'sendMessage', text: prompt });
        }
    }
});

function showTypingIndicator() {
    removeTypingIndicator();
    const typingBubble = document.createElement('div');
    typingBubble.id = 'typing-message';
    typingBubble.className = 'message ai-message typing';
    chatContainer.appendChild(typingBubble);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

function removeTypingIndicator() {
    document.getElementById('typing-message')?.remove();
}

function appendStreamingMessage(text) {
    const msgDiv = document.createElement('div');
    msgDiv.id = 'streaming-message';
    msgDiv.className = 'message ai-message streaming';
    msgDiv.innerHTML = formatMessageContent(text);
    chatContainer.appendChild(msgDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

function updateStreamingMessage(text) {
    const msgDiv = document.getElementById('streaming-message');
    if (msgDiv) {
        msgDiv.innerHTML = formatMessageContent(text);
        chatContainer.scrollTop = chatContainer.scrollHeight;
    }
}

function removeStreamingMessage() {
    document.getElementById('streaming-message')?.remove();
}

function sendMessage() {
    const text = messageInput.value.trim();
    if (!text && selectedMentions.length === 0) {return;}

    document.getElementById('welcome-message')?.style.setProperty('display', 'none');

    let displayText = text;
    if (selectedMentions.length > 0) {
        const fileNames = selectedMentions.map(f => f.split('/').pop()).join(', ');
        displayText = `[Attached: ${fileNames}]\n${text}`;
    }

    appendMessage(displayText, 'user-message');
    messageInput.value = '';
    messageInput.style.height = 'auto';
    showTypingIndicator(); // Replaced spinner with typing indicator

    vscode.postMessage({
        command: 'sendMessage',
        text: text,
        displayText,
        mentions: selectedMentions,
        mode: getSelectedTaskMode()
    });

    selectedMentions = [];
    renderMentions();
    mentionPopup.style.display = 'none';
}

sendBtn.addEventListener('click', sendMessage);

function escapeHtml(text) { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function formatMessageContent(text) {
    const codeBlockRegex = /```([\s\S]*?)```/g;
    const parts = [];
    let lastIndex = 0; let match;
    while ((match = codeBlockRegex.exec(text)) !== null) {
        const before = text.slice(lastIndex, match.index);
        if (before) {parts.push(escapeHtml(before).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/\n/g, '<br>'));}
        parts.push(`<pre class="message-code-block"><code>${escapeHtml(match[1])}</code></pre>`);
        lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) {parts.push(escapeHtml(text.slice(lastIndex)).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/\n/g, '<br>'));}
    return parts.join('');
}

function appendMessage(text, className) {
    const msgDiv = document.createElement('div');
    msgDiv.className = `message ${className}`;
    msgDiv.innerHTML = formatMessageContent(text);
    chatContainer.appendChild(msgDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

window.addEventListener('message', event => {
    const message = event.data;
    switch (message.command) {
        case 'receiveMessage':
            removeTypingIndicator();
            removeStreamingMessage();
            appendMessage(message.text, 'ai-message');
            break;
        case 'receiveStream':
            removeTypingIndicator();
            appendStreamingMessage(message.text);
            break;
        case 'streamChunk': updateStreamingMessage(message.text); break;
        case 'streamDone':

            removeTypingIndicator();
            updateStreamingMessage(message.text);
            break;
        case 'codeApplied': {
            const btn = document.getElementById(message.id);
            if (btn) {
                btn.disabled = !!message.success;
                btn.textContent = message.success ? 'Applied' : 'Retry';
            }
            break;
        }
        case 'codeSuggestion':

            removeTypingIndicator();
            showCodeSuggestion(message.code, message.index, message.filepath);
            break;
        case 'updateActiveFile':
            currentActiveFileName = message.fileName || '';
            renderMentions();
            break;
        case 'error':
            removeTypingIndicator();
            removeStreamingMessage();
            appendMessage("Error: " + message.text, 'ai-message');
            break;
        case 'historyCleared':
            removeTypingIndicator();
            chatContainer.innerHTML = premiumWelcomeHTML;
            break;
        case 'loadHistory':
            removeTypingIndicator();
            if (message.history && message.history.length > 0) {
                chatContainer.innerHTML = '';
                message.history.forEach(msg => {
                    let displayContent = msg.displayContent || msg.content;
                    if (msg.role === 'user') { displayContent = displayContent.split('\n\n[CONTEXT:')[0]; appendMessage(displayContent, 'user-message'); }
                    else if (msg.role === 'assistant') {appendMessage(displayContent, 'ai-message');}
                });
            } else {chatContainer.innerHTML = premiumWelcomeHTML;}
            break;
        case 'workspaceFiles': workspaceFiles = message.files || []; break;
    }
});


function showCodeSuggestion(code, index, filepath) {
    const suggestContainer = document.createElement('div');
    suggestContainer.className = 'message ai-message code-suggestion-container';


    const titleText = filepath
        ? `Code Suggestion ${index + 1} <span style="opacity:0.6; font-weight:normal; margin-left:8px; font-family:monospace;">— ${escapeHtml(filepath)}</span>`
        : `Code Suggestion ${index + 1}`;

    const header = document.createElement('div');
    header.className = 'code-suggestion-header';
    header.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg> ${titleText}`;
    suggestContainer.appendChild(header);

    const diffContainer = document.createElement('div');
    diffContainer.className = 'code-diff';

    const lines = code.split('\n');
    lines.forEach(line => {
        const lineDiv = document.createElement('div');
        lineDiv.className = 'diff-line';

        if (line.trim().startsWith('-')) {
            lineDiv.classList.add('removed');
            lineDiv.textContent = line.substring(1);
        } else if (line.trim().startsWith('+')) {
            lineDiv.classList.add('added');
            lineDiv.textContent = line.substring(1);
        } else if (line.trim() === '') {
            lineDiv.classList.add('unchanged');
            lineDiv.textContent = ' ';
        } else {
            lineDiv.classList.add('added');
            lineDiv.textContent = line;
        }
        diffContainer.appendChild(lineDiv);
    });

    suggestContainer.appendChild(diffContainer);

    const actionContainer = document.createElement('div');
    actionContainer.className = 'code-suggestion-actions';

    const applyBtn = document.createElement('button');
    applyBtn.className = 'apply-btn';
    applyBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="20 6 9 17 4 12"></polyline></svg> Accept';
    applyBtn.id = 'apply-' + crypto.randomUUID();
    applyBtn.onclick = () => {

        vscode.postMessage({
            command: 'applyCode',
            id: applyBtn.id,
            code: code,
            index: index,
            filepath: filepath
        });
        applyBtn.disabled = true;
        applyBtn.textContent = 'Applying…';
    };

    const rejectBtn = document.createElement('button');
    rejectBtn.className = 'reject-btn';
    rejectBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg> Reject';
    rejectBtn.onclick = () => {
        suggestContainer.remove();
    };

    actionContainer.appendChild(applyBtn);
    actionContainer.appendChild(rejectBtn);
    suggestContainer.appendChild(actionContainer);

    chatContainer.appendChild(suggestContainer);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

