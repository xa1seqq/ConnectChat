using System.Collections.Concurrent;

namespace ConnectChat.Services;

/// <summary>Tracks active SignalR connections per user. Supports multiple tabs/devices.</summary>
public sealed class PresenceTracker
{
    private readonly ConcurrentDictionary<int, ConcurrentDictionary<string, byte>> _connections = new();
    public bool Connect(int userId, string connectionId)
    {
        var connections = _connections.GetOrAdd(userId, _ => new ConcurrentDictionary<string, byte>());
        bool wasOffline = connections.IsEmpty;
        connections.TryAdd(connectionId, 0);
        return wasOffline;
    }
    public bool Disconnect(int userId, string connectionId)
    {
        if (!_connections.TryGetValue(userId, out var connections)) return false;
        connections.TryRemove(connectionId, out _);
        if (!connections.IsEmpty) return false;
        _connections.TryRemove(userId, out _);
        return true;
    }
    public bool IsOnline(int userId) => _connections.TryGetValue(userId, out var connections) && !connections.IsEmpty;
}
