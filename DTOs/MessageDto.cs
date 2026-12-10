
namespace ConnectChat.DTOs;

public class MessageDto
{
    public int Id { get; set; }

    public int ChatId { get; set; }

    public int SenderId { get; set; }

    public string SenderName { get; set; } = string.Empty;

    public string Text { get; set; } = string.Empty;

    public DateTime SentAtUtc { get; set; }

    public bool IsEdited { get; set; }

    public int? ReplyToMessageId { get; set; }

    public string? ReplyToText { get; set; }

    public string? ReplyToSenderName { get; set; }

    public int DeliveredCount { get; set; }

    public int ReadCount { get; set; }

    public int RecipientCount { get; set; }

    public List<AttachmentDto> Attachments { get; set; } = new();
}

public class AttachmentDto
{
    public int Id { get; set; }

    public string OriginalFileName { get; set; } = string.Empty;

    public string ContentType { get; set; } = string.Empty;

    public long SizeBytes { get; set; }

    public string Type { get; set; } = string.Empty;
}
