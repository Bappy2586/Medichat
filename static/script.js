document.addEventListener('DOMContentLoaded', function() {
    const API_BASE = ''; // same origin, because FastAPI serves static files
    const messageInput = document.getElementById('messageInput');
    const sendBtn = document.getElementById('sendBtn');
    const messagesContainer = document.getElementById('messagesContainer');
    const messages = document.getElementById('messages');
    const welcomeMessage = document.querySelector('.welcome-message');
    const newChatBtn = document.getElementById('newChatBtn');
    const chatHistory = document.getElementById('chatHistory');
    const searchInput = document.getElementById('searchInput');
    const quickPromptBtns = document.querySelectorAll('.quick-prompt-btn');
    const clearChatBtn = document.getElementById('clearChatBtn');

    let currentConversation = null;
    let conversations = {}; // loaded from backend

    // UI helpers
    function autoResizeTextarea() {
        messageInput.style.height = 'auto';
        messageInput.style.height = Math.min(messageInput.scrollHeight, 150) + 'px';
    }

    function toggleSendButton() {
        sendBtn.disabled = messageInput.value.trim() === '';
    }

    function formatTime() {
        const now = new Date();
        return now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    }

    function createMessageElement(role, content, time) {
        const messageDiv = document.createElement('div');
        messageDiv.className = `message ${role}`;

        const avatarSvg = role === 'ai' 
            ? `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z" fill="currentColor"/>
               </svg>`
            : `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" fill="currentColor"/>
               </svg>`;

        messageDiv.innerHTML = `
            <div class="message-avatar">
                ${avatarSvg}
            </div>
            <div class="message-content">
                <div class="message-bubble">${escapeHtml(content).replace(/\n/g, '<br/>')}</div>
                <span class="message-time">${time}</span>
            </div>
        `;

        return messageDiv;
    }

    function createTypingIndicator() {
        const typingDiv = document.createElement('div');
        typingDiv.className = 'message ai';
        typingDiv.id = 'typingIndicator';
        typingDiv.innerHTML = `
            <div class="message-avatar">
                <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z" fill="currentColor"/>
                </svg>
            </div>
            <div class="typing-indicator">
                <div class="typing-dot"></div>
                <div class="typing-dot"></div>
                <div class="typing-dot"></div>
            </div>
        `;
        return typingDiv;
    }

    function showMessages() {
        if (welcomeMessage) welcomeMessage.style.display = 'none';
        messages.style.display = 'flex';
    }

    function hideMessages() {
        if (welcomeMessage) welcomeMessage.style.display = 'block';
        messages.style.display = 'none';
        messages.innerHTML = '';
    }

    function scrollToBottom() {
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }

    // Escape HTML to avoid injection
    function escapeHtml(text) {
        const map = {
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#039;'
        };
        return String(text).replace(/[&<>"']/g, function(m) { return map[m]; });
    }

    // Render conversation messages into UI
    function renderConversation(convId) {
        const conv = conversations[convId];
        if (!conv) {
            hideMessages();
            return;
        }

        currentConversation = convId;
        const msgs = conv.messages || [];

        messages.innerHTML = '';
        if (msgs.length === 0) {
            hideMessages();
            return;
        }

        showMessages();
        msgs.forEach(m => {
            const el = createMessageElement(m.role, m.content, m.time || '');
            messages.appendChild(el);
        });
        scrollToBottom();
        // mark active in history
        document.querySelectorAll('.history-item').forEach(el => el.classList.toggle('active', el.dataset.id === convId));
    }

    // Load conversations from backend
    async function loadConversations() {
        try {
            const res = await fetch(`${API_BASE}/api/conversations`);
            if (!res.ok) throw new Error('Failed to load conversations');
            const payload = await res.json();
            conversations = payload.conversations || {};
            renderHistory(payload.history || []);
            // auto-select the most recent conversation if none selected
            const ids = Object.keys(conversations);
            if (!currentConversation && ids.length) {
                renderConversation(ids[0]);
            } else if (currentConversation) {
                renderConversation(currentConversation);
            }
        } catch (err) {
            console.error('Error loading conversations:', err);
            // fallback to default welcome state
            hideMessages();
        }
    }

    // Render history sidebar
    function renderHistory(historyArr) {
        // remove existing history items (except label)
        chatHistory.querySelectorAll('.history-item').forEach(n => n.remove());

        historyArr.forEach(item => {
            const div = document.createElement('div');
            div.className = 'history-item';
            div.dataset.id = item.id;
            div.innerHTML = `
                <svg class="chat-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H5.17L4 17.17V4h16v12z" fill="currentColor"/>
                </svg>
                <div class="history-content">
                    <span class="history-title">${escapeHtml(item.title || 'Conversation')}</span>
                    <span class="history-excerpt">${escapeHtml(item.excerpt || '')}</span>
                </div>
            `;
            div.addEventListener('click', async () => {
                // fetch fresh conversations then render
                await loadConversations();
                renderConversation(item.id);
            });
            chatHistory.appendChild(div);
        });

        // If no conversations, show placeholder items (optional)
    }

    // Create new conversation (server side)
    async function createNewConversation() {
        try {
            const res = await fetch(`${API_BASE}/api/conversations`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({ title: "New Conversation" })
            });
            if (!res.ok) throw new Error('Failed to create conversation');
            const payload = await res.json();
            await loadConversations();
            renderConversation(payload.conversation_id);
            messageInput.focus();
            return payload.conversation_id;
        } catch (err) {
            console.error('Error creating conversation:', err);
        }
    }

    // Send message: calls /chat/ with conversation_id
    async function sendMessage(content) {
        if (!content.trim()) return;
        if (!currentConversation) {
            // create one automatically
            await createNewConversation();
        }

        showMessages();
        const userMessageEl = createMessageElement('user', content, formatTime());
        messages.appendChild(userMessageEl);
        scrollToBottom();

        // Append locally to keep UI snappy (backend will persist)
        if (!conversations[currentConversation]) {
            conversations[currentConversation] = { title: "Conversation", messages: [] };
        }
        conversations[currentConversation].messages.push({ role: 'user', content: content, time: formatTime() });

        messageInput.value = '';
        autoResizeTextarea();
        toggleSendButton();

        const typingIndicator = createTypingIndicator();
        messages.appendChild(typingIndicator);
        scrollToBottom();

        try {
            const res = await fetch(`${API_BASE}/api/chat/`, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({ message: content, conversation_id: currentConversation })
            });

            if (!res.ok) {
                const text = await res.text();
                throw new Error(text || 'Chat API error');
            }

            const payload = await res.json();
            // update conversation id in case backend created a new one
            currentConversation = payload.conversation_id || currentConversation;

            // remove typing indicator
            typingIndicator.remove();

            const aiText = payload.response || 'Sorry, no response.';
            const aiEl = createMessageElement('ai', aiText, formatTime());
            messages.appendChild(aiEl);
            scrollToBottom();

            // update local conversation store and history
            // fetch latest conversations to ensure sync
            await loadConversations();

        } catch (err) {
            console.error('Chat error:', err);
            typingIndicator.remove();
            const errEl = createMessageElement('ai', 'Sorry — something went wrong while contacting the server.', formatTime());
            messages.appendChild(errEl);
            scrollToBottom();
        }
    }

    // Event listeners
    messageInput.addEventListener('input', () => {
        autoResizeTextarea();
        toggleSendButton();
    });

    messageInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (messageInput.value.trim()) {
                sendMessage(messageInput.value);
            }
        }
    });

    sendBtn.addEventListener('click', () => {
        if (messageInput.value.trim()) {
            sendMessage(messageInput.value);
        }
    });

    newChatBtn.addEventListener('click', async () => {
        await createNewConversation();
    });

    clearChatBtn && clearChatBtn.addEventListener('click', () => {
        // clear local UI for current chat (doesn't delete server data)
        messages.innerHTML = '';
        hideMessages();
    });

    quickPromptBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            messageInput.value = btn.textContent;
            autoResizeTextarea();
            toggleSendButton();
            messageInput.focus();
        });
    });

    searchInput.addEventListener('input', (e) => {
        const searchTerm = e.target.value.toLowerCase();
        document.querySelectorAll('.history-item').forEach(item => {
            const title = item.querySelector('.history-title').textContent.toLowerCase();
            if (title.includes(searchTerm)) {
                item.style.display = 'flex';
            } else {
                item.style.display = 'none';
            }
        });
    });

    // initial load
    loadConversations();
});




