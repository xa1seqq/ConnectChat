
using System.Security.Claims;
using ConnectChat.Data;
using ConnectChat.DTOs;
using ConnectChat.Hubs;
using ConnectChat.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace ConnectChat.Controllers;

[ApiController]
[Authorize]
[Route("api/attachments")]
public class AttachmentsController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly IWebHostEnvironment _environment;
    private readonly IHubContext<ChatHub> _hub;

    private const long MaxFileSize = 20 * 1024 * 1024;

    private static readonly string[] AllowedExtensions =
    {
        ".jpg", ".jpeg", ".png", ".gif", ".webp",
        ".pdf", ".txt", ".doc", ".docx",
        ".xls", ".xlsx", ".zip",
        ".webm", ".ogg", ".mp3", ".wav", ".m4a", ".aac"
    };

    private static readonly string[] ImageExtensions =
    {
        ".jpg", ".jpeg", ".png", ".gif", ".webp"
    };

    private static readonly string[] VoiceExtensions =
    {
        ".webm", ".ogg", ".mp3", ".wav", ".m4a", ".aac"
    };

    public AttachmentsController(
        AppDbContext db,
        IWebHostEnvironment environment,
        IHubContext<ChatHub> hub)
    {
        _db = db;
        _environment = environment;
        _hub = hub;
    }

    [HttpPost("{chatId}")]
    [RequestSizeLimit(21 * 1024 * 1024)]
    public async Task<IActionResult> Upload(
        int chatId,
        [FromForm] IFormFile file)
    {
        if (file == null || file.Length == 0)
            return BadRequest("Файл не выбран.");

        if (file.Length > MaxFileSize)
            return BadRequest("Максимальный размер файла — 20 МБ.");

        int userId = int.Parse(
            User.FindFirstValue(ClaimTypes.NameIdentifier)!
        );

        bool isParticipant = await _db.ChatParticipants
            .AnyAsync(p => p.ChatId == chatId && p.UserId == userId);

        if (!isParticipant)
            return Forbid();

        string extension = Path.GetExtension(file.FileName)
            .ToLowerInvariant();

        if (!AllowedExtensions.Contains(extension))
            return BadRequest("Этот тип файла не поддерживается.");

        string storedFileName =
            Guid.NewGuid().ToString("N") + extension;

        string dataDirectory = Environment.GetEnvironmentVariable("CONNECTCHAT_DATA_DIR") ?? _environment.ContentRootPath;
        string folder = Path.Combine(dataDirectory, "uploads");

        Directory.CreateDirectory(folder);

        string filePath = Path.Combine(folder, storedFileName);

        try
        {
            await using (var stream = new FileStream(
                filePath,
                FileMode.CreateNew))
            {
                await file.CopyToAsync(stream);
            }

            AttachmentType attachmentType =
                ImageExtensions.Contains(extension)
                    ? AttachmentType.Image
                    : VoiceExtensions.Contains(extension)
                        ? AttachmentType.Voice
                        : AttachmentType.File;

            var message = new Message
            {
                ChatId = chatId,
                SenderId = userId,
                Text = null,
                SentAtUtc = DateTime.UtcNow
            };

            var recipientIds = await _db.ChatParticipants
                .Where(p => p.ChatId == chatId && p.UserId != userId)
                .Select(p => p.UserId)
                .ToListAsync();

            foreach (int recipientId in recipientIds)
            {
                message.Receipts.Add(new MessageReceipt
                {
                    UserId = recipientId
                });
            }

            var attachment = new Attachment
            {
                OriginalFileName = Path.GetFileName(file.FileName),
                StoredFileName = storedFileName,
                ContentType = string.IsNullOrWhiteSpace(file.ContentType)
                    ? "application/octet-stream"
                    : file.ContentType,
                SizeBytes = file.Length,
                Type = attachmentType,
                Message = message
            };

            _db.Messages.Add(message);
            _db.Attachments.Add(attachment);

            await _db.SaveChangesAsync();

            var result = new MessageDto
            {
                Id = message.Id,
                ChatId = chatId,
                SenderId = userId,
                SenderName = User.Identity?.Name ?? "Пользователь",
                Text = "",
                SentAtUtc = DateTime.SpecifyKind(message.SentAtUtc, DateTimeKind.Utc),
                RecipientCount = recipientIds.Count,

                Attachments = new List<AttachmentDto>
                {
                    new AttachmentDto
                    {
                        Id = attachment.Id,
                        OriginalFileName = attachment.OriginalFileName,
                        ContentType = attachment.ContentType,
                        SizeBytes = attachment.SizeBytes,
                        Type = attachment.Type.ToString()
                    }
                }
            };

            await _hub.Clients.Group($"chat-{chatId}")
                .SendAsync("ReceiveMessage", result);

            return Ok(result);
        }
        catch
        {
            if (System.IO.File.Exists(filePath))
                System.IO.File.Delete(filePath);

            throw;
        }
    }

    [HttpGet("{id}")]
    public async Task<IActionResult> Download(
        int id,
        bool inline = false)
    {
        int userId = int.Parse(
            User.FindFirstValue(ClaimTypes.NameIdentifier)!
        );

        var attachment = await _db.Attachments
            .Include(a => a.Message)
            .FirstOrDefaultAsync(a => a.Id == id);

        if (attachment == null)
            return NotFound();

        bool isParticipant = await _db.ChatParticipants
            .AnyAsync(p =>
                p.ChatId == attachment.Message.ChatId &&
                p.UserId == userId
            );

        if (!isParticipant)
            return Forbid();

        string dataDirectory = Environment.GetEnvironmentVariable("CONNECTCHAT_DATA_DIR") ?? _environment.ContentRootPath;
        string filePath = Path.Combine(dataDirectory, "uploads", attachment.StoredFileName);

        if (!System.IO.File.Exists(filePath))
            return NotFound();

        if (inline &&
            (attachment.Type == AttachmentType.Image ||
             attachment.Type == AttachmentType.Voice))
        {
            return PhysicalFile(
                filePath,
                attachment.ContentType
            );
        }

        return PhysicalFile(
            filePath,
            attachment.ContentType,
            attachment.OriginalFileName
        );
    }
}
