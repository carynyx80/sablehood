"use client";

import Link from "next/link";
import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { cx } from "./cx";

type Variant = "primary" | "solid" | "secondary" | "ghost" | "danger" | "ink" | "ink-outline";
type Size = "sm" | "md" | "lg";

// primary: the lime action, one per screen (DESIGN.md: lime is the page's primary action, nothing else).
// solid: bone fill, ink text, for the main action where lime is already spent (the home hero, beside a lime field).
// secondary: a 1 px rule outline. ghost: text only. danger: ember fill for an irreversible step.
// ink and ink-outline: on a lime field (ink on gild).
const variants: Record<Variant, string> = {
  primary: "bg-gild text-ink hover:bg-bone disabled:bg-peat disabled:text-lichen",
  solid: "bg-bone text-ink hover:bg-lichen disabled:bg-peat disabled:text-lichen",
  secondary: "border border-rule text-bone hover:border-bone hover:bg-peat disabled:text-lichen",
  ghost: "text-bone hover:bg-peat disabled:text-lichen",
  danger: "bg-ember text-ink hover:bg-bone disabled:bg-peat disabled:text-lichen",
  ink: "bg-ink text-gild hover:bg-moss",
  "ink-outline": "border border-ink text-ink hover:bg-ink hover:text-gild",
};
const sizes: Record<Size, string> = {
  sm: "h-11 sm:h-9 px-3.5 text-[0.875rem] gap-1.5",
  md: "h-11 px-5 text-[0.9375rem] gap-2",
  lg: "h-14 px-7 text-[1.0625rem] gap-2.5",
};

// Feedback (DESIGN.md section 7): colour swap 150 ms in, 120 ms out; press moves the button down 1 px for 90 ms.
// No lift, no scale, no spring. A disabled button does not press.
const base =
  "inline-flex select-none items-center justify-center rounded-control font-semibold whitespace-nowrap " +
  "transition-[color,background-color,border-color,transform] duration-[120ms] ease-out hover:duration-150 " +
  "active:translate-y-px active:duration-[90ms] disabled:cursor-not-allowed disabled:active:translate-y-0";

export const buttonClass = (variant: Variant = "secondary", size: Size = "md", extra?: string) =>
  cx(base, variants[variant], sizes[size], extra);

export interface ButtonProps extends ComponentPropsWithoutRef<"button"> {
  variant?: Variant;
  size?: Size;
  children?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button ref={ref} type={type} className={buttonClass(variant, size, className)} {...rest}>
      {children}
    </button>
  );
});

export function LinkButton({
  href,
  variant = "secondary",
  size = "md",
  className,
  children,
  ...rest
}: { href: string; variant?: Variant; size?: Size; className?: string; children: ReactNode } & Omit<
  ComponentPropsWithoutRef<"a">,
  "href" | "children"
>) {
  return (
    <Link href={href} className={buttonClass(variant, size, className)} {...rest}>
      {children}
    </Link>
  );
}
