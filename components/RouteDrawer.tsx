"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Drawer } from "@/components/ui/client";

/** A drawer whose open state lives in the URL (?param=id), so details are linkable. */
export function RouteDrawer({ param, title, children }: { param: string; title: string; children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const close = () => {
    const p = new URLSearchParams(params.toString());
    p.delete(param);
    router.push(p.size ? `${path}?${p.toString()}` : path, { scroll: false });
  };
  return <Drawer open onClose={close} title={title}>{children}</Drawer>;
}
