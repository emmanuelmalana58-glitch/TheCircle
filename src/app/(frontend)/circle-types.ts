export type RecordID = string | number
export type Media = { id: RecordID; url?: string; alt?: string; mimeType?: string }
export type Person = { id: RecordID; role?: string; name: string; username: string; avatar?: Media; birthday: string; bio?: string; typingAt?: string }
export type Memory = { id: RecordID; description: string; date: string; file?: Media; author?: Person; createdAt?: string; reactions?: number }