// document.addEventListener('DOMContentLoaded', function() {
//     const messageInput = document.getElementById('messageInput');
//     const sendBtn = document.getElementById('sendBtn');
//     const messagesContainer = document.getElementById('messagesContainer');
//     const messages = document.getElementById('messages');
//     const welcomeMessage = document.querySelector('.welcome-message');
//     const newChatBtn = document.getElementById('newChatBtn');
//     const chatHistory = document.getElementById('chatHistory');
//     const searchInput = document.getElementById('searchInput');
//     const quickPromptBtns = document.querySelectorAll('.quick-prompt-btn');

//     const mockConversations = {
//         1: [
//             { role: 'user', content: 'What should I eat before a morning workout?', time: '10:30 AM' },
//             { role: 'ai', content: 'Great question! For a morning workout, I recommend eating a light meal 30-60 minutes before exercise. Good options include a banana with a tablespoon of peanut butter, Greek yogurt with berries, or a small bowl of oatmeal. These provide quick energy without causing digestive discomfort during your workout.', time: '10:30 AM' },
//             { role: 'user', content: 'What about post-workout nutrition?', time: '10:32 AM' },
//             { role: 'ai', content: 'Post-workout nutrition is crucial for recovery. Within 30-60 minutes after exercise, aim to consume a combination of protein and carbohydrates. Examples include a protein shake with a banana, grilled chicken with sweet potato, or eggs with whole-grain toast. This helps replenish glycogen stores and supports muscle repair.', time: '10:32 AM' }
//         ],
//         2: [
//             { role: 'user', content: 'How often should I do cardio exercises?', time: '9:15 AM' },
//             { role: 'ai', content: 'The American Heart Association recommends at least 150 minutes of moderate-intensity aerobic activity or 75 minutes of vigorous activity per week. This could be broken down to 30 minutes of moderate cardio 5 days a week, or 25 minutes of vigorous cardio 3 days a week. Always include rest days for recovery.', time: '9:15 AM' }
//         ],
//         3: [
//             { role: 'user', content: 'My blood pressure reading was 135/85. Is that concerning?', time: '4:45 PM' },
//             { role: 'ai', content: 'A reading of 135/85 mmHg is considered elevated blood pressure (Stage 1 Hypertension). While not immediately dangerous, it\'s important to monitor it regularly. I recommend consulting with your healthcare provider for personalized advice. Lifestyle modifications like reducing sodium intake, regular exercise, and stress management can help.', time: '4:45 PM' }
//         ],
//         4: [
//             { role: 'user', content: 'I have trouble falling asleep at night. Any tips?', time: '11:20 AM' },
//             { role: 'ai', content: 'Here are some evidence-based tips for better sleep:\n\n1. Maintain a consistent sleep schedule\n2. Create a relaxing bedtime routine\n3. Keep your bedroom cool (65-68°F)\n4. Avoid screens 1 hour before bed\n5. Limit caffeine after 2 PM\n6. Exercise regularly, but not too close to bedtime\n7. Consider relaxation techniques like deep breathing\n\nIf problems persist, consult a healthcare provider.', time: '11:20 AM' }
//         ],
//         5: [
//             { role: 'user', content: 'What is a healthy rate of weight loss?', time: 'Mon' },
//             { role: 'ai', content: 'A healthy and sustainable rate of weight loss is typically 1-2 pounds (0.5-1 kg) per week. This requires a caloric deficit of about 500-1000 calories per day through a combination of diet and exercise. Rapid weight loss can lead to muscle loss, nutritional deficiencies, and is often unsustainable.', time: 'Mon' }
//         ],
//         6: [
//             { role: 'user', content: 'Should I take vitamin D supplements?', time: 'Sun' },
//             { role: 'ai', content: 'Vitamin D supplementation may be beneficial if you have limited sun exposure, darker skin, or live in northern latitudes. Many adults have insufficient vitamin D levels. However, I recommend getting your vitamin D levels tested before supplementing. The typical recommended dose is 600-800 IU daily, but your doctor may recommend more based on your levels.', time: 'Sun' }
//         ]
//     };

