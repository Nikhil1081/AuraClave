import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";

/**
 * The search box, with its own draft and a debounce.
 *
 * Holding the query in SearchPage meant every keystroke re-rendered the whole
 * result list. Here the keystroke re-renders only this input, and the page is
 * told the new query once typing settles — which is also when the request
 * should go out.
 *
 * `onChange` is read through a ref so a parent that passes a fresh closure on
 * each render does not restart the timer and lose the debounce.
 */
export default function SearchField({
  initialValue = "",
  delay = 350,
  placeholder = "Search everything you have access to…",
  label = "Search",
  showIcon = true,
  autoFocus = true,
  onChange
}: {
  initialValue?: string;
  delay?: number;
  placeholder?: string;
  label?: string;
  showIcon?: boolean;
  autoFocus?: boolean;
  onChange: (query: string) => void;
}) {
  const [text, setText] = useState(initialValue);
  const latest = useRef(onChange);

  useEffect(() => {
    latest.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const timer = window.setTimeout(() => latest.current(text), delay);
    return () => window.clearTimeout(timer);
  }, [text, delay]);

  return (
    <div className="ac-row">
      {showIcon && <Search size={17} className="ac-dim" />}
      <input
        className="ac-input"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        aria-label={label}
      />
    </div>
  );
}
