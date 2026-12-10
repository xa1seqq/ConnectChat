// ===== ОСНОВНЫЕ ЭЛЕМЕНТЫ =====
const messages = document.getElementById("messages");
const messageInput = document.getElementById("messageInput");
const sendButton = document.getElementById("sendButton");
const chatList = document.getElementById("chatList");
const fileInput = document.getElementById("fileInput");
const recordButton = document.getElementById("recordButton");
const chatMembers = document.getElementById("chatMembers");
const typingIndicator = document.getElementById("typingIndicator");

let currentUsername = window.currentUsername;
const currentUserId = Number(window.currentUserId || 0);

let currentChatId = null;
let currentChatIsGroup = false;

let localTypingTimer = null;
let localTypingChatId = null;
let localIsTyping = false;

const remoteTypingUsers = new Map();
let connection = null;
let lastDisplayedDateKey = null;
let isSending = false;
let replyDraft = null;
const presenceCache = new Map();

// Обычные вложения
let pendingFile = null;
let previewObjectUrl = null;

const attachmentPreview = document.getElementById("attachmentPreview");
const previewImage = document.getElementById("previewImage");
const previewFileName = document.getElementById("previewFileName");
const previewFileSize = document.getElementById("previewFileSize");
const removeAttachment = document.getElementById("removeAttachment");

// Голосовые сообщения
let mediaRecorder = null;
let voiceStream = null;
let voiceChunks = [];
let pendingVoiceFile = null;
let voiceObjectUrl = null;
let voiceTimer = null;
let voiceStartedAt = 0;
let voiceChatId = null;
let sendVoiceImmediately = false;
let discardVoiceAfterStop = false;

const profileName = document.getElementById("profileName");

if (profileName) {
    profileName.textContent = currentUsername || "Мой профиль";
}

api("/api/users/me").then(me => {
    const smallAvatar = document.getElementById("myProfileAvatar");
    if (smallAvatar && me.profileImagePath) {
        smallAvatar.textContent = "";
        smallAvatar.style.backgroundImage = `url(${me.profileImagePath})`;
        smallAvatar.classList.add("avatar-photo");
    }
}).catch(() => {});

if (recordButton) {
    recordButton.disabled = false;
}

// ===== ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ =====
async function api(url) {
    const response = await fetch(url, {
        credentials: "same-origin"
    });

    if (!response.ok) {
        throw new Error("Ошибка сервера: " + response.status);
    }

    return response.json();
}

function formatFileSize(bytes) {
    if (bytes < 1024) return bytes + " Б";

    if (bytes < 1024 * 1024) {
        return (bytes / 1024).toFixed(1) + " КБ";
    }

    return (bytes / (1024 * 1024)).toFixed(1) + " МБ";
}

function getDateLabel(date) {
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);

    const isSameDay = (a, b) =>
        a.getFullYear() === b.getFullYear() &&
        a.getMonth() === b.getMonth() &&
        a.getDate() === b.getDate();

    if (isSameDay(date, today)) return "Сегодня";
    if (isSameDay(date, yesterday)) return "Вчера";

    return date.toLocaleDateString("ru-RU", {
        day: "numeric",
        month: "long"
    });
}

// ===== ПРЕДПРОСМОТР ОБЫЧНЫХ ВЛОЖЕНИЙ =====
function clearAttachmentPreview() {
    pendingFile = null;

    if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
        previewObjectUrl = null;
    }

    if (previewImage) {
        previewImage.removeAttribute("src");
        previewImage.style.display = "none";
    }

    if (previewFileName) previewFileName.textContent = "";
    if (previewFileSize) previewFileSize.textContent = "";
    if (attachmentPreview) attachmentPreview.hidden = true;
    if (fileInput) fileInput.value = "";
}

// ===== ПРОСМОТР ФОТОГРАФИЙ ВНУТРИ ЧАТА =====
let previousBodyOverflow = "";

