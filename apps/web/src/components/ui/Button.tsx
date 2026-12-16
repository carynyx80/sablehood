"use client";

import Link from "next/link";
import { motion, type HTMLMotionProps } from "motion/react";
import { forwardRef, type ReactNode } from "react";
import { cx } from "./cx";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "ink" | "ink-outline";
type Size = "sm" | "md" | "lg";

// primary: the flat lime slab with black text. ink and ink-outline sit on a lime slab (the home hero).
const variants: Record<Variant, string> = {
  primary: "bg-gild text-on-accent hover:bg-bone disabled:bg-stone disabled:text-ash disabled:opacity-100",
  secondary: "border border-seam-strong text-bone hover:border-bone hover:bg-bone/[0.06]",
  ghost: "text-bone hover:bg-bone/[0.06]",
  danger: "bg-ember text-on-accent hover:bg-bone",
  ink: "bg-on-accent text-gild hover:bg-pelt",
  "ink-outline": "border-2 border-on-accent text-on-accent hover:bg-on-accent hover:text-gild",
};
const sizes: Record<Size, string> = {
  sm: "h-11 sm:h-9 px-3.5 text-[0.9rem] gap-1.5",
  md: "h-11 px-5 text-[0.95rem] gap-2",
  lg: "h-14 px-7 text-[1.05rem] gap-2.5",
};

export const buttonClass = (variant: Variant = "secondary", size: Size = "md", extra?: string) =>
  cx(
    "inline-flex select-none items-center justify-center rounded-field font-semibold [font-stretch:87%] whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45",
    variants[variant],
    sizes[size],
    extra,
  );

const press = { scale: 0.98 };
const spring = { type: "spring", stiffness: 520, damping: 30, mass: 0.6 } as const;

export interface ButtonProps extends Omit<HTMLMotionProps<"button">, "children"> {
  variant?: Variant;
  size?: Size;
  children?: ReactNode;
}

/** Button with a spring press. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", className, children, type = "button", ...rest },
  ref,
) {
  return (
    <motion.button
      ref={ref}
      type={type}
      whileTap={rest.disabled ? undefined : press}
      transition={spring}
      className={buttonClass(variant, size, className)}
      {...rest}
    >
      {children}
    </motion.button>
  );
});

const MotionLink = motion.create(Link);

export function LinkButton({
  href,
  variant = "secondary",
  size = "md",
  className,
  children,
  ...rest
}: { href: string; variant?: Variant; size?: Size; className?: string; children: ReactNode } & Omit<
  HTMLMotionProps<"a">,
  "href" | "children"
>) {
  return (
    <MotionLink href={href} whileTap={press} transition={spring} className={buttonClass(variant, size, className)} {...rest}>
      {children}
    </MotionLink>
  );
}
