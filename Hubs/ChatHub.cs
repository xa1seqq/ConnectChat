
using System.Security.Claims;
using ConnectChat.Data;
using ConnectChat.DTOs;
using ConnectChat.Models;
using ConnectChat.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace ConnectChat.Hubs;

[Authorize]
public class ChatHub : Hub
{
    private readonly AppDbContext _db;
    private readonly PresenceTracker _presence;

    public ChatHub(AppDbContext db, PresenceTracker presence)
    {
        _db = db;
        _presence = presence;
    }

    public async Task<List<MessageDto>> JoinChat(int chatId)
    {
        int userId = GetUserId();

        bool isParticipant = await _db.ChatParticipants
            .AnyAsync(p => p.ChatId == chatId && p.UserId == userId);

        if (!isParticipant)
            throw new HubException("Нет доступа к этому чату.");

        await Groups.AddToGroupAsync(
            Context.ConnectionId,
            $"chat-{chatId}"
        );

        var incomingMessages = await _db.Messages
            .Where(m => m.ChatId == chatId && m.SenderId != userId)
            .OrderByDescending(m => m.SentAtUtc)
            .ThenByDescending(m => m.Id)
            .Take(50)
            .Include(m => m.Receipts)
            .ToListAsync();

        foreach (var message in incomingMessages)
        {
            var receipt = message.Receipts
                .FirstOrDefault(r => r.UserId == userId);

            if (receipt == null)
                continue;

            receipt.DeliveredAtUtc ??= DateTime.UtcNow;
            receipt.ReadAtUtc ??= DateTime.UtcNow;
        }

        await _db.SaveChangesAsync();

        foreach (var message in incomingMessages)
        {
            await BroadcastStatus(message.Id, chatId);
        }

        var messages = await _db.Messages
            .Where(m => m.ChatId == chatId)
            .OrderByDescending(m => m.SentAtUtc)
            .ThenByDescending(m => m.Id)
            .Take(50)
            .Include(m => m.Receipts)
            .Include(m => m.Attachments)
            .Select(m => new MessageDto
            {
                Id = m.Id,
                ChatId = m.ChatId,
                SenderId = m.SenderId,
                SenderName = m.Sender.Username,
                Text = m.Text ?? string.Empty,
                SentAtUtc = m.SentAtUtc,
                IsEdited = m.IsEdited,
                ReplyToMessageId = m.ReplyToMessageId,
                ReplyToText = _db.Messages.Where(r => r.Id == m.ReplyToMessageId).Select(r => r.Text).FirstOrDefault(),
                ReplyToSenderName = _db.Messages.Where(r => r.Id == m.ReplyToMessageId).Select(r => r.Sender.Username).FirstOrDefault(),

                DeliveredCount = m.Receipts.Count(
                    r => r.DeliveredAtUtc != null),

                ReadCount = m.Receipts.Count(
                    r => r.ReadAtUtc != null),

                RecipientCount = m.Receipts.Count(),

                Attachments = m.Attachments.Select(a => new AttachmentDto
                {
                    Id = a.Id,
                    OriginalFileName = a.OriginalFileName,
                    ContentType = a.ContentType,
                    SizeBytes = a.SizeBytes,
                    Type = a.Type.ToString()
                }).ToList()
            })
            .ToListAsync();

        messages.Reverse();

        // SQLite materializes DateTime values as Unspecified. Restore UTC
        // semantics before JSON serialization so browsers do not shift the time.
        foreach (var message in messages)
            message.SentAtUtc = DateTime.SpecifyKind(message.SentAtUtc, DateTimeKind.Utc);

        return messages;
    }

