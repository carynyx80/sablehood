"use client";

import { LaunchRegistryAbi } from "@sablehood/abi";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { launchCopy } from "@/config";
import { defaultSources } from "@/lib/dualRead";
import { contractAddress } from "@/lib/deployments";
import { normalizeScanInput } from "@/lib/scan";
import { cx } from "../ui/cx";

const S = launchCopy.search;

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

/** True when the launch list contract has this token registered; null when no endpoint could answer. */
async function isListedLaunch(token: `0x${string}`): Promise<boolean | null> {
  const registry = contractAddress("LaunchRegistry");
  if (!registry) return false;
  for (const s of defaultSources()) {
    try {
      return await s.client.readContract({ address: registry, abi: LaunchRegistryAbi, functionName: "isRegistered", args: [token] });
    } catch {
      // Try the next endpoint.
    }
  }
  return null;
}

/**
 * "Paste a token or address" (DESIGN.md section 11). "/" focuses it from anywhere on the page. A token on the launch
 * list opens its token page; any other address opens the exposure scan with the address filled in; anything else
 * gets an inline message under the field. The launch list is read from the chain, never assumed.
 */
// A fixed id per placement: useId drifted between server and client because the shell above renders differently.
export function AddressSearch({ className, placement }: { className?: string; placement: "site" | "app" }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const id = `address-search-${placement}`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== S.shortcut || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      const el = input.current;
      if (!el || el.offsetParent === null) return;
      e.preventDefault();
      el.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const address = normalizeScanInput(value);
    if (!address) {
      setError(true);
      return;
    }
    setError(false);
    setBusy(true);
    const listed = await isListedLaunch(address);
    setBusy(false);
    setValue("");
    input.current?.blur();
    router.push(listed ? `/launch/${address}` : `/scan?address=${address}`);
  };

  return (
    <form role="search" onSubmit={submit} noValidate className={cx("relative", className)} data-testid="address-search">
      <label htmlFor={id} className="sr-only">
        {S.label}
      </label>
      <input
        ref={input}
        id={id}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          if (error) setError(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setValue("");
            setError(false);
            e.currentTarget.blur();
          }
        }}
        placeholder={S.placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={error || undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        aria-keyshortcuts={S.shortcut}
        className={cx(
          "type-machine h-9 w-full rounded-control border bg-peat pr-9 pl-3 text-bone outline-none placeholder:font-sans placeholder:text-[0.875rem] placeholder:text-lichen",
          "transition-colors duration-[120ms] hover:border-lichen focus:border-gild",
          error ? "border-ember" : "border-rule",
        )}
      />
      <kbd
        aria-hidden
        title={S.shortcutLabel}
        className="type-machine pointer-events-none absolute top-1/2 right-2 grid size-5 -translate-y-1/2 place-items-center rounded-control border border-rule text-lichen"
      >
        {busy ? "" : S.shortcut}
      </kbd>
      {busy && (
        <span className="sr-only" role="status">
          {S.checking}
        </span>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="type-small absolute top-full left-0 mt-1.5 w-max max-w-[min(28rem,90vw)] rounded-control border border-rule bg-moss px-2.5 py-1.5 text-ember">
          {S.invalid}
        </p>
      )}
    </form>
  );
}
