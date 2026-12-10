
const messages = document.getElementById("messages");
const messageInput = document.getElementById("messageInput");
const sendButton = document.getElementById("sendButton");
const chatList = document.getElementById("chatList");

const currentUsername = window.currentUsername;
const currentUserId = Number(window.currentUserId || 0);

let currentChatId = null;
let connection = null;

async function api(url) {
    const response = await fetch(url, {
        credentials: "same-origin"
    });

    if (!response.ok) {
        throw new Error("Ошибка сервера: " + response.status);
    }

    return response.json();
}

// Отображение сообщения
function showMessage(item) {
    const message = document.createElement("div");

    message.className =
        "message " +
        (Number(item.senderId) === currentUserId ? "sent" : "received");

    if (Number(item.senderId) !== currentUserId) {
        const author = document.createElement("div");
        author.className = "message-author";
        author.textContent = item.senderName;
        message.appendChild(author);
    }

    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.textContent = item.text;

    const time = document.createElement("span");
    time.className = "time";
    time.textContent = new Date(item.sentAtUtc)
        .toLocaleTimeString("ru-RU", {
            hour: "2-digit",
            minute: "2-digit"
        });

    message.append(bubble, time);
    messages.appendChild(message);
    messages.scrollTop = messages.scrollHeight;
}

// Загрузка списка чатов
async function loadChats() {
    try {
        const chats = await api("/api/chats");

        chatList.innerHTML = "";

        if (chats.length === 0) {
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
            avatar.textContent = chat.name.charAt(0).toUpperCase();

            const info = document.createElement("div");
            info.className = "chat-info";

            const name = document.createElement("strong");
            name.textContent = chat.name;

            const preview = document.createElement("span");
            preview.textContent =
                chat.type === "Group"
                    ? chat.participantCount + " участников"
                    : "Личный чат";

            info.append(name, preview);
            button.append(avatar, info);

            button.addEventListener("click", () => {
                selectChat(chat, button);
            });

            chatList.appendChild(button);
        });

        const firstChat = chatList.querySelector(".chat-item");

        if (firstChat) {
            firstChat.click();
        }
    } catch (error) {
        chatList.textContent = "Не удалось загрузить чаты";
        console.error(error);
    }
}

// Выбор чата и загрузка истории
async function selectChat(chat, button) {
    currentChatId = chat.id;

    document.querySelectorAll(".chat-item")
        .forEach(item => item.classList.remove("active"));

    button.classList.add("active");

    document.getElementById("chatName").textContent = chat.name;

    document.getElementById("chatMembers").textContent =
        chat.type === "Group"
            ? chat.participantCount + " участников"
            : "Личный чат";

    document.getElementById("headerAvatar").textContent =
        chat.name.charAt(0).toUpperCase();

    messages.innerHTML = "";

    try {
        const history = await connection.invoke("JoinChat", chat.id);

        if (currentChatId !== chat.id) return;

        history.forEach(showMessage);
    } catch (error) {
        console.error("Ошибка загрузки сообщений:", error);
        messages.textContent = "Не удалось загрузить сообщения";
    }
}

// Отправка сообщения
async function sendMessage() {
    const text = messageInput.value.trim();

    if (!text || !currentChatId || !connection) {
        return;
    }

    try {
        await connection.invoke("SendMessage", currentChatId, text);
        messageInput.value = "";
        messageInput.focus();
    } catch (error) {
        console.error("Ошибка отправки:", error);
        alert("Не удалось отправить сообщение");
    }
}

sendButton.addEventListener("click", sendMessage);

messageInput.addEventListener("keydown", event => {
    if (event.key === "Enter") {
        sendMessage();
    }
});

// Поиск чатов
document.getElementById("chatSearch")
    .addEventListener("input", event => {
        const query = event.target.value.toLowerCase();

        document.querySelectorAll(".chat-item").forEach(item => {
            item.style.display =
                item.dataset.name.toLowerCase().includes(query)
                    ? "flex"
                    : "none";
        });
    });

// Подключение к серверу SignalR
async function startChat() {
    try {
        connection = new signalR.HubConnectionBuilder()
            .withUrl("/hubs/chat")
            .withAutomaticReconnect()
            .build();

        connection.on("ReceiveMessage", message => {
            if (message.chatId === currentChatId) {
                showMessage(message);
            }
        });

        await connection.start();

        const status = document.querySelector(".server-status");

        if (status) {
            status.lastChild.textContent = " Сервер подключён";
        }

        await loadChats();

    } catch (error) {
        console.error("Ошибка подключения к серверу:", error);
        chatList.textContent = "Нет подключения к серверу";
    }
}

startChat();
