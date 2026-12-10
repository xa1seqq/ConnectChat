PRAGMA foreign_keys = OFF;

DELETE FROM "Attachments";
DELETE FROM "Messages";
DELETE FROM "ChatParticipants";
DELETE FROM "Chats";
DELETE FROM "Users";

DELETE FROM sqlite_sequence
WHERE name IN ('Attachments', 'Messages', 'Chats', 'Users');

PRAGMA foreign_keys = ON;
