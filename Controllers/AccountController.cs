
using System.Security.Claims;
using ConnectChat.Data;
using ConnectChat.Models;
using ConnectChat.ViewModels;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace ConnectChat.Controllers;

public class AccountController : Controller
{
    private readonly AppDbContext _db;
    private readonly IPasswordHasher<User> _passwordHasher;

    public AccountController(
        AppDbContext db,
        IPasswordHasher<User> passwordHasher)
    {
        _db = db;
        _passwordHasher = passwordHasher;
    }

    // Страница регистрации
    [HttpGet]
    [AllowAnonymous]
    public IActionResult Register()
    {
        return View();
    }

    // Регистрация нового пользователя
    [HttpPost]
    [AllowAnonymous]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> Register(RegisterViewModel model)
    {
        if (!ModelState.IsValid)
            return View(model);

        string username = model.Username.Trim();

        if (string.IsNullOrWhiteSpace(username))
        {
            ModelState.AddModelError(
                nameof(model.Username),
                "Введите имя пользователя"
            );

            return View(model);
        }

        // Проверяем уникальность имени
        bool exists = await _db.Users.AnyAsync(
            u => u.Username.ToLower() == username.ToLower()
        );

        if (exists)
        {
            ModelState.AddModelError(
                nameof(model.Username),
                "Такое имя пользователя уже занято"
            );

            return View(model);
        }

        // Создаём пользователя
        var user = new User
        {
            Username = username,
            CreatedAtUtc = DateTime.UtcNow
        };

        // Хешируем пароль
        user.PasswordHash = _passwordHasher.HashPassword(
            user,
            model.Password
        );

        _db.Users.Add(user);

        await _db.SaveChangesAsync();

        // Находим общий чат
        var generalChat = await _db.Chats.FirstOrDefaultAsync(
            c => c.Name == "Общий чат" &&
                 c.Type == ChatType.Group
        );

        // Создаём общий чат, если его нет
        if (generalChat == null)
        {
            generalChat = new Chat
            {
                Name = "Общий чат",
                Type = ChatType.Group,
                CreatedAtUtc = DateTime.UtcNow
            };

            _db.Chats.Add(generalChat);

            await _db.SaveChangesAsync();
        }

        // Добавляем пользователя в общий чат
        bool alreadyParticipant = await _db.ChatParticipants.AnyAsync(
            p => p.ChatId == generalChat.Id &&
                 p.UserId == user.Id
        );

        if (!alreadyParticipant)
        {
            _db.ChatParticipants.Add(new ChatParticipant
            {
                ChatId = generalChat.Id,
                UserId = user.Id,
                JoinedAtUtc = DateTime.UtcNow
            });

            await _db.SaveChangesAsync();
        }

        // Выполняем вход после регистрации
        await SignInUserAsync(user);

        return RedirectToAction("Index", "Home");
    }

    // Страница входа
    [HttpGet]
    [AllowAnonymous]
    public IActionResult Login()
    {
        return View();
    }

    // Авторизация пользователя
    [HttpPost]
    [AllowAnonymous]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> Login(LoginViewModel model)
    {
        if (!ModelState.IsValid)
            return View(model);

        string username = model.Username.Trim().ToLower();

        var user = await _db.Users.FirstOrDefaultAsync(
            u => u.Username.ToLower() == username
        );

        if (user == null)
        {
            ModelState.AddModelError(
                string.Empty,
                "Неверное имя пользователя или пароль"
            );

            return View(model);
        }

        // Проверяем пароль
        var result = _passwordHasher.VerifyHashedPassword(
            user,
            user.PasswordHash,
            model.Password
        );

        if (result == PasswordVerificationResult.Failed)
        {
            ModelState.AddModelError(
                string.Empty,
                "Неверное имя пользователя или пароль"
            );

            return View(model);
        }

        // Обновляем хеш при необходимости
        if (result == PasswordVerificationResult.SuccessRehashNeeded)
        {
            user.PasswordHash = _passwordHasher.HashPassword(
                user,
                model.Password
            );

            await _db.SaveChangesAsync();
        }

        await SignInUserAsync(user);

        return RedirectToAction("Index", "Home");
    }

    // Профиль авторизованного пользователя
    [HttpGet]
    [Authorize]
    public IActionResult Profile()
    {
        return View();
    }

    // Выход из аккаунта
    [HttpPost]
    [Authorize]
    [ValidateAntiForgeryToken]
    public async Task<IActionResult> Logout()
    {
        await HttpContext.SignOutAsync(
            CookieAuthenticationDefaults.AuthenticationScheme
        );

        return RedirectToAction(nameof(Login));
    }

    // Создание авторизационной Cookie
    private async Task SignInUserAsync(User user)
    {
        var claims = new List<Claim>
        {
            new Claim(
                ClaimTypes.NameIdentifier,
                user.Id.ToString()
            ),

            new Claim(
                ClaimTypes.Name,
                user.Username
            )
        };

        var identity = new ClaimsIdentity(
            claims,
            CookieAuthenticationDefaults.AuthenticationScheme
        );

        var principal = new ClaimsPrincipal(identity);

        await HttpContext.SignInAsync(
            CookieAuthenticationDefaults.AuthenticationScheme,
            principal
        );
    }
}
