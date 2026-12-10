using ConnectChat.Data;
using ConnectChat.Hubs;
using ConnectChat.Models;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

// Render provides the listening port through the PORT environment variable.
var renderPort = Environment.GetEnvironmentVariable("PORT");
if (!string.IsNullOrWhiteSpace(renderPort))
{
    builder.WebHost.UseUrls($"http://0.0.0.0:{renderPort}");
}

builder.Services.AddControllersWithViews();
builder.Services.AddSignalR();
builder.Services.AddSingleton<ConnectChat.Services.PresenceTracker>();

var dataDirectory = Environment.GetEnvironmentVariable("CONNECTCHAT_DATA_DIR")
    ?? builder.Environment.ContentRootPath;
Directory.CreateDirectory(dataDirectory);
Directory.CreateDirectory(Path.Combine(dataDirectory, "uploads"));
Directory.CreateDirectory(Path.Combine(dataDirectory, "avatars"));
var defaultConnection = $"Data Source={Path.Combine(dataDirectory, "ConnectChat.db")}";
var connectionString = builder.Configuration.GetConnectionString("DefaultConnection") ?? defaultConnection;

builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseSqlite(connectionString)
);

builder.Services.AddScoped<
    IPasswordHasher<User>,
    PasswordHasher<User>
>();

builder.Services.AddAuthentication(
    CookieAuthenticationDefaults.AuthenticationScheme
)
.AddCookie(options =>
{
    options.LoginPath = "/Account/Login";
    options.AccessDeniedPath = "/Account/Login";

    options.Cookie.Name = "ConnectChat.Auth";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Lax;
    options.Cookie.SecurePolicy = builder.Environment.IsDevelopment()
        ? CookieSecurePolicy.SameAsRequest
        : CookieSecurePolicy.Always;

    options.ExpireTimeSpan = TimeSpan.FromDays(7);
    options.SlidingExpiration = true;
});

var app = builder.Build();

// Middleware
app.UseStaticFiles();
app.UseRouting();
app.UseAuthentication();
app.UseAuthorization();

// SignalR
app.MapHub<ChatHub>("/hubs/chat");
app.MapGet("/health", () => Results.Ok(new { status = "ok" }));

// API-контроллеры
app.MapControllers();

// MVC-маршруты
app.MapControllerRoute(
    name: "account",
    pattern: "Account/{action=Login}/{id?}",
    defaults: new { controller = "Account" }
);

app.MapControllerRoute(
    name: "default",
    pattern: "{controller=Home}/{action=Index}/{id?}"
);

// Создание общего чата и добавление пользователей
await using (var scope = app.Services.CreateAsyncScope())
{
    var db = scope.ServiceProvider
        .GetRequiredService<AppDbContext>();

    await db.Database.MigrateAsync();

    var generalChat = await db.Chats.FirstOrDefaultAsync(
        c => c.Name == "Общий чат" &&
             c.Type == ChatType.Group
    );

    if (generalChat == null)
    {
        generalChat = new Chat
        {
            Name = "Общий чат",
            Type = ChatType.Group,
            CreatedAtUtc = DateTime.UtcNow
        };

        db.Chats.Add(generalChat);
        await db.SaveChangesAsync();
    }

    var users = await db.Users
        .Select(u => u.Id)
        .ToListAsync();

    var existingParticipants = await db.ChatParticipants
        .Where(p => p.ChatId == generalChat.Id)
        .Select(p => p.UserId)
        .ToListAsync();

    foreach (var userId in users)
    {
        if (!existingParticipants.Contains(userId))
        {
            db.ChatParticipants.Add(new ChatParticipant
            {
                ChatId = generalChat.Id,
                UserId = userId
            });
        }
    }

    await db.SaveChangesAsync();
}

app.Run();
