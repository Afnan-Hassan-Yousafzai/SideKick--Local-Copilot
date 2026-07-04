const vscode = acquireVsCodeApi();
const chatContainer = document.getElementById('chat-container');
const messageInput = document.getElementById('message-input');
const sendBtn = document.getElementById('send-btn');
const clearBtn = document.getElementById('clear-chat-btn');
const fileNameText = document.getElementById('file-name-text');
const loadingIndicator = document.getElementById('loading-indicator');

const premiumWelcomeHTML = `
    <div class="welcome-section" id="welcome-message">
        <svg class="welcome-logo" xmlns="http://www.w3.org/2000/svg" width="60" height="60" viewBox="0 0 24 24" fill="none" stroke="#a8c7fa" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" style="filter: drop-shadow(0px 0px 15px rgba(168,199,250,0.6));">
            <circle cx="12" cy="12" r="3"></circle>
            <circle cx="5" cy="6" r="2"></circle>
            <circle cx="19" cy="6" r="2"></circle>
            <circle cx="5" cy="18" r="2"></circle>
            <circle cx="19" cy="18" r="2"></circle>
            <path d="M5 8v8"></path>
            <path d="M19 8v8"></path>
            <path d="M7 6h10"></path>
            <path d="M7 18h10"></path>
            <path d="M6.5 7.5L10.5 10.5"></path>
            <path d="M17.5 7.5L13.5 10.5"></path>
            <path d="M6.5 16.5L10.5 13.5"></path>
            <path d="M17.5 16.5L13.5 13.5"></path>
        </svg>
        <h2 class="welcome-title">Hi! I'm SideKick</h2>
        <p class="welcome-subtitle">I'm connected to your local AI. How can I help with your code?</p>
        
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

messageInput.addEventListener('input', function() {
    this.style.height = 'auto';
    this.style.height = (this.scrollHeight) + 'px';
});

clearBtn.addEventListener('click', () => {
    vscode.postMessage({ command: 'clearHistory' });
});

document.addEventListener('click', (e) => {
    if (e.target.classList.contains('chip')) {
        const prompt = e.target.getAttribute('data-prompt');
        if (prompt) {
            const welcomeMessage = document.getElementById('welcome-message');
            if (welcomeMessage) welcomeMessage.style.display = 'none';

            appendMessage(prompt, 'user-message');
            loadingIndicator.style.display = 'flex'; // Fix: Set to flex to align spinner properly

            vscode.postMessage({
                command: 'sendMessage',
                text: prompt
            });
        }
    }
});

function sendMessage() {
    const text = messageInput.value.trim();
    if (!text) return;

    const welcomeMessage = document.getElementById('welcome-message');
    if (welcomeMessage) welcomeMessage.style.display = 'none';

    appendMessage(text, 'user-message');
    messageInput.value = '';
    messageInput.style.height = 'auto';
    loadingIndicator.style.display = 'flex'; // Fix: Spinner visibility

    vscode.postMessage({
        command: 'sendMessage',
        text: text
    });
}

sendBtn.addEventListener('click', sendMessage);
messageInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
    }
});

function appendMessage(text, className) {
    const msgDiv = document.createElement('div');
    msgDiv.className = `message ${className}`;
    
    // white-space: pre-wrap in CSS will handle the newlines automatically
    let content = text
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>');
    
    msgDiv.innerHTML = content;
    
    chatContainer.appendChild(msgDiv);
    chatContainer.scrollTop = chatContainer.scrollHeight;
}

window.addEventListener('message', event => {
    const message = event.data;
    switch (message.command) {
        case 'receiveMessage':
            loadingIndicator.style.display = 'none';
            appendMessage(message.text, 'ai-message');
            break;
        case 'codeSuggestion':
            loadingIndicator.style.display = 'none';
            showCodeSuggestion(message.code, message.index);
            break;
        case 'updateActiveFile':
            fileNameText.textContent = message.fileName || 'No file active';
            break;
        case 'error':
            loadingIndicator.style.display = 'none';
            appendMessage("Error: " + message.text, 'ai-message');
            break;
        case 'historyCleared':
            chatContainer.innerHTML = premiumWelcomeHTML;
            break;
        case 'loadHistory':
            if (message.history && message.history.length > 0) {
                chatContainer.innerHTML = ''; 
                message.history.forEach(msg => {
                    let displayContent = msg.content;
                    if (msg.role === 'user') {
                        displayContent = displayContent.split('\n\n[CONTEXT:')[0];
                        appendMessage(displayContent, 'user-message');
                    } else if (msg.role === 'assistant') {
                        appendMessage(displayContent, 'ai-message');
                    }
                });
            } else {
                chatContainer.innerHTML = premiumWelcomeHTML;
            }
            break;
    }
});

function showCodeSuggestion(code, index) {
    const suggestContainer = document.createElement('div');
    suggestContainer.className = 'message ai-message code-suggestion-container';
    
    const header = document.createElement('div');
    header.className = 'code-suggestion-header';
    header.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg> Code Suggestion ${index + 1}`;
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
    applyBtn.onclick = () => {
        vscode.postMessage({
            command: 'applyCode',
            code: code,
            index: index
        });
        applyBtn.disabled = true;
        applyBtn.innerHTML = '✓ Accepted';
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