//     let currentConversation = 1;

//     function autoResizeTextarea() {
//         messageInput.style.height = 'auto';
//         messageInput.style.height = Math.min(messageInput.scrollHeight, 150) + 'px';
//     }

//     function toggleSendButton() {
//         sendBtn.disabled = messageInput.value.trim() === '';
//     }

//     function formatTime() {
//         const now = new Date();
//         return now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
//     }

//     function createMessageElement(role, content, time) {
//         const messageDiv = document.createElement('div');
//         messageDiv.className = `message ${role}`;

//         const avatarSvg = role === 'ai' 
//             ? `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
//                 <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z" fill="currentColor"/>
//                </svg>`
//             : `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
//                 <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" fill="currentColor"/>
//                </svg>`;

//         messageDiv.innerHTML = `
//             <div class="message-avatar">
//                 ${avatarSvg}
//             </div>
//             <div class="message-content">
//                 <div class="message-bubble">${content}</div>
//                 <span class="message-time">${time}</span>
//             </div>
//         `;

//         return messageDiv;
//     }

//     function createTypingIndicator() {
//         const typingDiv = document.createElement('div');
//         typingDiv.className = 'message ai';
//         typingDiv.id = 'typingIndicator';
//         typingDiv.innerHTML = `
//             <div class="message-avatar">
//                 <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
//                     <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z" fill="currentColor"/>
//                 </svg>
//             </div>
//             <div class="typing-indicator">
//                 <div class="typing-dot"></div>
//                 <div class="typing-dot"></div>
//                 <div class="typing-dot"></div>
//             </div>
//         `;
//         return typingDiv;
//     }

