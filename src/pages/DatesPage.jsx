import React from "react";
import { Icon } from "../components/Icon";
import { DEFAULT_HOLIDAYS } from "../data/seed";

export function DatesPage({ profile, holidays = DEFAULT_HOLIDAYS }) {
  const now = new Date();

  const nextDate = (month, day) => {
    const date = new Date(now.getFullYear(), month, day);

    if (date < new Date(now.getFullYear(), now.getMonth(), now.getDate())) {
      date.setFullYear(date.getFullYear() + 1);
    }

    return date;
  };

  const events = holidays.map((item) => ({
    ...item,
    date: nextDate(item.month, item.day),
    kind: "holiday",
  }));

  if (profile?.birthday) {
    const [, month, day] = profile.birthday.split("-").map(Number);

    if (month && day) {
      events.push({
        title: `${profile.name || "Your"} birthday`,
        note: "Your birthday · private on this device",
        date: nextDate(month - 1, day),
        kind: "birthday",
      });
    }
  }

  events.sort((a, b) => a.date - b.date);

  return (
    <>
      <div className="calendar-privacy">
        <Icon name="spark" size={18} />
        <span>
          Only your saved birthday appears here. Classmates’ dates aren’t shared
          in this local preview.
        </span>
      </div>

      <div className="dates-list">
        {events.map((event) => (
          <article
            className="date-card"
            key={`${event.title}-${event.date.getFullYear()}`}
          >
            <div className={`date-badge ${event.kind}`}>
              <strong>
                {event.date.toLocaleDateString("en-IN", {
                  day: "2-digit",
                })}
              </strong>

              <span>
                {event.date.toLocaleDateString("en-IN", {
                  month: "short",
                })}
              </span>
            </div>

            <div className="date-info">
              <strong>{event.title}</strong>
              <span>{event.note}</span>
            </div>

            <time>
              {event.date.toLocaleDateString("en-IN", {
                weekday: "short",
                year: "numeric",
              })}
            </time>
          </article>
        ))}
      </div>

      <p className="holiday-disclaimer">
        Holiday dates shown are commonly observed national dates. School
        holidays and regional celebrations vary; please check your school notice
        for confirmed dates.
      </p>
    </>
  );
}
