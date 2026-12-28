import { Dashboard } from "@/components/dashboard";
import { readProtocol } from "@/lib/read";

export const dynamic = "force-dynamic";

export default async function Home() {
  // Only public contract reads run here. The browser owns all wallet state.
  const initial = await readProtocol().catch(() => null);
  return <Dashboard initial={initial} />;
}
