import type { SVGProps } from 'react';

export type AppLogoProps = Omit<SVGProps<SVGSVGElement>, 'children'> & {
  size?: number | string;
  /** 'mark' renders the bare geometric mark using currentColor; 'tile' wraps it in a rounded badge. */
  variant?: 'mark' | 'tile';
  /** Optional: tints the middle bar with the active profile accent color. */
  accentMiddle?: boolean;
};

export function AppLogo({
  size = 24,
  variant = 'mark',
  accentMiddle = false,
  width,
  height,
  ...props
}: AppLogoProps) {
  const w = width ?? size;
  const h = height ?? size;

  if (variant === 'tile') {
    return (
      <svg
        width={w}
        height={h}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        {...props}
      >
        <rect width="64" height="64" rx="16" fill="var(--text, #0f172a)" />
        <rect x="11" y="11" width="29" height="10.5" rx="5.25" fill="var(--bg, #f7f8fa)" />
        <rect
          x="11"
          y="26.75"
          width="42"
          height="10.5"
          rx="5.25"
          fill={accentMiddle ? 'var(--accent, #4f46e5)' : 'var(--bg, #f7f8fa)'}
        />
        <rect x="24" y="42.5" width="29" height="10.5" rx="5.25" fill="var(--bg, #f7f8fa)" />
      </svg>
    );
  }

  return (
    <svg
      width={w}
      height={h}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <rect x="6" y="6" width="36" height="13" rx="6.5" fill="currentColor" />
      <rect
        x="6"
        y="25.5"
        width="52"
        height="13"
        rx="6.5"
        fill={accentMiddle ? 'var(--accent, currentColor)' : 'currentColor'}
      />
      <rect x="22" y="45" width="36" height="13" rx="6.5" fill="currentColor" />
    </svg>
  );
}
