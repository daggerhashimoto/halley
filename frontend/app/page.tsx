import { Dashboard } from "@/components/dashboard";
import { readProtocol, readVaultTvls } from "@/lib/read";
import { getVault } from "@/lib/vaults";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ vault?: string | string[] }> }) {
  // Render the requested vault from the first frame, including on a hard reload.
  const { vault } = await searchParams;
  const id = Array.isArray(vault) ? vault[0] : vault;
  const config = getVault(id);
  if (config.id !== id) {
    return <Dashboard initial={null} initialVaultId={null} initialTvls={await readVaultTvls()} />;
  }
  // Only public contract reads run here. The browser owns all wallet state.
  const initial = await readProtocol(true, config).catch(() => null);
  return <Dashboard initial={initial} initialVaultId={config.id} />;
}
