"use client";

import Link from "next/link";
import { motion, type HTMLMotionProps } from "motion/react";
import { forwardRef, type ReactNode } from "react";
import { cx } from "./cx";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const variants: Record<Variant, string> = {
  primary:
    "bg-gild text-on-accent shadow-glow disabled:bg-bone/10 disabled:text-ash disabled:opacity-100 hover:bg-gild-light active:bg-gild-deep hover:shadow-[0_0_0_1px_var(--color-gild),0_14px_40px_-10px_var(--color-gild)]",
  secondary: "bg-bone/[0.035] text-bone border border-seam shadow-soft hover:border-gild/50 hover:bg-gild/[0.06] hover:text-gild",
  ghost: "text-bone hover:bg-bone/5 hover:text-gild",
  danger: "bg-ember text-on-accent shadow-[0_10px_28px_-12px_var(--color-ember)] hover:bg-ember/90",
};
const sizes: Record<Size, string> = {
  sm: "h-11 sm:h-9 px-3.5 text-sm rounded-full gap-1.5",
  md: "h-11 px-5 text-[0.95rem] rounded-full gap-2",
  lg: "h-13 px-7 text-base rounded-full gap-2.5",
};

export const buttonClass = (variant: Variant = "secondary", size: Size = "md", extra?: string) =>
  cx(
    "inline-flex select-none items-center justify-center font-semibold tracking-[-0.01em] whitespace-nowrap transition-[background-color,border-color,box-shadow,color] duration-200 disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none",
    variants[variant],
    sizes[size],
    extra,
  );

const press = { scale: 0.965 };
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
