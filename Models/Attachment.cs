namespace ConnectChat.Models;

public enum AttachmentType
{
    File = 0,
    Image = 1,
    Voice = 2
}

public class Attachment
{
    public int Id { get; set; }

    public int MessageId { get; set; }

    public string OriginalFileName { get; set; } = string.Empty;

    public string StoredFileName { get; set; } = string.Empty;

    public string ContentType { get; set; } = string.Empty;

    public long SizeBytes { get; set; }

    public AttachmentType Type { get; set; }

    public DateTime UploadedAtUtc { get; set; } = DateTime.UtcNow;

    public Message Message { get; set; } = null!;
}
