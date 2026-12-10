namespace ConnectChat.Models;

public enum ChatType
{
    Group = 0,
    Private = 1
}

public class Chat
{
    public int Id { get; set; }

    public string? Name { get; set; }

    public ChatType Type { get; set; } = ChatType.Group;

    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;

    public ICollection<ChatParticipant> Participants { get; set; }
        = new List<ChatParticipant>();

    public ICollection<Message> Messages { get; set; }
        = new List<Message>();
}
