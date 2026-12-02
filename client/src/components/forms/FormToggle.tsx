import { motion } from "framer-motion";

interface ToggleOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
}

interface FormToggleProps {
  label?: string;
  options: ToggleOption[];
  value: string;
  onChange: (value: string) => void;
}

export function FormToggle({ label, options, value, onChange }: FormToggleProps) {
  return (
    <div>
      {label && (
        <label className="block text-xs font-semibold text-foreground mb-1.5">
          {label}
        </label>
      )}
      <div className="relative inline-flex items-center bg-background border border-border-light rounded-xl p-1 gap-0.5">
        {options.map((option) => {
          const isActive = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => onChange(option.value)}
              className={`relative z-10 flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm transition-colors ${
                isActive
                  ? "text-accent font-semibold"
                  : "text-muted font-medium hover:text-foreground"
              }`}
            >
              {isActive && (
                <motion.div
                  layoutId={label ?? "toggle"}
                  // Tailwind can't apply an opacity modifier to our CSS-variable
                  // colours (bg-accent/10 compiles to nothing), so the tint comes
                  // from the theme's pre-mixed --color-accent-bg and the border
                  // from an explicit colour-mix.
                  className="absolute inset-0 rounded-lg border bg-accent-bg"
                  style={{
                    borderColor: "color-mix(in srgb, var(--color-accent) 40%, transparent)",
                  }}
                  transition={{ type: "spring", bounce: 0.15, duration: 0.4 }}
                />
              )}
              <span className="relative flex items-center gap-1.5">
                {option.icon}
                {option.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
