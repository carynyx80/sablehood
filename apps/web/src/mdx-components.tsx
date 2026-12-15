import type { MDXComponents } from "mdx/types";
import Link from "next/link";
import type { ComponentProps } from "react";
import { LEGAL_LINKS, SOURCES } from "@/config";
import { TrustTable } from "@/components/landing/TrustTable";
import { IconExternal } from "@/components/icons";

function A({ href = "", children, ...rest }: ComponentProps<"a">) {
  if (href.startsWith("/") || href.startsWith("#")) return <Link href={href}>{children}</Link>;
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" {...rest}>
      {children}
    </a>
  );
}

function IssuerDisclaimerLink() {
  return (
    <p>
      <a href={SOURCES.rhTokenContracts} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1">
        {LEGAL_LINKS.issuerDisclaimerLabel} <IconExternal width={13} height={13} />
      </a>
    </p>
  );
}

const components: MDXComponents = {
  a: A,
  table: (p) => (
    <div className="table-wrap">
      <table {...p} />
    </div>
  ),
  TrustTable,
  IssuerDisclaimerLink,
};

export function useMDXComponents(): MDXComponents {
  return components;
}
