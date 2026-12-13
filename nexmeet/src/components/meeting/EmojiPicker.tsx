import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";

/**
 * Emoji picker for meeting reactions.
 *
 * Native glyphs, no emoji library and no sprite sheet. A picker is not worth
 * hundreds of kilobytes on a page that is already carrying video, and every
 * platform has drawn these for years.
 *
 * The list is a working set rather than the whole Unicode block: the full set
 * runs past 1,800 characters, and a meeting reaction is picked in a second
 * from the obvious ones. Search covers the rest by keyword.
 */

const RECENT_KEY = "auraclave.recentEmoji";
const MAX_RECENT = 24;

interface Category {
  id: string;
  label: string;
  tab: string;
  emoji: string[];
}

const CATEGORIES: Category[] = [
  {
    id: "reactions",
    label: "Meeting reactions",
    tab: "⭐",
    emoji: ["👍", "👎", "👏", "🎉", "❤️", "😂", "😮", "😢", "🔥", "💯", "🙏", "💡", "✅", "❌", "🤔", "👀"]
  },
  {
    id: "smileys",
    label: "Smileys & emotion",
    tab: "😀",
    emoji: [
      "😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂", "🙂", "🙃", "😉", "😊", "😇", "🥰", "😍", "🤩",
      "😘", "😗", "😚", "😙", "😋", "😛", "😜", "🤪", "😝", "🤑", "🤗", "🤭", "🤫", "🤔", "🤐", "🤨",
      "😐", "😑", "😶", "😏", "😒", "🙄", "😬", "🤥", "😌", "😔", "😪", "🤤", "😴", "😷", "🤒", "🤕",
      "🥳", "🥺", "😎", "🤓", "🧐", "😕", "😟", "🙁", "😮", "😯", "😲", "😳", "🥵", "🥶", "😱", "😨",
      "😰", "😥", "😓", "🤗", "😤", "😡", "😠", "🤬", "😈", "💀", "💩", "🤡", "👻", "👽", "🤖", "😺"
    ]
  },
  {
    id: "people",
    label: "People & gestures",
    tab: "👋",
    emoji: [
      "👋", "🤚", "🖐️", "✋", "🖖", "👌", "🤌", "🤏", "✌️", "🤞", "🤟", "🤘", "🤙", "👈", "👉", "👆",
      "👇", "☝️", "👍", "👎", "✊", "👊", "🤛", "🤜", "👏", "🙌", "👐", "🤲", "🤝", "🙏", "✍️", "💅",
      "💪", "🦾", "🦵", "🦶", "👂", "👃", "🧠", "🫀", "👀", "👁️", "👅", "👄", "🧑", "👶", "👦", "👧",
      "👨", "👩", "🧓", "👴", "👵", "🙍", "🙎", "🙅", "🙆", "💁", "🙋", "🧏", "🙇", "🤦", "🤷", "🧑‍🎓",
      "👨‍🏫", "👩‍🏫", "👨‍💻", "👩‍💻", "👨‍🔬", "👩‍🔬", "🧑‍🚀", "🕺", "💃", "🧘", "🏃", "🚶"
    ]
  },
  {
    id: "nature",
    label: "Animals & nature",
    tab: "🐶",
    emoji: [
      "🐶", "🐱", "🐭", "🐹", "🐰", "🦊", "🐻", "🐼", "🐨", "🐯", "🦁", "🐮", "🐷", "🐸", "🐵", "🙈",
      "🙉", "🙊", "🐔", "🐧", "🐦", "🐤", "🦆", "🦅", "🦉", "🦇", "🐺", "🐗", "🐴", "🦄", "🐝", "🐛",
      "🦋", "🐌", "🐞", "🐜", "🕷️", "🦂", "🐢", "🐍", "🦎", "🐙", "🦑", "🦐", "🦀", "🐡", "🐠", "🐟",
      "🐬", "🐳", "🐋", "🦈", "🐊", "🐅", "🦓", "🦍", "🐘", "🦛", "🐪", "🦒", "🐃", "🐂", "🐄", "🐎",
      "🌵", "🎄", "🌲", "🌳", "🌴", "🌱", "🌿", "☘️", "🍀", "🎍", "🍃", "🍂", "🍁", "🌾", "🌺", "🌻",
      "🌹", "🌷", "🌸", "💐", "🍄", "🌍", "🌙", "⭐", "🌟", "✨", "⚡", "🔥", "🌈", "☀️", "⛅", "🌧️"
    ]
  },
  {
    id: "food",
    label: "Food & drink",
    tab: "🍔",
    emoji: [
      "🍏", "🍎", "🍐", "🍊", "🍋", "🍌", "🍉", "🍇", "🍓", "🫐", "🍈", "🍒", "🍑", "🥭", "🍍", "🥥",
      "🥝", "🍅", "🍆", "🥑", "🥦", "🥬", "🥒", "🌶️", "🌽", "🥕", "🧄", "🧅", "🥔", "🍠", "🥐", "🍞",
      "🥖", "🧀", "🥚", "🍳", "🧈", "🥞", "🧇", "🥓", "🍔", "🍟", "🍕", "🌭", "🥪", "🌮", "🌯", "🥙",
      "🍖", "🍗", "🍝", "🍜", "🍲", "🍛", "🍣", "🍱", "🥟", "🍤", "🍙", "🍚", "🍘", "🍥", "🥠", "🍦",
      "🍰", "🎂", "🧁", "🥧", "🍫", "🍬", "🍭", "🍩", "🍪", "☕", "🍵", "🧃", "🥤", "🧋", "🍺", "🥂"
    ]
  },
  {
    id: "activity",
    label: "Activities",
    tab: "⚽",
    emoji: [
      "⚽", "🏀", "🏈", "⚾", "🥎", "🎾", "🏐", "🏉", "🥏", "🎱", "🏓", "🏸", "🏒", "🏑", "🥍", "🏏",
      "🥅", "⛳", "🏹", "🎣", "🥊", "🥋", "🎽", "🛹", "🛼", "🛷", "⛸️", "🥌", "🎿", "⛷️", "🏂", "🏋️",
      "🤼", "🤸", "⛹️", "🤺", "🤾", "🏌️", "🏇", "🧘", "🏄", "🏊", "🤽", "🚣", "🧗", "🚴", "🚵", "🎖️",
      "🏆", "🥇", "🥈", "🥉", "🎯", "🎲", "🎮", "🕹️", "🎰", "🧩", "🎨", "🎬", "🎤", "🎧", "🎼", "🎹",
      "🥁", "🎷", "🎺", "🎸", "🎻", "🪕", "🎪", "🎭", "🎊", "🎉", "🎈", "🎁", "🎀", "🪄", "🔮", "📚"
    ]
  },
  {
    id: "travel",
    label: "Travel & places",
    tab: "✈️",
    emoji: [
      "🚗", "🚕", "🚙", "🚌", "🚎", "🏎️", "🚓", "🚑", "🚒", "🚐", "🛻", "🚚", "🚛", "🚜", "🛵", "🏍️",
      "🛺", "🚲", "🛴", "🚂", "🚆", "🚇", "🚊", "🚉", "✈️", "🛫", "🛬", "🛩️", "🚀", "🛸", "🚁", "⛵",
      "🚤", "🛳️", "⛴️", "🚢", "⚓", "🗺️", "🗿", "🗽", "🗼", "🏰", "🏯", "🏟️", "🎡", "🎢", "🎠", "⛲",
      "🏖️", "🏝️", "🏜️", "🌋", "⛰️", "🏔️", "🗻", "🏕️", "⛺", "🏠", "🏡", "🏢", "🏬", "🏭", "🏫", "🏥",
      "🕌", "🛕", "🕍", "⛩️", "🕋", "⛪", "🌃", "🌆", "🌇", "🌉", "🌁", "🎑", "🏞️", "🛣️", "🛤️", "🧳"
    ]
  },
  {
    id: "objects",
    label: "Objects",
    tab: "💡",
    emoji: [
      "⌚", "📱", "💻", "⌨️", "🖥️", "🖨️", "🖱️", "💾", "💿", "📷", "📸", "📹", "🎥", "📞", "☎️", "📟",
      "📺", "📻", "🎙️", "⏰", "⏱️", "⏲️", "🕰️", "🔋", "🔌", "💡", "🔦", "🕯️", "🧯", "🛢️", "💸", "💵",
      "💳", "🧾", "💎", "⚖️", "🔧", "🔨", "⚒️", "🛠️", "⛏️", "🔩", "⚙️", "🧰", "🧲", "🔫", "🧪", "🧫",
      "🧬", "🔬", "🔭", "📡", "💊", "💉", "🩹", "🩺", "🚪", "🪑", "🛏️", "🚽", "🚿", "🛁", "🧹", "🧺",
      "🔑", "🗝️", "🔒", "🔓", "📝", "✏️", "🖊️", "🖋️", "📁", "📂", "📅", "📆", "📇", "📈", "📉", "📊",
      "📋", "📌", "📍", "📎", "🖇️", "📏", "📐", "✂️", "📦", "📬", "📮", "📜", "📃", "📑", "🔖", "🏷️"
    ]
  },
  {
    id: "symbols",
    label: "Symbols",
    tab: "❤️",
    emoji: [
      "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "🤎", "💔", "❣️", "💕", "💞", "💓", "💗", "💖",
      "💘", "💝", "💟", "☮️", "✝️", "☪️", "🕉️", "☸️", "✡️", "🔯", "🕎", "☯️", "☦️", "🛐", "⛎", "♈",
      "♉", "♊", "♋", "♌", "♍", "♎", "♏", "♐", "♑", "♒", "♓", "🆔", "⚛️", "🉑", "☢️", "☣️",
      "✅", "❌", "❎", "➕", "➖", "➗", "✖️", "♾️", "‼️", "⁉️", "❓", "❔", "❕", "❗", "〰️", "💱",
      "💲", "⚕️", "♻️", "⚜️", "🔱", "📛", "🔰", "⭕", "✔️", "☑️", "🔘", "🔴", "🟠", "🟡", "🟢", "🔵",
      "🟣", "⚫", "⚪", "🟤", "🔺", "🔻", "💠", "🔷", "🔶", "🔸", "🔹", "⏩", "⏪", "⏫", "⏬", "🔝"
    ]
  },
  {
    id: "flags",
    label: "Flags",
    tab: "🏳️",
    emoji: [
      "🏳️", "🏴", "🏁", "🚩", "🏳️‍🌈", "🇮🇳", "🇺🇸", "🇬🇧", "🇨🇦", "🇦🇺", "🇳🇿", "🇮🇪", "🇸🇬", "🇯🇵", "🇰🇷", "🇨🇳",
      "🇩🇪", "🇫🇷", "🇮🇹", "🇪🇸", "🇵🇹", "🇳🇱", "🇧🇪", "🇨🇭", "🇦🇹", "🇸🇪", "🇳🇴", "🇩🇰", "🇫🇮", "🇵🇱", "🇷🇺", "🇺🇦",
      "🇧🇷", "🇲🇽", "🇦🇷", "🇿🇦", "🇳🇬", "🇰🇪", "🇪🇬", "🇦🇪", "🇸🇦", "🇮🇱", "🇹🇷", "🇮🇩", "🇲🇾", "🇹🇭", "🇵🇭", "🇻🇳",
      "🇧🇩", "🇱🇰", "🇳🇵", "🇵🇰"
    ]
  }
];

