import { useId, useRef, useState } from "react";
import { Bell, CalendarDays, ChevronDown } from "lucide-react";

const dateLabel = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const reminderLabel = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function dayString(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0")).join("-");
}

export function localDay(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return dayString(date);
}

export function reminderInput(value) {
  if (!value) return "";
  const date = new Date(value);
  const time = [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
  return dayString(date) + "T" + time;
}

export function formatDueDate(value) {
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) ? dateLabel.format(date) : "Check date";
}

export function formatReminder(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? reminderLabel.format(date) : "Check date and time";
}

export function reminderISOString(value) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || reminderInput(date) !== value) throw new Error("Choose a valid local reminder date and time.");
  if (date.getTime() <= Date.now()) throw new Error("Choose a reminder time in the future.");
  return date.toISOString();
}

export default function FollowUpSchedule({ dueOn, remindAt, onDueChange, onReminderChange, disabled }) {
  const [expanded, setExpanded] = useState(null);

  return (
    <div className="mt-3 grid gap-1.5">
      <ScheduleField kind="due" value={dueOn} onChange={onDueChange} disabled={disabled}
        expanded={expanded === "due"} onExpand={() => setExpanded(expanded === "due" ? null : "due")}
        onSelect={() => setExpanded(null)} />
      <ScheduleField kind="reminder" value={remindAt} onChange={onReminderChange} disabled={disabled}
        expanded={expanded === "reminder"} onExpand={() => setExpanded(expanded === "reminder" ? null : "reminder")}
        onSelect={() => setExpanded(null)} />
    </div>
  );
}

function ScheduleField({ kind, value, onChange, disabled, expanded, onExpand, onSelect }) {
  const panelId = useId();
  const trigger = useRef(null);
  const [custom, setCustom] = useState(false);
  const isReminder = kind === "reminder";
  const label = isReminder ? "Reminder" : "Due date";
  const Icon = isReminder ? Bell : CalendarDays;
  const [day, time] = value.split("T");
  const options = isReminder
    ? [["In 1 hour", () => reminderInput(Date.now() + 60 * 60 * 1000)], ["Tomorrow at 9 am", () => localDay(1) + "T09:00"]]
    : [["Today", () => localDay()], ["Tomorrow", () => localDay(1)], ["In 1 week", () => localDay(7)]];

  function select(next) {
    onChange(next);
    setCustom(false);
    onSelect();
    trigger.current?.focus();
  }

  return (
    <div className="rounded-lg border border-line bg-shell">
      <button ref={trigger} type="button" disabled={disabled} onClick={onExpand} aria-expanded={expanded} aria-controls={expanded ? panelId : undefined}
        className="flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-hover">
        <Icon size={15} className="shrink-0 text-muted" aria-hidden="true" />
        <span className="min-w-0 flex-1 font-medium text-ink">{label}</span>
        <span className="text-right text-xs text-muted">{value ? (isReminder ? formatReminder(value) : formatDueDate(value)) : "None"}</span>
        <ChevronDown size={14} className="shrink-0 text-muted" aria-hidden="true" />
      </button>
      {expanded && (
        <div id={panelId} className="grid gap-2.5 border-t border-line p-2.5">
          <div role="group" aria-label={label + " options"} className="flex flex-wrap gap-1.5">
            {options.map(([text, getValue]) => (
              <button key={text} type="button" className="schedule-option" disabled={disabled}
                onClick={() => select(getValue())}>{text}</button>
            ))}
            <button type="button" className="schedule-option" disabled={disabled} aria-pressed={custom}
              onClick={() => setCustom(!custom)}>{isReminder ? "Custom time" : "Choose date"}</button>
            {value && <button type="button" className="schedule-option" disabled={disabled}
              onClick={() => select("")}>{isReminder ? "Remove reminder" : "Clear due date"}</button>}
          </div>
          {custom && (
            <div className={isReminder ? "schedule-custom-fields" : ""}>
              <label className="grid min-w-0 gap-1 text-xs text-muted">
                {isReminder ? "Reminder date" : "Custom due date"}
                <input type="date" className="field min-w-0 px-2 py-1.5" value={day} disabled={disabled}
                  max="9999-12-31" min={isReminder && (!day || day >= localDay()) ? localDay() : undefined}
                  onChange={(event) => {
                    const next = event.target.value;
                    onChange(next && isReminder ? next + "T" + (time || "09:00") : next);
                  }} />
              </label>
              {isReminder && (
                <label className="grid min-w-0 gap-1 text-xs text-muted">
                  Local time
                  <input type="time" className="field min-w-0 px-2 py-1.5" value={time ?? ""} disabled={disabled}
                    onChange={(event) => {
                      const next = event.target.value;
                      onChange(next ? (day || localDay(1)) + "T" + next : "");
                    }} />
                </label>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
