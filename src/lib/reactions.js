export function toggleEmojiReaction(
  currentReactions = {},
  emoji,
  userId = "current-user",
) {
  const cleanEmoji = String(emoji || "").trim();
  if (!cleanEmoji) {
    return currentReactions && typeof currentReactions === "object"
      ? { ...currentReactions }
      : {};
  }

  const next =
    currentReactions && typeof currentReactions === "object"
      ? { ...currentReactions }
      : {};
  const existing = Array.isArray(next[cleanEmoji]) ? [...next[cleanEmoji]] : [];
  const idx = existing.indexOf(userId);

  if (idx >= 0) {
    existing.splice(idx, 1);
  } else {
    existing.push(userId);
  }

  if (existing.length === 0) {
    delete next[cleanEmoji];
  } else {
    next[cleanEmoji] = existing;
  }

  return next;
}

export function getReactionCount(reactions = {}, emoji) {
  const value = reactions?.[emoji];
  if (Array.isArray(value)) return value.length;
  return Number(value || 0);
}

export function hasUserReacted(reactions = {}, emoji, userId = "current-user") {
  const value = reactions?.[emoji];
  return Array.isArray(value) && value.includes(userId);
}
