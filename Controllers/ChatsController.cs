using ConnectChat.Data;
using ConnectChat.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Security.Claims;

namespace ConnectChat.Controllers;

[ApiController]
[Authorize]
[Route("api/chats")]
public class ChatsController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly PresenceTracker _presence;

    public ChatsController(AppDbContext db, PresenceTracker presence)
    {
        _db = db;
        _presence = presence;
    }

    // Получить список чатов
    [HttpGet]
    public async Task<IActionResult> GetChats()
    {
        var userId = int.Parse(
            User.FindFirstValue(ClaimTypes.NameIdentifier)!
        );

        var chats = await _db.Chats
            .Where(c => c.Participants.Any(p => p.UserId == userId))
            .Select(c => new
            {
                c.Id,
                Name = c.Type == Models.ChatType.Private
                    ? c.Participants.Where(p => p.UserId != userId).Select(p => p.User.Username).FirstOrDefault()
                    : c.Name,
                Type = c.Type.ToString(),
                c.CreatedAtUtc,
                ParticipantCount = c.Participants.Count,
                OtherUserId = c.Type == Models.ChatType.Private
                    ? c.Participants.Where(p => p.UserId != userId).Select(p => (int?)p.UserId).FirstOrDefault()
                    : null,
                OtherUserAvatar = c.Type == Models.ChatType.Private
                    ? c.Participants.Where(p => p.UserId != userId).Select(p => p.User.ProfileImagePath).FirstOrDefault()
                    : null,
                OtherUserStatus = c.Type == Models.ChatType.Private
                    ? c.Participants.Where(p => p.UserId != userId).Select(p => p.User.StatusMessage).FirstOrDefault()
                    : null,
                OtherUserLastSeen = c.Type == Models.ChatType.Private
                    ? c.Participants.Where(p => p.UserId != userId).Select(p => p.User.LastSeenAtUtc).FirstOrDefault()
                    : null
            })
            .ToListAsync();
        var result = chats.Select(c => new
        {
            c.Id,
            c.Name,
            c.Type,
            c.CreatedAtUtc,
            c.ParticipantCount,
            c.OtherUserId,
            c.OtherUserAvatar,
            c.OtherUserStatus,
            OtherUserLastSeen = c.OtherUserLastSeen.HasValue
                ? DateTime.SpecifyKind(c.OtherUserLastSeen.Value, DateTimeKind.Utc)
                : (DateTime?)null,
            IsOnline = c.OtherUserId.HasValue && _presence.IsOnline(c.OtherUserId.Value)
        });

        return Ok(result);
    }

    // Получить сообщения чата
    [HttpGet("{chatId}/messages")]
    public async Task<IActionResult> GetMessages(int chatId)
    {
        var userId = int.Parse(
            User.FindFirstValue(ClaimTypes.NameIdentifier)!
        );

        var isParticipant = await _db.ChatParticipants
            .AnyAsync(p => p.ChatId == chatId && p.UserId == userId);

        if (!isParticipant)
            return Forbid();

        var messages = await _db.Messages
            .Where(m => m.ChatId == chatId)
            .OrderByDescending(m => m.SentAtUtc)
            .Take(50)
            .OrderBy(m => m.SentAtUtc)
            .Select(m => new
{
    m.Id,
    m.ChatId,
    m.SenderId,
    SenderName = m.Sender.Username,
    m.Text,
    m.SentAtUtc,
    m.IsEdited,
    m.ReplyToMessageId,
    ReplyToText = _db.Messages.Where(r => r.Id == m.ReplyToMessageId).Select(r => r.Text).FirstOrDefault(),
    ReplyToSenderName = _db.Messages.Where(r => r.Id == m.ReplyToMessageId).Select(r => r.Sender.Username).FirstOrDefault(),
    Attachments = m.Attachments.Select(a => new
    {
        a.Id,
        a.OriginalFileName,
        a.ContentType,
        a.SizeBytes,
        Type = a.Type.ToString()
    }).ToList()
})
            .ToListAsync();

        return Ok(messages);
    }
}
