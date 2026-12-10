
namespace ConnectChat.Models;

public class Message
{
    public int Id { get; set; }

    public int ChatId { get; set; }

    public int SenderId { get; set; }

    public string? Text { get; set; }

    public int? ReplyToMessageId { get; set; }

    public bool IsEdited { get; set; }

    public DateTime SentAtUtc { get; set; } = DateTime.UtcNow;

    public Chat Chat { get; set; } = null!;

    public User Sender { get; set; } = null!;

    public ICollection<Attachment> Attachments { get; set; }
        = new List<Attachment>();

    public ICollection<MessageReceipt> Receipts { get; set; }
        = new List<MessageReceipt>();
}