/** Keywords for search. Only where the glyph is not self-describing. */
const KEYWORDS: Record<string, string> = {
  "👍": "thumbs up yes good agree like ok",
  "👎": "thumbs down no bad disagree",
  "👏": "clap applause well done bravo",
  "🎉": "party celebrate congrats tada",
  "❤️": "heart love red",
  "😂": "laugh funny lol joy tears",
  "😮": "wow surprised shocked",
  "😢": "sad cry tear upset",
  "🔥": "fire hot lit great",
  "💯": "hundred perfect score full marks",
  "🙏": "thanks please pray namaste",
  "💡": "idea light bulb suggestion",
  "✅": "yes done correct tick check",
  "❌": "no wrong cross incorrect",
  "🤔": "think thinking hmm unsure",
  "👀": "eyes look watching see",
  "✋": "stop hand wait",
  "🙋": "raise hand question volunteer",
  "🧑‍🎓": "student graduate learner",
  "👨‍🏫": "teacher tutor professor",
  "👩‍🏫": "teacher tutor professor",
  "👨‍💻": "developer coder programmer engineer",
  "👩‍💻": "developer coder programmer engineer",
  "📚": "books study reading class",
  "⏰": "time clock alarm late",
  "☕": "coffee break tea",
  "🚀": "rocket launch fast ship",
  "⭐": "star favourite rating",
  "🏆": "trophy win award first",
  "📈": "chart up growth increase",
  "📉": "chart down loss decrease",
  "🇮🇳": "india indian flag"
};

