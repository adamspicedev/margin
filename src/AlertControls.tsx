import { labels, type Rules } from "./alertRules.ts";
export interface AlertSettings {
  rules: Rules;
  setRules: (rules: Rules) => void;
  repositories: string[];
}
function toggle<T>(list: T[], entry: T) {
  return list.includes(entry) ? list.filter((x) => x !== entry) : [...list, entry];
}
export function AlertControls({ rules, setRules, repositories }: AlertSettings) {
  return (
    <details className="alert-controls">
      <summary>Events, schedule and repositories</summary>
      <fieldset>
        <legend>Notify me about</legend>
        {Object.entries(labels).map(([id, label]) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={!rules.disabled.includes(id)}
              onChange={() => setRules({ ...rules, disabled: toggle(rules.disabled, id) })}
            />{" "}
            {label}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Working days</legend>
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, i) => (
          <label key={day}>
            <input
              type="checkbox"
              checked={rules.days.includes(i)}
              onChange={() => setRules({ ...rules, days: toggle(rules.days, i) })}
            />{" "}
            {day}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Quiet hours · local time</legend>
        {(["start", "end"] as const).map((k) => (
          <label key={k}>
            {k === "start" ? "From" : "Until"}{" "}
            <input
              type="time"
              value={rules[k]}
              onChange={(e) => setRules({ ...rules, [k]: e.target.value })}
            />
          </label>
        ))}
        <button
          className="text-blue-ink cursor-pointer"
          onClick={() => setRules({ ...rules, start: "", end: "" })}
        >
          Clear hours
        </button>
      </fieldset>
      <fieldset>
        <legend>Repository alerts</legend>
        {[...new Set([...repositories, ...Object.keys(rules.repos)])].map((r) => (
          <label key={r}>
            {r}{" "}
            <select
              className="queue-filter"
              value={rules.repos[r] ?? "all"}
              onChange={(e) =>
                setRules({
                  ...rules,
                  repos: { ...rules.repos, [r]: e.target.value as Rules["repos"][string] },
                })
              }
            >
              <option value="all">Selected events</option>
              <option value="direct">Direct requests only</option>
              <option value="off">Off</option>
            </select>
          </label>
        ))}
      </fieldset>
    </details>
  );
}