//     function showMessages() {
//         if (welcomeMessage) {
//             welcomeMessage.style.display = 'none';
//         }
//         messages.style.display = 'flex';
//     }

//     function hideMessages() {
//         if (welcomeMessage) {
//             welcomeMessage.style.display = 'block';
//         }
//         messages.style.display = 'none';
//         messages.innerHTML = '';
//     }

//     function loadConversation(conversationId) {
//         const conversation = mockConversations[conversationId];
//         messages.innerHTML = '';

//         if (conversation && conversation.length > 0) {
//             showMessages();
//             conversation.forEach(msg => {
//                 const messageElement = createMessageElement(msg.role, msg.content, msg.time);
//                 messages.appendChild(messageElement);
//             });
//             scrollToBottom();
//         } else {
//             hideMessages();
//         }
//     }

//     function scrollToBottom() {
//         messagesContainer.scrollTop = messagesContainer.scrollHeight;
//     }

//     function sendMessage(content) {
//         if (!content.trim()) return;

//         showMessages();

//         const userMessage = createMessageElement('user', content, formatTime());
//         messages.appendChild(userMessage);

//         if (!mockConversations[currentConversation]) {
//             mockConversations[currentConversation] = [];
//         }
//         mockConversations[currentConversation].push({
//             role: 'user',
//             content: content,
//             time: formatTime()
//         });

//         messageInput.value = '';
//         autoResizeTextarea();
//         toggleSendButton();
//         scrollToBottom();

//         const typingIndicator = createTypingIndicator();
//         messages.appendChild(typingIndicator);
//         scrollToBottom();

//         setTimeout(() => {
//             typingIndicator.remove();
            
//             const aiResponse = generateMockResponse(content);
//             const aiMessage = createMessageElement('ai', aiResponse, formatTime());
//             messages.appendChild(aiMessage);

//             mockConversations[currentConversation].push({
//                 role: 'ai',
//                 content: aiResponse,
//                 time: formatTime()
//             });

//             scrollToBottom();
//         }, 1500 + Math.random() * 1000);
//     }

//     function generateMockResponse(userMessage) {
//         const lowerMessage = userMessage.toLowerCase();
        
