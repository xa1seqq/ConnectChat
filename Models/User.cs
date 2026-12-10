
using System.ComponentModel.DataAnnotations;

namespace ConnectChat.Models;

public class User
{
    public int Id { get; set; }

    [Required]
    [MaxLength(30)]
    public string Username { get; set; } = string.Empty;

    [Required]
    public string PasswordHash { get; set; } = string.Empty;

    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;

    public DateTime? LastSeenAtUtc { get; set; }

    [MaxLength(300)]
    public string? StatusMessage { get; set; }

    [MaxLength(500)]
    public string? ProfileImagePath { get; set; }

    public ICollection<ChatParticipant> ChatParticipants { get; set; }
        = new List<ChatParticipant>();

    public ICollection<Message> SentMessages { get; set; }
        = new List<Message>();

    public ICollection<MessageReceipt> MessageReceipts { get; set; }
        = new List<MessageReceipt>();
}
