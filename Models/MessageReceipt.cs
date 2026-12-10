namespace ConnectChat.Models;

public class MessageReceipt
{
    public int Id { get; set; }

    public int MessageId { get; set; }

    public int UserId { get; set; }

    public DateTime? DeliveredAtUtc { get; set; }

    public DateTime? ReadAtUtc { get; set; }

    public Message Message { get; set; } = null!;

    public User User { get; set; } = null!;
}