//         if (lowerMessage.includes('exercise') || lowerMessage.includes('workout')) {
//             return 'Regular exercise is essential for maintaining good health. I recommend a balanced routine that includes cardiovascular exercises, strength training, and flexibility work. For beginners, start with 20-30 minutes of moderate activity 3-4 times per week and gradually increase intensity. Remember to warm up before exercising and cool down afterward.';
//         } else if (lowerMessage.includes('diet') || lowerMessage.includes('nutrition') || lowerMessage.includes('eat') || lowerMessage.includes('food')) {
//             return 'A balanced diet is the foundation of good health. Focus on whole foods including lean proteins, complex carbohydrates, healthy fats, and plenty of fruits and vegetables. Stay hydrated by drinking adequate water throughout the day. Consider consulting with a registered dietitian for personalized nutrition advice based on your specific health goals.';
//         } else if (lowerMessage.includes('sleep')) {
//             return 'Quality sleep is crucial for overall health and recovery. Adults should aim for 7-9 hours of sleep per night. To improve sleep quality, maintain a consistent sleep schedule, create a relaxing bedtime routine, keep your bedroom cool and dark, and avoid screens before bed. If sleep problems persist, consider consulting a healthcare provider.';
//         } else if (lowerMessage.includes('water') || lowerMessage.includes('hydrat')) {
//             return 'Proper hydration is essential for optimal body function. The general recommendation is to drink about 8 glasses (64 ounces) of water daily, but individual needs vary based on activity level, climate, and body size. During exercise, increase your water intake. A good indicator of proper hydration is pale yellow urine.';
//         } else if (lowerMessage.includes('pain') || lowerMessage.includes('hurt')) {
//             return 'Pain can be a signal from your body that something needs attention. For mild pain, rest, ice, compression, and elevation (RICE) can help. However, persistent or severe pain should be evaluated by a healthcare professional. Please consult with a doctor if your pain is severe, doesn\'t improve with rest, or is accompanied by other concerning symptoms.';
//         } else if (lowerMessage.includes('stress') || lowerMessage.includes('anxiety')) {
//             return 'Managing stress is important for both mental and physical health. Effective stress management techniques include regular exercise, deep breathing exercises, meditation, adequate sleep, and maintaining social connections. If stress or anxiety significantly impacts your daily life, consider speaking with a mental health professional.';
//         } else {
//             return 'Thank you for your health-related question. While I can provide general wellness information, please remember that this is for informational purposes only and should not replace professional medical advice. For specific health concerns, I recommend consulting with a qualified healthcare provider who can give you personalized guidance based on your individual health needs.';
//         }
//     }

//     function selectConversation(item) {
//         document.querySelectorAll('.history-item').forEach(el => el.classList.remove('active'));
//         item.classList.add('active');
//         currentConversation = parseInt(item.dataset.id);
//         loadConversation(currentConversation);
//     }

//     function createNewConversation() {
//         const newId = Math.max(...Object.keys(mockConversations).map(Number)) + 1;
//         currentConversation = newId;
//         mockConversations[newId] = [];

//         document.querySelectorAll('.history-item').forEach(el => el.classList.remove('active'));

//         const newItem = document.createElement('div');
//         newItem.className = 'history-item active';
//         newItem.dataset.id = newId;
//         newItem.innerHTML = `
//             <svg class="chat-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
//                 <path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H5.17L4 17.17V4h16v12z" fill="currentColor"/>
//             </svg>
//             <div class="history-content">
//                 <span class="history-title">New Conversation</span>
//             </div>
//         `;

//         const historyLabel = chatHistory.querySelector('.history-label');
//         const firstItem = chatHistory.querySelector('.history-item');
//         if (firstItem) {
//             chatHistory.insertBefore(newItem, firstItem);
//         } else if (historyLabel) {
//             historyLabel.after(newItem);
//         } else {
//             chatHistory.appendChild(newItem);
//         }

//         newItem.addEventListener('click', () => selectConversation(newItem));

//         hideMessages();
//     }

//     messageInput.addEventListener('input', () => {
//         autoResizeTextarea();
//         toggleSendButton();
//     });

//     messageInput.addEventListener('keydown', (e) => {
//         if (e.key === 'Enter' && !e.shiftKey) {
//             e.preventDefault();
//             if (messageInput.value.trim()) {
//                 sendMessage(messageInput.value);
//             }
//         }
//     });

//     sendBtn.addEventListener('click', () => {
//         if (messageInput.value.trim()) {
//             sendMessage(messageInput.value);
//         }
//     });

//     newChatBtn.addEventListener('click', createNewConversation);

//     document.querySelectorAll('.history-item').forEach(item => {
//         item.addEventListener('click', () => selectConversation(item));
//     });

//     quickPromptBtns.forEach(btn => {
//         btn.addEventListener('click', () => {
//             messageInput.value = btn.textContent;
//             autoResizeTextarea();
//             toggleSendButton();
//             messageInput.focus();
//         });
//     });

//     searchInput.addEventListener('input', (e) => {
//         const searchTerm = e.target.value.toLowerCase();
//         document.querySelectorAll('.history-item').forEach(item => {
//             const title = item.querySelector('.history-title').textContent.toLowerCase();
//             if (title.includes(searchTerm)) {
//                 item.style.display = 'flex';
//             } else {
//                 item.style.display = 'none';
//             }
//         });
//     });

//     loadConversation(currentConversation);
// });