    public async Task SendMessage(int chatId, string text, int? replyToMessageId = null)
    {
        int userId = GetUserId();

        if (string.IsNullOrWhiteSpace(text))
            throw new HubException("Сообщение не может быть пустым.");

        text = text.Trim();

        if (text.Length > 2000)
            throw new HubException("Сообщение слишком длинное.");

        var participants = await _db.ChatParticipants
            .Where(p => p.ChatId == chatId)
            .Select(p => p.UserId)
            .ToListAsync();

        if (!participants.Contains(userId))
            throw new HubException("Нет доступа к этому чату.");

        if (replyToMessageId.HasValue)
        {
            bool replyExists = await _db.Messages.AnyAsync(m => m.Id == replyToMessageId.Value && m.ChatId == chatId);
            if (!replyExists) throw new HubException("Исходное сообщение не найдено в этом чате.");
        }

        var message = new Message
        {
            ChatId = chatId,
            SenderId = userId,
            Text = text,
            ReplyToMessageId = replyToMessageId,
            SentAtUtc = DateTime.UtcNow
        };

        foreach (int recipientId in participants.Where(id => id != userId))
        {
            message.Receipts.Add(new MessageReceipt
            {
                UserId = recipientId
            });
        }

        _db.Messages.Add(message);
        await _db.SaveChangesAsync();

        var result = new MessageDto
        {
            Id = message.Id,
            ChatId = chatId,
            SenderId = userId,
            SenderName = Context.User?.Identity?.Name ?? "Пользователь",
            Text = text,
            SentAtUtc = message.SentAtUtc,
            ReplyToMessageId = message.ReplyToMessageId,
            ReplyToText = replyToMessageId.HasValue ? await _db.Messages.Where(m => m.Id == replyToMessageId.Value).Select(m => m.Text).FirstOrDefaultAsync() : null,
            ReplyToSenderName = replyToMessageId.HasValue ? await _db.Messages.Where(m => m.Id == replyToMessageId.Value).Select(m => m.Sender.Username).FirstOrDefaultAsync() : null,
            DeliveredCount = 0,
            ReadCount = 0,
            RecipientCount = message.Receipts.Count
        };

        await Clients.Group($"chat-{chatId}")
            .SendAsync("ReceiveMessage", result);
    }

    public async Task MarkMessagesRead(int chatId)
    {
        int userId = GetUserId();

        bool isParticipant = await _db.ChatParticipants
            .AnyAsync(p => p.ChatId == chatId && p.UserId == userId);

        if (!isParticipant)
            throw new HubException("Нет доступа к этому чату.");

        var receipts = await _db.MessageReceipts
            .Include(r => r.Message)
            .Where(r =>
                r.UserId == userId &&
                r.Message.ChatId == chatId &&
                r.Message.SenderId != userId &&
                r.ReadAtUtc == null)
            .ToListAsync();

        DateTime now = DateTime.UtcNow;

        foreach (var receipt in receipts)
        {
            receipt.DeliveredAtUtc ??= now;
            receipt.ReadAtUtc = now;
        }

        await _db.SaveChangesAsync();

        foreach (var receipt in receipts)
        {
            await BroadcastStatus(receipt.MessageId, chatId);
        }
    }

    public async Task LeaveChat(int chatId)
    {
        int userId = GetUserId();

        bool isParticipant = await _db.ChatParticipants
            .AnyAsync(p => p.ChatId == chatId && p.UserId == userId);

        if (!isParticipant)
            return;

        await Groups.RemoveFromGroupAsync(
            Context.ConnectionId,
            $"chat-{chatId}"
        );
    }

    public async Task SetTyping(int chatId, bool isTyping)
    {
        int userId = GetUserId();

        bool isParticipant = await _db.ChatParticipants
            .AnyAsync(p => p.ChatId == chatId && p.UserId == userId);

        if (!isParticipant)
            throw new HubException("Нет доступа к этому чату.");

        await Clients.OthersInGroup($"chat-{chatId}")
            .SendAsync("UserTyping", new
            {
                ChatId = chatId,
                UserId = userId,
                UserName = Context.User?.Identity?.Name ?? "Пользователь",
                IsTyping = isTyping
            });
    }


