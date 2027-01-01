export const SUBJECTS = [
  "All subjects",
  "Mathematics",
  "Science",
  "English",
  "Social Studies",
  "Hindi",
  "Computer",
];

export const DEFAULT_HOLIDAYS = [
  { month: 0, day: 26, title: "Republic Day", note: "National holiday" },
  { month: 7, day: 15, title: "Independence Day", note: "National holiday" },
  { month: 9, day: 2, title: "Gandhi Jayanti", note: "National holiday" },
  { month: 11, day: 25, title: "Christmas Day", note: "Holiday" },
];

export const SEED_POSTS = [
  {
    id: "demo-1",
    type: "work",
    subject: "Mathematics",
    title: "Exercise 4.2 — Q3 to Q8",
    body: "Finished the questions on linear equations. For Q6, I used the balancing method from today’s lesson.",
    name: "Aarav S.",
    roll: 11,
    time: Date.now() - 1000 * 60 * 28,
    files: [],
    replies: [],
    reactions: {},
  },
  {
    id: "demo-2",
    type: "work",
    subject: "Science",
    title: "Notes: The Cell",
    body: "Labelled the plant cell diagram and wrote the functions of the main parts in my notebook.",
    name: "Diya M.",
    roll: 12,
    time: Date.now() - 1000 * 60 * 95,
    files: [],
    replies: [],
    reactions: {},
  },
  {
    id: "demo-3",
    type: "doubt",
    subject: "Mathematics",
    title: "Can someone explain Q6?",
    body: "I’m not sure why we change the sign when moving a number to the other side. Could someone explain it step by step?",
    name: "Kabir R.",
    roll: 8,
    time: Date.now() - 1000 * 60 * 140,
    replies: [],
    reactions: {},
  },
];
