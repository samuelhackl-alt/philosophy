"use client";

import { cx, vars } from "@/components/ui/cx";

import { COMPOSE_MODES, type ComposeMode, MODE_LABELS } from "./logic";

type ModeSwitchProps = {
  mode: ComposeMode;
  onChange: (mode: ComposeMode) => void;
  /** true, solange eine Aufnahme läuft */
  locked?: boolean;
  className?: string;
};

/** Umschalter Text | Audio | Video. Während eine Aufnahme läuft, bleibt die Form, wie sie ist. */
export function ModeSwitch({ mode, onChange, locked = false, className }: ModeSwitchProps) {
  return (
    <div className={cx("seg", "seg--modes", className)} role="group" aria-label="Form der Thinkle" style={vars({ "--i": COMPOSE_MODES.indexOf(mode) })}>
      {COMPOSE_MODES.map((item) => (
        <button
          key={item}
          type="button"
          className="seg__opt"
          aria-pressed={item === mode}
          aria-disabled={locked && item !== mode ? true : undefined}
          title={locked && item !== mode ? "Stoppe zuerst die Aufnahme." : undefined}
          onClick={() => {
            if (!locked && item !== mode) onChange(item);
          }}
        >
          {MODE_LABELS[item]}
        </button>
      ))}
    </div>
  );
}
