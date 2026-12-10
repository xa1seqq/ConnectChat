using ConnectChat.Data;
using ConnectChat.Services;
using ConnectChat.Hubs;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace ConnectChat.Controllers;

[Authorize]
[ApiController]
[Route("api/users")]
public class UsersController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly IWebHostEnvironment _environment;
    private readonly PresenceTracker _presence;
    private readonly IHubContext<ChatHub> _hub;

    public UsersController(AppDbContext db, IWebHostEnvironment environment, PresenceTracker presence, IHubContext<ChatHub> hub)
    {
        _db = db;
        _environment = environment;
        _presence = presence;
        _hub = hub;
    }

    [HttpGet]
    public async Task<IActionResult> GetUsers()
    {
        int currentUserId = GetUserId();
        var users = await _db.Users.Where(u => u.Id != currentUserId)
            .OrderBy(u => u.Username)
            .Select(u => new { u.Id, Username = u.Username, u.ProfileImagePath, u.StatusMessage, u.LastSeenAtUtc })
            .ToListAsync();
        return Ok(users.Select(u => new
        {
            u.Id,
            u.Username,
            u.ProfileImagePath,
            u.StatusMessage,
            LastSeenAtUtc = u.LastSeenAtUtc.HasValue
                ? DateTime.SpecifyKind(u.LastSeenAtUtc.Value, DateTimeKind.Utc)
                : (DateTime?)null,
            IsOnline = _presence.IsOnline(u.Id)
        }));
    }

    [HttpGet("me")]
    public async Task<IActionResult> GetMe()
    {
        int id = GetUserId();
        var user = await _db.Users.Where(u => u.Id == id)
            .Select(u => new { u.Id, u.Username, u.ProfileImagePath, u.StatusMessage, u.CreatedAtUtc, u.LastSeenAtUtc })
            .FirstOrDefaultAsync();
        if (user == null) return NotFound();
        return Ok(new
        {
            user.Id,
            user.Username,
            user.ProfileImagePath,
            user.StatusMessage,
            user.CreatedAtUtc,
            LastSeenAtUtc = user.LastSeenAtUtc.HasValue
                ? DateTime.SpecifyKind(user.LastSeenAtUtc.Value, DateTimeKind.Utc)
                : (DateTime?)null
        });
    }

    [HttpPut("me")]
    public async Task<IActionResult> UpdateMe([FromBody] UpdateProfileRequest request)
    {
        int id = GetUserId();
        string username = (request.Username ?? string.Empty).Trim();
        string status = (request.StatusMessage ?? string.Empty).Trim();
        if (username.Length is < 3 or > 30) return BadRequest("Имя должно содержать от 3 до 30 символов.");
        if (status.Length > 120) return BadRequest("Статус не должен превышать 120 символов.");
        bool taken = await _db.Users.AnyAsync(u => u.Id != id && u.Username.ToLower() == username.ToLower());
        if (taken) return Conflict("Это имя уже занято.");
        var user = await _db.Users.FindAsync(id);
        if (user == null) return NotFound();
        user.Username = username;
        user.StatusMessage = string.IsNullOrWhiteSpace(status) ? null : status;
        await _db.SaveChangesAsync();

        var claims = User.Claims.Where(c => c.Type != ClaimTypes.Name).ToList();
        claims.Add(new Claim(ClaimTypes.Name, username));
        var identity = new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme);
        await HttpContext.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme,
            new ClaimsPrincipal(identity), new AuthenticationProperties { IsPersistent = true, ExpiresUtc = DateTimeOffset.UtcNow.AddDays(7) });
        await _hub.Clients.All.SendAsync("ProfileUpdated", new { userId = id, username = user.Username, statusMessage = user.StatusMessage, profileImagePath = user.ProfileImagePath });
        return Ok(new { user.Id, user.Username, user.ProfileImagePath, user.StatusMessage });
    }

    [HttpPost("me/avatar")]
    [RequestSizeLimit(5 * 1024 * 1024)]
    public async Task<IActionResult> UploadAvatar([FromForm] IFormFile file)
    {
        if (file == null || file.Length == 0) return BadRequest("Выберите изображение.");
        if (file.Length > 5 * 1024 * 1024) return BadRequest("Максимальный размер аватара — 5 МБ.");
        string extension = Path.GetExtension(file.FileName).ToLowerInvariant();
        if (!new[] { ".jpg", ".jpeg", ".png", ".webp" }.Contains(extension)) return BadRequest("Поддерживаются JPG, PNG и WebP.");
        if (!await HasValidImageSignature(file, extension)) return BadRequest("Файл не похож на корректное изображение.");
        int id = GetUserId();
        var user = await _db.Users.FindAsync(id);
        if (user == null) return NotFound();
        string dataDirectory = Environment.GetEnvironmentVariable("CONNECTCHAT_DATA_DIR") ?? _environment.ContentRootPath;
        string folder = Path.Combine(dataDirectory, "avatars");
        Directory.CreateDirectory(folder);
        string fileName = $"{id}_{Guid.NewGuid():N}{extension}";
        await using (var stream = System.IO.File.Create(Path.Combine(folder, fileName))) await file.CopyToAsync(stream);
        string? oldPath = user.ProfileImagePath;
        user.ProfileImagePath = $"/api/users/avatar/{fileName}";
        await _db.SaveChangesAsync();
        await _hub.Clients.All.SendAsync("ProfileUpdated", new { userId = id, username = user.Username, statusMessage = user.StatusMessage, profileImagePath = user.ProfileImagePath });
        if (!string.IsNullOrWhiteSpace(oldPath) && oldPath.StartsWith("/api/users/avatar/"))
        {
            string oldFile = Path.Combine(dataDirectory, "avatars", Path.GetFileName(oldPath));
            if (System.IO.File.Exists(oldFile)) System.IO.File.Delete(oldFile);
        }
        return Ok(new { user.ProfileImagePath });
    }


    [HttpGet("avatar/{fileName}")]
    [AllowAnonymous]
    public IActionResult GetAvatar(string fileName)
    {
        fileName = Path.GetFileName(fileName);
        string extension = Path.GetExtension(fileName).ToLowerInvariant();
        string contentType = extension switch { ".png" => "image/png", ".webp" => "image/webp", ".jpg" or ".jpeg" => "image/jpeg", _ => "application/octet-stream" };
        if (contentType == "application/octet-stream") return NotFound();
        string dataDirectory = Environment.GetEnvironmentVariable("CONNECTCHAT_DATA_DIR") ?? _environment.ContentRootPath;
        string path = Path.Combine(dataDirectory, "avatars", fileName);
        return System.IO.File.Exists(path) ? PhysicalFile(path, contentType) : NotFound();
    }

    private static async Task<bool> HasValidImageSignature(IFormFile file, string extension)
    {
        byte[] header = new byte[12];
        await using var stream = file.OpenReadStream();
        int read = await stream.ReadAsync(header.AsMemory(0, header.Length));
        if (extension is ".jpg" or ".jpeg") return read >= 3 && header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF;
        if (extension == ".png") return read >= 8 && header.Take(8).SequenceEqual(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 });
        if (extension == ".webp") return read >= 12 && header[0] == 'R' && header[1] == 'I' && header[2] == 'F' && header[3] == 'F' && header[8] == 'W' && header[9] == 'E' && header[10] == 'B' && header[11] == 'P';
        return false;
    }

    private int GetUserId() => int.Parse(User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    public sealed class UpdateProfileRequest
    {
        public string? Username { get; set; }
        public string? StatusMessage { get; set; }
    }
}