export function EmojiPicker({ onPick, onClose }: { onPick: (emoji: string) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(CATEGORIES[0].id);
  const [recent, setRecent] = useState<string[]>([]);
  /**
   * Opens upward by default, which is right for a toolbar at the foot of the
   * page. The Reactions button lives in the header, where upward puts the
   * whole panel off the top of the screen. Measured rather than assumed, so
   * it stays correct wherever the trigger ends up.
   */
  const [placement, setPlacement] = useState<"up" | "down">("up");
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Layout effect, not effect: this runs before the browser paints, so the
  // panel is never shown in the wrong place for a frame first.
  useLayoutEffect(() => {
    try {
      const stored = window.localStorage.getItem(RECENT_KEY);
      if (stored) setRecent(JSON.parse(stored) as string[]);
    } catch {
      // Private browsing, a full quota, a corrupt value: recents are a
      // convenience, never a reason to fail to open.
    }
    searchRef.current?.focus();

    const panel = panelRef.current;
    if (panel) {
      const rect = panel.getBoundingClientRect();
      // 8px of breathing room; below the viewport top means it would be cut off.
      if (rect.top < 8) setPlacement("down");
    }
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    function onPointerDown(event: MouseEvent) {
      if (!panelRef.current?.contains(event.target as Node)) onCloseRef.current();
    }
    document.addEventListener("keydown", onKeyDown);
    // Deferred: the click that opened the picker must not immediately close it.
    const timer = window.setTimeout(() => document.addEventListener("mousedown", onPointerDown), 0);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
      window.clearTimeout(timer);
    };
  }, []);

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return null;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const category of CATEGORIES) {
      // A category name match brings its whole set, so "food" works.
      const categoryMatches = category.label.toLowerCase().includes(needle);
      for (const emoji of category.emoji) {
        if (seen.has(emoji)) continue;
        if (categoryMatches || (KEYWORDS[emoji] ?? "").includes(needle)) {
          seen.add(emoji);
          out.push(emoji);
        }
      }
    }
    return out;
  }, [query]);

  function pick(emoji: string) {
    onPick(emoji);
    const next = [emoji, ...recent.filter((item) => item !== emoji)].slice(0, MAX_RECENT);
    setRecent(next);
    try {
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // See above: not worth interrupting anyone over.
    }
  }

  const shown = CATEGORIES.find((category) => category.id === active) ?? CATEGORIES[0];

  return (
    <div
      className={`emoji-picker place-${placement}`}
      ref={panelRef}
      role="dialog"
      aria-label="Choose a reaction"
    >
      <div className="emoji-search">
        <Search size={14} />
        <input
          ref={searchRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search reactions…"
          aria-label="Search emoji"
        />
      </div>

      {!query && (
        <div className="emoji-tabs" role="tablist">
          {CATEGORIES.map((category) => (
            <button
              key={category.id}
              type="button"
              role="tab"
              aria-selected={active === category.id}
              className={active === category.id ? "active" : ""}
              onClick={() => setActive(category.id)}
              title={category.label}
            >
              {category.tab}
            </button>
          ))}
        </div>
      )}

      <div className="emoji-scroll">
        {results ? (
          results.length === 0 ? (
            <p className="emoji-empty">Nothing matches “{query}”.</p>
          ) : (
            <>
              <h4>Results</h4>
              <div className="emoji-grid">
                {results.map((emoji) => (
                  <button type="button" key={emoji} onClick={() => pick(emoji)} aria-label={`Send ${emoji}`}>
                    {emoji}
                  </button>
                ))}
              </div>
            </>
          )
        ) : (
          <>
            {recent.length > 0 && active === CATEGORIES[0].id && (
              <>
                <h4>Recent</h4>
                <div className="emoji-grid">
                  {recent.map((emoji) => (
                    <button type="button" key={`r-${emoji}`} onClick={() => pick(emoji)} aria-label={`Send ${emoji}`}>
                      {emoji}
                    </button>
                  ))}
                </div>
              </>
            )}
            <h4>{shown.label}</h4>
            <div className="emoji-grid">
              {shown.emoji.map((emoji) => (
                <button type="button" key={emoji} onClick={() => pick(emoji)} aria-label={`Send ${emoji}`}>
                  {emoji}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