    public async Task EditMessage(int messageId, string newText)
    {
        int userId = GetUserId();
        newText = (newText ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(newText) || newText.Length > 2000)
            throw new HubException("Текст должен содержать от 1 до 2000 символов.");

        var message = await _db.Messages
            .FirstOrDefaultAsync(m => m.Id == messageId);

        if (message == null)
            throw new HubException("Сообщение не найдено.");
        if (message.SenderId != userId)
            throw new HubException("Можно редактировать только свои сообщения.");

        bool isParticipant = await _db.ChatParticipants
            .AnyAsync(p => p.ChatId == message.ChatId && p.UserId == userId);
        if (!isParticipant)
            throw new HubException("Нет доступа к этому чату.");

        message.Text = newText;
        message.IsEdited = true;
        await _db.SaveChangesAsync();

        await Clients.Group($"chat-{message.ChatId}")
            .SendAsync("MessageEdited", new { messageId, chatId = message.ChatId, text = newText });
    }

    public async Task DeleteMessage(int messageId)
    {
        int userId = GetUserId();
        var message = await _db.Messages
            .Include(m => m.Attachments)
            .FirstOrDefaultAsync(m => m.Id == messageId);

        if (message == null)
            throw new HubException("Сообщение не найдено.");
        if (message.SenderId != userId)
            throw new HubException("Можно удалять только свои сообщения.");

        bool isParticipant = await _db.ChatParticipants
            .AnyAsync(p => p.ChatId == message.ChatId && p.UserId == userId);
        if (!isParticipant)
            throw new HubException("Нет доступа к этому чату.");

        int chatId = message.ChatId;
        _db.Messages.Remove(message);
        await _db.SaveChangesAsync();

        await Clients.Group($"chat-{chatId}")
            .SendAsync("MessageDeleted", new { messageId, chatId });
    }

    public async Task ClearChat(int chatId)
    {
        int userId = GetUserId();
        bool isParticipant = await _db.ChatParticipants
            .AnyAsync(p => p.ChatId == chatId && p.UserId == userId);
        if (!isParticipant)
            throw new HubException("Нет доступа к этому чату.");

        var chatMessages = await _db.Messages
            .Where(m => m.ChatId == chatId)
            .ToListAsync();

        _db.Messages.RemoveRange(chatMessages);
        await _db.SaveChangesAsync();

        await Clients.Group($"chat-{chatId}")
            .SendAsync("ChatCleared", new { chatId });
    }

    public override async Task OnConnectedAsync()
    {
        int userId = GetUserId();
        bool becameOnline = _presence.Connect(userId, Context.ConnectionId);
        if (becameOnline)
            await Clients.All.SendAsync("PresenceChanged", new { userId, isOnline = true, lastSeenAtUtc = (DateTime?)null });
        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        int userId = GetUserId();
        bool becameOffline = _presence.Disconnect(userId, Context.ConnectionId);
        if (becameOffline)
        {
            var user = await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);
            if (user != null)
            {
                user.LastSeenAtUtc = DateTime.UtcNow;
                await _db.SaveChangesAsync();
            }
            await Clients.All.SendAsync("PresenceChanged", new { userId, isOnline = false, lastSeenAtUtc = user?.LastSeenAtUtc });
        }
        await base.OnDisconnectedAsync(exception);
    }

    private async Task BroadcastStatus(int messageId, int chatId)
    {
        var receipts = await _db.MessageReceipts
            .Where(r => r.MessageId == messageId)
            .ToListAsync();

        await Clients.Group($"chat-{chatId}")
            .SendAsync("MessageStatusUpdated", new
            {
                MessageId = messageId,
                ChatId = chatId,
                DeliveredCount = receipts.Count(
                    r => r.DeliveredAtUtc != null),
                ReadCount = receipts.Count(
                    r => r.ReadAtUtc != null),
                RecipientCount = receipts.Count
            });
    }

    private int GetUserId()
    {
        string? value = Context.User?
            .FindFirst(ClaimTypes.NameIdentifier)?.Value;

        if (!int.TryParse(value, out int userId))
            throw new HubException("Пользователь не авторизован.");

        return userId;
    }

}
