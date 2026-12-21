import { Link } from "react-router";
import { api } from "#shared";
import { Button } from "@/components/ui/button.tsx";
import { apiRequest } from "../api/request.ts";
import { plural } from "../lib/format.ts";
import { useResource } from "../lib/useResource.ts";
import { Banner } from "./Feedback.tsx";

/**
 * "An agreement waits for your signature", on the person's home pages while one is their turn (as a holder or as a
 * company signatory), linking to Signing. It says nothing when the list can't be read: Signing itself says why.
 */
export function SigningBanner() {
  const tasks = useResource((signal) => apiRequest(api.routes.listMySigning, { signal }), []);
  const yours = tasks.data?.items.filter((task) => task.turn === "yours") ?? [];
  if (yours.length === 0) return null;
  return (
    <Banner
      kind="info"
      title={yours.length === 1 ? "An agreement waits for your signature" : `${plural(yours.length, "agreement")} wait for your signature`}
      action={<Button asChild size="sm"><Link to="/signing">Review and sign</Link></Button>}
    >
      {yours.length === 1 ? `${yours[0]!.agreement}, from ${yours[0]!.organization}.` : yours.map((task) => task.agreement).join(", ")}
    </Banner>
  );
}
