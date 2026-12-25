// A small panel opened by a button. It is placed against the button with fixed
// positioning, so a panel or a scrolling table never cuts it off.
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export function Popover({
  label,
  button,
  className = "secondary small",
  children,
  align = "right",
}: {
  /** Names the button and the panel for screen readers. */
  label: string;
  button: ReactNode;
  className?: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  const place = useCallback(() => {
    const box = trigger.current?.getBoundingClientRect();
    const element = panel.current;
    if (!box || !element) return;
    const edge = 12;
    const { offsetWidth: width, offsetHeight: height } = element;
    const wide = document.documentElement.clientWidth;
    const left = align === "right" ? box.right - width : box.left;
    const below = box.bottom + 6;
    const fits = below + height <= window.innerHeight - edge;
    element.style.left = `${Math.max(edge, Math.min(left, wide - width - edge))}px`;
    element.style.top = `${fits ? below : Math.max(edge, box.top - height - 6)}px`;
  }, [align]);
  useLayoutEffect(() => {
    if (open) place();
  });
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (
        !panel.current?.contains(target) &&
        !trigger.current?.contains(target)
      )
        close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // A dialog opened from here handles its own Escape. A dialog this sits
      // in must stay open.
      const dialog = [...document.querySelectorAll("dialog[open]")].pop();
      if (dialog && !dialog.contains(trigger.current)) return;
      event.preventDefault();
      event.stopPropagation();
      close();
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, close, place]);
  return (
    <span className="popover">
      <button
        ref={trigger}
        type="button"
        className={className}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {button}
      </button>
      {open && (
        <div
          ref={panel}
          id={id}
          className="popover-panel"
          role="group"
          aria-label={label}
        >
          {typeof children === "function" ? children(close) : children}
        </div>
      )}
    </span>
  );
}

/** A list of actions. Choosing one closes the menu. */
export function MenuList({
  items,
  close,
}: {
  items: { label: string; onSelect: () => void; danger?: boolean }[];
  close: () => void;
}) {
  return (
    <ul className="menu-list">
      {items.map((item) => (
        <li key={item.label}>
          <button
            type="button"
            className={item.danger ? "is-danger" : undefined}
            onClick={() => {
              close();
              item.onSelect();
            }}
          >
            {item.label}
          </button>
        </li>
      ))}
    </ul>
  );
}
