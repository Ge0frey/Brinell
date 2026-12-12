"use client";
import { useRouter } from "next/navigation";

export function RetryButton() {
  const router = useRouter();
  return <button className="btn btn-outline" type="button" onClick={() => router.refresh()}>Retry</button>;
}
