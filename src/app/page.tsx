import { getBackend, getInitialOverview } from "@/server/backend";
import { modelConfigured } from "@/server/rate";
import { OperationsConsole } from "@/ui/console";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function Home() {
  const backend = await getBackend();
  const initial = await getInitialOverview(backend);
  return <OperationsConsole initial={initial} dataset={backend.dataset} catalog={backend.catalog} mode={backend.mode} model={modelConfigured()} />;
}
