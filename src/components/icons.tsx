import type { SVGProps } from "react";

type IconProps = Omit<SVGProps<SVGSVGElement>, "children">;

const defaults = {
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export function PianoLogo(props: IconProps) {
  return (
    <svg {...defaults} viewBox="0 0 32 32" {...props}>
      <rect x="3" y="5" width="26" height="22" rx="6" />
      <path d="M8 5v16M13.3 5v16M18.7 5v16M24 5v16" opacity=".45" />
      <path d="M11 5v10.5h4.4V5M21.3 5v10.5h4.2V5" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function UsbIcon(props: IconProps) {
  return (
    <svg {...defaults} {...props}>
      <path d="M12 3v13" />
      <path d="m9 6 3-3 3 3M12 10H7v4" />
      <circle cx="7" cy="16" r="2" />
      <path d="M12 13h5v2" />
      <rect x="16" y="15" width="2" height="2" />
      <path d="M12 16v3" />
      <path d="m10 19 2 2 2-2" />
    </svg>
  );
}

export function NoteIcon(props: IconProps) {
  return (
    <svg {...defaults} {...props}>
      <path d="M9 18V6l10-2v12" />
      <ellipse cx="6.5" cy="18" rx="2.5" ry="2" />
      <ellipse cx="16.5" cy="16" rx="2.5" ry="2" />
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <svg {...defaults} {...props}>
      <path d="m5 12 4 4L19 6" />
    </svg>
  );
}

export function AlertIcon(props: IconProps) {
  return (
    <svg {...defaults} {...props}>
      <path d="M12 4 3.5 19h17L12 4Z" />
      <path d="M12 9v4M12 16.5h.01" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...defaults} {...props}>
      <path d="M20 7v5h-5" />
      <path d="M18.1 16A8 8 0 1 1 20 12" />
    </svg>
  );
}

export function ClockIcon(props: IconProps) {
  return (
    <svg {...defaults} {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

export function PedalIcon(props: IconProps) {
  return (
    <svg {...defaults} {...props}>
      <path d="M6 18c0-5 2.2-10 6-12 3.8 2 6 7 6 12" />
      <path d="M6 18h12M9 14h6" />
    </svg>
  );
}

export function SunIcon(props: IconProps) {
  return (
    <svg {...defaults} {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

export function MoonIcon(props: IconProps) {
  return (
    <svg {...defaults} {...props}>
      <path d="M20 15.2A8.5 8.5 0 1 1 8.8 4 7 7 0 0 0 20 15.2Z" />
    </svg>
  );
}

export function ChevronIcon(props: IconProps) {
  return (
    <svg {...defaults} {...props}>
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

export function InfoIcon(props: IconProps) {
  return (
    <svg {...defaults} {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}
