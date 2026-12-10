using ConnectChat.Data;
using ConnectChat.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Security.Claims;

namespace ConnectChat.Controllers;

[Authorize]
[ApiController]
[Route("api/private-chats")]
public class PrivateChatsController : ControllerBase
{
    private readonly AppDbContext _db;

    public PrivateChatsController(AppDbContext db)
    {
        _db = db;
    }

    [HttpPost("{userId}")]
    public async Task<IActionResult> CreateOrOpen(int userId)
    {
        var currentUserId = int.Parse(
            User.FindFirstValue(ClaimTypes.NameIdentifier)!
        );

        if (currentUserId == userId)
            return BadRequest("Нельзя создать чат с самим собой");

        var targetUser = await _db.Users
            .FirstOrDefaultAsync(u => u.Id == userId);

        if (targetUser == null)
            return NotFound("Пользователь не найден");

        // Ищем существующий личный чат между двумя пользователями
        var existingChat = await _db.Chats
            .Where(c => c.Type == ChatType.Private)
            .Where(c => c.Participants.Any(p => p.UserId == currentUserId))
            .Where(c => c.Participants.Any(p => p.UserId == userId))
            .Where(c => c.Participants.Count == 2)
            .Select(c => new
            {
                c.Id,
                c.Type,
                c.CreatedAtUtc
            })
            .FirstOrDefaultAsync();

        if (existingChat != null)
            return Ok(existingChat);

        // Создаём новый личный чат
        var chat = new Chat
        {
            Type = ChatType.Private,
            CreatedAtUtc = DateTime.UtcNow
        };

        chat.Participants.Add(new ChatParticipant
        {
            UserId = currentUserId
        });

        chat.Participants.Add(new ChatParticipant
        {
            UserId = userId
        });

        _db.Chats.Add(chat);
        await _db.SaveChangesAsync();

        return Ok(new
        {
            chat.Id,
            chat.Type,
            chat.CreatedAtUtc
        });
    }
}
