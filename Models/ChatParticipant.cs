namespace ConnectChat.Models;

public class ChatParticipant
{
    public int ChatId { get; set; }

    public int UserId { get; set; }

    public DateTime JoinedAtUtc { get; set; } = DateTime.UtcNow;

    public Chat Chat { get; set; } = null!;

    public User User { get; set; } = null!;
}
