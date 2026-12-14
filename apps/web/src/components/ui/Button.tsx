"use client";

import Link from "next/link";
import { motion, type HTMLMotionProps } from "motion/react";
import { forwardRef, type ReactNode } from "react";
import { cx } from "./cx";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

const variants: Record<Variant, string> = {
  primary: "bg-gild text-sable hover:bg-[#ecc272] shadow-[0_0_0_1px_#e3b45f,0_10px_30px_-12px_#e3b45f80]",
  secondary: "bg-stone text-bone border border-seam hover:border-[#ffffff2a] hover:bg-[#22222a]",
  ghost: "text-bone hover:bg-[#ffffff0a]",
  danger: "bg-ember text-sable hover:bg-[#ff7676]",
};
const sizes: Record<Size, string> = {
  sm: "h-11 sm:h-9 px-3 text-sm rounded-lg gap-1.5",
  md: "h-11 px-4 text-[0.95rem] rounded-xl gap-2",
  lg: "h-13 px-6 text-base rounded-2xl gap-2.5",
};

export const buttonClass = (variant: Variant = "secondary", size: Size = "md", extra?: string) =>
  cx(
    "inline-flex select-none items-center justify-center font-medium whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45",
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