function openImageViewer(src, alt) {
    let viewer = document.getElementById("imageViewer");

    if (!viewer) {
        viewer = document.createElement("div");
        viewer.id = "imageViewer";
        viewer.className = "image-viewer";

        const closeButton = document.createElement("button");
        closeButton.type = "button";
        closeButton.className = "image-viewer-close";
        closeButton.setAttribute("aria-label", "Закрыть изображение");
        closeButton.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round">
                <path d="M18 6 6 18M6 6l12 12"/>
            </svg>
        `;

        const image = document.createElement("img");
        image.className = "image-viewer-image";
        image.alt = "";

        viewer.append(closeButton, image);
        document.body.appendChild(viewer);

        closeButton.addEventListener("click", closeImageViewer);

        viewer.addEventListener("click", event => {
            if (event.target === viewer) {
                closeImageViewer();
            }
        });

        document.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                closeImageViewer();
            }
        });
    }

    const image = viewer.querySelector(".image-viewer-image");
    image.src = src;
    image.alt = alt || "Изображение";

    if (!viewer.classList.contains("open")) {
        previousBodyOverflow = document.body.style.overflow;
    }

    viewer.classList.add("open");
    document.body.style.overflow = "hidden";
    viewer.querySelector(".image-viewer-close").focus();
}

function closeImageViewer() {
    const viewer = document.getElementById("imageViewer");

    if (!viewer || !viewer.classList.contains("open")) return;

    viewer.classList.remove("open");
    viewer.querySelector(".image-viewer-image").removeAttribute("src");
    document.body.style.overflow = previousBodyOverflow;
}


function applyMessageStatus(status, deliveredCount, readCount, recipientCount) {
    const delivered = Number(deliveredCount || 0);
    const read = Number(readCount || 0);
    const total = Number(recipientCount || 0);

    status.classList.remove("delivered", "read");
    if (total > 0 && read >= total) {
        status.textContent = "✓✓";
        status.classList.add("read");
    } else if (total > 0 && delivered >= total) {
        status.textContent = "✓✓";
        status.classList.add("delivered");
    } else {
        status.textContent = "✓";
    }
}

function updateMessageStatus(data) {
    const messageId = data.messageId ?? data.MessageId;
    const message = messages.querySelector(
        `.message[data-message-id="${messageId}"]`
    );
    if (!message) return;

    const status = message.querySelector(".message-status");
    if (!status) return;

    applyMessageStatus(
        status,
        data.deliveredCount ?? data.DeliveredCount,
        data.readCount ?? data.ReadCount,
        data.recipientCount ?? data.RecipientCount
    );
}

let toastTimer = null;

function showToast(text, type = "success") {
    let toast = document.getElementById("appToast");
    if (!toast) {
        toast = document.createElement("div");
        toast.id = "appToast";
        toast.className = "app-toast";
        toast.setAttribute("role", "status");
        toast.setAttribute("aria-live", "polite");
        document.body.appendChild(toast);
    }

    toast.textContent = text;
    toast.dataset.type = type;
    toast.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("visible"), 2400);
}

function showEmptyChatMessage(text = "Пока нет сообщений. Напишите первым!") {
    messages.replaceChildren();
    messages.classList.add("is-empty");
    const empty = document.createElement("div");
    empty.className = "chat-empty-state";
    empty.textContent = text;
    messages.appendChild(empty);
}

function restoreMessagesLayout() {
    messages.classList.remove("is-empty");
}

// ===== ОТОБРАЖЕНИЕ СООБЩЕНИЙ =====
function showMessage(item) {
    restoreMessagesLayout();
    messages.querySelector(".chat-empty-state")?.remove();
    const messageDate = parseUtcDate(item.sentAtUtc);

    if (!messageDate || Number.isNaN(messageDate.getTime())) {
        console.error("Некорректная дата:", item.sentAtUtc);
        return;
    }

    const dateKey = [
        messageDate.getFullYear(),
        messageDate.getMonth(),
        messageDate.getDate()
    ].join("-");

    if (dateKey !== lastDisplayedDateKey) {
        const divider = document.createElement("div");
        divider.className = "date-divider";

        const label = document.createElement("span");
        label.textContent = getDateLabel(messageDate);

        divider.appendChild(label);
        messages.appendChild(divider);
        lastDisplayedDateKey = dateKey;
    }

    const message = document.createElement("div");
    message.className =
        "message " +
        (Number(item.senderId) === currentUserId ? "sent" : "received");

    if (Number(item.senderId) !== currentUserId) {
        const author = document.createElement("div");
        author.className = "message-author";
        author.textContent = item.senderName || "Пользователь";
        message.appendChild(author);
    }

    const bubble = document.createElement("div");
    bubble.className = "bubble";

    if (item.replyToMessageId) {
        const quote = document.createElement("div");
        quote.className = "message-reply-quote";
        const quoteAuthor = document.createElement("strong");
        quoteAuthor.textContent = item.replyToSenderName || "Сообщение";
        const quoteText = document.createElement("span");
        quoteText.textContent = item.replyToText || "Сообщение удалено";
        quote.append(quoteAuthor, quoteText);
        quote.title = "Перейти к исходному сообщению";
        quote.addEventListener("click", () => {
            const source = messages.querySelector(`.message[data-message-id="${item.replyToMessageId}"]`);
            if (source) {
                source.scrollIntoView({ behavior: "smooth", block: "center" });
                source.classList.add("message-highlight");
                setTimeout(() => source.classList.remove("message-highlight"), 1300);
            } else showToast("Исходное сообщение не загружено в текущую историю", "error");
        });
        bubble.appendChild(quote);
    }

    if (item.text) {
        const text = document.createElement("div");
        text.className = "message-text";
        text.textContent = item.text;
        bubble.appendChild(text);
    }

    const attachments = item.attachments || [];

// У одиночной фотографии убираем внешний пузырь сообщения.
if (
    !item.text &&
    attachments.length === 1 &&
    attachments[0].type === "Image"
) {
    bubble.classList.add("bubble-image-only");
}

    attachments.forEach(file => {
        if (file.type === "Image") {
            const previewLink = document.createElement("a");
            previewLink.href = `/api/attachments/${file.id}?inline=true`;
            previewLink.className = "image-attachment";
            previewLink.title = "Открыть изображение";

            const image = document.createElement("img");
            image.src = previewLink.href;
            image.alt = file.originalFileName || "Изображение";
            image.loading = "lazy";

            previewLink.appendChild(image);
            previewLink.addEventListener("click", event => {
                event.preventDefault();
                openImageViewer(previewLink.href, image.alt);
            });

            bubble.appendChild(previewLink);
        } else if (file.type === "Voice") {
            const card = document.createElement("div");
            card.className = "voice-attachment";

            const player = createVoicePlayer(
                `/api/attachments/${file.id}?inline=true`
            );

            card.appendChild(player);
            bubble.appendChild(card);
        } else {
            const card = document.createElement("a");
            card.href = `/api/attachments/${file.id}`;
            card.className = "file-attachment";

            const icon = document.createElement("div");
            icon.className = "file-attachment-icon";
            icon.innerHTML = `
                <svg viewBox="0 0 24 24" fill="none"
                     stroke="currentColor" stroke-width="1.8"
                     stroke-linecap="round" stroke-linejoin="round">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/>
                    <path d="M14 2v6h6M8 13h8M8 17h8"/>
                </svg>
            `;

            const info = document.createElement("div");
            info.className = "file-attachment-info";

            const name = document.createElement("strong");
            name.textContent = file.originalFileName || "Файл";

            const size = document.createElement("span");
            size.textContent = formatFileSize(file.sizeBytes || 0);

            info.append(name, size);
            card.append(icon, info);
            bubble.appendChild(card);
        }
    });



const time = document.createElement("span");
time.className = "time";
time.textContent = messageDate.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit"
});
if (item.isEdited) {
    const edited = document.createElement("span");
    edited.className = "edited-label";
    edited.textContent = "изменено";
    time.prepend(edited);
}

message.dataset.messageId = item.id;

if (Number(item.senderId) === currentUserId) {
    const status = document.createElement("span");
    status.className = "message-status";
    applyMessageStatus(
        status,
        item.deliveredCount ?? item.DeliveredCount,
        item.readCount ?? item.ReadCount,
        item.recipientCount ?? item.RecipientCount
    );

    time.appendChild(status);
}

message.append(bubble, time);

if (Number(item.senderId) === currentUserId) {
    const actions = document.createElement("div");
    actions.className = "message-actions";

    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.textContent = "Изменить";
    editButton.disabled = !item.text;
    editButton.title = item.text ? "Редактировать сообщение" : "Вложения нельзя редактировать";
    editButton.addEventListener("click", () => {
        if (!item.text || message.querySelector(".message-edit-form")) return;

        const textNode = bubble.querySelector(".message-text");
        if (!textNode) return;

        const form = document.createElement("form");
        form.className = "message-edit-form";
        const editor = document.createElement("textarea");
        editor.value = textNode.textContent;
        editor.maxLength = 2000;
        editor.rows = Math.min(5, Math.max(2, editor.value.split("\n").length));
        editor.setAttribute("aria-label", "Новый текст сообщения");

        const controls = document.createElement("div");
        controls.className = "message-edit-controls";
        const save = document.createElement("button");
        save.type = "submit";
        save.textContent = "Сохранить";
        save.className = "edit-save";
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.textContent = "Отмена";
        cancel.className = "edit-cancel";
        cancel.addEventListener("click", () => form.remove());

        controls.append(save, cancel);
        form.append(editor, controls);
        textNode.replaceWith(form);
        editor.focus();
        editor.setSelectionRange(editor.value.length, editor.value.length);

        form.addEventListener("submit", async event => {
            event.preventDefault();
            const updated = editor.value.trim();
            if (!updated || updated === (item.text || "")) {
                form.remove();
                return;
            }
            save.disabled = true;
            try {
                await connection.invoke("EditMessage", Number(item.id), updated);
                item.text = updated;
            } catch (error) {
                showToast(error.message || "Не удалось изменить сообщение", "error");
                save.disabled = false;
            }
        });
    });

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "danger";
    deleteButton.textContent = "Удалить";
    deleteButton.addEventListener("click", async () => {
        deleteButton.disabled = true;
        try {
            await connection.invoke("DeleteMessage", Number(item.id));
        } catch (error) {
            deleteButton.disabled = false;
            showToast(error.message || "Не удалось удалить сообщение", "error");
        }
    });

    const replyButton = document.createElement("button");
    replyButton.type = "button";
    replyButton.textContent = "Ответить";
    replyButton.addEventListener("click", () => setReplyDraft(item));
    actions.append(replyButton, editButton, deleteButton);
    message.appendChild(actions);
} else {
    const actions = document.createElement("div");
    actions.className = "message-actions message-actions-received";
    const replyButton = document.createElement("button");
    replyButton.type = "button";
    replyButton.textContent = "Ответить";
    replyButton.addEventListener("click", () => setReplyDraft(item));
    actions.appendChild(replyButton);
    message.appendChild(actions);
}
messages.appendChild(message);

// Обновляем статус после добавления сообщения в DOM.
if (Number(item.senderId) === currentUserId) {
    updateMessageStatus({
        messageId: item.id,
        deliveredCount: item.deliveredCount,
        readCount: item.readCount,
        recipientCount: item.recipientCount
    });
}

messages.scrollTop = messages.scrollHeight;
}

// ===== ОТВЕТЫ НА СООБЩЕНИЯ =====
function setReplyDraft(item) {
    replyDraft = { id: Number(item.id), text: item.text || (item.attachments?.length ? "Вложение" : "Сообщение"), sender: item.senderName || (Number(item.senderId) === currentUserId ? "Вы" : "Собеседник") };
    let bar = document.getElementById("replyDraftBar");
    if (!bar) {
        bar = document.createElement("div");
        bar.id = "replyDraftBar";
        bar.className = "reply-draft-bar";
        const host = document.querySelector(".input-area");
        host?.parentNode.insertBefore(bar, host);
    }
    bar.replaceChildren();
    const content = document.createElement("div");
    const author = document.createElement("strong"); author.textContent = `Ответ для: ${replyDraft.sender}`;
    const excerpt = document.createElement("span"); excerpt.textContent = replyDraft.text;
    content.append(author, excerpt);
    const close = document.createElement("button"); close.type = "button"; close.textContent = "×"; close.setAttribute("aria-label", "Отменить ответ");
    close.addEventListener("click", clearReplyDraft);
    bar.append(content, close);
    messageInput?.focus();
}
function clearReplyDraft() { replyDraft = null; document.getElementById("replyDraftBar")?.remove(); }

function parseUtcDate(value) {
    if (!value) return null;
    // Older SQLite rows may be serialized without the trailing Z.
    const normalized = typeof value === "string" && !/(Z|[+-]\\d{2}:?\\d{2})$/i.test(value)
        ? value + "Z"
        : value;
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? null : date;
}

function formatLastSeen(value) {
    const date = parseUtcDate(value);
    if (!date) return "давно не был(а) в сети";
    const now = new Date();
    if (date.toDateString() === now.toDateString()) {
        return `был(а) в сети сегодня в ${date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`;
    }
    return `был(а) в сети ${date.toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}`;
}
function updatePresenceUI(data) {
    const id = Number(data.userId);
    presenceCache.set(id, { isOnline: !!data.isOnline, lastSeenAtUtc: data.lastSeenAtUtc || null });
    document.querySelectorAll(`.chat-item[data-user-id="${id}"] .presence-dot`).forEach(dot => dot.classList.toggle("online", !!data.isOnline));
    if (currentChatPeerId === id) {
        chatMembers.textContent = data.isOnline ? "В сети" : formatLastSeen(data.lastSeenAtUtc);
        document.getElementById("headerPresenceDot")?.classList.toggle("online", !!data.isOnline);
        document.querySelectorAll(`.chat-item[data-user-id="${id}"] .chat-info span`).forEach(node => node.textContent = data.isOnline ? "В сети" : formatLastSeen(data.lastSeenAtUtc));
    }
}
let currentChatPeerId = null;

// ===== ИНДИКАТОР НАБОРА ТЕКСТА =====

// Сообщаем серверу, что текущий пользователь печатает.
function notifyTyping() {
    if (
        !currentChatId ||
        !connection ||
        connection.state !== signalR.HubConnectionState.Connected
    ) {
        return;
    }

    if (!messageInput.value.trim()) {
        stopTyping();
        return;
    }

    // Если начали печатать в другом чате, закрываем старый статус.
    if (localIsTyping && localTypingChatId !== currentChatId) {
        stopTyping();
    }

    // Отправляем событие только при начале набора.
    if (!localIsTyping) {
        localIsTyping = true;
        localTypingChatId = currentChatId;

        connection.invoke("SetTyping", currentChatId, true)
            .catch(error => {
                console.warn("Не удалось отправить статус набора:", error);

                if (localTypingChatId === currentChatId) {
                    localIsTyping = false;
                    localTypingChatId = null;
                }
            });
    }

    // Если пользователь продолжает печатать, продлеваем таймер.
    clearTimeout(localTypingTimer);

    localTypingTimer = setTimeout(() => {
        stopTyping();
    }, 1800);
}

// Сообщаем серверу, что набор текста завершён.
function stopTyping() {
    clearTimeout(localTypingTimer);
    localTypingTimer = null;

    if (!localIsTyping) return;

    const chatId = localTypingChatId;

    localIsTyping = false;
    localTypingChatId = null;

    if (
        connection &&
        connection.state === signalR.HubConnectionState.Connected &&
        chatId
    ) {
        connection.invoke("SetTyping", chatId, false)
            .catch(error => {
                console.warn("Не удалось отключить статус набора:", error);
            });
    }
}

// Отображаем индикатор в заголовке чата.
function renderTypingIndicator() {
    if (!typingIndicator) return;

    const users = Array.from(remoteTypingUsers.values());

    if (users.length === 0) {
        typingIndicator.hidden = true;
        typingIndicator.replaceChildren();

        if (chatMembers) {
            chatMembers.hidden = false;
        }

        return;
    }

    let label = "печатает";

    if (currentChatIsGroup) {
        if (users.length === 1) {
            label = `${users[0].name} печатает`;
        } else if (users.length === 2) {
            label = `${users[0].name} и ${users[1].name} печатают`;
        } else {
            label = `${users[0].name} и ещё ${users.length - 1} печатают`;
        }
    }

    const text = document.createElement("span");
    text.textContent = label;

    const dots = document.createElement("span");
    dots.className = "typing-dots";

    for (let i = 0; i < 3; i++) {
        const dot = document.createElement("span");
        dots.appendChild(dot);
    }

    typingIndicator.replaceChildren(text, dots);
    typingIndicator.hidden = false;

    if (chatMembers) {
        chatMembers.hidden = true;
    }
}

// Получаем события набора от других пользователей.
function handleRemoteTyping(data) {
    if (
        !data ||
        Number(data.chatId) !== Number(currentChatId) ||
        Number(data.userId) === currentUserId
    ) {
        return;
    }

    const userId = Number(data.userId);
    const previous = remoteTypingUsers.get(userId);

    if (previous && previous.timer) {
        clearTimeout(previous.timer);
    }

    if (!data.isTyping) {
        remoteTypingUsers.delete(userId);
        renderTypingIndicator();
        return;
    }

    // Автоматически убираем индикатор, если событие остановки не пришло.
    const timer = setTimeout(() => {
        remoteTypingUsers.delete(userId);
        renderTypingIndicator();
    }, 4000);

    remoteTypingUsers.set(userId, {
        name: data.userName || "Собеседник",
        timer: timer
    });

    renderTypingIndicator();
}

// Очищаем индикаторы при смене чата.
function clearRemoteTyping() {
    remoteTypingUsers.forEach(user => {
        clearTimeout(user.timer);
    });

    remoteTypingUsers.clear();
    renderTypingIndicator();
}

// ===== СПИСОК ЧАТОВ =====
async function loadChats() {
    try {
        const chats = await api("/api/chats");
        chatList.innerHTML = "";

        if (!chats.length) {
            chatList.textContent = "У вас пока нет чатов";
            return;
        }

        chats.forEach(chat => {
            const button = document.createElement("button");
            button.className = "chat-item";
            button.dataset.id = chat.id;
            button.dataset.name = chat.name;

            const avatar = document.createElement("div");
            avatar.className = "avatar purple";
            avatar.textContent = (chat.name || "Ч").charAt(0).toUpperCase();
            if (chat.otherUserAvatar) { avatar.textContent = ""; avatar.style.backgroundImage = `url(${chat.otherUserAvatar})`; avatar.classList.add("avatar-photo"); }
            if (chat.otherUserId) {
                button.dataset.userId = chat.otherUserId;
                const dot = document.createElement("span"); dot.className = `presence-dot${chat.isOnline ? " online" : ""}`; avatar.appendChild(dot);
                presenceCache.set(Number(chat.otherUserId), { isOnline: !!chat.isOnline, lastSeenAtUtc: chat.otherUserLastSeen });
            }

            const info = document.createElement("div");
            info.className = "chat-info";

            const name = document.createElement("strong");
            name.textContent = chat.name;

            const preview = document.createElement("span");
            preview.textContent = chat.type === "Group"
                ? chat.participantCount + " участников"
                : (chat.isOnline ? "В сети" : (chat.otherUserStatus || formatLastSeen(chat.otherUserLastSeen)));

            info.append(name, preview);
            button.append(avatar, info);
            button.addEventListener("click", () => selectChat(chat, button));
            chatList.appendChild(button);
        });

        const selected = currentChatId
            ? [...chatList.querySelectorAll(".chat-item")].find(item => Number(item.dataset.id) === Number(currentChatId))
            : null;
        const firstChat = selected || chatList.querySelector(".chat-item");
        if (firstChat) firstChat.click();

    } catch (error) {
        chatList.textContent = "Не удалось загрузить чаты";
        console.error(error);
    }
}

// ===== ВЫБОР ЧАТА =====
async function selectChat(chat, button) {
    document.querySelector(".app")?.classList.add("chat-open");
    if (voicePanel && !voicePanel.hidden) {
        cancelVoiceDraft();
    }

    clearAttachmentPreview();
    clearReplyDraft();

const previousChatId = currentChatId;

stopTyping();
clearRemoteTyping();

currentChatId = chat.id;
currentChatIsGroup = chat.type === "Group";

// Покидаем предыдущую группу SignalR.
if (
    previousChatId &&
    previousChatId !== chat.id &&
    connection &&
    connection.state === signalR.HubConnectionState.Connected
) {
    try {
        await connection.invoke("LeaveChat", previousChatId);
    } catch (error) {
        console.warn("Не удалось покинуть предыдущий чат:", error);
    }
}

    document.querySelectorAll(".chat-item")
        .forEach(item => item.classList.remove("active"));

    button.classList.add("active");

    document.getElementById("chatName").textContent = chat.name;
    document.getElementById("chatMembers").textContent =
        chat.type === "Group"
            ? chat.participantCount + " участников"
            : (chat.isOnline ? "В сети" : formatLastSeen(chat.otherUserLastSeen));
    currentChatPeerId = chat.otherUserId ? Number(chat.otherUserId) : null;
    const headerAvatar = document.getElementById("headerAvatar");
    headerAvatar.textContent = (chat.name || "Ч").charAt(0).toUpperCase();
    headerAvatar.style.backgroundImage = "";
    headerAvatar.classList.remove("avatar-photo");
    if (chat.otherUserAvatar) { headerAvatar.textContent = ""; headerAvatar.style.backgroundImage = `url(${chat.otherUserAvatar})`; headerAvatar.classList.add("avatar-photo"); }
    const headerDot = document.getElementById("headerPresenceDot");
    if (headerDot) headerDot.classList.toggle("online", !!chat.isOnline);
    const peerStatus = document.getElementById("peerStatusMessage");
    if (peerStatus) peerStatus.textContent = chat.otherUserStatus || "";
    const clearButton = document.getElementById("clearChatButton");
    if (clearButton) clearButton.hidden = false;

    messages.innerHTML = "";
    lastDisplayedDateKey = null;

    try {
        const history = await connection.invoke("JoinChat", chat.id);
        if (currentChatId !== chat.id) return;

        history.forEach(showMessage);
        if (!history.length) showEmptyChatMessage();

    } catch (error) {
        console.error("Ошибка загрузки сообщений:", error);
        messages.textContent = "Не удалось загрузить сообщения";
    }
}

// ===== ОТПРАВКА ТЕКСТА, ФАЙЛОВ И ГОЛОСА ОДНОЙ КНОПКОЙ =====
async function sendMessage() {
    if (isSending) return;

    // Стрелка во время записи: остановить запись и отправить её автоматически.
    if (mediaRecorder && mediaRecorder.state === "recording") {
        sendVoiceImmediately = true;
        sendButton.disabled = true;
        stopVoiceRecording();
        return;
    }

    const text = messageInput.value.trim();
    const fileToSend = pendingFile;
    const voiceToSend = pendingVoiceFile;
    const chatId = currentChatId;
    const voiceTargetChatId = voiceChatId || chatId;

    if (!chatId || !connection) {
        alert("Сначала выберите чат.");
        return;
    }

    if (!text && !fileToSend && !voiceToSend) return;

if (text) {
    stopTyping();
}

    isSending = true;
    sendButton.disabled = true;

    try {
        if (voiceToSend) {
            const formData = new FormData();
            formData.append("file", voiceToSend);

            const response = await fetch(
                `/api/attachments/${voiceTargetChatId}`,
                {
                    method: "POST",
                    body: formData,
                    credentials: "same-origin"
                }
            );

            if (!response.ok) {
                throw new Error(await response.text());
            }

            resetVoiceDraft();
        }

        if (fileToSend) {
            const formData = new FormData();
            formData.append("file", fileToSend);

            const response = await fetch(
                `/api/attachments/${chatId}`,
                {
                    method: "POST",
                    body: formData,
                    credentials: "same-origin"
                }
            );

            if (!response.ok) {
                throw new Error(await response.text());
            }

            if (pendingFile === fileToSend) {
                clearAttachmentPreview();
            }
        }

        if (text) {
            await connection.invoke("SendMessage", chatId, text, replyDraft?.id ?? null);
            clearReplyDraft();

            if (currentChatId === chatId) {
                messageInput.value = "";
            }
        }

    } catch (error) {
        console.error("Ошибка отправки:", error);
        alert("Ошибка отправки: " + error.message);

    } finally {
        isSending = false;
        sendButton.disabled = false;
        messageInput.focus();
    }
}

if (sendButton) {
    sendButton.addEventListener("click", sendMessage);
}

if (messageInput) {
    messageInput.addEventListener("keydown", event => {
        if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            sendMessage();
        }

    });
}

// Отслеживание набора текста.
if (messageInput) {
    messageInput.addEventListener("input", notifyTyping);
    messageInput.addEventListener("blur", stopTyping);
}

// ===== ОБРАБОТКА ВЫБОРА ФАЙЛА =====
if (fileInput) {
    fileInput.addEventListener("change", event => {
        const file = event.target.files[0];
        if (!file) return;

        if (!currentChatId) {
            alert("Сначала выберите чат.");
            fileInput.value = "";
            return;
        }

        if (pendingVoiceFile || (mediaRecorder && mediaRecorder.state === "recording")) {
            alert("Сначала завершите или отмените голосовую запись.");
            fileInput.value = "";
            return;
        }

        if (file.size > 20 * 1024 * 1024) {
            alert("Максимальный размер файла — 20 МБ.");
            fileInput.value = "";
            return;
        }

        pendingFile = file;

        if (previewFileName) previewFileName.textContent = file.name;
        if (previewFileSize) previewFileSize.textContent = formatFileSize(file.size);

        if (previewObjectUrl) {
            URL.revokeObjectURL(previewObjectUrl);
            previewObjectUrl = null;
        }

        if (previewImage) {
            if (file.type.startsWith("image/")) {
                previewObjectUrl = URL.createObjectURL(file);
                previewImage.src = previewObjectUrl;
                previewImage.style.display = "block";
            } else {
                previewImage.removeAttribute("src");
                previewImage.style.display = "none";
            }
        }

        if (attachmentPreview) attachmentPreview.hidden = false;
    });
}

if (removeAttachment) {
    removeAttachment.addEventListener("click", clearAttachmentPreview);
}

// ===== ГОЛОСОВЫЕ СООБЩЕНИЯ =====
const voicePanel = document.createElement("div");
voicePanel.id = "voiceRecorderPanel";
voicePanel.className = "voice-recorder-panel";
voicePanel.hidden = true;

voicePanel.innerHTML = `
    <div class="voice-recorder-main">
        <div class="voice-recorder-info">
            <div class="voice-recorder-meta">
                <span class="voice-recording-dot"></span>
                <span id="voiceRecorderStatus">Идёт запись</span>
                <span id="voiceRecorderTimer">00:00</span>
            </div>
            <div class="voice-waveform" id="voiceWaveform"></div>
            <div class="voice-preview-host" id="voicePreviewHost" hidden></div>
        </div>
        <button type="button" class="voice-cancel-button" id="cancelVoiceButton"
                title="Отменить запись" aria-label="Отменить запись">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
                 stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 7h16"/><path d="M10 11v6M14 11v6"/>
                <path d="M5 7l1 14h12l1-14"/><path d="M9 7V4h6v3"/>
            </svg>
        </button>
    </div>
`;

const chatContainer = document.querySelector(".chat");
const inputArea = document.querySelector(".input-area");

if (chatContainer && inputArea) {
    chatContainer.insertBefore(voicePanel, inputArea);
}

const voiceStatus = voicePanel.querySelector("#voiceRecorderStatus");
const voiceTimerDisplay = voicePanel.querySelector("#voiceRecorderTimer");
const voicePreviewHost = voicePanel.querySelector("#voicePreviewHost");
const cancelVoiceButton = voicePanel.querySelector("#cancelVoiceButton");
const voiceWaveform = voicePanel.querySelector("#voiceWaveform");
const originalRecordButtonHTML = recordButton ? recordButton.innerHTML : "";

if (voiceWaveform) {
    voiceWaveform.innerHTML = Array.from({ length: 32 }, (_, i) => {
        const height = 5 + Math.round(Math.abs(Math.sin(i * 1.7)) * 17);
        return `<span style="--bar-height:${height}px;--bar-delay:${(i % 9) * 0.07}s"></span>`;
    }).join("");
}

function formatRecordingTime(milliseconds) {
    const seconds = Math.floor(milliseconds / 1000);
    const minutes = Math.floor(seconds / 60);

    return String(minutes).padStart(2, "0") + ":" +
        String(seconds % 60).padStart(2, "0");
}

function formatAudioTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "00:00";

    const total = Math.floor(seconds);
    return String(Math.floor(total / 60)).padStart(2, "0") + ":" +
        String(total % 60).padStart(2, "0");
}

function createVoicePlayer(src) {
    const player = document.createElement("div");
    player.className = "voice-player";

    const playButton = document.createElement("button");
    playButton.type = "button";
    playButton.className = "voice-play-button";
    playButton.setAttribute("aria-label", "Воспроизвести");
    playButton.title = "Воспроизвести";

    const playIcon = `
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 5.5v13l10-6.5z"></path>
        </svg>`;

    const pauseIcon = `
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M7 5.5h3.5v13H7zM13.5 5.5H17v13h-3.5z"></path>
        </svg>`;

    playButton.innerHTML = playIcon;

    const content = document.createElement("div");
    content.className = "voice-player-content";

    const waveform = document.createElement("div");
    waveform.className = "voice-player-waveform";
    waveform.setAttribute("role", "slider");
    waveform.setAttribute("aria-label", "Перемотка голосового сообщения");
    waveform.setAttribute("aria-valuemin", "0");
    waveform.setAttribute("aria-valuemax", "100");
    waveform.setAttribute("aria-valuenow", "0");
    waveform.tabIndex = 0;

    const heights = [
        7, 11, 16, 9, 20, 13, 7, 17, 23, 12,
        8, 19, 14, 24, 10, 17, 7, 13, 21, 11,
        16, 8, 23, 14, 18, 9, 20, 12, 7, 16,
        22, 10, 18, 13, 6, 21, 15, 9, 17, 11
    ];

    const bars = heights.map(height => {
        const bar = document.createElement("span");
        bar.style.height = `${height}px`;
        waveform.appendChild(bar);
        return bar;
    });

    const time = document.createElement("div");
    time.className = "voice-player-time";
    time.textContent = "--:--";

    const audio = document.createElement("audio");
    audio.className = "voice-player-audio";
    audio.preload = "auto";
    audio.setAttribute("playsinline", "");
    audio.src = src;

    let hasStartedPlayback = false;
    let resolvedDuration = 0;
    let durationProbeStarted = false;
    let animationFrame = null;

    // Получаем длительность аудио.
    function getDuration() {
        const nativeDuration = audio.duration;

        if (
            Number.isFinite(nativeDuration) &&
            nativeDuration > 0
        ) {
            resolvedDuration = nativeDuration;
        }

        return resolvedDuration;
    }

    // Обновляем волну и таймер.
    function updateProgress() {
        const duration = getDuration();

        const currentTime = Number.isFinite(audio.currentTime)
            ? audio.currentTime
            : 0;

        const progress = duration > 0
            ? Math.max(0, Math.min(1, currentTime / duration))
            : 0;

        const playedBars = Math.round(progress * bars.length);

        bars.forEach((bar, index) => {
            bar.classList.toggle("played", index < playedBars);
        });

        waveform.setAttribute(
            "aria-valuenow",
            String(Math.round(progress * 100))
        );

        if (duration > 0) {
            time.textContent = hasStartedPlayback
                ? `${formatAudioTime(currentTime)} / ${formatAudioTime(duration)}`
                : formatAudioTime(duration);
        } else {
            time.textContent = "--:--";
        }
    }

    // Исправляем длительность WebM, если браузер возвращает Infinity.
    function requestDuration() {
        const nativeDuration = audio.duration;

        if (
            Number.isFinite(nativeDuration) &&
            nativeDuration > 0
        ) {
            resolvedDuration = nativeDuration;
            updateProgress();
            return;
        }

        if (
            nativeDuration === Infinity &&
            !durationProbeStarted
        ) {
            durationProbeStarted = true;

            const onSeeked = () => {
                const native = audio.duration;

                let discovered = Number.isFinite(native) && native > 0
                    ? native
                    : audio.currentTime;

                if (
                    (!discovered || !Number.isFinite(discovered)) &&
                    audio.seekable.length > 0
                ) {
                    discovered = audio.seekable.end(
                        audio.seekable.length - 1
                    );
                }

                if (
                    Number.isFinite(discovered) &&
                    discovered > 0
                ) {
                    resolvedDuration = discovered;
                }

                audio.removeEventListener("seeked", onSeeked);

                try {
                    audio.currentTime = 0;
                } catch (error) {
                    console.warn("Не удалось вернуть аудио в начало:", error);
                }

                updateProgress();
            };

            audio.addEventListener("seeked", onSeeked, { once: true });

            try {
                audio.currentTime = Number.MAX_SAFE_INTEGER;
            } catch (error) {
                audio.removeEventListener("seeked", onSeeked);
                console.warn("Не удалось определить длительность:", error);
            }
        }
    }

    // Плавно обновляем положение волны во время воспроизведения.
    function animatePlayback() {
        updateProgress();

        if (!audio.paused && !audio.ended) {
            animationFrame = requestAnimationFrame(animatePlayback);
        }
    }

    function stopPlaybackAnimation() {
        if (animationFrame !== null) {
            cancelAnimationFrame(animationFrame);
            animationFrame = null;
        }

        updateProgress();
    }

    // Перемотка.
    function seekTo(clientX) {
        const duration = getDuration();

        if (duration <= 0) return;

        const rect = waveform.getBoundingClientRect();

        if (!rect.width) return;

        const progress = Math.max(
            0,
            Math.min(1, (clientX - rect.left) / rect.width)
        );

        audio.currentTime = progress * duration;
        updateProgress();
    }

    // Воспроизведение и пауза.
    playButton.addEventListener("click", async () => {
        if (audio.paused) {
            document.querySelectorAll(".voice-player-audio").forEach(other => {
                if (other !== audio) {
                    other.pause();
                }
            });

            try {
                await audio.play();
            } catch (error) {
                console.error("Ошибка воспроизведения:", error);
                player.classList.add("audio-error");
                time.textContent = "Ошибка загрузки аудио";
            }
        } else {
            audio.pause();
        }
    });

    audio.addEventListener("play", () => {
        hasStartedPlayback = true;

        playButton.innerHTML = pauseIcon;
        playButton.setAttribute("aria-label", "Пауза");
        playButton.title = "Пауза";

        player.classList.add("is-playing");

        if (animationFrame !== null) {
            cancelAnimationFrame(animationFrame);
        }

        animatePlayback();
    });

    audio.addEventListener("pause", () => {
        playButton.innerHTML = playIcon;
        playButton.setAttribute("aria-label", "Воспроизвести");
        playButton.title = "Воспроизвести";

        player.classList.remove("is-playing");
        stopPlaybackAnimation();
    });

    audio.addEventListener("ended", () => {
        audio.currentTime = 0;
        hasStartedPlayback = false;

        stopPlaybackAnimation();
    });

    // Повторно проверяем длительность при загрузке аудио.
    audio.addEventListener("loadedmetadata", requestDuration);
    audio.addEventListener("durationchange", requestDuration);
    audio.addEventListener("loadeddata", requestDuration);
    audio.addEventListener("canplay", requestDuration);
    audio.addEventListener("progress", requestDuration);

    audio.addEventListener("timeupdate", updateProgress);

    audio.addEventListener("error", () => {
        player.classList.add("audio-error");
        time.textContent = "Ошибка загрузки аудио";
        playButton.disabled = true;
    });

    waveform.addEventListener("click", event => {
        seekTo(event.clientX);
    });

    waveform.addEventListener("keydown", event => {
        const duration = getDuration();

        if (duration <= 0) return;

        let nextTime = audio.currentTime;

        if (event.key === "ArrowLeft") {
            nextTime -= 5;
        } else if (event.key === "ArrowRight") {
            nextTime += 5;
        } else if (event.key === "Home") {
            nextTime = 0;
        } else if (event.key === "End") {
            nextTime = duration;
        } else {
            return;
        }

        event.preventDefault();

        audio.currentTime = Math.max(
            0,
            Math.min(duration, nextTime)
        );

        updateProgress();
    });

    content.append(waveform, time);
    player.append(playButton, content, audio);

    requestAnimationFrame(() => {
        if (audio.isConnected) {
            audio.load();
        }
    });

    return player;
}

function resetVoiceDraft() {
    const wasSendingImmediately = sendVoiceImmediately;

    clearInterval(voiceTimer);
    voiceTimer = null;

    if (voiceStream) {
        voiceStream.getTracks().forEach(track => track.stop());
        voiceStream = null;
    }

    if (voiceObjectUrl) {
        URL.revokeObjectURL(voiceObjectUrl);
        voiceObjectUrl = null;
    }

    pendingVoiceFile = null;
    voiceChatId = null;
    voiceChunks = [];
    sendVoiceImmediately = false;
    discardVoiceAfterStop = false;
    mediaRecorder = null;

    if (voicePreviewHost) {
        const previewAudio = voicePreviewHost.querySelector("audio");

        if (previewAudio) {
            previewAudio.pause();
            previewAudio.removeAttribute("src");
            previewAudio.load();
        }

        voicePreviewHost.innerHTML = "";
        voicePreviewHost.hidden = true;
    }

    voicePanel.hidden = true;
    voicePanel.classList.remove("recording", "preview-ready");

    if (recordButton) {
        recordButton.disabled = false;
        recordButton.classList.remove("is-recording");
        recordButton.innerHTML = originalRecordButtonHTML;
        recordButton.title = "Записать голосовое сообщение";
        recordButton.setAttribute("aria-pressed", "false");
    }

    if (wasSendingImmediately && sendButton) {
        sendButton.disabled = false;
    }
}

function stopVoiceRecording() {
    if (!mediaRecorder || mediaRecorder.state !== "recording") return;

    clearInterval(voiceTimer);
    voiceTimer = null;

    mediaRecorder.stop();

    if (recordButton) {
        recordButton.disabled = true;
        recordButton.classList.remove("is-recording");
        recordButton.innerHTML = originalRecordButtonHTML;
        recordButton.title = "Запись остановлена";
        recordButton.setAttribute("aria-pressed", "false");
    }

    voiceStatus.textContent = "Обработка записи...";
}

async function startVoiceRecording() {
    if (!currentChatId) {
        alert("Сначала выберите чат.");
        return;
    }

    if (pendingVoiceFile) {
        alert("Сначала отправьте или отмените предыдущую запись.");
        return;
    }

    if (pendingFile) {
        alert("Сначала отправьте или уберите выбранный файл.");
        return;
    }

    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        alert("Ваш браузер не поддерживает запись аудио.");
        return;
    }

    const targetChatId = currentChatId;

    try {
        recordButton.disabled = true;

        voiceStream = await navigator.mediaDevices.getUserMedia({
            audio: true
        });

        if (currentChatId !== targetChatId) {
            voiceStream.getTracks().forEach(track => track.stop());
            voiceStream = null;
            recordButton.disabled = false;
            return;
        }

        voiceChatId = targetChatId;
        voiceChunks = [];
        sendVoiceImmediately = false;
        discardVoiceAfterStop = false;
        voiceStartedAt = Date.now();

        const supportedTypes = [
            "audio/webm;codecs=opus",
            "audio/ogg;codecs=opus",
            "audio/mp4"
        ];

        const mimeType = supportedTypes.find(type =>
            MediaRecorder.isTypeSupported(type)
        );

        mediaRecorder = mimeType
            ? new MediaRecorder(voiceStream, { mimeType })
            : new MediaRecorder(voiceStream);

        const recorder = mediaRecorder;

        recorder.ondataavailable = event => {
            if (event.data.size > 0) {
                voiceChunks.push(event.data);
            }
        };

        recorder.onstop = () => {
            clearInterval(voiceTimer);
            voiceTimer = null;

            if (voiceStream) {
                voiceStream.getTracks().forEach(track => track.stop());
                voiceStream = null;
            }

            if (discardVoiceAfterStop) {
                resetVoiceDraft();
                return;
            }

            const actualMimeType = recorder.mimeType ||
                voiceChunks[0]?.type || "audio/webm";

            const blob = new Blob(voiceChunks, {
                type: actualMimeType
            });

            if (blob.size === 0) {
                alert("Запись не получилась. Попробуйте ещё раз.");
                resetVoiceDraft();
                return;
            }

            if (blob.size > 20 * 1024 * 1024) {
                alert("Запись превышает допустимый размер 20 МБ.");
                resetVoiceDraft();
                return;
            }

            const normalizedMime = actualMimeType
                .split(";")[0]
                .toLowerCase();

            let extension = ".webm";

            if (normalizedMime === "audio/ogg") extension = ".ogg";
            else if (normalizedMime === "audio/mp4") extension = ".m4a";
            else if (normalizedMime === "audio/mpeg") extension = ".mp3";
            else if (normalizedMime === "audio/wav") extension = ".wav";

            pendingVoiceFile = new File(
                [blob],
                `voice-${Date.now()}${extension}`,
                { type: actualMimeType }
            );

            voicePanel.classList.remove("recording");
            voicePanel.classList.add("preview-ready");

            if (sendVoiceImmediately) {
                sendVoiceImmediately = false;
                voiceStatus.textContent = "Отправка голосового...";
                sendMessage();
                return;
            }

            voiceObjectUrl = URL.createObjectURL(blob);

            voicePreviewHost.innerHTML = "";
            voicePreviewHost.appendChild(
                createVoicePlayer(voiceObjectUrl)
            );
            voicePreviewHost.hidden = false;

            voiceStatus.textContent = "Прослушайте перед отправкой";
            voiceTimerDisplay.textContent =
                formatRecordingTime(Date.now() - voiceStartedAt);
        };

        recorder.onerror = event => {
            console.error("Ошибка записи:", event);
            alert("Произошла ошибка записи голоса.");
            resetVoiceDraft();
        };

        recorder.start(250);

        voicePanel.hidden = false;
        voicePanel.classList.remove("preview-ready");
        voicePanel.classList.add("recording");

        voicePreviewHost.innerHTML = "";
        voicePreviewHost.hidden = true;

        voiceStatus.textContent = "Идёт запись";
        voiceTimerDisplay.textContent = "00:00";

        recordButton.disabled = false;
        recordButton.classList.add("is-recording");
        recordButton.title = "Остановить запись";
        recordButton.setAttribute("aria-pressed", "true");

        recordButton.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none"
                 stroke="currentColor" stroke-width="2"
                 stroke-linecap="round">
                <rect x="7" y="7" width="10" height="10" rx="2"/>
            </svg>
        `;

        voiceTimer = setInterval(() => {
            voiceTimerDisplay.textContent =
                formatRecordingTime(Date.now() - voiceStartedAt);

            if (Date.now() - voiceStartedAt >= 180000) {
                stopVoiceRecording();
            }
        }, 250);

    } catch (error) {
        console.error("Ошибка доступа к микрофону:", error);

        alert(
            "Не удалось получить доступ к микрофону. " +
            "Проверьте разрешение браузера."
        );

        resetVoiceDraft();
    }
}

function cancelVoiceDraft() {
    if (mediaRecorder && mediaRecorder.state === "recording") {
        discardVoiceAfterStop = true;
        sendVoiceImmediately = false;
        stopVoiceRecording();
    } else {
        resetVoiceDraft();
    }
}

if (recordButton) {
    recordButton.addEventListener("click", () => {
        if (mediaRecorder && mediaRecorder.state === "recording") {
            stopVoiceRecording();
        } else if (!pendingVoiceFile) {
            startVoiceRecording();
        }
    });
}

if (cancelVoiceButton) {
    cancelVoiceButton.addEventListener("click", cancelVoiceDraft);
}


// ===== СОЗДАНИЕ ЛИЧНЫХ ЧАТОВ =====
const newChatButton = document.getElementById("newChatButton");
const usersPanel = document.getElementById("usersPanel");
const usersList = document.getElementById("usersList");

if (newChatButton) {
    newChatButton.addEventListener("click", async () => {
        usersPanel.hidden = !usersPanel.hidden;
        if (usersPanel.hidden) return;
        usersList.textContent = "Загружаем пользователей...";
        try {
            const users = await api("/api/users");
            usersList.replaceChildren();
            if (!users.length) {
                usersList.textContent = "Пока нет других пользователей";
                return;
            }
            users.forEach(user => {
                const button = document.createElement("button");
                button.type = "button";
                button.className = "user-pick";
                const avatar = document.createElement("span");
                avatar.className = "avatar purple";
                avatar.textContent = (user.username || "?").charAt(0).toUpperCase();
                const info = document.createElement("span");
                info.className = "user-pick-info";
                const name = document.createElement("strong");
                name.textContent = user.username;
                const status = document.createElement("small");
                status.textContent = user.isOnline ? "В сети" : formatLastSeen(user.lastSeenAtUtc);
                const dot = document.createElement("i");
                dot.className = `presence-dot${user.isOnline ? " online" : ""}`;
                if (user.profileImagePath) { avatar.textContent = ""; avatar.style.backgroundImage = `url(${user.profileImagePath})`; avatar.classList.add("avatar-photo"); }
                avatar.appendChild(dot);
                info.append(name, status);
                button.append(avatar, info);
                button.addEventListener("click", async () => {
                    try {
                        await fetch(`/api/private-chats/${user.id}`, {
                            method: "POST",
                            credentials: "same-origin"
                        }).then(async response => {
                            if (!response.ok) throw new Error(await response.text());
                            return response.json();
                        });
                        usersPanel.hidden = true;
                        await loadChats();
                        const chatItem = [...document.querySelectorAll(".chat-item")]
                            .find(item => item.dataset.name === user.username);
                        if (chatItem) chatItem.click();
                    } catch (error) {
                        alert(error.message || "Не удалось открыть личный чат.");
                    }
                });
                usersList.appendChild(button);
            });
        } catch (error) {
            usersList.textContent = "Не удалось загрузить пользователей";
        }
    });
}

const clearChatButton = document.getElementById("clearChatButton");
if (clearChatButton) {
    clearChatButton.addEventListener("click", async () => {
        if (!currentChatId || !connection || clearChatButton.disabled) return;
        clearChatButton.disabled = true;
        try {
            await connection.invoke("ClearChat", Number(currentChatId));
        } catch (error) {
            showToast(error.message || "Не удалось очистить чат", "error");
        } finally {
            clearChatButton.disabled = false;
        }
    });
}

// ===== РАСШИРЕННЫЙ ПРОФИЛЬ =====
const profileButton = document.getElementById("profileButton");
const profileModal = document.getElementById("profileModal");
const profileClose = document.getElementById("profileClose");
const profileSave = document.getElementById("profileSave");
const avatarInput = document.getElementById("profileAvatarInput");
if (profileButton && profileModal) {
    profileButton.addEventListener("click", async () => {
        profileModal.hidden = false;
        try {
            const me = await api("/api/users/me");
            document.getElementById("profileUsernameInput").value = me.username || "";
            document.getElementById("profileStatusInput").value = me.statusMessage || "";
            const image = document.getElementById("profileAvatarPreview");
            if (me.profileImagePath) { image.src = me.profileImagePath; image.hidden = false; }
            else image.hidden = true;
            const smallAvatar = document.getElementById("myProfileAvatar");
            if (smallAvatar && me.profileImagePath) { smallAvatar.textContent = ""; smallAvatar.style.backgroundImage = `url(${me.profileImagePath})`; smallAvatar.classList.add("avatar-photo"); }
        } catch (e) { showToast("Не удалось загрузить профиль", "error"); }
    });
    profileClose?.addEventListener("click", () => profileModal.hidden = true);
    profileSave?.addEventListener("click", async () => {
        profileSave.disabled = true;
        try {
            const response = await fetch("/api/users/me", { method:"PUT", headers:{"Content-Type":"application/json"}, credentials:"same-origin", body:JSON.stringify({ username:document.getElementById("profileUsernameInput").value, statusMessage:document.getElementById("profileStatusInput").value }) });
            if (!response.ok) throw new Error(await response.text());
            const updated = await response.json();
            currentUsername = updated.username;
            window.currentUsername = updated.username;
            document.getElementById("profileName").textContent = updated.username;
            showToast("Профиль обновлён");
            profileModal.hidden = true;
            if (connection && connection.state !== signalR.HubConnectionState.Disconnected) await connection.stop();
            await 
// Mobile navigation: return from the conversation to the chat list.
const mobileBackButton = document.createElement("button");
mobileBackButton.type = "button";
mobileBackButton.className = "mobile-back-button";
mobileBackButton.setAttribute("aria-label", "К списку чатов");
mobileBackButton.textContent = "‹";
mobileBackButton.addEventListener("click", () => {
    document.querySelector(".app")?.classList.remove("chat-open");
});
document.querySelector(".chat-header")?.prepend(mobileBackButton);

startChat();
        } catch(e) { showToast(e.message || "Не удалось сохранить профиль", "error"); }
        finally { profileSave.disabled = false; }
    });
    avatarInput?.addEventListener("change", async () => {
        const file = avatarInput.files?.[0]; if (!file) return;
        const data = new FormData(); data.append("file", file);
        try {
            const response = await fetch("/api/users/me/avatar", { method:"POST", body:data, credentials:"same-origin" });
            if (!response.ok) throw new Error(await response.text());
            const result = await response.json();
            const image = document.getElementById("profileAvatarPreview"); image.src = result.profileImagePath; image.hidden = false;
            const smallAvatar = document.getElementById("myProfileAvatar"); if (smallAvatar) { smallAvatar.textContent = ""; smallAvatar.style.backgroundImage = `url(${result.profileImagePath})`; smallAvatar.classList.add("avatar-photo"); }
            showToast("Фотография профиля обновлена"); await loadChats();
        } catch(e) { showToast(e.message || "Не удалось загрузить фото", "error"); }
    });
}

// ===== ПОИСК ЧАТОВ =====
const chatSearch = document.getElementById("chatSearch");

if (chatSearch) {
    chatSearch.addEventListener("input", event => {
        const query = event.target.value.toLowerCase();

        document.querySelectorAll(".chat-item").forEach(item => {
            item.style.display = item.dataset.name.toLowerCase().includes(query)
                ? "flex"
                : "none";
        });
    });
}

// ===== ПЕРЕКЛЮЧЕНИЕ ТЕМЫ =====
const themeToggle = document.getElementById("themeToggle");
const themeIcon = document.getElementById("themeIcon");

function updateTheme() {
    const isDark = document.body.classList.contains("dark-theme");

    if (themeToggle) {
        themeToggle.setAttribute("aria-pressed", String(isDark));
    }

    if (themeIcon) {
        themeIcon.textContent = isDark ? "🌙" : "☀️";
    }
}

const savedTheme = localStorage.getItem("connectchat-theme");

if (savedTheme === "dark") {
    document.body.classList.add("dark-theme");
}

updateTheme();

if (themeToggle) {
    themeToggle.addEventListener("click", () => {
        document.body.classList.toggle("dark-theme");

        const isDark = document.body.classList.contains("dark-theme");

        localStorage.setItem(
            "connectchat-theme",
            isDark ? "dark" : "light"
        );

        updateTheme();
    });
}

// ===== ЗАПУСК SIGNALR =====
async function startChat() {
    try {
        connection = new signalR.HubConnectionBuilder()
            .withUrl("/hubs/chat")
            .withAutomaticReconnect()
            .build();

        connection.on("ReceiveMessage", message => {
    if (Number(message.chatId) === Number(currentChatId)) {
        showMessage(message);

        if (Number(message.senderId) !== currentUserId) {
            connection.invoke("MarkMessagesRead", currentChatId)
                .catch(error => console.error(error));
        }
    }
});


connection.on("MessageStatusUpdated", data => {
    if (Number(data.chatId) === Number(currentChatId)) {
        updateMessageStatus(data);
    }
});

connection.on("MessageEdited", data => {
    if (Number(data.chatId) !== Number(currentChatId)) return;
    const node = messages.querySelector(`.message[data-message-id="${data.messageId}"]`);
    const textNode = node?.querySelector(".bubble > .message-text");
    const editor = node?.querySelector(".message-edit-form");
    if (textNode) textNode.textContent = data.text;
    else if (editor) {
        const replacement = document.createElement("div");
        replacement.className = "message-text";
        replacement.textContent = data.text;
        editor.replaceWith(replacement);
    }
    if (node) {
        let edited = node.querySelector(".edited-label");
        if (!edited) {
            edited = document.createElement("span");
            edited.className = "edited-label";
            edited.textContent = "изменено";
            node.querySelector(".time")?.prepend(edited);
        }
    }
    if (node) showToast("Сообщение изменено");
});

connection.on("MessageDeleted", data => {
    if (Number(data.chatId) !== Number(currentChatId)) return;
    messages.querySelector(`.message[data-message-id="${data.messageId}"]`)?.remove();
    if (!messages.querySelector(".message")) {
        lastDisplayedDateKey = null;
        showEmptyChatMessage();
    }
    showToast("Сообщение удалено");
});

connection.on("ChatCleared", data => {
    if (Number(data.chatId) !== Number(currentChatId)) return;
    lastDisplayedDateKey = null;
    showEmptyChatMessage();
    showToast("История чата очищена");
});


        connection.on("UserTyping", handleRemoteTyping);
        connection.on("PresenceChanged", updatePresenceUI);
        connection.on("ProfileUpdated", data => {
            const id = Number(data.userId);
            document.querySelectorAll(`.chat-item[data-user-id="${id}"] .chat-info strong`).forEach(node => node.textContent = data.username || node.textContent);
            document.querySelectorAll(`.chat-item[data-user-id="${id}"] .avatar`).forEach(node => {
                node.style.backgroundImage = data.profileImagePath ? `url(${data.profileImagePath})` : "";
                node.classList.toggle("avatar-photo", !!data.profileImagePath);
                if (!data.profileImagePath) node.textContent = (data.username || "?").charAt(0).toUpperCase();
            });
            if (currentChatPeerId === id) {
                document.getElementById("chatName").textContent = data.username || "Пользователь";
                document.getElementById("peerStatusMessage").textContent = data.statusMessage || "";
                const headerAvatar = document.getElementById("headerAvatar");
                headerAvatar.style.backgroundImage = data.profileImagePath ? `url(${data.profileImagePath})` : "";
                headerAvatar.classList.toggle("avatar-photo", !!data.profileImagePath);
                if (!data.profileImagePath) headerAvatar.textContent = (data.username || "?").charAt(0).toUpperCase();
            }
        });

        await connection.start();

        const status = document.querySelector(".server-status");

        if (status && status.lastChild) {
            status.lastChild.textContent = " Сервер подключён";
        }

        await loadChats();

    } catch (error) {
        console.error("Ошибка подключения к серверу:", error);
        chatList.textContent = "Нет подключения к серверу";
    }
}

startChat();