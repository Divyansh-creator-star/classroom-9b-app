import React, { useState } from "react";
import ReactionBar from "./ReactionBar";
import { toggleEmojiReaction } from "../lib/reactions";

const INITIAL_ITEMS = [
  {
    id: "msg-1",
    type: "chat",
    author: "Rohan",
    text: "Did everyone upload their science notes for today?",
    reactions: { "👍": ["stu-2"] },
  },
  {
    id: "work-1",
    type: "work",
    author: "Ananya",
    title: "Maths Worksheet - Chapter 4",
    text: "Submitted photo of solved exercises.",
    reactions: { "❤️": ["stu-1"] },
  },
];

export default function ReactionExampleFeed({ currentUserId = "stu-1" }) {
  const [items, setItems] = useState(INITIAL_ITEMS);

  function handleToggleReaction(itemId, emoji) {
    setItems((prevItems) =>
      prevItems.map((item) => {
        if (item.id !== itemId) return item;
        return {
          ...item,
          reactions: toggleEmojiReaction(item.reactions, emoji, currentUserId),
        };
      }),
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {items.map((item) => (
        <div
          key={item.id}
          style={{
            padding: 12,
            borderRadius: 12,
            background: "#0f172a",
            color: "#f8fafc",
            border: "1px solid rgba(148, 163, 184, 0.22)",
          }}
        >
          <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 4 }}>
            {item.type === "work" ? "SENT WORK" : "CHAT"} · {item.author}
          </div>
          {item.title && (
            <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>
              {item.title}
            </div>
          )}
          <div style={{ fontSize: 14 }}>{item.text}</div>

          <ReactionBar
            reactions={item.reactions}
            currentUserId={currentUserId}
            onToggleReaction={(emoji) => handleToggleReaction(item.id, emoji)}
          />
        </div>
      ))}
    </div>
  );
}
